import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  accessSync,
  appendFileSync,
  constants,
  existsSync,
  openSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { redactSecretText } from '../src/shared/secret-text.ts';
import { appWindowPath } from '../desktop/main/app-links.mjs';
import { modelId, startScriptedModel } from './scripted-model.mjs';
import { createLog } from './test-nod-log.mjs';

const self = fileURLToPath(import.meta.url);
const root = resolve(import.meta.dirname, '..');
const browserPath = join(root, 'node_modules', '.bin', 'agent-browser');
const name = `test-nod-${createHash('sha256').update(root).digest('hex').slice(0, 10)}`;
const folder = join('/tmp', name);
const home = join(folder, 'run');
const files = {
  state: join(home, 'state.json'),
  window: join(home, 'window'),
  checked: join(home, 'checked'),
  log: join(home, 'app.log'),
  events: join(home, 'events.jsonl'),
};
const log = createLog(home);
const owned = new RegExp(
  `(?:test-nod\\.mjs serve |--user-data-dir=/tmp/|postgres -D /tmp/)${name}(?![\\w-])`,
);
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const windowClosed = 'The window closed.';

function read(path) {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return '';
    throw error;
  }
}
const state = () => JSON.parse(read(files.state) || '{}');
function save(path, value) {
  const next = `${path}.${process.pid}`;
  writeFileSync(next, value);
  renameSync(next, path);
}

function processes() {
  const { stdout, error, status } = spawnSync('ps', ['-axww', '-o', 'pid=,command='], {
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
  });
  if (error) throw error;
  if (status !== 0) throw new Error(`Cannot list processes. ps exited with status ${status}.`);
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
  return spawnSync(browserPath, ['--session', name, ...args], { timeout: 30_000, ...options });
}

async function stop(restart = false) {
  if (!existsSync(folder) && !processes().length) return false;
  browser(['close'], { stdio: 'ignore' });
  const { pid } = state();
  if (pid && processes().includes(pid)) signal([pid], 'SIGTERM');
  if (!pid || !(await gone(30))) {
    signal(processes(), 'SIGTERM');
    if (!(await gone(10))) signal(processes(), 'SIGKILL');
    if (!(await gone(5)))
      throw new Error(`These processes are still running: ${processes().join(', ')}.`);
  }
  await rm(restart ? home : folder, { recursive: true, force: true, maxRetries: 5 });
  return true;
}

function dependencies() {
  try {
    accessSync(browserPath, constants.X_OK);
  } catch (error) {
    throw new Error(
      `Cannot run agent-browser. ${error.message}. Run pnpm install --frozen-lockfile.`,
    );
  }
  try {
    createRequire(join(root, 'desktop', 'package.json')).resolve('electron');
  } catch (error) {
    throw new Error(`Run pnpm --dir desktop install --frozen-lockfile. ${error.message}`);
  }
}

async function start(options, restart = false) {
  dependencies();
  if (options.some((option) => !['--show', '--onboarding'].includes(option)))
    throw new Error('Use --show or --onboarding to start Nod.');
  const now = running();
  if (now && !restart) {
    if (
      options.length &&
      ['--show', '--onboarding'].some(
        (flag) => options.includes(flag) !== now.options.includes(flag),
      )
    )
      throw new Error(
        `Nod is running with different options. Run pnpm test-nod restart ${options.join(' ')} for a clean copy.`,
      );
    await attach();
    return ready(state());
  }
  await stop(restart);
  await mkdir(home, { recursive: true, mode: 0o700 });
  const output = openSync(files.log, 'a');
  const child = spawn(process.execPath, [self, 'serve', name, ...options], {
    cwd: root,
    detached: true,
    stdio: ['ignore', output, output],
  });
  let ended = false;
  child.once('exit', () => (ended = true));
  child.unref();
  if (!json) console.log('Starting a test Nod.');
  try {
    for (let left = 600; left > 0 && !ended; left--) {
      const now = state();
      if (now.error) throw new Error(now.error);
      if (now.ready) {
        await attach();
        return ready(now);
      }
      await wait(500);
    }
    throw new Error(ended ? 'The app exited during startup.' : 'Startup timed out.');
  } catch (error) {
    const tail = read(files.log).trim().split('\n').slice(-20).join('\n');
    await stop();
    throw new Error(`The test Nod could not start. ${error.message}\n\n${tail}`);
  }
}

