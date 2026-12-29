import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, openSync, readFileSync } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appWindowPath } from '../desktop/main/app-links.mjs';
import { modelId, startScriptedModel } from './scripted-model.mjs';
import { createLog } from './throwaway-log.mjs';

const self = fileURLToPath(import.meta.url);
const root = resolve(import.meta.dirname, '..');
const restarting = 'Restarting the app.';
const name = `nod-throwaway-${createHash('sha256').update(root).digest('hex').slice(0, 10)}`;
const home = join('/tmp', name);
const files = {
  state: join(home, 'state.json'),
  log: join(home, 'app.log'),
  events: join(home, 'events.jsonl'),
};
const log = createLog(home);
const owned = new RegExp(
  `(?:throwaway\\.mjs serve |--user-data-dir=/tmp/|postgres -D /tmp/)${name}(?![\\w-])`,
);
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const read = (path) => (existsSync(path) ? readFileSync(path, 'utf8') : '');
const state = () => JSON.parse(read(files.state) || '{}');
const save = async (value) => {
  await writeFile(`${files.state}.new`, JSON.stringify({ ...state(), ...value }));
  await rename(`${files.state}.new`, files.state);
};

function processes() {
  const { stdout } = spawnSync('ps', ['-axww', '-o', 'pid=,command='], { encoding: 'utf8' });
  return stdout
    .split('\n')
    .map((line) => /^\s*(\d+) (.*)$/.exec(line))
    .filter((match) => match && Number(match[1]) !== process.pid)
    .filter(([, , command]) => owned.test(command))
    .map(([, pid]) => Number(pid));
}

const signal = (pids, kind) => {
  for (const pid of pids)
    try {
      process.kill(pid, kind);
    } catch (error) {
      if (error.code !== 'ESRCH') throw error;
    }
};

const running = () => {
  const now = state();
  return now.started && processes().includes(now.pid) ? now : undefined;
};

async function gone(seconds) {
  for (let left = seconds * 5; left > 0 && processes().length; left--) await wait(200);
  return !processes().length;
}

function browser(args, options = { stdio: 'inherit' }) {
  return spawnSync(
    join(root, 'node_modules', '.bin', 'agent-browser'),
    ['--session', name, ...args],
    { cwd: process.cwd(), ...options },
  );
}

async function stop() {
  if (!existsSync(home) && !processes().length) return false;
  browser(['close'], { stdio: 'ignore' });
  const { pid } = state();
  if (pid && processes().includes(pid)) signal([pid], 'SIGTERM');
  if (!pid || !(await gone(30))) {
    signal(processes(), 'SIGTERM');
    if (!(await gone(10))) signal(processes(), 'SIGKILL');
    if (!(await gone(5)))
      throw new Error(`These processes are still running: ${processes().join(', ')}.`);
  }
  await rm(home, { recursive: true, force: true, maxRetries: 5 });
  return true;
}

async function start(options) {
  const now = running();
  if (now) return console.log(ready(now));
  await stop();
  await mkdir(home, { mode: 0o700 });
  const output = openSync(files.log, 'a');
  const child = spawn(process.execPath, [self, 'serve', name, ...options], {
    cwd: root,
    detached: true,
    stdio: ['ignore', output, output],
  });
  let ended = false;
  child.once('exit', () => (ended = true));
  child.unref();
  console.log('Starting a throwaway Nod.');
  for (let left = 600; left > 0 && !ended; left--) {
    const now = state();
    if (now.started) {
      await attach();
      return console.log(ready(now));
    }
    if (now.error) break;
    await wait(500);
  }
  const reason = state().error ?? 'It did not become ready.';
  const tail = read(files.log).trim().split('\n').slice(-20).join('\n');
  await stop();
  throw new Error(`The throwaway Nod could not start. ${reason}\n\n${tail}`);
}

const ready = ({ port }) => `The throwaway Nod is ready.
  pnpm throwaway say "hello"    send a message and see everything Nod did
  pnpm throwaway snapshot -i    use the app: any agent-browser command works
  pnpm throwaway check /usage   screenshots, and every error since the last check
  pnpm throwaway log            everything it did; add -f to stream it, m1 to open a model call
  pnpm throwaway restart        start again with a clean one
  pnpm throwaway stop           quit it and delete it
Chrome debugging port: ${port}`;

const freePort = () =>
  new Promise((done, failed) => {
    const socket = createServer()
      .once('error', failed)
      .listen(0, '127.0.0.1', () => {
        const { port } = socket.address();
        socket.close(() => done(port));
      });
  });

const kept =
  /^(?:PATH|USER|LOGNAME|SHELL|LANG|LC_ALL|DISPLAY|WAYLAND_DISPLAY|XAUTHORITY|XDG_RUNTIME_DIR|DBUS_SESSION_BUS_ADDRESS)$/;

