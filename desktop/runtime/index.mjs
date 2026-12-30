import { createHash, randomBytes } from 'node:crypto';
import { constants, createReadStream, createWriteStream } from 'node:fs';
import {
  access,
  chmod,
  lstat,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  rmdir,
  stat,
  writeFile,
} from 'node:fs/promises';
import { cpus as hostCpus, homedir, totalmem } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pipeline } from 'node:stream/promises';
import { moveDatabase } from './database.mjs';
import {
  checkNetworks,
  copyRescueVolumes,
  guestConfiguration,
  guestSwap,
  openRescueDisk,
  protectGuest,
  protectNetworks,
  rebuildStore,
  startEngine,
} from './guest-config.mjs';
import {
  bootLog,
  cloneDisk,
  virtualDisk,
  computerDisk,
  computerFolders,
  computerIdentity,
  computerProcesses,
  computersFolder,
  readComputer,
  keptComputers,
  makeRootWritable,
  savedDataMissing,
  settleComputer,
  startedFresh,
  stopComputer,
} from './computer.mjs';
import {
  computerBroken,
  failureReason,
  ownerAction,
  repairable,
  withRepairs,
} from '../../src/shared/failures.mjs';
import {
  keepDamagedFile,
  movePath,
  readState,
  removePath,
  setAside,
  writeState,
} from './files.mjs';
import { startupErrorFacts } from '../../src/shared/startup-feedback-facts.mjs';
import { execute } from './commands.mjs';
import { containerFacts } from './computer-facts.mjs';
import {
  assetHash,
  availablePort,
  freeSpace,
  gigabytes,
  openRuntimeAssets,
  removeUnusedRuntimes,
  requireSpace,
} from './assets.mjs';

export { availablePort, installRuntimeArchive } from './assets.mjs';
export { execute } from './commands.mjs';

const preparing = new Map();
const rescued = new Set();
const grown = new Set();
const spaceNeeded = new Map();
const rebuilt = new Set();
const shellQuote = (value) => `'${String(value).replaceAll("'", "'\\''")}'`;

