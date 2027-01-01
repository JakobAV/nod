import type { ZodType } from 'zod';
import { api, ApiError, errorMessage, responseMismatch } from './api';

interface PageDataSnapshot<T> {
  data: T | null;
  error: string;
  status?: number;
  loading: boolean;
  refreshing: boolean;
  received?: true;
}

type Entry = {
  snapshot: PageDataSnapshot<unknown>;
  listeners: Set<() => void>;
  generation: number;
  controller?: AbortController;
  pending?: Promise<void>;
  timer?: ReturnType<typeof setTimeout>;
  lastStarted: number;
  needsRefresh: boolean;
  visited: boolean;
  fetchedAt?: number;
  checked: Map<
    ZodType,
    { source: PageDataSnapshot<unknown>; snapshot: PageDataSnapshot<unknown>; mismatch: string }
  >;
};

function createPageDataCache(
  fetcher: (path: string, signal: AbortSignal) => Promise<unknown>,
  refreshIntervalMs = 2000,
) {
  const entries = new Map<string, Entry>();
  let activePaths = 0;
  function refreshActive() {
    for (const [path, value] of entries) {
      if (value.listeners.size) void refresh(path);
    }
  }
  function entry(path: string) {
    let value = entries.get(path);
    if (!value) {
      value = {
        snapshot: { data: null, error: '', loading: true, refreshing: false },
        listeners: new Set(),
        generation: 0,
        lastStarted: 0,
        needsRefresh: false,
        visited: false,
        checked: new Map(),
      };
      entries.set(path, value);
    }
    return value;
  }
  function publish(path: string, value: Entry, snapshot: PageDataSnapshot<unknown>) {
    value.snapshot = snapshot;
    for (const schema of value.checked.keys()) checked(path, value, schema);
    for (const listener of value.listeners) listener();
  }
  function schedule(path: string, value: Entry) {
    if (!value.listeners.size || value.timer || value.pending) return;
    value.timer = setTimeout(
      () => {
        value.timer = undefined;
        if (value.listeners.size && value.needsRefresh) void refresh(path);
      },
      Math.max(0, value.lastStarted + refreshIntervalMs - Date.now()),
    );
  }
  function refresh(path: string, replace = false): Promise<void> {
    const value = entry(path);
    if (value.pending && !replace) return value.pending;
    clearTimeout(value.timer);
    value.timer = undefined;
    value.needsRefresh = false;
    value.controller?.abort();
    const controller = new AbortController();
    value.controller = controller;
    const generation = ++value.generation;
    value.lastStarted = Date.now();
    publish(path, value, {
      ...value.snapshot,
      loading: value.snapshot.data === null,
      refreshing: true,
    });
    const { signal } = controller;
    const deadline = setTimeout(() => {
      controller.abort(
        new DOMException('The page request timed out after 15 seconds.', 'TimeoutError'),
      );
    }, 15_000);
    const pending = Promise.race([
      Promise.resolve().then(() => fetcher(path, signal)),
      new Promise<never>((_, reject) => {
        signal.onabort = () => reject(signal.reason);
      }),
    ])
      .then((data) => {
        if (generation !== value.generation || signal.aborted) return;
        value.fetchedAt = Date.now();
        publish(path, value, {
          data,
          error: '',
          loading: false,
          refreshing: false,
          received: true,
        });
      })
      .catch((cause) => {
        if (generation !== value.generation) return;
        publish(path, value, {
          ...value.snapshot,
          error: errorMessage(cause),
          status: cause instanceof ApiError ? cause.status : undefined,
          loading: false,
          refreshing: false,
        });
      })
      .finally(() => {
        clearTimeout(deadline);
        signal.onabort = null;
        if (generation !== value.generation) return;
        value.pending = undefined;
        value.controller = undefined;
        if (value.needsRefresh) schedule(path, value);
      });
    value.pending = pending;
    return pending;
  }
  function expirePrefetch(path: string, value: Entry) {
    if (!value.visited && value.fetchedAt !== undefined && Date.now() - value.fetchedAt >= 30_000) {
      value.fetchedAt = undefined;
      publish(path, value, {
        data: null,
        error: '',
        loading: true,
        refreshing: !!value.pending,
      });
    }
  }
  function checked(path: string, value: Entry, schema: ZodType) {
    const source = value.snapshot;
    const last = value.checked.get(schema);
    if (last?.source === source) return last.snapshot;
    const mismatch = !source.received
      ? ''
      : last?.source.received && last.source.data === source.data
        ? last.mismatch
        : responseMismatch('GET', path, schema, source.data);
    const snapshot = mismatch
      ? { ...source, data: last?.snapshot.data ?? null, error: source.error || mismatch }
      : source;
    value.checked.set(schema, { source, snapshot, mismatch });
    return snapshot;
  }
  return {
    getSnapshot<T>(path: string, schema?: ZodType<T>) {
      const value = entry(path);
      expirePrefetch(path, value);
      return (schema ? checked(path, value, schema) : value.snapshot) as PageDataSnapshot<T>;
    },
    subscribe(path: string, listener: () => void) {
      const value = entry(path);
      expirePrefetch(path, value);
      const prefetched = !value.visited && !value.snapshot.error && value.fetchedAt !== undefined;
      value.visited = true;
      if (!value.listeners.size) {
        if (++activePaths === 1) window.addEventListener('focus', refreshActive);
        if (!prefetched) void refresh(path);
      }
      value.listeners.add(listener);
      return () => {
        if (!value.listeners.delete(listener)) return;
        if (!value.listeners.size) {
          if (--activePaths === 0) window.removeEventListener('focus', refreshActive);
          clearTimeout(value.timer);
          value.timer = undefined;
        }
      };
    },
    refresh,
    clear() {
      for (const [path, value] of entries) {
        value.generation++;
        value.controller?.abort();
        clearTimeout(value.timer);
        value.controller = undefined;
        value.pending = undefined;
        value.timer = undefined;
        value.needsRefresh = false;
        publish(path, value, { data: null, error: '', loading: true, refreshing: false });
      }
      entries.clear();
    },
    revalidateActive(prefix = '') {
      for (const [path, value] of entries) {
        if (!path.startsWith(prefix)) continue;
        if (!value.listeners.size) {
          if (!value.visited || value.pending) {
            value.generation++;
            value.controller?.abort();
            value.controller = undefined;
            value.pending = undefined;
            value.fetchedAt = undefined;
            publish(path, value, { data: null, error: '', loading: true, refreshing: false });
          }
          continue;
        }
        value.needsRefresh = true;
        schedule(path, value);
      }
    },
    update<T>(path: string, update: (current: T | null) => T | null, schema?: ZodType<T>) {
      const value = entry(path);
      if (schema) expirePrefetch(path, value);
      value.generation++;
      value.controller?.abort();
      value.controller = undefined;
      value.pending = undefined;
      clearTimeout(value.timer);
      value.timer = undefined;
      value.needsRefresh = false;
      const current = schema ? checked(path, value, schema) : value.snapshot;
      const data = update(current.data as T | null);
      value.fetchedAt = Date.now();
      const received = data !== null || value.snapshot.received;
      publish(path, value, {
        data,
        error: '',
        loading: false,
        refreshing: false,
        ...(received && { received }),
      });
    },
  };
}

export const pageDataCache = createPageDataCache((path, signal) => api(path, { signal }));
