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
const say = (message) => console.log(`[desktop:dev] ${message}`);

const script = (name) =>
  new Promise((done) =>
    spawn(process.execPath, [join(desktop, 'scripts', name)], { stdio: 'inherit' }).once(
      'exit',
      (code) => done(code === 0),
    ),
  );
const launch = (extra, stdio) => spawn(electron, ['.', ...extra], { cwd: desktop, env, stdio });
const quit = () => launch(['--quit'], 'ignore');

let restarting = false;
let closing = false;
let rebuild = false;

function start() {
  launch(args, 'inherit').once('exit', async (code) => {
    if (!restarting || closing) process.exit(code ?? 0);
    if (rebuild) await script('build-ui.mjs');
    restarting = rebuild = false;
    start();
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
      say(`${join(directory, file)} changed. Restarting the app.`);
      restarting = true;
      quit();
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
    quit();
  });
if (closing) process.exit(0);
start();
