import { checkPublicHttpUrl } from './url-guard.js';

const HOST_NAME = 'com.nod.chrome';
const DISCONNECT_KEY = 'nod_chrome_disconnected';
let port = null;
let connected = false;
let disconnectedByUser = false;
let pausedByHost = false;
let reconnectTimer = null;
let reconnectDelayMs = 1000;
let nodGroupId = null;
let activeTab = null;
let stopGeneration = 0;
const managedTabs = new Set();
const guardedTabs = new Set();
const cancelledSteps = new Set();

function assertStepRunnable(request, generation) {
  if (generation !== stopGeneration) {
    throw new Error('STOPPED: Chrome work was stopped.');
  }
  if (typeof request?.step === 'string' && cancelledSteps.has(request.step)) {
    throw new Error('CANCELLED: Chrome step was cancelled.');
  }
  if (typeof request?.deadline === 'number' && Date.now() > request.deadline) {
    throw new Error('CANCELLED: Chrome step expired before it could run.');
  }
}

function extensionVersion() {
  return chrome.runtime.getManifest().version;
}

async function readDisconnected() {
  try {
    const stored = await chrome.storage.local.get(DISCONNECT_KEY);
    disconnectedByUser = Boolean(stored?.[DISCONNECT_KEY]);
  } catch {
    disconnectedByUser = false;
  }
  return disconnectedByUser;
}

async function writeDisconnected(value) {
  disconnectedByUser = Boolean(value);
  try {
    await chrome.storage.local.set({ [DISCONNECT_KEY]: disconnectedByUser });
  } catch {}
}

function send(message) {
  if (!port) return;
  try {
    port.postMessage(message);
  } catch {
    connected = false;
  }
}

function scheduleReconnect() {
  if (disconnectedByUser || pausedByHost || reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    void connectNative();
  }, reconnectDelayMs);
  reconnectDelayMs = Math.min(reconnectDelayMs * 2, 15000);
}

async function connectNative() {
  if (await readDisconnected()) return;
  if (port) return;
  try {
    port = chrome.runtime.connectNative(HOST_NAME);
    connected = true;
    send({
      type: 'hello',
      extensionId: chrome.runtime.id,
      version: extensionVersion(),
      profileName: 'Chrome',
    });
    port.onMessage.addListener((message) => {
      reconnectDelayMs = 1000;
      void handleHostMessage(message);
    });
    port.onDisconnect.addListener(() => {
      port = null;
      connected = false;
      activeTab = null;
      scheduleReconnect();
    });
  } catch {
    port = null;
    connected = false;
    scheduleReconnect();
  }
}

async function ensureNodGroup(tabId) {
  try {
    if (nodGroupId !== null) {
      try {
        await chrome.tabs.group({ groupId: nodGroupId, tabIds: [tabId] });
        return;
      } catch {
        nodGroupId = null;
      }
    }
    nodGroupId = await chrome.tabs.group({ tabIds: [tabId] });
    await chrome.tabGroups.update(nodGroupId, { title: 'Nod', color: 'blue', collapsed: false });
  } catch {
    nodGroupId = null;
  }
}

async function waitForTabComplete(tabId, timeoutMs = 15000) {
  const existing = await chrome.tabs.get(tabId);
  if (existing.status === 'complete') return existing;
  return new Promise((resolve) => {
    const timer = setTimeout(async () => {
      chrome.tabs.onUpdated.removeListener(onUpdated);
      resolve(await chrome.tabs.get(tabId).catch(() => existing));
    }, timeoutMs);
    function onUpdated(id, info, tab) {
      if (id === tabId && info.status === 'complete') {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(onUpdated);
        resolve(tab);
      }
    }
    chrome.tabs.onUpdated.addListener(onUpdated);
  });
}

function assertTabAccessible(tab) {
  if (!tab || typeof tab.id !== 'number') throw new Error('Tab is no longer open.');
  const checked = checkPublicHttpUrl(tab.url || '');
  if (!checked.ok) throw new Error(`POLICY_DENIED: ${checked.reason}`);
  return checked;
}

