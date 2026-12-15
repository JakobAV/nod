import { initializeTheme } from './lib/theme-state';
import { initializeFocusVisibility } from './lib/focus';
import { claimAccess, sessionStore } from './lib/session';
import { recordFeedbackError } from './lib/feedback-errors';
import './lib/fonts';

initializeTheme();
initializeFocusVisibility();
window.addEventListener('error', (event) =>
  recordFeedbackError('error', event.error ?? event.message),
);
window.addEventListener('unhandledrejection', (event) =>
  recordFeedbackError('rejection', event.reason),
);
if (window.location.pathname === '/trust')
  window.history.replaceState(
    null,
    '',
    `${window.location.search.startsWith('?add=') ? `/vault${window.location.search}` : '/usage'}${window.location.hash}`,
  );
window.addEventListener('hashchange', async () => {
  if (await claimAccess()) await sessionStore.refresh();
});
export const accessReady = claimAccess().finally(() => {
  const unauthorized = () => void sessionStore.refresh({ conceal: true });
  const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('nod.auth');
  if (channel)
    channel.onmessage = ({ data }: MessageEvent<unknown>) => {
      if (
        data &&
        typeof data === 'object' &&
        'type' in data &&
        data.type === 'usage-data' &&
        'owner' in data &&
        typeof data.owner === 'string' &&
        'enabled' in data &&
        typeof data.enabled === 'boolean'
      ) {
        if (!data.enabled) {
          sessionStore.revokeUsageData(data.owner, false);
          void sessionStore.refresh();
        } else void sessionStore.refresh({ grantUsageData: data.owner });
      } else void sessionStore.refresh({ conceal: true });
    };
  const changed = (event: Event) =>
    channel?.postMessage(event instanceof CustomEvent ? event.detail : 'changed');
  window.addEventListener('nod:unauthorized', unauthorized);
  window.addEventListener('nod:session-changed', changed);
});

export const sessionReady = accessReady.then(() =>
  sessionStore.refresh({ chat: location.pathname === '/' }),
);
void sessionReady.then((ready) => {
  if (!ready || location.pathname !== '/') return;
  const { session } = sessionStore.getSnapshot();
  if (!session?.user || !session.settings?.onboardingCompleted) return;
  const editor = document.querySelector<HTMLLinkElement>('link#chat-editor');
  if (editor) editor.rel = 'modulepreload';
});
