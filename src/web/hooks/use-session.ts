import { useEffect, useSyncExternalStore } from 'react';
import { sessionStore } from '../lib/session';

export function useSession() {
  const state = useSyncExternalStore(sessionStore.subscribe, sessionStore.getSnapshot);
  useEffect(() => {
    const focus = () => void sessionStore.refresh();
    window.addEventListener('focus', focus);
    return () => window.removeEventListener('focus', focus);
  }, []);
  return {
    ...state,
    refresh: sessionStore.refresh,
    update: async (...args: Parameters<typeof sessionStore.update>) => {
      const owner = sessionStore.getSnapshot().session?.user?.id;
      if (owner && args[0].usageData === false) {
        sessionStore.revokeUsageData(owner);
        window.dispatchEvent(
          new CustomEvent('nod:session-changed', {
            detail: { type: 'usage-data', owner, enabled: false },
          }),
        );
      }
      await sessionStore.update(...args);
      const accepted = sessionStore.getSnapshot().session;
      if (
        owner &&
        args[0].usageData === true &&
        accepted?.user?.id === owner &&
        accepted.settings?.usageData
      )
        window.dispatchEvent(
          new CustomEvent('nod:session-changed', {
            detail: { type: 'usage-data', owner, enabled: true },
          }),
        );
    },
  };
}
