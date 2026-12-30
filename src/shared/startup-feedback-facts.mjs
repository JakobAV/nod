import { failureReasons } from './failures.mjs';

const phases = new Set([
  'idle',
  'preparing',
  'starting',
  'ready',
  'error',
  'updating',
  'stopping',
  'downloading',
  'verifying',
  'install',
  'installing',
]);
const stages = new Set([
  'computer',
  'runtime',
  'engine',
  'storage',
  'download',
  'extract',
  'install',
  'update',
  'connect',
  'health',
  'ready',
]);
const events = new Set([
  'database_ready',
  'database_failed',
  'database_restarted',
  'database_moved',
  'database_restart_failed',
  'runtime_prepare',
  'runtime_ready',
  'runtime_failed',
  'runtime_lost',
  'runtime_steps',
  'computer_facts',
  'engine_start',
  'engine_step',
  'engine_exit',
  'health_timeout',
  'renderer_timeout',
  'renderer_load_failed',
  'renderer_unresponsive',
  'renderer_responsive',
  'renderer_stopped',
  'wake_recovery',
  'startup_failed',
  'repair',
  'reset_offered',
  'reset_chosen',
  'reset_finished',
  'reset_failed',
  'update',
]);
const syscalls = new Set([
  'open',
  'read',
  'write',
  'rename',
  'unlink',
  'mkdir',
  'rmdir',
  'stat',
  'lstat',
  'fsync',
  'close',
  'connect',
  'getaddrinfo',
  'spawn',
  'kill',
]);
const signals = new Set([
  'SIGINT',
  'SIGTERM',
  'SIGKILL',
  'SIGABRT',
  'SIGSEGV',
  'SIGBUS',
  'SIGILL',
  'SIGFPE',
  'SIGHUP',
  'SIGQUIT',
  'SIGPIPE',
]);
const steps = new Set([
  'wsl',
  'profile',
  'assets',
  'download',
  'extract',
  'import',
  'update',
  'start',
  'storage',
  'workspace',
  'browser',
  'ready',
  'loading',
  'loaded',
  'database',
  'threads',
  'memory',
  'apps',
  'listening',
  'check',
  'create',
]);
const failures = new Set(failureReasons);
const repairs = new Set([
  'retry',
  'guest-restart',
  'boot-writable',
  'image-reload',
  'store-rebuild',
  'disk-grow',
  'volume-rescue',
  'computer-adopted',
  'computer-replaced',
  'database-password',
  'database-restored',
  'leftover-stopped',
  'settings-reset',
  'other',
]);
const losses = new Set(['wake', 'engine', 'holder-exit', 'other']);
const commandWords = new Set(
  `limactl docker wsl initdb pg_ctl postgres powershell shell bash sudo exec run create start
  stop restart kill rm list ls load save inspect image network volume container info events logs ps prune
  status import import-in-place export mount unregister terminate install update delete factory-reset disk
  windows-guest tar cat pg_isready pg_dump psql iptables systemctl`.split(/\s+/),
);
const updates = new Set([
  'check-started',
  'check-finished',
  'download-started',
  'download-finished',
  'install-started',
  'installer-launched',
  'installer-running',
  'installer-check-failed',
  'install-failed',
  'installed',
  'quit-and-install',
  'restart-requested',
  'restart-deferred',
  'runtime-repair',
  'repair-started',
  'native-error',
  'error',
]);
const drives = new Set(['profile', 'computer', 'guest']);
const containers = new Set(['workspace', 'browser', 'postgres']);
const containerStates = new Set([
  'created',
  'running',
  'paused',
  'restarting',
  'removing',
  'exited',
  'dead',
]);
const bootStages = new Set([
  'silent',
  'kernel-panic',
  'filesystem-error',
  'emergency',
  'login',
  'other',
]);
const computers = new Set(['missing', 'damaged', 'unfinished', 'ready']);
const computerFlags = ['computerDisk', 'otherDrive', 'remote'];
const computerSizes = ['memory', 'profileFree', 'computerFree'];
const computerVersions = ['osVersion', 'wslVersion', 'wslKernelVersion'];
const reasons = {
  status_regular: 'The saved report status is not one regular file.',
  status_changed: 'The saved report status changed. Check it again.',
  status_large: 'The saved report status is larger than 1024 bytes.',
  status_json: 'The saved report status has invalid JSON.',
  status_fields: 'The saved report status has invalid fields.',
  status_read: 'The saved report status could not be read.',
  status_check: 'Check the saved report status again before starting a new report.',
  preserve_large: 'The saved report status is too large to preserve automatically.',
  disabled: 'Bug reports are turned off.',
  previous_status: 'Check the previous report status before starting another report.',
  report_large: 'The startup report is too large. Continue without the report.',
  review_required: 'Review the report again before sending it.',
  previous_send: 'Check the previous report status before sending another report.',
  rollback_failed:
    'The report was not sent. The previous saved report status could not be restored.',
  original_required: 'Check the original report before sending its attachment again.',
  partial_required: 'Check the report status before sending its attachment again.',
  bytes_unavailable:
    'The original report bytes are no longer available. Start a new report to review new bytes.',
  helper_initialized: 'The report helper is already open.',
  action_unavailable: 'This report action is unavailable.',
  collector_https: 'Feedback URLs must use HTTPS without credentials, queries or fragments.',
  collector_prefix: 'The feedback receipt prefix must name an issue collection ending in /.',
  collector_required: 'Set NOD_FEEDBACK_RECEIPT_URL_PREFIX when using a custom feedback intake.',
};