async function snapshotTab(tabId) {
  const tab = await chrome.tabs.get(tabId);
  const checked = assertTabAccessible(tab);
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => {
      for (const stale of document.querySelectorAll('[data-nod-ref]')) {
        stale.removeAttribute('data-nod-ref');
      }
      const sensitiveAutocomplete = /password|cc-|one-time-code|current-password|new-password/i;
      const isSensitive = (el) => {
        if (!(el instanceof HTMLElement)) return false;
        if (el instanceof HTMLInputElement && el.type.toLowerCase() === 'password') return true;
        const ac = el.getAttribute('autocomplete') || '';
        return sensitiveAutocomplete.test(ac);
      };
      const visibleText = (node) => {
        if (!node) return '';
        const text = Reflect.get(node, 'innerText');
        return typeof text === 'string' ? text : '';
      };
      const selector =
        'a[href],button,input,textarea,select,[role="button"],[role="link"],[role="textbox"],[role="checkbox"],[role="menuitem"],[role="tab"]';
      const nodes = Array.from(document.querySelectorAll(selector));
      const controls = [];
      let index = 0;
      for (const el of nodes) {
        if (controls.length >= 120) break;
        if (!(el instanceof HTMLElement)) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) continue;
        if (isSensitive(el)) continue;
        index += 1;
        const ref = `@c:e${index}`;
        el.dataset.nodRef = ref;
        const tag = el.tagName.toLowerCase();
        const role = el.getAttribute('role') || tag;
        const label = (
          el.getAttribute('aria-label') ||
          (el.isContentEditable ? '' : visibleText(el) || el.textContent || '') ||
          el.getAttribute('placeholder') ||
          el.getAttribute('name') ||
          ''
        )
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 120);
        const value =
          el instanceof HTMLInputElement ||
          el instanceof HTMLTextAreaElement ||
          el instanceof HTMLSelectElement
            ? String(el.value || '').slice(0, 120)
            : undefined;
        controls.push({ ref, role, label, value });
      }
      const text = visibleText(document.body).replace(/\s+/g, ' ').trim().slice(0, 8000);
      return {
        title: document.title || '',
        url: location.href,
        origin: location.origin,
        text,
        controls,
      };
    },
  });
  activeTab = {
    id: tabId,
    url: checked.url,
    host: checked.host,
    title: result?.title || tab.title || '',
  };
  return { tabId, ...result };
}

