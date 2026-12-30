import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import {
  access,
  link,
  lstat,
  mkdtemp,
  mkdir,
  readdir,
  readFile,
  rm,
  stat,
  statfs,
} from 'node:fs/promises';
import { tmpdir, uptime } from 'node:os';
import { basename, dirname, isAbsolute, join, parse, resolve } from 'node:path';
import { Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { isDeepStrictEqual } from 'node:util';
import { assetHash, gigabytes, resumableDownload } from './assets.mjs';
import { execute } from './commands.mjs';
import { savedDataMissing, startedFresh } from './computer.mjs';
import { failureReason, ownerAction, repairable, withRepairs } from '../../src/shared/failures.mjs';
import {
  keepDamagedFile,
  movePath,
  readState,
  removePath,
  setAside,
  writeState,
} from './files.mjs';
import { rebuildStore } from './guest-config.mjs';
import { startupWslCode } from '../../src/shared/startup-feedback-facts.mjs';

const holders = new Map();
const rebuilt = new Set();
export const distributionName = (root) =>
  `nod-${createHash('sha256').update(resolve(root).toLowerCase()).digest('hex').slice(0, 12)}`;
const generatedComputerPath = (path, distribution) =>
  typeof path === 'string' &&
  isAbsolute(path) &&
  resolve(path) === path &&
  new RegExp(`^${distribution}-[a-zA-Z0-9]{6}$`).test(basename(path));
export const windowsPublisher = Object.freeze({
  name: 'n8n GmbH',
  profile: '1.3.6.1.4.1.311.97.516399124.569093350.771684794.174905458',
});

export function windowsEnvironment() {
  const environment = Object.fromEntries(
    [
      'SYSTEMROOT',
      'USERPROFILE',
      'LOCALAPPDATA',
      'TEMP',
      'TMP',
      'PSModuleAnalysisCachePath',
    ].flatMap((key) => (process.env[key] ? [[key, process.env[key]]] : [])),
  );
  if (!environment.SYSTEMROOT) throw new Error('Nod could not find the Windows system folder.');
  environment.PATH = join(environment.SYSTEMROOT, 'System32');
  return environment;
}

export async function protectWindowsProfile(root, resourcesPath) {
  await mkdir(root, { recursive: true });
  if ((await lstat(root)).isSymbolicLink()) throw new Error('The Nod profile cannot be a link.');
  const env = { ...windowsEnvironment(), NOD_PROFILE_PATH: root };
  await execute(
    join(env.SYSTEMROOT, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      join(resourcesPath, 'desktop/runtime/protect-profile.ps1'),
    ],
    { env },
  );
}

async function readComputerState(path, distribution) {
  const found = await readState(path);
  const known = (found?.distribution ?? distribution) === distribution ? (found ?? {}) : {};
  const folder = (value) => typeof value === 'string' && isAbsolute(value);
  const keptPaths = [known.keptPaths ?? []].flat().filter(folder);
  return {
    found,
    unfinished: known.initializing === true && !('guest' in known),
    saved: {
      version: 1,
      distribution,
      password: /^[a-f0-9]{64}$/.test(known.password)
        ? known.password
        : randomBytes(32).toString('hex'),
      ...(folder(known.computerPath) && { computerPath: known.computerPath }),
      ...(keptPaths.length && { keptPaths }),
      ...(typeof known.notice === 'string' && { notice: known.notice }),
      ...(known.used === true && { used: true }),
      ...(known.refused > 0 && { refused: known.refused }),
      ...(known.unproven === true && !('guest' in known) && { unproven: true }),
      initializing: false,
    },
  };
}

async function registeredFolder(distribution, env, signal) {
  const letters = await execute(
    join(env.SYSTEMROOT, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      "$ErrorActionPreference = 'Stop'; Get-ChildItem 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Lxss' | Get-ItemProperty | Where-Object { $_.DistributionName -eq $env:NOD_DISTRIBUTION } | ForEach-Object { ([int[]][char[]]$_.BasePath) -join ',' }",
    ],
    { env: { ...env, NOD_DISTRIBUTION: distribution }, signal },
  );
  const path = String.fromCharCode(...letters.split(',').map(Number)).replace(/^\\\\\?\\/, '');
  if (!isAbsolute(path)) throw new Error('Windows did not say where the private computer is.');
  return path;
}

const computerUsed = `case "$(LC_ALL=C stat /var/lib/docker 2>&1)" in *'No such file'*) exit 65 ;; esac
`;

const absent = (error) => {
  if (error.code !== 'ENOENT') throw error;
};

async function computerDisk(folder) {
  const disk = join(folder, 'ext4.vhdx');
  await stat(disk)
    .catch(async (error) => {
      absent(error);
      await movePath(`${disk}.kept`, disk);
    })
    .catch(absent);
  return stat(disk).then(
    ({ size, mtimeMs }) => ({ disk, folder, size, modified: mtimeMs }),
    absent,
  );
}

async function diskFolders({ controlRoot, distribution, known, parents }) {
  const generated = await Promise.all(
    [...new Set([controlRoot, ...parents, ...known.map(dirname)].filter(Boolean))].map(
      async (parent) =>
        (await readdir(parent).catch(() => []))
          .map((name) => join(parent, name))
          .filter((path) => generatedComputerPath(path, distribution)),
    ),
  );
  return [...new Set([...known, ...generated.flat(), join(controlRoot, 'wsl')])];
}

const wslAdvice = {
  HCS_E_HYPERV_NOT_INSTALLED:
    'WSL is installed, but Windows can’t start virtual machines. Turn on virtualization in your PC’s firmware (BIOS or UEFI) settings and the Virtual Machine Platform Windows feature. If Windows runs in a virtual machine, turn on nested virtualization for it. Then restart your PC.',
  HCS_E_SERVICE_NOT_AVAILABLE:
    'WSL is installed, but Windows can’t start its virtual machine. Restart your PC. If that doesn’t help, check that the Virtual Machine Platform Windows feature is on and that the Hyper-V Host Compute Service (vmcompute) can start.',
  ERROR_SERVICE_DISABLED:
    'The Windows Subsystem for Linux service (WslService) is turned off. Open Services in Windows and set it to Manual.',
};

async function runWsl(wsl, args, options) {
  try {
    return await execute(wsl, args, options);
  } catch (error) {
    options.signal?.throwIfAborted();
    const details = error.details ?? '';
    const wslCode = startupWslCode(details.match(/\bWsl\/(?:\w+\/)*(\w+)\b/)?.[1]);
    if (wslCode) error.wslCode = wslCode;
    const explain = (message, code) =>
      Object.assign(error, { message: `${message} ${error.message}` }, code && { code });
    const inGuest = args[0] === '--distribution' && !/\/CreateVm\//.test(details);
    if (!inGuest && failureReason(error) === 'timeout')
      explain(
        'WSL did not answer in time. Nod tries again by itself. If this continues, restart your PC.',
        'NOD_WSL_FAILED',
      );
    else if (
      (error.exitCode === 50 && !inGuest) ||
      error.errno === 'ENOENT' ||
      ['WSL_E_WSL_OPTIONAL_COMPONENT_REQUIRED', '0x8007019e'].includes(wslCode)
    )
      explain('Nod needs WSL 2, which isn’t installed on this PC.', 'NOD_WSL_REQUIRED');
    else if (wslAdvice[wslCode]) explain(wslAdvice[wslCode], 'NOD_WSL_FAILED');
    else if (wslCode === 'ERROR_SHARING_VIOLATION')
      explain(
        'Another program, such as a backup or a virus scan, has the disk of Nod’s private computer open. Nod continues by itself once that program is done.',
      );
    else if (/\bWsl\/CallMsi\//.test(details))
      explain(
        'Windows could not finish installing or updating WSL. A device policy or missing administrator rights can cause this. Select Install WSL to try it as an administrator, or ask whoever manages this PC.',
        'NOD_WSL_FAILED',
      );
    else if (/^--(?:status|list)$/.test(args[0]) || /\/CreateVm\//.test(details))
      explain(
        'WSL is installed but doesn’t work. Select Install WSL to repair it.',
        'NOD_WSL_FAILED',
      );
    throw error;
  }
}

async function distributions(host) {
  const list = async (...scope) =>
    (await host(['--list', '--quiet', ...scope]))
      .split(/\r?\n/)
      .map((value) => value.trim())
      .filter(Boolean);
  const ready = await list();
  return { ready, registered: [...new Set([...ready, ...(await list('--all'))])] };
}

export async function installWsl({ signal, update = false } = {}) {
  const env = windowsEnvironment();
  const folder = await mkdtemp(join(tmpdir(), 'nod-wsl-'));
  const log = join(folder, 'install.log');
  try {
    await execute(
      join(env.SYSTEMROOT, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `$ErrorActionPreference='Stop'; $system = Join-Path $env:SYSTEMROOT 'System32'; try { $p=Start-Process -FilePath (Join-Path $system 'cmd.exe') -ArgumentList ('/d /s /c ""' + (Join-Path $system 'wsl.exe') + '" ${update ? '--update' : '--install --no-distribution'} --web-download > "' + $env:NOD_WSL_LOG + '" 2>&1"') -Verb RunAs -WindowStyle Hidden -Wait -PassThru } catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1223 }; exit $p.ExitCode`,
      ],
      { env: { ...env, NOD_WSL_LOG: log }, signal, timeout: 1_200_000 },
    );
  } catch (error) {
    const output = await readFile(log).catch(() => Buffer.alloc(0));
    const text = output.toString(output.includes(0) ? 'utf16le' : 'utf8').replace(/\s+/g, ' ');
    throw text.trim()
      ? Object.assign(error, {
          message: `Windows could not install WSL (${error.exitCode}). ${text.trim().slice(-500)}`,
          details: text.trim(),
        })
      : error;
  } finally {
    await rm(folder, { recursive: true, force: true }).catch(() => {});
  }
}

async function download(
  { url, bytes, sha256 },
  path,
  { signal, fetch, onProgress = () => {}, stallTimeout = 5 * 60_000 },
) {
  signal?.throwIfAborted();
  const saved = await lstat(path).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (saved?.isFile() && saved.size === bytes) {
    if ((await assetHash(path, signal)) === sha256) {
      onProgress(1);
      return;
    }
    await rm(path, { force: true });
  }
  const stalled = new AbortController();
  const downloadSignal = AbortSignal.any([...(signal ? [signal] : []), stalled.signal]);
  let timer;
  const alive = () => {
    clearTimeout(timer);
    timer = setTimeout(
      () => stalled.abort(new Error('The Nod download stopped receiving data.')),
      stallTimeout,
    );
    timer.unref?.();
  };
  const { secondsLeft, stream, interrupted } = await resumableDownload(url, path, {
    bytes,
    fetch,
    signal: downloadSignal,
    onData: alive,
  });
  const hash = createHash('sha256');
  let received = 0;
  let reported = 0;
  const check = new Writable({
    write(chunk, encoding, callback) {
      received += chunk.length;
      hash.update(chunk);
      if (Date.now() - reported > 250) {
        reported = Date.now();
        onProgress(received / bytes, secondsLeft(received));
      }
      callback(received > bytes ? new Error('The Nod download is larger than expected.') : null);
    },
  });
  try {
    alive();
    await pipeline(stream, check, { signal: downloadSignal });
    if (received !== bytes || hash.digest('hex') !== sha256)
      throw new Error('The Nod download failed its integrity check. Try again.');
  } catch (error) {
    if (!interrupted()) await rm(path, { force: true });
    if (stalled.signal.aborted) throw stalled.signal.reason;
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export async function unsignedWindowsFiles(files, { release = false, signal } = {}) {
  const env = {
    ...windowsEnvironment(),
    NOD_PUBLISHER: windowsPublisher.name,
    NOD_PUBLISHER_PROFILE: windowsPublisher.profile,
    NOD_RELEASE: release ? '1' : '0',
  };
  const unsigned = [];
  for (let index = 0; index < files.length; index += 50) {
    const output = await execute(
      join(env.SYSTEMROOT, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        "$ErrorActionPreference = 'Stop'; foreach ($file in (ConvertFrom-Json $env:NOD_SIGNED_FILES)) { $signature = Get-AuthenticodeSignature -LiteralPath $file; $certificate = $signature.SignerCertificate; $valid = $signature.Status -eq 'Valid'; $ours = $valid -and $certificate.GetNameInfo('SimpleName', $false) -eq $env:NOD_PUBLISHER -and @($certificate.EnhancedKeyUsageList.ObjectId) -contains $env:NOD_PUBLISHER_PROFILE -and ($env:NOD_RELEASE -ne '1' -or $signature.TimeStamperCertificate); $windows = $valid -and $env:NOD_RELEASE -eq '1' -and $signature.SignatureType -eq 'Catalog' -and $certificate.Subject -like '*, O=Microsoft Corporation,*'; if (-not ($ours -or $windows)) { \"$file ($($signature.Status), $($signature.SignatureType), $($certificate.Subject))\" } }",
      ],
      {
        env: { ...env, NOD_SIGNED_FILES: JSON.stringify(files.slice(index, index + 50)) },
        signal,
        timeout: 300_000,
      },
    );
    unsigned.push(...output.split(/\r?\n/).filter(Boolean));
  }
  return unsigned;
}

export async function stageWindowsUpdate(
  candidate,
  {
    directory,
    resourcesPath,
    signal,
    fetch,
    includeRuntime = true,
    onProgress = () => {},
    unsigned = unsignedWindowsFiles,
    stallTimeout,
  },
) {
  if (
    !/^\d+\.\d+\.\d+$/.test(candidate?.version) ||
    candidate.installer?.file !== 'nod-Setup-x64.exe' ||
    candidate.runtime?.file !== 'nod-Runtime-win32-x64.tar.gz' ||
    [candidate.installer, candidate.runtime].some(
      (file) =>
        !Number.isSafeInteger(file.bytes) ||
        file.bytes < 1 ||
        file.bytes > 8 * 1024 ** 3 ||
        !/^[a-f0-9]{64}$/.test(file.sha256),
    )
  )
    throw new Error('The Nod update is invalid.');
  const target = join(directory, candidate.version);
  await mkdir(target, { recursive: true });
  for (const name of await readdir(directory))
    if (/^\d+\.\d+\.\d+$/.test(name) && name !== candidate.version)
      await rm(join(directory, name), { recursive: true, force: true });
  const files = [candidate.installer];
  if (includeRuntime) {
    const installed = JSON.parse(
      await readFile(join(resourcesPath, 'windows-runtime/manifest.json'), 'utf8').catch(
        () => '{}',
      ),
    );
    if (installed.guest?.sha256 !== candidate.runtime.sha256) files.unshift(candidate.runtime);
  }
  if (files.length === 1) await rm(join(target, candidate.runtime.file), { force: true });
  const total = files.reduce((sum, file) => sum + file.bytes, 0);
  let done = 0;
  for (const file of files) {
    await download(file, join(target, file.file), {
      signal,
      fetch,
      stallTimeout,
      onProgress: (progress) => onProgress((done + progress * file.bytes) / total),
    });
    done += file.bytes;
    onProgress(done / total);
  }
  if ((await unsigned([join(target, candidate.installer.file)], { signal })).length) {
    await rm(join(target, candidate.installer.file), { force: true });
    throw new Error(`The Nod update is not signed by ${windowsPublisher.name}.`);
  }
  return target;
}

export async function prepareWindowsRuntime(options, onComputerStart, progress = {}) {
  progress.step = 'wsl';
  try {
    return await prepareWindows(options, onComputerStart, progress);
  } catch (error) {
    await progress.explain?.(error).catch(() => {});
    throw Object.assign(error, { step: error.step ?? progress.step });
  }
}

async function prepareWindows(options, onComputerStart, progress) {
  const dataRoot = resolve(options.dataRoot);
  const resourcesPath = resolve(options.resourcesPath);
  const signal = options.signal;
  const onStatus = options.onStatus || (() => {});
  const status = (value) => onStatus({ stage: 'computer', ...value });
  const hostEnvironment = windowsEnvironment();
  const wsl = join(hostEnvironment.SYSTEMROOT, 'System32/wsl.exe');
  const host = (args, extra) =>
    runWsl(wsl, args, { env: hostEnvironment, signal, timeout: 300_000, ...extra });
  await host(['--status']);
  progress.step = 'assets';
  const controlRoot = join(dataRoot, 'desktop-runtime');
  await mkdir(controlRoot, { recursive: true });
  const assets = join(resourcesPath, 'windows-runtime');
  const manifest = JSON.parse(await readFile(join(assets, 'manifest.json'), 'utf8'));
  const docker = join(assets, 'bin/docker.exe');
  await access(docker);
  const distribution = distributionName(dataRoot);
  const configPath = join(controlRoot, 'state.json');
  const { found, unfinished, saved } = await readComputerState(configPath, distribution);
  if (!found)
    await protectWindowsProfile(dataRoot, resourcesPath).catch((error) =>
      options.onNote?.(`Nod could not change the permissions of its own folder. ${error.message}`),
    );
  if (saved.password !== found?.password) await keepDamagedFile(configPath);
  let stored = found;
  const save = async () => {
    if (isDeepStrictEqual(saved, stored)) return;
    await writeState(configPath, saved);
    stored = structuredClone(saved);
  };
  const guestArgs = ['--distribution', distribution, '--user', 'root', '--exec'];
  const guest = (command, extra) => host([...guestArgs, ...command], extra);
  const runGuest = (input, extra) => guest(['/bin/bash', '-s'], { input, ...extra });
  const inspect = options.inspectDisk ?? statfs;
  const chosen = options.computerDirectory && resolve(options.computerDirectory);
  const generated = (folder) => generatedComputerPath(folder, distribution);
  const keep = async (folder) => {
    saved.keptPaths = [...new Set([...(saved.keptPaths ?? []), folder])];
    await save();
  };
  const removeFolder = async (folder) => {
    if (generated(folder) && !saved.keptPaths?.includes(folder)) await removePath(folder);
  };
  const keepUnmoved = (folder, error) => {
    if (!options.database?.pendingMove) return;
    throw Object.assign(error, {
      code: 'NOD_DATABASE_MOVE_FAILED',
      message: `Your saved conversations are still in Nod’s private computer in ${folder}, and Windows can’t open it. Nod keeps that computer and tries again by itself. ${error.message}`,
    });
  };
  const report = (repair, worked, error) =>
    options.onEvent?.({ event: 'repair', repair, worked, error });

  progress.step = 'wsl';
  const { ready, registered } = await distributions(host);
  let listed = registered.includes(distribution);

  const missingDrive = (folder) =>
    inspect(parse(folder).root).then(
      () => false,
      () => true,
    );

  const fresh = options.database?.keepComputer === true;
  let current;
  const findDisks = async () => {
    progress.step = 'start';
    current = listed && (await registeredFolder(distribution, hostEnvironment, signal));
    const known = [...new Set([saved.computerPath, current])].filter(Boolean);
    for (const folder of known) {
      if (!(await missingDrive(folder))) continue;
      const { root } = parse(folder);
      if (options.database?.pendingMove)
        throw Object.assign(
          new Error(
            `Your conversations are still in Nod’s private computer on drive ${root}, which isn’t connected. Connect it. Nod continues by itself.`,
          ),
          { code: 'NOD_DATABASE_MOVE_FAILED' },
        );
      if (!fresh && (!chosen || (await missingDrive(chosen))))
        throw Object.assign(
          new Error(
            `Nod’s private computer is on drive ${root}, which isn’t connected. Connect it and Nod continues by itself. To set up a new private computer on another drive, select Choose folder.`,
          ),
          { code: 'NOD_COMPUTER_FOLDER_UNAVAILABLE' },
        );
      await keep(folder);
    }
    const parents = [chosen, ...(saved.keptPaths ?? []).map(dirname)];
    const folders = await diskFolders({ controlRoot, distribution, known, parents });
    const disks = (await Promise.all(folders.map(computerDisk))).filter(Boolean);
    return { known, disks };
  };
  const release = async () => {
    if (!listed) return;
    const disk = join(current, 'ext4.vhdx');
    if (!(await missingDrive(current)))
      await link(disk, `${disk}.kept`).catch((error) => {
        if (!['ENOENT', 'EEXIST'].includes(error.code)) return movePath(disk, `${disk}.kept`);
      });
    await host(['--unregister', distribution]);
    listed = false;
    await movePath(`${disk}.kept`, disk).catch(absent);
  };

  const keepComputer = async () => {
    const { disks } = await findDisks();
    const folders = disks.map(({ folder }) => folder);
    if (folders.length) saved.keptPaths = [...new Set([...(saved.keptPaths ?? []), ...folders])];
    saved.notice = startedFresh(saved, dataRoot);
    await save();
    if (ready.includes(distribution)) await host(['--terminate', distribution]);
    await release();
    for (const { disk } of disks) await setAside(disk);
    delete saved.computerPath;
    delete saved.refused;
    await save();
    if (saved.notice) options.onNote?.(saved.notice);
    await options.database.computerKept();
  };

  const recoverComputer = async () => {
    const { known, disks: found } = await findDisks();
    const rank = ({ folder }) =>
      known.includes(folder) ? known.length - known.indexOf(folder) : 0;
    const usable = (folder) =>
      options.database?.pendingMove ? !known.length : !saved.keptPaths?.includes(folder);
    const disks = found
      .filter(({ folder }) => known.includes(folder) || usable(folder))
      .sort((a, b) => rank(b) - rank(a) || b.modified - a.modified);
    if (options.database?.pendingMove && !disks.length && !saved.keptPaths)
      throw savedDataMissing(known[0] ?? join(controlRoot, 'wsl'));
    const wanted = saved.computerPath;
    for (const { disk, folder } of disks) {
      await release();
      try {
        await host(['--import-in-place', distribution, disk]);
      } catch (error) {
        report('computer-adopted', false, error);
        if (failureReason(error) !== 'corrupt') throw error;
        keepUnmoved(folder, error);
        await keep(folder);
        await setAside(disk);
        continue;
      }
      listed = true;
      current = folder;
      saved.computerPath = folder;
      if (wanted && folder !== wanted)
        saved.notice = `Nod could not open its private computer in ${wanted}, so it opened an earlier one in ${folder}. Newer workspace files may be missing.`;
      await save();
      const used = await runGuest(computerUsed).then(
        () => true,
        (error) => {
          if (error.exitCode !== 65) throw error;
          return false;
        },
      );
      if (used) {
        report('computer-adopted', true);
        return true;
      }
      await host(['--unregister', distribution]);
      listed = false;
      await removeFolder(folder);
    }
    await release();
    delete saved.computerPath;
    if (wanted) report('computer-replaced', true);
    if (wanted)
      saved.notice = saved.keptPaths?.includes(wanted)
        ? `Nod could not open its private computer, so it set up a new one. The old one is kept in ${wanted}.`
        : `Nod’s private computer in ${wanted} was gone, so Nod set up a new one. Workspace files and browser sign-ins start empty.`;
    return false;
  };

  const freeSpace = ({ bavail, bsize }) => Number(bavail) * Number(bsize);
  const requireSpace = async (folder, bytes, downloadBytes) => {
    const drives = new Map();
    for (const [path, needed] of [
      [folder, bytes],
      [controlRoot, downloadBytes],
    ]) {
      if (!needed) continue;
      const space = await inspect(path);
      const device = space.dev ?? (await stat(path)).dev;
      const free = freeSpace(space);
      const drive = drives.get(device) ?? { path, free, needed: 2 * 1024 ** 3 };
      drive.needed += needed;
      drives.set(device, drive);
    }
    for (const { path, free, needed } of drives.values())
      if (free < needed)
        throw storageError(
          path,
          Object.assign(
            new Error(
              `Nod needs ${gigabytes(needed)} GB of free space on drive ${parse(path).root} for its private computer, and ${gigabytes(free)} GB is free.`,
            ),
            { freeBytes: free, neededBytes: needed },
          ),
        );
  };
  const storageError = (path, error) => {
    const movable = !listed && path === newFolder;
    const { root } = parse(path);
    const { freeBytes, neededBytes } = error;
    const reason =
      !neededBytes && freeBytes < 1024 ** 3
        ? `Drive ${root} has only ${gigabytes(freeBytes)} GB of free space left for Nod’s private computer.`
        : error.message;
    return Object.assign(error, {
      details: [error.message, error.details].filter(Boolean).join('\n'),
      code: movable ? 'NOD_COMPUTER_STORAGE_FULL' : 'RUNTIME_DISK_SPACE',
      drive: path === controlRoot ? 'profile' : 'computer',
      message: `${reason} Free space on drive ${root}${movable ? ', or select Choose folder to keep the private computer on another drive' : ''}. Nod then continues by itself.`,
    });
  };
  progress.explain = async (error) => {
    const target = { download: controlRoot, import: newFolder }[progress.step];
    const path = target ?? saved.computerPath ?? newFolder;
    const freeBytes = await inspect(path).then(freeSpace, () => undefined);
    const full = target && failureReason(error) === 'no-space';
    if (full || (!ownerAction(error) && freeBytes < 1024 ** 3))
      return storageError(path, Object.assign(error, { freeBytes }));
    if (error.code || error.wslCode !== 'E_FAIL') return;
    saved.refused ??= Date.now();
    await save();
    if (saved.refused > Date.now() - uptime() * 1000)
      Object.assign(error, {
        code: 'NOD_WSL_RESTART_REQUIRED',
        message: `Windows could not start Nod’s private computer. This can happen after its drive was full. Nod tries again by itself. If this stays, restart your PC. Your files stay. ${error.message}`,
      });
  };

  const placedPack = join(assets, manifest.guest.file);
  const packName = `guest-${manifest.guest.sha256.slice(0, 12)}.tar.gz`;
  const removePacks = async (keepName) => {
    for (const name of await readdir(controlRoot))
      if (/^guest(?:-[a-f0-9]{12}\.tar\.gz|\.tar)$/.test(name) && name !== keepName)
        await rm(join(controlRoot, name), { force: true });
  };
  const openPack = async (folder, bytes) => {
    const placed = await stat(placedPack).then(
      async ({ size }) =>
        size === manifest.guest.bytes &&
        (await assetHash(placedPack, signal)) === manifest.guest.sha256,
      () => false,
    );
    await removePacks(packName);
    const pack = placed ? placedPack : join(controlRoot, packName);
    const partial = placed ? 0 : ((await stat(pack).catch(() => undefined))?.size ?? 0);
    await requireSpace(folder, bytes, placed ? 0 : Math.max(0, manifest.guest.bytes - partial));
    if (placed) return pack;
    if (!options.resolveDownloadUrl)
      throw new Error(
        'Put nod-Runtime-win32-x64.tar.gz next to nod-Setup-x64.exe, then run the installer again.',
      );
    progress.step = 'download';
    const message = 'Downloading your private computer…';
    status({ phase: 'downloading', message, progress: 0 });
    await download(
      { ...manifest.guest, url: await options.resolveDownloadUrl(manifest, signal) },
      pack,
      {
        signal,
        fetch: options.fetch,
        onProgress: (progress, secondsLeft) =>
          status({ phase: 'downloading', message, progress, secondsLeft }),
      },
    );
    progress.step = 'assets';
    return pack;
  };
  const imageBytes = (images) =>
    images
      .filter(({ name }) => name !== 'postgres' || options.database?.pendingMove)
      .reduce((bytes, { size }) => bytes + size, 0);

  const newFolder = chosen ?? controlRoot;
  const createComputer = async () => {
    progress.step = 'assets';
    status({ phase: 'installing', message: 'Installing your private computer…' });
    await useFolder(async () => {
      await stat(newFolder).catch(() => mkdir(newFolder, { recursive: true }));
      await inspect(newFolder);
    });
    const pack = await openPack(
      newFolder,
      manifest.guest.expandedBytes + imageBytes(manifest.images),
    );
    status({ phase: 'installing', message: 'Installing your private computer…' });
    progress.step = 'import';
    saved.computerPath = await useFolder(() => mkdtemp(join(newFolder, `${distribution}-`)));
    saved.initializing = true;
    delete saved.used;
    await save();
    if (chosen) await useFolder(() => protectWindowsProfile(saved.computerPath, resourcesPath));
    await host(['--import', distribution, saved.computerPath, pack, '--version', '2'], {
      timeout: 1_200_000,
    });
    listed = true;
    saved.initializing = false;
    saved.unproven = true;
    await save();
  };
  const useFolder = (action) =>
    action().catch(async (error) => {
      signal?.throwIfAborted();
      if (!chosen) throw error;
      const reason = (await missingDrive(newFolder))
        ? `Drive ${parse(newFolder).root} isn’t connected.`
        : error.message;
      throw Object.assign(
        new Error(
          `Nod can’t keep its private computer in ${newFolder}. ${reason} Select Choose folder to use another one.`,
          { cause: error },
        ),
        { code: 'NOD_COMPUTER_FOLDER_UNAVAILABLE', details: error.details },
      );
    });

  const discardComputer = async () => {
    saved.initializing = true;
    delete saved.unproven;
    await save();
    if (listed) await host(['--unregister', distribution]);
    listed = false;
    await removeFolder(saved.computerPath);
    delete saved.computerPath;
  };
  if (fresh) await keepComputer();
  const unused = fresh || unfinished || (saved.unproven && !ready.includes(distribution));
  if (unused) await discardComputer();
  onComputerStart();
  if (unused || !(ready.includes(distribution) || (await recoverComputer())))
    await createComputer();
  else
    saved.computerPath ??= await registeredFolder(distribution, hostEnvironment, signal).catch(
      () => undefined,
    );
  await save();

  status({ phase: 'starting', message: 'Starting your private computer…' });
  const guestScript = '/usr/local/lib/nod/windows-guest.py';
  const startGuest = async () => {
    progress.step = 'start';
    await guest(
      [
        '/bin/bash',
        '-ec',
        `mkdir -p /usr/local/lib/nod /var/lib/nod; printf %s ${distribution.slice(4)} > /var/lib/nod/identity; cat > ${guestScript}.new; mv -f ${guestScript}.new ${guestScript}; exec /usr/bin/python3 ${guestScript} start`,
      ],
      {
        input: await readFile(join(resourcesPath, 'desktop/runtime/windows-guest.py')),
        timeout: 900_000,
      },
    ).catch((error) => {
      if (error.details?.includes('Docker did not start'))
        error.code = 'NOD_COMPUTER_DOCKER_UNAVAILABLE';
      throw error;
    });
  };
  const stopGuest = async () => {
    status({ phase: 'starting', message: 'Restarting your private computer…' });
    holders.delete(distribution);
    await host(['--terminate', distribution]);
  };
  const engineDown = (error, ...others) =>
    error.code === 'NOD_COMPUTER_DOCKER_UNAVAILABLE' && repairable(error, signal, ...others);
  const startEngine = () =>
    withRepairs(
      startGuest,
      [
        { name: 'guest-restart', when: (error) => engineDown(error), run: stopGuest },
        {
          name: 'store-rebuild',
          when: (error) => !rebuilt.has(distribution) && engineDown(error, 'read-only'),
          run: async () => {
            status({ phase: 'starting', message: 'Repairing your private computer…' });
            rebuilt.add(distribution);
            await runGuest(rebuildStore, { timeout: 1_200_000 });
          },
        },
      ],
      options.onEvent,
    );
  await startEngine().catch(async (error) => {
    const { unproven } = saved;
    const replaceable = unproven
      ? !rebuilt.has(distribution) && repairable(error, signal, 'timeout', 'permission')
      : /\/CreateInstance\/(?:MountDisk\/|WSL_E_DISK_CORRUPTED)/.test(error.details) &&
        ['corrupt', 'not-found'].includes(failureReason(error));
    if (!replaceable) throw error;
    if (unproven) await discardComputer();
    if (unproven || !(await recoverComputer())) await createComputer();
    await save();
    if (unproven) rebuilt.add(distribution);
    await startEngine();
    if (unproven) report('computer-replaced', true, error);
  });
  const hold = () => {
    if (holders.has(distribution)) return;
    const holder = spawnDistributionHolder(wsl, guestArgs, hostEnvironment);
    holder.on('exit', () => {
      if (holders.get(distribution) !== holder) return;
      holders.delete(distribution);
      options.onLost?.('holder-exit');
    });
    holders.set(distribution, holder);
  };
  hold();
  const dockerEnvironment = {
    ...hostEnvironment,
    TEMP: join(controlRoot, 'temp'),
    TMP: join(controlRoot, 'temp'),
    NOD_WSL_DISTRIBUTION: distribution,
    DOCKER_CONFIG: join(controlRoot, 'docker-config'),
    DOCKER_HOST: '',
    DOCKER_CONTEXT: '',
  };
  await mkdir(dockerEnvironment.TEMP, { recursive: true });
  await mkdir(dockerEnvironment.DOCKER_CONFIG, { recursive: true });
  const runDocker = (args, extra) =>
    execute(docker, args, { env: dockerEnvironment, signal, ...extra });
  let packing;
  const installPack = async () => {
    const missing = await Promise.all(
      manifest.images.map(async (image) =>
        (await runDocker(['image', 'inspect', '--format', '{{.Id}}', image.id]).catch(() => '')) ===
        image.id
          ? []
          : image,
      ),
    );
    const folder = saved.computerPath ?? controlRoot;
    const { size = 0 } = (await computerDisk(folder)) ?? {};
    const used = await runGuest('df --block-size=1 --output=used / | tail -n 1\n');
    const pack = await openPack(
      folder,
      Math.max(0, manifest.guest.bytes + imageBytes(missing.flat()) - Math.max(0, size - used)),
    );
    status({ phase: 'installing', message: 'Updating your private computer…' });
    await guest(['/bin/bash', '-ec', 'tar -xzf - -C / opt/nod-assets; sync'], {
      input: createReadStream(pack),
      timeout: 1_800_000,
    });
  };
  const runtime = await options.finishRuntime({
    dataRoot,
    resourcesPath,
    assets,
    manifest,
    identity: distribution.slice(4),
    saved,
    save,
    controlRoot,
    docker,
    path: `${join(assets, 'bin')};${hostEnvironment.PATH}`,
    dockerEnvironment,
    runDocker,
    runGuest,
    hold,
    startGuest: async () => {
      if (!holders.has(distribution)) await startGuest();
      hold();
    },
    stopGuest,
    signal,
    status: (phase, message, stage) => {
      if (stage) progress.step = stage;
      status({ phase, message, stage });
    },
    prepareImage: async (name, load) => {
      const input = JSON.stringify(manifest.images.find((image) => image.name === name));
      const run = () =>
        load((extra) => guest(['/usr/bin/python3', guestScript, 'image'], { input, ...extra }));
      await run().catch(async (error) => {
        if (error.exitCode !== 65) throw error;
        await (packing ??= installPack()).catch((cause) => {
          throw Object.assign(cause, { step: 'assets' });
        });
        await run();
      });
    },
    database: options.database,
    onMoving: options.onMoving,
    onMoved: options.onMoved,
    onEvent: options.onEvent,
    onNote: options.onNote,
  });
  rebuilt.delete(distribution);
  await removePacks().catch(() => {});
  await rm(placedPack, { force: true }).catch(() => {});
  return runtime;
}

const installedComputers = async (timeout) => {
  const env = windowsEnvironment();
  const wsl = join(env.SYSTEMROOT, 'System32/wsl.exe');
  const host = (args) => runWsl(wsl, args, { env, timeout });
  const computers = await host(['--status']).then(
    () => distributions(host),
    (error) => {
      if (error.code !== 'NOD_WSL_REQUIRED') throw error;
      return { ready: [], registered: [] };
    },
  );
  return { host, ...computers };
};

export async function stopWindowsRuntime(options) {
  const dataRoot = resolve(options.dataRoot);
  const distribution = distributionName(dataRoot);
  const holder = holders.get(distribution);
  try {
    await stat(join(dataRoot, 'desktop-runtime/state.json'));
    const { host, ready } = await installedComputers(90_000);
    if (ready.includes(distribution)) {
      await host([
        '--distribution',
        distribution,
        '--user',
        'root',
        '--exec',
        '/usr/local/bin/docker',
        'stop',
        '--time',
        '20',
        ...['workspace', 'browser', 'postgres'].map(
          (role) => `nod-${role}-${distribution.slice(4)}`,
        ),
      ]).catch(() => {});
      holders.delete(distribution);
      await host(['--terminate', distribution]);
    }
    holders.delete(distribution);
    holder?.stdin?.end();
    holder?.kill();
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw Object.assign(
      new Error(
        'Nod could not confirm that its private computer stopped. Try again before quitting.',
        { cause: error },
      ),
      { code: 'NOD_RUNTIME_STOP_FAILED' },
    );
  }
}

export async function windowsComputerPlaces({ dataRoot, computerDirectory }) {
  const root = resolve(dataRoot);
  const controlRoot = join(root, 'desktop-runtime');
  const distribution = distributionName(root);
  const { saved } = await readComputerState(join(controlRoot, 'state.json'), distribution);
  const registered = await registeredFolder(
    distribution,
    windowsEnvironment(),
    AbortSignal.timeout(30_000),
  ).catch(() => undefined);
  const { keptPaths = [] } = saved;
  const folders = await diskFolders({
    controlRoot,
    distribution,
    known: [...new Set([saved.computerPath, registered])].filter(Boolean),
    parents: [computerDirectory, ...keptPaths.map(dirname)],
  });
  const names = await Promise.all(folders.map((folder) => readdir(folder).catch(() => [])));
  const found = folders.filter((_, index) =>
    names[index].some((name) => /^ext4\.vhdx(?:\.kept)?$/.test(name)),
  );
  return [...new Set([...found, ...keptPaths])];
}

export async function removeWindowsComputer(dataRoot) {
  const distribution = distributionName(dataRoot);
  const { host, registered } = await installedComputers(300_000);
  const { saved } = await readComputerState(
    join(dataRoot, 'desktop-runtime/state.json'),
    distribution,
  );
  if (registered.includes(distribution)) await host(['--unregister', distribution]);
  for (const path of [saved.computerPath, saved.keptPaths].flat())
    if (path && (basename(path) === distribution || generatedComputerPath(path, distribution)))
      await removePath(path);
}

export function spawnDistributionHolder(wsl, guestArgs, env, spawnFn = spawn) {
  const holder = spawnFn(wsl, [...guestArgs, '/bin/cat'], {
    env,
    stdio: ['pipe', 'ignore', 'ignore'],
    windowsHide: true,
  });
  holder.on('error', () => {});
  holder.stdin?.on('error', () => {});
  holder.unref?.();
  return holder;
}
