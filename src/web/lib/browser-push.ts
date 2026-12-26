import { api } from './api';

const clickHandlers = new Map<string, { click: string; run: () => void }>();
let worker:
  Promise<{ registration: ServiceWorkerRegistration; client: string } | undefined> | undefined;

function notificationWorker() {
  worker ??= (async () => {
    if (!('serviceWorker' in window.navigator)) return undefined;
    try {
      const container = window.navigator.serviceWorker;
      container.addEventListener('message', (event: MessageEvent) => {
        const data: unknown = event.data;
        if (!data || typeof data !== 'object' || !('click' in data)) return;
        const entry = [...clickHandlers].find(([, handler]) => handler.click === data.click);
        if (!entry) return;
        clickHandlers.delete(entry[0]);
        entry[1].run();
      });
      await container.register('/sw.js');
      const registration = await container.ready;
      const active = registration.active;
      if (!active) return undefined;
      const client = await new Promise<string>((resolve) => {
        const channel = new MessageChannel();
        channel.port1.onmessage = (event: MessageEvent) => resolve(String(event.data));
        active.postMessage(null, [channel.port2]);
      });
      return { registration, client };
    } catch {
      return undefined;
    }
  })();
  return worker;
}

const pushKey = 'nod.browser-push';
let pushSync = Promise.resolve(false);

async function pushSubscription(create: boolean) {
  if (!('PushManager' in window) || !/Android/i.test(window.navigator.userAgent)) return null;
  const fallback = await notificationWorker();
  if (!fallback) return null;
  const manager = fallback.registration.pushManager;
  const existing = await manager.getSubscription();
  if (!create) return existing;
  const { publicKey } = await api<{ publicKey: string }>('/api/push');
  const key = existing?.options.applicationServerKey;
  if (
    existing &&
    key &&
    btoa(String.fromCharCode(...new Uint8Array(key)))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '') === publicKey
  )
    return existing;
  await existing?.unsubscribe();
  return manager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey });
}

export async function pushRegistered() {
  const subscription = await pushSubscription(false).catch(() => null);
  return !!subscription && window.localStorage.getItem(pushKey) === subscription.endpoint;
}

export function syncBrowserPush(enabled: () => boolean) {
  pushSync = pushSync
    .catch(() => false)
    .then(async () => {
      const subscription = await pushSubscription(enabled()).catch(() => null);
      if (!subscription) return false;
      const body = JSON.stringify({ endpoint: subscription.endpoint });
      if (enabled()) {
        await api('/api/push', { method: 'PUT', body });
        if (!enabled()) return false;
        window.localStorage.setItem(pushKey, subscription.endpoint);
        return true;
      }
      window.localStorage.removeItem(pushKey);
      await api('/api/push', { method: 'DELETE', body }).catch(() => {});
      await subscription.unsubscribe();
      return false;
    });
  return pushSync;
}

export async function showNotification(
  tag: string,
  body: string,
  keep: () => boolean,
  onclick?: () => void,
) {
  const options = {
    silent: true,
    body,
    icon: new URL('/nod-logo.png', window.location.origin).href,
    tag,
  };
  try {
    const notification = new window.Notification('Nod', options);
    notification.onshow = () => {
      if (!keep()) notification.close();
    };
    if (onclick)
      notification.onclick = () => {
        notification.close();
        onclick();
      };
    return notification;
  } catch (error) {
    const fallback = await notificationWorker();
    if (!fallback) throw error;
    if (!keep()) return undefined;
    const click = window.crypto.randomUUID();
    if (onclick) clickHandlers.set(tag, { click, run: onclick });
    else clickHandlers.delete(tag);
    const shown = await fallback.registration
      .showNotification('Nod', { ...options, data: { click, client: fallback.client } })
      .then(() => fallback.registration.getNotifications({ tag }))
      .then(([notification]) => notification)
      .catch(() => undefined);
    if (!shown || !keep()) {
      if (clickHandlers.get(tag)?.click === click) clickHandlers.delete(tag);
      shown?.close();
      if (!shown) throw error;
      return undefined;
    }
    return shown;
  }
}