async function openWindow(target, record) {
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((done, failed) => {
    socket.addEventListener('open', done, { once: true });
    socket.addEventListener('error', () => failed(new Error('The window closed.')), { once: true });
  });
  const pending = new Map();
  const methods = new Map();
  let next = 0;
  const heard = {
    'Runtime.exceptionThrown': ({ exceptionDetails: { exception, text } }) =>
      record('page', exception?.description ?? text, true),
    'Runtime.consoleAPICalled': ({ type, args }) => {
      if (type === 'error' || type === 'warning')
        record(
          'page',
          args.map((arg) => arg.description ?? arg.value ?? '').join(' '),
          type === 'error',
        );
    },
    'Inspector.targetCrashed': () => record('page', 'The page crashed.', true),
    'Network.requestWillBeSent': ({ requestId, request }) => methods.set(requestId, request.method),
    'Network.responseReceived': async ({ requestId, response: { status, url } }) => {
      const method = methods.get(requestId);
      methods.delete(requestId);
      if (status < 400) return;
      await wait(300);
      const { body = '' } = await send('Network.getResponseBody', { requestId }).catch(() => ({}));
      record(
        'request',
        `${method} ${new URL(url).pathname} answered ${status} ${body}`,
        status >= 500,
      );
    },
  };
  socket.addEventListener('close', () => {
    for (const { failed } of pending.values()) failed(new Error('The window closed.'));
  });
  socket.addEventListener('message', ({ data }) => {
    const { id, method, params, result, error } = JSON.parse(data);
    if (!id) return heard[method]?.(params);
    const call = pending.get(id);
    pending.delete(id);
    return error ? call.failed(new Error(error.message)) : call.done(result);
  });
  const send = (method, params = {}) =>
    new Promise((done, failed) => {
      pending.set(++next, { done, failed });
      socket.send(JSON.stringify({ id: next, method, params }));
    });
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Inspector.enable');
  await send('Page.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `(${hideWorkspaceCard})()` });
  return {
    async run(action, ...args) {
      const { result, exceptionDetails } = await send('Runtime.evaluate', {
        expression: `(${action})(...${JSON.stringify(args)})`,
        awaitPromise: true,
        returnByValue: true,
      });
      if (exceptionDetails)
        throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
      return result.value;
    },
  };
}

const hideWorkspaceCard = () => {
  addEventListener('DOMContentLoaded', () => {
    const style = document.createElement('style');
    style.textContent = '[aria-label="Private computer"] { display: none }';
    document.head.append(style);
  });
};

const passWelcome = async () => {
  await window.nodDesktop.saveSettings({ welcome: { usageData: false, continued: true } });
};

const finishSetup = async (url, modelId) => {
  const call = async (method, path, body) => {
    const response = await fetch(path, {
      method,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!response.ok)
      throw new Error(`${path} answered ${response.status}: ${await response.text()}`);
    return response.json();
  };
  const { connections } = await call('POST', '/api/models/endpoints', { url });
  const connection = connections.find((entry) => entry.provider === 'compatible');
  const model = connection.models.find((entry) => entry.id === modelId);
  await call('PUT', '/api/models/selection', {
    connectionId: connection.id,
    modelId,
    effort: model.efforts[0],
  });
  await call('PATCH', '/api/account', { onboardingCompleted: true });
  window.leaving = true;
  location.href = '/';
};

function electronOutsideDock() {
  const electron = createRequire(join(root, 'desktop', 'package.json'))('electron');
  const [dist, inside] = electron.split(/(?=Electron\.app)/);
  const copy = join(home, 'electron');
  const run = (command, ...args) => {
    const { status, stderr } = spawnSync(command, args, { encoding: 'utf8' });
    if (status !== 0) throw new Error(`Electron could not be copied. ${stderr}`);
  };
  run('mkdir', '-p', copy);
  run('cp', '-cR', join(dist, 'Electron.app'), copy);
  run(
    'plutil',
    '-insert',
    'LSUIElement',
    '-bool',
    'YES',
    join(copy, dirname(inside), '..', 'Info.plist'),
  );
  return copy;
}

const hasLoaded = () => !window.leaving && document.readyState === 'complete';

async function serve(options) {
  let calls = 0;
  let started = false;
  let ready = false;
  const record = (kind, text, problem = false, more = {}) =>
    appendFileSync(
      files.events,
      `${JSON.stringify({ at: Date.now(), kind, text, problem: problem && ready, ...more })}\n`,
    );
  const port = await freePort();
  const model = await startScriptedModel((call) =>
    record('model', undefined, false, { id: `m${++calls}`, call }),
  );
  const profile = join(home, 'profile');
  const unseen = !options.includes('--show');
  await mkdir(join(home, 'home'), { recursive: true });
  await mkdir(join(profile, 'downloads'), { recursive: true });
  const app = spawn(
    process.execPath,
    [
      join(root, 'desktop', 'scripts', 'dev.mjs'),
      `--remote-debugging-port=${port}`,
      process.platform === 'darwin' ? '--use-mock-keychain' : '--password-store=basic',
      `--user-data-dir=${profile}`,
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
    ],
    {
      cwd: root,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...Object.fromEntries(Object.entries(process.env).filter(([key]) => kept.test(key))),
        HOME: homedir(),
        TMPDIR: home,
        NOD_DESKTOP_HOME: join(home, 'home'),
        NOD_DESKTOP_USER_DATA: profile,
        NOD_FEEDBACK_ENABLED: 'false',
        NOD_DESKTOP_UNSEEN: String(unseen),
        ...(unseen && process.platform === 'darwin'
          ? { ELECTRON_OVERRIDE_DIST_PATH: electronOutsideDock() }
          : {}),
      },
    },
  );
  for (const [name, problem] of [
    ['stdout', false],
    ['stderr', true],
  ])
    app[name].setEncoding('utf8').on('data', (text) => {
      process[name].write(text);
      if (text.trim()) record('server', text.trim(), problem);
      if (text.includes(restarting)) save({ ready: (ready = false) });
    });
  app.once('exit', (code) => process.exit(code ?? 0));
  for (const kind of ['SIGINT', 'SIGTERM']) process.on(kind, () => app.kill('SIGTERM'));
  await save({ pid: process.pid, port, options });
  const onboarding = options.includes('--onboarding');
  const seen = new Set();
  while (true) {
    for (const target of await targets(port)) {
      const setup = target.url.startsWith('nod-setup:');
      if (seen.has(target.id) || (!setup && !isApp(target))) continue;
      seen.add(target.id);
      try {
        const window = await openWindow(target, record);
        if (ready) continue;
        if (setup && !started) await window.run(passWelcome);
        if (setup) continue;
        if (!started && !onboarding) await window.run(finishSetup, model, modelId);
        while (!(await window.run(hasLoaded).catch(() => false))) await wait(100);
        await wait(300);
        if (!started) await save({ checked: Date.now() });
        started = ready = true;
        await save({ started, ready });
      } catch (error) {
        if (error.message === 'The window closed.') seen.delete(target.id);
        else await save({ error: error.message });
      }
    }
    await wait(300);
  }
}

const quiet = (args) => {
  const { status, stdout, stderr } = browser(args, { encoding: 'utf8' });
  if (status !== 0) throw new Error(stderr.trim() || stdout.trim());
  return stdout.trim();
};
const evaluate = (code) => {
  const { data, error } = JSON.parse(
    browser(['eval', code, '--json'], { encoding: 'utf8' }).stdout,
  );
  if (error) throw new Error(error);
  return data.result;
};

const targets = (port) =>
  fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(2000) })
    .then((response) => response.json())
    .catch(() => []);
