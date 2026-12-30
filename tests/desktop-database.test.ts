import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  rmdir,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import type { AddressInfo } from 'node:net';
import { createServer } from 'node:net';
import { basename, dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test, type TestContext } from 'node:test';
import pg from 'pg';

type HostDatabase = {
  url: string;
  pendingMove: boolean;
  replaced?: string;
  owner(): Promise<string | undefined>;
  sealed(): Promise<boolean>;
  told(): Promise<void>;
  moved(): Promise<void>;
  keepComputer?: boolean;
  startFresh(): Promise<void>;
  computerKept(): Promise<void>;
  close(): Promise<void>;
};
const { moveDatabase, openDatabase } = (await import(
  '../desktop/runtime/database.mjs' as string
)) as {
  moveDatabase(options: {
    source: string;
    target: string;
    schema(section: string): Promise<string>;
    space?(bytes: number): Promise<void>;
  }): Promise<void>;
  openDatabase(options: { dataRoot: string; resourcesPath: string }): Promise<HostDatabase>;
};
const binaries = join(
  process.cwd(),
  'postgres',
  'bin',
  process.platform === 'win32' ? 'postgres.exe' : 'postgres',
);

const pgCtl = join(
  process.cwd(),
  'postgres',
  'bin',
  process.platform === 'win32' ? 'pg_ctl.exe' : 'pg_ctl',
);

async function hostDatabase(t: TestContext, name: string) {
  const root = await mkdtemp(join(tmpdir(), `nod-${name}-`));
  const opened: HostDatabase[] = [];
  t.after(async () => {
    for (const database of opened.reverse()) await database.close().catch(() => {});
    if (existsSync(join(data, 'postmaster.pid')))
      spawnSync(pgCtl, ['stop', '-D', data, '-m', 'immediate']);
    await rm(root, { recursive: true, force: true });
  });
  const query = async (database: HostDatabase, text: string) => {
    const client = new pg.Client({ connectionString: database.url });
    await client.connect();
    try {
      return (await client.query(text)).rows;
    } finally {
      await client.end();
    }
  };
  const open = async () => {
    const database = await openDatabase({ dataRoot: root, resourcesPath: process.cwd() });
    opened.push(database);
    return database;
  };
  const data = join(root, 'database', 'data');
  return {
    root,
    data,
    state: join(root, 'database', 'state.json'),
    query,
    open,
    async create() {
      const database = await open();
      await query(
        database,
        "CREATE TABLE synthetic (value text); INSERT INTO synthetic VALUES ('kept')",
      );
      return database;
    },
    values: (database: HostDatabase) => query(database, 'SELECT value FROM synthetic'),
    leftover(port: string) {
      execFileSync(
        pgCtl,
        ['start', '-D', data, '-l', join(root, 'leftover.log'), '-o', `-p ${port}`, '-w'],
        { env: { ...process.env, LC_ALL: 'C' }, stdio: 'ignore' },
      );
      return Number(readFileSync(join(data, 'postmaster.pid'), 'utf8').split('\n')[0]);
    },
  };
}

const pre = `\\restrict synthetic
CREATE SCHEMA jobs;
CREATE TABLE public.threads (
  id bigint GENERATED ALWAYS AS IDENTITY,
  title text NOT NULL,
  meta jsonb,
  at timestamptz NOT NULL,
  raw bytea
);
CREATE TABLE jobs.queue (id serial, thread_id bigint NOT NULL, state text);
\\unrestrict synthetic`;
const post = `ALTER TABLE ONLY public.threads ADD CONSTRAINT threads_pkey PRIMARY KEY (id);
ALTER TABLE ONLY jobs.queue ADD CONSTRAINT queue_pkey PRIMARY KEY (id);
ALTER TABLE ONLY jobs.queue ADD CONSTRAINT queue_thread FOREIGN KEY (thread_id) REFERENCES public.threads(id);
CREATE INDEX threads_at ON public.threads (at);`;

const snapshot = `SELECT
  (SELECT md5(string_agg(concat_ws('|', id, title, meta::text, to_char(at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS.US'), encode(raw, 'hex')), ',' ORDER BY id)) FROM public.threads) AS threads,
  (SELECT md5(string_agg(concat_ws('|', id, thread_id, state), ',' ORDER BY id)) FROM jobs.queue) AS queue,
  (SELECT count(*)::int FROM pg_indexes WHERE indexname = 'threads_at') AS indexes`;

