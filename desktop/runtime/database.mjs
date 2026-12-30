import { spawn } from 'node:child_process';
import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto';
import {
  access,
  appendFile,
  chmod,
  mkdir,
  open,
  readdir,
  readFile,
  rmdir,
  stat,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { homedir, uptime } from 'node:os';
import { basename, join, resolve, win32 } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { availablePort, requireSpace } from './assets.mjs';
import { execute } from './commands.mjs';
import { computerDisk, readComputer } from './computer.mjs';
import { movePath, readState, removePath, setAside, writeState } from './files.mjs';

const stateVersion = 1;
const windowsDllNotFound = 0xc0000135;

export function toolEnvironment(tools, platform = process.platform, sourceEnv = process.env) {
  if (platform !== 'win32') return { PATH: '/usr/bin:/bin', HOME: homedir(), LC_ALL: 'C' };
  const environment = Object.fromEntries(
    ['SYSTEMROOT', 'USERPROFILE', 'LOCALAPPDATA', 'TEMP', 'TMP'].flatMap((key) =>
      sourceEnv[key] ? [[key, sourceEnv[key]]] : [],
    ),
  );
  const system32 = win32.join(environment.SYSTEMROOT || 'C:\\Windows', 'System32');
  environment.PATH = tools ? `${tools};${system32}` : system32;
  return environment;
}

async function exists(path) {
  return access(path).then(
    () => true,
    (error) => {
      if (error.code === 'ENOENT') return false;
      throw error;
    },
  );
}

const validState = (state) =>
  state.version === stateVersion &&
  /^[a-f0-9]{64}$/.test(state.password) &&
  typeof state.ready === 'boolean' &&
  (state.prepared === undefined || /^data\.[a-f0-9]{12}\.tmp$/.test(state.prepared));

const moveMark = (dataRoot) => join(resolve(dataRoot), 'database-moved');

async function computerDatabaseExists(dataRoot) {
  if (await exists(moveMark(dataRoot))) return false;
  const root = resolve(dataRoot);
  const folder = join(root, 'desktop-runtime');
  const saved = await readState(join(folder, 'state.json')).catch(() => null);
  if (saved !== undefined) return saved?.initializing !== true;
  if (process.platform !== 'win32')
    return Boolean(await computerDisk(join((await readComputer(root)).limaHome, 'nod')));
  for (const name of await readdir(folder).catch(() => []))
    if (await exists(join(folder, name, 'ext4.vhdx'))) return true;
  return false;
}

async function logTail(path) {
  const text = await readFile(path, 'utf8').catch(() => '');
  return text.slice(-4000);
}

const failed = /\b(?:FATAL|PANIC|ERROR|error): /;

function toolReason(text, paths) {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('initdb: removing'));
  let line = (lines.findLast((value) => failed.test(value)) ?? lines.at(-1) ?? '').replace(
    /^.*?(?=(?:FATAL|PANIC|ERROR): )/,
    '',
  );
  for (const path of paths)
    for (const form of [path, path.replaceAll('\\', '/')]) line = line.replaceAll(form, '<nod>');
  return line && ` ${line.slice(0, 300)}`;
}

const requiredSpace = 256 * 1024 * 1024;

function failure(code, message, cause, details) {
  return Object.assign(new Error(message, { cause }), {
    code,
    details: [cause?.details || cause?.stack || cause?.message, details].filter(Boolean).join('\n'),
  });
}

const checkSpace = (path, bytes = 0, purpose = 'for its database') =>
  requireSpace(path, requiredSpace + bytes, purpose, undefined, {
    code: 'NOD_DATABASE_STORAGE_FULL',
    drive: 'profile',
  });

const plainPath = /^[\x20-\x7e]{1,160}$/;

async function nativePath(path, profile = path) {
  if (process.platform !== 'win32' || plainPath.test(path)) return { path };
  const env = toolEnvironment();
  const short = await execute(
    join(env.SYSTEMROOT || 'C:\\Windows', 'System32', 'cmd.exe'),
    ['/d', '/u', '/c', 'for %I in (%NOD_LONG_PATH%) do @echo %~sI'],
    { env: { ...env, NOD_LONG_PATH: `"${path}"` }, timeout: 10_000 },
  ).catch(() => '');
  const name = short.replaceAll('\0', '').trim();
  if (plainPath.test(name)) return { path: name };
  const id = createHash('sha256').update(`${profile}|${path}`).digest('hex').slice(0, 16);
  const link = join(process.env.ProgramData || 'C:\\ProgramData', `nod-${id}`);
  await symlink(path, link, 'junction').catch(() => {});
  return (await sameFolder(link, path)) ? { path: link, link } : { path };
}

