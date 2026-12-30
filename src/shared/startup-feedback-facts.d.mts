export function startupWslCode(value: unknown): string | undefined;
export function startupCommand(...words: unknown[]): string | undefined;
export type StartupErrorFacts = {
  detailsOmitted: true;
  class?: string;
  errno?: string;
  syscall?: string;
  httpStatus?: number;
  exitCode?: number;
  signal?: string;
  code?: string;
  sqlState?: string;
  reason?: string;
  step?: string;
  source?: string;
  command?: string;
  wslCode?: string;
  nativeCode?: number;
  nativeDomain?: string;
  drive?: string;
  freeMb?: number;
  neededMb?: number;
  bootStage?: string;
  container?: string;
  containerState?: string;
  containerExitCode?: number;
  outOfMemory?: boolean;
};
export type StartupEventFacts = {
  event: string;
  textOmitted: true;
  error?: StartupErrorFacts;
  phase?: string;
  stage?: string;
  step?: string;
  repair?: string;
  worked?: boolean;
  automatic?: boolean;
  dataInComputer?: boolean;
  steps?: Record<string, number>;
  host?: Record<string, string | number | boolean>;
  pageLoaded?: boolean;
  lost?: string;
  update?: string;
  applied?: boolean;
  durationMs?: number;
  firstDurationMs?: number;
  firstAgeMs?: number;
  count?: number;
  exitCode?: number;
  signal?: string;
  httpStatus?: number;
};
export type StartupStatusFacts = {
  phase: string;
  stage: string;
  runtimePhase: string;
  errorPresent: boolean;
  detailsOmitted: true;
  failure?: StartupErrorFacts;
};
export function startupErrorFacts(value: unknown): StartupErrorFacts;
export function startupStatusFacts(value: unknown): StartupStatusFacts;
export function startupEventFacts(event?: unknown, details?: unknown): StartupEventFacts;
export function startupLogFacts(value: unknown): {
  status: 'unavailable' | 'collected';
  truncated?: boolean;
  entries: Array<StartupEventFacts & { ageMs: number }>;
};
export function createStartupRecord(options?: {
  now?: () => number;
  limit?: number;
  bytes?: number;
}): {
  add(details?: unknown): StartupEventFacts;
  snapshot(): { truncated: boolean; entries: Array<StartupEventFacts & { ageMs: number }> };
};
export function startupLine(text: string, facts: StartupEventFacts): string;
export function startupLineFacts(line: string): StartupEventFacts | undefined;
export function collapseStartupLines<T>(
  rows: T[],
  text?: (row: T) => string,
): Array<{ row: T; first: T; count: number }>;
declare const FactsError: new (message?: string) => Error & StartupErrorFacts;
export class StartupFeedbackError extends FactsError {
  startupReason?: string;
  errors?: StartupErrorFacts[];
  constructor(reason: string, cause?: unknown);
}
export function startupFailureMessage(error: unknown): string;
export function startupReceiptFacts(
  value: unknown,
  submissionId: string,
): import('./feedback.ts').FeedbackReceipt;