async function performControlAction(tabId, ref, kind, payload, request, generation) {
  assertStepRunnable(request, generation);
  const tab = await chrome.tabs.get(tabId);
  const checked = assertTabAccessible(tab);
  guardedTabs.add(tabId);
  assertStepRunnable(request, generation);
  const [{ result: preview }] = await chrome.scripting.executeScript({
    target: { tabId },
    args: [ref],
    func: (targetRef) => {
      const matches = Array.from(
        document.querySelectorAll(`[data-nod-ref="${CSS.escape(targetRef)}"]`),
      );
      if (matches.length !== 1 || !(matches[0] instanceof HTMLElement)) return {};
      const el = matches[0];
      const anchor = el.closest('a[href]');
      const form = el.closest('form');
      const actionAttr =
        el.getAttribute('formaction') || (form ? form.getAttribute('action') : null);
      let formTarget = null;
      if (actionAttr) {
        try {
          formTarget = new URL(actionAttr, location.href).href;
        } catch {}
      }
      return {
        href: anchor instanceof HTMLAnchorElement ? anchor.href : null,
        formTarget,
      };
    },
  });
  if (typeof preview?.href === 'string' && /^https?:/i.test(preview.href)) {
    const hrefChecked = checkPublicHttpUrl(preview.href);
    if (!hrefChecked.ok) throw new Error(`POLICY_DENIED: ${hrefChecked.reason}`);
  }
  if (typeof preview?.formTarget === 'string' && /^https?:/i.test(preview.formTarget)) {
    const formChecked = checkPublicHttpUrl(preview.formTarget);
    if (!formChecked.ok) throw new Error(`POLICY_DENIED: ${formChecked.reason}`);
  }
  assertStepRunnable(request, generation);
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId },
    args: [ref, kind, payload || {}],
    func: (targetRef, actionKind, data) => {
      if (typeof data.expectedUrl === 'string' && location.href !== data.expectedUrl) {
        return { error: 'STALE_REF: The page URL changed since the last snapshot.' };
      }
      const matches = Array.from(
        document.querySelectorAll(`[data-nod-ref="${CSS.escape(targetRef)}"]`),
      );
      if (matches.length !== 1 || !(matches[0] instanceof HTMLElement)) {
        return { error: 'STALE_REF: Control is no longer uniquely present on the page.' };
      }
      const el = matches[0];
      if (el instanceof HTMLInputElement && el.type.toLowerCase() === 'password') {
        return { error: 'POLICY_DENIED: Nod cannot interact with password fields.' };
      }
      const ac = el.getAttribute('autocomplete') || '';
      if (/password|cc-|one-time-code/i.test(ac)) {
        return { error: 'POLICY_DENIED: Nod cannot interact with sensitive fields.' };
      }
      const tag = el.tagName.toLowerCase();
      const role = el.getAttribute('role') || tag;
      const visible = Reflect.get(el, 'innerText');
      const label = (
        el.getAttribute('aria-label') ||
        (el.isContentEditable
          ? ''
          : (typeof visible === 'string' ? visible : '') || el.textContent || '') ||
        el.getAttribute('placeholder') ||
        el.getAttribute('name') ||
        ''
      )
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 120);
      if (typeof data.expectedRole === 'string' && role !== data.expectedRole) {
        return { error: 'STALE_REF: The control role changed since approval.' };
      }
      if (typeof data.expectedLabel === 'string' && label !== data.expectedLabel) {
        return { error: 'STALE_REF: The control label changed since approval.' };
      }
      el.scrollIntoView({ block: 'center', inline: 'nearest' });
      if (actionKind === 'click') {
        el.click();
        return { ok: true, url: location.href, title: document.title || '' };
      }
      if (actionKind === 'type') {
        if (
          !(el instanceof HTMLInputElement) &&
          !(el instanceof HTMLTextAreaElement) &&
          !el.isContentEditable
        ) {
          return {
            error:
              'POLICY_DENIED: Nod can only type into text inputs, textareas, or editable fields.',
          };
        }
        el.focus();
        if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
          el.value = String(data.text || '');
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        } else {
          el.textContent = String(data.text || '');
          el.dispatchEvent(new Event('input', { bubbles: true }));
        }
        return { ok: true, url: location.href, title: document.title || '' };
      }
      if (actionKind === 'press') {
        el.focus();
        const key = String(data.key || 'Enter');
        const down = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
        const notPrevented = el.dispatchEvent(down);
        el.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true }));
        if (
          key === 'Enter' &&
          notPrevented &&
          !(el instanceof HTMLTextAreaElement) &&
          !el.isContentEditable &&
          el.closest('form')
        ) {
          el.closest('form').requestSubmit();
        }
        return { ok: true, url: location.href, title: document.title || '' };
      }
      return { error: 'Unsupported action.' };
    },
  });
  if (result?.error) throw new Error(result.error);
  const finalChecked = checkPublicHttpUrl(result?.url || checked.url);
  if (!finalChecked.ok) throw new Error(`POLICY_DENIED: ${finalChecked.reason}`);
  activeTab = {
    id: tabId,
    url: finalChecked.url,
    host: finalChecked.host,
    title: result?.title || '',
  };
  return { tabId, ...result };
}