async function sameFolder(...paths) {
  const [left, right] = await Promise.all(
    paths.map((path) => stat(path, { bigint: true }).catch(() => ({}))),
  );
  return Boolean(left.ino) && left.dev === right.dev && left.ino === right.ino;
}

async function connect(port, password, database) {
  const { default: pg } = await import('pg');
  const client = new pg.Client({
    host: '127.0.0.1',
    port,
    user: 'nod',
    password,
    database,
    connectionTimeoutMillis: 10_000,
  });
  client.on('error', () => {});
  try {
    await client.connect();
  } catch (error) {
    await client.end().catch(() => {});
    if (error.message === 'timeout expired') error.code ??= 'ETIMEDOUT';
    throw error;
  }
  return client;
}

function alive(pid) {
  if (!Number.isSafeInteger(pid) || pid < 1) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

async function lockOwner(data) {
  const lock = await readFile(join(data, 'postmaster.pid'), 'utf8').catch(() => undefined);
  if (lock === undefined) return undefined;
  const lines = lock.split('\n');
  return {
    pid: Number(lines[0]),
    started: Number(lines[2]),
    port: Number(lines[3]),
    ready: lines[7]?.trim() === 'ready',
    lock,
  };
}

const settings =
  "\nlisten_addresses = '127.0.0.1'\nunix_socket_directories = ''\ntimezone = 'UTC'\nlog_timezone = 'UTC'\n";

const emptyFolders = [
  'pg_tblspc',
  'pg_stat',
  'pg_stat_tmp',
  'pg_serial',
  'pg_notify',
  'pg_snapshots',
  'pg_dynshmem',
  'pg_twophase',
  'pg_replslot',
  'pg_commit_ts',
  'pg_logical',
  'pg_logical/snapshots',
  'pg_logical/mappings',
];

async function databaseVersion(data) {
  for (const name of ['base', 'pg_wal', 'pg_xact', 'pg_multixact'])
    if (!(await exists(join(data, name)))) return;
  const control = await readFile(join(data, 'global', 'pg_control')).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
  });
  const version = control?.length >= 16 ? Math.floor(control.readUInt32LE(8) / 100) : 0;
  return version >= 10 && version < 100 ? version : undefined;
}

async function restoreFiles(data) {
  const major = await databaseVersion(data);
  if (!major) return;
  const version = `${major}\n`;
  const mode = (await stat(data)).mode & 0o777;
  const databases = (await readdir(join(data, 'base'))).filter((name) => /^\d+$/.test(name));
  const files = {
    PG_VERSION: version,
    ...Object.fromEntries(databases.map((name) => [`base/${name}/PG_VERSION`, version])),
    'postgresql.conf': settings,
    'pg_hba.conf': 'host all all 127.0.0.1/32 scram-sha-256\n',
  };
  for (const name of [...emptyFolders, ...Object.keys(files)]) {
    const path = join(data, name);
    try {
      if (files[name]) await writeFile(path, files[name], { mode: mode & 0o666, flag: 'wx' });
      else {
        await mkdir(path, { mode });
        await chmod(path, mode);
      }
    } catch (cause) {
      if (cause.code !== 'EEXIST')
        throw failure(
          'NOD_DATABASE_START_FAILED',
          `Nod could not restore ${name} in its database.`,
          cause,
        );
    }
  }
}

