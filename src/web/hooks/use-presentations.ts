import { useSyncExternalStore } from 'react';

type Presentations = typeof import('../components/message-presentation');
let loaded: Presentations | null | undefined;
let pending: Promise<void> | undefined;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  pending ??= import('../components/message-presentation')
    .then(
      (module) => {
        loaded = module;
      },
      () => {
        loaded = null;
      },
    )
    .then(() => {
      for (const notify of listeners) notify();
    });
  return () => listeners.delete(listener);
}

function snapshot() {
  return loaded;
}

const inactive = () => () => {};
const empty = () => undefined;

export function usePresentations(needed: boolean) {
  return useSyncExternalStore(needed ? subscribe : inactive, needed ? snapshot : empty, empty);
}
