import type { FailureLogSink } from '../ports/failure-log.ts';
import { createCommandRedactor } from './redaction.ts';

export * from '../ports/failure-log.ts';

export function testFailureLog(secrets: string[]): FailureLogSink {
  const redact = createCommandRedactor(secrets);
  return (event, error) => {
    if (error instanceof Error) console.error(event, redact(error.stack || error.message));
  };
}