async function stopLeftover({ data, password, pgCtl, env, signal, onEvent }) {
  const lock = await lockOwner(data);
  if (!lock) return;
  const beforeBoot = lock.started > 0 && lock.started < Date.now() / 1000 - uptime() - 1;
  const taken = alive(lock.pid);
  if (!taken && beforeBoot) return;
  for (let attempt = 0; attempt < 30; attempt++) {
    const client = await connect(lock.port, password, 'postgres').catch((error) => {
      if (error.code === 'ECONNREFUSED') return null;
      if (error.code === '28P01' && beforeBoot) return null;
      if (error.code !== '57P03') throw error;
    });
    if (client === null) {
      const lines = lock.lock.split('\n');
      if (taken && (lock.ready || beforeBoot) && (await lockOwner(data))?.lock === lock.lock)
        await writeFile(join(data, 'postmaster.pid'), [process.pid, ...lines.slice(1)].join('\n'));
      return;
    }
    if (client) {
      try {
        const directory = (await client.query("SELECT current_setting('data_directory') AS value"))
          .rows[0].value;
        if (!(await sameFolder(directory, data))) return;
        if ((await lockOwner(data))?.lock !== lock.lock) return;
        if (process.platform !== 'win32')
          await client
            .query(`COPY (SELECT 1) TO PROGRAM 'read -r pid < postmaster.pid && kill -INT "$pid"'`)
            .catch(() => {});
      } finally {
        await client.end().catch(() => {});
      }
      if (process.platform === 'win32')
        await execute(
          pgCtl,
          ['stop', '--pgdata', data, '--mode', 'fast', '--wait', '--timeout', '60'],
          { env, signal, timeout: 90_000 },
        );
      for (let waited = 0; waited < 240 && (await lockOwner(data)); waited++)
        await delay(250, undefined, { signal });
      onEvent?.({ event: 'repair', repair: 'leftover-stopped' });
      return;
    }
    await delay(1000, undefined, { signal });
  }
}

function passwordHash(password) {
  const salt = randomBytes(16);
  const salted = pbkdf2Sync(password, salt, 4096, 32, 'sha256');
  const key = (name) => createHmac('sha256', salted).update(name).digest();
  const stored = createHash('sha256').update(key('Client Key')).digest('base64');
  return `SCRAM-SHA-256$4096:${salt.toString('base64')}$${stored}:${key('Server Key').toString('base64')}`;
}

async function resetPassword({ root, data, password, tool, env, signal }) {
  const statement = `ALTER ROLE nod PASSWORD '${passwordHash(password)}';\n`;
  const options = ['-c', 'exit_on_error=on', '-c', 'log_min_error_statement=panic', 'postgres'];
  const timeout = 330_000;
  if (process.platform !== 'win32')
    return execute(tool('postgres'), ['--single', '-D', data, ...options], {
      env,
      input: statement,
      signal,
      timeout,
    });
  const folder = join(root, `password.${randomBytes(6).toString('hex')}.tmp`);
  const input = join(folder, 'statement.sql');
  const script = join(folder, 'postgres.cmd');
  await mkdir(folder, { mode: 0o700 });
  try {
    await writeFile(input, statement, { mode: 0o600 });
    await writeFile(
      script,
      `@"%NOD_POSTGRES%" --single -D "%NOD_DATA%" ${options.join(' ')} < "%NOD_INPUT%" 2>&1\r\n`,
    );
    const output = await execute(
      tool('pg_ctl'),
      ['start', '--no-wait', '--pgdata', data, '-p', script],
      {
        env: { ...env, NOD_POSTGRES: tool('postgres'), NOD_DATA: data, NOD_INPUT: input },
        signal,
        timeout,
      },
    );
    if (failed.test(output))
      throw Object.assign(new Error('The database password was not reset.'), { details: output });
  } finally {
    await removePath(folder).catch(() => {});
  }
}

const tablesExist =
  "SELECT EXISTS (SELECT 1 FROM pg_tables WHERE schemaname NOT IN ('pg_catalog', 'information_schema')) AS value";

const ownerQuery = `SELECT owner_id FROM (SELECT DISTINCT owner_id FROM threads) owners
  ORDER BY (SELECT count(*) FROM messages WHERE messages.owner_id = owners.owner_id) DESC LIMIT 1`;

const sealedData = [
  'vault_entries',
  'vault_cards',
  'vault_app_grants',
  "channel_settings WHERE ciphertext <> ''",
  'channel_session_keys',
  'integration_identities',
];

