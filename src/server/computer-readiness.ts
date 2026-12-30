type Failure = { code?: string; message: string };
type Waiter = { resolve(): void; reject(error: Error): void };

export type ComputerUpdate = { ready: true } | { preparing: true } | { error: Failure };

const retryWaitMs = 30_000;

export function createComputerReadiness(request?: (need: 'start' | 'check') => void) {
  let state: 'preparing' | 'ready' | 'error' = 'preparing';
  let failure: Failure | undefined;
  let asked = false;
  const waiters = new Set<Waiter>();
  const failed = (error: Failure) =>
    Object.assign(new Error(`Nod’s private computer is unavailable. ${error.message}`), {
      code: error.code,
    });
  return {
    available: () => state === 'ready',
    update(next: ComputerUpdate) {
      asked = false;
      if ('preparing' in next) {
        state = 'preparing';
        return;
      }
      failure = 'error' in next ? next.error : undefined;
      state = failure ? 'error' : 'ready';
      for (const waiter of [...waiters])
        if (failure) waiter.reject(failed(failure));
        else waiter.resolve();
    },
    lost() {
      if (!request || state !== 'ready') return;
      state = 'preparing';
      request('check');
    },
    ready(signal?: AbortSignal): Promise<void> {
      if (signal?.aborted) return Promise.reject(signal.reason);
      if (state === 'ready') return Promise.resolve();
      const known = failure;
      if (known && !request) return Promise.reject(failed(known));
      return new Promise<void>((resolve, reject) => {
        const finish = (action: () => void) => {
          waiters.delete(waiter);
          clearTimeout(timer);
          signal?.removeEventListener('abort', abort);
          action();
        };
        const abort = () => finish(() => reject(signal!.reason));
        const waiter: Waiter = {
          resolve: () => finish(resolve),
          reject: (error) => finish(() => reject(error)),
        };
        const timer = known && setTimeout(() => waiter.reject(failed(known)), retryWaitMs);
        signal?.addEventListener('abort', abort, { once: true });
        waiters.add(waiter);
        if (state !== 'error' || asked) return;
        asked = true;
        request?.('start');
      });
    },
  };
}
