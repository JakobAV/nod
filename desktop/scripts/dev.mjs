import { spawn } from 'node:child_process';
import { watch } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = resolve(desktop, '..');
const electron = createRequire(join(desktop, 'package.json'))('electron');
const args = process.argv.slice(2);
const env = {
  ...process.env,
  HOME: process.env.NOD_DESKTOP_HOME || process.env.HOME,
  NOD_DESKTOP_DEV: 'true',
};
const script = (name) =>
  new Promise((done, failed) =>
    spawn(process.execPath, [join(desktop, 'scripts', name)], { stdio: 'inherit' })
      .once('error', failed)
      .once('exit', (code) => done(code === 0)),
  );
const launch = (extra, stdio) => spawn(electron, ['.', ...extra], { cwd: desktop, env, stdio });
const testCopy = process.env.NOD_TEST_COPY === 'true';
const quit = (...extra) => launch(['--quit', ...extra], 'ignore');

let restarting = false;
let closing = false;
let rebuild = false;
let running = false;

async function start() {
  while (rebuild) {
    process.send?.('building');
    rebuild = false;
    if (!(await script('build-ui.mjs'))) {
      if (rebuild) continue;
      process.send?.('build-failed');
      console.error('The desktop UI build failed. Edit the file to try again.');
      restarting = false;
      rebuild = true;
      return;
    }
  }
  if (closing) process.exit(0);
  process.send?.('starting');
  restarting = false;
  running = true;
  launch(args, 'inherit').once('exit', (code) => {
    running = false;
    if (!restarting || closing) process.exit(code ?? 0);
    void start();
  });
}

function onChange(directory, rebuilds = false) {
  let timer;
  watch(join(root, directory), { recursive: true }, (_event, file) => {
    if (!file || !/\.(?:[cm]?[jt]s|tsx|json|css|html)$/.test(file)) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      rebuild ||= rebuilds;
      if (restarting || closing) return;
      console.log(
        `[desktop:dev] ${join(directory, file)} changed. Restarting the app${testCopy ? '' : ' once Nod is idle'}.`,
      );
      restarting = true;
      if (!running) return void start();
      process.send?.('stopping');
      quit(...(testCopy ? [] : ['--when-idle']));
    }, 200);
  });
}

for (const name of ['postgres-binaries.mjs', 'build-ui.mjs'])
  if (!(await script(name))) process.exit(1);
for (const directory of ['main', 'preload', 'runtime']) onChange(join('desktop', directory));
for (const directory of ['apps', 'ports', 'providers', 'runtime', 'server', 'shared'])
  onChange(join('src', directory));
onChange(join('desktop', 'ui'), true);
for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, () => {
    if (closing) return;
    closing = true;
    if (!running) process.exit(0);
    quit();
  });
await start();