test(
  'moving the database copies every row, sequence and constraint, or nothing',
  { skip: !process.env.TEST_DATABASE_URL && !existsSync(binaries) },
  async (t) => {
    const cleanup: (() => Promise<unknown>)[] = [];
    t.after(async () => {
      for (const step of cleanup.reverse()) await step().catch(() => {});
    });
    let url = process.env.TEST_DATABASE_URL;
    if (!url) {
      const root = await mkdtemp(join(tmpdir(), 'nod-move-server-'));
      cleanup.push(() => rm(root, { recursive: true, force: true }));
      const server = await openDatabase({ dataRoot: root, resourcesPath: process.cwd() });
      cleanup.push(() => server.close());
      url = server.url;
    }
    const databaseUrl = (name: string) => {
      const address = new URL(url);
      address.pathname = `/${name}`;
      return address.toString();
    };
    const suffix = randomUUID().replaceAll('-', '').slice(0, 12);
    const names = ['from', 'to', 'busy', 'broken'].map((name) => `move_${name}_${suffix}`);
    const [source, target, busy, broken] = names;
    const admin = new pg.Client({ connectionString: url });
    const clients: pg.Client[] = [];
    cleanup.push(async () => {
      await Promise.all(clients.map((client) => client.end()));
      for (const name of names) await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await admin.end();
    });
    await admin.connect();
    for (const name of names) await admin.query(`CREATE DATABASE ${name}`);
    const open = async (name: string) => {
      const client = new pg.Client({ connectionString: databaseUrl(name) });
      await client.connect();
      clients.push(client);
      return client;
    };
    const tables = async (client: pg.Client) =>
      (
        await client.query(
          "SELECT tablename FROM pg_tables WHERE schemaname NOT IN ('pg_catalog', 'information_schema')",
        )
      ).rows;
    const original = await open(source);
    await original.query(pre.replace(/^\\(?:un)?restrict .+$/gm, ''));
    await original.query(post);
    for (let index = 0; index < 40; index++)
      await original.query(
        `INSERT INTO public.threads (title, meta, at, raw)
         VALUES ($1, $2, '2026-11-27T09:00:00Z'::timestamptz + make_interval(secs => $3), $4)`,
        [
          `Synthetic thread ${index}\nwith ünïcödé, a tab\tand a \\ backslash`,
          { index, nested: { list: [index, null, 'x'] } },
          index * 1.234567,
          Buffer.from([0, index, 255, 0]),
        ],
      );
    await original.query(
      'INSERT INTO jobs.queue (thread_id, state) SELECT id, $1 FROM public.threads WHERE id % 3 = 0',
      ['queued'],
    );
    const expected = (await original.query(snapshot)).rows[0];
    const schema = async (section: string) => (section === 'pre-data' ? pre : post);

    await moveDatabase({ source: databaseUrl(source), target: databaseUrl(target), schema });

    const moved = await open(target);
    assert.deepEqual((await moved.query(snapshot)).rows[0], expected);
    assert.equal(
      (
        await moved.query(
          "INSERT INTO public.threads (title, at) VALUES ('next', now()) RETURNING id::int",
        )
      ).rows[0].id,
      41,
    );
    assert.equal(
      (await moved.query('INSERT INTO jobs.queue (thread_id) VALUES (1) RETURNING id')).rows[0].id,
      14,
    );
    await assert.rejects(
      moved.query('INSERT INTO jobs.queue (thread_id) VALUES (999)'),
      /queue_thread/,
    );
    await assert.rejects(
      moved.query(
        "INSERT INTO public.threads (id, title, at) OVERRIDING SYSTEM VALUE VALUES (1, 'twin', now())",
      ),
      /threads_pkey/,
    );
    await assert.rejects(moved.query('INSERT INTO public.threads (at) VALUES (now())'), /not-null/);

    const current = (await moved.query(snapshot)).rows[0];
    await moveDatabase({
      source: databaseUrl(source),
      target: databaseUrl(target),
      schema,
      space: async () => {
        throw new Error('A committed move must not need disk space again.');
      },
    });
    assert.deepEqual((await moved.query(snapshot)).rows[0], current);

    const occupied = await open(busy);
    await occupied.query('CREATE SCHEMA jobs');
    await assert.rejects(
      moveDatabase({ source: databaseUrl(source), target: databaseUrl(busy), schema }),
      /already exists/,
    );
    assert.deepEqual(await tables(occupied), []);

    let needed = 0;
    await assert.rejects(
      moveDatabase({
        source: databaseUrl(source),
        target: databaseUrl(broken),
        schema,
        space: async (bytes) => {
          needed = bytes;
          throw Object.assign(new Error('Synthetic disk is full.'), {
            code: 'NOD_DATABASE_STORAGE_FULL',
          });
        },
      }),
      { code: 'NOD_DATABASE_STORAGE_FULL' },
    );
    assert.ok(needed > 0);
    assert.deepEqual(await tables(await open(broken)), []);

    await assert.rejects(
      moveDatabase({
        source: databaseUrl(source),
        target: databaseUrl(broken),
        schema: async (section) => (section === 'pre-data' ? pre : `${post}\nSELECT missing();`),
      }),
      /missing/,
    );
    assert.deepEqual(await tables(await open(broken)), []);
  },
);

