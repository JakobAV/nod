import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { chmod, mkdtemp, readdir, rename, rm, rmdir, stat, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import type { AddressInfo } from 'node:net';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import pg from 'pg';

type HostDatabase = { url: string; pendingMove: boolean; close(): Promise<void> };
const { moveDatabase, openDatabase } = (await import(
  '../desktop/runtime/database.mjs' as string
)) as {
  moveDatabase(options: {
    source: string;
    target: string;
    schema(section: string): Promise<string>;
    signal?: AbortSignal;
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
  'an existing database starts again without its empty folders, but never without data folders',
  { skip: !existsSync(binaries) },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'nod-empty-folders-'));
    const opened: HostDatabase[] = [];
    t.after(async () => {
      for (const database of opened.reverse()) await database.close().catch(() => {});
      await rm(root, { recursive: true, force: true });
    });
    const open = async () => {
      const database = await openDatabase({ dataRoot: root, resourcesPath: process.cwd() });
      opened.push(database);
      return database;
    };
    const query = async (database: HostDatabase, text: string) => {
      const client = new pg.Client({ connectionString: database.url });
      await client.connect();
      try {
        return (await client.query(text)).rows;
      } finally {
        await client.end();
      }
    };
    const data = join(root, 'database', 'data');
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
    const created = await open();
    await query(
      created,
      "CREATE TABLE synthetic (value text); INSERT INTO synthetic VALUES ('kept')",
    );
    await created.close();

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
    for (const name of empty) {
      await rm(join(data, name), { recursive: true });
      const restored = await open();
      assert.deepEqual(
        await query(restored, 'SELECT value FROM synthetic'),
        [{ value: 'kept' }],
        name,
      );
      await restored.close();
      const folder = await stat(join(data, name));
      assert.ok(folder.isDirectory(), name);
      if (process.platform !== 'win32') assert.equal(folder.mode & 0o777, expectedMode, name);
    }

    for (const path of (await directories()).sort((a, b) => b.length - a.length))
      await rmdir(path).catch(() => {});
    const cleaned = await open();
    await query(cleaned, "INSERT INTO synthetic VALUES ('added')");
    await cleaned.close();
    const relaunched = await open();
    assert.deepEqual(await query(relaunched, 'SELECT value FROM synthetic ORDER BY value'), [
      { value: 'added' },
      { value: 'kept' },
    ]);
    await relaunched.close();

    for (const name of ['pg_wal', 'pg_xact', 'pg_multixact', 'pg_logical']) {
      const kept = join(root, `${name}.kept`);
      await rename(join(data, name), kept);
      await assert.rejects(open(), { code: 'NOD_DATABASE_START_FAILED' }, name);
      assert.equal(existsSync(join(data, name)), false, name);
      await rename(kept, join(data, name));
    }
    const reopened = await open();
    assert.equal((await query(reopened, 'SELECT value FROM synthetic')).length, 2);
  },
);