async function fileHash(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

export async function stageGuestImage(source, target, sha256, signal) {
  signal?.throwIfAborted();
  const temporary = `${target}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    const hash = createHash('sha256');
    const input = createReadStream(source);
    input.on('data', (chunk) => hash.update(chunk));
    await pipeline(input, createWriteStream(temporary, { flags: 'wx', mode: 0o600, flush: true }), {
      signal,
    });
    if (hash.digest('hex') !== sha256)
      throw new Error('The Nod guest image does not match its manifest.');
    signal?.throwIfAborted();
    await rename(temporary, target);
  } catch (error) {
    await rm(temporary, { force: true }).catch((cleanupError) => {
      error.details = [error.details, cleanupError.stack || cleanupError.message]
        .filter(Boolean)
        .join('\n');
    });
    throw error;
  }
}

export async function guestDiskIsEmpty(path, signal) {
  if (!(await lstat(path)).isFile()) return false;
  const zero = Buffer.alloc(1024 * 1024);
  for await (const chunk of createReadStream(path, { signal, highWaterMark: zero.length }))
    if (!chunk.equals(zero.subarray(0, chunk.length))) return false;
  signal?.throwIfAborted();
  return true;
}

export async function waitFor(operation, { signal, attempts = 240, interval = 250 } = {}) {
  let failure;
  for (let attempt = 0; attempt < attempts; attempt++) {
    signal?.throwIfAborted();
    try {
      return await operation();
    } catch (error) {
      if (error.code === 'NOD_CONTAINER_STOPPED') throw error;
      failure = error;
    }
    await delay(interval, undefined, { signal });
  }
  throw failure;
}

export async function whenAnswering(run, signal, patience = 180_000) {
  const end = Date.now() + patience;
  for (;;)
    try {
      return await run();
    } catch (error) {
      signal?.throwIfAborted();
      if (error.exitCode !== 255 || Date.now() >= end) throw error;
      await delay(1_000, undefined, { signal });
    }
}

async function prepare(options, onComputerStart, progress = {}) {
  if (process.platform === 'win32' && process.arch === 'x64') {
    const { prepareWindowsRuntime } = await import('./windows.mjs');
    return prepareWindowsRuntime({ ...options, finishRuntime }, onComputerStart, progress);
  }
  if (!['darwin', 'linux'].includes(process.platform) || !['arm64', 'x64'].includes(process.arch))
    throw new Error('This Nod build requires a Mac or a 64-bit Linux computer.');
  progress.step = 'check';
  if (process.platform === 'linux')
    await access('/dev/kvm', constants.R_OK | constants.W_OK).catch((cause) => {
      throw Object.assign(
        new Error(
          cause.code === 'EACCES'
            ? 'Nod’s private computer needs /dev/kvm, and your account may not use it. Add your account to the kvm group, then log out and in again.'
            : 'Nod needs hardware virtualization for its private computer. Turn on virtualization in your firmware settings and make sure that /dev/kvm exists.',
          { cause },
        ),
        { code: 'NOD_KVM_UNAVAILABLE' },
      );
    });
  const dataRoot = resolve(options.dataRoot);
  const resourcesPath = resolve(options.resourcesPath);
  const onStatus = options.onStatus || (() => {});
  const signal = options.signal;
  progress.step = 'assets';
  await mkdir(dataRoot, { recursive: true, mode: 0o700 });
  const controlRoot = join(dataRoot, 'desktop-runtime');
  await mkdir(controlRoot, { recursive: true, mode: 0o700 });
  const runtimeAssets = await openRuntimeAssets({
    resourcesPath,
    onStatus,
    signal,
    fetch: options.fetch,
    resolveDownloadUrl: options.resolveDownloadUrl,
  });
  let downloading = runtimeAssets.paths.length > 0;
  let waiting;
  const status = (phase, message, stage = 'computer') => {
    if (stage !== 'computer') progress.step = stage;
    const value = { phase, message, stage };
    if (downloading) waiting = value;
    else onStatus(value);
  };
  runtimeAssets.done.then(
    () => {
      downloading = false;
      if (waiting) onStatus(waiting);
    },
    (error) => {
      error.step = 'assets';
    },
  );
  const assets = runtimeAssets.root;
  await Promise.all(
    runtimeAssets.paths.filter((path) => !path.startsWith('images/')).map(runtimeAssets.ready),
  );
  const manifest = JSON.parse(await readFile(join(assets, 'manifest.json'), 'utf8'));
  if (
    manifest.version !== 1 ||
    manifest.platform !== `${process.platform}-${process.arch}` ||
    manifest.guest.file !== 'guest.img' ||
    manifest.dockerGuest.file !== 'docker-guest.tar.gz'
  )
    throw new Error('This Nod computer bundle is incompatible.');
  for (const entry of [manifest.guest, manifest.dockerGuest, ...manifest.images]) {
    if (
      !/^[a-f0-9]{64}$/.test(entry.sha256) ||
      !/^(guest\.img|docker-guest\.tar\.gz|images\/(workspace|browser|postgres)\.tar\.zst)$/.test(
        entry.file,
      )
    )
      throw new Error('The Nod computer manifest is invalid.');
  }
  const configPath = join(controlRoot, 'state.json');
  const saved = await readComputer(dataRoot, homedir());
  const validPort = Number.isInteger(saved.port) && saved.port >= 1 && saved.port <= 65535;
  const validPassword = /^[a-f0-9]{64}$/.test(saved.password);
  if (!validPort || !validPassword) await keepDamagedFile(configPath);
  if (!validPort) saved.port = await availablePort();
  if (!validPassword) saved.password = randomBytes(32).toString('hex');
  const identity = computerIdentity(saved);
  const { limaHome } = saved;
  await mkdir(limaHome, { recursive: true, mode: 0o700 });
  await chmod(limaHome, 0o700);
  const lima = join(assets, 'lima/bin/limactl');
  const docker = join(assets, 'docker-host/docker/docker');
  const path = [
    join(assets, 'lima/bin'),
    ...(process.platform === 'linux' && process.env.FLATPAK_ID ? ['/app/bin'] : []),
    '/usr/bin',
    '/bin',
    '/usr/sbin',
    '/sbin',
  ].join(delimiter);
  const hostEnvironment = {
    PATH: path,
    HOME: homedir(),
    LIMA_HOME: limaHome,
    LIMA_SSH_PORT_FORWARDER: 'true',
    LANG: 'en_US.UTF-8',
  };
  const saveState = () => writeState(configPath, saved);
  await saveState();
  const vm = 'nod';
  const instance = join(limaHome, vm);
  const dockerSocket = join(instance, 'sock/docker.sock');
  const dockerConfig = join(controlRoot, 'docker-config');
  await mkdir(dockerConfig, { recursive: true, mode: 0o700 });
  const dockerEnvironment = {
    ...hostEnvironment,
    DOCKER_HOST: `unix://${dockerSocket}`,
    DOCKER_CONFIG: dockerConfig,
  };
  const runDocker = (args, extra = {}) =>
    execute(docker, args, { env: dockerEnvironment, signal, ...extra });
  const runLima = (args, extra = {}) =>
    execute(lima, args, { env: hostEnvironment, signal, ...extra });
  const runGuest = (input, extra) =>
    runLima(['shell', vm, 'sudo', 'bash', '-s'], { input, ...extra });
  const lowMemory = totalmem() <= 8 * 1024 ** 3;
  const rescueDisk = join(limaHome, '_disks/rescue');
  const findKept = async () => {
    saved.keptPaths = (await keptComputers(limaHome)).map((kept) => join(limaHome, kept));
  };
  const undoRescue = async () => {
    const [name] = await keptComputers(rescueDisk);
    if (name) {
      const kept = join(limaHome, name);
      await stopComputer(instance, { force: true });
      if (await computerDisk(kept)) {
        await removePath(instance);
        await movePath(kept, instance);
      }
      saved.initializing = false;
      delete saved.used;
      delete saved.unproven;
      delete saved.notice;
      await saveState();
    }
    await removePath(dirname(rescueDisk));
    await findKept();
  };
  await undoRescue();
  if (options.database?.keepComputer) {
    await stopComputer(instance, { force: true });
    if (await computerDisk(instance)) await setAside(instance);
    await findKept();
    saved.notice = startedFresh(saved, dataRoot);
    saved.initializing = true;
    delete saved.used;
    delete saved.unproven;
    await saveState();
    if (saved.notice) options.onNote?.(saved.notice);
    await options.database.computerKept();
  }
  const repairSpace = async (bytes) => {
    spaceNeeded.set(limaHome, bytes);
    await requireSpace(limaHome, bytes, 'to repair its private computer', options.inspectDisk);
    spaceNeeded.delete(limaHome);
  };
  if (spaceNeeded.has(limaHome)) await repairSpace(spaceNeeded.get(limaHome));
  let stalled = false;
  let writable = 0;
  let growth = 0;
  const startComputer = async (old) => {
    progress.step = 'check';
    const disk = await computerDisk(instance);
    const fresh = saved.initializing === true || !disk || (await guestDiskIsEmpty(disk, signal));
    if (fresh && !old && saved.initializing !== true && options.database?.pendingMove)
      throw savedDataMissing(instance);
    await requireSpace(
      limaHome,
      (fresh ? 2 : 1) * 1024 ** 3,
      'to run its private computer',
      options.inspectDisk,
    );
    if (fresh) {
      progress.step = 'create';
      status('preparing', 'Preparing your private computer…');
      saved.initializing = true;
      saved.used ??= false;
      await saveState();
      await stopComputer(instance, { force: true });
      await removePath(instance);
    }
    const { bytes } = old || !fresh ? await virtualDisk(old ?? disk) : { bytes: 0 };
    const config = {
      ...guestConfiguration({
        assets,
        imageDigest: manifest.guest.sha256,
        port: saved.port,
        memory: lowMemory
          ? '2560MiB'
          : Math.max(3, Math.min(6, Math.floor(totalmem() / 1024 ** 3 / 2))),
        cpus: Math.max(2, Math.min(4, hostCpus().length)),
      }),
      disk: `${Math.max(64, Math.ceil(bytes / 1024 ** 3)) + growth}GiB`,
      ...(old && { additionalDisks: [{ name: 'rescue', format: false }] }),
    };
    growth = 0;
    const vmConfigPath = join(instance, 'lima.yaml');
    const running = (await computerProcesses(instance)).some(({ agent }) => agent);
    const current = await readFile(vmConfigPath, 'utf8').catch(() => undefined);
    if (!running || current !== JSON.stringify(config)) {
      if (running) {
        progress.step = 'update';
        status('preparing', 'Stopping your local computer…');
      }
      await stopComputer(instance);
      signal?.throwIfAborted();
      await mkdir(instance, { recursive: true, mode: 0o700 });
      await writeState(vmConfigPath, config);
      await writeFile(join(instance, 'lima-version'), config.minimumLimaVersion, {
        flag: 'wx',
      }).catch((error) => {
        if (error.code !== 'EEXIST') throw error;
      });
      if (!fresh && !writable)
        try {
          writable = await makeRootWritable(disk, { stalled });
          if (writable) {
            options.onEvent?.({ event: 'repair', repair: 'boot-writable', worked: true });
            options.onNote?.(`Kernel lines changed from read-only to read-write: ${writable}.`);
          }
        } catch (error) {
          options.onEvent?.({ event: 'repair', repair: 'boot-writable', worked: false, error });
        }
    }
    if (fresh)
      await stageGuestImage(
        join(assets, manifest.guest.file),
        join(instance, 'image'),
        manifest.guest.sha256,
        signal,
      );
    progress.step = 'start';
    progress.answered = false;
    status('starting', 'Starting your private computer…');
    onComputerStart();
    const since = Date.now() - 1000;
    try {
      await runLima(['start', '--tty=false', vm], {
        timeout: 480_000,
        expect: {
          output: /The essential requirement 1 of \d+ is satisfied/,
          within: 180_000,
          message:
            "Nod's private computer did not finish booting. Its system did not answer within 3 minutes.",
          code: 'NOD_COMPUTER_BOOT_STALLED',
        },
      });
    } catch (error) {
      signal?.throwIfAborted();
      if (error.name === 'TimeoutError')
        Object.assign(error, {
          message: "Nod's private computer started, but its setup did not finish within 8 minutes.",
          code: 'NOD_COMPUTER_DOCKER_UNAVAILABLE',
        });
      const { text, stage } = await bootLog(instance, since, error.exitCode !== undefined);
      error.details = [error.details, text].filter(Boolean).join('\n');
      if (error.details.includes('Virtualization is not available on this hardware'))
        Object.assign(error, {
          message:
            'macOS offers no virtualization on this Mac, so Nod can’t run its private computer. This happens when macOS itself runs in a virtual machine. You can still chat.',
          code: 'NOD_VIRTUALIZATION_UNAVAILABLE',
        });
      throw Object.assign(error, { bootStage: stage });
    }
    try {
      await whenAnswering(() => runGuest(protectGuest, { timeout: 60_000 }), signal);
    } catch (error) {
      signal?.throwIfAborted();
      throw Object.assign(
        new Error('Nod could not apply its container protection. Nod tries again by itself.'),
        {
          ...error,
          code: 'NOD_COMPUTER_PROTECTION_FAILED',
          details: error.details || error.stack,
        },
      );
    }
    progress.answered = true;
    await runEngine(runGuest, startEngine);
    let swap = false;
    if (lowMemory)
      try {
        swap = !(await runGuest(guestSwap)).includes('zram-missing');
      } catch {
        signal?.throwIfAborted();
      }
    if (saved.initializing !== false) {
      signal?.throwIfAborted();
      saved.initializing = false;
      await saveState();
    }
    if (!options.preserveRuntimeCache) await removeUnmountedRuntimes(assets).catch(() => {});
    await waitFor(() => runDocker(['info', '--format', '{{.ID}}']), { signal }).catch((error) => {
      signal?.throwIfAborted();
      throw Object.assign(
        new Error(
          "Nod's private computer started, but Nod could not reach its container engine within a minute.",
        ),
        {
          ...error,
          code: 'NOD_COMPUTER_DOCKER_UNREACHABLE',
          details: error.details || error.stack,
        },
      );
    });
    return { swap };
  };
  const prepareImage = async (name, load) => {
    const item = validImage(manifest.images.find((image) => image.name === name));
    if (await imageLoaded(runDocker, item)) return;
    const archive = join(assets, item.file);
    const room = async () =>
      requireSpace(
        instance,
        imageSpace((await stat(archive)).size),
        `to set up its ${name}`,
        options.inspectDisk,
      );
    try {
      await runtimeAssets.ready(item.file);
      if ((await fileHash(archive)) !== item.sha256)
        throw new Error('A Nod computer image is damaged.');
      await room();
    } catch (error) {
      throw Object.assign(error, { step: 'assets' });
    }
    await load(
      (extra) =>
        runLima(
          [
            'shell',
            vm,
            'sudo',
            '/usr/local/bin/docker',
            'load',
            '--input',
            `/opt/nod-assets/${item.file}`,
          ],
          extra,
        ),
      async () => {
        if ((await freeSpace(instance, options.inspectDisk)) < 128 * 1024 ** 2) await room();
      },
    );
    if (!(await imageLoaded(runDocker, item)))
      throw new Error('The loaded Nod image does not match its manifest.');
  };
  const rescue = async (failure) => {
    await repairSpace(6 * 1024 ** 3);
    rescued.add(limaHome);
    if (saved.used === false) {
      saved.initializing = true;
      return;
    }
    status(
      'preparing',
      'Moving your files to a new private computer. Nod keeps the old one on this computer…',
    );
    await stopComputer(instance, { force: true });
    const time = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
    const name = `nod.damaged-${time}-${randomBytes(3).toString('hex')}`;
    const kept = join(limaHome, name);
    try {
      await mkdir(join(rescueDisk, name), { recursive: true, mode: 0o700 });
      await movePath(instance, kept);
      const old = join(rescueDisk, 'datadisk');
      await cloneDisk(await computerDisk(kept), old, { env: hostEnvironment, signal });
      await startComputer(old);
      const megabytes = Number(await runGuest(openRescueDisk, { timeout: 1_800_000 }));
      await repairSpace(4 * 1024 ** 3 + megabytes * 1024 ** 2);
      const unread = Number(await runGuest(copyRescueVolumes, { timeout: 10_800_000 }));
      saved.notice = `Nod could not start its private computer, so it moved your files to a new one. The old one is kept in ${kept}.${unread ? ` Nod could not move ${unread} of its files.` : ''}`;
      await stopComputer(instance);
      saved.keptPaths.push(kept);
      saved.unproven = true;
      delete saved.used;
      await saveState();
      await removePath(dirname(rescueDisk));
    } catch (error) {
      await undoRescue();
      signal?.throwIfAborted();
      if (ownerAction(error)) {
        rescued.delete(limaHome);
        throw error;
      }
      failure.details = [
        failure.details,
        'Moving the files to a new private computer failed:',
        error.stack,
        error.details,
      ]
        .filter(Boolean)
        .join('\n');
      throw failure;
    }
  };
  const stopGuest = (error) => {
    stalled = error?.code === 'NOD_COMPUTER_BOOT_STALLED';
    status('starting', 'Restarting your private computer…');
    return stopComputer(instance, { force: !progress.answered });
  };
  return finishRuntime({
    startGuest: () => startComputer(),
    stopGuest,
    mayRestart: (error) => !(writable && error.code === 'NOD_COMPUTER_BOOT_STALLED'),
    repairs: [
      {
        name: 'disk-grow',
        when: (error) => repairable(error, signal) && guestFull(error) && !grown.has(limaHome),
        run: async () => {
          await repairSpace(6 * 1024 ** 3);
          grown.add(limaHome);
          await stopGuest();
          growth = 16;
        },
      },
      {
        name: 'volume-rescue',
        when: (error) =>
          repairable(error, signal) &&
          (computerBroken(error) || guestFull(error)) &&
          !rescued.has(limaHome) &&
          !saved.unproven &&
          saved.initializing !== true,
        run: rescue,
      },
    ],
    dataRoot,
    resourcesPath,
    assets,
    manifest,
    identity,
    saved,
    save: saveState,
    controlRoot,
    docker,
    path,
    dockerEnvironment,
    runDocker,
    runGuest,
    signal,
    status,
    prepareImage,
    database: options.database,
    onMoving: options.onMoving,
    onMoved: options.onMoved,
    onEvent: options.onEvent,
    onNote: options.onNote,
    runtimeReady: runtimeAssets.done,
  });
}