function data(value, key) {
  try {
    for (let depth = 0; value && typeof value === 'object' && depth < 5; depth++) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (descriptor) return 'value' in descriptor ? descriptor.value : undefined;
      value = Object.getPrototypeOf(value);
    }
  } catch {}
}

const choice = (set, value) => (typeof value === 'string' && set.has(value) ? value : undefined);
const shaped = (pattern, value) =>
  typeof value === 'string' && pattern.test(value) ? value : undefined;
const errorClass = /^(?:error|(?:[A-Z][A-Za-z0-9]{0,39})?Error)$/;
const sqlState = /^(?:0[0-389ABFLPZ]|2[0-8BDF]|3[489BDF]|4[024]|5[34578]|F0|HV|P0|XX)[0-9A-Z]{3}$/;
const errnoShape = /^(?:E[A-Z0-9]{1,15}|EAI_[A-Z]{1,12}|(?:UND_)?ERR_[A-Z0-9_]{1,60})$/;
const codeShape = /^[A-Z][A-Z0-9_]{2,63}$/;
const wslShape = /^(?:[A-Z][A-Z0-9_]{1,63}|0x[0-9A-Fa-f]{8})$/;
const sourceShape =
  /^(?:desktop\/(?:main|runtime)|src\/(?:server|shared|providers|ports))(?:\/[a-z0-9-]+){1,3}\.(?:mjs|ts):\d{1,5}$/;
const domainShape = /^(?:NS|SQRL)[A-Za-z]{3,50}Domain$/;
const integer = (value, min, max) =>
  Number.isSafeInteger(value) && value >= min && value <= max ? value : undefined;

const flag = (value) => (typeof value === 'boolean' ? value : undefined);
const megabytes = (value, key) =>
  integer(data(value, `${key}Mb`), 0, 1e9) ??
  integer(Math.floor(data(value, `${key}Bytes`) / 1048576), 0, 1e9);
const command = (value) =>
  typeof value === 'string' &&
  value.length <= 80 &&
  value.split(' ').every((word) => commandWords.has(word))
    ? value
    : undefined;

const nativeStack = Object.getOwnPropertyDescriptor(new Error(), 'stack')?.get;

