import assert from 'node:assert/strict';
import test from 'node:test';
import Fastify from 'fastify';
import { createChromeBrowser, isChromeAction } from '../src/server/chrome-browser.ts';
import { isPublicHttpUrl } from '../src/shared/public-address.ts';

function fakePool(options: { originSource?: string; parents?: Record<string, string> } = {}) {
  let enabled = false;
  let allowAllSites = true;
  let allowedHosts: string[] = [];
  const originSource = options.originSource ?? 'user';

  return {
    setOriginSource(next: string) {
      options.originSource = next;
    },
    async query(sql: string, params: unknown[] = []) {
      const normalized = sql.replace(/\s+/g, ' ').trim();
      if (
        normalized.includes(
          'SELECT chrome_browser, chrome_allow_all_sites, chrome_allowed_hosts FROM preferences',
        )
      ) {
        return {
          rows: [
            {
              chrome_browser: enabled,
              chrome_allow_all_sites: allowAllSites,
              chrome_allowed_hosts: [...allowedHosts],
            },
          ],
        };
      }
      if (normalized.includes('INSERT INTO preferences(owner_id, chrome_browser)')) {
        enabled = typeof params[1] === 'boolean' ? params[1] : true;
        return { rows: [] };
      }
      if (normalized.includes('INSERT INTO preferences(owner_id, chrome_allow_all_sites)')) {
        allowAllSites = typeof params[1] === 'boolean' ? params[1] : true;
        return { rows: [] };
      }
      if (normalized.includes('INSERT INTO preferences(owner_id, chrome_allowed_hosts)')) {
        allowedHosts = Array.isArray(params[1]) ? [...(params[1] as string[])] : [];
        return { rows: [] };
      }
      if (normalized.includes('FROM turns')) {
        const src = options.originSource ?? originSource;
        let rootId = String(params[0]);
        while (options.parents?.[rootId]) rootId = options.parents[rootId];
        return {
          rows: [
            {
              id: rootId,
              parent_turn_id: null,
              source: src,
              message_id: src === 'user' ? 'msg-1' : null,
              proactive: false,
            },
          ],
        };
      }
      return { rows: [] };
    },
  };
}

test('isPublicHttpUrl enforces public http/https addresses only', () => {
  assert.equal(isPublicHttpUrl('https://vercel.com/billing').ok, true);
  assert.equal(isPublicHttpUrl('http://127.0.0.1:8080').ok, false);
  assert.equal(isPublicHttpUrl('http://localhost').ok, false);
  assert.equal(isPublicHttpUrl('http://localhost./').ok, false);
  assert.equal(isPublicHttpUrl('http://router.local./').ok, false);
  assert.equal(isPublicHttpUrl('http://router.lan').ok, false);
  assert.equal(isPublicHttpUrl('http://router.lan./').ok, false);
  assert.equal(isPublicHttpUrl('http://intranet./').ok, false);
  assert.equal(isPublicHttpUrl('http://10.1.2.3').ok, false);
  assert.equal(isPublicHttpUrl('http://192.168.0.1').ok, false);
  assert.equal(isPublicHttpUrl('http://[::1]').ok, false);
  assert.equal(isPublicHttpUrl('http://[::ffff:127.0.0.1]/').ok, false);
  assert.equal(isPublicHttpUrl('http://[::ffff:c0a8:101]/').ok, false);
  assert.equal(isPublicHttpUrl('http://[64:ff9b::7f00:1]/').ok, false);
  assert.equal(isPublicHttpUrl('http://intranet').ok, false);
  assert.equal(isPublicHttpUrl('file:///Users/test/secret.txt').ok, false);
  assert.equal(isPublicHttpUrl('chrome://settings').ok, false);
});