test(
  'a restart finds the same database through a different profile path',
  { skip: !existsSync(binaries) },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'nod-restart-'));
    const profile = join(root, 'profile');
    const alias = join(root, 'alias');
    const resourcesPath = process.cwd();
    const data = join(profile, 'database', 'data');
    const ctl = join(
      resourcesPath,
      'postgres',
      'bin',
      process.platform === 'win32' ? 'pg_ctl.exe' : 'pg_ctl',
    );
    const lock = join(data, 'postmaster.pid');
    let restarted: HostDatabase | undefined;
    t.after(async () => {
      if (restarted) await restarted.close();
      else if (existsSync(lock))
        execFileSync(ctl, ['stop', '-D', data, '-m', 'fast', '-w'], { stdio: 'ignore' });
      await rm(root, { force: true, recursive: true });
    });
    const initial = await openDatabase({ dataRoot: profile, resourcesPath });
    await initial.close();
    await symlink(profile, alias, 'junction');
    execFileSync(
      ctl,
      [
        'start',
        '-D',
        data,
        '-l',
        join(root, 'fixture.log'),
        '-o',
        `-p ${new URL(initial.url).port}`,
        '-w',
      ],
      { env: { ...process.env, LC_ALL: 'C' }, stdio: 'ignore' },
    );
    const previous = readFileSync(lock, 'utf8').split('\n')[0];
    restarted = await openDatabase({ dataRoot: alias, resourcesPath });
    assert.notEqual(readFileSync(lock, 'utf8').split('\n')[0], previous);
  },
);

