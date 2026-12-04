import { feedbackClient } from './feedback-client';
import { recordFeedbackError } from './feedback-errors';
import { sessionStore } from './session';

export function subscribeAppEvents(
  accountId: string | undefined,
  handlers: {
    open(): void;
    error(): void;
    message(event: MessageEvent<string>): void;
  },
) {
  const acceptedSession = sessionStore.getSnapshot();
  const epoch = acceptedSession.epoch;
  const owner = accountId ?? acceptedSession.session?.user?.id ?? '';
  let disposed = false;
  let source: EventSource | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let delay = 1000;
  let lastSessionRefresh = 0;
  function current() {
    const session = sessionStore.getSnapshot();
    return (
      !disposed && Boolean(owner) && session.session?.user?.id === owner && session.epoch === epoch
    );
  }
  function clearRetry() {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  }
  function schedule() {
    if (!current() || timer !== undefined) return;
    timer = setTimeout(() => {
      timer = undefined;
      if (current() && (!source || source.readyState === EventSource.CLOSED)) connect();
    }, delay);
    delay = Math.min(delay * 2, 30_000);
  }
  function release() {
    source?.close();
    feedbackClient.sources = feedbackClient.sources.filter((item) => item !== source);
  }
  function wake() {
    if (!current()) return;
    delay = 1000;
    if (!source || source.readyState === EventSource.CLOSED) {
      clearRetry();
      connect();
    }
  }
  function connect() {
    if (!current()) return;
    release();
    const events = new EventSource(`/api/events?account=${encodeURIComponent(owner)}`);
    source = events;
    feedbackClient.sources.push(events);
    let opened = false;
    const accepted = () => current() && source === events;
    events.onopen = () => {
      if (!accepted()) return;
      clearRetry();
      delay = 1000;
      opened = true;
      handlers.open();
    };
    events.onerror = () => {
      if (!accepted()) return;
      const closed = events.readyState === EventSource.CLOSED || events.readyState === 0;
      feedbackClient.streamReconnects++;
      recordFeedbackError(
        'error',
        `stream ${opened ? 'closed' : 'reconnect failed'}: ${
          navigator.onLine ? '' : 'offline, '
        }${closed ? 'retry scheduled' : 'browser reconnecting'}`,
      );
      opened = false;
      handlers.error();
      const now = Date.now();
      if (now - lastSessionRefresh >= 5_000) {
        lastSessionRefresh = now;
        void sessionStore.refresh();
      }
      if (closed) {
        release();
        schedule();
      }
    };
    events.onmessage = (event) => {
      if (!accepted()) return;
      feedbackClient.lastEventAt = Date.now();
      handlers.message(event);
    };
  }
  function onVisibility() {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') wake();
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('online', wake);
    if (typeof document !== 'undefined')
      document.addEventListener('visibilitychange', onVisibility);
  }
  function dispose() {
    disposed = true;
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', wake);
      if (typeof document !== 'undefined')
        document.removeEventListener('visibilitychange', onVisibility);
    }
    clearRetry();
    release();
    source = undefined;
    unsubscribe();
  }
  const unsubscribe = sessionStore.subscribe(() => {
    if (!current()) dispose();
  });
  connect();
  return dispose;
}
