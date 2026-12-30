const reasons = [
  [
    'no-space',
    /code:(?:ENOSPC|EDQUOT|53100|ERROR_DISK_FULL|RUNTIME_DISK_SPACE|NOD_\w+_STORAGE_FULL)\b|no space left on device|disk quota exceeded|\bERROR_DISK_FULL\b/i,
  ],
  ['read-only', /code:(?:EROFS|25006)\b|read-only file ?system/i],
  [
    'user-unmapped',
    /set ?[ug]id to unmapped|cannot be mapped to a host id|unable to setup user: chown \S+ invalid argument/i,
  ],
  ['no-image', /no such image|unable to find image|unable to find user/i],
  [
    'corrupt',
    /code:(?:EIO|XX001|XX002|ERROR_FILE_CORRUPT|ERROR_DISK_CORRUPT|WSL_E_DISK_CORRUPTED)\b|input\/output error|invalid diffid|could not locate a valid checkpoint record|\b(?:ERROR_(?:FILE|DISK)_CORRUPT|WSL_E_DISK_CORRUPTED)\b/i,
  ],
  [
    'out-of-memory',
    /code:(?:ENOMEM|53200|E_OUTOFMEMORY)\b|cannot allocate memory|\bout of memory\b|\bE_OUTOFMEMORY\b/i,
  ],
  ['restarting', /code:57P03\b|is restarting, wait|the database system is (?:starting|shutting)/i],
  ['killed', /signal:SIGKILL\b|exit:137\b|signal: killed/i],
  [
    'network',
    /code:(?:ENOTFOUND|EAI_\w+|ENETUNREACH|ENETDOWN|EHOSTUNREACH|UND_ERR_\w+|ERR_(?:INTERNET|NETWORK|NAME|ADDRESS|CONNECTION|PROXY|TUNNEL|HTTP2|QUIC|TIMED)_\w+)\b|fetch failed/i,
  ],
  [
    'timeout',
    /name:TimeoutError\b|code:(?:ETIMEDOUT|ERROR_TIMEOUT|WSAETIMEDOUT|HCS_E_CONNECTION_TIMEOUT|0x800705b4|0x8007274c|NOD_COMPUTER_BOOT_STALLED|NOD_SERVER_TIMEOUT)\b|timeout exceeded when trying to connect|query read timeout/i,
  ],
  [
    'refused',
    /code:(?:ECONN(?:REFUSED|RESET|ABORTED)|EPIPE|EHOSTDOWN|EADDRNOTAVAIL)\b|connection refused|cannot connect to the docker daemon|is the docker daemon running|is not running/i,
  ],
  [
    'permission',
    /code:(?:EACCES|EPERM|EBUSY|28P01|E_ACCESSDENIED|ERROR_ACCESS_DENIED|ERROR_SHARING_VIOLATION)\b|permission denied|operation not permitted/i,
  ],
  [
    'not-found',
    /code:(?:ENOENT|3D000|58P01|ERROR_(?:FILE|PATH)_NOT_FOUND)\b|no such (?:container|object|file or directory|volume)/i,
  ],
];

export const failureReasons = [...reasons.map(([name]) => name), 'unknown'];

const actions = {
  RUNTIME_ARCHIVE_REQUIRED: 'runtime-pack',
  RUNTIME_DISK_SPACE: 'free-space',
  NOD_COMPUTER_STORAGE_FULL: 'choose-folder',
  NOD_COMPUTER_FOLDER_UNAVAILABLE: 'choose-folder',
  NOD_DATABASE_STORAGE_FULL: 'free-space',
  HCS_E_HYPERV_NOT_INSTALLED: 'virtualization',
  NOD_VIRTUALIZATION_UNAVAILABLE: 'virtualization',
  HCS_E_SERVICE_NOT_AVAILABLE: 'restart-windows',
  NOD_WSL_RESTART_REQUIRED: 'restart-windows',
  ERROR_SERVICE_DISABLED: 'enable-wsl-service',
  NOD_WSL_REQUIRED: 'install-wsl',
  ENOSPC: 'free-space',
  ERROR_DISK_FULL: 'free-space',
};

function chain(error, seen = new Set()) {
  if (!error || typeof error !== 'object' || seen.has(error)) return [];
  seen.add(error);
  return [
    error,
    ...chain(error.cause, seen),
    ...(Array.isArray(error.errors) ? error.errors.flatMap((item) => chain(item, seen)) : []),
  ];
}

const codes = (error) => [error.code, error.wslCode, error.errno].filter(Boolean);

export function failureReason(error) {
  const text = chain(error)
    .flatMap((item) => [
      ...codes(item).map((code) => `code:${code}`),
      `name:${item.name}`,
      `exit:${item.exitCode}`,
      `signal:${item.signal}`,
      item.message,
      item.details,
    ])
    .join('\n')
    .replaceAll('\0', '');
  return reasons.find(([, pattern]) => pattern.test(text))?.[0] ?? 'unknown';
}

export function ownerAction(error) {
  const found = chain(error).flatMap(codes);
  for (const code of found) if (Object.hasOwn(actions, code)) return actions[code];
  if (found.includes('NOD_KVM_UNAVAILABLE'))
    return failureReason(error) === 'permission' ? 'allow-kvm' : 'virtualization';
  if (found.includes('NOD_WSL_FAILED') && ['unknown', 'permission'].includes(failureReason(error)))
    return 'install-wsl';
}

const inComputer = (error, signal, ...others) =>
  !signal?.aborted &&
  error.step !== 'assets' &&
  !ownerAction(error) &&
  !chain(error).some(({ syscall }) => /^spawn/.test(syscall)) &&
  !['network', 'out-of-memory', ...others].includes(failureReason(error));

export const repairable = (error, ...options) =>
  error.code !== 'NOD_DATABASE_MOVE_FAILED' && inComputer(error, ...options);

export const computerBroken = (error) =>
  ['NOD_COMPUTER_BOOT_STALLED', 'NOD_COMPUTER_DOCKER_UNAVAILABLE'].includes(error.code) ||
  (Number.isInteger(error.exitCode) &&
    !error.bootStage &&
    ['corrupt', 'read-only'].includes(failureReason({ details: error.details })));

const outside = /^(?:NOD_WSL_FAILED|NOD_PROGRAM_\w+|ERROR_SHARING_VIOLATION)$/;

export const resettable = (error, keepsData = false) =>
  keepsData
    ? error.step !== 'wsl' &&
      inComputer(error) &&
      !chain(error)
        .flatMap(codes)
        .some((code) => outside.test(code))
    : ['start', 'storage', 'workspace', 'browser'].includes(error.step) &&
      inComputer(error, undefined, ...(computerBroken(error) ? [] : ['timeout', 'permission']));

export async function withRepairs(run, repairs, onEvent) {
  const remaining = [...repairs];
  let repair;
  let failure;
  const report = (worked) => {
    if (repair)
      onEvent?.({ event: 'repair', repair: repair.name ?? 'other', worked, error: failure });
  };
  for (;;)
    try {
      await repair?.run(failure);
      const result = await run();
      report(true);
      return result;
    } catch (error) {
      report(false);
      const next = remaining.findIndex(({ when }) => when(error));
      [repair] = next < 0 ? [] : remaining.splice(next, 1);
      if (failure && failure !== error) error.cause ??= failure;
      if (!repair) throw error;
      failure = error;
    }
}
