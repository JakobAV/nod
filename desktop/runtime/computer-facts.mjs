import { readFile, stat } from 'node:fs/promises';
import { homedir, totalmem } from 'node:os';
import { join, resolve } from 'node:path';
import { freeSpace } from './assets.mjs';
import { execute } from './commands.mjs';
import { readComputer } from './computer.mjs';

async function readWsl(run) {
  const { windowsEnvironment } = await import('./windows.mjs');
  const env = windowsEnvironment();
  const text = await run(join(env.SYSTEMROOT, 'System32', 'wsl.exe'), ['--version'], {
    env,
    timeout: 20_000,
  });
  const [wslVersion, wslKernelVersion] = text
    .split('\n')
    .map((line) => /\d+(?:\.\d+)+/.exec(line)?.[0]);
  return { wslVersion, wslKernelVersion };
}

const present = (path) =>
  stat(path).then(
    () => true,
    (error) => (error.code === 'ENOENT' ? false : undefined),
  );

export async function computerFacts({
  dataRoot,
  computerDirectory,
  platform = process.platform,
  run = execute,
  inspectDisk,
  home = homedir(),
  ...known
}) {
  const windows = platform === 'win32';
  const controlRoot = join(resolve(dataRoot), 'desktop-runtime');
  let state;
  let computer;
  try {
    state = JSON.parse(await readFile(join(controlRoot, 'state.json'), 'utf8'));
    computer = state.initializing === true ? 'unfinished' : 'ready';
  } catch (error) {
    computer = error.code === 'ENOENT' ? 'missing' : 'damaged';
  }
  const limaHome = windows
    ? undefined
    : (await readComputer(resolve(dataRoot), home).catch(() => ({}))).limaHome;
  const folder = windows
    ? (state?.computerPath ?? join(controlRoot, 'wsl'))
    : limaHome && join(limaHome, 'nod');
  const disks = folder ? (windows ? ['ext4.vhdx'] : ['disk', 'diffdisk']) : [];
  const free = (path) => path && freeSpace(path, inspectDisk).catch(() => undefined);
  const found = await Promise.all(disks.map((name) => present(join(folder, name))));
  const { error, ...versions } = windows ? await readWsl(run).catch((error) => ({ error })) : {};
  return {
    host: {
      ...known,
      ...versions,
      computer,
      computerDisk: found.includes(true) || (found.includes(undefined) ? undefined : false),
      otherDrive: Boolean(state?.computerPath || computerDirectory),
      memoryBytes: totalmem(),
      profileFreeBytes: await free(dataRoot),
      computerFreeBytes: await free(state?.computerPath ?? computerDirectory ?? limaHome),
    },
    error,
  };
}

export async function containerFacts(runDocker, name, container) {
  const [containerState, exitCode, outOfMemory, ...reason] = (
    await runDocker([
      'inspect',
      '--format',
      '{{.State.Status}} {{.State.ExitCode}} {{.State.OOMKilled}} {{.State.Error}}',
      name,
    ])
  ).split(' ');
  return {
    container,
    containerState,
    containerExitCode: Number(exitCode),
    outOfMemory: outOfMemory === 'true',
    reason: reason.join(' '),
  };
}
