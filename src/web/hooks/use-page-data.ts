import { useCallback, useSyncExternalStore } from 'react';
import type { ZodType } from 'zod';
import { pageDataCache } from '../lib/page-data-cache';

export function usePageData<T>(path: string, schema?: ZodType<T>) {
  const subscribe = useCallback(
    (listener: () => void) => pageDataCache.subscribe(path, listener),
    [path],
  );
  const snapshot = useCallback(() => pageDataCache.getSnapshot<T>(path, schema), [path, schema]);
  const data = useSyncExternalStore(subscribe, snapshot, snapshot);
  const refresh = useCallback(() => pageDataCache.refresh(path, true), [path]);
  const update = useCallback(
    (change: (current: T | null) => T | null) => pageDataCache.update(path, change, schema),
    [path, schema],
  );
  return { ...data, refresh, update };
}

export function prefetchPageData(paths: string[]) {
  for (const path of paths) void pageDataCache.refresh(path);
}