const isApp = ({ type, url }) => type === 'page' && url.startsWith('http://127.0.0.1:');

async function attach() {
  for (let left = 60; left > 0; left--) {
    const { port, window, ready } = state();
    const app = ready && (await targets(port)).find(isApp);
    if (app?.id === window && app) return;
    if (app) {
      browser(['connect', String(port)], { stdio: 'ignore' });
      return save({ window: app.id });
    }
    await wait(250);
  }
  throw new Error(
    'Nod is not showing its app, so it probably crashed. Read pnpm throwaway log, then stop and start it.',
  );
}

const pages = JSON.parse(read(join(root, 'src', 'shared', 'app-pages.json')));

function goTo(path) {
  const url = new URL(path, evaluate('location.origin'));
  if (!appWindowPath(url.pathname, pages))
    throw new Error(`Nod has no page ${path}. It has ${Object.keys(pages).join(', ')}.`);
  quiet(['open', url.href]);
  evaluate(`(${settled})()`);
}

const settled = () =>
  new Promise((done) => {
    let timer;
    const finish = () => {
      changes.disconnect();
      done(true);
    };
    const later = () => {
      clearTimeout(timer);
      timer = setTimeout(finish, 400);
    };
    const changes = new MutationObserver(later);
    changes.observe(document, { subtree: true, childList: true, characterData: true });
    setTimeout(finish, 4000);
    later();
  });

const send = async (text) => {
  const response = await fetch('/api/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ clientMessageId: crypto.randomUUID(), text }),
  });
  return { status: response.status, ...(await response.json()) };
};