async function openHostDatabase({ dataRoot, resourcesPath, signal, onEvent }) {
  const root = join(resolve(dataRoot), 'database');
  const statePath = join(root, 'state.json');
  await mkdir(root, { recursive: true, mode: 0o700 });
  let state = await readState(statePath, validState);
  if (state === null) {
    await setAside(statePath);
    state = undefined;
  }
  for (const entry of await readdir(root))
    if (/\.[a-f0-9]{12}\.(?:tmp|password)$/.test(entry) && entry !== state?.prepared)
      await removePath(join(root, entry)).catch(() => {});
  const password = state?.password ?? randomBytes(32).toString('hex');
  const markMove = async () => {
    if (state.ready) await writeFile(moveMark(dataRoot), '').catch(() => {});
  };
  let saving = Promise.resolve();
  const save = (change) => {
    const saved = saving.then(async () => {
      const next = { version: stateVersion, password, ...state, ...change };
      await writeState(statePath, next);
      state = next;
      await markMove();
    });
    saving = saved.catch(() => {});
    return saved;
  };
  const { path: nativeRoot, link: rootLink } = await nativePath(root);
  const data = join(nativeRoot, 'data');
  const log = join(nativeRoot, 'postgres.log');
  const { path: engine, link: engineLink } = await nativePath(resolve(resourcesPath), root);
  const tools = join(engine, 'postgres', 'bin');
  const env = toolEnvironment(tools);
  const shell = join(engine, 'windows-runtime', 'bin', 'docker.exe');
  if (process.platform === 'win32' && (await exists(shell))) env.COMSPEC = shell;
  const tool = (name) => join(tools, process.platform === 'win32' ? `${name}.exe` : name);
  const pgCtl = tool('pg_ctl');
  const explain = async (code, message, cause, details) => {
    signal?.throwIfAborted();
    await checkSpace(root);
    const reason =
      cause?.exitCode === windowsDllNotFound
        ? ' Windows could not load a library that it needs (0xC0000135). Check whether security software blocks files in the Nod folder.'
        : toolReason(details || cause?.details || '', [nativeRoot, tools]);
    return failure(code, `${message}${reason}`, cause, details);
  };
  const leftover = { data, password, pgCtl, env, signal, onEvent };
  await stopLeftover(leftover).catch(() => {});
  if (!(await databaseVersion(data))) {
    await checkSpace(root);
    if (!state) await save({ ready: !(await computerDatabaseExists(dataRoot)) });
    if (state.prepared && !(await databaseVersion(join(nativeRoot, state.prepared))))
      await save({ prepared: undefined });
    const suffix = randomBytes(6).toString('hex');
    const temporary = join(nativeRoot, state.prepared ?? `data.${suffix}.tmp`);
    const passwordFile = join(nativeRoot, `state.${suffix}.password`);
    try {
      if (!state.prepared) {
        await writeFile(passwordFile, `${password}\n`, { mode: 0o600, flag: 'wx' });
        await execute(
          tool('initdb'),
          [
            '--pgdata',
            temporary,
            '--username',
            'nod',
            '--auth',
            'scram-sha-256',
            '--pwfile',
            passwordFile,
            '--encoding',
            'UTF8',
            '--no-locale',
            '--locale-provider',
            'builtin',
            '--builtin-locale',
            'C.UTF-8',
            '--no-instructions',
          ],
          { env, signal, timeout: 600_000 },
        );
        await appendFile(join(temporary, 'postgresql.conf'), settings);
        await save({ prepared: basename(temporary) });
      }
      await rmdir(data).catch(() => {});
      if (await setAside(data)) onEvent?.({ event: 'repair', repair: 'database-restored' });
      await movePath(temporary, data);
      await save({ prepared: undefined });
    } catch (cause) {
      if (!state.prepared) await removePath(temporary).catch(() => {});
      throw await explain('NOD_DATABASE_SETUP_FAILED', 'Nod could not create its database.', cause);
    } finally {
      await removePath(passwordFile).catch(() => {});
    }
  }
  const running = async () => alive((await lockOwner(data))?.pid);
  let port;
  const serving = async () => {
    const owner = await lockOwner(data);
    return owner?.port === port && alive(owner.pid);
  };
  const start = async (abort) => {
    abort?.throwIfAborted();
    await removePath(log).catch(() => {});
    if (!(await running())) await restoreFiles(data);
    const output = await open(`${log}.start`, 'w');
    try {
      const code = await new Promise((resolveStart, reject) => {
        const child = spawn(
          pgCtl,
          [
            'start',
            '--pgdata',
            data,
            '--log',
            log,
            '--wait',
            '--timeout',
            '300',
            '--options',
            `-p ${port} -c shared_buffers=32MB -c work_mem=2MB -c maintenance_work_mem=32MB -c effective_cache_size=128MB -c wal_level=minimal -c max_wal_senders=0 -c max_wal_size=128MB -c min_wal_size=32MB -c max_connections=32`,
          ],
          { env, stdio: ['ignore', output.fd, output.fd], windowsHide: true },
        );
        const stop = () => child.kill();
        const timer = setTimeout(stop, 330_000);
        const settle = () => {
          clearTimeout(timer);
          abort?.removeEventListener('abort', stop);
        };
        abort?.addEventListener('abort', stop, { once: true });
        child.once('error', (error) => {
          settle();
          reject(error);
        });
        child.once('exit', (exitCode) => {
          settle();
          resolveStart(exitCode);
        });
      }).catch((error) => {
        throw Object.assign(error, { command: 'pg_ctl start' });
      });
      abort?.throwIfAborted();
      let started = code === 0;
      for (let waited = 0; started && !(await serving()); waited++) {
        started = waited < 100;
        await delay(100, undefined, { signal: abort });
      }
      if (!started)
        throw Object.assign(new Error(`pg_ctl start failed (${code ?? 'stopped'}).`), {
          exitCode: code,
          command: 'pg_ctl start',
          details: (await readFile(`${log}.start`, 'utf8').catch(() => '')).slice(-4000),
        });
    } finally {
      await output.close();
    }
  };
  const stop = async () => {
    try {
      await execute(
        pgCtl,
        ['stop', '--pgdata', data, '--mode', 'fast', '--wait', '--timeout', '60'],
        { env, timeout: 90_000 },
      );
    } catch (error) {
      if (await running()) throw error;
    }
  };
  const launch = async () => {
    for (let attempt = 1; ; attempt++) {
      port = await availablePort();
      try {
        return await start(signal);
      } catch (cause) {
        signal?.throwIfAborted();
        const details = await logTail(log);
        if (attempt === 3)
          throw await explain(
            'NOD_DATABASE_START_FAILED',
            'Nod could not start its database.',
            cause,
            details,
          );
        await stopLeftover(leftover).catch(() => {});
        await delay(attempt ** 2 * 1000, undefined, { signal });
      }
    }
  };
  const login = async (database) => {
    for (const until = performance.now() + 30_000; ;) {
      try {
        return await connect(port, password, database);
      } catch (error) {
        const answered = error.severity && error.code !== '57P03';
        if (answered || performance.now() > until || !(await running())) throw error;
        await delay(500, undefined, { signal });
      }
    }
  };
  const query = async (text) => {
    const client = await login('nod');
    try {
      return (await client.query(text)).rows;
    } finally {
      await client.end().catch(() => {});
    }
  };
  const saved = (text) =>
    query(text).catch((error) => {
      if (error.code === '42P01') return [];
      throw error;
    });
  await launch();
  try {
    const client = await login('postgres').catch(async (error) => {
      if (error.code !== '28P01') throw error;
      await stop();
      await resetPassword({ root: nativeRoot, data, password, tool, env, signal });
      onEvent?.({ event: 'repair', repair: 'database-password' });
      await launch();
      return login('postgres');
    });
    try {
      if (!(await client.query("SELECT 1 FROM pg_database WHERE datname='nod'")).rowCount)
        await client.query('CREATE DATABASE nod');
    } finally {
      await client.end().catch(() => {});
    }
    if (!state)
      await save({
        ready: (await query(tablesExist))[0].value || !(await computerDatabaseExists(dataRoot)),
      });
  } catch (cause) {
    const details = await logTail(log);
    await stop().catch(() => {});
    if (cause.code === 'NOD_DATABASE_START_FAILED') throw cause;
    throw await explain(
      'NOD_DATABASE_CONNECTION_FAILED',
      'Nod could not open its database.',
      cause,
      details,
    );
  }
  await markMove();
  let closing = false;
  let restarting;
  let restart;
  const watchdog = setInterval(() => {
    restarting ??= running()
      .then(async (up) => {
        if (up || closing) return;
        restart = new AbortController();
        await start(restart.signal);
        onEvent?.({ event: 'database_restarted' });
      })
      .catch(async (error) => {
        if (!closing)
          onEvent?.({ event: 'database_restart_failed', error, details: await logTail(log) });
      })
      .finally(() => {
        restarting = undefined;
        restart = undefined;
      });
  }, 5000);
  watchdog.unref?.();
  const kept = (await readdir(root)).filter((name) => name.startsWith('data.damaged-'));
  const untold = kept.filter((name) => !state.told?.includes(name));
  return {
    url: `postgresql://nod:${password}@127.0.0.1:${port}/nod`,
    password,
    owner: async () => (await saved(ownerQuery))[0]?.owner_id,
    async sealed() {
      for (const source of sealedData)
        if ((await saved(`SELECT 1 FROM ${source} LIMIT 1`)).length) return true;
      return false;
    },
    replaced: untold.length ? join(root, untold.at(-1)) : undefined,
    told: () => save({ told: kept }),
    get pendingMove() {
      return !state.ready;
    },
    get keepComputer() {
      return state.keepComputer === true;
    },
    startFresh: () => save({ ready: true, keepComputer: true }),
    computerKept: () => save({ keepComputer: undefined }),
    ensureSpace: (bytes) => checkSpace(root, bytes * 2, 'to move your saved data'),
    moved: () => save({ ready: true }),
    async close() {
      closing = true;
      clearInterval(watchdog);
      restart?.abort();
      await restarting;
      await stop();
      for (const link of [rootLink, engineLink]) if (link) await unlink(link).catch(() => {});
    },
  };
}