async function runOp(request) {
  const op = request.op;
  const generation = stopGeneration;
  if (op === 'stop' || op === 'idle') {
    if (op === 'stop') stopGeneration += 1;
    activeTab = null;
    guardedTabs.clear();
    return { stopped: true };
  }
  if (op === 'cancel') {
    if (typeof request.step === 'string') {
      cancelledSteps.add(request.step);
      if (cancelledSteps.size > 200) {
        const oldest = cancelledSteps.values().next().value;
        if (oldest) cancelledSteps.delete(oldest);
      }
    } else {
      stopGeneration += 1;
      activeTab = null;
      guardedTabs.clear();
    }
    return { cancelled: true };
  }
  if (op === 'disconnect') {
    pausedByHost = true;
    stopGeneration += 1;
    activeTab = null;
    guardedTabs.clear();
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    return { disconnected: true };
  }
  assertStepRunnable(request, generation);
  if (op === 'status') {
    return {
      connected,
      version: extensionVersion(),
      profileName: 'Chrome',
      activeTab,
      managedTabCount: managedTabs.size,
    };
  }
  if (op === 'tabs') {
    const all = await chrome.tabs.query({});
    return {
      tabs: all
        .filter((t) => typeof t.id === 'number' && checkPublicHttpUrl(t.url || '').ok)
        .map((t) => ({
          tabId: t.id,
          title: t.title || '',
          url: t.url || '',
          active: Boolean(t.active),
          managed: managedTabs.has(t.id),
        })),
    };
  }
  if (op === 'open') {
    const checked = checkPublicHttpUrl(String(request.url || ''));
    if (!checked.ok) throw new Error(`POLICY_DENIED: ${checked.reason}`);
    const created = await chrome.tabs.create({ url: checked.url, active: false });
    if (typeof created.id === 'number') {
      managedTabs.add(created.id);
      guardedTabs.add(created.id);
      await ensureNodGroup(created.id);
      const loaded = await waitForTabComplete(created.id);
      const finalChecked = checkPublicHttpUrl(loaded.url || checked.url);
      if (!finalChecked.ok) {
        managedTabs.delete(created.id);
        await chrome.tabs.remove(created.id).catch(() => {});
        throw new Error(`POLICY_DENIED: Redirected to a blocked address (${finalChecked.reason}).`);
      }
      activeTab = {
        id: created.id,
        url: finalChecked.url,
        host: finalChecked.host,
        title: loaded.title || '',
      };
      return { tabId: created.id, url: finalChecked.url, title: loaded.title || '' };
    }
    throw new Error('Chrome could not open a tab.');
  }
  if (op === 'navigate') {
    const tabId = Number(request.tabId);
    const checked = checkPublicHttpUrl(String(request.url || ''));
    if (!checked.ok) throw new Error(`POLICY_DENIED: ${checked.reason}`);
    guardedTabs.add(tabId);
    await chrome.tabs.update(tabId, { url: checked.url });
    const loaded = await waitForTabComplete(tabId);
    const finalChecked = checkPublicHttpUrl(loaded.url || checked.url);
    if (!finalChecked.ok) {
      if (managedTabs.has(tabId)) {
        managedTabs.delete(tabId);
        await chrome.tabs.remove(tabId).catch(() => {});
      } else {
        await chrome.tabs.update(tabId, { url: 'about:blank' }).catch(() => {});
      }
      activeTab = null;
      throw new Error(`POLICY_DENIED: Redirected to a blocked address (${finalChecked.reason}).`);
    }
    activeTab = {
      id: tabId,
      url: finalChecked.url,
      host: finalChecked.host,
      title: loaded.title || '',
    };
    return { tabId, url: finalChecked.url, title: loaded.title || '' };
  }
  if (op === 'snapshot') return snapshotTab(Number(request.tabId));
  if (op === 'click') {
    return performControlAction(
      Number(request.tabId),
      String(request.ref || ''),
      'click',
      {
        expectedUrl: request.expectedUrl,
        expectedRole: request.expectedRole,
        expectedLabel: request.expectedLabel,
      },
      request,
      generation,
    );
  }
  if (op === 'type') {
    return performControlAction(
      Number(request.tabId),
      String(request.ref || ''),
      'type',
      {
        text: request.text,
        expectedUrl: request.expectedUrl,
        expectedRole: request.expectedRole,
        expectedLabel: request.expectedLabel,
      },
      request,
      generation,
    );
  }
  if (op === 'press') {
    return performControlAction(
      Number(request.tabId),
      String(request.ref || ''),
      'press',
      {
        key: request.key,
        expectedUrl: request.expectedUrl,
        expectedRole: request.expectedRole,
        expectedLabel: request.expectedLabel,
      },
      request,
      generation,
    );
  }
  if (op === 'focus') {
    const tabId = Number(request.tabId);
    const tab = await chrome.tabs.update(tabId, { active: true });
    if (typeof tab?.windowId === 'number') {
      await chrome.windows.update(tab.windowId, { focused: true });
    }
    return { tabId, focused: true };
  }
  if (op === 'close') {
    const tabId = Number(request.tabId);
    if (!managedTabs.has(tabId)) {
      throw new Error('POLICY_DENIED: Nod can only close tabs it opened.');
    }
    managedTabs.delete(tabId);
    await chrome.tabs.remove(tabId);
    if (activeTab?.id === tabId) activeTab = null;
    return { closed: true, tabId };
  }
  throw new Error(`Unknown Chrome operation: ${String(op)}`);
}