async function say(text) {
  if (!text) throw new Error('Say what? For example: pnpm throwaway say "hello"');
  const since = Date.now() - 1;
  const { status, turnId, error } = evaluate(`(${send})(${JSON.stringify(text)})`);
  if (status !== 200) throw new Error(`Nod refused the message with ${status}: ${error}`);
  let turn;
  for (let left = 300; left > 0; left--) {
    [turn] = await log.query('SELECT status FROM turns WHERE id=$1', [turnId]);
    if (!['queued', 'running'].includes(turn?.status)) break;
    await wait(200);
  }
  log.print(await log.events(since));
  console.log(`\nTurn ${turn?.status}.`);
  if (turn?.status === 'failed' || log.noticed(since).some(({ problem }) => problem))
    process.exitCode = 1;
}

async function showLog(args) {
  const [what = 'all'] = args.filter((value) => !value.startsWith('-'));
  if (/^m\d+$/.test(what)) return log.call(what);
  const matches = (entry) =>
    what === 'all' || (what === 'errors' ? entry.problem : log.row(entry).includes(what));
  const print = args.includes('--json')
    ? (entries) => entries.forEach((entry) => console.log(JSON.stringify(entry)))
    : log.print;
  const entries = (await log.events()).filter(matches);
  const shown = args.length ? entries : entries.slice(-60);
  if (!args.includes('-f')) {
    print(shown);
    if (shown.length < entries.length)
      console.log(
        `\nThe last ${shown.length} of ${entries.length}. See them all: pnpm throwaway log all`,
      );
    return;
  }
  const key = ({ at, kind, text, id }) => `${at} ${kind} ${id ?? text}`;
  const seen = new Set(entries.map(key));
  while (running()) {
    const fresh = (await log.events(Date.now() - 10_000).catch(() => []))
      .filter(matches)
      .filter((entry) => !seen.has(key(entry)));
    fresh.forEach((entry) => seen.add(key(entry)));
    print(fresh);
    await wait(250);
  }
}

async function screenshots(folder) {
  const [width, height, theme] = evaluate(
    '[innerWidth, innerHeight, document.documentElement.dataset.theme]',
  );
  const show = (across, down, scheme) => {
    quiet(['set', 'viewport', String(across), String(down), '2']);
    evaluate(`document.documentElement.dataset.theme = '${scheme}'`);
    evaluate(`(${settled})()`);
  };
  await mkdir(folder, { recursive: true });
  try {
    for (const [view, ...size] of [
      ['wide', width, height, 'light'],
      ['narrow', 390, 844, 'light'],
      ['dark', width, height, 'dark'],
    ]) {
      show(...size);
      quiet(['screenshot', join(folder, `${view}.png`)]);
    }
  } finally {
    show(width, height, theme);
  }
  console.log(`Look at wide.png, narrow.png and dark.png in ${folder}`);
}

async function check(args) {
  const to = args.indexOf('--to');
  const page = args[0]?.startsWith('/') ? args[0] : undefined;
  try {
    await attach();
    if (page) goTo(page);
    const time = new Date().toTimeString().slice(0, 8).replaceAll(':', '');
    const shots = join('/tmp', `${name}-shots`, `${time}${(page ?? '').replaceAll('/', '-')}`);
    await screenshots(to < 0 ? shots : resolve(args[to + 1]));
  } finally {
    const noticed = log.noticed(state().checked ?? 0);
    await save({ checked: Date.now() });
    log.print(noticed);
    if (noticed.some(({ problem }) => problem)) process.exitCode = 1;
    else console.log('No errors in the page, the requests or the server since the last check.');
  }
}

const [command = 'start', ...rest] = process.argv.slice(2);
try {
  if (!['darwin', 'linux'].includes(process.platform))
    throw new Error('The throwaway Nod runs on macOS and Linux.');
  if (command === 'start') await start(rest);
  else if (command === 'restart') {
    const { options = [] } = state();
    await stop();
    await start(rest.length ? rest : options);
  } else if (command === 'stop')
    console.log((await stop()) ? 'Stopped and removed the throwaway Nod.' : 'Nothing to stop.');
  else if (command === 'serve') await serve(rest.slice(1));
  else if (command === 'log' && existsSync(home)) await showLog(rest);
  else if (!running())
    throw new Error('No throwaway Nod is running. Start one with pnpm throwaway start.');
  else if (command === 'check') await check(rest);
  else if (command === 'db') console.table(await log.query(rest.join(' ')));
  else {
    await attach();
    if (command === 'say') await say(rest.join(' '));
    else if (command === 'open' && rest[0]?.startsWith('/')) goTo(rest[0]);
    else process.exitCode = browser([command, ...rest]).status ?? 1;
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