test('chrome browser enforces site allowlist, owner-only turns, resume-turn binding, redirect guard, and stop', async () => {
  const pool = fakePool({ parents: { 'turn-resume': 'turn-1' } });
  const bridgeCalls: Array<Record<string, unknown>> = [];
  let connected = true;
  const stoppedTurnSets: string[][] = [];
  let currentUrl = 'https://vercel.com/billing';
  let openRedirectUrl: string | null = null;
  let failStatus = false;
  let failConnect = false;
  let failClickWith: string | null = null;

  const chrome = createChromeBrowser(pool as never, 'owner-1', {
    stopTurns: async (turnIds) => {
      stoppedTurnSets.push(turnIds);
    },
    resolveHost: async (host) => {
      if (host === 'private-alias.example') return [{ address: '192.168.1.1' }];
      return [{ address: '93.184.216.34' }];
    },
    chrome: {
      async request(req) {
        bridgeCalls.push(req);
        if (req.op === 'status') {
          if (failStatus) throw new Error('Bridge timed out');
          return {
            chromeInstalled: true,
            nativeHostRegistered: true,
            connected,
            extensionVersion: '0.1.0',
            profileName: 'Chrome',
            activeTab: connected
              ? { tabId: 7, url: currentUrl, host: 'vercel.com', title: 'Billing' }
              : null,
            extensionError: 'copy failed at /Users/owner/private',
          };
        }
        if (req.op === 'connect') {
          if (failConnect) throw new Error('No space left on device');
          return { opened: true };
        }
        if (req.op === 'disconnect') {
          connected = false;
          return { disconnected: true };
        }
        if (req.op === 'stop' || req.op === 'idle') return { stopped: true };
        if (req.op === 'open') {
          return { tabId: 7, url: openRedirectUrl ?? req.url, title: 'Billing' };
        }
        if (req.op === 'tabs') {
          return {
            tabs: [
              { tabId: 7, url: 'https://vercel.com/billing', title: 'Billing' },
              { tabId: 8, url: 'https://bank.example/account', title: 'Bank' },
              { tabId: 9, url: 'https://private-alias.example/admin', title: 'Private' },
            ],
          };
        }
        if (req.op === 'snapshot') {
          return {
            tabId: req.tabId,
            url: currentUrl,
            origin: new URL(currentUrl).origin,
            title: 'Billing',
            text: 'Current spend $48.00',
            controls: [{ ref: '@c:e1', role: 'button', label: 'Download invoice' }],
          };
        }
        if (req.op === 'click') {
          if (failClickWith) throw new Error(failClickWith);
          return { tabId: req.tabId, ok: true, url: currentUrl };
        }
        if (req.op === 'close') return { closed: true, tabId: req.tabId };
        return {};
      },
    },
  });

  const app = Fastify();
  chrome.registerRoutes(app);

  assert.equal(isChromeAction('CHROME_OPEN'), true);
  assert.equal(isChromeAction('COMPUTER_OPEN'), false);

  const initial = (await app.inject({ method: 'GET', url: '/api/chrome-browser' })).json();
  assert.equal(initial.available, true);
  assert.equal(initial.enabled, false);
  assert.equal(initial.allowAllSites, true);
  assert.equal(initial.bridgeError, null);

  failStatus = true;
  const failedStatus = (await app.inject({ method: 'GET', url: '/api/chrome-browser' })).json();
  assert.equal(failedStatus.bridgeError, 'Bridge timed out');
  failStatus = false;

  failConnect = true;
  const failedConnect = await app.inject({ method: 'POST', url: '/api/chrome-browser/connect' });
  assert.equal(failedConnect.statusCode, 502);
  assert.equal(failedConnect.json().error, 'No space left on device');
  failConnect = false;
  const connectRes = (
    await app.inject({ method: 'POST', url: '/api/chrome-browser/connect' })
  ).json();
  assert.equal(connectRes.opened, true);
  assert.equal(connectRes.enabled, true);

  const enabledRes = (
    await app.inject({ method: 'PATCH', url: '/api/chrome-browser', payload: { enabled: true } })
  ).json();
  assert.equal(enabledRes.enabled, true);
  assert.equal(enabledRes.allowAllSites, true);

  const turn = { threadId: 'thread-1', turnId: 'turn-1' };
  const resumeTurn = { threadId: 'thread-1', turnId: 'turn-resume' };

  assert.equal(enabledRes.extensionError, 'copy failed at /Users/owner/private');
  assert.doesNotMatch(
    JSON.stringify(await chrome.execute(turn, 'CHROME_STATUS', {})),
    /owner\/private/,
  );

  await assert.rejects(
    chrome.prepare(turn, 'CHROME_OPEN', { url: 'http://127.0.0.1:9222' }),
    /POLICY_DENIED/,
  );

  await assert.rejects(
    chrome.prepare(turn, 'CHROME_OPEN', { url: 'https://private-alias.example/admin' }),
    /resolves to a local or private network address/,
  );

  const ipv6Open = await chrome.prepare(turn, 'CHROME_OPEN', {
    url: 'https://[2606:4700::1]/',
  });
  assert.equal(ipv6Open.host, '[2606:4700::1]');

  const defaultOpen = await chrome.prepare(turn, 'CHROME_OPEN', {
    url: 'https://vercel.com/billing',
  });
  assert.equal(defaultOpen.host, 'vercel.com');

  const allTabs = await chrome.execute(turn, 'CHROME_TABS', {});
  assert.deepEqual(
    (allTabs.tabs as Array<{ url: string }>).map((t) => t.url),
    ['https://vercel.com/billing', 'https://bank.example/account'],
  );

  const restrictedRes = (
    await app.inject({
      method: 'PATCH',
      url: '/api/chrome-browser',
      payload: { allowAllSites: false },
    })
  ).json();
  assert.equal(restrictedRes.allowAllSites, false);

  await assert.rejects(
    chrome.prepare(turn, 'CHROME_OPEN', { url: 'https://vercel.com/billing' }),
    /SITE_ACCESS_REQUIRED/,
  );

  const badHost = await app.inject({
    method: 'POST',
    url: '/api/chrome-browser/allow-host',
    payload: { host: '127.0.0.1', mode: 'always' },
  });
  assert.equal(badHost.statusCode, 400);

  const allowed = (
    await app.inject({
      method: 'POST',
      url: '/api/chrome-browser/allow-host',
      payload: { host: 'vercel.com', mode: 'always' },
    })
  ).json();
  assert.deepEqual(allowed.allowedHosts, ['vercel.com']);

  const filteredTabs = await chrome.execute(turn, 'CHROME_TABS', {});
  assert.deepEqual(
    (filteredTabs.tabs as Array<{ url: string }>).map((t) => t.url),
    ['https://vercel.com/billing'],
  );

  openRedirectUrl = 'https://evil.example/phish';
  const preparedRedirect = await chrome.prepare(turn, 'CHROME_OPEN', {
    url: 'https://vercel.com/billing',
  });
  await assert.rejects(
    chrome.execute(turn, 'CHROME_OPEN', preparedRedirect),
    (err: unknown) =>
      err instanceof Error &&
      /SITE_ACCESS_REQUIRED/.test(err.message) &&
      (err as { notRun?: boolean }).notRun !== true,
  );
  openRedirectUrl = null;

  const preparedOpen = await chrome.prepare(turn, 'CHROME_OPEN', {
    url: 'https://vercel.com/billing',
  });
  const opened = await chrome.execute(turn, 'CHROME_OPEN', preparedOpen);
  assert.equal(opened.tabId, 7);

  await assert.rejects(
    chrome.prepare(turn, 'CHROME_CLICK', { tabId: 7, ref: '@c:e1' }),
    /Take a Chrome snapshot/,
  );

  const snap = await chrome.execute(turn, 'CHROME_SNAPSHOT', { tabId: 7 });
  assert.equal(snap.title, 'Billing');

  const preparedClick = await chrome.prepare(turn, 'CHROME_CLICK', { tabId: 7, ref: '@c:e1' });
  const clicked = await chrome.execute(resumeTurn, 'CHROME_CLICK', preparedClick);
  assert.equal(clicked.ok, true);
  const clickCall = bridgeCalls.findLast((c) => c.op === 'click');
  assert.equal(clickCall?.expectedUrl, 'https://vercel.com/billing');
  assert.equal(clickCall?.expectedRole, 'button');
  assert.equal(clickCall?.expectedLabel, 'Download invoice');

  await chrome.execute(turn, 'CHROME_SNAPSHOT', { tabId: 7 });
  const preparedClick2 = await chrome.prepare(turn, 'CHROME_CLICK', { tabId: 7, ref: '@c:e1' });
  assert.notEqual(
    (preparedClick.tabBinding as { seq?: number }).seq,
    (preparedClick2.tabBinding as { seq?: number }).seq,
  );

  failClickWith = 'STALE_REF: Control changed.';
  await assert.rejects(
    chrome.execute(resumeTurn, 'CHROME_CLICK', preparedClick2),
    (err: unknown) =>
      err instanceof Error &&
      /STALE_REF/.test(err.message) &&
      (err as { notRun?: boolean }).notRun === true,
  );
  await chrome.execute(turn, 'CHROME_SNAPSHOT', { tabId: 7 });
  const preparedClick3 = await chrome.prepare(turn, 'CHROME_CLICK', { tabId: 7, ref: '@c:e1' });
  failClickWith = 'IN_FLIGHT_STOPPED: Stopped from Chrome while the step was running.';
  await assert.rejects(
    chrome.execute(resumeTurn, 'CHROME_CLICK', preparedClick3),
    (err: unknown) =>
      err instanceof Error &&
      /IN_FLIGHT_STOPPED/.test(err.message) &&
      (err as { notRun?: boolean }).notRun !== true,
  );
  failClickWith = null;

  await assert.rejects(
    chrome.prepare(turn, 'CHROME_CLICK', { tabId: 7, ref: '@c:e1' }),
    /Take a Chrome snapshot/,
  );

  currentUrl = 'https://vercel.com/settings';
  await chrome.execute(turn, 'CHROME_SNAPSHOT', { tabId: 7 });
  await assert.rejects(
    chrome.execute(resumeTurn, 'CHROME_CLICK', preparedClick),
    /Chrome tab changed since approval/,
  );

  await app.inject({ method: 'POST', url: '/api/chrome-browser/stop' });
  assert.deepEqual(stoppedTurnSets, [[turn.turnId, resumeTurn.turnId]]);

  chrome.endTurn(turn.turnId);
  chrome.endTurn(resumeTurn.turnId);
  await chrome.execute(turn, 'CHROME_SNAPSHOT', { tabId: 7 });
  chrome.endTurn(turn.turnId);
  assert.equal(
    bridgeCalls.some((c) => c.op === 'idle'),
    true,
  );

  pool.setOriginSource('schedule');
  await assert.rejects(
    chrome.prepare(turn, 'CHROME_OPEN', { url: 'https://vercel.com/billing' }),
    /requests you started/,
  );
  await assert.rejects(
    chrome.prepare(turn, 'CHROME_NAVIGATE', { tabId: 7, url: 'https://vercel.com/billing' }),
    /requests you started/,
  );
  pool.setOriginSource('user');

  const removed = (
    await app.inject({
      method: 'DELETE',
      url: '/api/chrome-browser/allow-host',
      payload: { host: 'https://vercel.com/' },
    })
  ).json();
  assert.deepEqual(removed.allowedHosts, []);

  await assert.rejects(
    chrome.prepare(turn, 'CHROME_OPEN', { url: 'https://vercel.com/billing' }),
    /SITE_ACCESS_REQUIRED/,
  );

  await assert.rejects(
    chrome.prepare(turn, 'CHROME_NAVIGATE', { tabId: 7, url: 'https://vercel.com/billing' }),
    /SITE_ACCESS_REQUIRED/,
  );

  await app.inject({ method: 'POST', url: '/api/chrome-browser/disconnect' });
  assert.equal(
    bridgeCalls.some((c) => c.op === 'disconnect'),
    true,
  );
  await app.close();
});
