import { randomUUID } from 'node:crypto';
import { link, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export function observeMainRenderer(window, captureDesktopEvent) {
  let stalledAt;
  let reportedStall = false;
  window.on('unresponsive', () => {
    if (stalledAt !== undefined) return;
    stalledAt = Date.now();
    if (!reportedStall) captureDesktopEvent('renderer_unresponsive', {});
  });
  window.on('responsive', () => {
    if (stalledAt === undefined) return;
    const elapsed = Date.now() - stalledAt;
    stalledAt = undefined;
    if (reportedStall) return;
    reportedStall = true;
    captureDesktopEvent('renderer_recovered', {
      duration_bucket: elapsed < 10_000 ? 'under_10s' : elapsed < 60_000 ? '10s_to_1m' : '1m_plus',
    });
  });

  const contents = window.webContents;
  const pending = new Set(['frame', 'input']);
  const acknowledge = (event, channel, evidence) => {
    if (channel !== 'nod:renderer-responsive' || event.senderFrame !== contents.mainFrame) return;
    if (!pending.delete(evidence)) return;
    captureDesktopEvent('renderer_responsive_after_120s', {
      evidence,
      stalled: reportedStall || stalledAt !== undefined,
    });
    if (!pending.size) contents.off('ipc-message', acknowledge);
  };
  captureDesktopEvent('renderer_ready', {});
  const timer = setTimeout(() => {
    if (window.isDestroyed() || contents.isDestroyed()) return;
    contents.on('ipc-message', acknowledge);
    contents.send('nod:check-responsiveness');
  }, 120_000);
  timer.unref?.();
  window.once('closed', () => {
    clearTimeout(timer);
    contents.off('ipc-message', acknowledge);
  });
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function createDesktopAnalytics(path, { packaged = false, env = process.env } = {}) {
  let configuration;
  return () => {
    configuration ??= (async () => {
      let id = env.NOD_ANALYTICS_ID;
      if (id && !uuid.test(id)) throw new Error('The analytics installation ID is invalid.');
      if (!id) {
        await mkdir(dirname(path), { recursive: true, mode: 0o700 });
        const temporary = `${path}.${randomUUID()}.pending`;
        try {
          await writeFile(temporary, randomUUID(), { flag: 'wx', mode: 0o600 });
          await link(temporary, path).catch((error) => {
            if (error.code !== 'EEXIST') throw error;
          });
        } finally {
          await rm(temporary, { force: true });
        }
        id = (await readFile(path, 'utf8')).trim();
        if (!uuid.test(id)) throw new Error('The analytics installation ID is invalid.');
      }
      return {
        enabled:
          env.NOD_ANALYTICS_ENABLED === 'true' ||
          (env.NOD_ANALYTICS_ENABLED !== 'false' && packaged),
        distinctId: `local:${id.toLowerCase()}`,
      };
    })();
    return configuration;
  };
}