const ready = ({ port, options }) =>
  json
    ? console.log(JSON.stringify({ status: 'ready', port, options }))
    : console.log(`The test Nod is ready.
  pnpm test-nod say "hello"    send a message and see everything Nod did
  pnpm test-nod log            read every log; add -f to stream it
  pnpm test-nod snapshot -i    use the app
  pnpm test-nod check /usage   take screenshots and list errors
  pnpm test-nod stop           delete it when you finish
Everything else: pnpm test-nod help. Chrome debugging port: ${port}.`);

const pages = JSON.parse(read(join(root, 'src', 'shared', 'app-pages.json')));

const help = `A test Nod is a hidden copy of Nod from this checkout, with its own data and a scripted model.

pnpm test-nod …
  start                   start one: --show shows the window, --onboarding stops at setup
  status                  check if the app is ready
  restart                 start again with a clean one
  stop                    quit it and delete everything except the screenshots

  say "hello"             send through the API and wait for the turn
  log                     the last 60 entries from every log, in order
  log all | errors | …    all of them, only errors, or only those with a text
  log m7                  model call m7 in full; the first few are from startup
  log -f                  stream the log
  log --json              print it uncut, one JSON object per line
  db "select …"           query its database
  check [/page] [--to …]  wide, narrow and dark screenshots, and every error since the last check

  open /tasks, snapshot -i, click @e3, fill, press, eval …
                          use the app: any agent-browser command works

Pages: ${Object.entries(pages)
  .map(([path, title]) => `${path} (${title.split(' > ').at(-1)})`)
  .join(', ')}

The scripted model repeats a message back, unless it starts with:
  call: <code>            runs a Nod tool as if the owner had asked,
                          such as call: tools.nod({ action: 'schedule_list', args: {} });
                          with empty args, a tool answers which ones it needs
  ask: <code>             does the same, but Nod asks for approval if the action needs it
  slow:                   takes about 20 seconds, so you can test Stop

Use --json with start, status, say, check, restart or stop. Run pnpm -s for JSON only.
Guide: docs/src/content/docs/contribute/test-nod.md`;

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
    socket.addEventListener('error', () => failed(new Error(windowClosed)), { once: true });
  });
  const pending = new Map();
  const methods = new Map();
  let next = 0;
  async function heard(event, params) {
    const { requestId } = params;
    switch (event) {
      case 'Runtime.exceptionThrown': {
        const { exception, text } = params.exceptionDetails;
        return record('page', exception?.description ?? text, true);
      }
      case 'Runtime.consoleAPICalled': {
        const { type, args } = params;
        if (type === 'error' || type === 'warning')
          record(
            'page',
            args.map((arg) => arg.description ?? arg.value ?? '').join(' '),
            type === 'error',
          );
        return;
      }
      case 'Inspector.targetCrashed':
        return record('page', 'The page crashed.', true);
      case 'Network.requestWillBeSent':
        methods.set(requestId, params.request.method);
        return;
      case 'Network.loadingFailed': {
        const method = methods.get(requestId);
        methods.delete(requestId);
        if (!params.canceled && method)
          record('request', `${method} failed. ${params.errorText}`, true);
        return;
      }
      case 'Network.responseReceived': {
        const method = methods.get(requestId) ?? 'Request';
        methods.delete(requestId);
        const { status, url, statusText } = params.response;
        if (status < 400) return;
        const { body } = await send('Network.getResponseBody', { requestId }).catch(() => ({}));
        record(
          'request',
          `${method} ${new URL(url).pathname} answered ${status} ${body || statusText}`.trim(),
          true,
        );
      }
    }
  }
  socket.addEventListener('close', () => {
    for (const { failed } of pending.values()) failed(new Error(windowClosed));
    pending.clear();
  });
  socket.addEventListener('message', ({ data }) => {
    const { id, method, params, result, error } = JSON.parse(data);
    if (!id) return heard(method, params);
    const call = pending.get(id);
    if (!call) return;
    pending.delete(id);
    return error ? call.failed(new Error(error.message)) : call.done(result);
  });
  const send = (method, params = {}) =>
    new Promise((done, failed) => {
      if (socket.readyState !== WebSocket.OPEN) return failed(new Error(windowClosed));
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
  let generation = 0;
  let phase = 'starting';
  const currentState = { pid: process.pid, options };
  const update = (value) => save(files.state, JSON.stringify(Object.assign(currentState, value)));
  const record = (kind, text, problem = false, more = {}) =>
    appendFileSync(
      files.events,
      `${JSON.stringify({ at: Date.now(), kind, text, problem, ...more })}\n`,
    );
  const port = await freePort();
  const model = await startScriptedModel((call) => {
    record('model', undefined, false, { id: `m${++calls}`, call });
    if (call.reply.failed) record('script', redactSecretText(call.reply.text), true);
  });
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
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      env: {
        ...Object.fromEntries(Object.entries(process.env).filter(([key]) => kept.test(key))),
        HOME: homedir(),
        TMPDIR: home,
        NOD_DESKTOP_HOME: join(home, 'home'),
        NOD_DESKTOP_USER_DATA: profile,
        NOD_FEEDBACK_ENABLED: 'false',
        NOD_TEST_COPY: 'true',
        NOD_DESKTOP_UNSEEN: String(unseen),
        ...(unseen && process.platform === 'darwin'
          ? { ELECTRON_OVERRIDE_DIST_PATH: electronOutsideDock() }
          : {}),
      },
    },
  );
  app.on('message', (next) => {
    phase = next;
    generation++;
    const error =
      next === 'build-failed' ? 'The desktop UI build failed. See pnpm test-nod log errors.' : null;
    update({ ready: false, error });
  });
  for (const [name, problem] of [
    ['stdout', false],
    ['stderr', true],
  ])
    app[name].setEncoding('utf8').on('data', (text) => {
      const message = redactSecretText(text.replace(/^DevTools listening on ws:\/\/[^\n]+$/gm, ''));
      if (!message.trim()) return;
      process[name].write(message);
      record('server', message.trim(), problem && phase !== 'stopping');
    });
  app.once('exit', (code) => process.exit(code ?? 0));
  for (const kind of ['SIGINT', 'SIGTERM'])
    process.on(kind, () => {
      phase = 'stopping';
      app.kill('SIGTERM');
    });
  update({ port });
  const onboarding = options.includes('--onboarding');
  const seen = new Set();
  while (true) {
    for (const target of await targets(port)) {
      const setup = target.url.startsWith('nod-setup:');
      if (seen.has(target.id) || (!setup && !isApp(target))) continue;
      if (phase !== 'starting') continue;
      seen.add(target.id);
      const current = generation;
      try {
        const window = await openWindow(target, (kind, text, problem) =>
          record(kind, redactSecretText(text), problem),
        );
        if (currentState.ready || current !== generation) continue;
        if (setup && !started) await window.run(passWelcome);
        if (setup) continue;
        if (!started && !onboarding) await window.run(finishSetup, model, modelId);
        while (current === generation && !(await window.run(hasLoaded))) await wait(100);
        await wait(300);
        if (current !== generation) continue;
        started = true;
        update({ started, ready: true, error: null });
      } catch (error) {
        if (current !== generation) continue;
        if (error.message === windowClosed || /execution context/i.test(error.message))
          seen.delete(target.id);
        else update({ error: redactSecretText(error.message) });
      }
    }
    await wait(300);
  }
}

