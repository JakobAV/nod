import { createHash } from 'node:crypto';
import { lstat, open, readdir, readFile, realpath, stat } from 'node:fs/promises';
import { connect } from 'node:net';
import { homedir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { execute } from './commands.mjs';
import { readState, removePath } from './files.mjs';

const absent = (error) => {
  if (error.code !== 'ENOENT') throw error;
};

const computerId = (root, generation) =>
  createHash('sha256')
    .update(generation ? `${root}\0${generation}` : root)
    .digest('hex')
    .slice(0, 12);

export const computersFolder = (home = homedir()) => join(home, '.nod-desktop');

export async function readComputer(root, home = homedir()) {
  const path = join(root, 'desktop-runtime/state.json');
  const saved = (await readState(path, ({ version }) => version === 1)) ?? {};
  const own = join(computersFolder(home), computerId(root));
  const recorded = typeof saved.limaHome === 'string' ? saved.limaHome : own;
  const movedRoot = join(dirname(dirname(recorded)), relative(home, root));
  const origin = [root, saved.root, movedRoot].find(
    (path) => typeof path === 'string' && computerId(path, saved.generation) === basename(recorded),
  );
  return {
    ...(origin && saved),
    version: 1,
    root: origin ?? root,
    limaHome: origin ? join(computersFolder(home), basename(recorded)) : own,
  };
}

export const computerIdentity = ({ root }) => computerId(root);

export const computerFolders = (root, { limaHome }) => [
  ...new Set([limaHome, join(dirname(limaHome), computerId(root))]),
];

export const savedDataMissing = (folder) =>
  Object.assign(
    new Error(
      `Your conversations are still in Nod’s earlier private computer in ${folder}, and that computer is gone. Put the folder back, for example from a backup. Nod continues by itself.`,
    ),
    { code: 'NOD_DATABASE_MOVE_FAILED' },
  );

export const keptComputers = async (folder) =>
  ((await readdir(folder).catch(absent)) ?? []).filter((name) => name.startsWith('nod.damaged-'));

export const startedFresh = ({ keptPaths = [] }, dataRoot) =>
  keptPaths.length
    ? `Nod started fresh with a new private computer. Your earlier conversations, memory, saved logins and workspace files stay on the old disk in ${keptPaths.join(' and ')}. Any files from those conversations stay in ${join(dataRoot, 'artifacts')}.`
    : undefined;

export async function settleComputer({ saved, save, onNote }) {
  const { notice } = saved;
  delete saved.notice;
  delete saved.unproven;
  delete saved.refused;
  saved.used = true;
  await save();
  if (notice) onNote?.(notice);
  return notice;
}

export async function computerDisk(instance) {
  for (const name of ['disk', 'diffdisk']) {
    const path = join(instance, name);
    if (await lstat(path).catch(absent)) return path;
  }
}

async function ext4Partitions(file) {
  const read = async (length, position) =>
    (await file.read(Buffer.alloc(length), 0, length, position)).buffer;
  const header = await read(512, 512);
  if (header.toString('latin1', 0, 8) !== 'EFI PART' || header.readUInt32LE(84) !== 128) return [];
  const table = await read(128 * 128, Number(header.readBigUInt64LE(72)) * 512);
  const hex = (value, digits) => value.toString(16).padStart(digits, '0');
  const found = [];
  for (let at = 0; at < table.length; at += 128) {
    const entry = table.subarray(at, at + 128);
    const first = Number(entry.readBigUInt64LE(32));
    if (first)
      found.push({
        id: [
          hex(entry.readUInt32LE(16), 8),
          hex(entry.readUInt16LE(20), 4),
          hex(entry.readUInt16LE(22), 4),
          entry.toString('hex', 24, 26),
          entry.toString('hex', 26, 32),
        ].join('-'),
        start: first * 512,
        bytes: (Number(entry.readBigUInt64LE(40)) - first + 1) * 512,
      });
  }
  const largest = found.sort((a, b) => b.bytes - a.bytes).slice(0, 2);
  for (const partition of largest) partition.superblock = await read(1024, partition.start + 1024);
  return largest.filter(({ superblock }) => superblock.readUInt16LE(0x38) === 0xef53);
}

export async function makeRootWritable(disk, { stalled = false } = {}) {
  const file = await open(disk, 'r+');
  try {
    const [root, boot] = await ext4Partitions(file);
    if (!boot) return 0;
    const errors = root.superblock.readUInt16LE(0x3a) & 2;
    const leftoverFiles = root.superblock.readUInt32LE(0x64) & 0x10000;
    if (!stalled && !(errors && leftoverFiles)) return 0;
    const kernel = new RegExp(`\\slinux\\s+/vmlinuz\\S* root=PARTUUID=${root.id} ro(?=\\s)`, 'g');
    const step = 4 * 1024 ** 2;
    const chunk = Buffer.alloc(step + 1024);
    const found = [];
    for (let from = 0; from < boot.bytes; from += step) {
      const length = Math.min(chunk.length, boot.bytes - from);
      const { bytesRead } = await file.read(chunk, 0, length, boot.start + from);
      if (!bytesRead) break;
      if (!chunk.includes(root.id)) continue;
      for (const { index, 0: line } of chunk.toString('latin1', 0, bytesRead).matchAll(kernel))
        if (index < step) found.push(boot.start + from + index + line.length - 1);
    }
    for (const position of found) await file.write(Buffer.from('w'), 0, 1, position);
    if (found.length) await file.sync();
    return found.length;
  } finally {
    await file.close();
  }
}

async function commands() {
  if (process.platform !== 'linux')
    return (await execute('/bin/ps', ['-axww', '-o', 'pid=,command='], { timeout: 30_000 }))
      .split('\n')
      .map((line) => line.trim().split(/\s+(.*)/, 2));
  const pids = (await readdir('/proc')).filter((name) => /^\d+$/.test(name));
  return Promise.all(
    pids.map(async (pid) => [
      pid,
      (await readFile(`/proc/${pid}/cmdline`, 'utf8').catch(() => '')).replaceAll('\0', ' '),
    ]),
  );
}

export async function computerProcesses(instance) {
  const folder = `${await realpath(instance).catch(() => instance)}/`;
  return (await commands())
    .filter(
      ([, command]) => command?.includes(folder) && /\/(?:limactl|qemu-system-\w+) /.test(command),
    )
    .map(([pid, command]) => ({ pid: Number(pid), agent: command.includes(' hostagent ') }));
}

const talk = (path, message = '') =>
  new Promise((resolve) => {
    let answered = false;
    const socket = connect(path, () => {
      answered = true;
      if (message) socket.write(message);
      else socket.destroy();
    });
    socket.setTimeout(10_000, () => socket.destroy());
    socket.on('error', () => {});
    socket.on('close', () => resolve(answered));
    socket.resume();
  });

async function until(done, patience) {
  const end = Date.now() + patience;
  while (!(await done())) {
    if (Date.now() >= end) return false;
    await delay(500);
  }
  return true;
}

export async function stopComputer(instance, { force = false, patience = 90_000 } = {}) {
  const stopped = async () => !(await computerProcesses(instance)).length;
  const send = (processes, signal) => {
    for (const { pid } of processes)
      try {
        process.kill(pid, signal);
      } catch (error) {
        if (error.code !== 'ESRCH') throw error;
      }
  };
  const agents = (await computerProcesses(instance)).filter(({ agent }) => agent);
  if (agents.length && !force) {
    send(agents, 'SIGINT');
    await until(stopped, patience);
  }
  send(await computerProcesses(instance), 'SIGKILL');
  if (!(await until(stopped, 10_000))) throw new Error('The Nod computer is still running.');
  if (
    process.platform === 'linux' &&
    (await talk(join(instance, 'qmp.sock'), '{"execute":"qmp_capabilities"}\n{"execute":"quit"}\n'))
  )
    await until(async () => !(await talk(join(instance, 'ha.sock'))), 10_000);
  for (const name of (await readdir(instance).catch(absent)) ?? [])
    if (/\.(?:pid|sock|tmp)$/.test(name)) await removePath(join(instance, name));
}

export async function virtualDisk(path) {
  const file = await open(path);
  try {
    const { buffer } = await file.read(Buffer.alloc(32), 0, 32, 0);
    return buffer.toString('latin1', 0, 4) === 'QFI\xfb'
      ? { format: 'qcow2', bytes: Number(buffer.readBigUInt64BE(24)) }
      : { format: 'raw', bytes: (await file.stat()).size };
  } finally {
    await file.close();
  }
}

export async function cloneDisk(source, target, options) {
  if (process.platform === 'darwin') return execute('/bin/cp', ['-c', source, target], options);
  const { format } = await virtualDisk(source);
  await execute(
    'qemu-img',
    ['create', '-q', '-f', 'qcow2', '-b', source, '-F', format, target],
    options,
  );
}

const bootStages = [
  ['kernel-panic', /Kernel panic - not syncing/],
  ['filesystem-error', /UNEXPECTED INCONSISTENCY|fsck failed|EXT4-fs error|unable to mount root/i],
  ['emergency', /emergency mode|Give root password for maintenance|\(initramfs\)/i],
  ['login', /\blogin: /],
  ['other', /\S/],
];

export async function bootLog(instance, since, exited) {
  const parts = [];
  let console = '';
  const read = async (name) => {
    const path = join(instance, name);
    return stat(path)
      .then(({ mtimeMs }) => (mtimeMs < since ? '' : readFile(path, 'latin1')))
      .catch(() => '');
  };
  for (let left = exited ? 10 : 0; left > 0; left--) {
    if ((await read('ha.stderr.log')).includes('"level":"fatal"')) break;
    await delay(100);
  }
  for (const name of ['ha.stderr.log', 'serial.log', 'serialp.log', 'serialv.log']) {
    const log = await read(name);
    if (name.startsWith('serial')) console += log.slice(-256 * 1024);
    const tail = log
      .slice(-6_000)
      .replace(/\x1b(?:\[[0-9;?]*[A-Za-z]|\][^\x07\x1b]*(?:\x07|\x1b\\)|.)/g, '')
      .replace(/[^\n\x20-\x7e]/g, '')
      .slice(-2_000)
      .trim();
    if (tail) parts.push(`${name}:\n${tail}`);
  }
  const stage = bootStages.find(([, pattern]) => pattern.test(console))?.[0] ?? 'silent';
  return { text: parts.join('\n'), stage };
}