const guestFull = (error) =>
  failureReason(error) === 'no-space' && /^NOD_(?:GUEST|COMPUTER)_/.test(error.code);

const runEngine = (runGuest, script) =>
  runGuest(script, { timeout: 1_200_000 }).catch((error) => {
    if (error.exitCode === 65)
      Object.assign(error, {
        message: `Nod’s private computer runs, but its container engine doesn’t start. ${error.message}`,
        code: 'NOD_COMPUTER_DOCKER_UNAVAILABLE',
      });
    throw error;
  });

function validImage(item) {
  if (
    !['workspace', 'browser', 'postgres'].includes(item.name) ||
    !/^sha256:[a-f0-9]{64}$/.test(item.id) ||
    !/^images\/(workspace|browser|postgres)\.tar\.zst$/.test(item.file)
  )
    throw new Error('The Nod computer image is invalid.');
  return item;
}

const imageLoaded = async (runDocker, { id }) =>
  (await runDocker(['image', 'inspect', '--format', '{{.Id}}', id]).catch(() => '')) === id;

const imageSpace = (bytes) => Math.ceil(bytes * 6.5) + 512 * 1024 ** 2;

export async function preloadRuntimeImages({ dataRoot, assets, signal, inspectDisk }) {
  const root = resolve(dataRoot);
  const state = await readComputer(root, homedir());
  if (!(await computerDisk(join(state.limaHome, 'nod')))) return;
  const env = {
    PATH: ['/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(delimiter),
    HOME: homedir(),
    DOCKER_HOST: `unix://${join(state.limaHome, 'nod/sock/docker.sock')}`,
    DOCKER_CONFIG: join(root, 'desktop-runtime/docker-config'),
  };
  const runDocker = (args, extra = {}) =>
    execute(join(assets, 'docker-host/docker/docker'), args, { env, signal, ...extra });
  const guestFree = async (extra) =>
    Number(
      (
        await runDocker(
          [
            'exec',
            computerNames(root).workspace,
            'df',
            '--block-size=1M',
            '--output=avail',
            '/workspace',
          ],
          extra,
        )
      )
        .split('\n')
        .at(-1),
    );
  const manifest = JSON.parse(await readFile(join(assets, 'manifest.json'), 'utf8'));
  await removeImages(
    runDocker,
    manifest.images.map(({ id }) => id),
  );
  for (const item of manifest.images.map(validImage)) {
    if (item.name === 'postgres' || (await imageLoaded(runDocker, item))) continue;
    const archive = join(assets, item.file);
    if ((await assetHash(archive, signal)) !== item.sha256)
      throw new Error('A Nod computer image is damaged.');
    const { size } = await stat(archive);
    const needed = imageSpace(size);
    await requireSpace(state.limaHome, needed, `to set up its next ${item.name}`, inspectDisk);
    const free = (await guestFree()) * 1024 ** 2;
    if (!(free >= needed))
      throw new Error(
        `Nod did not load the next ${item.name} image early. Its private computer has ${gigabytes(free)} GB free and needs ${gigabytes(needed)} GB.`,
      );
    await whileProgressing((extra) => runDocker(['load', '--input', archive], extra), guestFree, {
      signal,
    });
  }
}

export async function whileProgressing(
  run,
  measure,
  { signal, idle = 600_000, interval = 15_000, check = async () => {} } = {},
) {
  const finished = new AbortController();
  const stalled = new AbortController();
  let full;
  const watching = (async () => {
    const patience = interval + 30_000;
    let seen;
    let still = 0;
    let last = Date.now();
    while (still < idle) {
      await delay(interval, undefined, { signal: finished.signal });
      full = await check().then(
        () => undefined,
        (error) => error,
      );
      if (full) break;
      const value = await measure({ signal: finished.signal, timeout: 30_000 }).catch(() => seen);
      const now = Date.now();
      still = value === seen ? still + Math.min(now - last, patience) : 0;
      seen = value;
      last = now;
    }
    stalled.abort();
  })().catch(() => {});
  try {
    return await run({
      signal: AbortSignal.any([...(signal ? [signal] : []), stalled.signal]),
      timeout: 3 * 60 * 60_000,
    });
  } catch (error) {
    signal?.throwIfAborted();
    if (!stalled.signal.aborted) throw error;
    if (full) throw full;
    throw Object.assign(new Error('Nod stopped a step that made no progress for 10 minutes.'), {
      name: 'TimeoutError',
      details: error.details,
    });
  } finally {
    finished.abort();
    await watching;
  }
}

async function removeUnmountedRuntimes(assets) {
  const homes = computersFolder();
  const keep = [];
  for (const name of await readdir(homes)) {
    const config = await readFile(join(homes, name, 'nod/lima.yaml'), 'utf8').catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (config) keep.push(...JSON.parse(config).mounts.map((mount) => mount.location));
  }
  await removeUnusedRuntimes({ current: assets, keep });
}

const lines = (output) => [...new Set(output.split('\n').filter(Boolean))];

export async function removeImages(runDocker, keep = []) {
  const unused = lines(await runDocker(['image', 'ls', '--quiet', '--no-trunc'])).filter(
    (id) => !keep.includes(id),
  );
  for (const id of unused)
    await runDocker(['image', 'rm', id], { timeout: 600_000 }).catch(() => {});
  return unused.length;
}

export function computerNames(dataRoot) {
  const root = resolve(dataRoot);
  const identity = createHash('sha256')
    .update(process.platform === 'win32' ? root.toLowerCase() : root)
    .digest('hex')
    .slice(0, 12);
  return {
    workspace: `nod-workspace-${identity}`,
    browser: `nod-browser-${identity}`,
    postgres: `nod-postgres-${identity}`,
  };
}

const openPassword = `rule='host all all all scram-sha-256'
grep -qxF "$rule" "$PGDATA/pg_hba.conf" || echo "$rule" >> "$PGDATA/pg_hba.conf"
psql -q -v ON_ERROR_STOP=1 -U nod -d nod`;

async function containerRuns(runDocker, names, name) {
  const { reason, ...facts } = await containerFacts(runDocker, names[name], name);
  if (facts.containerState !== 'running')
    throw Object.assign(new Error(`Nod’s ${name} stopped during setup.`), {
      ...facts,
      code: 'NOD_CONTAINER_STOPPED',
      details: `Exit code ${facts.containerExitCode}${facts.outOfMemory ? ', out of memory' : ''}. ${reason}`,
    });
}

async function moveComputerDatabase({
  database,
  names,
  identity,
  volumes,
  saved,
  dockerEnvironment,
  runDocker,
  runContainer,
  signal,
  status,
  lowMemory,
}) {
  const volume = `nod-postgres-${identity}`;
  const kept = saved.keptPaths ?? [];
  if (kept.length && !volumes.includes(volume))
    throw Object.assign(
      new Error(
        `Your saved data is still in an earlier private computer that Nod could not open. Nod kept its disk in ${kept.at(-1)}.`,
      ),
      { code: 'NOD_DATABASE_MOVE_FAILED' },
    );
  const port = process.platform === 'win32' ? await availablePort() : saved.port;
  await runContainer(
    'postgres',
    'control',
    [
      '--publish',
      `127.0.0.1:${process.platform === 'win32' ? port : 54329}:5432`,
      '--memory',
      lowMemory ? '256m' : '512m',
      '--cpus',
      '1',
      '--env',
      'POSTGRES_USER=nod',
      '--env',
      'POSTGRES_DB=nod',
      '--env',
      'POSTGRES_PASSWORD',
      '--volume',
      `${volume}:/var/lib/postgresql/data`,
    ],
    { env: { ...dockerEnvironment, POSTGRES_PASSWORD: saved.password } },
  );
  const source = `postgresql://nod:${saved.password}@127.0.0.1:${port}/nod`;
  try {
    await waitFor(
      async () => {
        await containerRuns(runDocker, names, 'postgres');
        return runDocker([
          'exec',
          names.postgres,
          'pg_isready',
          '-h',
          '127.0.0.1',
          '-U',
          'nod',
          '-d',
          'nod',
        ]);
      },
      { signal },
    );
    await runDocker(['exec', '--interactive', names.postgres, 'sh', '-c', openPassword], {
      input: `ALTER ROLE nod PASSWORD '${saved.password}';\nSELECT pg_reload_conf();\n`,
    });
    const { default: pg } = await import('pg');
    await waitFor(
      async () => {
        const client = new pg.Client({ connectionString: source, connectionTimeoutMillis: 5000 });
        try {
          await client.connect();
        } finally {
          await client.end().catch(() => {});
        }
      },
      { signal, attempts: 30, interval: 1000 },
    );
    status('starting', 'Moving your saved data to this computer…', 'storage');
    await moveDatabase({
      source,
      target: database.url,
      signal,
      space: database.ensureSpace,
      schema: (section) =>
        runDocker(
          [
            'exec',
            names.postgres,
            'pg_dump',
            '--username',
            'nod',
            '--dbname',
            'nod',
            '--no-owner',
            '--no-privileges',
            `--section=${section}`,
          ],
          { timeout: 300_000 },
        ),
    });
  } catch (cause) {
    signal?.throwIfAborted();
    if (cause.code === 'NOD_DATABASE_STORAGE_FULL') throw cause;
    if (cause.code === '53100')
      throw Object.assign(
        new Error(
          'This computer ran out of disk space while Nod moved your saved data. Your data is unchanged. Free some space. Nod continues by itself.',
          { cause },
        ),
        { code: 'NOD_DATABASE_STORAGE_FULL', drive: 'profile' },
      );
    throw Object.assign(
      new Error(
        'Nod could not move your saved data out of its private computer. Your data is unchanged. Nod tries again by itself.',
      ),
      {
        ...startupErrorFacts(cause),
        code: 'NOD_DATABASE_MOVE_FAILED',
        details: [cause.code, cause.stack || cause.message, cause.details]
          .filter(Boolean)
          .join('\n')
          .replaceAll(saved.password, '[redacted]')
          .replaceAll(database.password, '[redacted]'),
      },
    );
  }
  await database.moved();
  await runDocker(['rm', '--force', names.postgres]).catch(() => {});
}

const networks = {
  control: '172.31.80.0/24',
  workspace: '172.31.81.0/24',
  browser: '172.31.82.0/24',
};

export async function finishRuntime({
  dataRoot,
  resourcesPath,
  assets,
  manifest,
  identity,
  saved,
  save,
  controlRoot,
  docker,
  path,
  dockerEnvironment,
  runDocker,
  runGuest,
  hold,
  startGuest,
  stopGuest,
  mayRestart = () => true,
  repairs = [],
  signal,
  status,
  prepareImage,
  database,
  onMoving,
  onMoved,
  onEvent,
  onNote,
  runtimeReady,
  memoryBytes = totalmem(),
}) {
  const lowMemory = memoryBytes <= 8 * 1024 ** 3;
  const names = computerNames(dataRoot);
  const image = (name) => manifest.images.find((item) => item.name === name).id;
  const wrapperRoot = join(controlRoot, 'bin');
  if (process.platform !== 'win32') {
    await mkdir(wrapperRoot, { recursive: true, mode: 0o700 });
    await writeFile(
      join(wrapperRoot, 'docker'),
      `#!/bin/sh
set -eu
docker=${shellQuote(docker)}
if [ "\${1-}" = exec ]; then
  previous=''
  directory=''
  target=''
  for argument in "$@"; do
    if [ "$previous" = --workdir ]; then directory="$argument"; elif [ -n "$directory" ] && [ -z "$target" ]; then target="$argument"; fi
    previous="$argument"
  done
  if [ "$target" = ${shellQuote(names.workspace)} ]; then
    case "$directory" in
      /workspace/*)
        identity="\${directory#/workspace/}"
        case "$identity" in *[!0-9a-zA-Z_-]*|'') exit 64 ;; esac
        [ "\${#identity}" -le 100 ] || exit 64
        "$docker" exec --user node --workdir /workspace "$target" mkdir -p -- "$directory" >/dev/null
        ;;
    esac
  fi
fi
exec "$docker" "$@"
`,
      { mode: 0o700 },
    );
  }
  const runtime = {
    environment: {
      PATH:
        process.platform === 'win32'
          ? path
          : [wrapperRoot, join(assets, 'docker-host/docker'), path].join(delimiter),
      ...(process.platform === 'win32'
        ? {
            NOD_WSL_DISTRIBUTION: dockerEnvironment.NOD_WSL_DISTRIBUTION,
            TEMP: dockerEnvironment.TEMP,
            TMP: dockerEnvironment.TMP,
          }
        : {}),
      DOCKER_HOST: dockerEnvironment.DOCKER_HOST,
      DOCKER_CONFIG: dockerEnvironment.DOCKER_CONFIG,
      DOCKER_CONTEXT: '',
    },
    check: async (checking) => {
      hold?.();
      const options = { signal: checking, timeout: 30_000 };
      await runGuest('touch /var/lib/docker/.nod-check\n', options);
      const containers = [names.workspace, names.browser];
      const running = await runDocker(
        ['inspect', '--format', '{{.State.Running}}', ...containers],
        options,
      );
      if (!running.includes('false')) return;
      await runGuest(checkNetworks, options);
      await runDocker(['start', ...containers], options);
    },
    close: () => stopRuntime({ dataRoot, resourcesPath }),
  };
  let reload = false;
  let engine = false;
  let swap = false;
  const loadImage = (run, check) =>
    whileProgressing(
      run,
      (extra) => runGuest('df --block-size=1M --output=used / | tail -n 1\n', extra),
      { signal, check },
    );
  const runContainer = async (name, role, args, { command = [], ...extra } = {}) => {
    await prepareImage(name, loadImage);
    const network = `nod-${role}-${identity}`;
    await runDocker([
      'network',
      'create',
      '--driver',
      'bridge',
      '--subnet',
      networks[role],
      '--opt',
      `com.docker.network.bridge.name=nod-${role}`,
      '--opt',
      'com.docker.network.bridge.enable_icc=false',
      network,
    ]);
    await runDocker(
      [
        'run',
        '-d',
        '--name',
        names[name],
        '--label',
        'dev.nod.desktop.experiment=true',
        '--network',
        network,
        ...args,
        image(name),
        ...command,
      ],
      extra,
    );
  };
  const answers = (name, command, attempts) =>
    waitFor(
      async () => {
        await containerRuns(runDocker, names, name);
        return runDocker(['exec', '--user', 'node', names[name], ...command]);
      },
      { signal, attempts },
    );
  const startContainers = async () => {
    await runGuest(protectNetworks);
    status('starting', 'Preparing secure storage and tools…', 'storage');
    const containers = lines(await runDocker(['ps', '--all', '--quiet']));
    if (containers.length) {
      await runDocker(['stop', '--time', '20', ...containers]).catch(() => {});
      await runDocker(['rm', '--force', ...containers]);
    }
    await runDocker(['network', 'prune', '--force']);
    const needed = ['workspace', 'browser', ...(database?.pendingMove ? ['postgres'] : [])];
    if (await removeImages(runDocker, reload ? [] : needed.map(image)))
      await runGuest('fstrim / || true\n').catch(() => {});
    const volumes = lines(await runDocker(['volume', 'ls', '--format', '{{.Name}}']));
    if (saved.used && !volumes.includes(`nod-workspace-${identity}`)) {
      saved.notice =
        'The storage of Nod’s private computer was lost. Your workspace files, the tools Nod installed there and your browser sign-ins start empty. Your conversations and settings are kept.';
      saved.used = false;
      await save();
    }
    if (database?.pendingMove) {
      status('starting', 'Opening your saved data…', 'storage');
      onMoving?.();
      await moveComputerDatabase({
        database,
        names,
        identity,
        volumes,
        saved,
        dockerEnvironment,
        runDocker,
        runContainer,
        signal,
        status,
        lowMemory,
      });
      await onMoved?.();
    }
    const cpus = (await runDocker(['info', '--format', '{{.NCPU}}'])) === '1' ? '1' : '2';
    status('starting', 'Preparing your workspace…', 'workspace');
    await runContainer(
      'workspace',
      'workspace',
      [
        '--init',
        '--cap-drop',
        'ALL',
        '--security-opt',
        'no-new-privileges:true',
        '--pids-limit',
        '1024',
        '--memory',
        lowMemory ? '1g' : '2g',
        ...(lowMemory ? ['--memory-swap', '2g'] : []),
        '--cpus',
        cpus,
        '--volume',
        `nod-workspace-${identity}:/workspace`,
        '--volume',
        `nod-tools-${identity}:/home/node`,
        '--entrypoint',
        '/usr/bin/sleep',
      ],
      { command: ['infinity'] },
    );
    status('starting', 'Preparing your browser…', 'browser');
    await runContainer('browser', 'browser', [
      '--init',
      '--cap-drop',
      'ALL',
      '--security-opt',
      'no-new-privileges:true',
      '--read-only',
      '--pids-limit',
      '768',
      '--memory',
      lowMemory ? (swap ? '1536m' : '1g') : '2g',
      ...(lowMemory && swap ? ['--memory-swap', '3g'] : []),
      '--cpus',
      cpus,
      '--shm-size',
      '256m',
      '--tmpfs',
      `/tmp:size=${lowMemory ? '256m' : '1g'}`,
      '--tmpfs',
      '/home/node:uid=1000,gid=1000,mode=700,size=256m',
      '--volume',
      `nod-browser-${identity}:/data`,
    ]);
    await answers('workspace', ['bash', '-c', 'python3 -I -c pass && node -v'], 4);
    await answers('browser', [
      'node',
      '-e',
      'const s=require("node:net").connect("/data/control.sock");s.on("connect",()=>{s.end();process.exit(0)});s.on("error",(e)=>{console.error("The browser did not answer: "+e.message);process.exit(1)})',
    ]);
  };
  const start = async () => {
    engine = false;
    ({ swap = false } = (await startGuest()) ?? {});
    engine = true;
    await startContainers().catch((error) => {
      if (failureReason(error) !== 'no-space' || ownerAction(error)) throw error;
      throw Object.assign(
        new Error('The disk inside Nod’s private computer is full.', { cause: error }),
        { code: 'NOD_GUEST_STORAGE_FULL', details: error.details },
      );
    });
  };
  const repairing = () => status('starting', 'Repairing your private computer…');
  const rebuildable = (error, ...others) =>
    !rebuilt.has(identity) &&
    repairable(error, signal, 'read-only', 'timeout', 'refused', ...others);
  await withRepairs(
    start,
    [
      {
        name: 'retry',
        when: (error) =>
          engine && repairable(error, signal, 'no-space', 'corrupt', 'read-only', 'timeout'),
        run: () => delay(2_000, undefined, { signal }),
      },
      {
        name: 'guest-restart',
        when: (error) => mayRestart(error) && repairable(error, signal, 'no-space'),
        run: stopGuest,
      },
      {
        name: 'image-reload',
        when: (error) => engine && rebuildable(error, 'no-space', 'corrupt'),
        run: () => {
          repairing();
          reload = true;
        },
      },
      {
        name: 'store-rebuild',
        when: (error) =>
          (engine || error.code === 'NOD_COMPUTER_DOCKER_UNAVAILABLE') && rebuildable(error),
        run: async () => {
          repairing();
          rebuilt.add(identity);
          await runEngine(runGuest, rebuildStore);
        },
      },
      ...repairs,
    ],
    onEvent,
  ).catch(async (error) => {
    if (names[error.container])
      error.details += `\n${await runGuest(`/usr/local/bin/docker logs --tail 20 ${names[error.container]} 2>&1 | tail -c 2000\n`).catch(() => '')}`;
    throw error;
  });
  rebuilt.delete(identity);
  await runtimeReady;
  const notice = await settleComputer({ saved, save, onNote });
  status('ready', 'Your private computer is ready.', 'ready');
  return { ...runtime, notice };
}

export function prepareRuntime(options) {
  const key = resolve(options.dataRoot);
  if (!preparing.has(key)) {
    let computerMayBeRunning = false;
    const progress = timedProgress();
    preparing.set(
      key,
      prepare(
        options,
        () => {
          computerMayBeRunning = true;
        },
        progress,
      )
        .catch(async (error) => {
          if (error && typeof error === 'object') error.step ??= progress.step;
          progress.step = undefined;
          if (computerMayBeRunning) {
            try {
              await stopRuntime({
                ...options,
                force: !progress.answered && !options.signal?.aborted,
              });
            } catch (cleanupError) {
              throw Object.assign(
                new AggregateError(
                  [error, cleanupError],
                  `${error.message} ${cleanupError.message}`,
                  { cause: cleanupError },
                ),
                {
                  code: error.code,
                  step: error.step,
                  details: [
                    error.stack || error.message,
                    error.details,
                    cleanupError.stack || cleanupError.message,
                    cleanupError.details,
                  ]
                    .filter(Boolean)
                    .join('\n'),
                },
              );
            }
          }
          throw error;
        })
        .finally(() => {
          preparing.delete(key);
          progress.step = undefined;
          options.onEvent?.({ event: 'runtime_steps', steps: progress.steps });
        }),
    );
  }
  return preparing.get(key);
}

function timedProgress() {
  const steps = {};
  let step;
  let since = Date.now();
  return {
    get step() {
      return step;
    },
    set step(value) {
      const now = Date.now();
      if (step) steps[step] = (steps[step] ?? 0) + Math.max(0, now - since);
      since = now;
      step = value;
    },
    steps,
  };
}

export async function computerPlaces({ dataRoot, computerDirectory }) {
  if (process.platform === 'win32') {
    const { windowsComputerPlaces } = await import('./windows.mjs');
    return windowsComputerPlaces({ dataRoot, computerDirectory });
  }
  const { limaHome } = await readComputer(resolve(dataRoot));
  const found =
    (await computerDisk(join(limaHome, 'nod'))) || (await keptComputers(limaHome)).length;
  return found ? [limaHome] : [];
}

export async function replaceComputer({ dataRoot }) {
  const path = join(dataRoot, 'desktop-runtime/state.json');
  const saved = await readState(path, ({ version }) => version === 1);
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  if (!saved) await keepDamagedFile(path);
  await writeState(path, { version: 1, ...saved, guest: undefined, initializing: true });
}

export async function removeProfile(options) {
  const dataRoot = resolve(options.dataRoot);
  if (process.platform === 'win32') {
    const { removeWindowsComputer } = await import('./windows.mjs');
    await removeWindowsComputer(dataRoot);
    return rm(dataRoot, { recursive: true, force: true });
  }
  for (const folder of computerFolders(dataRoot, await readComputer(dataRoot))) {
    await stopComputer(join(folder, 'nod'), { force: true });
    await removePath(folder);
  }
  await removePath(dataRoot);
  await rmdir(computersFolder()).catch(() => {});
}

export async function stopRuntime(options) {
  if (process.platform === 'win32') {
    const { stopWindowsRuntime } = await import('./windows.mjs');
    return stopWindowsRuntime(options);
  }
  try {
    const { limaHome } = await readComputer(resolve(options.dataRoot));
    await stopComputer(join(limaHome, 'nod'), { force: options.force });
  } catch (cause) {
    throw Object.assign(
      new Error(
        'Nod could not confirm that its private computer stopped. Try again before quitting.',
        { cause },
      ),
      {
        code: 'NOD_RUNTIME_STOP_FAILED',
        details: [cause.stack || cause.message, cause.details].filter(Boolean).join('\n'),
      },
    );
  }
}
