import { randomUUID } from 'node:crypto';
import type { ChromeBridge } from '../ports/chrome.ts';
import { parentRequests } from './parent-port.ts';

const answerMs = 60_000;
const startMs = 45_000;

export function chromeControl(): ChromeBridge | undefined {
  const request = parentRequests(
    'nod-chrome',
    answerMs,
    'The Chrome browser bridge did not answer within 60 seconds.',
  );
  if (!request) return undefined;
  return {
    request: async (input, signal) => {
      const step = randomUUID();
      const cancel = () => void request({ request: { op: 'cancel', step } }).catch(() => {});
      signal?.addEventListener('abort', cancel, { once: true });
      try {
        return ((
          await request(
            {
              request:
                input.op === 'cancel' ? input : { ...input, step, deadline: Date.now() + startMs },
            },
            signal,
          )
        ).result ?? {}) as Record<string, unknown>;
      } catch (error) {
        if (!signal?.aborted) cancel();
        throw error;
      } finally {
        signal?.removeEventListener('abort', cancel);
      }
    },
  };
}