test(
  'the host database restarts after a crash, quits cleanly and keeps its data',
  { skip: !existsSync(binaries) },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'nod-host-database-ü-'));
    const opened: HostDatabase[] = [];
    let pool: pg.Pool | undefined;
    t.after(async () => {
      await pool?.end().catch(() => {});
      for (const database of opened.reverse()) await database.close().catch(() => {});
      await rm(root, { recursive: true, force: true });
    });
    const open = async () => {
      const database = await openDatabase({ dataRoot: root, resourcesPath: process.cwd() });
      opened.push(database);
      return database;
    };
    const postmaster = () =>
      Number(readFileSync(join(root, 'database', 'data', 'postmaster.pid'), 'utf8').split('\n')[0]);
    const database = await open();
    assert.equal(database.pendingMove, false);
    pool = new pg.Pool({ connectionString: database.url, max: 2 });
    pool.on('error', () => {});
    await pool.query('CREATE TABLE synthetic (value text)');
    await pool.query("INSERT INTO synthetic VALUES ('kept')");
    const crashed = postmaster();
    process.kill(crashed, 'SIGKILL');
    let value: string | undefined;
    for (let attempt = 0; attempt < 60 && !value; attempt++) {
      await delay(500);
      value = await pool.query('SELECT value FROM synthetic').then(
        (result) => result.rows[0].value,
        () => undefined,
      );
    }
    assert.equal(value, 'kept');
    assert.notEqual(postmaster(), crashed);
    process.kill(postmaster(), 'SIGKILL');
    await database.close();
    const kept = async (handle: HostDatabase) => {
      const client = new pg.Client({ connectionString: handle.url });
      await client.connect();
      try {
        return (await client.query('SELECT value FROM synthetic')).rows[0].value;
      } finally {
        await client.end();
      }
    };
    const reopened = await open();
    assert.equal(await kept(reopened), 'kept');
    await reopened.close();
    const other = await openDatabase({
      dataRoot: join(root, 'other'),
      resourcesPath: process.cwd(),
    });
    opened.push(other);
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve));
    const { port } = closed.address() as AddressInfo;
    await new Promise((resolve) => closed.close(resolve));
    const unrelated = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
    t.after(() => {
      unrelated.kill();
    });
    const data = join(root, 'database', 'data');
    const lock = join(data, 'postmaster.pid');
    const oldPort = Number(new URL(other.url).port);
    const otherPid = Number(
      readFileSync(join(root, 'other', 'database', 'data', 'postmaster.pid'), 'utf8').split(
        '\n',
      )[0],
    );
    const ready = (port: number, started: number, pid = unrelated.pid) =>
      `${pid}\n${data}\n${started}\n${port}\n\n127.0.0.1\n0 0\nready   \n`;
    const now = Math.floor(Date.now() / 1000);
    if (process.platform === 'win32') {
      writeFileSync(lock, ready(port, now).replace('ready', 'stopping'));
      const reused = await open();
      assert.equal(await kept(reused), 'kept');
      await reused.close();
      assert.equal(unrelated.exitCode, null);
    }
    const current = ready(oldPort, now, otherPid);
    writeFileSync(lock, current);
    await assert.rejects(open(), { code: 'NOD_DATABASE_START_FAILED' });
    assert.equal(readFileSync(lock, 'utf8'), current);
    const starting = ready(port, now, otherPid).replace('ready', 'starting');
    writeFileSync(lock, starting);
    await assert.rejects(open(), { code: 'NOD_DATABASE_START_FAILED' });
    assert.equal(readFileSync(lock, 'utf8'), starting);
    for (const [previous, status] of [
      [port, 'ready'],
      [oldPort, 'ready'],
      [port, 'starting'],
      [oldPort, 'stopping'],
    ] as const) {
      writeFileSync(lock, ready(previous, 1).replace('ready', status));
      const reused = await open();
      assert.equal(await kept(reused), 'kept');
      await reused.close();
      assert.equal(unrelated.exitCode, null);
      assert.equal(unrelated.signalCode, null);
    }
    const independent = new pg.Client({ connectionString: other.url });
    await independent.connect();
    try {
      await independent.query('SELECT 1');
    } finally {
      await independent.end();
    }
  },
);

test(
  'an existing database starts again without its empty folders',
  { skip: !existsSync(binaries) },
  async (t) => {
    const { data, open, create, query, values } = await hostDatabase(t, 'empty-folders');
    const directories = async () =>
      (await readdir(data, { recursive: true, withFileTypes: true }))
        .filter((entry) => entry.isDirectory())
        .map((entry) => join(entry.parentPath, entry.name));
    const folders = async () =>
      Object.fromEntries(
        await Promise.all(
          (await directories()).map(async (path) => {
            const { ino, mode } = await stat(path, { bigint: true });
            return [path, `${ino}:${mode}`];
          }),
        ),
      );
    await (await create()).close();

    const empty = [
      'pg_notify',
      'pg_snapshots',
      'pg_dynshmem',
      'pg_twophase',
      'pg_replslot',
      'pg_commit_ts',
      join('pg_logical', 'snapshots'),
      join('pg_logical', 'mappings'),
    ];
    for (const name of empty) await chmod(join(data, name), 0o750);
    const healthy = await folders();
    await (await open()).close();
    assert.deepEqual(await folders(), healthy);

    const expectedMode = (await stat(data)).mode & 0o777;
    for (const name of [...empty, 'pg_logical']) {
      await rm(join(data, name), { recursive: true });
      const restored = await open();
      assert.deepEqual(await values(restored), [{ value: 'kept' }], name);
      await restored.close();
      const folder = await stat(join(data, name));
      assert.ok(folder.isDirectory(), name);
      if (process.platform !== 'win32') assert.equal(folder.mode & 0o777, expectedMode, name);
    }

    const clean = async () => {
      for (const path of (await directories()).sort((a, b) => b.length - a.length))
        await rmdir(path).catch(() => {});
    };
    await clean();
    const crashed = await open();
    process.kill(
      Number((await readFile(join(data, 'postmaster.pid'), 'utf8')).split('\n')[0]),
      'SIGKILL',
    );
    await crashed.close();
    await clean();
    const cleaned = await open();
    await query(cleaned, "INSERT INTO synthetic VALUES ('added')");
    await cleaned.close();
    const relaunched = await open();
    assert.deepEqual(await query(relaunched, 'SELECT value FROM synthetic ORDER BY value'), [
      { value: 'added' },
      { value: 'kept' },
    ]);
  },
);