const quiet = (args) => {
  const { status, stdout, stderr, error } = browser(args, { encoding: 'utf8' });
  if (error) throw error;
  if (status !== 0)
    throw new Error(
      stderr.trim() || stdout.trim() || `agent-browser ${args[0]} failed (${status}).`,
    );
  return stdout.trim();
};
const evaluate = (code) => {
  const { data, error } = JSON.parse(quiet(['eval', code, '--json']));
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
    const { port, ready, error } = state();
    if (error) throw new Error(error);
    const app = ready && (await targets(port)).find(isApp);
    if (app && app.id === read(files.window)) return;
    if (app) {
      quiet(['connect', String(port)]);
      return save(files.window, app.id);
    }
    await wait(250);
  }
  throw new Error(
    'Nod is not showing its app, so it probably crashed. Read pnpm test-nod log, then stop and start it.',
  );
}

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
  if (!text) throw new Error('Say what? For example: pnpm test-nod say "hello"');
  const since = Date.now() - 1;
  const { status, turnId, error } = evaluate(`(${send})(${JSON.stringify(text)})`);
  if (status !== 200) throw new Error(`Nod refused the message with ${status}: ${error}`);
  if (!turnId) throw new Error('Nod accepted the message but returned no turn.');
  let turn;
  const deadline = Date.now() + 60_000;
  do {
    [turn] = await log.query('SELECT status FROM turns WHERE id=$1', [turnId]);
    if (!turn) throw new Error('The message has no saved turn.');
    if (!['queued', 'running'].includes(turn.status)) break;
    await wait(200);
  } while (Date.now() < deadline);
  const entries = await log.events(since);
  const timedOut = ['queued', 'running'].includes(turn.status);
  const problems = entries.filter((entry) => entry.problem);
  const outcome = timedOut ? 'timeout' : problems.length ? 'failed' : turn.status;
  if (!['succeeded', 'waiting'].includes(outcome)) process.exitCode = 1;
  if (json) {
    const events = entries.map(({ call, ...entry }) =>
      call ? { ...entry, text: call.reply.text ?? call.reply.call?.name } : entry,
    );
    return console.log(JSON.stringify({ status: outcome, turn: turn.status, events }));
  }
  log.print(entries);
  if (timedOut) console.error(`Timed out. The turn is still ${turn.status}.`);
  else if (problems.length)
    console.error(
      `The command failed. Nod recorded ${problems.length} ${problems.length === 1 ? 'error' : 'errors'}.`,
    );
  else console.log(`\nTurn ${turn.status}.`);
}