async function handleHostMessage(message) {
  if (!message || typeof message !== 'object') return;
  if (message.type === 'disconnected') {
    pausedByHost = true;
    stopGeneration += 1;
    activeTab = null;
    guardedTabs.clear();
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (port) {
      port.disconnect();
      port = null;
    }
    connected = false;
    return;
  }
  if (typeof message.id !== 'string') return;
  const op = message.request?.op;
  try {
    const result = await runOp(message.request || {});
    send({ type: 'response', id: message.id, result });
    if (op === 'disconnect') {
      if (port) {
        port.disconnect();
        port = null;
      }
      connected = false;
    }
  } catch (error) {
    send({
      type: 'response',
      id: message.id,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

chrome.tabs.onRemoved.addListener((tabId) => {
  managedTabs.delete(tabId);
  guardedTabs.delete(tabId);
  if (activeTab?.id === tabId) activeTab = null;
});

function blockPrivateNavigation(tabId, url) {
  if (!guardedTabs.has(tabId)) return;
  if (!url || !/^https?:/i.test(url)) return;
  const checked = checkPublicHttpUrl(url);
  if (checked.ok) return;
  if (managedTabs.has(tabId)) {
    managedTabs.delete(tabId);
    guardedTabs.delete(tabId);
    void chrome.tabs.remove(tabId).catch(() => {});
  } else {
    void chrome.tabs.update(tabId, { url: 'about:blank' }).catch(() => {});
  }
  if (activeTab?.id === tabId) activeTab = null;
}

if (chrome.webNavigation?.onBeforeNavigate) {
  chrome.webNavigation.onBeforeNavigate.addListener((details) => {
    if (details.frameId !== 0) return;
    blockPrivateNavigation(details.tabId, details.url);
  });
}

if (chrome.webNavigation?.onCreatedNavigationTarget) {
  chrome.webNavigation.onCreatedNavigationTarget.addListener((details) => {
    if (!guardedTabs.has(details.sourceTabId)) return;
    guardedTabs.add(details.tabId);
    blockPrivateNavigation(details.tabId, details.url);
  });
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'popup_status') {
    void readDisconnected().then(() => {
      sendResponse({
        connected,
        disconnectedByUser: disconnectedByUser || pausedByHost,
        version: extensionVersion(),
        activeTab,
      });
    });
    return true;
  }
  if (msg?.type === 'popup_stop') {
    stopGeneration += 1;
    activeTab = null;
    guardedTabs.clear();
    send({ type: 'event', event: 'stopped' });
    sendResponse({ ok: true });
    return true;
  }
  if (msg?.type === 'popup_disconnect') {
    void writeDisconnected(true).then(() => {
      activeTab = null;
      guardedTabs.clear();
      if (port) {
        port.disconnect();
        port = null;
      }
      connected = false;
      sendResponse({ ok: true });
    });
    return true;
  }
  if (msg?.type === 'popup_reconnect') {
    pausedByHost = false;
    reconnectDelayMs = 1000;
    void writeDisconnected(false).then(() => {
      void connectNative();
      sendResponse({ ok: true });
    });
    return true;
  }
  return false;
});

chrome.runtime.onInstalled.addListener(() => {
  pausedByHost = false;
  void writeDisconnected(false).then(() => connectNative());
});

chrome.runtime.onStartup.addListener(() => {
  void connectNative();
});

void connectNative();