test(
  'a database without its version files keeps its data, and one that cannot start stays beside a new one',
  { skip: !existsSync(binaries) },
  async (t) => {
    const { root, data, open, create, query, values } = await hostDatabase(t, 'version-file');
    await (await create()).close();
    for (const name of ['PG_VERSION', 'postgresql.conf', 'pg_hba.conf']) await rm(join(data, name));
    for (const name of await readdir(join(data, 'base')))
      await rm(join(data, 'base', name, 'PG_VERSION'));
    const restored = await open();
    assert.deepEqual(await values(restored), [{ value: 'kept' }]);
    assert.equal(restored.replaced, undefined);
    await restored.close();

    for (const lost of [join('global', 'pg_control'), 'pg_wal']) {
      const before = await readFile(join(data, 'base', '1', 'PG_VERSION'), 'utf8');
      await writeFile(join(data, 'marker'), lost);
      await rm(join(data, lost), { recursive: true });
      const replacement = await open();
      assert.deepEqual(await query(replacement, 'SELECT to_regclass($$synthetic$$) AS found'), [
        { found: null },
      ]);
      assert.ok(replacement.replaced, lost);
      assert.equal(await readFile(join(replacement.replaced, 'marker'), 'utf8'), lost);
      assert.equal(
        await readFile(join(replacement.replaced, 'base', '1', 'PG_VERSION'), 'utf8'),
        before,
      );
      await replacement.close();
      const again = await open();
      assert.equal(again.replaced, replacement.replaced);
      await again.told();
      await again.close();
      const informed = await open();
      assert.equal(informed.replaced, undefined);
      await informed.close();
      assert.ok(
        (await readdir(join(root, 'database'))).includes(basename(replacement.replaced)),
        lost,
      );
    }
  },
);

test(
  'a new database whose folder could not be named is finished at the next start',
  { skip: !existsSync(binaries) },
  async (t) => {
    const { data, state, open, create, values } = await hostDatabase(t, 'prepared');
    await (await create()).close();
    const saved = JSON.parse(await readFile(state, 'utf8'));
    const prepared = 'data.0123456789ab.tmp';
    await rename(data, join(data, '..', prepared));
    await writeFile(state, JSON.stringify({ ...saved, prepared }));
    const finished = await open();
    assert.deepEqual(await values(finished), [{ value: 'kept' }]);
    await finished.close();
    assert.equal(JSON.parse(await readFile(state, 'utf8')).prepared, undefined);
    assert.ok(!(await readdir(join(data, '..'))).includes(prepared));
    await rm(data, { recursive: true });
    await writeFile(state, JSON.stringify({ ...saved, prepared }));
    await (await create()).close();
  },
);