export async function openDatabase(options) {
  try {
    return await openHostDatabase(options);
  } catch (cause) {
    options.signal?.throwIfAborted();
    if (String(cause.code).startsWith('NOD_')) throw cause;
    throw failure('NOD_DATABASE_SETUP_FAILED', 'Nod could not open its database folder.', cause);
  }
}

const restrictLine = /^\\(?:un)?restrict [A-Za-z0-9]+$/gm;

export async function moveDatabase({ source, target, schema, signal, space }) {
  const { default: pg } = await import('pg');
  const { from: copyFrom, to: copyTo } = await import('pg-copy-streams');
  const [pre, post] = await Promise.all([schema('pre-data'), schema('post-data')]);
  const legacy = new pg.Client({ connectionString: source, connectionTimeoutMillis: 10_000 });
  const host = new pg.Client({ connectionString: target, connectionTimeoutMillis: 10_000 });
  for (const client of [legacy, host]) client.on('error', () => {});
  await legacy.connect();
  try {
    await host.connect();
    try {
      const copied = await host.query(tablesExist);
      if (copied.rows[0].value) return;
      await space?.(
        Number(
          (await legacy.query('SELECT pg_database_size(current_database())::text AS bytes')).rows[0]
            .bytes,
        ),
      );
      await legacy.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      await host.query('BEGIN');
      await host.query(pre.replace(restrictLine, ''));
      const tables = (
        await legacy.query(`
            SELECT format('%I.%I', n.nspname, c.relname) AS name,
              string_agg(format('%I', a.attname), ',' ORDER BY a.attnum) AS columns
            FROM pg_class c
            JOIN pg_namespace n ON n.oid = c.relnamespace
            JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0
              AND NOT a.attisdropped AND a.attgenerated = ''
            WHERE c.relkind = 'r'
              AND n.nspname NOT IN ('pg_catalog', 'information_schema')
              AND n.nspname NOT LIKE 'pg\\_%'
              AND NOT EXISTS (
                SELECT 1 FROM pg_depend d
                WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e'
              )
            GROUP BY 1 ORDER BY 1`)
      ).rows;
      for (const { name, columns } of tables) {
        signal?.throwIfAborted();
        await pipeline(
          legacy.query(copyTo(`COPY ${name} (${columns}) TO STDOUT (FORMAT binary)`)),
          host.query(copyFrom(`COPY ${name} (${columns}) FROM STDIN (FORMAT binary)`)),
          { signal },
        );
        const [copied, original] = await Promise.all([
          host.query(`SELECT count(*)::text AS count FROM ${name}`),
          legacy.query(`SELECT count(*)::text AS count FROM ${name}`),
        ]);
        if (copied.rows[0].count !== original.rows[0].count)
          throw new Error(
            `The copy of ${name} has ${copied.rows[0].count} rows instead of ${original.rows[0].count}.`,
          );
      }
      const sequences = (
        await legacy.query(`
            SELECT format('%I.%I', schemaname, sequencename) AS name
            FROM pg_sequences
            WHERE schemaname NOT IN ('pg_catalog', 'information_schema')`)
      ).rows;
      for (const { name } of sequences) {
        const sequence = (
          await legacy.query(`SELECT last_value::text AS value, is_called FROM ${name}`)
        ).rows[0];
        await host.query('SELECT pg_catalog.setval($1::regclass, $2::bigint, $3)', [
          name,
          sequence.value,
          sequence.is_called,
        ]);
      }
      await host.query(post.replace(restrictLine, ''));
      await host.query('COMMIT');
    } finally {
      await host.end().catch(() => {});
    }
  } finally {
    await legacy.end().catch(() => {});
  }
}