async function showLog(args) {
  const [what = 'all'] = args.filter((value) => !value.startsWith('-'));
  if (/^m\d+$/.test(what)) return log.call(what, args.includes('--json'));
  const matches = (entry) =>
    what === 'all' || (what === 'errors' ? entry.problem : log.row(entry).includes(what));
  const print = args.includes('--json')
    ? (entries) => entries.forEach((entry) => console.log(JSON.stringify(entry)))
    : log.print;
  const entries = (await log.events()).filter(matches);
  const shown = args.length ? entries : entries.slice(-60);
  if (!args.includes('-f')) {
    print(shown);
    if (!shown.length && !args.includes('--json'))
      console.error(what === 'errors' ? 'No errors.' : `Nothing has ${what}.`);
    if (shown.length < entries.length)
      console.log(
        `\nThe last ${shown.length} of ${entries.length}. See them all: pnpm test-nod log all`,
      );
    return;
  }
  const key = ({ at, kind, text, id }) => `${at} ${kind} ${id ?? text}`;
  const seen = new Set(entries.map(key));
  let pid = state().pid;
  let since = Date.now() - 10_000;
  while (existsSync(folder)) {
    const now = state();
    if (now.pid && now.pid !== pid) {
      seen.clear();
      pid = now.pid;
      since = 0;
    }
    const fresh = (await log.events(since).catch(() => []))
      .filter((entry) => entry.kind !== 'log' || now.ready)
      .filter(matches)
      .filter((entry) => !seen.has(key(entry)));
    fresh.forEach((entry) => seen.add(key(entry)));
    print(fresh);
    if (now.ready) since = Date.now() - 10_000;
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
  if (!json) console.log(`Look at wide.png, narrow.png and dark.png in ${folder}`);
}

async function check(args) {
  const to = args.indexOf('--to');
  const page = args[0]?.startsWith('/') ? args[0] : undefined;
  if (to >= 0 && !args[to + 1]) throw new Error('Give a folder after --to.');
  const time = new Date().toISOString().replaceAll(':', '');
  const shots = to < 0 ? join('/tmp', `${name}-shots`, time) : resolve(args[to + 1]);
  let failure;
  try {
    await attach();
    if (page) goTo(page);
    await screenshots(shots);
  } catch (error) {
    failure = redactSecretText(error.message);
  }
  const checked = Date.now() - 1;
  const errors = (await log.events(Number(read(files.checked)))).filter((entry) => entry.problem);
  if (failure) errors.push({ at: Date.now(), kind: 'check', text: failure, problem: true });
  if (existsSync(home)) save(files.checked, String(checked));
  if (errors.length) process.exitCode = 1;
  if (json)
    console.log(
      JSON.stringify({
        status: errors.length ? 'failed' : 'passed',
        screenshots: failure ? undefined : shots,
        errors,
      }),
    );
  else if (errors.length) log.print(errors);
  else console.log('No errors in the page, the requests or the server since the last check.');
}

const [command = 'help', ...args] = process.argv.slice(2);
const json =
  ['start', 'restart', 'stop', 'status', 'check', 'say'].includes(command) &&
  args.includes('--json');
const rest = json ? args.filter((arg) => arg !== '--json') : args;
try {
  if (!['darwin', 'linux'].includes(process.platform))
    throw new Error('The test Nod runs on macOS and Linux.');
  if (['help', '--help', '-h'].includes(command)) console.log(help);
  else if (['start', 'restart'].includes(command)) {
    const options = command === 'restart' && !rest.length ? (state().options ?? []) : rest;
    await start(options, command === 'restart');
  } else if (command === 'stop') {
    const stopped = await stop();
    console.log(
      json
        ? JSON.stringify({ status: 'stopped' })
        : stopped
          ? 'Stopped and removed the test Nod.'
          : 'Nothing to stop.',
    );
  } else if (command === 'status') {
    const now = state();
    const active = now.pid && processes().includes(now.pid);
    const ready = active && now.ready && (await targets(now.port)).some(isApp);
    const status = !active ? 'stopped' : now.error ? 'failed' : ready ? 'ready' : 'starting';
    if (status !== 'ready') process.exitCode = 1;
    console.log(
      json
        ? JSON.stringify({ status, options: now.options, error: now.error })
        : now.error || status,
    );
  } else if (command === 'serve') await serve(rest.slice(1));
  else if (command === 'log' && existsSync(folder)) await showLog(rest);
  else if (!running())
    throw new Error('No test Nod is running. Start one with pnpm test-nod start.');
  else if (command === 'check') await check(rest);
  else {
    await attach();
    if (command === 'db') console.table(await log.query(rest.join(' ')));
    else if (command === 'say') await say(rest.join(' '));
    else if (command === 'open' && rest[0]?.startsWith('/')) goTo(rest[0]);
    else {
      if (['snapshot', 'screenshot'].includes(command)) evaluate(`(${settled})()`);
      const result = browser([command, ...rest]);
      if (result.error) throw result.error;
      process.exitCode = result.status ?? 1;
    }
  }
} catch (error) {
  if (json)
    console.log(JSON.stringify({ status: 'failed', error: redactSecretText(error.message) }));
  else console.error(redactSecretText(error.message));
  if (command === 'serve') process.exit(1);
  process.exitCode = 1;
}