test(
  'a lost, damaged or wrong database password is replaced without losing data or moving it again',
  { skip: !existsSync(binaries) },
  async (t) => {
    const { root, state, open, create, values } = await hostDatabase(t, 'password');
    const created = await create();
    let password = new URL(created.url).password;
    await created.close();
    await mkdir(join(root, 'desktop-runtime'));
    await writeFile(join(root, 'desktop-runtime', 'state.json'), '{}');
    const saved = JSON.parse(await readFile(state, 'utf8'));
    for (const damage of [
      () => rm(state),
      () => writeFile(state, ''),
      () => writeFile(state, Buffer.alloc(120)),
      () => writeFile(state, JSON.stringify({ ...saved, password: 'a'.repeat(64) })),
    ]) {
      await damage();
      const recovered = await open();
      assert.deepEqual(await values(recovered), [{ value: 'kept' }]);
      assert.equal(recovered.pendingMove, false);
      const old = new URL(recovered.url);
      assert.notEqual(old.password, password);
      old.password = password;
      const refused = new pg.Client({ connectionString: old.toString() });
      await assert.rejects(refused.connect(), { code: '28P01' });
      password = new URL(recovered.url).password;
      await recovered.close();
      const reopened = await open();
      assert.equal(new URL(reopened.url).password, password);
      await reopened.close();
    }

    const waiting = await hostDatabase(t, 'password-move');
    await mkdir(join(waiting.root, 'desktop-runtime'));
    await writeFile(join(waiting.root, 'desktop-runtime', 'state.json'), '{}');
    const empty = await waiting.open();
    assert.equal(empty.pendingMove, true);
    await empty.close();
    await rm(waiting.state);
    assert.equal((await waiting.open()).pendingMove, true);
  },
);

test(
  'a database that is lost after its move is not looked for in the private computer again',
  { skip: !existsSync(binaries) },
  async (t) => {
    const { root, open } = await hostDatabase(t, 'lost-database');
    await mkdir(join(root, 'desktop-runtime'));
    await writeFile(join(root, 'desktop-runtime', 'state.json'), '{}');
    for (const moved of [false, true]) {
      const database = await open();
      assert.equal(database.pendingMove, true);
      if (moved) await database.moved();
      await database.close();
      await rm(join(root, 'database'), { recursive: true });
    }
    assert.equal((await open()).pendingMove, false);
  },
);

test(
  'a fresh start that the owner chose is remembered until the old computer is set aside',
  { skip: !existsSync(binaries) },
  async (t) => {
    const { root, open } = await hostDatabase(t, 'fresh-start');
    await mkdir(join(root, 'desktop-runtime'));
    await writeFile(join(root, 'desktop-runtime', 'state.json'), '{}');
    const waiting = await open();
    assert.equal(waiting.pendingMove, true);
    assert.equal(waiting.keepComputer, false);
    const state = join(root, 'database', 'state.json');
    await rename(state, `${state}.away`);
    await mkdir(state);
    await assert.rejects(waiting.startFresh());
    assert.equal(waiting.pendingMove, true);
    assert.equal(waiting.keepComputer, false);
    await rm(state, { recursive: true });
    await rename(`${state}.away`, state);
    await waiting.startFresh();
    assert.equal(waiting.pendingMove, false);
    await waiting.close();
    const started = await open();
    assert.equal(started.pendingMove, false);
    assert.equal(started.keepComputer, true);
    await started.computerKept();
    await started.close();
    const kept = await open();
    assert.equal(kept.pendingMove, false);
    assert.equal(kept.keepComputer, false);
    await kept.close();
    await rm(join(root, 'database'), { recursive: true });
    assert.equal((await open()).pendingMove, false);
  },
);

test(
  'data in a private computer whose record is missing still waits to be moved',
  { skip: !existsSync(binaries) },
  async (t) => {
    const { root, open } = await hostDatabase(t, 'lost-computer');
    const home = process.env.HOME;
    process.env.HOME = root;
    t.after(() => (process.env.HOME = home));
    const identity = createHash('sha256').update(root).digest('hex').slice(0, 12);
    const disk =
      process.platform === 'win32'
        ? join(root, 'desktop-runtime', `nod-${identity}-aaaaaa`, 'ext4.vhdx')
        : join(root, '.nod-desktop', identity, 'nod', 'disk');
    await mkdir(dirname(disk), { recursive: true });
    await writeFile(disk, 'synthetic computer');
    assert.equal((await open()).pendingMove, true);
  },
);

test(
  'a server left in another process namespace is stopped by itself and its data opens again',
  { skip: !existsSync(binaries) || process.platform === 'win32' },
  async (t) => {
    const { create, leftover, open, values } = await hostDatabase(t, 'namespace');
    const created = await create();
    await created.close();
    const pid = leftover(new URL(created.url).port);
    const kill = process.kill;
    t.mock.method(process, 'kill', (target: number, signal?: NodeJS.Signals | number) => {
      if (target === pid) throw Object.assign(new Error('kill ESRCH'), { code: 'ESRCH' });
      return kill.call(process, target, signal);
    });
    const reopened = await open();
    assert.deepEqual(await values(reopened), [{ value: 'kept' }]);
    assert.throws(() => kill.call(process, pid, 0), { code: 'ESRCH' });
  },
);