function source(error) {
  try {
    const stack = Object.getOwnPropertyDescriptor(error, 'stack');
    const text = stack?.value ?? (nativeStack && stack?.get === nativeStack && error.stack);
    if (typeof text !== 'string') return;
    for (const line of text.split('\n').slice(1)) {
      const frame = /^ {4}at .*[\\/](app|desktop|src)[\\/](.+?):(\d+):\d+\)?$/.exec(line);
      const path = frame && `${frame[1]}/${frame[2]}:${frame[3]}`.replaceAll('\\', '/');
      const found = shaped(sourceShape, path?.replace(/^app\//, 'desktop/'));
      if (found) return found;
    }
  } catch {}
}

export const startupWslCode = (value) => shaped(wslShape, value);

export const startupCommand = (...words) =>
  words
    .map((word) =>
      String(word)
        .split(/[\\/]/)
        .at(-1)
        .toLowerCase()
        .replace(/^--?|\.(?:exe|py)$/g, ''),
    )
    .filter((word) => commandWords.has(word))
    .slice(0, 6)
    .join(' ') || undefined;

export function startupErrorFacts(value) {
  const result = { detailsOmitted: true };
  const errors = data(value, 'errors');
  const chain = [];
  for (
    let item = Array.isArray(errors) ? data(errors, '0') : value;
    item && typeof item === 'object' && chain.length < 5;
    item = data(item, 'cause')
  )
    chain.push(item);
  chain.push(value);
  for (const item of chain)
    for (const [key, selected] of Object.entries(ownErrorFacts(item))) result[key] ??= selected;
  if (result.code) delete result.source;
  return result;
}

function ownErrorFacts(value) {
  const result = {};
  const errno = shaped(errnoShape, data(value, 'errno')) ?? shaped(errnoShape, data(value, 'code'));
  const code = shaped(codeShape, data(value, 'code'));
  const state = shaped(sqlState, data(value, 'sqlState')) ?? shaped(sqlState, data(value, 'code'));
  for (const [key, selected] of [
    ['class', shaped(errorClass, data(value, 'class')) ?? shaped(errorClass, data(value, 'name'))],
    ['errno', errno],
    ['syscall', choice(syscalls, data(value, 'syscall'))],
    [
      'httpStatus',
      integer(data(value, 'httpStatus'), 100, 599) ??
        integer(data(value, 'statusCode'), 100, 599) ??
        integer(data(value, 'status'), 100, 599),
    ],
    ['exitCode', integer(data(value, 'exitCode'), -2147483648, 4294967295)],
    ['signal', choice(signals, data(value, 'signal'))],
    ['code', code === errno || code === state ? undefined : code],
    ['sqlState', state],
    ['reason', choice(failures, data(value, 'reason'))],
    ['step', choice(steps, data(value, 'step'))],
    ['source', shaped(sourceShape, data(value, 'source')) ?? source(value)],
    ['command', command(data(value, 'command'))],
    ['wslCode', startupWslCode(data(value, 'wslCode'))],
    ['nativeCode', integer(data(value, 'nativeCode') ?? data(value, 'code'), -1e9, 1e9)],
    ['nativeDomain', shaped(domainShape, data(value, 'nativeDomain') ?? data(value, 'domain'))],
    ['drive', choice(drives, data(value, 'drive'))],
    ['freeMb', megabytes(value, 'free')],
    ['neededMb', megabytes(value, 'needed')],
    ['bootStage', choice(bootStages, data(value, 'bootStage'))],
    ['container', choice(containers, data(value, 'container'))],
    ['containerState', choice(containerStates, data(value, 'containerState'))],
    ['containerExitCode', integer(data(value, 'containerExitCode'), -2147483648, 4294967295)],
    ['outOfMemory', flag(data(value, 'outOfMemory'))],
  ])
    if (selected !== undefined) result[key] = selected;
  return result;
}

export function startupStatusFacts(value) {
  const runtime = data(value, 'runtime');
  const failure = data(value, 'failure');
  return {
    phase: choice(phases, data(value, 'phase')) ?? 'unknown',
    stage: choice(stages, data(value, 'stage')) ?? 'unknown',
    runtimePhase:
      choice(phases, data(runtime, 'phase') ?? data(value, 'runtimePhase')) ?? 'unknown',
    errorPresent:
      data(value, 'errorPresent') === true || Boolean(data(value, 'error')) || Boolean(failure),
    detailsOmitted: true,
    ...(failure && { failure: startupErrorFacts(failure) }),
  };
}

export function startupComputerFacts(value) {
  const version = (key) => {
    const text = data(value, key);
    return typeof text === 'string' ? /^\d{1,5}\.\d{1,5}(?:\.\d{1,6})?/.exec(text)?.[0] : undefined;
  };
  return Object.fromEntries(
    [
      ['computer', choice(computers, data(value, 'computer'))],
      ...computerVersions.map((key) => [key, version(key)]),
      ...computerFlags.map((key) => [key, flag(data(value, key))]),
      ...computerSizes.map((key) => [`${key}Mb`, megabytes(value, key)]),
    ].filter(([, selected]) => selected !== undefined),
  );
}

export function startupEventFacts(event, details) {
  const error = data(details, 'error');
  const host = data(details, 'host');
  const result = {
    event: choice(events, event ?? data(details, 'event')) ?? 'diagnostic_text_omitted',
    textOmitted: true,
    ...(host && { host: startupComputerFacts(host) }),
    ...(error && { error: startupErrorFacts(error) }),
  };
  const repair = data(details, 'repair');
  const lost = data(details, 'lost');
  const times = [...steps].flatMap((step) => {
    const ms = integer(data(data(details, 'steps'), step), 0, 86400000);
    return ms === undefined ? [] : [[step, ms]];
  });
  if (times.length) result.steps = Object.fromEntries(times);
  for (const [key, selected] of [
    ['phase', choice(phases, data(details, 'phase'))],
    ['stage', choice(stages, data(details, 'stage'))],
    ['step', choice(steps, data(details, 'step'))],
    ['repair', repair === undefined ? undefined : (choice(repairs, repair) ?? 'other')],
    ['worked', flag(data(details, 'worked'))],
    ['automatic', flag(data(details, 'automatic'))],
    ['dataInComputer', flag(data(details, 'dataInComputer'))],
    ['pageLoaded', flag(data(details, 'pageLoaded'))],
    ['lost', lost === undefined ? undefined : (choice(losses, lost) ?? 'other')],
    ['update', choice(updates, data(details, 'update'))],
    ['applied', flag(data(details, 'applied'))],
    ['durationMs', integer(data(details, 'durationMs'), 0, 86400000)],
    ['firstDurationMs', integer(data(details, 'firstDurationMs'), 0, 86400000)],
    ['firstAgeMs', integer(data(details, 'firstAgeMs'), 0, 31536000000)],
    ['count', integer(data(details, 'count'), 0, 1000000)],
    ['exitCode', integer(data(details, 'exitCode'), -2147483648, 4294967295)],
    ['signal', choice(signals, data(details, 'signal'))],
    ['httpStatus', integer(data(details, 'httpStatus'), 100, 599)],
  ])
    if (selected !== undefined) result[key] = selected;
  return result;
}

const lineFacts = / facts=(\{.*\})$/;

export function startupLine(text, facts) {
  const lines = collapseStartupLines(text.split('\n')).map(({ row, count }) =>
    count > 1 ? `${row} (repeated ${count} times)` : row,
  );
  if (facts.event !== 'diagnostic_text_omitted')
    lines[0] = `${lines[0].trimEnd()} facts=${JSON.stringify(facts, (key, value) => (/Omitted$/.test(key) ? undefined : value))}`;
  const line = lines.join('\n');
  return line.length > 24_000
    ? `${line.slice(0, 8_000)}\n[${line.length - 24_000} characters omitted]\n${line.slice(-16_000)}`
    : line;
}

export function startupLineFacts(line) {
  try {
    const found = JSON.parse(lineFacts.exec(line)[1]);
    return startupEventFacts(undefined, found);
  } catch {}
}

export function collapseStartupLines(rows, text = (row) => row) {
  const groups = new Map();
  const keys = rows.map((row) => text(row).replace(/0x[0-9a-f]+|\d+/gi, '0'));
  rows.forEach((row, index) => {
    const { first = row, count = 0 } = groups.get(keys[index]) ?? {};
    groups.set(keys[index], { first, count: count + 1, last: index });
  });
  return rows.flatMap((row, index) => {
    const { first, count, last } = groups.get(keys[index]);
    if (count < 4) return [{ row, first: row, count: 1 }];
    return index === last ? [{ row, first, count }] : [];
  });
}

export function startupLogFacts(input) {
  const entries = data(input, 'entries');
  const length = integer(data(entries, 'length'), 0, 100);
  if (!Array.isArray(entries) || length === undefined)
    return { status: 'unavailable', entries: [] };
  const safe = [];
  for (let index = 0; index < length; index++) {
    const row = data(entries, String(index));
    const ageMs = integer(data(row, 'ageMs'), 0, 31536000000);
    if (ageMs === undefined) return { status: 'unavailable', entries: [] };
    safe.push({ ageMs, ...startupEventFacts(data(row, 'event'), row) });
  }
  return { status: 'collected', truncated: data(input, 'truncated') === true, entries: safe };
}

const measured = (key, value) => (/(?:Ms|Mb|^steps)$/.test(key) ? undefined : value);

export function createStartupRecord({ now = Date.now, limit = 100, bytes = 48_000 } = {}) {
  const entries = new Map();
  let truncated = false;
  const size = () => Buffer.byteLength(JSON.stringify([...entries.values()]));
  return {
    add(details) {
      const facts = startupEventFacts(undefined, details);
      const key = JSON.stringify(facts, measured);
      const seen = entries.get(key);
      const at = now();
      entries.delete(key);
      entries.set(key, {
        facts,
        at,
        firstAt: seen?.firstAt ?? at,
        firstDurationMs: seen?.firstDurationMs ?? facts.durationMs,
        count: (seen?.count ?? 0) + 1,
      });
      while (entries.size > limit || size() > bytes) {
        const others = [...entries].filter(([, { facts }]) => !facts.host);
        const [oldest] = others.find(([, { facts }]) => !facts.error) ?? others[0];
        entries.delete(oldest);
        truncated = true;
      }
      return facts;
    },
    snapshot() {
      const age = (at) => Math.min(31_536_000_000, Math.max(0, Math.round(now() - at)));
      return {
        entries: [...entries.values()].map(({ facts, at, firstAt, firstDurationMs, count }) => ({
          ageMs: age(at),
          ...facts,
          ...(count > 1 && {
            count,
            firstAgeMs: age(firstAt),
            ...(firstDurationMs !== undefined && { firstDurationMs }),
          }),
        })),
        truncated,
      };
    },
  };
}

export class StartupFeedbackError extends Error {
  constructor(reason, cause) {
    super(
      Object.hasOwn(reasons, reason)
        ? reasons[reason]
        : 'The report action failed. Its details are omitted.',
      { cause },
    );
    Object.assign(this, startupErrorFacts(cause));
    const causes = data(cause, 'errors');
    if (Array.isArray(causes))
      this.errors = [0, 1].map((index) => startupErrorFacts(data(causes, String(index))));
    this.startupReason = Object.hasOwn(reasons, reason) ? reason : undefined;
  }
}

export function startupFailureMessage(error) {
  const reason = data(error, 'startupReason');
  const facts = startupErrorFacts(error);
  let message =
    typeof reason === 'string' && Object.hasOwn(reasons, reason) ? reasons[reason] : undefined;
  const configReasons = {
    FEEDBACK_URL_INVALID: 'collector_https',
    FEEDBACK_RECEIPT_PREFIX_INVALID: 'collector_prefix',
    FEEDBACK_RECEIPT_PREFIX_REQUIRED: 'collector_required',
  };
  const code = data(error, 'code');
  const configReason =
    typeof code === 'string' && Object.hasOwn(configReasons, code)
      ? configReasons[code]
      : undefined;
  if (!message && configReason) message = reasons[configReason];
  if (!message && facts.class === 'ZodError')
    message = 'The report input is invalid. Review the form fields.';
  const errnoReasons = {
    EACCES: 'Permission denied.',
    EPERM: 'The operation is not permitted.',
    EIO: 'An input/output error occurred.',
    ENOENT: 'The required file or program is missing.',
    ENOSPC: 'The storage device has no free space.',
    EROFS: 'The storage device is read-only.',
    ETIMEDOUT: 'The operation timed out.',
    ECONNREFUSED: 'The connection was refused.',
  };
  if (!message && facts.errno && Object.hasOwn(errnoReasons, facts.errno))
    message = errnoReasons[facts.errno];
  message ??= 'The report action failed. Its private details are omitted.';
  const values = [
    facts.errno,
    facts.syscall,
    facts.httpStatus && `HTTP ${facts.httpStatus}`,
    facts.class,
  ];
  const causes = data(error, 'errors');
  if (Array.isArray(causes))
    for (
      let index = 0;
      index < Math.min(integer(data(causes, 'length'), 0, 1000000) ?? 0, 2);
      index++
    ) {
      const cause = startupErrorFacts(data(causes, String(index)));
      if (cause.errno) values.push(cause.errno);
    }
  const technical = [...new Set(values.filter(Boolean))];
  return message + (technical.length ? ` (${technical.join(', ')})` : '');
}

export function startupReceiptFacts(value, submissionId) {
  const status =
    choice(new Set(['submitted', 'partial', 'unknown', 'rejected']), data(value, 'status')) ??
    'unknown';
  const httpStatus = integer(data(value, 'httpStatus'), 100, 599);
  const limited = data(value, 'reason') === 'rate_limited';
  return {
    submissionId,
    status,
    ...(httpStatus !== undefined && { httpStatus }),
    ...(limited && { reason: 'rate_limited', message: 'Please try again in a minute.' }),
    ...((data(value, 'message') !== undefined || data(value, 'messageOmitted') === true) &&
      !limited && { messageOmitted: true }),
  };
}