test(
  'the database waits for the shared memory of a dying server and never runs twice on one folder',
  { skip: !existsSync(binaries) || process.platform === 'win32' },
  async (t) => {
    const { data, create, leftover, open, values } = await hostDatabase(t, 'shared-memory');
    const created = await create();
    await created.close();
    const lock = join(data, 'postmaster.pid');
    const unrelated = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
    t.after(() => void unrelated.kill());
    for (const reused of [false, true]) {
      const pid = leftover(new URL(created.url).port);
      const child = Number(
        execFileSync('pgrep', ['-P', String(pid)], { encoding: 'utf8' }).split('\n')[0],
      );
      process.kill(child, 'SIGSTOP');
      const resumed = delay(1500).then(() => process.kill(child, 'SIGCONT'));
      process.kill(pid, 'SIGKILL');
      if (reused)
        writeFileSync(lock, readFileSync(lock, 'utf8').replace(String(pid), String(unrelated.pid)));
      const reopened = await open();
      assert.throws(() => process.kill(child, 0), { code: 'ESRCH' });
      assert.deepEqual(await values(reopened), [{ value: 'kept' }]);
      await resumed;
      await reopened.close();
    }
    assert.equal(unrelated.exitCode, null);
  },
);

test(
  'a server that is slow to answer its first connection still opens',
  { skip: !existsSync(binaries) || process.platform === 'win32' },
  async (t) => {
    const { data, create, open, values } = await hostDatabase(t, 'slow-answer');
    await (await create()).close();
    const lock = join(data, 'postmaster.pid');
    const opening = open();
    let pid: number | undefined;
    while (!pid) {
      const lines = existsSync(lock) ? readFileSync(lock, 'utf8').split('\n') : [];
      if (lines[7]?.trim() === 'ready') pid = Number(lines[0]);
      else await delay(1);
    }
    process.kill(pid, 'SIGSTOP');
    await delay(11_000);
    process.kill(pid, 'SIGCONT');
    assert.deepEqual(await values(await opening), [{ value: 'kept' }]);
  },
);

test(
  'a failed database setup keeps the reason its tool gave and hides the profile path',
  { skip: process.platform === 'win32' },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'nod-setup-reason-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    await mkdir(join(root, 'postgres', 'bin'), { recursive: true });
    await writeFile(
      join(root, 'postgres', 'bin', 'initdb'),
      '#!/bin/sh\necho "initdb: error: could not create directory \\"$2\\": synthetic reason" >&2\necho "initdb: removing data directory" >&2\nexit 1\n',
      { mode: 0o755 },
    );
    await assert.rejects(openDatabase({ dataRoot: root, resourcesPath: root }), (error) => {
      const { code, message } = error as Error & { code: string };
      assert.equal(code, 'NOD_DATABASE_SETUP_FAILED');
      assert.match(message, /synthetic reason/);
      assert.doesNotMatch(message, new RegExp(basename(root)));
      return true;
    });
  },
);

test(
  'the database names the owner of its conversations and says whether it holds sealed data',
  { skip: !existsSync(binaries) },
  async (t) => {
    const host = await hostDatabase(t, 'database-owner');
    const database = await host.open();
    assert.equal(await database.owner(), undefined);
    assert.equal(await database.sealed(), false);
    await host.query(
      database,
      `CREATE TABLE threads (owner_id text); CREATE TABLE messages (owner_id text);
       CREATE TABLE channel_settings (ciphertext text); CREATE TABLE vault_entries (ciphertext text);
       INSERT INTO channel_settings VALUES (NULL)`,
    );
    assert.equal(await database.owner(), undefined);
    assert.equal(await database.sealed(), false);
    await host.query(database, "INSERT INTO threads VALUES ('empty'), ('used'), ('used')");
    await host.query(database, "INSERT INTO messages VALUES ('used'), ('used')");
    await host.query(database, "INSERT INTO vault_entries VALUES ('sealed')");
    assert.equal(await database.owner(), 'used');
    assert.equal(await database.sealed(), true);
    await database.close();
    await assert.rejects(database.owner());
  },
);
