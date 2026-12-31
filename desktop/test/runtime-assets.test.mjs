import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import {
  constants,
  createReadStream,
  existsSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import {
  copyFile,
  access,
  chmod,
  lstat,
  mkdtemp,
  mkdir,
  readFile,
  readlink,
  readdir,
  realpath,
  rename,
  rm,
  stat,
  statfs,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { createServer } from 'node:net';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { Readable } from 'node:stream';
import { homedir, tmpdir } from 'node:os';
import { basename, delimiter, dirname, join, parse, posix, relative, resolve } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { createDesktopLifecycle, startupErrorDetails } from '../main/lifecycle.mjs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { create } from 'tar';
import { copyBundleSource, copyEngineDependencies } from '../scripts/engine-dependencies.mjs';
import { copyEngineSource } from '../scripts/engine-source.mjs';
import { copySpeechSources } from '../scripts/speech-sources.mjs';
import {
  assetHash,
  ensureRuntimeAssets,
  findRuntimeAssets,
  installRuntimeArchive,
  openRuntimeAssets,
  resumableDownload,
  runtimeCacheDirectory,
  seedRuntimeCache,
} from '../runtime/assets.mjs';
import {
  automaticRelease,
  attachReleaseVideo,
  checkRelease,
  checkReleasePlan,
  isReleaseMerge,
  prepareRelease,
  publicReleaseNotes,
  releaseVideo,
  releaseVideoDigest,
} from '../../.github/scripts/prepare-desktop-release.mjs';
import { settleComputer } from '../runtime/computer.mjs';
import {
  computerBroken,
  failureReason,
  ownerAction,
  resettable,
  withRepairs,
} from '../../src/shared/failures.mjs';
import {
  keepDamagedFile,
  movePath,
  readState,
  removePath,
  setAside,
  writeState,
} from '../runtime/files.mjs';
import { bindRecovery, recoveryContext } from '../../.github/scripts/desktop-release-recovery.mjs';
import { run, verifyDiskImage, verifyRuntimeRelease } from '../scripts/release-tools.mjs';
import { draftServerRelease } from '../../.github/scripts/server-release.mjs';
import { imageIdentities } from '../../deployment/self-host/image-identities.mjs';
import { packageLinuxBundle } from '../scripts/linux-release.mjs';

test(
  'a Mac copies the disk of a damaged private computer without needing its size again',
  { skip: process.platform !== 'darwin' },
  async () => {
    const { cloneDisk } = await import('../runtime/computer.mjs');
    const root = await mkdtemp(join(tmpdir(), 'nod-clone-'));
    try {
      const source = join(root, 'disk');
      const target = join(root, 'datadisk');
      await writeFile(source, randomBytes(1024 ** 2));
      await cloneDisk(source, target, {});
      assert.deepEqual(await readFile(target), await readFile(source));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);

test('the size of a private computer disk comes from the disk itself', async (t) => {
  const { virtualDisk } = await import('../runtime/computer.mjs');
  const root = await mkdtemp(join(tmpdir(), 'nod-disk-size-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const image = Buffer.alloc(512);
  image.write('QFI\xfb', 'latin1');
  image.writeBigUInt64BE(80n * 1024n ** 3n, 24);
  await writeFile(join(root, 'qcow2'), image);
  await writeFile(join(root, 'raw'), Buffer.alloc(4096));
  assert.deepEqual(await virtualDisk(join(root, 'qcow2')), {
    format: 'qcow2',
    bytes: 80 * 1024 ** 3,
  });
  assert.deepEqual(await virtualDisk(join(root, 'raw')), { format: 'raw', bytes: 4096 });
});

test('startup failures keep one reason and one owner action from real tool output', () => {
  const failed = (details, facts) =>
    Object.assign(new Error('Nod runtime command failed (1).'), { exitCode: 1, details, ...facts });
  for (const [error, reason, action] of [
    [Object.assign(new Error('write'), { code: 'ENOSPC' }), 'no-space', 'free-space'],
    [failed('write /var/lib/docker/tmp/layer: no space left on device'), 'no-space', undefined],
    [failed('mkdir /var/lib/docker/tmp: read-only file system'), 'read-only', undefined],
    [failed('', { code: 'NOD_GUEST_STORAGE_FULL' }), 'no-space', undefined],
    [failed('', { code: 'RUNTIME_DISK_SPACE' }), 'no-space', 'free-space'],
    [failed('Error processing tar file: invalid diffID for layer 3'), 'corrupt', undefined],
    [failed('open /etc/passwd: input/output error'), 'corrupt', undefined],
    [
      failed('Error response from daemon: unable to find user node: no matching entries in passwd'),
      'no-image',
      undefined,
    ],
    [
      failed('Error response from daemon: No such container: nod-workspace-1'),
      'not-found',
      undefined,
    ],
    [
      failed('Container deadbeef is restarting, wait until the container is running'),
      'restarting',
      undefined,
    ],
    [
      failed('OCI runtime exec failed: cannot setuid to unmapped uid 100000 in user namespace'),
      'user-unmapped',
      undefined,
    ],
    [
      failed('OCI runtime exec failed: unable to setup user: chown /dev/stdin: invalid argument'),
      'user-unmapped',
      undefined,
    ],
    [
      failed(
        'Cannot connect to the Docker daemon at unix:///x.sock. Is the docker daemon running?',
      ),
      'refused',
      undefined,
    ],
    [failed('FATAL: could not map memory: Cannot allocate memory'), 'out-of-memory', undefined],
    [Object.assign(new Error('starting'), { code: '57P03' }), 'restarting', undefined],
    [new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } }), 'network', undefined],
    [
      failed('E\0r\0r\0o\0r', { code: 'NOD_WSL_FAILED', wslCode: 'HCS_E_HYPERV_NOT_INSTALLED' }),
      'unknown',
      'virtualization',
    ],
    [failed('', { code: 'NOD_WSL_REQUIRED' }), 'unknown', 'install-wsl'],
    [failed('', { code: 'NOD_WSL_FAILED', wslCode: 'E_FAIL' }), 'unknown', 'install-wsl'],
    [failed('', { code: 'NOD_WSL_FAILED', wslCode: 'ERROR_TIMEOUT' }), 'timeout', undefined],
    [failed('', { wslCode: 'ERROR_SHARING_VIOLATION' }), 'permission', undefined],
    [
      failed('', { code: 'NOD_COMPUTER_STORAGE_FULL', wslCode: 'ERROR_DISK_FULL' }),
      'no-space',
      'choose-folder',
    ],
    [
      Object.assign(new Error('kvm', { cause: { code: 'EACCES' } }), {
        code: 'NOD_KVM_UNAVAILABLE',
      }),
      'permission',
      'allow-kvm',
    ],
    [failed('Synthetic output nobody has seen'), 'unknown', undefined],
  ]) {
    const wrapped = new Error('Synthetic wrapper', { cause: error });
    error.cause ??= wrapped;
    for (const value of [error, wrapped, new AggregateError([error])])
      assert.deepEqual([failureReason(value), ownerAction(value)], [reason, action], error.details);
  }
  assert.equal(failureReason(undefined), 'unknown');
});

test('state files survive damage and a file another program holds for a moment', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'nod-state-files-'));
  t.after(async () => {
    await chmod(root, 0o700);
    await rm(root, { recursive: true, force: true });
  });
  const path = join(root, 'state.json');
  assert.equal(await readState(path), undefined);
  await writeState(path, { version: 1 });
  assert.deepEqual(await readState(path, (value) => value.version === 1), { version: 1 });
  assert.equal(await readState(path, (value) => value.version === 2), null);
  for (const damaged of ['', '{', 'null', '\0'.repeat(32)]) {
    await writeFile(path, damaged);
    assert.equal(await readState(path), null);
  }
  const kept = await setAside(path);
  assert.equal(await readFile(kept, 'utf8'), '\0'.repeat(32));
  assert.equal(await setAside(path), undefined);
  if (process.platform === 'win32') return;
  await writeFile(path, 'synthetic');
  await chmod(root, 0o500);
  await assert.rejects(movePath(path, join(root, 'moved')), { code: 'EACCES' });
  const { platform } = process;
  Object.defineProperty(process, 'platform', { value: 'win32' });
  setTimeout(() => void chmod(root, 0o700), 50);
  await movePath(path, join(root, 'moved')).finally(() =>
    Object.defineProperty(process, 'platform', { value: platform }),
  );
  await removePath(join(root, 'moved'));
  assert.deepEqual(await readdir(root), [relative(root, kept)]);
});

test('Linux keeps the runtime cache in the XDG data directory', () => {
  const home = join(homedir(), '.local/share/nod/runtime');
  assert.equal(
    runtimeCacheDirectory('linux', { XDG_DATA_HOME: '/var/app/data' }),
    '/var/app/data/nod/runtime',
  );
  assert.equal(runtimeCacheDirectory('linux', { XDG_DATA_HOME: 'relative' }), home);
  assert.equal(runtimeCacheDirectory('linux', {}), home);
});

const syntheticVideoUrl =
  'https://github.com/user-attachments/assets/11111111-1111-4111-8111-111111111111';

test('server release helpers load without desktop build dependencies', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'nod-server-release-import-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const scripts = join(root, 'desktop', 'scripts');
  await mkdir(scripts, { recursive: true });
  for (const name of ['release-tools.mjs', 'runtime-inputs.mjs', 'runtime-build-lock.json'])
    await copyFile(new URL(`../scripts/${name}`, import.meta.url), join(scripts, name));
  await promisify(execFile)(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `await import(${JSON.stringify(pathToFileURL(join(scripts, 'release-tools.mjs')).href)})`,
    ],
    { cwd: root, env: { PATH: process.env.PATH } },
  );
});

test('speech distribution includes matching source and license and rejects changed archives', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'nod-speech-sources-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dependency = join(root, 'node_modules', '@spelling-creator', 'spellophone');
  await mkdir(dependency, { recursive: true });
  await mkdir(join(root, 'desktop', 'licenses'), { recursive: true });
  await writeFile(join(dependency, 'package.json'), JSON.stringify({ version: '0.2.1' }));
  await writeFile(join(dependency, 'LICENSE'), 'Synthetic license fixture');
  await writeFile(join(root, 'desktop', 'licenses', 'speech.md'), 'Synthetic source notice');
  const bytes = Buffer.from('Synthetic corresponding source archive');
  const archives = [
    {
      file: 'source.tar.gz',
      url: 'https://source.example.invalid/pinned-source',
      size: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    },
  ];
  const target = join(root, 'engine');
  const cacheDir = join(root, 'cache');
  let calls = 0;
  const download = async (url, options) => {
    calls++;
    assert.equal(url, archives[0].url);
    assert.equal(options.redirect, 'error');
    return new Response(bytes);
  };
  await copySpeechSources({ root, target, cacheDir, archives, fetch: download });
  const sources = join(target, 'licenses', 'speech');
  assert.deepEqual(await readFile(join(sources, 'source.tar.gz')), bytes);
  assert.equal(await readFile(join(sources, 'GPL-3.0.txt'), 'utf8'), 'Synthetic license fixture');
  assert.equal(await readFile(join(sources, 'NOTICE.md'), 'utf8'), 'Synthetic source notice');
  await copySpeechSources({ root, target, cacheDir, archives, fetch: download });
  assert.equal(calls, 1);
  await writeFile(join(cacheDir, 'source.tar.gz'), 'corrupt');
  await assert.rejects(
    copySpeechSources({
      root,
      target,
      cacheDir,
      archives,
      fetch: async () => new Response('corrupt'),
    }),
    /checksum mismatch/,
  );
  await assert.rejects(
    copySpeechSources({
      root,
      target,
      cacheDir,
      archives,
      fetch: async () => new Response(Buffer.alloc(200)),
    }),
    /too large/,
  );
  await writeFile(join(dependency, 'package.json'), JSON.stringify({ version: '9.0.0' }));
  await assert.rejects(
    copySpeechSources({ root, target, cacheDir, archives, fetch: download }),
    /do not match/,
  );
});

async function releaseRepository(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'nod-release-history-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_AUTHOR_NAME: 'Synthetic Release Test',
        GIT_AUTHOR_EMAIL: 'test@example.invalid',
        GIT_COMMITTER_NAME: 'Synthetic Release Test',
        GIT_COMMITTER_EMAIL: 'test@example.invalid',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  const commit = () => {
    git('add', '.');
    git('commit', '-m', 'Synthetic release change');
    return git('rev-parse', 'HEAD');
  };
  await mkdir(join(root, 'desktop'));
  const pkg = { name: 'synthetic-desktop', version: '0.1.0' };
  await Promise.all([
    writeFile(join(root, 'desktop/package.json'), JSON.stringify(pkg)),
    writeFile(join(root, 'desktop/pnpm-lock.yaml'), 'lockfileVersion: 9.0\n'),
    writeFile(join(root, 'desktop/CHANGELOG.md'), '# Desktop changes\n'),
    writeFile(join(root, 'desktop/main.mjs'), 'export const initial = true;\n'),
  ]);
  git('init', '--initial-branch=main');
  commit();
  return { root, git, commit };
}

async function serverReleaseFixture(t) {
  const f = await releaseRepository(t);
  const source = f.git('rev-parse', 'HEAD');
  const directory = join(f.root, 'bundles');
  await mkdir(directory);
  const pack = async (architecture, revision = source, contentsArchitecture = architecture) => {
    const name = `nod-server-linux-${architecture}`;
    await mkdir(join(f.root, name), { recursive: true });
    await writeFile(join(f.root, name, 'source-revision'), `${revision}\n`);
    await writeFile(join(f.root, name, 'architecture'), `${contentsArchitecture}\n`);
    const archive = `${name}-${source}.tar.gz`;
    await create({ cwd: f.root, file: join(directory, archive), gzip: true }, [name]);
    const checksum = createHash('sha256')
      .update(await readFile(join(directory, archive)))
      .digest('hex');
    await writeFile(join(directory, `${archive}.sha256`), `${checksum}  ${archive}\n`);
    return join(directory, archive);
  };
  await pack('amd64');
  await pack('arm64');
  const state = {
    private: true,
    refs: [],
    releases: [],
    writes: [],
    corruptUpload: false,
    occupiedDraft: false,
  };
  const prefix = 'repos/synthetic/nod';
  const request = (route, options = {}) => {
    if (options.method === 'POST') {
      state.writes.push({ route, ...options });
      if (route === `${prefix}/git/refs`) {
        const ref = { ref: options.body.ref, object: { type: 'commit', sha: options.body.sha } };
        if (state.refs.some((entry) => entry.ref === ref.ref)) throw new Error('Duplicate ref');
        state.refs.push(ref);
        return ref;
      }
      if (route === `${prefix}/releases`) {
        const release = {
          id: 1,
          ...options.body,
          assets: state.occupiedDraft ? [{ name: 'unexpected' }] : [],
        };
        state.releases.push(release);
        return release;
      }
      const target = new URL(route);
      assert.equal(target.origin, 'https://uploads.github.com');
      assert.equal(target.pathname, `/${prefix}/releases/1/assets`);
      const bytes = readFileSync(options.file);
      const asset = {
        name: target.searchParams.get('name'),
        size: bytes.length,
        digest: `sha256:${createHash('sha256')
          .update(state.corruptUpload ? Buffer.from('corrupt') : bytes)
          .digest('hex')}`,
        state: 'uploaded',
      };
      assert.equal(
        state.releases[0].assets.some((entry) => entry.name === asset.name),
        false,
      );
      state.releases[0].assets.push(asset);
      return asset;
    }
    if (route === prefix) return { private: state.private };
    if (route.startsWith(`${prefix}/git/matching-refs/`)) return state.refs;
    if (route === `${prefix}/releases?per_page=100`) return state.releases;
    if (route === `${prefix}/releases/1`) return state.releases[0];
    if (route.startsWith(`${prefix}/git/ref/`)) return state.refs[0];
    throw new Error(`Unexpected synthetic GitHub request: ${route}`);
  };
  const environment = {
    GITHUB_SHA: source,
    GITHUB_REPOSITORY: 'synthetic/nod',
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    GITHUB_REF: 'refs/heads/main',
    GITHUB_RUN_ID: '123',
    GITHUB_RUN_ATTEMPT: '1',
    NOD_DRAFT_RELEASE: 'true',
  };
  return {
    ...f,
    source,
    directory,
    state,
    pack,
    environment,
    draft: () => draftServerRelease({ root: f.root, directory, environment, request }),
  };
}

async function imageArchive(t, change = () => {}) {
  const root = await mkdtemp(join(tmpdir(), 'nod-image-archive-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const contents = join(root, 'contents');
  await mkdir(join(contents, 'blobs', 'sha256'), { recursive: true });
  const blobs = new Map();
  const add = (value) => {
    const bytes = Buffer.from(JSON.stringify(value));
    const digest = `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
    blobs.set(digest, bytes);
    return { digest, size: bytes.length };
  };
  const revision = 'a'.repeat(40);
  const architecture = 'arm64';
  const manifest = [];
  const index = { schemaVersion: 2, manifests: [] };
  const expected = [];
  for (const service of ['server', 'browser']) {
    const reference = `nod-${service}:bundle-synthetic`;
    const config = add({
      architecture,
      os: 'linux',
      config: {
        Env: [`SERVICE=${service}`],
        Labels: { 'org.opencontainers.image.revision': revision },
      },
      rootfs: { type: 'layers', diff_ids: [] },
    });
    const image = add({ schemaVersion: 2, config, layers: [] });
    const target = service === 'server' ? add({ schemaVersion: 2, manifests: [image] }) : image;
    manifest.push({
      Config: `blobs/sha256/${config.digest.slice(7)}`,
      RepoTags: [reference],
      Layers: [],
    });
    index.manifests.push({
      ...target,
      annotations: { 'io.containerd.image.name': `docker.io/library/${reference}` },
    });
    expected.push({ reference, config: config.digest, target: target.digest });
  }
  change({ blobs, manifest, index });
  for (const [digest, bytes] of blobs)
    await writeFile(join(contents, 'blobs', 'sha256', digest.slice(7)), bytes);
  await writeFile(join(contents, 'manifest.json'), JSON.stringify(manifest));
  await writeFile(join(contents, 'index.json'), JSON.stringify(index));
  const archive = join(root, 'images.tar.gz');
  await create({ cwd: contents, file: archive, gzip: true }, [
    'blobs',
    'index.json',
    'manifest.json',
  ]);
  return {
    file: archive,
    expected,
    read: (options = {}) =>
      imageIdentities(
        archive,
        expected.map(({ reference }) => reference),
        {
          architecture,
          revision,
          ...options,
        },
      ),
  };
}

test('server bundle binds classic and containerd identities to the same archived image', async (t) => {
  const archive = await imageArchive(t);
  assert.deepEqual(await archive.read(), archive.expected);
  await assert.rejects(archive.read({ architecture: 'amd64' }), /platform, source or reference/);
  await assert.rejects(archive.read({ revision: 'b'.repeat(40) }), /platform, source or reference/);
});

test('server bundle rejects image substitution and corrupt archive identity metadata', async (t) => {
  const substitution = await imageArchive(t, ({ index }) => {
    index.manifests[0].digest = index.manifests[1].digest;
  });
  await assert.rejects(substitution.read(), /platform, source or reference/);
  const corrupt = await imageArchive(t, ({ blobs, index }) => {
    blobs.set(index.manifests[0].digest, Buffer.from('{}'));
  });
  await assert.rejects(corrupt.read(), /content digest/);
  const duplicate = await imageArchive(t, ({ manifest }) => {
    manifest.push(manifest[0]);
  });
  await assert.rejects(duplicate.read(), /exactly once/);
  const damaged = await imageArchive(t);
  const bytes = await readFile(damaged.file);
  await writeFile(damaged.file, bytes.subarray(0, -8));
  await assert.rejects(damaged.read(), { code: 'Z_BUF_ERROR' });
});

test('server release refuses unapproved, public, branch and source-mismatched uploads', async (t) => {
  const f = await serverReleaseFixture(t);
  for (const [key, value] of [
    ['NOD_DRAFT_RELEASE', 'false'],
    ['GITHUB_EVENT_NAME', 'pull_request'],
    ['GITHUB_REF', 'refs/heads/feature'],
    ['GITHUB_SHA', 'a'.repeat(40)],
  ]) {
    const saved = f.environment[key];
    f.environment[key] = value;
    await assert.rejects(f.draft());
    f.environment[key] = saved;
  }
  f.state.private = false;
  await assert.rejects(f.draft(), /private source repository/);
  assert.deepEqual(f.state.writes, []);
});

test('server release refuses corrupt, relabelled and incomplete native bundles before writing', async (t) => {
  const f = await serverReleaseFixture(t);
  const archive = await f.pack('arm64');
  await writeFile(archive, 'corrupted archive');
  await assert.rejects(f.draft(), /checksum/);
  await f.pack('arm64', 'a'.repeat(40));
  await assert.rejects(f.draft(), /tested source and architecture/);
  await f.pack('arm64', f.source, 'amd64');
  await assert.rejects(f.draft(), /tested source and architecture/);
  await rm(archive);
  await assert.rejects(f.draft(), { code: 'ENOENT' });
  assert.deepEqual(f.state.writes, []);
});

test('server release preserves existing tags, published releases and unfinished drafts', async (t) => {
  const f = await serverReleaseFixture(t);
  const tag = `server-${f.source}`;
  for (const source of [f.source, 'a'.repeat(40)]) {
    f.state.refs = [{ ref: `refs/tags/${tag}`, object: { type: 'commit', sha: source } }];
    await assert.rejects(f.draft(), /already exists/);
  }
  f.state.refs = [];
  for (const draft of [true, false]) {
    f.state.releases = [
      { id: 1, tag_name: tag, target_commitish: f.source, draft, assets: [{ name: 'existing' }] },
    ];
    await assert.rejects(f.draft(), /already exists/);
  }
  assert.deepEqual(f.state.writes, []);
});

test('server release rejects conflicting or corrupt uploaded assets and never publishes', async (t) => {
  const occupied = await serverReleaseFixture(t);
  occupied.state.occupiedDraft = true;
  await assert.rejects(occupied.draft(), /already contains assets/);
  assert.equal(occupied.state.writes.length, 2);
  const corrupt = await serverReleaseFixture(t);
  corrupt.state.corruptUpload = true;
  await assert.rejects(corrupt.draft(), /uploaded release asset/);
  assert.equal(corrupt.state.releases[0].draft, true);
  assert.equal(corrupt.state.releases[0].assets.length, 1);
  const valid = await serverReleaseFixture(t);
  await valid.draft();
  assert.equal(valid.state.releases[0].draft, true);
  assert.equal(valid.state.releases[0].target_commitish, valid.source);
  assert.equal(valid.state.refs[0].object.sha, valid.source);
  assert.equal(valid.state.releases[0].assets.length, 4);
  const writes = valid.state.writes.length;
  await assert.rejects(valid.draft(), /already exists/);
  assert.equal(valid.state.writes.length, writes);
});

test('release gate rejects malformed metadata, uncommitted notes and source drift', async (t) => {
  const f = await releaseRepository(t);
  await assert.rejects(
    promisify(execFile)(
      process.execPath,
      [
        fileURLToPath(
          new URL('../../.github/scripts/prepare-desktop-release.mjs', import.meta.url),
        ),
      ],
      {
        cwd: f.root,
        env: { PATH: `${dirname(process.execPath)}:/usr/bin:/bin` },
      },
    ),
    { code: 1, stderr: /release highlights/i },
  );
  await assert.rejects(prepareRelease(f.root, '0.1.0-alpha'));
  for (const highlights of ['', '   ', 'x'.repeat(8193), null])
    await assert.rejects(prepareRelease(f.root, '0.1.0', highlights), /release highlights/);
  await prepareRelease(f.root, '0.1.0', '## Synthetic update\n\nUpdates now finish correctly.');
  await attachReleaseVideo(f.root, syntheticVideoUrl);
  const prepared = f.commit();
  const notes = join(f.root, 'desktop/CHANGELOG.md');
  await writeFile(notes, '# Replaced notes\n');
  await assert.rejects(checkRelease(f.root, '0.1.0'));
  f.commit();
  await assert.rejects(checkRelease(f.root, '0.1.0'));
  f.git('reset', '--hard', prepared);
  const manifestPath = join(f.root, 'desktop/release.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  await writeFile(manifestPath, JSON.stringify({ ...manifest, version: '9.9.9' }));
  f.commit();
  await assert.rejects(checkRelease(f.root, '0.1.0'));
  f.git('reset', '--hard', prepared);
  await writeFile(join(f.root, 'desktop/main.mjs'), 'export const late = true;\n');
  f.commit();
  await assert.rejects(checkRelease(f.root, '0.1.0'));
});

test('a version prepared but never published can be prepared again', async (t) => {
  const f = await releaseRepository(t);
  const highlights = '## Synthetic update\n\nUpdates now finish correctly.';
  await prepareRelease(f.root, '0.1.0', highlights);
  f.commit();
  f.git('tag', 'nod-v0.1.0');
  for (const failed of ['0.1.1', '0.1.2']) {
    await writeFile(join(f.root, 'desktop/main.mjs'), `export const attempt = '${failed}';\n`);
    f.commit();
    await prepareRelease(f.root, failed, highlights);
    f.commit();
  }
  await writeFile(join(f.root, 'desktop/main.mjs'), 'export const fixed = true;\n');
  f.commit();
  const manifest = await prepareRelease(f.root, '', highlights);
  assert.equal(manifest.version, '0.1.1');
  f.commit();
  await checkRelease(f.root, '0.1.1');
  const changelog = await readFile(join(f.root, 'desktop/CHANGELOG.md'), 'utf8');
  assert.deepEqual(changelog.match(/^## \S+ - /gm), ['## 0.1.1 - ', '## 0.1.0 - ']);
  await assert.rejects(prepareRelease(f.root, '0.1.0', highlights), /already exists/);
});

test('release videos are optional and attached videos stay bound to the reviewed release', async (t) => {
  const f = await releaseRepository(t);
  const highlights = '## Fewer interruptions\n\nUpdates now finish correctly.';
  await prepareRelease(f.root, '0.1.0', highlights);
  f.commit();
  const withoutVideo = await checkRelease(f.root, '0.1.0');
  assert(publicReleaseNotes(withoutVideo, withoutVideo.notes).startsWith(highlights + '\n\n'));
  const manifestPath = join(f.root, 'desktop/release.json');
  const pending = await readFile(manifestPath, 'utf8');
  for (const url of [
    'http://github.com/user-attachments/assets/11111111-1111-4111-8111-111111111111',
    'https://github.com/owner/repo/releases/download/nod-v0.1.0/video.mp4',
    syntheticVideoUrl + '?token=synthetic',
    syntheticVideoUrl + '\nUnreviewed text',
    syntheticVideoUrl.replace('github.com', 'user:password@github.com'),
  ]) {
    await assert.rejects(attachReleaseVideo(f.root, url), /GitHub attachment URL/);
    assert.equal(await readFile(manifestPath, 'utf8'), pending);
  }
  const script = fileURLToPath(
    new URL('../../.github/scripts/prepare-desktop-release.mjs', import.meta.url),
  );
  await promisify(execFile)(process.execPath, [script, '--video', syntheticVideoUrl], {
    cwd: f.root,
  });
  await assert.rejects(checkRelease(f.root, '0.1.0'), /Commit desktop\/release.json/);
  f.commit();
  const release = await checkRelease(f.root, '0.1.0');
  const notes = publicReleaseNotes(release, release.notes);
  assert(notes.startsWith(`${syntheticVideoUrl}\n\n${highlights}\n\n`));
  for (const changed of [
    { version: '0.1.1' },
    { source: '0'.repeat(40) },
    { highlights: highlights + '\nAnother fix.' },
  ])
    assert.throws(() => releaseVideo({ ...release, ...changed }), /does not match/);
  const legacy = { ...release };
  delete legacy.video;
  await writeFile(
    manifestPath,
    JSON.stringify(legacy, (key, value) => (key === 'notes' ? undefined : value)),
  );
  f.commit();
  await promisify(execFile)(process.execPath, [script, '--check'], { cwd: f.root });
  f.git('tag', 'nod-v0.1.0');
  await writeFile(join(f.root, 'desktop/main.mjs'), 'export const improved = true;\n');
  f.commit();
  const next = await prepareRelease(f.root, '0.1.1', highlights);
  assert.equal(next.video, null);
});

test('release publication requires the exact merge of an owned release PR', () => {
  const source = 'a'.repeat(40);
  const repository = 'synthetic/nod';
  const pull = {
    merged_at: '2026-10-09T10:00:00Z',
    merge_commit_sha: source,
    base: { ref: 'main', repo: { full_name: repository } },
    head: { ref: 'release/desktop', repo: { full_name: repository } },
  };
  assert.equal(isReleaseMerge(pull, source, repository), true);
  for (const candidate of [
    { ...pull, merged_at: null },
    { ...pull, merge_commit_sha: 'b'.repeat(40) },
    { ...pull, head: { ...pull.head, ref: 'feature' } },
    { ...pull, head: { ...pull.head, repo: { full_name: 'foreign/nod' } } },
    { ...pull, base: { ...pull.base, ref: 'feature' } },
    { ...pull, base: { ...pull.base, repo: { full_name: 'foreign/nod' } } },
  ])
    assert.equal(isReleaseMerge(candidate, source, repository), false);
});

test('automatic patches release unchanged source and bind generated notes across midnight', async (t) => {
  const f = await releaseRepository(t);
  await prepareRelease(f.root, '0.1.0');
  const source = f.commit();
  f.git('tag', 'nod-v0.1.0');
  const releases = [{ tag_name: 'nod-v0.1.0', draft: false }];
  const highlights = '## Synthetic update\n\nTry the updated installer.';
  const plan = automaticRelease(f.root, releases, 'synthetic/nod', highlights);
  plan.video = { url: syntheticVideoUrl, releaseSha256: releaseVideoDigest(plan) };
  assert.equal(plan.version, '0.1.1');
  assert.equal(plan.source, source);
  assert.equal(plan.previousTag, 'nod-v0.1.0');
  assert.equal(plan.highlights, highlights);
  assert.equal(f.git('status', '--porcelain'), '');
  const path = join(f.root, 'release-plan.json');
  const bytes = JSON.stringify(plan);
  const digest = createHash('sha256').update(bytes).digest('hex');
  await writeFile(path, bytes);
  assert.deepEqual(await checkReleasePlan(f.root, plan.version, path, digest), plan);
  const legacy = { ...plan };
  delete legacy.highlights;
  delete legacy.video;
  const legacyBytes = JSON.stringify(legacy);
  await writeFile(path, legacyBytes);
  assert.deepEqual(
    await checkReleasePlan(
      f.root,
      plan.version,
      path,
      createHash('sha256').update(legacyBytes).digest('hex'),
    ),
    legacy,
  );
  await writeFile(path, bytes);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 24 * 60 * 60 * 1000 });
  assert.deepEqual(await checkReleasePlan(f.root, plan.version, path, digest), plan);
  const nextDay = automaticRelease(f.root, releases, 'synthetic/nod');
  assert.notEqual(nextDay.date, plan.date);
  t.mock.timers.reset();
  const tampered = JSON.stringify({ ...plan, notes: plan.notes + '\nAltered release.\n' });
  await writeFile(path, tampered);
  await assert.rejects(checkReleasePlan(f.root, plan.version, path, digest));
  await assert.rejects(
    checkReleasePlan(
      f.root,
      plan.version,
      path,
      createHash('sha256').update(tampered).digest('hex'),
    ),
  );
  await writeFile(path, bytes);
  await writeFile(join(f.root, 'desktop/main.mjs'), 'export const dirty = true;\n');
  await assert.rejects(checkReleasePlan(f.root, plan.version, path, digest));
  f.git('add', 'desktop/main.mjs');
  f.git('commit', '-m', 'Synthetic late change');
  await assert.rejects(checkReleasePlan(f.root, plan.version, path, digest));
});

test('automatic patches resume the matching draft and never reuse an occupied or published version', async (t) => {
  const f = await releaseRepository(t);
  await prepareRelease(f.root, '0.1.0');
  f.commit();
  f.git('tag', 'nod-v0.1.0');
  await writeFile(join(f.root, 'desktop/main.mjs'), 'export const updated = true;\n');
  const source = f.commit();
  const published = { tag_name: 'nod-v0.1.0', draft: false };
  const pending = {
    tag_name: 'nod-v0.1.1',
    draft: true,
    target_commitish: source,
    body: `Source: https://github.com/synthetic/nod/commit/${source}`,
  };
  assert.equal(automaticRelease(f.root, [published, pending], 'synthetic/nod').version, '0.1.1');
  assert.throws(() =>
    automaticRelease(f.root, [published, { ...pending, body: 'Unrelated draft' }], 'synthetic/nod'),
  );
  const stale = { ...pending, target_commitish: '0'.repeat(40) };
  assert.equal(automaticRelease(f.root, [published, stale], 'synthetic/nod').version, '0.1.2');
  f.git('tag', 'nod-v0.1.2');
  assert.equal(automaticRelease(f.root, [published, stale], 'synthetic/nod').version, '0.1.3');
  f.git('tag', 'nod-v0.1.1');
  assert.equal(
    automaticRelease(f.root, [published, { ...pending, draft: false }], 'synthetic/nod').version,
    '0.1.3',
  );
  assert.throws(() =>
    automaticRelease(f.root, [{ tag_name: 'nod-v9.0.0', draft: false }], 'synthetic/nod'),
  );
});

test('release recovery binds normal and automatic builds to their original run and refresh', async (t) => {
  for (const [automatic, legacy] of [
    [false, false],
    [true, false],
    [false, true],
    [true, true],
  ])
    await t.test(
      `${automatic ? 'automatic private release' : 'normal public release'}${legacy ? ' without video metadata' : ''}`,
      async (scope) => {
        const f = await releaseRepository(scope);
        const highlights = '## Synthetic fixes\n\nUpdates now finish correctly.';
        await prepareRelease(f.root, '0.1.0', highlights);
        if (legacy) {
          const path = join(f.root, 'desktop/release.json');
          const manifest = JSON.parse(await readFile(path, 'utf8'));
          delete manifest.video;
          delete manifest.highlights;
          await writeFile(path, JSON.stringify(manifest));
        } else await attachReleaseVideo(f.root, syntheticVideoUrl);
        let source = f.commit();
        let version = '0.1.0';
        let planBytes;
        if (automatic) {
          f.git('tag', 'nod-v0.1.0');
          await writeFile(join(f.root, 'desktop/main.mjs'), 'export const next = true;\n');
          source = f.commit();
          version = '0.1.1';
          const plan = automaticRelease(
            f.root,
            [{ tag_name: 'nod-v0.1.0', draft: false }],
            'synthetic/nod',
            legacy ? undefined : highlights,
          );
          if (legacy) delete plan.video;
          else plan.video = { url: syntheticVideoUrl, releaseSha256: releaseVideoDigest(plan) };
          planBytes = Buffer.from(JSON.stringify(plan) + '\n');
        }
        const artifacts = join(f.root, '.local/desktop-release-artifacts');
        const updateSourceUrl = automatic
          ? 'https://internal.example.invalid/webhook/nod/desktop'
          : '';
        const runtimeReused = { arm64: automatic, x64: automatic };
        const contextSource = join(f.root, '.local/desktop-release-context.json');
        await promisify(execFile)(
          process.execPath,
          [
            fileURLToPath(
              new URL('../../.github/scripts/desktop-release-recovery.mjs', import.meta.url),
            ),
            'create',
          ],
          {
            cwd: f.root,
            env: {
              PATH: process.env.PATH,
              GITHUB_REPOSITORY: 'synthetic/nod',
              GITHUB_RUN_ID: '456',
              GITHUB_RUN_ATTEMPT: '2',
              NOD_CONTEXT_SOURCE: source,
              NOD_CONTEXT_VERSION: version,
              NOD_CONTEXT_RUNTIME_REFRESH: '2026-11-02',
              NOD_CONTEXT_MAC_MATRIX: JSON.stringify({
                include: ['arm64', 'x64'].map((arch) => ({
                  arch,
                  runtime_reused: String(runtimeReused[arch]),
                })),
              }),
              NOD_CONTEXT_PLAN_SHA256: planBytes
                ? createHash('sha256').update(planBytes).digest('hex')
                : '',
              NOD_CONTEXT_UPDATE_SOURCE_URL: updateSourceUrl,
              NOD_CONTEXT_PRIVATE: String(automatic),
            },
          },
        );
        const context = recoveryContext(JSON.parse(await readFile(contextSource, 'utf8')));
        const contextPath = join(artifacts, 'desktop-release-context/desktop-release-context.json');
        await mkdir(dirname(contextPath), { recursive: true });
        await copyFile(contextSource, contextPath);
        if (planBytes) {
          const planPath = join(artifacts, 'desktop-release-plan/desktop-release-plan.json');
          await mkdir(dirname(planPath), { recursive: true });
          await writeFile(planPath, planBytes);
        }
        const manifests = [
          ['arm64/release.json', 'darwin-arm64'],
          ['x64/release.json', 'darwin-x64'],
          ['win32-x64/release-win32-x64.json', 'win32-x64'],
          ['linux-x64/release-linux-x64.json', 'linux-x64'],
        ];
        for (const [file, platform] of manifests) {
          const path = join(f.root, 'dist/desktop', file);
          await mkdir(dirname(path), { recursive: true });
          await writeFile(
            path,
            JSON.stringify({
              platform,
              version,
              source,
              ...(updateSourceUrl ? { updateSourceUrl } : {}),
            }),
          );
          if (platform.startsWith('darwin-'))
            await writeFile(
              join(dirname(path), 'runtime-release.json'),
              JSON.stringify({ releaseTag: automatic ? 'nod-v0.1.0' : `nod-v${version}` }),
            );
        }
        const expected = {
          repository: 'synthetic/nod',
          runId: '456',
          runAttempt: '2',
          source,
          privateRepository: automatic,
        };
        const publisher = {
          name: 'Verify uploaded assets and prepare the release',
          conclusion: 'failure',
        };
        const jobs = [
          'Check release prerequisites',
          'Check arm64 Mac updates',
          'Check x64 Mac updates',
          'Package the arm64 Mac app',
          'Package the x64 Mac app',
          'Build the Windows runtime',
          'Check Windows updates',
          'Package and check the Windows installer',
          'Package and check Linux Flatpak / Linux x64 Flatpak',
        ].map((name) => ({ name, conclusion: 'success' }));
        if (!automatic)
          for (const arch of ['arm64', 'x64'])
            jobs.push({ name: `Build ${arch} Mac runtime images`, conclusion: 'success' });
        jobs.push(publisher);
        const getAttemptJobs = async (attempt) => {
          if (attempt === '2') return jobs;
          if (attempt === '3') return [publisher];
          throw new Error('Unexpected run attempt.');
        };
        const recover = (selected = expected, getJobs = getAttemptJobs) =>
          bindRecovery({ root: f.root, artifacts, expected: selected, getAttemptJobs: getJobs });
        scope.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-16T12:00:00Z') });
        const environment = await recover();
        assert.equal(environment.NOD_RELEASE_SOURCE, source);
        assert.equal(environment.NOD_RELEASE_VERSION, version);
        assert.equal(environment.NOD_DESKTOP_UPDATE_SOURCE_URL, updateSourceUrl);
        assert.equal(environment.NOD_RUNTIME_REFRESH, '2026-11-02');
        assert.equal(environment.NOD_RELEASE_PLAN_SHA256, context.metadataSha256 || undefined);
        assert.equal(
          environment.NOD_RELEASE_PLAN,
          automatic ? '.local/desktop-release-plan.json' : undefined,
        );
        if (automatic)
          assert.deepEqual(await readFile(join(f.root, environment.NOD_RELEASE_PLAN)), planBytes);
        const rerun = await recover({ ...expected, runAttempt: '3' });
        assert.equal(rerun.NOD_RUNTIME_REFRESH, '2026-11-02');
        await assert.rejects(recover({ ...expected, runAttempt: '1' }), /selected build run/);
        await assert.rejects(recover({ ...expected, runId: '457' }), /selected build run/);
        if (!automatic)
          await assert.rejects(
            recover({ ...expected, runAttempt: '3' }, async (attempt) =>
              attempt === '3'
                ? [publisher, { name: 'Build arm64 Mac runtime images', conclusion: 'skipped' }]
                : jobs,
            ),
            /arm64 runtime image/,
          );
        await assert.rejects(
          recover({ ...expected, runAttempt: '3' }, async (attempt) =>
            attempt === '3'
              ? [publisher, { name: 'Future verification', conclusion: 'failure' }]
              : jobs,
          ),
          /unexpected unsuccessful job/,
        );
        if (automatic) {
          await recover({ ...expected, runAttempt: '3' }, async (attempt) =>
            attempt === '3'
              ? [
                  publisher,
                  {
                    name: 'Build ${{ matrix.arch }} Mac runtime images',
                    conclusion: 'skipped',
                  },
                ]
              : jobs,
          );
          await assert.rejects(
            recover({ ...expected, privateRepository: false }),
            /visibility changed/,
          );
          await writeFile(
            join(artifacts, 'desktop-release-plan/desktop-release-plan.json'),
            Buffer.from('Changed release plan'),
          );
          await assert.rejects(recover(), /checksum/);
        } else {
          const path = join(f.root, 'dist/desktop/x64/release.json');
          await writeFile(
            path,
            JSON.stringify({
              platform: 'darwin-x64',
              version,
              source,
              updateSourceUrl: 'https://other.example.invalid',
            }),
          );
          await assert.rejects(recover(), /darwin-x64 release/);
        }
        scope.mock.timers.reset();
      },
    );
});

test('signing discovery preserves native bundles and skips symlinks under a low file limit', async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'nod-signing-discovery-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const application = join(root, 'Synthetic.app');
  const framework = join(application, 'Contents/Frameworks/Synthetic.framework');
  const helper = join(application, 'Contents/Helpers/Synthetic Helper.app');
  const native = [join(framework, 'Versions/A/Synthetic'), join(helper, 'Contents/MacOS/helper')];
  for (const file of native) {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, Buffer.from([0xcf, 0xfa, 0xed, 0xfe, 0, 0, 0, 0]));
  }
  for (let directory = 0; directory < 8; directory++) {
    const path = join(application, 'Contents/Resources/dependencies', String(directory));
    await mkdir(path, { recursive: true });
    for (let file = 0; file < 256; file++)
      await writeFile(join(path, `${file}.js`), 'export const synthetic = true;\n');
  }
  const outside = join(root, 'outside');
  await mkdir(outside);
  const sentinel = join(outside, 'untouched.cstemp');
  await writeFile(sentinel, Buffer.from([0xcf, 0xfa, 0xed, 0xfe, 0]));
  await symlink(outside, join(application, 'outside'));
  await symlink(application, join(application, 'cycle'));
  await symlink(native[0], join(framework, 'Synthetic'));
  const stale = join(application, 'stale.cstemp');
  await writeFile(stale, 'Synthetic stale signing file');
  const utility = pathToFileURL(
    join(dirname(fileURLToPath(import.meta.resolve('@electron/osx-sign'))), 'util.js'),
  ).href;
  const script = `import { walk } from ${JSON.stringify(utility)};
process.stdout.write(JSON.stringify(await walk(process.argv[1])));`;
  const { stdout } = await promisify(execFile)(
    '/bin/sh',
    [
      '-c',
      'ulimit -n 256\nexec "$@"',
      'nod-signing-discovery',
      process.execPath,
      '--input-type=module',
      '-e',
      script,
      application,
    ],
    { env: { PATH: process.env.PATH }, timeout: 30_000 },
  );
  const paths = JSON.parse(stdout);
  assert.deepEqual([...paths].sort(), [...native, framework, helper].sort());
  assert(paths.indexOf(native[0]) < paths.indexOf(framework));
  assert(paths.indexOf(native[1]) < paths.indexOf(helper));
  assert.equal((await readFile(sentinel)).length, 5);
  await assert.rejects(stat(stale), { code: 'ENOENT' });
});

test(
  'disk image checks reject a valid signed app without an attached Apple ticket',
  {
    skip: process.platform !== 'darwin',
  },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'nod-disk-fixture-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const contents = join(root, 'source', 'Synthetic.app', 'Contents');
    await mkdir(join(contents, 'MacOS'), { recursive: true });
    await copyFile('/usr/bin/true', join(contents, 'MacOS', 'synthetic'));
    await writeFile(
      join(contents, 'Info.plist'),
      `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>invalid.example.nod-disk-fixture</string>
<key>CFBundleExecutable</key><string>synthetic</string>
<key>CFBundlePackageType</key><string>APPL</string>
</dict></plist>`,
    );
    await run('/usr/bin/codesign', ['--force', '--sign', '-', dirname(contents)]);
    const image = join(root, 'synthetic.dmg');
    await run('/usr/bin/hdiutil', [
      'create',
      '-srcfolder',
      join(root, 'source'),
      '-format',
      'UDZO',
      image,
    ]);
    await assert.rejects(verifyDiskImage(image, 'Synthetic'), (error) => {
      assert.match(error.diagnostic, /does not have a ticket stapled/);
      return true;
    });
  },
);

async function releaseFixture(
  t,
  {
    isPublic = false,
    developerId = isPublic,
    publish = false,
    plan = false,
    runtimeRepository = 'synthetic/nod',
    diskName = 'nod-arm64.dmg',
    updateSourceUrl,
    automatic = false,
    highlights = '## Synthetic update\n\nTry the updated installer.',
    legacy = false,
    video = true,
  } = {},
) {
  const f = await releaseRepository(t);
  const root = f.root;
  const scripts = join(root, '.github/scripts');
  const provenance = join(root, '.local/fixture.sigstore.json');
  await mkdir(dirname(provenance), { recursive: true });
  await writeFile(provenance, 'Synthetic signature bundle');
  await mkdir(scripts, { recursive: true });
  await copyFile(
    fileURLToPath(new URL('../../.github/scripts/prepare-desktop-release.mjs', import.meta.url)),
    join(scripts, 'prepare-desktop-release.mjs'),
  );
  await mkdir(join(root, 'deployment/n8n'), { recursive: true });
  await writeFile(join(root, 'deployment/n8n/install.sh'), 'exit 0\n');
  await writeFile(join(root, 'deployment/n8n/install.ps1'), 'Write-Output "Synthetic"\n');
  if (plan) {
    const { runtimeInputs } = await import('../scripts/runtime-inputs.mjs');
    const input = await runtimeInputs();
    const windows = await runtimeInputs('win32-x64');
    const repository = fileURLToPath(new URL('../../', import.meta.url));
    for (const path of new Set([
      ...[...input.inputs, ...windows.inputs].filter(
        (path) => !path.includes(':') && !path.startsWith('@') && !path.startsWith('signing.'),
      ),
      'package.json',
      'pnpm-lock.yaml',
      'desktop/package.json',
      'desktop/pnpm-lock.yaml',
      'desktop/scripts/runtime-inputs.mjs',
    ])) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await copyFile(join(repository, path), join(root, path));
    }
    for (const path of ['desktop/package.json']) {
      const file = join(root, path);
      const value = JSON.parse(await readFile(file, 'utf8'));
      value.version = '0.1.0';
      if (value.packages) value.packages[''].version = '0.1.0';
      await writeFile(file, JSON.stringify(value));
    }
  }
  f.commit();
  await prepareRelease(root, '0.1.0', highlights);
  if (legacy) {
    const manifestPath = join(root, 'desktop/release.json');
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    delete manifest.video;
    delete manifest.highlights;
    await writeFile(manifestPath, JSON.stringify(manifest));
  } else if (video) await attachReleaseVideo(root, syntheticVideoUrl);
  let source = f.commit();
  const baseline = source;
  if (automatic) {
    f.git('tag', 'nod-v0.1.0');
    await writeFile(join(root, 'desktop/main.mjs'), 'export const next = true;\n');
    source = f.commit();
  }
  const assets = join(root, '.local/desktop-runtime-release');
  const output = join(root, 'dist/desktop');
  const bin = join(root, 'bin');
  await Promise.all([
    mkdir(assets, { recursive: true }),
    mkdir(output, { recursive: true }),
    mkdir(bin),
  ]);
  await writeFile(join(bin, 'package.json'), '{"type":"commonjs"}');
  const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
  const archive = Buffer.from('Synthetic runtime archive');
  const certificate = Buffer.from('Synthetic public certificate');
  const signingEnv = {
    NOD_DESKTOP_TARGET: 'darwin-arm64',
    NOD_SIGNING_MODE: developerId ? 'developer-id' : 'self-signed',
    NOD_SIGNING_IDENTITY: 'Synthetic Nod Signing',
    NOD_SIGNING_CERTIFICATE_SHA256: digest(certificate),
  };
  const fingerprint = plan
    ? JSON.parse(
        (
          await promisify(execFile)(
            process.execPath,
            [join(root, 'desktop/scripts/runtime-inputs.mjs')],
            { env: signingEnv },
          )
        ).stdout,
      ).fingerprint
    : digest('Synthetic runtime inputs');
  const runtimeTag = `runtime-darwin-arm64-${fingerprint}`;
  const version = automatic ? '0.1.1' : '0.1.0';
  const appTag = `nod-v${version}`;
  const name = `nod-Runtime-darwin-arm64-${digest('Synthetic runtime files').slice(0, 12)}.tar.gz`;
  const release = {
    version: 1,
    platform: 'darwin-arm64',
    releaseTag: appTag,
    fingerprint,
    id: digest('Synthetic runtime files'),
    source,
    minimumSystemVersion: '14.0',
    archive: { file: name, bytes: archive.length, sha256: digest(archive) },
    signing: {
      mode: developerId ? 'developer-id' : 'self-signed',
      certificateSha256: digest(certificate),
      ...(developerId ? { teamId: 'SYNTHETIC1' } : {}),
    },
    ...(developerId
      ? { notarization: { status: 'Accepted', id: '12345678-1234-1234-1234-123456789abc' } }
      : {}),
    ...(isPublic && publish
      ? { url: `https://github.com/synthetic/nod/releases/download/${appTag}/${name}` }
      : {}),
  };
  const disk = Buffer.from('Synthetic signed disk image');
  const update = Buffer.from('Synthetic signed application ZIP');
  const updateName = 'nod-arm64.zip';
  const feed = {
    url: `https://github.com/synthetic/nod/releases/download/${appTag}/${updateName}`,
    name: `Nod ${version}`,
    pub_date: '2026-10-04T12:00:00Z',
  };
  const metadata = {
    platform: 'darwin-arm64',
    version,
    source,
    ...(updateSourceUrl ? { updateSourceUrl } : {}),
    signing: release.signing,
    notarized: developerId,
    runtime: { fingerprint, id: release.id, archive: release.archive },
    disk: { file: diskName, bytes: disk.length, sha256: digest(disk) },
    update: { file: updateName, bytes: update.length, sha256: digest(update) },
  };
  await Promise.all([
    writeFile(join(assets, name), archive),
    writeFile(join(assets, 'runtime-release.json'), JSON.stringify(release)),
    writeFile(join(assets, 'SHA256SUMS'), `${digest(archive)}  ${name}\n`),
    writeFile(join(assets, 'signing.cer'), certificate),
    writeFile(join(output, diskName), disk),
    writeFile(join(output, updateName), update),
    writeFile(join(output, 'update.json'), JSON.stringify(feed)),
    writeFile(join(output, 'release.json'), JSON.stringify(metadata)),
    writeFile(join(output, 'runtime-release.json'), JSON.stringify(release)),
    writeFile(
      join(output, 'SHA256SUMS'),
      `${digest(disk)}  ${diskName}\n${digest(update)}  ${updateName}\n`,
    ),
    writeFile(join(output, 'signing.cer'), certificate),
  ]);
  await mkdir(join(assets, 'arm64'), { recursive: true });
  await copyFile(join(assets, name), join(assets, 'arm64', name));
  const statePath = join(root, 'github.json');
  const readState = async () => JSON.parse(await readFile(statePath, 'utf8'));
  const writeState = (state) => writeFile(statePath, JSON.stringify(state));
  await writeState({
    private: !isPublic,
    runtimeRepository,
    releases: automatic
      ? {
          'nod-v0.1.0': {
            id: 100,
            tag_name: 'nod-v0.1.0',
            target_commitish: baseline,
            draft: false,
            assets: [],
          },
        }
      : {},
    created: 0,
    calls: [],
    contents: {},
    runs: [
      {
        head_sha: source,
        head_branch: 'main',
        head_repository: { full_name: 'synthetic/nod' },
        event: 'push',
        conclusion: 'success',
      },
    ],
  });
  await writeFile(
    join(bin, 'gh'),
    `#!${process.execPath}\n` +
      String.raw`const { readFileSync, writeFileSync, mkdirSync } = require('node:fs');
const { basename, join } = require('node:path');
const { createHash } = require('node:crypto');
const file = process.env.FIXTURE_STATE;
const state = JSON.parse(readFileSync(file, 'utf8'));
const args = process.argv.slice(2);
state.calls.push(args);
const save = () => writeFileSync(file, JSON.stringify(state));
const missing = () => { save(); process.stderr.write('Not Found (HTTP 404)'); process.exit(1); };
const output = (value) => { save(); process.stdout.write(JSON.stringify(value)); process.exit(0); };
const flag = (name) => args[args.indexOf(name) + 1];
if (args[0] === 'api') {
  if (args[1] === 'repos/synthetic/nod' || args[1] === 'repos/' + state.runtimeRepository) output({ private: state.private });
  if (args[1] === 'repos/' + state.runtimeRepository + '/commits/main') output({ sha: 'f'.repeat(40) });
  if (args[1].includes('/actions/workflows/')) output({ workflow_runs: state.runs });
  if (args[1].endsWith('/pulls')) output(state.pulls || []);
  if (args[1] === 'repos/synthetic/nod/releases?per_page=100') {
    save();
    process.stdout.write(Object.values(state.releases).map(release => JSON.stringify(release)).join('\n'));
    process.exit(0);
  }
  if (args[1] === 'graphql') {
    const tag = args.find(value => value.startsWith('tag=')).slice(4);
    const release = state.releases[tag];
    output({ data: { repository: { release: release ? { databaseId: release.id } : null } } });
  }
  if (args[1].includes('/releases/tags/')) {
    const release = state.releases[args[1].split('/').at(-1)];
    if (release && !release.draft) output(release);
  }
  const release = Object.values(state.releases).find(value => args[1] === 'repos/synthetic/nod/releases/' + value.id || args[1] === 'repos/' + state.runtimeRepository + '/releases/' + value.id);
  if (release) output(release);
  missing();
}
if (args[0] === 'attestation') {
  if (state.rejectAttestation) process.exit(1);
  output([]);
}
if (args[0] !== 'release') throw new Error('Unexpected command');
const tag = args[2];
if (args[1] === 'create') {
  if (state.releases[tag]) throw new Error('Duplicate release');
  const serverError = state.createServerError;
  delete state.createServerError;
  const fail = () => { save(); process.stderr.write('HTTP 500 (https://api.github.com/repos/synthetic/nod/releases)'); process.exit(1); };
  if (serverError === 'before') fail();
  const id = ++state.created;
  state.releases[tag] = { id, tag_name: tag, target_commitish: args.includes('--target') ? flag('--target') : 'main', draft: args.includes('--draft'), prerelease: args.includes('--prerelease'), body: readFileSync(flag('--notes-file'), 'utf8'), html_url: 'https://github.com/synthetic/nod/releases/tag/untagged-' + id, assets: [] };
  if (serverError === 'after') fail();
} else {
  const release = state.releases[tag];
  if (!release) missing();
  if (args[1] === 'edit') {
    const nextTag = args.includes('--tag') ? flag('--tag') : 'untagged-' + release.id;
    if (nextTag !== tag) {
      delete state.releases[tag];
      state.releases[nextTag] = release;
    }
    release.tag_name = nextTag;
    if (args.includes('--target')) release.target_commitish = flag('--target');
    if (args.includes('--draft=false')) {
      release.draft = false;
      release.published_at = '2026-10-04T12:00:00Z';
      release.html_url = 'https://github.com/synthetic/nod/releases/tag/' + tag;
      if (state.publicOnPublish) state.private = false;
    }
    if (args.includes('--draft=true')) release.draft = true;
    if (args.includes('--prerelease=false')) release.prerelease = false;
    if (args.includes('--notes-file')) release.body = readFileSync(flag('--notes-file'), 'utf8');
  } else if (args[1] === 'upload') {
    for (const file of args.slice(3, args.indexOf('--repo'))) {
      const bytes = readFileSync(file);
      const name = basename(file);
      release.assets = release.assets.filter(asset => asset.name !== name);
      state.assetIds = (state.assetIds || 0) + 1;
      release.assets.push({ id: state.assetIds, name, size: bytes.length, digest: 'sha256:' + createHash('sha256').update(bytes).digest('hex'), state: 'uploaded' });
      state.contents[tag + '/' + name] = bytes.toString('base64');
    }
    if (state.publicOnUpload) state.private = false;
  } else if (args[1] === 'download') {
    mkdirSync(flag('--dir'), { recursive: true });
    for (const name of args.filter((value, index) => args[index - 1] === '--pattern')) {
      if (!state.contents[tag + '/' + name]) missing();
      writeFileSync(join(flag('--dir'), name), state.corruptDownload === name || (state.corruptDmg && name.endsWith('.dmg')) || (state.corruptZip && name.endsWith('.zip')) ? 'Corrupted application' : Buffer.from(state.contents[tag + '/' + name], 'base64'));
    }
  } else throw new Error('Unexpected release operation');
}
save();
`,
    { mode: 0o700 },
  );
  await writeFile(join(bin, 'sleep'), '#!/bin/sh\n', { mode: 0o700 });
  const network = join(root, 'network.mjs');
  await writeFile(
    network,
    String.raw`import { readFileSync, writeFileSync } from 'node:fs';
import { checkRedirect, checkRequest, releaseResponse } from ${JSON.stringify(new URL('../../deployment/n8n/desktop-releases.mjs', import.meta.url).href)};
const broker = (state, url, source) => {
  const path = url.pathname.slice(new URL(source).pathname.length + 1).split('/');
  const params = path[0] === 'tags' ? { tag: path[1] } : Object.fromEntries([['releaseId', path[1]], ['assetId', path[3]], ['filename', path[4]]].filter(([, value]) => value !== undefined));
  const checked = checkRequest({ params, query: Object.fromEntries(url.searchParams) });
  if (checked.status) return Response.json(checked.body, { status: checked.status });
  const releases = Object.values(state.releases).map(release => ({ ...release, assets: release.assets.filter(asset => !state.brokerHides?.includes(asset.name)) }));
  const found = releases.find(release => checked.tag ? release.tag_name === checked.tag : release.id === checked.releaseId);
  const pages = checked.tag || checked.releaseId ? [found ? { statusCode: 200, body: found } : { statusCode: 404, body: {} }] : [{ statusCode: 200, body: releases }];
  const result = releaseResponse(pages, checked, source);
  if (result.assetUrl) {
    const name = found.assets.find(asset => asset.id === checked.assetId).name;
    const redirect = result.metadata
      ? checkRedirect({ statusCode: 200, body: Buffer.from(state.contents[found.tag_name + '/' + name], 'base64').toString('utf8') }, result.metadata)
      : checkRedirect({ statusCode: 302, headers: { location: 'https://release-assets.githubusercontent.com/synthetic' } });
    return redirect.status === 302 ? new Response(null, { status: 302, headers: { location: redirect.location } }) : Response.json(redirect.body, { status: redirect.status });
  }
  return result.status === 204 ? new Response(null, { status: 204 }) : Response.json(result.body, { status: result.status });
};
globalThis.fetch = async (url, options = {}) => {
  const file = process.env.FIXTURE_STATE;
  const state = JSON.parse(readFileSync(file, 'utf8'));
  state.calls.push(['fetch', options.method || 'GET', String(url), new Headers(options.headers).has('authorization')]);
  writeFileSync(file, JSON.stringify(state));
  const source = process.env.NOD_DESKTOP_UPDATE_SOURCE_URL;
  if (source && String(url).startsWith(source + '/')) return broker(state, new URL(url), source);
  const address = new URL(url);
  if (address.origin === 'https://github.com' && address.pathname.startsWith('/synthetic/nod/releases/latest/download/')) {
    const release = Object.values(state.releases).filter(entry => !entry.draft).sort((a, b) => b.tag_name.localeCompare(a.tag_name, undefined, { numeric: true }))[0];
    const name = address.pathname.slice('/synthetic/nod/releases/latest/download/'.length);
    if (!release || !state.contents[release.tag_name + '/' + name]) return new Response(null, { status: 404 });
    return new Response(null, { status: 302, headers: { location: 'https://github.com/synthetic/nod/releases/download/' + release.tag_name + '/' + name } });
  }
  const match = String(url).match(/^https:\/\/github\.com\/synthetic\/nod\/releases\/download\/([^/]+)\/([^/]+)$/);
  if (!match) throw new Error('Unexpected network access');
  const [, tag, name] = match;
  const bytes = state.contents[tag + '/' + name];
  if (state.releases[tag]?.draft || !bytes || state.failPublicDownload || (options.method === 'HEAD' && state.missingHead === String(url))) return new Response(null, { status: 404 });
  const body = Buffer.from(bytes, 'base64');
  return new Response(options.method === 'HEAD' ? null : body, { headers: { 'content-length': String(body.length) } });
};
`,
  );
  const script = fileURLToPath(
    new URL('../../.github/scripts/desktop-release.mjs', import.meta.url),
  );
  const invoke = (command, requestPublish = publish, environment = {}) =>
    promisify(execFile)(process.execPath, [script, command], {
      cwd: root,
      env: {
        PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`,
        FIXTURE_STATE: statePath,
        NODE_OPTIONS: `--import=${network}`,
        GH_TOKEN: 'synthetic-fixture-token',
        RELEASE_TOKEN: 'synthetic-fixture-token',
        NOD_RUNTIME_REPO: runtimeRepository,
        GITHUB_REPOSITORY: 'synthetic/nod',
        GITHUB_SHA: source,
        GITHUB_REF: 'refs/heads/main',
        GITHUB_ACTIONS: 'true',
        GITHUB_WORKFLOW_REF: 'synthetic/nod/.github/workflows/desktop-release.yml@refs/heads/main',
        ...(isPublic ? { NOD_RELEASE_ATTESTATION: provenance } : {}),
        APPLE_CONFIGURED: 'true',
        ...signingEnv,
        NOD_RUNTIME_FINGERPRINT: fingerprint,
        NOD_EXPECTED_RUNTIME_FINGERPRINT: fingerprint,
        NOD_PUBLISH_RELEASE: String(requestPublish),
        NOD_AUTOMATIC_RELEASE: String(automatic),
        NOD_RELEASE_HIGHLIGHTS: highlights ?? '## Synthetic update\n\nTry the updated installer.',
        NOD_RELEASE_VIDEO: JSON.stringify({
          url: syntheticVideoUrl,
          releaseSha256: releaseVideoDigest({
            version: automatic ? '0.1.1' : '0.1.0',
            source,
            highlights,
          }),
        }),
        ...(updateSourceUrl ? { NOD_DESKTOP_UPDATE_SOURCE_URL: updateSourceUrl } : {}),
        ...environment,
      },
      timeout: 30_000,
    });
  return {
    root,
    source,
    git: f.git,
    invoke,
    readState,
    writeState,
    release,
    assets,
    output,
    runtimeTag,
    appTag,
    digest,
    metadata,
    feed,
  };
}

test('public releases refuse missing or rejected provenance before uploading assets', async (t) => {
  const f = await releaseFixture(t, { isPublic: true });
  await assert.rejects(
    f.invoke('draft', false, { NOD_RELEASE_ATTESTATION: '' }),
    /require build provenance/,
  );
  await assert.rejects(
    f.invoke('draft', false, {
      GITHUB_WORKFLOW_REF: 'synthetic/fork/.github/workflows/desktop-release.yml@refs/heads/main',
    }),
    /trusted main workflow/,
  );
  await f.writeState({ ...(await f.readState()), rejectAttestation: true });
  await assert.rejects(f.invoke('draft'), /GitHub attestation verify failed/);
  assert.equal((await f.readState()).created, 0);
  await f.writeState({ ...(await f.readState()), rejectAttestation: false });
  await f.invoke('draft', false, {
    NOD_RELEASE_SOURCE: f.source,
    GITHUB_SHA: 'b'.repeat(40),
    GITHUB_WORKFLOW_REF:
      'synthetic/nod/.github/workflows/recover-desktop-release.yml@refs/heads/main',
  });
  const state = await f.readState();
  assert(
    state.releases[f.appTag].assets.some((asset) => asset.name === 'nod-release.sigstore.json'),
  );
  const checks = state.calls.filter((call) => call[0] === 'attestation');
  assert(checks.length > 1);
  for (const call of checks) {
    assert.equal(call[call.indexOf('--source-digest') + 1], f.source);
    assert.equal(
      call[call.indexOf('--signer-workflow') + 1],
      'synthetic/nod/.github/workflows/desktop-release.yml',
    );
  }
});

test('release publication uses the reviewed highlights instead of an environment override', async (t) => {
  const highlights =
    '## A synthetic feature\n\nTry it with example files.\n\n![Example](https://example.invalid/demo.png)';
  const f = await releaseFixture(t, { publish: true, highlights });
  await f.invoke('draft', true, { NOD_RELEASE_HIGHLIGHTS: 'Unreviewed replacement' });
  const published = (await f.readState()).releases[f.appTag];
  assert.equal(published.draft, false);
  assert(published.body.startsWith(`${syntheticVideoUrl}\n\n${highlights}\n\n`));
  assert(!published.body.includes('Unreviewed replacement'));
  assert(published.body.includes(`Source: https://github.com/synthetic/nod/commit/${f.source}`));
  const legacy = await releaseFixture(t, { publish: true, legacy: true });
  await legacy.invoke('draft');
  const legacyBody = (await legacy.readState()).releases[legacy.appTag].body;
  const legacyNotes = (await checkRelease(legacy.root, legacy.metadata.version)).notes.trimEnd();
  assert.equal(
    legacyBody,
    `${legacyBody.split('\n\n')[0]}\n\n${legacyNotes}\n\nSource: https://github.com/synthetic/nod/commit/${legacy.source}\n`,
  );
});

test('public desktop releases refuse broker-backed bundles before upload', async (t) => {
  const f = await releaseFixture(t, {
    isPublic: true,
    updateSourceUrl: 'https://internal.example.invalid/webhook/nod/desktop',
  });
  await assert.rejects(f.invoke('draft', false), /private update service/);
  assert.equal((await f.readState()).created, 0);
});

test('private releases require provenance when attestations are enabled', async (t) => {
  const f = await releaseFixture(t);
  for (const workflow of ['desktop-release', 'recover-desktop-release']) {
    await assert.rejects(
      f.invoke('draft', false, {
        NOD_PRIVATE_ATTESTATIONS: 'true',
        NOD_RELEASE_ATTESTATION: '',
        NOD_RELEASE_SOURCE: f.source,
        GITHUB_SHA: 'b'.repeat(40),
        GITHUB_WORKFLOW_REF: `synthetic/nod/.github/workflows/${workflow}.yml@refs/heads/main`,
      }),
      /require build provenance/,
    );
    assert.equal((await f.readState()).created, 0);
  }
  await f.invoke('draft', false, { NOD_PRIVATE_ATTESTATIONS: 'false' });
  assert.equal((await f.readState()).created, 1);
});

test('releases publish text notes when the release video is unavailable', async (t) => {
  for (const automatic of [false, true]) {
    const f = await releaseFixture(t, { automatic, plan: true, publish: true, video: false });
    const plan = JSON.parse((await f.invoke('plan', true, { NOD_RELEASE_VIDEO: '' })).stdout);
    const environment = plan.metadata_sha256
      ? {
          NOD_RELEASE_PLAN: join(f.root, '.local/desktop-release-plan.json'),
          NOD_RELEASE_PLAN_SHA256: plan.metadata_sha256,
        }
      : {};
    await f.invoke('draft', true, environment);
    const published = (await f.readState()).releases[f.appTag];
    assert.equal(published.draft, false);
    assert(published.body.startsWith('## Synthetic update\n\nTry the updated installer.\n\n'));
    assert.doesNotMatch(published.body, /user-attachments/);
  }
});

test('a GitHub server error while creating the draft still publishes exactly one release', async (t) => {
  for (const createServerError of ['before', 'after']) {
    const f = await releaseFixture(t, { plan: true, publish: true });
    await f.invoke('plan', true);
    await f.writeState({ ...(await f.readState()), createServerError });
    await f.invoke('draft', true);
    const state = await f.readState();
    assert.equal(state.created, 1);
    assert.equal(state.releases[f.appTag].draft, false);
  }
});

test('automatic delivery requires current exact-main CI and publishes only its checked metadata', async (t) => {
  const f = await releaseFixture(t, { automatic: true, plan: true, publish: true });
  await assert.rejects(
    f.invoke('plan', true, { NOD_RELEASE_HIGHLIGHTS: '' }),
    /release highlights/,
  );
  await assert.rejects(
    f.invoke('plan', true, { NOD_RELEASE_HIGHLIGHTS: 'Changed highlights' }),
    /release video does not match/,
  );
  const initial = await f.readState();
  const successful = initial.runs[0];
  for (const runs of [
    [],
    [{ ...successful, head_sha: '0'.repeat(40) }],
    [{ ...successful, head_branch: 'feature' }],
    [{ ...successful, head_repository: { full_name: 'synthetic/fork' } }],
    [{ ...successful, event: 'pull_request' }],
    [{ ...successful, conclusion: 'failure' }, successful],
    [{ ...successful, conclusion: null }, successful],
  ]) {
    await f.writeState({ ...initial, runs });
    await assert.rejects(f.invoke('plan'));
    assert.equal((await f.readState()).created, 0);
  }
  await f.writeState(initial);
  const plan = JSON.parse((await f.invoke('plan')).stdout);
  assert.equal(plan.release_needed, 'true');
  assert.equal(plan.version, '0.1.1');
  assert.equal(plan.source, f.source);
  assert.equal(JSON.parse(await readFile(join(f.root, 'desktop/package.json'))).version, '0.1.0');
  assert.equal(f.git('status', '--porcelain', '--untracked-files=no'), '');
  const environment = {
    NOD_RELEASE_PLAN: join(f.root, '.local/desktop-release-plan.json'),
    NOD_RELEASE_PLAN_SHA256: plan.metadata_sha256,
  };
  await assert.rejects(
    f.invoke('draft', true, { ...environment, NOD_RELEASE_PLAN_SHA256: '0'.repeat(64) }),
  );
  await assert.rejects(f.invoke('draft', true, { ...environment, GITHUB_ACTIONS: 'false' }));
  assert.equal((await f.readState()).releases[f.appTag], undefined);
  await f.invoke('draft', true, environment);
  const published = await f.readState();
  assert.equal(published.releases[f.appTag].draft, false);
  assert.equal(published.releases[f.appTag].target_commitish, f.source);
  assert.equal(published.releases[f.appTag].prerelease, false);
  assert.equal(published.releases[f.runtimeTag], undefined);
  assert.equal(published.created, 1);
  assert.deepEqual(published.releases['nod-v0.1.0'], initial.releases['nod-v0.1.0']);
  f.git('tag', f.appTag);
  await assert.rejects(f.invoke('plan', true, { APPLE_CONFIGURED: 'false' }));
  await assert.rejects(f.invoke('plan'), /release video does not match/);
  const repeated = JSON.parse(
    (
      await f.invoke('plan', true, {
        NOD_RELEASE_VIDEO: JSON.stringify({
          url: syntheticVideoUrl,
          releaseSha256: releaseVideoDigest({
            version: '0.1.2',
            source: f.source,
            highlights: '## Synthetic update\n\nTry the updated installer.',
          }),
        }),
      })
    ).stdout,
  );
  assert.equal(repeated.release_needed, 'true');
  assert.equal(repeated.version, '0.1.2');
  assert.equal(repeated.runtime_reused, 'true');
  assert.deepEqual((await f.readState()).releases, published.releases);
  assert.equal((await f.readState()).created, 1);
});

test('a release manifest push publishes only a merged release PR and keeps the tested source when main moves', async (t) => {
  const f = await releaseFixture(t, { plan: true, publish: true });
  const environment = {
    GITHUB_EVENT_NAME: 'push',
    GITHUB_SHA: 'b'.repeat(40),
    NOD_RELEASE_SOURCE: f.source,
  };
  assert.equal(
    JSON.parse((await f.invoke('plan', true, environment)).stdout).release_needed,
    'false',
  );
  assert.equal((await f.readState()).created, 0);
  await f.writeState({
    ...(await f.readState()),
    pulls: [
      {
        merged_at: '2026-10-09T10:00:00Z',
        merge_commit_sha: f.source,
        base: { ref: 'main', repo: { full_name: 'synthetic/nod' } },
        head: { ref: 'release/desktop', repo: { full_name: 'synthetic/nod' } },
      },
    ],
  });
  const plan = JSON.parse((await f.invoke('plan', true, environment)).stdout);
  assert.equal(plan.release_needed, 'true');
  assert.equal(plan.source, f.source);
  await f.invoke('draft', true, environment);
  const state = await f.readState();
  assert.equal(state.releases[f.appTag].draft, false);
  assert.equal(state.releases[f.appTag].target_commitish, f.source);
  assert.equal(
    JSON.parse((await f.invoke('plan', true, environment)).stdout).release_needed,
    'false',
  );
  assert.equal((await f.readState()).created, state.created);
  assert.equal(
    JSON.parse(
      (await f.invoke('plan', true, { ...environment, NOD_RELEASE_TARGETS: 'all' })).stdout,
    ).release_needed,
    'false',
  );
});

test('a private repository plans and drafts a notarized Developer ID release', async (t) => {
  const f = await releaseFixture(t, { developerId: true, plan: true });
  assert.equal(JSON.parse((await f.invoke('plan')).stdout).runtime_public, 'false');
  await f.invoke('draft');
  assert.equal((await f.readState()).releases[f.appTag].draft, true);
});

test('app upload rejects mismatched update artifacts, feed and provenance', async (t) => {
  const f = await releaseFixture(t);
  const metadataPath = join(f.output, 'release.json');
  const feedPath = join(f.output, 'update.json');
  const checksumsPath = join(f.output, 'SHA256SUMS');
  const updatePath = join(f.output, f.metadata.update.file);
  const original = new Map(
    await Promise.all(
      [metadataPath, feedPath, checksumsPath, updatePath].map(async (path) => [
        path,
        await readFile(path),
      ]),
    ),
  );
  const cases = [
    ['ZIP contents', () => writeFile(updatePath, 'Different application')],
    ['ZIP size', (metadata) => (metadata.update.bytes += 1)],
    ['ZIP filename', (metadata) => (metadata.update.file = '../outside.zip')],
    ['ZIP limit', (metadata) => (metadata.update.bytes = 2 * 1024 ** 3)],
    ['source', (metadata) => (metadata.source = '0'.repeat(40))],
    ['update source', (metadata) => (metadata.updateSourceUrl = 'https://unapproved.invalid')],
    ['certificate', (metadata) => (metadata.signing.certificateSha256 = '0'.repeat(64))],
    ['runtime', (metadata) => (metadata.runtime.archive.bytes += 1)],
    ['feed release', (_metadata, feed) => (feed.url = feed.url.replace('v0.1.0', 'v0.2.0'))],
    ['feed date', (_metadata, feed) => (feed.pub_date = '2026-99-99T12:00:00Z')],
    [
      'missing ZIP checksum',
      () => writeFile(checksumsPath, `${f.metadata.disk.sha256}  ${f.metadata.disk.file}\n`),
    ],
  ];
  for (const [name, mutate] of cases) {
    await t.test(name, async () => {
      for (const [path, bytes] of original) await writeFile(path, bytes);
      const metadata = structuredClone(f.metadata);
      const feed = structuredClone(f.feed);
      await mutate(metadata, feed);
      await writeFile(metadataPath, JSON.stringify(metadata));
      await writeFile(feedPath, JSON.stringify(feed));
      await assert.rejects(f.invoke('draft'));
      const state = await f.readState();
      assert.equal(state.releases[f.appTag], undefined);
      assert(!state.calls.some((call) => call.includes('--draft=false')));
    });
  }
});

test('app publication binds its delivery source and renamed installer to verified release assets', async (t) => {
  const f = await releaseFixture(t, {
    publish: true,
    updateSourceUrl: 'https://releases.example.invalid/nod',
  });
  await writeFile(
    join(f.output, 'release.json'),
    JSON.stringify({ ...f.metadata, updateSourceUrl: undefined }),
  );
  await assert.rejects(f.invoke('draft'));
  assert.equal((await f.readState()).releases[f.appTag], undefined);
  await writeFile(join(f.output, 'release.json'), JSON.stringify(f.metadata));
  await f.invoke('draft');
  const state = await f.readState();
  const assets = state.releases[f.appTag].assets;
  for (const entry of [f.metadata.disk, f.metadata.update]) {
    const { name, size, digest } = assets.find((asset) => asset.name === entry.file);
    assert.deepEqual(
      { name, size, digest },
      {
        name: entry.file,
        size: entry.bytes,
        digest: `sha256:${entry.sha256}`,
      },
    );
  }
  assert.equal(
    JSON.parse(Buffer.from(state.contents[f.appTag + '/release.json'], 'base64')).updateSourceUrl,
    f.metadata.updateSourceUrl,
  );
  assert(Object.values(state.releases).every((release) => !release.draft));
  for (const source of [
    'http://releases.example.invalid/nod',
    'https://user:password@releases.example.invalid/nod',
    'https://releases.example.invalid/nod?token=synthetic',
    'https://releases.example.invalid/nod#fragment',
    'https://releases.example.invalid/nod?',
    'https://releases.example.invalid/nod#',
  ]) {
    const invalid = await releaseFixture(t, { updateSourceUrl: source });
    await assert.rejects(invalid.invoke('draft'));
    assert.equal((await invalid.readState()).created, 0);
  }
  const unrelated = await releaseFixture(t, { diskName: 'Other-arm64.dmg' });
  await assert.rejects(unrelated.invoke('draft'), /DMG, application ZIP and checksums/);
  assert.equal((await unrelated.readState()).releases[unrelated.appTag], undefined);
});

test('pending public runtime packaging defers only reachability for the checked CI descriptor', async (t) => {
  const f = await releaseFixture(t, { isPublic: true, publish: true });
  const configuration = { ...f.release.signing, team: f.release.signing.teamId };
  const descriptorPath = join(f.assets, 'runtime-release.json');
  const env = {
    GITHUB_ACTIONS: 'true',
    NOD_DESKTOP_TARGET: 'darwin-arm64',
    NOD_PENDING_RUNTIME_DESCRIPTOR_SHA256: await assetHash(descriptorPath),
  };
  const request = t.mock.method(
    globalThis,
    'fetch',
    async () => new Response(null, { status: 404 }),
  );
  await verifyRuntimeRelease(f.release, f.release.fingerprint, configuration, {
    descriptorPath,
    env,
  });
  assert.equal(request.mock.callCount(), 0);
  await assert.rejects(
    verifyRuntimeRelease(f.release, '0'.repeat(64), configuration, { descriptorPath, env }),
  );
  await assert.rejects(
    verifyRuntimeRelease(f.release, f.release.fingerprint, configuration, {
      descriptorPath,
      env: { ...env, GITHUB_ACTIONS: 'false' },
    }),
  );
  await writeFile(descriptorPath, JSON.stringify({ ...f.release, source: '0'.repeat(40) }));
  await assert.rejects(
    verifyRuntimeRelease(f.release, f.release.fingerprint, configuration, { descriptorPath, env }),
  );
  await assert.rejects(
    verifyRuntimeRelease(f.release, f.release.fingerprint, configuration, {
      env: { NOD_DESKTOP_TARGET: 'darwin-arm64' },
    }),
  );
});

test('one official release waits for verified runtime and downloaded app bytes', async (t) => {
  const f = await releaseFixture(t, { publish: true });
  const archive = join(f.assets, 'arm64', f.release.archive.file);
  const bytes = await readFile(archive);
  await writeFile(archive, 'Corrupt runtime');
  await assert.rejects(f.invoke('draft'));
  assert.equal((await f.readState()).created, 0);
  await writeFile(archive, bytes);
  for (const key of ['corruptDmg', 'corruptZip']) {
    await f.writeState({ ...(await f.readState()), [key]: true });
    await assert.rejects(f.invoke('draft'));
    const failed = await f.readState();
    assert(Object.values(failed.releases).every((release) => release.draft));
    assert(!failed.calls.some((call) => call.includes('--draft=false')));
    await f.writeState({ ...failed, [key]: false });
  }
  await f.invoke('draft');
  const state = await f.readState();
  assert.equal(state.created, 1);
  assert.equal(state.releases[f.appTag].draft, false);
  assert.equal(state.releases[f.appTag].prerelease, false);
  assert.deepEqual(
    state.calls.filter((call) => call.includes('--draft=false')).map((call) => call[2]),
    [f.appTag],
  );
  await assert.rejects(f.invoke('draft'));
});

test('all four checked bundles publish together as one regular Nod release', async (t) => {
  const highlights = '## A synthetic feature\n\nTry it with example files.';
  for (const { isPublic, updateSourceUrl, rejectBroker = false, reusedRuntime = false } of [
    { isPublic: false, updateSourceUrl: 'https://releases.example.invalid/nod' },
    { isPublic: true },
    { isPublic: true, updateSourceUrl: 'https://releases.example.invalid/nod', rejectBroker: true },
    { isPublic: true, reusedRuntime: true },
  ]) {
    const f = await releaseFixture(t, {
      isPublic,
      plan: true,
      publish: true,
      updateSourceUrl,
      highlights,
    });
    const target = join(f.root, 'dist/desktop');
    const arm = join(target, 'arm64');
    const intel = join(target, 'x64');
    const windows = join(target, 'win32-x64');
    const linuxBundle = join(f.root, '.local/synthetic.flatpak');
    await writeFile(linuxBundle, 'Synthetic Linux Flatpak bundle');
    await packageLinuxBundle({
      root: f.root,
      bundle: linuxBundle,
      version: f.metadata.version,
      source: f.source,
      commit: 'c'.repeat(64),
    });
    const linuxRuntimeBytes = Buffer.from('Synthetic Linux runtime archive');
    const linuxRuntimeDirectory = join(f.assets, 'linux-x64');
    await mkdir(linuxRuntimeDirectory, { recursive: true });
    const linuxRuntimeFiles = [
      'docker-guest.tar.gz',
      'docker-host/docker/docker',
      'lima/bin/limactl',
      'lima/share/lima/lima-guestagent.Linux-x86_64.gz',
      'manifest.json',
    ].map((path) => ({ path, bytes: 1, mode: 0o644, sha256: f.digest(path) }));
    const linuxRuntimeId = f.digest(JSON.stringify(linuxRuntimeFiles));
    const linuxFingerprint = JSON.parse(
      (
        await promisify(execFile)(process.execPath, ['desktop/scripts/runtime-inputs.mjs'], {
          cwd: f.root,
          env: { NOD_DESKTOP_TARGET: 'linux-x64' },
        })
      ).stdout,
    ).fingerprint;
    const linuxRuntimeArchiveName = `nod-Runtime-linux-x64-${linuxRuntimeId.slice(0, 12)}.tar.gz`;
    const linuxRuntime = {
      version: 1,
      platform: 'linux-x64',
      id: linuxRuntimeId,
      fingerprint: linuxFingerprint,
      archive: {
        file: linuxRuntimeArchiveName,
        bytes: linuxRuntimeBytes.length,
        sha256: f.digest(linuxRuntimeBytes),
      },
      files: linuxRuntimeFiles,
      url: `https://github.com/synthetic/nod/releases/download/${f.appTag}/${linuxRuntimeArchiveName}`,
    };
    await writeFile(join(linuxRuntimeDirectory, linuxRuntimeArchiveName), linuxRuntimeBytes);
    await writeFile(
      join(linuxRuntimeDirectory, 'runtime-release.json'),
      JSON.stringify(linuxRuntime),
    );
    const names = [
      'release.json',
      'runtime-release.json',
      'update.json',
      'SHA256SUMS',
      'signing.cer',
      'nod-arm64.dmg',
      'nod-arm64.zip',
    ];
    for (const directory of [arm, intel, windows]) await mkdir(directory, { recursive: true });
    const reusedTag = 'nod-v0.0.9';
    const armRuntime = reusedRuntime
      ? {
          ...f.release,
          releaseTag: reusedTag,
          url: `https://github.com/synthetic/nod/releases/download/${reusedTag}/${f.release.archive.file}`,
        }
      : f.release;
    if (reusedRuntime)
      await writeFile(join(f.output, 'runtime-release.json'), JSON.stringify(armRuntime));
    for (const name of names) await copyFile(join(f.output, name), join(arm, name));
    const fingerprint = JSON.parse(
      (
        await promisify(execFile)(process.execPath, ['desktop/scripts/runtime-inputs.mjs'], {
          cwd: f.root,
          env: {
            NOD_DESKTOP_TARGET: 'darwin-x64',
            NOD_SIGNING_MODE: f.release.signing.mode,
            NOD_SIGNING_IDENTITY: 'Synthetic Nod Signing',
            NOD_SIGNING_CERTIFICATE_SHA256: f.metadata.signing.certificateSha256,
          },
        })
      ).stdout,
    ).fingerprint;
    const runtime = {
      ...armRuntime,
      platform: 'darwin-x64',
      fingerprint,
      archive: { ...armRuntime.archive, file: armRuntime.archive.file.replace('arm64', 'x64') },
      ...(isPublic ? { url: armRuntime.url.replace('arm64', 'x64') } : {}),
    };
    const metadata = {
      ...f.metadata,
      platform: 'darwin-x64',
      runtime: { fingerprint, id: runtime.id, archive: runtime.archive },
      disk: { ...f.metadata.disk, file: 'nod-x64.dmg' },
      update: { ...f.metadata.update, file: 'nod-x64.zip' },
    };
    await writeFile(join(intel, 'release.json'), JSON.stringify(metadata));
    await writeFile(join(intel, 'runtime-release.json'), JSON.stringify(runtime));
    await writeFile(
      join(intel, 'update.json'),
      JSON.stringify({ ...f.feed, url: f.feed.url.replace('arm64', 'x64') }),
    );
    await writeFile(
      join(intel, 'SHA256SUMS'),
      `${metadata.disk.sha256}  nod-x64.dmg\n${metadata.update.sha256}  nod-x64.zip\n`,
    );
    for (const [old, next] of [
      ['signing.cer', 'signing.cer'],
      ['nod-arm64.dmg', 'nod-x64.dmg'],
      ['nod-arm64.zip', 'nod-x64.zip'],
    ])
      await copyFile(join(arm, old), join(intel, next));
    await mkdir(join(f.assets, 'x64'), { recursive: true });
    await copyFile(
      join(f.assets, f.release.archive.file),
      join(f.assets, 'x64', runtime.archive.file),
    );
    if (reusedRuntime) {
      const oldAssets = [
        [armRuntime.archive.file, await readFile(join(f.assets, armRuntime.archive.file))],
        [runtime.archive.file, await readFile(join(f.assets, 'x64', runtime.archive.file))],
        [
          `runtime-darwin-arm64-${armRuntime.fingerprint}.json`,
          Buffer.from(JSON.stringify(armRuntime)),
        ],
        [`runtime-darwin-x64-${runtime.fingerprint}.json`, Buffer.from(JSON.stringify(runtime))],
      ];
      const state = await f.readState();
      state.releases[reusedTag] = {
        id: 90,
        tag_name: reusedTag,
        target_commitish: f.source,
        draft: false,
        prerelease: false,
        assets: oldAssets.map(([name, bytes], index) => ({
          id: index + 1,
          name,
          size: bytes.length,
          digest: `sha256:${f.digest(bytes)}`,
          state: 'uploaded',
        })),
      };
      for (const [name, bytes] of oldAssets)
        state.contents[`${reusedTag}/${name}`] = bytes.toString('base64');
      await f.writeState(state);
    }
    const installer = Buffer.from('Synthetic Windows installer');
    const pack = Buffer.from('Synthetic Windows runtime');
    const win = {
      platform: 'win32-x64',
      version: f.metadata.version,
      source: f.source,
      updateSourceUrl: f.metadata.updateSourceUrl,
      signing: { mode: 'artifact-signing' },
      installer: {
        file: 'nod-Setup-x64.exe',
        bytes: installer.length,
        sha256: f.digest(installer),
      },
      runtime: { file: 'nod-Runtime-win32-x64.tar.gz', bytes: pack.length, sha256: f.digest(pack) },
    };
    await writeFile(join(windows, win.installer.file), installer);
    await writeFile(join(windows, win.runtime.file), pack);
    await writeFile(join(windows, 'release-win32-x64.json'), JSON.stringify(win));
    const windowsFingerprint = JSON.parse(
      (
        await promisify(execFile)(process.execPath, ['desktop/scripts/runtime-inputs.mjs'], {
          cwd: f.root,
          env: { NOD_DESKTOP_TARGET: 'win32-x64' },
        })
      ).stdout,
    ).fingerprint;
    const windowsManifest = `runtime-win32-x64-${windowsFingerprint}.json`;
    const windowsRuntime = {
      version: 1,
      platform: 'win32-x64',
      images: [],
      guest: { file: 'guest.tar.gz', bytes: pack.length, sha256: win.runtime.sha256 },
      fingerprint: windowsFingerprint,
    };
    await writeFile(join(windows, windowsManifest), JSON.stringify(windowsRuntime));
    const receipt = Object.fromEntries(
      [
        'installed',
        'signatures',
        'engine',
        'wsl',
        'application',
        'browser',
        'workspaceFiles',
        'reopened',
      ].map((key) => [key, true]),
    );
    await writeFile(
      join(windows, 'SHA256SUMS'),
      `${win.installer.sha256}  ${win.installer.file}\n${win.runtime.sha256}  ${win.runtime.file}\n`,
    );
    await writeFile(join(windows, 'windows-check.json'), JSON.stringify(receipt));
    if (rejectBroker) {
      await assert.rejects(f.invoke('draft-all'), /private update service/);
      assert.equal((await f.readState()).created, 0);
      continue;
    }
    {
      for (const missing of ['reopened', 'signatures']) {
        await writeFile(
          join(windows, 'windows-check.json'),
          JSON.stringify({ ...receipt, [missing]: false }),
        );
        await assert.rejects(f.invoke('draft-all'));
        assert.equal((await f.readState()).created, 0);
      }
      await writeFile(join(windows, 'windows-check.json'), JSON.stringify(receipt));
      await f.invoke('stage-all');
      assert.equal((await f.readState()).created, 0);
      const subjects = await readFile(join(f.root, '.local/release-SHA256SUMS'), 'utf8');
      assert(subjects.includes(`${win.installer.sha256}  ${win.installer.file}\n`));
      assert(subjects.includes(`${win.runtime.sha256}  ${win.runtime.file}\n`));
      const linuxManifestPath = join(target, 'linux-x64/release-linux-x64.json');
      const linuxManifest = await readFile(linuxManifestPath, 'utf8');
      assert(subjects.includes('nod-linux-x64.flatpak\n'));
      await writeFile(linuxManifestPath, linuxManifest.replace(f.source, 'd'.repeat(40)));
      await assert.rejects(f.invoke('draft-all'), /Linux release does not match/);
      assert.equal((await f.readState()).created, 0);
      await writeFile(linuxManifestPath, linuxManifest);
      const linuxRuntimePath = join(linuxRuntimeDirectory, 'runtime-release.json');
      await writeFile(
        linuxRuntimePath,
        JSON.stringify({ ...linuxRuntime, url: linuxRuntime.url.replace(f.appTag, 'nod-v0.0.1') }),
      );
      await assert.rejects(f.invoke('draft-all'), /Linux runtime descriptor does not match/);
      assert.equal((await f.readState()).created, 0);
      await writeFile(linuxRuntimePath, JSON.stringify(linuxRuntime));
      assert(subjects.includes('nod-install.sh'));
      assert(subjects.includes('nod-install.ps1'));
      await writeFile(join(intel, 'nod-x64.zip'), 'Corrupt Intel ZIP');
      await assert.rejects(f.invoke('draft-all'));
      assert.equal((await f.readState()).created, 0);
      assert.equal((await f.readState()).releases[f.appTag], undefined);
      await copyFile(join(arm, 'nod-arm64.zip'), join(intel, 'nod-x64.zip'));
      await writeFile(
        join(windows, windowsManifest),
        JSON.stringify({
          ...windowsRuntime,
          guest: { ...windowsRuntime.guest, sha256: win.installer.sha256 },
        }),
      );
      await assert.rejects(f.invoke('draft-all'), /Windows runtime does not match/);
      await writeFile(join(windows, windowsManifest), JSON.stringify(windowsRuntime));
      for (const name of [
        'nod-arm64.dmg',
        'nod-arm64.zip',
        'nod-x64.dmg',
        'nod-x64.zip',
        win.installer.file,
        win.runtime.file,
        'nod-linux-x64.flatpak',
        linuxRuntimeArchiveName,
      ]) {
        await f.writeState({ ...(await f.readState()), corruptDownload: name });
        await assert.rejects(f.invoke('draft-all'), /failed its checksum/);
        assert.equal((await f.readState()).releases[f.appTag].draft, true);
      }
      await f.writeState({ ...(await f.readState()), corruptDownload: undefined });
      if (isPublic) {
        await f.writeState({ ...(await f.readState()), failPublicDownload: true });
        await assert.rejects(f.invoke('draft-all'));
        assert.equal((await f.readState()).releases[f.appTag].draft, true);
        await f.writeState({ ...(await f.readState()), failPublicDownload: false });
      } else {
        for (const hidden of [runtime.archive.file, win.runtime.file]) {
          await f.writeState({ ...(await f.readState()), brokerHides: [hidden] });
          await assert.rejects(f.invoke('draft-all'));
          assert.equal((await f.readState()).releases[f.appTag].draft, true);
        }
        await f.writeState({ ...(await f.readState()), brokerHides: [] });
      }
    }
    if (reusedRuntime) {
      const missingHead = armRuntime.url;
      await f.writeState({ ...(await f.readState()), missingHead });
      await assert.rejects(f.invoke('draft-all'), /runtime archive is unavailable/);
      assert.equal((await f.readState()).releases[f.appTag].draft, true);
      await f.writeState({ ...(await f.readState()), missingHead: undefined });
    }
    if (isPublic && !reusedRuntime) {
      const staleName = 'stale-unverified-runtime.tar.gz';
      const staleBytes = Buffer.from('Old draft asset');
      const state = await f.readState();
      const publishCount = state.calls.filter((call) => call.includes('--draft=false')).length;
      state.assetIds = (state.assetIds || 0) + 1;
      state.releases[f.appTag].assets.push({
        id: state.assetIds,
        name: staleName,
        size: staleBytes.length,
        digest: `sha256:${f.digest(staleBytes)}`,
        state: 'uploaded',
      });
      state.contents[`${f.appTag}/${staleName}`] = staleBytes.toString('base64');
      await f.writeState(state);
      await assert.rejects(f.invoke('draft-all'), /outside the checked build/);
      const rejected = await f.readState();
      assert.equal(rejected.releases[f.appTag].draft, true);
      assert.equal(
        rejected.calls.filter((call) => call.includes('--draft=false')).length,
        publishCount,
      );
      rejected.releases[f.appTag].assets = rejected.releases[f.appTag].assets.filter(
        (asset) => asset.name !== staleName,
      );
      delete rejected.contents[`${f.appTag}/${staleName}`];
      await f.writeState(rejected);
    }
    if (!isPublic) {
      for (const [transition, published] of [
        ['publicOnUpload', 0],
        ['publicOnPublish', 1],
      ]) {
        const state = await f.readState();
        const publishCount = state.calls.filter((call) => call.includes('--draft=false')).length;
        await f.writeState({ ...state, [transition]: true });
        await assert.rejects(f.invoke('draft-all'), /does not match repository visibility/);
        const rejected = await f.readState();
        assert.equal(rejected.releases[f.appTag].draft, true);
        assert.equal(rejected.private, false);
        assert.equal(
          rejected.calls.filter((call) => call.includes('--draft=false')).length,
          publishCount + published,
        );
        await f.writeState({ ...rejected, private: true, [transition]: false });
      }
    }
    await f.invoke('draft-all');
    const completed = await f.readState();
    assert.equal(completed.created, 1);
    assert.equal(completed.releases[f.appTag].draft, false);
    assert.equal(completed.releases[f.appTag].prerelease, false);
    assert(
      completed.releases[f.appTag].body.startsWith(`${syntheticVideoUrl}\n\n${highlights}\n\n`),
    );
    assert.deepEqual(
      completed.calls.filter((call) => call.includes('--draft=false')).map((call) => call[2]),
      Array(isPublic ? 2 : 4).fill(f.appTag),
    );
    for (const name of [
      'nod-arm64.dmg',
      'nod-x64.dmg',
      'nod-Setup-x64.exe',
      'release-linux-x64.json',
      'SHA256SUMS-linux-x64',
      'nod-linux-x64.flatpak',
      linuxRuntimeArchiveName,
      ...(!reusedRuntime ? [runtime.archive.file, f.release.archive.file] : []),
      win.runtime.file,
      windowsManifest,
      'nod-install.sh',
      'nod-install.ps1',
    ])
      assert(completed.releases[f.appTag].assets.some((asset) => asset.name === name));
    if (isPublic && !updateSourceUrl) {
      assert(
        completed.calls.some(
          (call) =>
            call[0] === 'fetch' &&
            call[1] === 'GET' &&
            call[2].includes('/releases/latest/download/release.json'),
        ),
      );
      assert(
        !completed.calls.some(
          (call) => call[0] === 'fetch' && call[2].startsWith('https://api.github.com/'),
        ),
      );
      assert(
        completed.calls.every(
          (call) =>
            call[0] !== 'fetch' ||
            !call[2].startsWith('https://github.com/synthetic/nod/') ||
            call[3] === false,
        ),
      );
      const checkedAssets = completed.calls
        .filter((call) => call[0] === 'fetch' && call[1] === 'HEAD' && call[3] === false)
        .map((call) => call[2].split('/').at(-1));
      const expectedChecked = new Set(
        completed.releases[f.appTag].assets.map((asset) => asset.name),
      );
      if (reusedRuntime) {
        expectedChecked.add(armRuntime.archive.file);
        expectedChecked.add(runtime.archive.file);
      }
      assert.deepEqual(new Set(checkedAssets), expectedChecked);
    }
  }
});

test('a reused Windows runtime must match its published manifest and asset digest', async (t) => {
  const f = await releaseFixture(t);
  const fingerprint = f.digest('Synthetic Windows runtime inputs');
  const name = `runtime-win32-x64-${fingerprint}.json`;
  const pack = Buffer.from('Synthetic Windows runtime');
  const manifest = {
    version: 1,
    platform: 'win32-x64',
    images: [{ name: 'browser', id: `sha256:${f.digest('browser')}` }],
    guest: { file: 'guest.tar.gz', bytes: pack.length, expandedBytes: 99, sha256: f.digest(pack) },
    fingerprint,
  };
  const publish = async (
    bytes,
    draft = false,
    asset = { digest: f.digest(pack), size: pack.length },
  ) => {
    const state = await f.readState();
    state.releases['nod-v0.0.9'] = {
      id: 90,
      tag_name: 'nod-v0.0.9',
      draft,
      assets: [
        { name, size: 1, digest: `sha256:${f.digest(JSON.stringify(manifest))}` },
        {
          name: 'nod-Runtime-win32-x64.tar.gz',
          size: asset.size,
          digest: `sha256:${asset.digest}`,
        },
      ],
    };
    state.contents[`nod-v0.0.9/${name}`] = Buffer.from(JSON.stringify(manifest)).toString('base64');
    state.contents['nod-v0.0.9/nod-Runtime-win32-x64.tar.gz'] = bytes.toString('base64');
    await f.writeState(state);
  };
  const reuse = () =>
    f.invoke('reuse-windows-runtime', false, {
      NOD_WINDOWS_RUNTIME_TAG: 'nod-v0.0.9',
      NOD_WINDOWS_RUNTIME_FINGERPRINT: fingerprint,
    });
  const assets = join(f.root, '.local/windows-runtime-assets');
  await publish(Buffer.from('Tampered Windows runtime!'));
  await assert.rejects(reuse(), /Windows runtime does not match/);
  await assert.rejects(stat(join(assets, 'guest.tar.gz')));
  for (const asset of [
    { digest: f.digest('Another Windows runtime'), size: pack.length },
    { digest: f.digest(pack), size: pack.length + 1 },
  ]) {
    await publish(pack, false, asset);
    await assert.rejects(reuse(), /Windows runtime does not match/);
    await assert.rejects(stat(join(assets, 'guest.tar.gz')));
  }
  await publish(pack, true);
  await assert.rejects(reuse(), /reused Windows runtime is unavailable/);
  await publish(pack);
  await reuse();
  assert.deepEqual(await readFile(join(assets, 'guest.tar.gz')), pack);
  const saved = { ...manifest };
  delete saved.fingerprint;
  assert.deepEqual(JSON.parse(await readFile(join(assets, 'manifest.json'), 'utf8')), saved);
});

test('bundle copy includes explicit release assets under .local while excluding private descendants', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'nod-bundle-copy-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, '.local', 'release');
  const target = join(root, 'bundle');
  await mkdir(join(source, '.local'), { recursive: true });
  await mkdir(target);
  await writeFile(join(source, 'runtime-release.json'), '{"synthetic":true}');
  await writeFile(join(source, 'runtime.tar.gz'), 'synthetic archive');
  await writeFile(join(source, '.env'), 'SYNTHETIC_PRIVATE=value');
  await writeFile(join(source, '.local', 'state.json'), '{"syntheticPrivate":true}');
  for (const file of ['runtime-release.json', 'runtime.tar.gz']) {
    await copyBundleSource(join(source, file), join(target, file));
    assert.equal(await assetHash(join(target, file)), await assetHash(join(source, file)));
  }
  await copyBundleSource(source, join(target, 'tree'));
  assert.deepEqual((await readdir(join(target, 'tree'))).sort(), [
    'runtime-release.json',
    'runtime.tar.gz',
  ]);
});

test('engine source includes startup reporting and documentation without site dependencies or media', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'nod-engine-docs-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, 'source');
  const target = join(root, 'engine');
  const page = 'docs/src/content/docs/trust/privacy.md';
  for (const path of [
    'src/server/index.ts',
    'src/shared/environment-secrets.mjs',
    'src/shared/literal-masks.mjs',
    'src/shared/startup-feedback-facts.mjs',
    page,
    'docs/package.json',
    'docs/src/assets/fixture.png',
    'dist/web/index.html',
    'dist/web/assets/app-T-oXh31P.js',
    'dist/web/assets/app-T-oXh31P.js.br',
    'dist/web/assets/GeistMono-Core-GH_48Mzl.woff2',
    'dist/web/fonts/GeistMono-Variable.woff2',
    'extension/chrome/manifest.json',
    'LICENSE',
    'NOTICE',
    'desktop/main/engine.mjs',
    'desktop/main/feedback.mjs',
    'desktop/main/system-certificates.mjs',
    'desktop/runtime/index.mjs',
    'desktop/runtime/assets.mjs',
    'desktop/runtime/commands.mjs',
    'desktop/runtime/computer.mjs',
    'desktop/runtime/computer-facts.mjs',
    'desktop/runtime/database.mjs',
    'desktop/runtime/files.mjs',
    'desktop/runtime/guest-config.mjs',
  ]) {
    await mkdir(dirname(join(source, path)), { recursive: true });
    await writeFile(join(source, path), 'Synthetic engine fixture');
  }
  await writeFile(
    join(source, 'package.json'),
    JSON.stringify({ name: 'fixture', dependencies: {} }),
  );
  await copyEngineSource({ root: source, target });
  assert.equal(await readFile(join(target, page), 'utf8'), 'Synthetic engine fixture');
  assert.equal(
    await readFile(join(target, 'desktop/main/system-certificates.mjs'), 'utf8'),
    'Synthetic engine fixture',
  );
  for (const path of [
    'dist/web/assets/app-T-oXh31P.js',
    'dist/web/fonts/GeistMono-Variable.woff2',
    'extension/chrome/manifest.json',
    'desktop/main/feedback.mjs',
    'desktop/runtime/database.mjs',
    'desktop/runtime/files.mjs',
    'src/shared/environment-secrets.mjs',
    'src/shared/literal-masks.mjs',
    'src/shared/startup-feedback-facts.mjs',
  ])
    assert.equal(await readFile(join(target, path), 'utf8'), 'Synthetic engine fixture');
  await assert.rejects(access(join(target, 'dist/web/assets/app-T-oXh31P.js.br')));
  await assert.rejects(access(join(target, 'dist/web/assets/GeistMono-Core-GH_48Mzl.woff2')));
  await assert.rejects(access(join(target, 'docs/package.json')));
  await assert.rejects(access(join(target, 'docs/src/assets/fixture.png')));
});

test('engine source imports only production dependencies outside the development server', async () => {
  const { builtinModules } = await import('node:module');
  const repository = fileURLToPath(new URL('../../', import.meta.url));
  const manifest = JSON.parse(await readFile(join(repository, 'package.json'), 'utf8'));
  const allowed = new Set([...Object.keys(manifest.dependencies), ...builtinModules]);
  const files = [
    join(repository, 'desktop/main/engine.mjs'),
    join(repository, 'desktop/main/feedback.mjs'),
    join(repository, 'desktop/main/system-certificates.mjs'),
  ];
  const walk = async (directory) => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        if (path !== join(repository, 'src/web')) await walk(path);
      } else if (/\.(?:ts|tsx|mjs)$/.test(entry.name)) files.push(path);
    }
  };
  await walk(join(repository, 'src'));
  await walk(join(repository, 'desktop/runtime'));
  const imported = new Set();
  for (const file of files) {
    const source = await readFile(file, 'utf8');
    for (const [, specifier] of source.matchAll(
      /(?:^|\n)\s*(?:import(?!\s+type\b)[^'"]*?from\s*|export[^'"]*?from\s*|import\s*\(\s*|import\s+)['"]([^'"./][^'"]*)['"]/g,
    ))
      if (!specifier.startsWith('node:')) imported.add(specifier.match(/^(?:@[^/]+\/)?[^/]+/)[0]);
  }
  imported.delete('vite');
  assert.deepEqual([...imported].filter((name) => !allowed.has(name)).sort(), []);
});

test('packaged engine loads dynamic dependencies and binary links outside the checkout and excludes other platforms', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'nod-packaged-dependencies-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, 'checkout');
  const target = join(root, 'application');
  const dependency = join(source, 'node_modules', 'synthetic-extension');
  await mkdir(join(dependency, 'assets'), { recursive: true });
  await mkdir(join(source, 'node_modules', '.bin'));
  await mkdir(join(source, 'node_modules', '.vite'));
  await writeFile(join(source, 'node_modules', '.vite', 'build.mjs'), 'Synthetic build cache');
  await writeFile(join(source, 'node_modules', '.modules.yaml'), 'Synthetic package metadata');
  await mkdir(join(dependency, 'scripts'));
  await writeFile(join(dependency, 'assets', 'value.json'), '{"value":42}');
  await mkdir(join(dependency, 'dist', 'doc'), { recursive: true });
  await writeFile(
    join(dependency, 'dist', 'doc', 'runtime.mjs'),
    'import { readFileSync } from "node:fs"; export default JSON.parse(readFileSync(new URL("../../assets/value.json", import.meta.url))).value;',
  );
  await writeFile(
    join(dependency, 'index.mjs'),
    'export { default } from "./dist/doc/runtime.mjs";',
  );
  await writeFile(
    join(dependency, 'scripts', 'native.mjs'),
    'import value from "../index.mjs"; console.log(value);',
  );
  await writeFile(join(dependency, 'cli.mjs'), 'import "./scripts/native.mjs";');
  for (const file of [
    'index.d.ts',
    'index.d.mts',
    'index.d.cts',
    'index.js.map',
    'src/index.ts',
    'test/index.test.mjs',
    'docs/index.md',
    'examples/demo.mjs',
    'tsconfig.json',
  ]) {
    await mkdir(dirname(join(dependency, file)), { recursive: true });
    await writeFile(join(dependency, file), 'Synthetic build file');
  }
  await writeFile(join(dependency, 'LICENSE'), 'Synthetic license');
  await symlink('../synthetic-extension/cli.mjs', join(source, 'node_modules', '.bin', 'probe'));
  await writeFile(
    join(source, 'package.json'),
    JSON.stringify({
      dependencies: {
        'synthetic-extension': '1.0.0',
        'synthetic-linux': '1.0.0',
        '@synthetic/intel': '1.0.0',
        'onnxruntime-node': '1.0.0',
        esbuild: '1.0.0',
        '@esbuild/darwin-arm64': '1.0.0',
      },
      devDependencies: { 'synthetic-tool': '1.0.0' },
    }),
  );
  await writeFile(
    join(dependency, 'package.json'),
    JSON.stringify({
      name: 'synthetic-extension',
      type: 'module',
      exports: './index.mjs',
      bin: './cli.mjs',
      dependencies: { 'synthetic-helper': '2.0.0' },
    }),
  );
  for (const [directory, version] of [
    [join(source, 'node_modules', 'synthetic-helper'), '1.0.0'],
    [join(dependency, 'node_modules', 'synthetic-helper'), '2.0.0'],
    [join(source, 'node_modules', 'synthetic-tool'), '1.0.0'],
  ]) {
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, 'package.json'), JSON.stringify({ version }));
  }
  await symlink('../synthetic-tool/package.json', join(source, 'node_modules', '.bin', 'tool'));
  for (const name of ['synthetic-linux', '@synthetic/intel']) {
    const directory = join(source, 'node_modules', name);
    await mkdir(directory, { recursive: true });
    await writeFile(
      join(directory, 'package.json'),
      JSON.stringify({ name, os: name.includes('linux') ? ['linux'] : ['darwin'], cpu: ['x64'] }),
    );
  }
  const inference = join(source, 'node_modules', 'onnxruntime-node');
  await mkdir(inference, { recursive: true });
  await writeFile(join(inference, 'package.json'), JSON.stringify({ name: 'onnxruntime-node' }));
  for (const platform of ['darwin', 'linux', 'win32']) {
    for (const arch of ['arm64', 'x64']) {
      const directory = join(inference, 'bin', 'napi-v3', platform, arch);
      await mkdir(directory, { recursive: true });
      await writeFile(join(directory, 'onnxruntime_binding.node'), 'synthetic native binary');
    }
  }
  const executables = ['esbuild', '@esbuild/darwin-arm64'].map((name) =>
    join('node_modules', name, 'bin', 'esbuild'),
  );
  for (const path of executables) {
    await mkdir(dirname(join(source, path)), { recursive: true });
    await writeFile(
      join(source, dirname(path), '..', 'package.json'),
      JSON.stringify({ version: '1.0.0' }),
    );
    await writeFile(join(source, path), 'synthetic build tool', { mode: 0o755 });
  }
  const libraries = join('node_modules', 'onnxruntime-node', 'bin', 'napi-v3', 'darwin', 'arm64');
  for (const name of ['lib.1.dylib', 'lib.1.2.dylib'])
    await writeFile(join(source, libraries, name), 'synthetic library');
  await copyEngineDependencies({ root: source, target });
  const [tool, binary] = await Promise.all(executables.map((path) => realpath(join(target, path))));
  assert.equal(tool, binary);
  assert.equal(await readFile(tool, 'utf8'), 'synthetic build tool');
  const packaged = join(target, libraries);
  assert.equal(await readlink(join(packaged, 'lib.1.2.dylib')), 'lib.1.dylib');
  assert.equal(await readFile(join(packaged, 'lib.1.2.dylib'), 'utf8'), 'synthetic library');
  for (const path of [
    'synthetic-linux',
    '@synthetic/intel',
    'synthetic-tool',
    'synthetic-helper',
    '.bin/tool',
    '.vite',
    '.modules.yaml',
    'onnxruntime-node/bin/napi-v3/linux',
    'onnxruntime-node/bin/napi-v3/win32',
    'onnxruntime-node/bin/napi-v3/darwin/x64',
    ...[
      'index.d.ts',
      'index.d.mts',
      'index.d.cts',
      'index.js.map',
      'src/index.ts',
      'test',
      'docs',
      'examples',
      'tsconfig.json',
    ].map((file) => `synthetic-extension/${file}`),
  ])
    await assert.rejects(stat(join(target, 'node_modules', path)), { code: 'ENOENT' });
  assert.equal(
    await readFile(join(target, 'node_modules/synthetic-extension/LICENSE'), 'utf8'),
    'Synthetic license',
  );
  assert.equal(
    await readFile(
      join(
        target,
        'node_modules/onnxruntime-node/bin/napi-v3/darwin/arm64/onnxruntime_binding.node',
      ),
      'utf8',
    ),
    'synthetic native binary',
  );
  const windowsTarget = join(root, 'windows-application');
  await copyEngineDependencies({
    root: source,
    target: windowsTarget,
    platform: 'win32',
    arch: 'x64',
  });
  assert.ok(
    (
      await stat(
        join(
          windowsTarget,
          'node_modules/onnxruntime-node/bin/napi-v3/win32/x64/onnxruntime_binding.node',
        ),
      )
    ).isFile(),
  );
  await assert.rejects(
    stat(join(windowsTarget, 'node_modules/onnxruntime-node/bin/napi-v3/darwin')),
    { code: 'ENOENT' },
  );
  assert.equal(
    JSON.parse(
      await readFile(
        join(target, 'node_modules/synthetic-extension/node_modules/synthetic-helper/package.json'),
        'utf8',
      ),
    ).version,
    '2.0.0',
  );
  await rm(source, { recursive: true });
  await writeFile(
    join(target, 'probe.mjs'),
    'const name = process.argv[2]; console.log((await import(name)).default);',
  );
  for (const args of [['probe.mjs', 'synthetic-extension'], ['node_modules/.bin/probe']]) {
    const result = await promisify(execFile)(process.execPath, args, {
      cwd: target,
      env: { PATH: process.env.PATH },
    });
    assert.equal(result.stdout.trim(), '42');
  }
});

async function fixture(t, extra) {
  const root = await mkdtemp(join(tmpdir(), 'nod-runtime-assets-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, 'source');
  const resourcesPath = join(root, 'resources');
  const cacheRoot = join(root, 'cache');
  await mkdir(source);
  await mkdir(resourcesPath);
  const files = [];
  for (const path of [
    'manifest.json',
    'lima/bin/limactl',
    'docker-host/docker/docker',
    'docker-guest.tar.gz',
    'lima/share/lima/lima-guestagent.Linux-aarch64.gz',
  ]) {
    const target = join(source, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, `Synthetic fixture ${path}`);
    files.push({
      path,
      bytes: (await stat(target)).size,
      mode: 0o644,
      sha256: await assetHash(target),
    });
  }
  const entries = files.map((file) => file.path);
  if (extra) entries.push(...(await extra({ root, source })));
  const archivePath = join(root, 'runtime.tar.gz');
  await create(
    {
      cwd: source,
      file: archivePath,
      portable: true,
      noMtime: true,
      gzip: true,
      preservePaths: true,
    },
    entries,
  );
  const release = {
    version: 1,
    platform: 'darwin-arm64',
    id: createHash('sha256').update(JSON.stringify(files)).digest('hex'),
    archive: { bytes: (await stat(archivePath)).size, sha256: await assetHash(archivePath) },
    files,
  };
  await writeFile(join(resourcesPath, 'runtime-release.json'), JSON.stringify(release));
  return { root, source, archivePath, resourcesPath, cacheRoot, release };
}

test('runtime extraction rejects traversal, symlinks and oversized content without changing files outside its staging directory', async (t) => {
  const options = await fixture(t, async ({ root }) => {
    await writeFile(join(root, 'outside.txt'), 'unchanged');
    return ['../outside.txt'];
  });
  await assert.rejects(installRuntimeArchive(options));
  assert.equal(await readFile(join(options.root, 'outside.txt'), 'utf8'), 'unchanged');
  assert.equal(await findRuntimeAssets(options), undefined);
  await assert.rejects(stat(join(options.cacheRoot, options.release.id, '.ready.json')), {
    code: 'ENOENT',
  });
  await assert.rejects(stat(join(options.cacheRoot, options.release.id, 'outside.txt')), {
    code: 'ENOENT',
  });
  for (const extra of [
    async ({ source }) => {
      await symlink('/tmp/nod-outside-fixture', join(source, 'unexpected'));
      return ['unexpected'];
    },
    async ({ source }) => {
      await writeFile(join(source, 'oversized'), Buffer.alloc(2 * 1024 * 1024));
      return ['oversized'];
    },
  ]) {
    const rejected = await fixture(t, extra);
    await assert.rejects(installRuntimeArchive(rejected));
    assert.equal(await findRuntimeAssets(rejected), undefined);
    await assert.rejects(stat(join(rejected.cacheRoot, rejected.release.id, '.ready.json')), {
      code: 'ENOENT',
    });
    for (const name of ['unexpected', 'oversized'])
      await assert.rejects(stat(join(rejected.cacheRoot, rejected.release.id, name)), {
        code: 'ENOENT',
      });
  }
});

test('first-run runtime resolves its exact download after a cache miss and restarts offline', async (t) => {
  const options = await fixture(t);
  const signal = new AbortController().signal;
  const requests = [];
  const bytes = await readFile(options.archivePath);
  let resolutions = 0;
  const installed = await ensureRuntimeAssets({
    ...options,
    signal,
    resolveDownloadUrl: async (release, receivedSignal) => {
      assert.deepEqual(release, options.release);
      assert.equal(receivedSignal, signal);
      resolutions++;
      return 'https://releases.example.invalid/exact-runtime';
    },
    fetch: async (url) => {
      requests.push(url);
      return requests.length === 1
        ? new Response(null, {
            status: 302,
            headers: { location: 'https://assets.example.invalid/exact-runtime' },
          })
        : new Response(bytes);
    },
  });
  assert.equal(resolutions, 1);
  assert.equal(await findRuntimeAssets(options), installed);
  const offline = async () => {
    throw new Error('A verified cache must not access the network.');
  };
  assert.equal(
    await ensureRuntimeAssets({ ...options, resolveDownloadUrl: offline, fetch: offline }),
    installed,
  );
});

test('runtime installation refuses insufficient storage without removing saved caches and can retry', async (t) => {
  const options = await fixture(t);
  const saved = join(options.cacheRoot, 'previous-runtime');
  await mkdir(saved, { recursive: true });
  await writeFile(join(saved, 'saved'), 'preserved');
  const archiveHash = await assetHash(options.archivePath);
  await assert.rejects(
    installRuntimeArchive({
      ...options,
      inspectDisk: async () => ({ bavail: 1n, bsize: 4096n }),
    }),
    (error) => {
      assert.deepEqual([error.code, error.freeBytes], ['RUNTIME_DISK_SPACE', 4096]);
      assert.ok(error.neededBytes > 512 * 1024 ** 2);
      return true;
    },
  );
  assert.deepEqual((await readdir(options.cacheRoot)).sort(), ['previous-runtime']);
  assert.equal(await findRuntimeAssets(options), undefined);
  assert.equal(await readFile(join(saved, 'saved'), 'utf8'), 'preserved');
  assert.equal(await assetHash(options.archivePath), archiveHash);
  const installed = await installRuntimeArchive({
    ...options,
    inspectDisk: async () => ({ bavail: 1024n ** 3n, bsize: 4096n }),
  });
  assert.equal(await findRuntimeAssets(options), installed);
  assert.equal(await readFile(join(saved, 'saved'), 'utf8'), 'preserved');
});

test(
  'Chromium downloads hand redirects back, resume a range, stop on abort and name network errors',
  { skip: process.platform === 'linux' && !process.env.DISPLAY },
  async (t) => {
    const { createServer: createHttpServer } = await import('node:http');
    const directory = await mkdtemp(join(tmpdir(), 'nod-chromium-fetch-'));
    const body = Buffer.alloc(1024 * 1024, 'synthetic runtime bytes ');
    let followed = 0;
    let slowClosed;
    const slowEnded = new Promise((resolve) => {
      slowClosed = resolve;
    });
    const server = createHttpServer((request, response) => {
      if (request.url === '/start') return response.writeHead(302, { location: '/file' }).end();
      if (request.url === '/reset') return response.writeHead(205).end();
      if (request.url === '/slow') {
        response.writeHead(200);
        const timer = setInterval(() => response.write(body.subarray(0, 16 * 1024)), 20);
        response.on('close', () => {
          clearInterval(timer);
          slowClosed();
        });
        return;
      }
      followed++;
      const start = Number(/^bytes=(\d+)-$/.exec(request.headers.range ?? '')?.[1] ?? 0);
      response.writeHead(
        start ? 206 : 200,
        start ? { 'content-range': `bytes ${start}-${body.length - 1}/${body.length}` } : {},
      );
      response.end(body.subarray(start));
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const closed = createServer();
    await new Promise((resolve) => closed.listen(0, '127.0.0.1', resolve));
    const refused = closed.address().port;
    await new Promise((resolve) => closed.close(resolve));
    t.after(async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      await rm(directory, { recursive: true, force: true });
    });
    const script = join(directory, 'probe.mjs');
    await writeFile(
      script,
      `import { app } from 'electron';
import { createHash } from 'node:crypto';
import { chromiumFetch } from ${JSON.stringify(new URL('../main/chromium-fetch.mjs', import.meta.url).href)};
app.setPath('userData', ${JSON.stringify(join(directory, 'user-data'))});
app.dock?.hide();
const origin = process.env.NOD_FETCH_ORIGIN;
const result = {};
app.whenReady().then(async () => {
  const redirect = await chromiumFetch(origin + '/start', { redirect: 'manual' });
  result.redirect = { status: redirect.status, location: redirect.headers.get('location') };
  const ranged = await chromiumFetch(origin + '/file', { redirect: 'manual', headers: { range: 'bytes=1000-' } });
  const bytes = Buffer.from(await ranged.arrayBuffer());
  result.ranged = { status: ranged.status, range: ranged.headers.get('content-range'), length: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  const reset = await chromiumFetch(origin + '/reset', { redirect: 'manual' });
  result.reset = { status: reset.status, body: reset.body };
  const controller = new AbortController();
  const slow = await chromiumFetch(origin + '/slow', { redirect: 'manual', signal: controller.signal });
  const reader = slow.body.getReader();
  await reader.read();
  controller.abort(new Error('synthetic stop'));
  result.aborted = await reader.read().then(() => 'kept reading', (error) => error.message);
  result.refused = await chromiumFetch('http://127.0.0.1:${refused}/', { redirect: 'manual' }).then(() => 'answered', (error) => error.code);
  process.stdout.write('NOD_FETCH_RESULT=' + JSON.stringify(result) + '\\n');
  app.exit(0);
}).catch((error) => {
  process.stderr.write(error.stack + '\\n');
  app.exit(1);
});
`,
    );
    const environment = {
      ...process.env,
      NOD_FETCH_ORIGIN: `http://127.0.0.1:${server.address().port}`,
    };
    delete environment.ELECTRON_RUN_AS_NODE;
    const { default: electron } = await import('../node_modules/electron/index.js');
    const output = await new Promise((resolve, reject) =>
      execFile(
        electron,
        [script],
        { env: environment, timeout: 60_000, windowsHide: true },
        (error, stdout) => (error ? reject(error) : resolve(stdout)),
      ),
    );
    const result = JSON.parse(/NOD_FETCH_RESULT=([^\r\n]+)/.exec(output)[1]);
    assert.deepEqual(result.redirect, {
      status: 302,
      location: `${environment.NOD_FETCH_ORIGIN}/file`,
    });
    assert.deepEqual(result.ranged, {
      status: 206,
      range: `bytes 1000-${body.length - 1}/${body.length}`,
      length: body.length - 1000,
      sha256: createHash('sha256').update(body.subarray(1000)).digest('hex'),
    });
    assert.equal(followed, 1);
    assert.deepEqual(result.reset, { status: 205, body: null });
    assert.notEqual(result.aborted, 'kept reading');
    await slowEnded;
    assert.equal(result.refused, 'ERR_CONNECTION_REFUSED');
  },
);

test('runtime download rejects an insecure redirect without fetching it or leaving partial bytes', async (t) => {
  const options = await fixture(t);
  options.release.url = 'https://runtime.example.invalid/fixture.tar.gz';
  await writeFile(
    join(options.resourcesPath, 'runtime-release.json'),
    JSON.stringify(options.release),
  );
  const request = t.mock.method(
    globalThis,
    'fetch',
    async () => new Response(null, { status: 302, headers: { location: 'http://unsafe.invalid' } }),
  );
  await assert.rejects(ensureRuntimeAssets(options));
  assert.equal(request.mock.callCount(), 1);
  assert.deepEqual(await readdir(options.cacheRoot), [options.release.id]);
  for (const file of options.release.files)
    await assert.rejects(stat(join(options.cacheRoot, options.release.id, file.path)), {
      code: 'ENOENT',
    });
});

test('a runtime download that failed names the reason and its code', async (t) => {
  const { startupErrorFacts } = await import('../../src/shared/startup-feedback-facts.mjs');
  for (const [request, reason, status, shown] of [
    [
      async () => {
        throw new TypeError('fetch failed', { cause: { code: 'ENOTFOUND' } });
      },
      'network',
      undefined,
      'connection',
    ],
    [
      async () => {
        throw Object.assign(new Error('net::ERR_INTERNET_DISCONNECTED'), {
          code: 'ERR_INTERNET_DISCONNECTED',
        });
      },
      'network',
      undefined,
      'connection',
    ],
    [async () => new Response('refused', { status: 403 }), 'unknown', 403, 'HTTP 403'],
    [async () => new Response('damaged'), 'unknown', undefined, 'incorrect header check'],
  ]) {
    const options = await fixture(t);
    await assert.rejects(
      ensureRuntimeAssets({
        ...options,
        downloadUrl: 'https://runtime.example.invalid/fixture.tar.gz',
        fetch: request,
      }),
      (error) => {
        const facts = startupErrorFacts(error);
        assert.deepEqual(
          [error.code, failureReason(error), facts.code, facts.httpStatus],
          ['NOD_RUNTIME_DOWNLOAD_FAILED', reason, 'NOD_RUNTIME_DOWNLOAD_FAILED', status],
        );
        assert.ok(error.message.includes(shown), error.message);
        assert.equal(ownerAction(error), undefined);
        return true;
      },
    );
  }
});

test('runtime files become ready only after their own bytes verify, and a mismatched file never does', async (t) => {
  const options = await fixture(t);
  const bytes = await readFile(options.archivePath);
  const assets = await openRuntimeAssets({
    ...options,
    downloadUrl: 'https://runtime.example.invalid/fixture.tar.gz',
    fetch: async () => new Response(bytes),
  });
  for (const file of options.release.files) {
    await assets.ready(file.path);
    assert.equal(await assetHash(join(assets.root, file.path)), file.sha256);
  }
  assert.equal(await assets.done, assets.root);
  const tampered = await fixture(t);
  tampered.release.files[1].sha256 = 'f'.repeat(64);
  tampered.release.id = createHash('sha256')
    .update(JSON.stringify(tampered.release.files))
    .digest('hex');
  const rejected = await openRuntimeAssets({
    ...tampered,
    downloadUrl: 'https://runtime.example.invalid/fixture.tar.gz',
    fetch: async () => new Response(await readFile(tampered.archivePath)),
  });
  await assert.rejects(rejected.ready(tampered.release.files[1].path), (error) => {
    assert.match(error.cause.message, /SHA-256/);
    assert.ok(error.cause.message.includes(tampered.release.files[1].path));
    return true;
  });
  await assert.rejects(rejected.done);
  assert.equal(await findRuntimeAssets(tampered), undefined);
  await assert.rejects(stat(join(rejected.root, tampered.release.files[1].path)), {
    code: 'ENOENT',
  });
  await assert.rejects(stat(join(rejected.root, '.ready.json')), { code: 'ENOENT' });
});

test('runtime download keeps a slow connection going and resumes its saved bytes after data stops arriving', async (t) => {
  const slowly = (bytes, init) => {
    const size = Math.ceil(bytes.length / 10);
    let sent = 0;
    return new Response(
      new ReadableStream({
        async pull(controller) {
          await new Promise((resolve) => setTimeout(resolve, 40));
          if (sent >= bytes.length) return controller.close();
          controller.enqueue(bytes.subarray(sent, sent + size));
          sent += size;
        },
      }),
      init,
    );
  };
  const options = await fixture(t);
  const bytes = await readFile(options.archivePath);
  const slow = await openRuntimeAssets({
    ...options,
    stallTimeout: 300,
    downloadUrl: 'https://runtime.example.invalid/fixture.tar.gz',
    fetch: async () => slowly(bytes),
  });
  assert.equal(await slow.done, slow.root);
  await Promise.all(
    ['resumes', 'ignores', 'refuses'].map(async (server) => {
      const stalled = await fixture(t);
      const archive = await readFile(stalled.archivePath);
      const half = Math.floor(archive.length / 2);
      const downloadUrl = 'https://runtime.example.invalid/fixture.tar.gz';
      const stuck = await openRuntimeAssets({
        ...stalled,
        stallTimeout: 300,
        downloadUrl,
        fetch: async (url, { signal }) =>
          new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(archive.subarray(0, half));
                signal.addEventListener('abort', () => controller.error(signal.reason));
              },
            }),
          ),
      });
      await assert.rejects(stuck.done, /stopped receiving data/);
      const partial = `${stalled.release.id}.${stalled.release.archive.sha256.slice(0, 12)}.download`;
      const saved = await readdir(stalled.cacheRoot);
      assert.ok(saved.includes(partial));
      assert.ok(saved.every((name) => [partial, stalled.release.id].includes(name)));
      assert.equal(await findRuntimeAssets(stalled), undefined);
      if (server !== 'resumes')
        await writeFile(join(stalled.cacheRoot, partial), Buffer.alloc(half));
      const ranges = [];
      const resumed = await openRuntimeAssets({
        ...stalled,
        stallTimeout: 300,
        downloadUrl,
        fetch: async (url, { headers }) => {
          ranges.push(headers.range);
          if (server === 'resumes')
            return slowly(archive.subarray(half), {
              status: 206,
              headers: { 'content-range': `bytes ${half}-${archive.length - 1}/${archive.length}` },
            });
          if (server === 'refuses' && headers.range) return new Response(null, { status: 416 });
          return slowly(archive);
        },
      });
      assert.equal(await resumed.done, resumed.root);
      assert.deepEqual(
        ranges,
        server === 'refuses' ? [`bytes=${half}-`, undefined] : [`bytes=${half}-`],
      );
      assert.deepEqual(await readdir(stalled.cacheRoot), [stalled.release.id]);
    }),
  );
});

test('a complete saved runtime installs offline after a late connection failure or cancellation', async (t) => {
  for (const interruption of ['connection', 'cancelled']) {
    for (const retry of ['known-url', 'resolver']) {
      await t.test(`${interruption}: ${retry}`, async (t) => {
        const options = await fixture(t);
        const bytes = await readFile(options.archivePath);
        const controller = new AbortController();
        let connection;
        let requests = 0;
        const download = await openRuntimeAssets({
          ...options,
          signal: controller.signal,
          downloadUrl: 'https://runtime.example.invalid/fixture.tar.gz',
          fetch: async (url, { signal }) => {
            requests++;
            return new Response(
              new ReadableStream({
                start(stream) {
                  connection = stream;
                  stream.enqueue(bytes);
                  signal.addEventListener('abort', () => stream.error(signal.reason), {
                    once: true,
                  });
                },
              }),
            );
          },
        });
        await Promise.all(options.release.files.map((file) => download.ready(file.path)));
        const failure = new Error('Synthetic late connection failure');
        if (interruption === 'connection') connection.error(failure);
        else controller.abort(failure);
        await assert.rejects(download.done);
        const partial = join(
          options.cacheRoot,
          `${options.release.id}.${options.release.archive.sha256.slice(0, 12)}.download`,
        );
        assert.equal((await stat(partial)).size, options.release.archive.bytes);
        assert.equal(await assetHash(partial), options.release.archive.sha256);
        assert.equal(requests, 1);
        let resolutions = 0;
        const installed = await ensureRuntimeAssets({
          ...options,
          ...(retry === 'known-url'
            ? { downloadUrl: 'https://runtime.example.invalid/fixture.tar.gz' }
            : {}),
          resolveDownloadUrl: async () => {
            resolutions++;
            throw new Error('Synthetic offline release lookup');
          },
          fetch: async () => {
            requests++;
            throw new Error('Synthetic offline download');
          },
        });
        assert.equal(requests, 1);
        assert.equal(resolutions, 0);
        assert.equal(await findRuntimeAssets(options), installed);
        for (const file of options.release.files)
          assert.equal(await assetHash(join(installed, file.path)), file.sha256);
        await assert.rejects(stat(partial), { code: 'ENOENT' });
      });
    }
  }
});

test('a corrupt complete saved runtime is refused before network work and keeps other caches', async (t) => {
  for (const corruption of ['hash', 'size']) {
    const options = await fixture(t);
    const bytes = await readFile(options.archivePath);
    const bad =
      corruption === 'size' ? Buffer.concat([bytes, Buffer.from('extra')]) : Buffer.from(bytes);
    if (corruption === 'hash') bad[30] ^= 1;
    const partial = join(
      options.cacheRoot,
      `${options.release.id}.${options.release.archive.sha256.slice(0, 12)}.download`,
    );
    const kept = join(options.cacheRoot, 'previous-runtime');
    await mkdir(kept, { recursive: true });
    await writeFile(join(kept, 'saved'), 'Synthetic previous runtime');
    await writeFile(partial, bad);
    let requests = 0;
    await assert.rejects(
      ensureRuntimeAssets({
        ...options,
        resolveDownloadUrl: async () => {
          requests++;
          throw new Error('The saved bytes must be checked before a lookup.');
        },
        fetch: async () => {
          requests++;
          throw new Error('The saved bytes must be checked before a download.');
        },
      }),
      /integrity check/,
    );
    assert.equal(requests, 0);
    await assert.rejects(stat(partial), { code: 'ENOENT' });
    assert.equal(await findRuntimeAssets(options), undefined);
    assert.equal(await readFile(join(kept, 'saved'), 'utf8'), 'Synthetic previous runtime');
  }
});

test('a verified saved archive survives a storage error or cancellation until an explicit retry', async (t) => {
  for (const interruption of ['storage', 'cancelled']) {
    const options = await fixture(t);
    const partial = join(
      options.cacheRoot,
      `${options.release.id}.${options.release.archive.sha256.slice(0, 12)}.download`,
    );
    await mkdir(options.cacheRoot);
    await copyFile(options.archivePath, partial);
    const controller = new AbortController();
    const failure = new Error('Synthetic saved archive cancellation');
    const offline = async () => assert.fail('A complete saved archive must not use the network.');
    await assert.rejects(
      ensureRuntimeAssets({
        ...options,
        signal: controller.signal,
        resolveDownloadUrl: offline,
        fetch: offline,
        ...(interruption === 'storage'
          ? { inspectDisk: async () => ({ bavail: 0n, bsize: 4096n }) }
          : { onStatus: (value) => value.phase === 'installing' && controller.abort(failure) }),
      }),
      interruption === 'storage' ? { code: 'RUNTIME_DISK_SPACE' } : (error) => error === failure,
    );
    assert.equal(await assetHash(partial), options.release.archive.sha256);
    assert.equal(await findRuntimeAssets(options), undefined);
    const installed = await ensureRuntimeAssets({
      ...options,
      resolveDownloadUrl: offline,
      fetch: offline,
    });
    assert.equal(await findRuntimeAssets(options), installed);
    await assert.rejects(stat(partial), { code: 'ENOENT' });
  }
});

test('a saved archive still needs every file hash to pass before the runtime is ready', async (t) => {
  const options = await fixture(t);
  options.release.files[1].sha256 = 'f'.repeat(64);
  options.release.id = createHash('sha256')
    .update(JSON.stringify(options.release.files))
    .digest('hex');
  const partial = join(
    options.cacheRoot,
    `${options.release.id}.${options.release.archive.sha256.slice(0, 12)}.download`,
  );
  await mkdir(options.cacheRoot);
  await copyFile(options.archivePath, partial);
  const offline = () => assert.fail('File verification must use the saved archive.');
  const assets = await openRuntimeAssets({
    ...options,
    resolveDownloadUrl: offline,
    fetch: offline,
  });
  await assert.rejects(assets.ready(options.release.files[1].path));
  await assert.rejects(assets.done);
  assert.equal(await findRuntimeAssets(options), undefined);
  await assert.rejects(stat(join(assets.root, '.ready.json')), { code: 'ENOENT' });
  await assert.rejects(stat(join(assets.root, options.release.files[1].path)), { code: 'ENOENT' });
});

test('a resumed download saves the response while extraction waits for the disk', async (t) => {
  const options = await fixture(t);
  const saved = Buffer.alloc(1024 * 1024, 1);
  const tail = Buffer.from('end');
  const path = join(options.cacheRoot, 'incomplete');
  await mkdir(options.cacheRoot);
  await writeFile(path, saved);
  const bytes = saved.length + tail.length;
  const { stream } = await resumableDownload(
    'https://runtime.example.invalid/fixture.tar.gz',
    path,
    {
      bytes,
      fetch: async () =>
        new Response(tail, {
          status: 206,
          headers: { 'content-range': `bytes ${saved.length}-${bytes - 1}/${bytes}` },
        }),
    },
  );
  const chunks = [];
  for await (const chunk of stream({ signal: t.signal })) {
    if (!chunks.length) {
      for (let i = 0; i < 100 && (await stat(path)).size < bytes; i++)
        await new Promise((resolve) => setTimeout(resolve, 10));
      assert.equal((await stat(path)).size, bytes);
    }
    chunks.push(chunk);
  }
  assert.deepEqual(Buffer.concat(chunks), Buffer.concat([saved, tail]));
});

test('a runtime download discards a corrupt prefix when decoding fails during a resume', async (t) => {
  for (const prefix of [1024 * 1024, 16]) {
    const options = await fixture(t);
    const archive = options.release.archive;
    archive.bytes += prefix;
    const partial = join(
      options.cacheRoot,
      `${options.release.id}.${archive.sha256.slice(0, 12)}.download`,
    );
    await mkdir(options.cacheRoot);
    await writeFile(partial, Buffer.alloc(prefix));
    let cancelled = false;
    const download = await openRuntimeAssets({
      ...options,
      downloadUrl: 'https://runtime.example.invalid/fixture.tar.gz',
      stallTimeout: 1000,
      fetch: async (url, { headers, signal }) => {
        assert.equal(headers.range, `bytes=${prefix}-`);
        return new Response(
          new ReadableStream({
            start(controller) {
              signal.addEventListener('abort', () => controller.error(signal.reason));
            },
            cancel() {
              cancelled = true;
            },
          }),
          {
            status: 206,
            headers: { 'content-range': `bytes ${prefix}-${archive.bytes - 1}/${archive.bytes}` },
          },
        );
      },
    });
    await assert.rejects(download.done, (error) => error.cause?.code === 'Z_DATA_ERROR');
    assert.equal(cancelled, true);
    await assert.rejects(stat(partial), { code: 'ENOENT' });
  }
});

test('a short saved download survives an offline lookup and resumes only on an explicit retry', async (t) => {
  const options = await fixture(t);
  const bytes = await readFile(options.archivePath);
  const half = Math.floor(bytes.length / 2);
  const partial = join(
    options.cacheRoot,
    `${options.release.id}.${options.release.archive.sha256.slice(0, 12)}.download`,
  );
  await mkdir(options.cacheRoot);
  await writeFile(partial, bytes.subarray(0, half));
  let resolutions = 0;
  let requests = 0;
  await assert.rejects(
    ensureRuntimeAssets({
      ...options,
      resolveDownloadUrl: async () => {
        resolutions++;
        throw new Error('Synthetic offline lookup');
      },
      fetch: async () => {
        requests++;
        assert.fail('A failed lookup must not start a download.');
      },
    }),
    /Synthetic offline lookup/,
  );
  assert.deepEqual(await readFile(partial), bytes.subarray(0, half));
  assert.equal(resolutions, 1);
  assert.equal(requests, 0);
  const installed = await ensureRuntimeAssets({
    ...options,
    resolveDownloadUrl: async () => {
      resolutions++;
      return 'https://runtime.example.invalid/fixture.tar.gz';
    },
    fetch: async (url, { headers }) => {
      requests++;
      assert.equal(headers.range, `bytes=${half}-`);
      return new Response(bytes.subarray(half), {
        status: 206,
        headers: { 'content-range': `bytes ${half}-${bytes.length - 1}/${bytes.length}` },
      });
    },
  });
  assert.equal(resolutions, 2);
  assert.equal(requests, 1);
  assert.equal(await findRuntimeAssets(options), installed);
});

test('a complete saved archive must be a regular file before offline recovery can use it', async (t) => {
  for (const kind of ['link', 'directory']) {
    const options = await fixture(t);
    const partial = join(
      options.cacheRoot,
      `${options.release.id}.${options.release.archive.sha256.slice(0, 12)}.download`,
    );
    await mkdir(options.cacheRoot);
    if (kind === 'link') await symlink(options.archivePath, partial, 'file');
    else await mkdir(partial);
    const inode = (await stat(options.archivePath)).ino;
    let lookups = 0;
    await assert.rejects(
      ensureRuntimeAssets({
        ...options,
        resolveDownloadUrl: async () => {
          lookups++;
          throw new Error('Synthetic offline lookup');
        },
        fetch: () => assert.fail('An unavailable lookup must not start a request.'),
      }),
      /Synthetic offline lookup/,
    );
    assert.equal(lookups, 1);
    const metadata = await lstat(partial);
    assert.equal(kind === 'link' ? metadata.isSymbolicLink() : metadata.isDirectory(), true);
    assert.equal((await stat(options.archivePath)).ino, inode);
    assert.equal(await assetHash(options.archivePath), options.release.archive.sha256);
    assert.equal(await findRuntimeAssets(options), undefined);
  }
});

test('concurrent offline retries do not open a saved archive after another caller consumes it', async (t) => {
  const options = await fixture(t);
  const partial = join(
    options.cacheRoot,
    `${options.release.id}.${options.release.archive.sha256.slice(0, 12)}.download`,
  );
  await mkdir(options.cacheRoot);
  await copyFile(options.archivePath, partial);
  const offline = () => assert.fail('A complete saved archive must not use the network.');
  const filesystem = createRequire(import.meta.url)('node:fs');
  const original = filesystem.createReadStream;
  const gate = Promise.withResolvers();
  const caller = new AsyncLocalStorage();
  const readers = new Set();
  let held = false;
  const read = t.mock.method(filesystem, 'createReadStream', (path, settings) => {
    if (path === partial && !readers.has(caller.getStore())) {
      readers.add(caller.getStore());
      if (readers.size === 2) {
        held = true;
        return Readable.from(
          (async function* () {
            await gate.promise;
            yield* original(path, settings);
          })(),
          { objectMode: false },
        );
      }
    }
    return original(path, settings);
  });
  syncBuiltinESMExports();
  try {
    const install = (id) =>
      caller
        .run(id, () =>
          ensureRuntimeAssets({ ...options, resolveDownloadUrl: offline, fetch: offline }),
        )
        .then(
          (value) => ({ value }),
          (error) => ({ error }),
        );
    const first = install('first');
    const second = install('second');
    await Promise.race([first, second]);
    gate.resolve();
    const results = await Promise.all([first, second]);
    for (const result of results) assert.ifError(result.error);
    const installed = results[0].value;
    assert.equal(results[1].value, installed);
    assert.equal(readers.size, 1);
    assert.equal(held, false);
    assert.equal(await findRuntimeAssets(options), installed);
    assert.deepEqual(await readdir(options.cacheRoot), [options.release.id]);
    for (const file of options.release.files)
      assert.equal(await assetHash(join(installed, file.path)), file.sha256);
  } finally {
    gate.resolve();
    read.mock.restore();
    syncBuiltinESMExports();
  }
});

test('an offline retry uses the installed cache if another caller already consumed the saved archive', async (t) => {
  const options = await fixture(t);
  const partial = join(
    options.cacheRoot,
    `${options.release.id}.${options.release.archive.sha256.slice(0, 12)}.download`,
  );
  await mkdir(options.cacheRoot);
  await copyFile(options.archivePath, partial);
  const filesystem = createRequire(import.meta.url)('node:fs/promises');
  const original = filesystem.lstat;
  const gate = Promise.withResolvers();
  const entered = Promise.withResolvers();
  const caller = new AsyncLocalStorage();
  const inspect = t.mock.method(filesystem, 'lstat', async (path, settings) => {
    if (path === partial && caller.getStore() === 'waiting') {
      entered.resolve();
      await gate.promise;
    }
    return original(path, settings);
  });
  syncBuiltinESMExports();
  try {
    const offline = () => assert.fail('A completed concurrent install must not use the network.');
    const install = () =>
      ensureRuntimeAssets({ ...options, resolveDownloadUrl: offline, fetch: offline });
    const waiting = caller.run('waiting', install).then(
      (value) => ({ value }),
      (error) => ({ error }),
    );
    await entered.promise;
    const installed = await caller.run('winner', install);
    gate.resolve();
    const result = await waiting;
    assert.ifError(result.error);
    assert.equal(result.value, installed);
    assert.equal(await findRuntimeAssets(options), installed);
    assert.deepEqual(await readdir(options.cacheRoot), [options.release.id]);
  } finally {
    gate.resolve();
    inspect.mock.restore();
    syncBuiltinESMExports();
  }
});

test('runtime download rejects corrupt bytes, cleans its download and allows a verified retry', async (t) => {
  const options = await fixture(t);
  options.release.url = 'https://runtime.example.invalid/fixture.tar.gz';
  await writeFile(
    join(options.resourcesPath, 'runtime-release.json'),
    JSON.stringify(options.release),
  );
  const bytes = await readFile(options.archivePath);
  const corrupt = Buffer.from(bytes);
  corrupt[30] ^= 1;
  const request = t.mock.method(globalThis, 'fetch', async () => new Response(corrupt));
  await assert.rejects(ensureRuntimeAssets(options));
  assert.deepEqual(await readdir(options.cacheRoot), [options.release.id]);
  assert.equal(await findRuntimeAssets(options), undefined);
  request.mock.mockImplementation(async () => new Response(bytes));
  const installed = await ensureRuntimeAssets(options);
  assert.equal(await findRuntimeAssets(options), installed);
  assert.deepEqual(await readdir(options.cacheRoot), [options.release.id]);
  for (const mismatch of ['bytes', 'sha256']) {
    const damaged = await fixture(t);
    if (mismatch === 'bytes') damaged.release.archive.bytes++;
    else damaged.release.archive.sha256 = 'f'.repeat(64);
    await assert.rejects(
      ensureRuntimeAssets({
        ...damaged,
        downloadUrl: 'https://runtime.example.invalid/fixture.tar.gz',
        fetch: async () => new Response(await readFile(damaged.archivePath)),
      }),
      (error) => {
        assert.match(error.cause.message, mismatch === 'bytes' ? /size/ : /SHA-256/);
        return true;
      },
    );
    assert.equal(await findRuntimeAssets(damaged), undefined);
    await assert.rejects(stat(join(damaged.cacheRoot, damaged.release.id, '.ready.json')), {
      code: 'ENOENT',
    });
    assert.ok((await readdir(damaged.cacheRoot)).every((name) => name === damaged.release.id));
  }
});

test(
  'workload firewall refresh blocks private TCP traffic without interrupting public connections',
  {
    skip:
      process.env.NOD_TEST_RUNTIME_NETWORK !== '1' ||
      process.platform !== 'linux' ||
      process.getuid?.() !== 0,
  },
  async (t) => {
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const { protectNetworks } = await import('../runtime/guest-config.mjs');
    const root = await mkdtemp(join(tmpdir(), 'nod-firewall-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    await writeFile(join(root, 'firewall'), protectNetworks);
    await writeFile(
      join(root, 'probe.py'),
      String.raw`import json, os, select, socket, subprocess, sys, time
from pathlib import Path
root = Path(sys.argv[1])
def run(*args):
    return subprocess.run(args, check=True, text=True, capture_output=True)
for name, interface, network in [('workload', 'nod-workspace', '172.31.81'), ('target', 'nod-fixture', '10.70.0')]:
    run('ip', 'netns', 'add', name)
    run('ip', '-n', name, 'link', 'set', 'lo', 'up')
    run('ip', 'link', 'add', interface, 'type', 'veth', 'peer', 'name', name)
    run('ip', 'link', 'set', name, 'netns', name)
    run('ip', 'addr', 'add', network+'.1/24', 'dev', interface)
    run('ip', 'link', 'set', interface, 'up')
    run('ip', '-n', name, 'addr', 'add', network+'.2/24', 'dev', name)
    run('ip', '-n', name, 'link', 'set', name, 'up')
    run('ip', '-n', name, 'route', 'add', 'default', 'via', network+'.1')
run('ip', '-n', 'target', 'addr', 'add', '93.184.216.34/32', 'dev', 'target')
run('ip', 'route', 'add', '93.184.216.34/32', 'via', '10.70.0.2')
run('sysctl', '-w', 'net.ipv4.ip_forward=1')
run('iptables', '-N', 'DOCKER-USER')
run('iptables', '-A', 'FORWARD', '-j', 'DOCKER-USER')
server = subprocess.Popen(['ip', 'netns', 'exec', 'target', 'python3', '-u', '-c', '''
import socketserver
class Echo(socketserver.StreamRequestHandler):
    def handle(self):
        while line := self.rfile.readline():
            self.wfile.write(line)
            self.wfile.flush()
server = socketserver.ThreadingTCPServer(('0.0.0.0',19090), Echo)
print('ready', flush=True)
server.serve_forever()
'''], stdout=subprocess.PIPE, text=True)
assert server.stdout.readline().strip() == 'ready'
clients = []
def connect(address):
    process = subprocess.Popen(['ip', 'netns', 'exec', 'workload', 'python3', '-u', '-c', '''
import json, socket, sys
try:
    connection = socket.create_connection((sys.argv[1],19090), timeout=0.5)
except OSError:
    print('false', flush=True)
    sys.exit()
print('true', flush=True)
for line in sys.stdin:
    try:
        connection.sendall(line.encode())
        print(json.dumps(connection.recv(4096) == line.encode()), flush=True)
    except OSError:
        print('false', flush=True)
''', address], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    clients.append(process)
    assert select.select([process.stdout], [], [], 3)[0]
    return process, json.loads(process.stdout.readline())
def echo(process):
    process.stdin.write('synthetic-probe\n')
    process.stdin.flush()
    assert select.select([process.stdout], [], [], 3)[0]
    return json.loads(process.stdout.readline())
try:
    prior_private, connected = connect('10.70.0.2')
    assert connected and echo(prior_private)
    run('bash', str(root/'firewall'))
    assert not echo(prior_private), 'Existing forbidden private connection survived protection'
    assert not connect('10.70.0.2')[1]
    public, connected = connect('93.184.216.34')
    assert connected and echo(public)
    wrapper = root/'bin'
    wrapper.mkdir()
    for name in ['iptables', 'iptables-restore']:
        executable = run('which', name).stdout.strip()
        (wrapper/name).write_text('#!/bin/bash\n'+(
            'cat > "$NOD_PROBE/transaction"\ntouch "$NOD_PROBE/paused"\nwhile [ ! -f "$NOD_PROBE/released" ]; do sleep 0.01; done\nexec '+executable+' "$@" < "$NOD_PROBE/transaction"\n'
            if name == 'iptables-restore' else
            executable+' "$@"\nresult=$?\nif [ "$1" = -F ] && [ "$2" = NOD-WORKLOADS ]; then\ntouch "$NOD_PROBE/paused"\nwhile [ ! -f "$NOD_PROBE/released" ]; do sleep 0.01; done\nfi\nexit "$result"\n'))
        (wrapper/name).chmod(0o755)
    refresh = subprocess.Popen(['bash', str(root/'firewall')], env={**os.environ, 'PATH':str(wrapper)+':'+os.environ['PATH'], 'NOD_PROBE':str(root)})
    deadline = time.monotonic()+5
    while not (root/'paused').exists() and time.monotonic() < deadline:
        time.sleep(0.01)
    assert (root/'paused').exists()
    try:
        assert not connect('10.70.0.2')[1], 'Private TCP connection opened during refresh'
        assert echo(public), 'Public response traffic stopped during refresh'
    finally:
        (root/'released').touch()
        assert refresh.wait(timeout=5) == 0
    assert not connect('10.70.0.2')[1]
    assert echo(public)
    print(json.dumps({'privateBlocked':True, 'publicPreserved':True, 'oldPrivateRevoked':True}))
finally:
    for process in clients+[server]:
        process.terminate()
        process.wait(timeout=3)
`,
    );
    const { stdout } = await promisify(execFile)(
      'unshare',
      [
        '--fork',
        '--kill-child=KILL',
        '--pid',
        '--mount-proc',
        '--net',
        '--mount',
        'bash',
        '-euc',
        'mount --make-rprivate /; mkdir -p /run/netns; mount -t tmpfs tmpfs /run/netns; exec python3 "$1/probe.py" "$1"',
        'nod-firewall-fixture',
        root,
      ],
      {
        timeout: 30_000,
        env: { PATH: process.env.PATH, LANG: 'C' },
      },
    );
    assert.deepEqual(JSON.parse(stdout), {
      privateBlocked: true,
      publicPreserved: true,
      oldPrivateRevoked: true,
    });
  },
);

const windowsOnly = { skip: process.platform === 'win32' };

async function macRuntimePrepare(home, assets, overrides = {}) {
  const { availablePort, execute, waitFor, stageGuestImage, guestDiskIsEmpty } =
    await import('../runtime/index.mjs');
  const source = await readFile(new URL('../runtime/index.mjs', import.meta.url), 'utf8');
  return runInNewContext(
    `${source
      .slice(
        source.indexOf('export async function whenAnswering('),
        source.indexOf('export async function preloadRuntimeImages('),
      )
      .replace('export ', '')}; prepare`,
    {
      ...(await import('../runtime/guest-config.mjs')),
      ...(await import('../runtime/computer.mjs')),
      ...(await import('../../src/shared/failures.mjs')),
      process: { platform: 'darwin', arch: process.arch },
      console,
      constants,
      resolve,
      join,
      basename,
      dirname,
      delimiter,
      createHash,
      randomBytes,
      mkdir,
      chmod,
      readFile,
      access,
      stat,
      writeFile,
      writeState,
      movePath,
      removePath,
      setAside,
      keepDamagedFile,
      homedir: () => home,
      totalmem: () => 6 * 1024 ** 3,
      hostCpus: () => [{}, {}],
      availablePort,
      stageGuestImage,
      guestDiskIsEmpty,
      fileHash: assetHash,
      execute,
      waitFor,
      delay: async () => {},
      rescued: new Set(),
      grown: new Set(),
      spaceNeeded: new Map(),
      computerProcesses: async () => [],
      stopComputer: async () => {},
      requireSpace: async () => {},
      openRuntimeAssets: async () => ({
        root: assets,
        paths: [],
        ready: async () => {},
        done: Promise.resolve(assets),
      }),
      ...overrides,
    },
  );
}

const mebibyte = 1024 ** 2;
const kernelLine = (mode, id = 'a1b2c3d4-e5f6-4711-8899-aabbccddeeff', options = ' console=tty1') =>
  `\tlinux\t/vmlinuz-7.0.0-38-generic root=PARTUUID=${id} ${mode} ${options}\n`;

function syntheticDisk({
  state = 3,
  features = 0x10000,
  magic = 0xef53,
  signature = 'EFI PART',
  lines = [kernelLine('ro'), kernelLine('ro', undefined, 'recovery nomodeset')],
  at = 0x6000,
} = {}) {
  const disk = Buffer.alloc(12 * mebibyte);
  disk.write(signature, 512, 'latin1');
  disk.writeBigUInt64LE(2n, 584);
  disk.writeUInt32LE(128, 592);
  disk.writeUInt32LE(128, 596);
  const partition = (index, id, start, bytes) => {
    const entry = 1024 + index * 128;
    disk.write(id, entry + 16, 'hex');
    disk.writeBigUInt64LE(BigInt(start / 512), entry + 32);
    disk.writeBigUInt64LE(BigInt((start + bytes) / 512 - 1), entry + 40);
  };
  partition(0, 'd4c3b2a1f6e511478899aabbccddeeff', 6 * mebibyte, 5 * mebibyte);
  partition(12, '00112233445566778899aabbccddeeff', mebibyte, 5 * mebibyte - 1024);
  partition(14, '0f'.repeat(16), 11 * mebibyte, 512 * 1024);
  for (const start of [mebibyte, 6 * mebibyte]) disk.writeUInt16LE(magic, start + 1024 + 0x38);
  disk.writeUInt16LE(state, 6 * mebibyte + 1024 + 0x3a);
  disk.writeUInt32LE(features, 6 * mebibyte + 1024 + 0x64);
  disk.write(JSON.stringify({ volumes: { workspace: 'Notes' } }), 7 * mebibyte);
  disk.write(lines.join(''), mebibyte + at, 'latin1');
  return disk;
}

function openDisk(bytes) {
  if (bytes[0] === 0x7b) return JSON.parse(bytes);
  const { volumes } = JSON.parse(
    bytes.toString('utf8', 7 * mebibyte, bytes.indexOf(0, 7 * mebibyte)),
  );
  const superblock = 6 * mebibyte + 1024;
  const marked =
    bytes.readUInt16LE(superblock + 0x3a) & 2 && bytes.readUInt32LE(superblock + 0x64) & 0x10000;
  return { boots: !marked || !/vmlinuz\S* \S+ ro\s/.test(bytes.toString('latin1')), volumes };
}

async function computerFixture(t, { platform = 'darwin', guest = { boots: true } } = {}) {
  const { copyRescueVolumes, guestConfiguration, openRescueDisk } =
    await import('../runtime/guest-config.mjs');
  const root = await realpath(await mkdtemp(join(tmpdir(), 'nod-computer-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const assets = join(root, 'assets');
  const image = JSON.stringify({ ...guest, volumes: {} });
  await mkdir(assets, { recursive: true });
  await writeFile(join(assets, 'guest.img'), image);
  await writeFile(
    join(assets, 'manifest.json'),
    JSON.stringify({
      version: 1,
      platform: `${platform}-${process.arch}`,
      guest: { file: 'guest.img', sha256: createHash('sha256').update(image).digest('hex') },
      dockerGuest: { file: 'docker-guest.tar.gz', sha256: '2'.repeat(64) },
      images: ['workspace', 'browser', 'postgres'].map((name, index) => ({
        name,
        file: `images/${name}.tar.zst`,
        id: `sha256:${String(index).repeat(64)}`,
        sha256: '3'.repeat(64),
      })),
    }),
  );
  const { finishRuntime } = await import('../runtime/index.mjs');
  const profile = (home) => join(home, 'Library/nod');
  const id = (text) => createHash('sha256').update(text).digest('hex').slice(0, 12);
  const machine = { calls: [], running: undefined, stalls: 0, unanswered: 0, space: undefined };
  const fixture = {
    root,
    assets,
    machine,
    profile,
    id,
    home: join(root, 'home'),
    statePath: () => join(profile(fixture.home), 'desktop-runtime/state.json'),
    state: async () => JSON.parse(await readFile(fixture.statePath(), 'utf8')),
    folders: () => readdir(join(fixture.home, '.nod-desktop')),
    async establish({ generation, volumes } = {}) {
      const dataRoot = profile(fixture.home);
      const folder = join(
        fixture.home,
        '.nod-desktop',
        id(generation ? `${dataRoot}\0${generation}` : dataRoot),
      );
      const instance = join(folder, 'nod');
      await mkdir(instance, { recursive: true });
      await mkdir(dirname(fixture.statePath()), { recursive: true });
      const disk = JSON.stringify({ boots: true, volumes: volumes ?? { workspace: 'Notes' } });
      await writeFile(join(instance, 'disk'), disk);
      await writeFile(join(instance, 'lima-version'), '2.2.0');
      await writeFile(
        join(instance, 'lima.yaml'),
        JSON.stringify({
          memory: '4GiB',
          mounts: [{ location: '/synthetic/old', mountPoint: '/opt/nod-assets', writable: false }],
        }),
      );
      await writeFile(
        fixture.statePath(),
        JSON.stringify({
          version: 1,
          generation,
          limaHome: folder,
          port: 54329,
          password: '3'.repeat(64),
          initializing: false,
        }),
      );
      return { instance, disk, folder };
    },
    async open(options = {}) {
      const prepare = await macRuntimePrepare(fixture.home, assets, {
        process: { platform, arch: process.arch, env: {} },
        access: (path, ...args) =>
          path === '/dev/kvm' ? Promise.resolve() : access(path, ...args),
        guestConfiguration: (value) => guestConfiguration({ ...value, platform }),
        computerProcesses: async (instance) =>
          machine.running === instance ? [{ pid: 1, agent: true }] : [],
        stopComputer: async (instance, { force } = {}) => {
          if (machine.running !== instance) return;
          machine.calls.push(force ? 'kill' : 'stop');
          machine.running = undefined;
        },
        cloneDisk: async (source, target) => {
          await mkdir(dirname(target), { recursive: true });
          await copyFile(source, target);
        },
        virtualDisk: async () => ({ bytes: machine.bytes ?? 0 }),
        requireSpace: async (...args) => machine.space?.(...args),
        ...machine.session,
        execute: async (command, args, { env, input }) => {
          const instance = join(env.LIMA_HOME, 'nod');
          const disk = join(instance, 'disk');
          if (args[0] === 'ps') await machine.finish?.();
          if (args[0] === 'image') return args.at(-1);
          if (args[0] === 'inspect') return 'running 0 false 0 ';
          if (args[0] === 'volume') {
            const { volumes } = openDisk(await readFile(disk));
            const { root } = await fixture.state();
            return Object.keys(volumes)
              .map((name) => `nod-${name}-${id(root)}`)
              .join('\n');
          }
          if (args[0] === 'run' && args.at(-1) === 'infinity')
            machine.identity = /nod-workspace-(\w+):/.exec(args.join(' '))[1];
          if (args[0] === 'start') {
            machine.calls.push('start');
            const config = JSON.parse(await readFile(join(instance, 'lima.yaml'), 'utf8'));
            assert.deepEqual(config.mounts, [
              { location: assets, mountPoint: '/opt/nod-assets', writable: false },
            ]);
            await access(join(instance, 'lima-version'));
            if (machine.running === instance) return '';
            const bytes = Number(config.disk.replace('GiB', '')) * 1024 ** 3;
            assert.ok(bytes >= (machine.bytes ?? 0));
            machine.bytes = bytes;
            for (const { name } of config.additionalDisks ?? [])
              await access(join(env.LIMA_HOME, '_disks', name, 'datadisk'));
            if (!existsSync(disk)) await rename(join(instance, 'image'), disk);
            machine.running = instance;
            await machine.start?.();
            if (machine.stalls-- > 0 || !openDisk(await readFile(disk)).boots)
              throw Object.assign(new Error('Synthetic stall'), {
                code: 'NOD_COMPUTER_BOOT_STALLED',
              });
          }
          if (args[0] === 'shell') {
            assert.equal(machine.running, instance);
            if (machine.unanswered-- > 0)
              throw Object.assign(new Error('Synthetic refused connection'), { exitCode: 255 });
            const old = join(env.LIMA_HOME, '_disks/rescue/datadisk');
            if (input === openRescueDisk) return '3';
            if (input === copyRescueVolumes) {
              const { volumes } = openDisk(await readFile(old));
              await writeFile(disk, JSON.stringify({ boots: true, volumes }));
              return '0';
            }
          }
          return '';
        },
        finishRuntime,
      });
      const { notice } = await prepare(
        {
          dataRoot: profile(fixture.home),
          resourcesPath: root,
          preserveRuntimeCache: true,
          ...options,
        },
        () => {},
      );
      return notice ? { notice } : 'ready';
    },
  };
  return fixture;
}

test('guest images publish only verified complete bytes and keep the previous image after a failed or cancelled copy', async (t) => {
  const { stageGuestImage } = await import('../runtime/index.mjs');
  const root = await mkdtemp(join(tmpdir(), 'nod-stage-guest-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, 'guest.img');
  const target = join(root, 'image');
  const bytes = Buffer.alloc(2 * 1024 * 1024, 7);
  const hash = createHash('sha256').update(bytes).digest('hex');
  await writeFile(source, bytes);
  await writeFile(target, 'Synthetic previous image');
  await assert.rejects(
    stageGuestImage(source, target, '0'.repeat(64)),
    /does not match its manifest/,
  );
  assert.equal(await readFile(target, 'utf8'), 'Synthetic previous image');
  const fs = await import('node:fs');
  const createWriteStream = fs.default.createWriteStream;
  const controller = new AbortController();
  const writer = t.mock.method(fs.default, 'createWriteStream', (...args) => {
    const stream = createWriteStream(...args);
    stream.once('open', () => controller.abort(new Error('Synthetic copy stop')));
    return stream;
  });
  syncBuiltinESMExports();
  try {
    await assert.rejects(stageGuestImage(source, target, hash, controller.signal), {
      name: 'AbortError',
    });
  } finally {
    writer.mock.restore();
    syncBuiltinESMExports();
  }
  assert.equal(await readFile(target, 'utf8'), 'Synthetic previous image');
  assert.deepEqual((await readdir(root)).sort(), ['guest.img', 'image']);
  await stageGuestImage(source, target, hash);
  assert.deepEqual(await readFile(target), bytes);
});

test('empty guest disk recovery checks all bytes and leaves links and cancelled checks alone', async (t) => {
  const { guestDiskIsEmpty } = await import('../runtime/index.mjs');
  const root = await mkdtemp(join(tmpdir(), 'nod-empty-disk-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const disk = join(root, 'disk');
  const bytes = Buffer.alloc(2 * 1024 * 1024 + 17);
  await writeFile(disk, bytes);
  assert.equal(await guestDiskIsEmpty(disk), true);
  bytes[bytes.length - 1] = 1;
  await writeFile(disk, bytes);
  assert.equal(await guestDiskIsEmpty(disk), false);
  const link = join(root, 'link');
  await symlink(disk, link);
  assert.equal(await guestDiskIsEmpty(link), false);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(guestDiskIsEmpty(disk, controller.signal), { name: 'AbortError' });
});

test('an existing private computer opens with its files when its settings are missing, damaged or from another home folder', async (t) => {
  const write = (path, text) => (fixture) => writeFile(path(fixture), text);
  const state = (fixture) => fixture.statePath();
  const lima = (fixture) => join(fixture.instance, 'lima.yaml');
  const mounts = [{ location: '/', mountPoint: '/host', writable: true }];
  for (const [name, change, generation] of [
    ['unchanged', () => {}],
    ['no state', (fixture) => rm(fixture.statePath())],
    ['empty state', write(state, '')],
    ['cut state', write(state, '{"version":1,"limaHo')],
    ['state without values', write(state, '{"version":1}')],
    ['no computer settings', (fixture) => rm(join(fixture.instance, 'lima.yaml'))],
    ['empty computer settings', write(lima, '')],
    ['cut computer settings', write(lima, '{"mounts":[')],
    ['other folder access', write(lima, JSON.stringify({ mounts }))],
    ['second computer of a profile', () => {}, 'a'.repeat(32)],
    ['renamed home folder', (fixture) => fixture.move()],
    ['renamed home folder and a second computer', (fixture) => fixture.move(), 'a'.repeat(32)],
  ])
    await t.test(name, async (t) => {
      const fixture = await computerFixture(t);
      const identity = fixture.id(fixture.profile(fixture.home));
      const { instance, disk, folder } = await fixture.establish({ generation });
      await change({
        ...fixture,
        instance,
        async move() {
          await rename(fixture.home, `${fixture.home}-new`);
          fixture.home = `${fixture.home}-new`;
        },
      });
      for (let start = 0; start < 2; start++) {
        assert.equal(await fixture.open(), 'ready');
        assert.equal(fixture.machine.identity, identity);
        assert.deepEqual(await fixture.folders(), [basename(folder)]);
        const current = join(fixture.home, '.nod-desktop', basename(folder), 'nod');
        assert.equal(fixture.machine.running, current);
        assert.equal(await readFile(join(current, 'disk'), 'utf8'), disk);
        fixture.machine.running = undefined;
      }
    });
});

test(
  'damaged private computer settings are kept once before new ones replace them',
  windowsOnly,
  async (t) => {
    const { replaceComputer } = await import('../runtime/index.mjs');
    const damaged = [
      '',
      '{"version":1,"limaHo',
      'null',
      JSON.stringify({ version: 1, port: 54329 }),
      JSON.stringify({ version: 1, password: '3'.repeat(64) }),
    ];
    const establish = async (t) => {
      const fixture = await computerFixture(t);
      const { instance, disk } = await fixture.establish();
      const folder = dirname(fixture.statePath());
      return {
        ...fixture,
        folder,
        copies: async () => {
          const names = (await readdir(folder)).filter((name) => name.includes('.damaged-'));
          const files = [];
          for (const name of names)
            if ((await stat(join(folder, name))).isFile())
              files.push(await readFile(join(folder, name), 'utf8'));
          return files.sort();
        },
        async start(text) {
          if (text !== undefined) await writeFile(fixture.statePath(), text, { mode: 0o600 });
          fixture.machine.running = undefined;
          assert.equal(await fixture.open(), 'ready');
          assert.equal(await readFile(join(instance, 'disk'), 'utf8'), disk);
          assert.match((await fixture.state()).password, /^[a-f0-9]{64}$/);
        },
      };
    };
    await t.test('each damaged file is kept once', async (t) => {
      const { copies, folder, start } = await establish(t);
      await start();
      assert.deepEqual(await copies(), []);
      for (const [index, text] of damaged.entries())
        for (let again = 0; again < 2; again++) {
          await start(text);
          assert.deepEqual(await copies(), damaged.slice(0, index + 1).sort());
        }
      for (const name of await readdir(folder))
        if (name.includes('.damaged-'))
          assert.equal((await stat(join(folder, name))).mode & 0o777, 0o600);
    });
    await t.test('an old copy that cannot be read does not stop the start', async (t) => {
      const { copies, folder, start } = await establish(t);
      await mkdir(join(folder, 'state.json.damaged-20260101000000-abcdef'));
      await start('{');
      assert.deepEqual(await copies(), ['{']);
    });
    await t.test('a reset keeps the damaged file too', async (t) => {
      const { copies, home, profile, state, statePath } = await establish(t);
      await writeFile(statePath(), '{');
      await replaceComputer({ dataRoot: profile(home) });
      assert.deepEqual(await copies(), ['{']);
      assert.deepEqual(await state(), { version: 1, initializing: true });
    });
    for (const [name, target, mode] of [
      ['settings without a copy are not replaced', 'folder', 0o500],
      ['settings that cannot be read are not replaced', 'file', 0],
    ])
      await t.test(name, { skip: process.getuid?.() === 0 }, async (t) => {
        const { copies, folder, open, statePath } = await establish(t);
        await writeFile(statePath(), '{', { mode: 0o600 });
        const path = target === 'folder' ? folder : statePath();
        const { mode: before } = await stat(path);
        await chmod(path, mode);
        await assert.rejects(open(), { code: 'EACCES' });
        await chmod(path, before);
        assert.equal(await readFile(statePath(), 'utf8'), '{');
        assert.deepEqual(await copies(), []);
      });
  },
);

test('a profile never opens the private computer of another profile', async (t) => {
  const fixture = await computerFixture(t);
  const { instance, disk, folder } = await fixture.establish();
  const saved = await readFile(fixture.statePath(), 'utf8');
  const other = join(fixture.home, 'Library/other');
  await mkdir(join(other, 'desktop-runtime'), { recursive: true });
  await writeFile(join(other, 'desktop-runtime/state.json'), saved);
  assert.equal(await fixture.open({ dataRoot: other }), 'ready');
  assert.notEqual(fixture.machine.running, instance);
  assert.equal(fixture.machine.identity, fixture.id(other));
  assert.equal((await fixture.folders()).length, 2);
  assert.equal(await readFile(join(folder, 'nod/disk'), 'utf8'), disk);
});

test('a computer that is gone with unmoved saved data is waited for, not replaced', async (t) => {
  const fixture = await computerFixture(t);
  const { instance, disk } = await fixture.establish();
  const database = { pendingMove: true };
  const away = join(fixture.root, 'away');
  for (const lose of [
    () => rename(join(instance, 'disk'), away),
    () => rename(dirname(instance), `${away}-folder`),
  ]) {
    await lose();
    for (let start = 0; start < 2; start++)
      await assert.rejects(fixture.open({ database }), (error) => {
        assert.equal(error.code, 'NOD_DATABASE_MOVE_FAILED');
        assert.ok(error.message.includes(instance));
        return true;
      });
    assert.deepEqual(fixture.machine.calls, []);
    assert.equal(existsSync(join(instance, 'image')), false);
    if (existsSync(away)) await rename(away, join(instance, 'disk'));
  }
  await rm(dirname(instance), { recursive: true });
  await rename(`${away}-folder`, dirname(instance));
  const onMoving = () => {
    throw new Error('Synthetic move');
  };
  await assert.rejects(fixture.open({ database, onMoving }), /Synthetic move/);
  fixture.machine.finish = async () => {
    database.pendingMove = false;
  };
  assert.equal(await fixture.open({ database }), 'ready');
  assert.equal(await readFile(join(instance, 'disk'), 'utf8'), disk);
  fixture.machine.running = undefined;
  await rm(join(instance, 'disk'));
  assert.ok((await fixture.open({ database })).notice);
});

function freshStart(stop) {
  const database = {
    pendingMove: false,
    keepComputer: true,
    computerKept: async () => {
      if (stop.at === 'database') throw stop.error;
      database.keepComputer = undefined;
    },
  };
  return database;
}

test(
  'an owner’s fresh start keeps the old computer under a new name, however often it is cut off',
  windowsOnly,
  async (t) => {
    const { computerPlaces, removeProfile, replaceComputer } = await import('../runtime/index.mjs');
    const { HOME } = process.env;
    t.after(() => (process.env.HOME = HOME));
    for (const platform of ['darwin', 'linux'])
      for (const [at, reset] of [
        ['start'],
        ['rename'],
        ['record'],
        ['database'],
        ['database', true],
      ])
        await t.test(`${platform}, cut off at the ${at}, reset ${reset}`, async (t) => {
          const fixture = await computerFixture(t, { platform });
          const { instance, disk, folder } = await fixture.establish();
          const dataRoot = fixture.profile(fixture.home);
          process.env.HOME = fixture.home;
          assert.deepEqual(await computerPlaces({ dataRoot }), [folder]);
          const stop = { at, error: new Error('Synthetic stop') };
          const database = freshStart(stop);
          fixture.machine.session = {
            setAside: async (path) => {
              if (stop.at === 'start') throw stop.error;
              await setAside(path);
              if (stop.at === 'rename') throw stop.error;
            },
            writeState: async (path, value) => {
              if (stop.at === 'record' && !existsSync(instance)) throw stop.error;
              await writeState(path, value);
            },
          };
          const notes = [];
          const onNote = (note) => notes.push(note);
          await assert.rejects(fixture.open({ database, onNote }), stop.error);
          if (at === 'database') assert.ok(notes[0].includes((await fixture.state()).keptPaths[0]));
          if (reset) await replaceComputer({ dataRoot });
          stop.at = undefined;
          const { notice } = await fixture.open({ database });
          const [kept] = (await fixture.state()).keptPaths;
          assert.ok(notice.includes(kept));
          assert.equal(dirname(kept), folder);
          assert.equal(database.keepComputer, undefined);
          const names = (await readdir(folder)).sort();
          assert.deepEqual(names, ['nod', basename(kept)]);
          assert.equal(await readFile(join(kept, 'disk'), 'utf8'), disk);
          assert.notEqual(await readFile(join(instance, 'disk'), 'utf8'), disk);
          for (let start = 0; start < 2; start++) {
            assert.equal((await fixture.open({ database })).notice?.includes(kept) ?? false, false);
            await replaceComputer({ dataRoot });
          }
          await fixture.open({ database });
          assert.deepEqual((await readdir(folder)).sort(), names);
          assert.equal(await readFile(join(kept, 'disk'), 'utf8'), disk);
          await removeProfile({ dataRoot });
          assert.equal(existsSync(folder), false);
        });
    await t.test('the old computer is gone', async (t) => {
      const fixture = await computerFixture(t);
      const { folder } = await fixture.establish();
      await rm(folder, { recursive: true });
      process.env.HOME = fixture.home;
      assert.deepEqual(await computerPlaces({ dataRoot: fixture.profile(fixture.home) }), []);
      const database = freshStart({});
      assert.equal(await fixture.open({ database }), 'ready');
      assert.equal(database.keepComputer, undefined);
      assert.deepEqual(await readdir(folder), ['nod']);
    });
  },
);

test('a first start uses a verified copy of the guest image and an unfinished one starts over', async (t) => {
  for (const platform of ['darwin', 'linux'])
    await t.test(platform, async (t) => {
      const fixture = await computerFixture(t, { platform });
      const instance = join(
        fixture.home,
        '.nod-desktop',
        fixture.id(fixture.profile(fixture.home)),
        'nod',
      );
      const image = await readFile(join(fixture.assets, 'guest.img'));
      await writeFile(join(fixture.assets, 'guest.img'), 'Synthetic damaged image');
      await assert.rejects(fixture.open(), /does not match its manifest/);
      assert.equal(existsSync(join(instance, 'image')), false);
      await writeFile(join(fixture.assets, 'guest.img'), image);
      fixture.machine.stalls = 2;
      await assert.rejects(fixture.open(), { code: 'NOD_COMPUTER_BOOT_STALLED' });
      assert.equal((await fixture.state()).initializing, true);
      await writeFile(join(instance, 'disk'), 'Synthetic incomplete disk');
      assert.equal(await fixture.open(), 'ready');
      assert.deepEqual(await readFile(join(instance, 'disk')), image);
      const saved = await fixture.state();
      assert.equal(saved.initializing, false);
      assert.deepEqual(saved.keptPaths, []);
      await writeFile(join(instance, 'disk'), Buffer.alloc(4096));
      assert.ok((await fixture.open()).notice);
      assert.deepEqual(await readFile(join(instance, 'disk')), image);
    });
});

test('a private computer that does not boot restarts once, then its files move to a new one and the old disk stays', async (t) => {
  const broken = JSON.stringify({ boots: false, volumes: { workspace: 'Notes' } });
  await t.test('a boot that stalls once', async (t) => {
    const fixture = await computerFixture(t);
    const { instance, disk } = await fixture.establish();
    fixture.machine.stalls = 1;
    assert.equal(await fixture.open(), 'ready');
    assert.deepEqual(fixture.machine.calls, ['start', 'kill', 'start']);
    assert.equal(await readFile(join(instance, 'disk'), 'utf8'), disk);
    assert.deepEqual((await fixture.state()).keptPaths, []);
  });
  await t.test('a disk that never boots', async (t) => {
    const fixture = await computerFixture(t);
    const { instance, folder } = await fixture.establish();
    await writeFile(join(instance, 'disk'), broken);
    const notes = [];
    const onNote = (note) => notes.push(note);
    fixture.machine.finish = async () => {
      throw Object.assign(new Error('Synthetic network'), { code: 'ERR_NETWORK_CHANGED' });
    };
    await assert.rejects(fixture.open({ onNote }), /Synthetic network/);
    fixture.machine.finish = undefined;
    const { notice } = await fixture.open({ onNote });
    assert.deepEqual(notes, [notice]);
    assert.equal((await fixture.open({ onNote })).notice, undefined);
    const { volumes } = JSON.parse(await readFile(join(instance, 'disk'), 'utf8'));
    assert.deepEqual(volumes, { workspace: 'Notes' });
    const saved = await fixture.state();
    assert.equal(saved.keptPaths.length, 1);
    assert.equal(dirname(saved.keptPaths[0]), folder);
    assert.ok(notice.includes(saved.keptPaths[0]));
    assert.equal(await readFile(join(saved.keptPaths[0], 'disk'), 'utf8'), broken);
    assert.equal(saved.rescue, undefined);
    assert.equal(saved.initializing, false);
    const config = JSON.parse(await readFile(join(instance, 'lima.yaml'), 'utf8'));
    assert.equal(config.additionalDisks, undefined);
    assert.equal(existsSync(join(folder, '_disks')), false);
  });
  await t.test('saved data that never moved out moves along', async (t) => {
    const fixture = await computerFixture(t);
    const { instance } = await fixture.establish();
    await writeFile(join(instance, 'disk'), broken);
    const database = { pendingMove: true };
    fixture.machine.finish = async () => {
      database.pendingMove = false;
    };
    assert.ok((await fixture.open({ database })).notice);
    const { volumes } = JSON.parse(await readFile(join(instance, 'disk'), 'utf8'));
    assert.deepEqual(volumes, { workspace: 'Notes' });
  });
  await t.test('a broken computer that boots', async (t) => {
    const fixture = await computerFixture(t);
    const { instance } = await fixture.establish();
    const failure = Object.assign(new Error('Synthetic damage'), {
      exitCode: 1,
      details: 'write /var/lib/docker/x: read-only file system',
    });
    fixture.machine.finish = async () => {
      if (!(await fixture.state()).keptPaths?.length) throw failure;
    };
    assert.ok((await fixture.open()).notice);
    assert.deepEqual(fixture.machine.calls.slice(0, 4), ['start', 'stop', 'start', 'kill']);
    assert.match(await readFile(join(instance, 'disk'), 'utf8'), /Notes/);
  });
  await t.test('a failure that stays in the new computer', async (t) => {
    const fixture = await computerFixture(t);
    const { folder } = await fixture.establish();
    fixture.machine.finish = async () => {
      throw Object.assign(new Error('Synthetic damage'), {
        exitCode: 1,
        details: 'open /var/lib/docker/x: input/output error',
      });
    };
    for (let start = 0; start < 3; start++)
      await assert.rejects(fixture.open(), /Synthetic damage/);
    assert.equal((await readdir(folder)).length, 2);
    fixture.machine.finish = undefined;
    assert.ok((await fixture.open()).notice);
    fixture.machine.running = undefined;
    await writeFile(join(folder, 'nod/disk'), broken);
    assert.ok((await fixture.open()).notice);
    assert.equal((await fixture.state()).keptPaths.length, 2);
  });
  await t.test('a new computer that breaks before its first use', async (t) => {
    const fixture = await computerFixture(t);
    fixture.machine.finish = async () => {
      throw new Error('Synthetic image failure');
    };
    await assert.rejects(fixture.open(), /Synthetic image failure/);
    const [folder] = await fixture.folders();
    const instance = join(fixture.home, '.nod-desktop', folder, 'nod');
    await writeFile(join(instance, 'disk'), broken);
    fixture.machine.finish = undefined;
    fixture.machine.running = undefined;
    assert.equal(await fixture.open(), 'ready');
    assert.deepEqual(await readdir(dirname(instance)), ['nod']);
    fixture.machine.running = undefined;
    await writeFile(join(instance, 'disk'), broken);
    assert.ok((await fixture.open()).notice);
    assert.equal((await readdir(dirname(instance))).length, 2);
  });
  await t.test('a new computer that does not boot either', async (t) => {
    const fixture = await computerFixture(t, { guest: { boots: false } });
    const { instance, folder } = await fixture.establish();
    await writeFile(join(instance, 'disk'), broken);
    await assert.rejects(fixture.open(), { code: 'NOD_COMPUTER_BOOT_STALLED' });
    assert.equal(await readFile(join(instance, 'disk'), 'utf8'), broken);
    assert.deepEqual(await readdir(folder), ['nod']);
    const saved = await fixture.state();
    assert.equal(saved.initializing, false);
    assert.deepEqual(saved.keptPaths, []);
  });
  await t.test('a move that was cut off', async (t) => {
    const kept = 'nod.damaged-20260102030405-abcdef';
    for (const [mark, renamed, record] of [
      [kept, false, 'saved'],
      [kept, true, 'saved'],
      [kept, true, 'lost'],
      ['', false, 'saved'],
    ]) {
      const fixture = await computerFixture(t);
      const { instance, folder, disk } = await fixture.establish();
      await mkdir(join(folder, '_disks/rescue', mark), { recursive: true });
      await writeFile(join(folder, '_disks/rescue/datadisk'), 'Synthetic copy');
      if (record === 'lost') await writeFile(fixture.statePath(), '');
      else
        await writeFile(
          fixture.statePath(),
          JSON.stringify({ ...(await fixture.state()), initializing: renamed }),
        );
      if (renamed) {
        await rename(instance, join(folder, kept));
        await mkdir(instance);
        await writeFile(join(instance, 'disk'), 'Synthetic unfinished computer');
      }
      assert.equal(await fixture.open(), 'ready');
      assert.equal(await readFile(join(instance, 'disk'), 'utf8'), disk);
      assert.deepEqual(await readdir(folder), ['nod']);
      const older = join(folder, 'nod.damaged-20250102030405-abcdef');
      await mkdir(older);
      await writeFile(fixture.statePath(), '');
      fixture.machine.running = undefined;
      assert.equal(await fixture.open(), 'ready');
      assert.deepEqual((await fixture.state()).keptPaths, [older]);
    }
  });
  await t.test('a failure that a new computer cannot help', async (t) => {
    const { execute } = await import('../runtime/commands.mjs');
    const folder = await mkdtemp(join(tmpdir(), 'nod-refused-'));
    t.after(() => rm(folder, { recursive: true, force: true }));
    await writeFile(join(folder, 'program'), '');
    const refused = await execute(join(folder, 'program'), []).catch((error) => error);
    const damaged = 'mkdir /synthetic/folder: read-only file system';
    for (const [name, failure, phase = 'finish', action] of [
      ['a full drive', { code: 'RUNTIME_DISK_SPACE' }],
      ['a failed data move', { code: 'NOD_DATABASE_MOVE_FAILED' }],
      ['a missing download', { step: 'assets' }],
      ['no network', { code: 'ERR_NETWORK_CHANGED' }],
      ['a refused program', refused],
      ['a refused file', { code: 'EPERM', syscall: 'open' }],
      ['a read-only drive', { code: 'EROFS', syscall: 'open' }],
      ['a program that was ended', { exitCode: null, details: '' }],
      ['an unknown reason', { exitCode: 125, details: 'exec format error' }],
      [
        'an unknown reason after a repair',
        { exitCode: 125, details: '', cause: { exitCode: 1, details: damaged } },
      ],
      ['a refused start', { exitCode: 1, details: damaged }, 'start'],
      [
        'a Mac without virtualization',
        {
          exitCode: 1,
          details:
            'Error Domain=VZErrorDomain Code=2 "Virtualization is not available on this hardware."',
        },
        'start',
        'virtualization',
      ],
    ])
      await t.test(name, async (t) => {
        const fixture = await computerFixture(t);
        const { instance, disk, folder } = await fixture.establish();
        const messages = [];
        fixture.machine[phase] = async () => {
          throw failure === refused
            ? refused
            : Object.assign(new Error('Synthetic failure'), failure);
        };
        await assert.rejects(
          fixture.open({ onStatus: ({ message }) => messages.push(message) }),
          (error) => (action ? ownerAction(error) === action : error.code === failure.code),
        );
        assert.equal(messages.join('\n').includes('Moving your files'), false);
        if (phase === 'start')
          assert.deepEqual(fixture.machine.calls, action ? ['start'] : ['start', 'kill', 'start']);
        assert.deepEqual(await readdir(folder), ['nod']);
        assert.equal(await readFile(join(instance, 'disk'), 'utf8'), disk);
      });
    await t.test('a reason that is logged after the start ended', async (t) => {
      const fixture = await computerFixture(t);
      const { instance } = await fixture.establish();
      const log = JSON.stringify({
        level: 'fatal',
        msg: 'Virtualization is not available on this hardware.',
      });
      fixture.machine.start = async () => {
        setTimeout(() => writeFileSync(join(instance, 'ha.stderr.log'), log), 300);
        throw Object.assign(new Error('Synthetic exit'), { exitCode: 1 });
      };
      await assert.rejects(fixture.open(), { code: 'NOD_VIRTUALIZATION_UNAVAILABLE' });
      assert.deepEqual(fixture.machine.calls, ['start']);
    });
  });
});

test('a disk that a full drive left read-only boots again after one change to its kernel lines', async (t) => {
  const changed = (before, after) => {
    assert.equal(after.length, before.length);
    const positions = [];
    for (let at = 0; at < before.length; at += 4096)
      if (!before.subarray(at, at + 4096).equals(after.subarray(at, at + 4096)))
        for (let byte = at; byte < at + 4096; byte++)
          if (before[byte] !== after[byte]) {
            assert.deepEqual([before[byte], after[byte]], [0x6f, 0x77]);
            positions.push(byte);
          }
    return positions.length;
  };
  const other = kernelLine('ro', '00000000-e5f6-4711-8899-aabbccddeeff');
  const run = async (t, options, { stalls = 0, running = false } = {}) => {
    const fixture = await computerFixture(t);
    const { instance } = await fixture.establish();
    if (running) await fixture.open();
    const path = join(instance, 'disk');
    const before = syntheticDisk(options);
    await writeFile(path, before);
    Object.assign(fixture.machine, { calls: [], stalls });
    await fixture.open();
    const { keptPaths } = await fixture.state();
    const after = await readFile(keptPaths.length ? join(keptPaths[0], 'disk') : path);
    if (keptPaths.length)
      assert.deepEqual(openDisk(await readFile(path)).volumes, { workspace: 'Notes' });
    return {
      calls: fixture.machine.calls,
      moved: keptPaths.length === 1,
      lines: changed(before, after),
    };
  };
  const rescue = ['kill', 'start', 'stop', 'start'];
  const twice = ['start', 'kill', 'start'];
  const writable = [kernelLine('rw'), kernelLine('rw')];
  for (const [name, options, calls, lines, machine] of [
    ['a disk left read-only', {}, ['start'], 2],
    ['a changed disk that still does not boot', {}, ['start', ...rescue], 2, { stalls: 1 }],
    ['a half-finished change', { lines: [writable[0], kernelLine('ro')] }, ['start'], 1],
    ['a writable disk with the same marks', { lines: writable }, ['start'], 0],
    ['a healthy disk after a power cut', { state: 1 }, ['start'], 0],
    ['a disk with an error and no leftover files', { features: 0 }, ['start'], 0],
    ['an unmarked disk that does not boot', { state: 1 }, twice, 2, { stalls: 1 }],
    ['kernel lines of another disk', { lines: [other] }, [...twice, ...rescue], 0],
    ['no partition table', { signature: 'EFI PORT' }, [...twice, ...rescue], 0],
    ['another file system', { magic: 0x4d44 }, [...twice, ...rescue], 0],
    ['a computer that still runs', {}, ['start'], 0, { running: true }],
  ])
    await t.test(name, async (t) => {
      const result = await run(t, options, machine);
      assert.deepEqual(result.calls, calls);
      assert.equal(result.lines, lines);
      assert.equal(result.moved, calls.length > 3);
    });
  await t.test('a kernel line across a read border', async (t) => {
    const { makeRootWritable } = await import('../runtime/computer.mjs');
    const root = await mkdtemp(join(tmpdir(), 'nod-kernel-line-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const path = join(root, 'disk');
    const mode = kernelLine('ro').indexOf(' ro ') + 1;
    for (const before of [0, 1, mode, mode + 1, mode + 2, mode + 3, kernelLine('ro').length]) {
      const disk = syntheticDisk({ at: 4 * mebibyte - before });
      await writeFile(path, disk);
      assert.equal(await makeRootWritable(path), 2);
      assert.equal(changed(disk, await readFile(path)), 2);
      assert.equal(await makeRootWritable(path), 0);
    }
  });
});

test('the private computer starts only when the host has room for it', async (t) => {
  const { requireSpace } = await import('../runtime/assets.mjs');
  const { ownerAction } = await import('../../src/shared/failures.mjs');
  const gigabyte = 1024 ** 3;
  let free = gigabyte;
  const inspect = async () => ({ bavail: free, bsize: 1 });
  await requireSpace('/synthetic', gigabyte, 'to run', inspect);
  await assert.rejects(requireSpace('/synthetic', 2 * gigabyte, 'to run', inspect), (error) => {
    assert.equal(ownerAction(error), 'free-space');
    return true;
  });
  const fixture = await computerFixture(t);
  const { instance, disk } = await fixture.establish();
  fixture.machine.space = async (...args) => requireSpace(...args.slice(0, 3), inspect);
  fixture.machine.session = { rescued: new Set(), spaceNeeded: new Map() };
  fixture.machine.stalls = 9;
  await assert.rejects(fixture.open(), { code: 'RUNTIME_DISK_SPACE' });
  assert.deepEqual(fixture.machine.calls, ['start', 'kill', 'start']);
  assert.equal(await readFile(join(instance, 'disk'), 'utf8'), disk);
  fixture.machine.calls = [];
  await assert.rejects(fixture.open(), { code: 'RUNTIME_DISK_SPACE' });
  assert.deepEqual(fixture.machine.calls, []);
  free = 100 * gigabyte;
  Object.assign(fixture.machine, { stalls: 2, running: undefined });
  assert.ok((await fixture.open()).notice);
  fixture.machine.running = undefined;
  fixture.machine.calls = [];
  free = 0;
  await assert.rejects(fixture.open(), { code: 'RUNTIME_DISK_SPACE' });
  assert.deepEqual(fixture.machine.calls, []);
});

test('a private computer whose own disk is full gets a larger one, or a new computer, never an endless reload', async (t) => {
  const { requireSpace } = await import('../runtime/assets.mjs');
  const gigabyte = 1024 ** 3;
  for (const [name, room, enough] of [
    ['more room helps', 10, (bytes) => bytes >= 80 * gigabyte],
    ['only a new computer helps', 100, (bytes, moved) => moved && bytes >= 80 * gigabyte],
    ['no room on this computer', 4, () => false],
  ])
    await t.test(name, async (t) => {
      const fixture = await computerFixture(t);
      const { machine } = fixture;
      const { folder } = await fixture.establish();
      let free = room * gigabyte;
      machine.space = async (...args) =>
        requireSpace(...args.slice(0, 3), async () => ({ bavail: free, bsize: 1 }));
      machine.session = { rescued: new Set(), grown: new Set(), spaceNeeded: new Map() };
      machine.finish = async () => {
        if (!enough(machine.bytes, (await fixture.state()).keptPaths?.length))
          throw Object.assign(new Error('Synthetic load'), {
            exitCode: 1,
            details: 'write /var/lib/docker/tmp/layer: no space left on device',
          });
      };
      if (room === 4) {
        for (let start = 0; start < 2; start++) {
          machine.calls = [];
          await assert.rejects(fixture.open(), (error) => {
            assert.equal(ownerAction(error), 'free-space');
            assert.equal(error.freeBytes, free);
            return true;
          });
          assert.deepEqual(machine.calls, start ? [] : ['start', 'start']);
        }
        free = 100 * gigabyte;
        machine.finish = undefined;
        machine.running = undefined;
        assert.equal(await fixture.open(), 'ready');
        return;
      }
      const opened = await fixture.open();
      assert.equal(machine.bytes, 80 * gigabyte);
      const moved = name === 'only a new computer helps';
      assert.equal(opened === 'ready', !moved);
      assert.equal((await readdir(folder)).length, moved ? 2 : 1);
      machine.running = undefined;
      assert.equal(await fixture.open(), 'ready');
      assert.equal(machine.bytes, 80 * gigabyte);
    });
});

test('Linux guests run under QEMU for the host architecture with only the read-only asset mount', async () => {
  const { guestConfiguration } = await import('../runtime/guest-config.mjs');
  for (const [hostArch, guestArch] of [
    ['x64', 'x86_64'],
    ['arm64', 'aarch64'],
  ]) {
    const config = guestConfiguration({
      assets: '/app/nod/resources/engine/runtime-assets',
      imageDigest: '1'.repeat(64),
      port: 54329,
      memory: 4,
      cpus: 2,
      arch: hostArch === 'x64' ? 'x86_64' : 'aarch64',
      platform: 'linux',
    });
    assert.equal(config.vmType, 'qemu');
    assert.equal(config.arch, guestArch);
    assert.equal(config.images[0].arch, guestArch);
    assert.deepEqual(config.mounts, [
      {
        location: '/app/nod/resources/engine/runtime-assets',
        mountPoint: '/opt/nod-assets',
        writable: false,
      },
    ]);
    assert.deepEqual(config.portForwards.at(-1), { guestPortRange: [1, 65535], ignore: true });
  }
  if (process.arch === 'x64')
    assert.equal(
      guestConfiguration({ assets: '/a', imageDigest: '1'.repeat(64), port: 1, memory: 3, cpus: 2 })
        .arch,
      'x86_64',
    );
});

test('Mac startup repairs existing guests before Docker, works without low-memory swap, and refuses failed or stopped protection', async (t) => {
  const { guestSwap, protectGuest, startEngine } = await import('../runtime/guest-config.mjs');
  for (const outcome of ['ready', 'no-module', 'failed', 'aborted', 'swap-failed', 'high-memory']) {
    await t.test(outcome, async () => {
      const root = await mkdtemp(join(tmpdir(), 'nod-guest-start-'));
      t.after(() => rm(root, { recursive: true, force: true }));
      const assets = join(root, 'assets');
      const dataRoot = join(root, 'profile');
      const identity = createHash('sha256').update(dataRoot).digest('hex').slice(0, 12);
      const limaHome = join(root, '.nod-desktop', identity);
      await mkdir(join(limaHome, 'nod'), { recursive: true });
      await mkdir(join(assets, 'lima/bin'), { recursive: true });
      await mkdir(join(dataRoot, 'desktop-runtime'), { recursive: true });
      await writeFile(join(assets, 'lima/bin/limactl'), 'Synthetic Lima executable');
      await writeFile(
        join(assets, 'manifest.json'),
        JSON.stringify({
          version: 1,
          platform: `darwin-${process.arch}`,
          guest: { file: 'guest.img', sha256: '1'.repeat(64) },
          dockerGuest: { file: 'docker-guest.tar.gz', sha256: '2'.repeat(64) },
          images: [],
        }),
      );
      await writeFile(
        join(dataRoot, 'desktop-runtime/state.json'),
        JSON.stringify({ version: 1, limaHome, port: 54329, password: '3'.repeat(64) }),
      );
      await writeFile(join(limaHome, 'nod/disk'), 'Synthetic owner data');
      const signal = new AbortController();
      const calls = [];
      const inputs = [];
      const prepare = await macRuntimePrepare(root, assets, {
        ...(outcome === 'high-memory' && { totalmem: () => 16 * 1024 ** 3 }),
        rescued: new Set([limaHome]),
        execute: async (command, args, options) => {
          calls.push(args[0]);
          if (args[0] === 'shell') {
            assert.deepEqual(Array.from(args), ['shell', 'nod', 'sudo', 'bash', '-s']);
            inputs.push(options.input);
            if (outcome === 'aborted') signal.abort(new Error('Synthetic stop'));
            if (
              outcome === 'failed' ||
              outcome === 'aborted' ||
              (outcome === 'swap-failed' && options.input === guestSwap)
            )
              throw Object.assign(new Error('Synthetic protection failure'), {
                details: 'Synthetic parser error',
              });
          }
          return outcome === 'no-module' && options.input === guestSwap ? 'zram-missing\n' : '';
        },
        finishRuntime: async ({ startGuest }) =>
          calls.push((await startGuest()).swap ? 'database-swap' : 'database'),
      });
      const options = {
        dataRoot,
        resourcesPath: root,
        preserveRuntimeCache: true,
        signal: signal.signal,
      };
      if (!['failed', 'aborted'].includes(outcome)) {
        await prepare(options, () => calls.push('starting'));
        assert.deepEqual(
          inputs,
          [protectGuest, startEngine, guestSwap].slice(0, outcome === 'high-memory' ? 2 : 3),
        );
        assert.deepEqual(calls, [
          'starting',
          'start',
          ...inputs.map(() => 'shell'),
          'info',
          outcome === 'ready' ? 'database-swap' : 'database',
        ]);
      } else {
        await assert.rejects(
          prepare(options, () => calls.push('starting')),
          outcome === 'aborted'
            ? /Synthetic stop/
            : {
                code: 'NOD_COMPUTER_PROTECTION_FAILED',
                details: 'Synthetic parser error',
              },
        );
        assert.deepEqual(inputs, [protectGuest]);
        assert.equal(calls.includes('info'), false);
      }
    });
  }
});

test('a failed container engine is restarted, then gets a new store that keeps every volume', async (t) => {
  const { execute } = await import('../runtime/index.mjs');
  const { rebuildStore, startEngine } = await import('../runtime/guest-config.mjs');
  const guest = async (t, damage) => {
    const root = await mkdtemp(join(tmpdir(), 'nod-guest-engine-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const store = join(root, 'docker');
    await mkdir(join(store, 'volumes/nod-postgres/_data'), { recursive: true });
    await mkdir(join(store, 'overlay2/layer'), { recursive: true });
    await writeFile(join(store, 'volumes/nod-postgres/_data/saved'), 'owner data');
    await writeFile(join(store, 'volumes/metadata.db'), damage === 'volumes' ? 'damaged' : 'ok');
    await writeFile(join(store, 'overlay2/state'), damage === 'layers' ? 'damaged' : 'ok');
    for (const name of ['unit', 'mounts']) await writeFile(join(root, name), '');
    for (const [name, script] of Object.entries({
      systemctl: `echo "$*" >> "${root}/calls"
sound() { ! grep -qs damaged "${store}/overlay2/state" "${store}/volumes/metadata.db"; }
case "$1" in
  start | restart) sound ;;
esac`,
      rm: `for arg; do shift; [ "$arg" = --one-file-system ] || set -- "$@" "$arg"; done
exec /bin/rm "$@"`,
      pgrep: 'exit 1',
      pkill: 'exit 1',
      journalctl: 'echo "Synthetic engine log"',
    }))
      await writeFile(join(root, name), `#!/bin/bash\n${script}\n`, { mode: 0o755 });
    const run = (script) =>
      execute('/usr/bin/env', ['bash', '-s'], {
        input: script
          .replaceAll('/var/lib/docker', store)
          .replaceAll('/run/lima-boot-done', join(root, 'unit'))
          .replaceAll('/etc/systemd/system/nod-docker.service', join(root, 'unit'))
          .replaceAll('/proc/', `${root}/`),
        env: { PATH: `${root}:/usr/bin:/bin` },
      });
    const calls = () => readFile(join(root, 'calls'), 'utf8');
    return { root, store, run, calls };
  };
  const kept = ({ store }) => readFile(join(store, 'volumes/nod-postgres/_data/saved'), 'utf8');

  await t.test('a working engine is left alone', async (t) => {
    const computer = await guest(t);
    await computer.run(startEngine);
    assert.doesNotMatch(await computer.calls(), /^(?:stop|restart)/m);
    assert.equal(existsSync(join(computer.store, 'overlay2')), true);
  });

  await t.test('a start says that the engine failed before a new store repairs it', async (t) => {
    const computer = await guest(t, 'layers');
    await assert.rejects(computer.run(startEngine), { exitCode: 65 });
    assert.equal(existsSync(join(computer.store, 'overlay2')), true);
    await computer.run(rebuildStore);
    assert.deepEqual(await readdir(computer.store), ['volumes']);
    assert.equal(await kept(computer), 'owner data');
    assert.deepEqual(
      (await readdir(computer.root)).filter((name) => name.includes('damaged')),
      [],
    );
  });

  await t.test('a damaged volume list is set aside without its volumes', async (t) => {
    const computer = await guest(t, 'volumes');
    await computer.run(rebuildStore);
    assert.deepEqual((await readdir(join(computer.store, 'volumes'))).sort(), [
      'metadata.db.damaged',
      'nod-postgres',
    ]);
    assert.equal(await kept(computer), 'owner data');
  });

  await t.test('a store that no engine opens is named and keeps its volumes', async (t) => {
    const computer = await guest(t);
    await writeFile(join(computer.root, 'systemctl'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    await assert.rejects(computer.run(rebuildStore), { exitCode: 65 });
    assert.equal(await kept(computer), 'owner data');
  });

  await t.test('a full disk is cleared without room for a new folder', async (t) => {
    const computer = await guest(t, 'layers');
    await writeFile(join(computer.root, 'mktemp'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    await computer.run(rebuildStore);
    assert.deepEqual(await readdir(computer.store), ['volumes']);
    assert.equal(await kept(computer), 'owner data');
  });

  await t.test('a disk that takes no writes keeps its engine running', async (t) => {
    const computer = await guest(t, 'layers');
    await writeFile(join(computer.root, 'touch'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    await assert.rejects(computer.run(rebuildStore));
    assert.equal(existsSync(join(computer.root, 'calls')), false);
    assert.equal(existsSync(join(computer.store, 'overlay2/layer')), true);
  });
});

test('a move counts files that lost their place and fails when the old disk has none of the owner’s volumes', async (t) => {
  const { execute } = await import('../runtime/index.mjs');
  const { copyRescueVolumes, openRescueDisk } = await import('../runtime/guest-config.mjs');
  const move = async (t, files) => {
    const root = await mkdtemp(join(tmpdir(), 'nod-guest-rescue-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const old = join(root, 'old');
    const next = join(root, 'new');
    await mkdir(join(old, 'lost+found'), { recursive: true });
    for (const file of files) {
      await mkdir(dirname(join(old, file)), { recursive: true });
      await writeFile(join(old, file), 'owner data');
    }
    const docker = join(root, 'docker');
    for (const [name, script] of Object.entries({
      docker: `[ "$2" = create ] && mkdir -p "${next}/$3" || echo "${next}/\${@: -1}"`,
      lsblk: 'printf "vdb1 100 part\\nvdb2 20 part\\n"',
      e2fsck: 'exit 4',
      mount: '',
      umount: '',
      sync: '',
    }))
      await writeFile(join(root, name), `#!/bin/bash\n${script}\n`, { mode: 0o755 });
    const run = (script) =>
      execute('/usr/bin/env', ['bash', '-s'], {
        input: script
          .replaceAll('/mnt/nod-rescue', old)
          .replaceAll('/usr/local/bin/docker', docker),
        env: { PATH: `${root}:/usr/bin:/bin`, TMPDIR: root },
      });
    const opened = await run(openRescueDisk).then(Number, () => undefined);
    const unread = await run(copyRescueVolumes).then(Number, () => undefined);
    return { opened, unread, volumes: await readdir(next).catch(() => []) };
  };
  const volumes = 'var/lib/docker/volumes';
  const workspace = `${volumes}/nod-workspace-1/_data/notes`;
  const healthy = await move(t, [workspace, `${volumes}/nod-tools-1/_data/tool`]);
  assert.ok(healthy.opened >= 0);
  assert.deepEqual([healthy.unread, healthy.volumes], [0, ['nod-tools-1', 'nod-workspace-1']]);
  const partly = await move(t, [workspace, 'lost+found/#12/notes', 'lost+found/#13']);
  assert.equal(partly.unread, 2);
  const none = await move(t, ['lost+found/#12/nod-workspace-1/_data/notes']);
  assert.deepEqual([none.opened, none.unread], [undefined, undefined]);
  const foreign = await move(t, [`${volumes}/other/_data/notes`]);
  assert.equal(foreign.unread, undefined);
});

test('a start stops a running computer only for new settings and waits while it still boots', async (t) => {
  const fixture = await computerFixture(t);
  const { instance, disk } = await fixture.establish();
  fixture.machine.running = instance;
  assert.equal(await fixture.open(), 'ready');
  assert.deepEqual(fixture.machine.calls, ['stop', 'start']);
  fixture.machine.calls = [];
  fixture.machine.unanswered = 3;
  assert.equal(await fixture.open(), 'ready');
  assert.deepEqual(fixture.machine.calls, ['start']);
  assert.equal(await readFile(join(instance, 'disk'), 'utf8'), disk);
  const controller = new AbortController();
  fixture.machine.finish = async () => {
    controller.abort(new Error('Synthetic stop'));
    throw new Error('Synthetic failure');
  };
  fixture.machine.calls = [];
  await assert.rejects(fixture.open({ signal: controller.signal }), /Synthetic failure/);
  assert.deepEqual(fixture.machine.calls, ['start']);
});

test('Mac image loading keeps verified files through late pack failure and explicit retry', async (t) => {
  for (const outcome of ['connection', 'cancelled', 'checksum']) {
    for (const retry of ['download', 'archive', 'directory']) {
      await t.test(`${outcome}: ${retry}`, async (t) => {
        const options = await fixture(t);
        const file = 'images/workspace.tar.zst';
        const image = {
          name: 'workspace',
          file,
          reference: 'nod-workspace:fixture',
          id: `sha256:${'4'.repeat(64)}`,
          sha256: createHash('sha256').update('Synthetic image').digest('hex'),
        };
        await mkdir(join(options.source, 'images'));
        await writeFile(join(options.source, file), 'Synthetic image');
        await writeFile(
          join(options.source, 'manifest.json'),
          JSON.stringify({
            version: 1,
            platform: `darwin-${process.arch}`,
            guest: { file: 'guest.img', sha256: '1'.repeat(64) },
            dockerGuest: { file: 'docker-guest.tar.gz', sha256: '2'.repeat(64) },
            images: [image],
          }),
        );
        options.release.files.push({ path: file, mode: 0o644 });
        for (const item of options.release.files) {
          item.bytes = (await stat(join(options.source, item.path))).size;
          item.sha256 = await assetHash(join(options.source, item.path));
        }
        options.release.id = createHash('sha256')
          .update(JSON.stringify(options.release.files))
          .digest('hex');
        await create(
          {
            cwd: options.source,
            file: options.archivePath,
            portable: true,
            noMtime: true,
            gzip: true,
          },
          options.release.files.map((item) => item.path),
        );
        options.release.archive = {
          bytes: (await stat(options.archivePath)).size,
          sha256: await assetHash(options.archivePath),
        };
        await writeFile(
          join(options.resourcesPath, 'runtime-release.json'),
          JSON.stringify(options.release),
        );
        let connection;
        const stream = new ReadableStream({ start: (controller) => (connection = controller) });
        const controller = new AbortController();
        let requests = 0;
        const assets = await openRuntimeAssets({
          ...options,
          release:
            outcome === 'checksum'
              ? {
                  ...options.release,
                  archive: { ...options.release.archive, sha256: 'f'.repeat(64) },
                }
              : options.release,
          signal: controller.signal,
          downloadUrl: 'https://runtime.example.invalid/fixture.tar.gz',
          fetch: async (url, { signal }) => {
            requests++;
            signal.addEventListener('abort', () => connection.error(signal.reason), { once: true });
            return new Response(stream);
          },
        });
        connection.enqueue(await readFile(options.archivePath));
        const interruption = new Error('Synthetic connection reset');
        let downloadError;
        let inode;
        let loaded = false;
        const prepare = await macRuntimePrepare(options.root, assets.root, {
          openRuntimeAssets: async () => assets,
          stageGuestImage: async () => {},
          execute: async (command, args) => {
            if (args[0] === 'image') {
              if (loaded) return image.id;
              throw new Error('Synthetic image is not installed.');
            }
            if (args.includes('load')) {
              inode = (await stat(join(assets.root, file))).ino;
              if (outcome === 'connection') connection.error(interruption);
              else if (outcome === 'cancelled') controller.abort(interruption);
              else connection.close();
              await assets.done.catch((error) => (downloadError = error));
              assert.equal(await assetHash(join(assets.root, file)), image.sha256);
              loaded = true;
            }
            return '';
          },
          finishRuntime: async ({ startGuest, prepareImage, runtimeReady }) => {
            await startGuest();
            await prepareImage('workspace', (run) => run({}));
            await runtimeReady;
          },
        });
        await assert.rejects(
          prepare(
            {
              dataRoot: join(options.root, 'profile'),
              resourcesPath: options.root,
              preserveRuntimeCache: true,
            },
            () => {},
          ),
          (error) => {
            assert.equal(error, downloadError);
            return true;
          },
        );
        assert.equal(loaded, true);
        assert.equal(requests, 1);
        assert.equal(await findRuntimeAssets(options), undefined);
        await assert.rejects(stat(join(assets.root, '.ready.json')), { code: 'ENOENT' });
        options.inspectDisk = async () => ({ bavail: 512n * 1024n ** 2n, bsize: 1n });
        if (retry === 'archive') await installRuntimeArchive(options);
        else if (retry === 'directory') await seedRuntimeCache(options);
        else
          await ensureRuntimeAssets({
            ...options,
            downloadUrl: 'https://runtime.example.invalid/fixture.tar.gz',
            fetch: async () => {
              requests++;
              return new Response(await readFile(options.archivePath));
            },
          });
        assert.equal((await stat(join(assets.root, file))).ino, inode);
        assert.equal(await assetHash(join(assets.root, file)), image.sha256);
        assert.equal(await findRuntimeAssets(options), assets.root);
        assert.equal(requests, retry === 'download' && outcome === 'checksum' ? 2 : 1);
      });
    }
  }
});

test('a computer image waits for free space on this computer and loads once there is room', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'nod-image-space-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const assets = join(root, 'assets');
  const file = 'images/workspace.tar.zst';
  const id = `sha256:${'4'.repeat(64)}`;
  for (const folder of ['images', 'lima/bin'])
    await mkdir(join(assets, folder), { recursive: true });
  await writeFile(join(assets, 'lima/bin/limactl'), 'Synthetic Lima executable');
  await writeFile(join(assets, file), 'Synthetic image');
  await writeFile(join(assets, 'guest.img'), 'Synthetic guest');
  await writeFile(
    join(assets, 'manifest.json'),
    JSON.stringify({
      version: 1,
      platform: `darwin-${process.arch}`,
      guest: {
        file: 'guest.img',
        sha256: createHash('sha256').update('Synthetic guest').digest('hex'),
      },
      dockerGuest: { file: 'docker-guest.tar.gz', sha256: '2'.repeat(64) },
      images: [
        {
          name: 'workspace',
          file,
          reference: 'nod-workspace:fixture',
          id,
          sha256: createHash('sha256').update('Synthetic image').digest('hex'),
        },
      ],
    }),
  );
  const { requireSpace } = await import('../runtime/assets.mjs');
  let left = 100 * 1024 ** 2;
  let free;
  let loads = 0;
  const prepare = await macRuntimePrepare(root, assets, {
    requireSpace: (...args) =>
      requireSpace(...args.slice(0, 3), async () => ({ bavail: free, bsize: 1 })),
    execute: async (command, args) => {
      if (args[0] === 'start') free = left;
      if (args[0] === 'image') {
        if (loads) return id;
        throw new Error('Synthetic image is not installed.');
      }
      if (args.includes('load')) loads++;
      return '';
    },
    finishRuntime: async ({ startGuest, prepareImage }) => {
      await startGuest();
      await prepareImage('workspace', (run) => run({}));
    },
    removeUnmountedRuntimes: async () => {},
  });
  const attempt = () => {
    free = 2 * 1024 ** 3;
    return prepare({ dataRoot: join(root, 'profile'), resourcesPath: root }, () => {});
  };
  await assert.rejects(attempt(), (error) => {
    assert.equal(error.code, 'RUNTIME_DISK_SPACE');
    assert.equal(error.step, 'assets');
    assert.equal(ownerAction(error), 'free-space');
    return true;
  });
  assert.equal(loads, 0);
  left = 2 * 1024 ** 3;
  await attempt();
  assert.equal(loads, 1);
});

test(
  'images for the next version load early only when both disks have room',
  { skip: process.platform === 'win32' },
  async (t) => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'nod-image-preload-')));
    const previous = process.env.HOME;
    process.env.HOME = root;
    t.after(async () => {
      process.env.HOME = previous;
      await rm(root, { recursive: true, force: true });
    });
    const { preloadRuntimeImages } = await import('../runtime/index.mjs');
    const dataRoot = join(root, 'profile');
    const assets = join(root, 'assets');
    const loaded = join(root, 'images');
    const limaHome = join(
      root,
      '.nod-desktop',
      createHash('sha256').update(dataRoot).digest('hex').slice(0, 12),
    );
    for (const path of [
      loaded,
      join(assets, 'images'),
      join(assets, 'docker-host/docker'),
      join(dataRoot, 'desktop-runtime'),
      join(limaHome, 'nod'),
    ])
      await mkdir(path, { recursive: true });
    await writeFile(join(limaHome, 'nod/disk'), '');
    const images = ['workspace', 'browser', 'postgres'].map((name) => ({
      name,
      file: `images/${name}.tar.zst`,
      reference: `nod-${name}:fixture`,
      id: `sha256:${createHash('sha256').update(name).digest('hex')}`,
      sha256: createHash('sha256').update(name).digest('hex'),
    }));
    for (const { name, file } of images) await writeFile(join(assets, file), name);
    await writeFile(join(assets, 'manifest.json'), JSON.stringify({ images }));
    await writeFile(
      join(dataRoot, 'desktop-runtime/state.json'),
      JSON.stringify({ version: 1, limaHome }),
    );
    await writeFile(
      join(assets, 'docker-host/docker/docker'),
      `#!/bin/bash
cd "${loaded}"
case "$1 $2" in
  'image ls') ls ;;
  'image rm') if [ "$3" = sha256:running ]; then echo 'image is being used by running container' >&2; exit 1; fi; rm "$3" ;;
  'image inspect') [ -f "$5" ] && echo "$5" ;;
  exec*) cat "${root}/guest-free" ;;
  load*) touch "sha256:$(shasum -a 256 "$3" | cut -d ' ' -f 1)" ;;
esac
`,
      { mode: 0o755 },
    );
    const [workspace, browser] = images.map(({ id }) => id);
    const preload = async ({ host, guest }) => {
      await writeFile(join(root, 'guest-free'), `Avail\n${guest}\n`);
      await preloadRuntimeImages({
        dataRoot,
        assets,
        inspectDisk: async () => ({ bavail: host, bsize: 1024 ** 2 }),
      });
    };
    for (const name of ['sha256:running', 'sha256:earlier-update'])
      await writeFile(join(loaded, name), '');
    await assert.rejects(preload({ host: 100, guest: 9_000 }), { code: 'RUNTIME_DISK_SPACE' });
    await assert.rejects(preload({ host: 9_000, guest: 100 }));
    assert.deepEqual(await readdir(loaded), ['sha256:running']);
    await preload({ host: 9_000, guest: 9_000 });
    assert.deepEqual((await readdir(loaded)).sort(), ['sha256:running', workspace, browser].sort());
  },
);

test(
  'guest repair restores stacked process signals, keeps confinement and preserves PostgreSQL across a restart',
  { skip: process.platform !== 'darwin' || !process.env.NOD_TEST_GUEST_ASSETS },
  async (t) => {
    const { execute } = await import('../runtime/index.mjs');
    const { protectGuest } = await import('../runtime/guest-config.mjs');
    const assets = resolve(process.env.NOD_TEST_GUEST_ASSETS);
    const manifest = JSON.parse(await readFile(join(assets, 'manifest.json'), 'utf8'));
    const root = await realpath(await mkdtemp('/tmp/nod-guest-'));
    const dataRoot = join(root, 'profile');
    const identity = createHash('sha256').update(dataRoot).digest('hex').slice(0, 12);
    const lima = join(assets, 'lima/bin/limactl');
    const env = {
      PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
      HOME: root,
      LIMA_HOME: join(root, '.nod-desktop', identity),
      LANG: 'en_US.UTF-8',
    };
    const run = (args, extra = {}) => execute(lima, args, { env, ...extra });
    const shell = (input) => run(['shell', 'nod', 'sudo', 'bash', '-s'], { input });
    t.after(async () => {
      await run(['stop', '--force', 'nod']);
      await run(['delete', '--force', 'nod']).finally(() =>
        rm(root, { recursive: true, force: true }),
      );
    });
    const prepare = await macRuntimePrepare(root, assets, {
      finishRuntime: async ({ startGuest, prepareImage }) => {
        await startGuest();
        await prepareImage('postgres', (run) => run({ timeout: 600_000 }));
      },
    });
    const options = { dataRoot, resourcesPath: root, preserveRuntimeCache: true };
    await prepare(options, () => {});
    const image = manifest.images.find((image) => image.name === 'postgres');
    assert.match(image.id, /^sha256:[a-f0-9]{64}$/);
    const stack = `aa-exec -p 'docker-default//&unconfined' -- sh -c 'sleep 3 & child=$!; kill -TERM "$child" || exit 1; wait "$child"; test "$?" = 143'`;
    const oldProtection = protectGuest
      .replace('  signal (send,receive) peer="docker-default//&unconfined",\n', '')
      .replace('  ptrace (trace,read,tracedby,readby) peer="docker-default//&unconfined",\n', '');
    await shell(oldProtection);
    await assert.rejects(shell(stack), (error) => /Permission denied/.test(error.details));
    await shell(protectGuest);
    await shell(protectGuest);
    await shell(`set -eu
${stack}
test "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_unconfined)" = 1
test "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns)" = 1
mkdir -p /tmp/nod-mount
mount -t tmpfs tmpfs /tmp/nod-mount
umount /tmp/nod-mount
if aa-exec -p 'docker-default//&unconfined' -- mount -t tmpfs tmpfs /tmp/nod-mount; then
  umount /tmp/nod-mount
  exit 1
fi
`);
    const start = `set -eu
docker=/usr/local/bin/docker
$docker run -d --name nod-database-fixture --network none --env POSTGRES_USER=fixture --env POSTGRES_DB=fixture --env POSTGRES_PASSWORD=synthetic-fixture --volume nod-database-fixture:/var/lib/postgresql/data ${image.id} >/dev/null
for attempt in $(seq 1 100); do
  if $docker exec nod-database-fixture pg_isready -h 127.0.0.1 -U fixture -d fixture >/dev/null; then break; fi
  sleep 0.2
done
$docker exec nod-database-fixture pg_isready -h 127.0.0.1 -U fixture -d fixture
test "$($docker inspect --format '{{.AppArmorProfile}}' nod-database-fixture)" = docker-default
`;
    await shell(`${start}
$docker exec nod-database-fixture psql -U fixture -d fixture -v ON_ERROR_STOP=1 -c "CREATE TABLE kernel_fixture (value text PRIMARY KEY); INSERT INTO kernel_fixture VALUES ('synthetic-kernel-check');"
$docker stop --time 20 nod-database-fixture
$docker rm nod-database-fixture
`);
    await shell(oldProtection);
    const vmConfigPath = join(env.LIMA_HOME, 'nod/lima.yaml');
    const config = JSON.parse(await readFile(vmConfigPath, 'utf8'));
    config.provision[0].script = config.provision[0].script.replace(protectGuest, oldProtection);
    await writeFile(vmConfigPath, JSON.stringify(config));
    await run(['stop', '--tty=false', 'nod'], { timeout: 120_000 });
    await prepare(options, () => {});
    await shell(stack);
    assert.match(
      await shell(`${start}
$docker exec nod-database-fixture psql -U fixture -d fixture -At -v ON_ERROR_STOP=1 -c 'SELECT value FROM kernel_fixture'
$docker stop --time 20 nod-database-fixture
`),
      /synthetic-kernel-check/,
    );
  },
);

test('runtime cache reuse rejects same-size noncritical changes and executable-mode drift', async (t) => {
  const { chmod } = await import('node:fs/promises');
  const options = await fixture(t);
  const path = 'lima/bin/lima';
  const original = Buffer.from('Synthetic additional executable');
  await writeFile(join(options.source, path), original);
  options.release.files.push({
    path,
    bytes: original.length,
    mode: 0o755,
    sha256: createHash('sha256').update(original).digest('hex'),
  });
  options.release.id = createHash('sha256')
    .update(JSON.stringify(options.release.files))
    .digest('hex');
  await create(
    { cwd: options.source, file: options.archivePath, portable: true, noMtime: true, gzip: true },
    options.release.files.map((file) => file.path),
  );
  options.release.archive = {
    bytes: (await stat(options.archivePath)).size,
    sha256: await assetHash(options.archivePath),
  };
  await writeFile(
    join(options.resourcesPath, 'runtime-release.json'),
    JSON.stringify(options.release),
  );
  const installed = await installRuntimeArchive(options);
  const target = join(installed, path);
  const changed = Buffer.from(original);
  changed[0] ^= 1;
  await writeFile(target, changed);
  assert.equal(await findRuntimeAssets(options), undefined);
  await installRuntimeArchive(options);
  assert.deepEqual(await readFile(target), original);
  await chmod(target, 0o644);
  assert.equal(await findRuntimeAssets(options), undefined);
  await installRuntimeArchive(options);
  assert.equal((await stat(target)).mode & 0o7777, 0o755);
  assert.equal(await findRuntimeAssets(options), installed);
});

test('runtime cache repair refuses symlinks, directories and changed bytes without changing an outside target', async (t) => {
  for (const changed of ['root', 'parent', 'file', 'directory', 'bytes']) {
    await t.test(changed, async (t) => {
      const options = await fixture(t);
      const root = await installRuntimeArchive(options);
      const file = join(root, 'lima/bin/limactl');
      const outside = join(options.root, 'outside');
      await mkdir(outside);
      await writeFile(join(outside, 'keep'), 'Synthetic outside file');
      const target = join(outside, 'target');
      if (changed === 'root' || changed === 'parent') {
        const path = changed === 'root' ? root : join(root, 'lima');
        await rename(path, target);
        await symlink(target, path, 'dir');
      } else if (changed === 'file') {
        await copyFile(file, target);
        await rm(file);
        await symlink(target, file);
      } else if (changed === 'directory') {
        await rm(file);
        await mkdir(file);
      } else {
        const bytes = await readFile(file);
        bytes[0] ^= 1;
        await writeFile(file, bytes);
      }
      const outsideInode = (await stat(target).catch(() => undefined))?.ino;
      assert.equal(await findRuntimeAssets(options), undefined);
      await installRuntimeArchive(options);
      assert.equal(await findRuntimeAssets(options), root);
      assert.equal(await assetHash(file), options.release.files[1].sha256);
      assert.equal(await readFile(join(outside, 'keep'), 'utf8'), 'Synthetic outside file');
      if (outsideInode !== undefined) assert.equal((await stat(target)).ino, outsideInode);
    });
  }
});

test('cancelling cache revalidation keeps files published by an earlier attempt', async (t) => {
  for (const retry of [installRuntimeArchive, seedRuntimeCache]) {
    const options = await fixture(t);
    const root = await installRuntimeArchive(options);
    const file = join(root, 'manifest.json');
    const inode = (await stat(file)).ino;
    await rm(join(root, '.ready.json'));
    const controller = new AbortController();
    const check = controller.signal.throwIfAborted.bind(controller.signal);
    const interruption = new Error('Synthetic cancelled revalidation');
    let checks = 0;
    t.mock.method(controller.signal, 'throwIfAborted', () => {
      if (++checks === 3) controller.abort(interruption);
      check();
    });
    await assert.rejects(
      retry({ ...options, signal: controller.signal }),
      (error) => error === interruption,
    );
    assert.equal((await stat(file)).ino, inode);
    assert.equal(await assetHash(file), options.release.files[0].sha256);
    assert.equal(await findRuntimeAssets(options), undefined);
    await retry(options);
    assert.equal((await stat(file)).ino, inode);
    assert.equal(await findRuntimeAssets(options), root);
  }
});

test('directory installation shares its pending runtime with a concurrent download request', async (t) => {
  const options = await fixture(t);
  let downloading;
  const root = await seedRuntimeCache({
    ...options,
    onStatus: () => {
      downloading = openRuntimeAssets({
        ...options,
        downloadUrl: 'https://runtime.example.invalid/fixture.tar.gz',
        fetch: () => assert.fail('A pending directory install must not start a download.'),
      });
    },
  });
  const assets = await downloading;
  assert.equal(await assets.done, root);
  assert.equal(await findRuntimeAssets(options), root);
});

test('a failed runtime command names its cause from the end of its output, including WSL errors', async () => {
  const { execute } = await import('../runtime/index.mjs');
  await assert.rejects(
    execute(process.execPath, [
      '-e',
      'console.error("started\\n" + "x".repeat(400) + "\\nError response from daemon: Pool overlaps"); process.exit(3)',
    ]),
    (error) => {
      assert.match(
        error.message,
        /^Nod runtime command failed \(3\): …x+ Error response from daemon: Pool overlaps$/,
      );
      assert.equal(
        error.details,
        `started\n${'x'.repeat(400)}\nError response from daemon: Pool overlaps`,
      );
      return true;
    },
  );
  await assert.rejects(
    execute(process.execPath, [
      '-e',
      'process.stdout.write(Buffer.from("Error code: Wsl/Service/CreateInstance/CreateVm/HCS_E_HYPERV_NOT_INSTALLED\\r\\n", "utf16le")); process.exit(1)',
    ]),
    {
      message:
        'Nod runtime command failed (1): Error code: Wsl/Service/CreateInstance/CreateVm/HCS_E_HYPERV_NOT_INSTALLED',
    },
  );
});

test('runtime command results keep stderr diagnostics out of parsed stdout', async () => {
  const { execute } = await import('../runtime/index.mjs');
  const networks = [{ Driver: 'bridge', Name: 'nod-control-fixture' }];
  const warning = [
    ...Buffer.from(
      'wsl: Конфигурация прокси-сервера localhost обнаружена, но не отражена в WSL.\r\n',
      'utf16le',
    ),
  ];
  for (const noisy of [
    `process.stderr.write(Buffer.from(${JSON.stringify(warning)}));`,
    `console.error('wsl: A localhost proxy configuration was detected but not mirrored to WSL.');`,
  ]) {
    const output = await execute(process.execPath, [
      '-e',
      `${noisy} process.stdout.write(${JSON.stringify(JSON.stringify(networks))})`,
    ]);
    assert.deepEqual(JSON.parse(output), networks);
  }
  const output = await execute(process.execPath, [
    '-e',
    `for (let index = 0; index < 50; index++) { process.stderr.write('noise-' + index + '\\n'); process.stdout.write('part' + index + ';'); }`,
  ]);
  assert.equal(output, `${Array.from({ length: 50 }, (_, index) => `part${index}`).join(';')};`);
  assert.equal(await execute(process.execPath, ['-e', "console.error('only noise')"]), '');
  await assert.rejects(
    execute(process.execPath, [
      '-e',
      'console.log(JSON.stringify({ ok: true })); console.error("Synthetic docker failure"); process.exit(1)',
    ]),
    (error) =>
      error.message.includes('Nod runtime command failed (1)') &&
      error.details.includes('Synthetic docker failure') &&
      error.details.includes('{"ok":true}'),
  );
});

test('runtime command results are bounded by an explicit limit instead of truncation', async () => {
  const { execute } = await import('../runtime/index.mjs');
  const output = await execute(process.execPath, [
    '-e',
    "process.stdout.write(JSON.stringify({ entries: Array.from({ length: 20000 }, () => 'synthetic-entry') }))",
  ]);
  assert.ok(output.length > 128 * 1024);
  assert.equal(JSON.parse(output).entries.length, 20000);
  for (const [character, count, encoding] of [
    ['x', 9 * 1024 * 1024, 'utf8'],
    ['€', 3 * 1024 * 1024, 'utf8'],
    ['x', 5 * 1024 * 1024, 'utf16le'],
  ]) {
    await assert.rejects(
      execute(
        process.execPath,
        [
          '-e',
          `process.stdout.write(Buffer.from(${JSON.stringify(character)}.repeat(${count}), '${encoding}'))`,
        ],
        { encoding },
      ),
      { message: 'Nod runtime command produced too much output.' },
    );
  }
});

test('a failed runtime command keeps its own name and nothing private', async (t) => {
  const { execute } = await import('../runtime/index.mjs');
  const { startupErrorFacts } = await import('../../src/shared/startup-feedback-facts.mjs');
  const root = await mkdtemp(join(tmpdir(), 'nod-synthetic-owner-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const docker = join(root, process.platform === 'win32' ? 'docker.exe' : 'docker');
  await (process.platform === 'win32' ? copyFile : symlink)(process.execPath, docker);
  const script = 'console.error("Synthetic private output");process.exit(125)';
  const error = await execute(docker, ['-e', script, 'run', '--name', 'nod-synthetic-owner']).then(
    () => assert.fail('The synthetic command must fail.'),
    (cause) => cause,
  );
  assert.deepEqual(
    startupErrorFacts(
      Object.assign(new Error('Synthetic owner message', { cause: error }), {
        code: 'NOD_COMPUTER_DOCKER_UNAVAILABLE',
      }),
    ),
    {
      detailsOmitted: true,
      class: 'Error',
      code: 'NOD_COMPUTER_DOCKER_UNAVAILABLE',
      exitCode: 125,
      command: 'docker run',
    },
  );
});

test('a command that ends before it read its input keeps its exit code, and a missing one its cause', async (t) => {
  const { execute } = await import('../runtime/index.mjs');
  const input = () => Readable.from(Array.from({ length: 64 }, () => Buffer.alloc(256 * 1024)));
  await assert.rejects(
    execute(process.execPath, ['-e', 'process.stdin.destroy();process.exit(3)'], {
      input: input(),
    }),
    { exitCode: 3 },
  );
  await assert.rejects(execute(join(process.execPath, 'postgres.exe'), ['--version']), (error) => {
    assert.ok(error.errno);
    assert.equal(error.command, 'postgres');
    return true;
  });
  await assert.rejects(execute(join(tmpdir(), 'nod-no-such-program'), [], { input: input() }), {
    errno: 'ENOENT',
  });
  await assert.rejects(
    execute(process.execPath, ['-e', 'process.stdin.resume()'], {
      input: createReadStream(join(tmpdir(), 'nod-no-such-file')),
    }),
    { errno: 'ENOENT' },
  );
});

test('stopping a runtime command reports cancellation and timeouts', async () => {
  const { execute } = await import('../runtime/index.mjs');
  const { startupErrorFacts } = await import('../../src/shared/startup-feedback-facts.mjs');
  await assert.rejects(
    execute(process.execPath, ['-e', 'setTimeout(() => {}, 60_000)'], {
      signal: AbortSignal.timeout(200),
    }),
    { message: 'Nod setup was cancelled.' },
  );
  await assert.rejects(
    execute(process.execPath, ['-e', 'setTimeout(() => {}, 60_000)'], { timeout: 200 }),
    (error) => {
      assert.equal(error.message, 'Nod runtime setup took too long. Please retry.');
      assert.equal(startupErrorFacts(error).class, 'TimeoutError');
      return true;
    },
  );
  const expect = {
    output: /The essential requirement 1 of \d+ is satisfied/,
    within: 1000,
    message: 'Synthetic boot stalled',
    code: 'NOD_COMPUTER_BOOT_STALLED',
  };
  await assert.rejects(
    execute(
      process.execPath,
      ['-e', 'process.stderr.write("vm state change: running\\n"); setTimeout(() => {}, 60_000)'],
      { timeout: 10_000, expect },
    ),
    (error) => {
      assert.equal(error.message, 'Synthetic boot stalled');
      assert.equal(error.code, 'NOD_COMPUTER_BOOT_STALLED');
      assert.match(error.details, /vm state change: running/);
      return true;
    },
  );
  assert.equal(
    await execute(
      process.execPath,
      [
        '-e',
        'process.stderr.write("The essential requirement 1 of 3"); setTimeout(() => process.stderr.write(" is satisfied\\n"), 50); setTimeout(() => console.log("ready"), 1500)',
      ],
      { timeout: 10_000, expect },
    ),
    'ready',
  );
  await assert.rejects(execute(join(tmpdir(), 'nod-synthetic-missing-program'), []), (error) => {
    assert.equal(error.code, undefined);
    assert.equal(startupErrorFacts(error).errno, 'ENOENT');
    return true;
  });
});

test('runtime commands return only their own output when WSL adds diagnostics', async (t) => {
  const { execute } = await import('../runtime/index.mjs');
  const directory = await mkdtemp(join(tmpdir(), 'nod-docker-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const warning = [
    ...Buffer.from(
      'wsl: A localhost proxy configuration was detected but not mirrored to WSL.\r\n',
      'utf16le',
    ),
  ];
  const docker = join(directory, 'docker.mjs');
  const image = `sha256:${'a'.repeat(64)}`;
  await writeFile(
    docker,
    `process.stderr.write(Buffer.from(${JSON.stringify(warning)}));\nprocess.stdout.write(${JSON.stringify(image)});`,
  );
  assert.equal(await execute(process.execPath, [docker]), image);
  await writeFile(
    docker,
    `process.stderr.write(Buffer.concat([Buffer.from(${JSON.stringify(warning)}), Buffer.from("Error response from daemon: No such image: synthetic")])); process.exitCode = 1;`,
  );
  await assert.rejects(execute(process.execPath, [docker]), (error) => {
    assert.equal(failureReason(error), 'no-image');
    return true;
  });
});

test('stopping the private computer ends only its own processes, also after they ignore a normal stop', async (t) => {
  if (process.platform === 'win32') return t.skip('This fixture uses a Mac shell program.');
  const { computerProcesses, stopComputer } = await import('../runtime/computer.mjs');
  const root = await mkdtemp(join(tmpdir(), 'nod-stop-runtime-'));
  const instance = join(root, 'nod');
  const link = join(root, 'link');
  await mkdir(instance);
  await symlink(root, link);
  const program = join(root, 'limactl');
  await writeFile(
    program,
    'process.on("SIGINT", () => process.argv.includes("deaf") || process.exit()); setInterval(() => {}, 1000); console.log("ready");',
  );
  const children = [];
  t.after(async () => {
    for (const child of children) child.kill('SIGKILL');
    await rm(root, { recursive: true, force: true });
  });
  const start = async (...args) => {
    const child = spawn(process.execPath, [program, ...args], {
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    children.push(child);
    await once(child.stdout, 'data');
    return child;
  };
  const pidfile = join(await realpath(instance), 'ha.pid');
  const agent = (...args) => start('hostagent', '--pidfile', pidfile, ...args);
  const other = await start('hostagent', '--pidfile', join(root, 'other/ha.pid'));
  for (const name of ['ha.pid', 'vz.pid']) await writeFile(join(instance, name), `${other.pid}\n`);
  await writeFile(join(instance, 'disk'), 'Synthetic owner data');
  await stopComputer(instance, { force: true });
  assert.deepEqual(await readdir(instance), ['disk']);
  assert.equal(other.exitCode ?? other.signalCode, null);
  const polite = await agent();
  assert.deepEqual(await computerProcesses(join(link, 'nod')), [{ pid: polite.pid, agent: true }]);
  const left = once(polite, 'exit');
  await stopComputer(join(link, 'nod'));
  assert.deepEqual(await left, [0, null]);
  await agent('deaf');
  await stopComputer(instance, { patience: 1_000 });
  assert.deepEqual(await computerProcesses(instance), []);
  assert.equal(other.exitCode ?? other.signalCode, null);
});

test('a failed start on Windows reports the time of its steps', windowsOnly, async (t) => {
  const { prepareRuntime } = await import('../runtime/index.mjs');
  const root = await mkdtemp(join(tmpdir(), 'nod-windows-steps-'));
  const { arch, platform } = process;
  const systemRoot = process.env.SYSTEMROOT;
  t.after(async () => {
    Object.defineProperties(process, { arch: { value: arch }, platform: { value: platform } });
    if (systemRoot === undefined) delete process.env.SYSTEMROOT;
    else process.env.SYSTEMROOT = systemRoot;
    await rm(root, { recursive: true, force: true });
  });
  Object.defineProperties(process, { arch: { value: 'x64' }, platform: { value: 'win32' } });
  process.env.SYSTEMROOT = root;
  const events = [];
  await assert.rejects(
    prepareRuntime({
      dataRoot: join(root, 'profile'),
      resourcesPath: root,
      onEvent: ({ event, steps }) => events.push([event, ...Object.keys(steps)]),
    }),
    { step: 'wsl' },
  );
  assert.deepEqual(events, [['runtime_steps', 'wsl']]);
});

test('a failed computer start stops a computer that may be running, and quit retries a failed stop', async () => {
  const source = await readFile(new URL('../runtime/index.mjs', import.meta.url), 'utf8');
  const wrapper = source
    .slice(
      source.indexOf('export function prepareRuntime('),
      source.indexOf('export async function stopRuntime('),
    )
    .replaceAll('export ', '');
  for (const terminal of ['before-start', 'stopped', 'cleanup-failed']) {
    let stops = 0;
    let engineStops = 0;
    let databaseCloses = 0;
    const startupError = Object.assign(new Error('Synthetic startup failure'), {
      code: 'NOD_COMPUTER_PROTECTION_FAILED',
      details: 'Synthetic startup command details',
    });
    const stopError = new Error('Synthetic stop command failure');
    const cleanupError = Object.assign(new Error('Synthetic stop failure', { cause: stopError }), {
      code: 'NOD_RUNTIME_STOP_FAILED',
      details: 'Synthetic stop command details',
    });
    const runtime = runInNewContext(`${wrapper}; ({ prepareRuntime, stopRuntime })`, {
      resolve,
      preparing: new Map(),
      prepare: async (options, started, progress) => {
        progress.step = 'assets';
        if (terminal !== 'before-start') started();
        progress.step = 'start';
        throw startupError;
      },
      stopRuntime: async () => {
        stops++;
        if (terminal === 'cleanup-failed' && stops === 1) throw cleanupError;
      },
    });
    const failures = [];
    const events = [];
    const lifecycle = createDesktopLifecycle({
      openDatabase: async () => ({
        url: 'postgresql://nod:synthetic@127.0.0.1:1/nod',
        password: 'synthetic',
        pendingMove: false,
        moved: async () => {},
        close: async () => {
          databaseCloses++;
        },
      }),
      prepareRuntime: (options) =>
        runtime.prepareRuntime({
          ...options,
          dataRoot: resolve('synthetic-profile'),
          onEvent: ({ event, steps }) => events.push([event, ...Object.keys(steps)]),
        }),
      validateStart: async () => {},
      startEngine: async () => {},
      stopEngine: async () => {
        engineStops++;
      },
      stopRuntime: () => runtime.stopRuntime({ dataRoot: resolve('synthetic-profile') }),
      onRuntimeStatus() {},
      onRuntime: ({ error }) => failures.push(error),
    });
    await assert.rejects(lifecycle.warmup(), (error) => {
      assert.deepEqual(events, [['runtime_steps', 'assets', 'start']]);
      assert.equal(error.step, 'start');
      if (terminal !== 'cleanup-failed') {
        assert.equal(error, startupError);
        return true;
      }
      assert.equal(error.code, startupError.code);
      assert.match(error.message, /Synthetic startup failure.*Synthetic stop failure/);
      assert.equal(error.errors[0], startupError);
      assert.equal(error.errors[1], cleanupError);
      assert.equal(error.cause, cleanupError);
      assert.equal(error.cause.cause, stopError);
      assert.ok(error.details.includes(startupError.details));
      assert.ok(error.details.includes('Synthetic stop command details'));
      return true;
    });
    assert.equal(failures.length, 1);
    assert.equal(stops, terminal === 'before-start' ? 0 : 1);
    await lifecycle.close();
    assert.equal(stops, { 'before-start': 0, stopped: 1, 'cleanup-failed': 2 }[terminal]);
    assert.equal(engineStops, 1);
    assert.equal(databaseCloses, 1);
  }
});

async function windowsComputerFixture(t) {
  const { gzipSync } = await import('node:zlib');
  const runtime = await import('../runtime/windows.mjs');
  const root = await realpath(await mkdtemp(join(tmpdir(), 'nod-windows-setup-')));
  const system = join(root, 'Windows');
  const resources = join(root, 'engine');
  const profile = join(root, 'profile');
  const elsewhere = join(root, 'another drive');
  const statePath = join(system, 'System32', 'wsl-state.json');
  const previous = process.env.SYSTEMROOT;
  process.env.SYSTEMROOT = system;
  t.after(async () => {
    if (previous === undefined) delete process.env.SYSTEMROOT;
    else process.env.SYSTEMROOT = previous;
    await rm(root, { recursive: true, force: true });
  });
  const shell = join(system, 'System32', 'WindowsPowerShell', 'v1.0');
  await mkdir(shell, { recursive: true });
  await mkdir(elsewhere);
  await mkdir(join(resources, 'windows-runtime', 'bin'), { recursive: true });
  await mkdir(join(resources, 'desktop', 'runtime'), { recursive: true });
  const script = await readFile(new URL('../runtime/windows-guest.py', import.meta.url), 'utf8');
  await writeFile(join(resources, 'desktop/runtime/windows-guest.py'), script);
  await writeFile(
    join(shell, 'powershell.exe'),
    `#!${process.execPath}
const { readFileSync, writeFileSync } = require('node:fs');
const state = JSON.parse(readFileSync(${JSON.stringify(statePath)}, 'utf8'));
if (process.argv.includes('-File')) {
  state.protected = [...(state.protected ?? []), process.env.NOD_PROFILE_PATH];
  writeFileSync(${JSON.stringify(statePath)}, JSON.stringify(state));
  if (!state.unprotectable) process.exit(0);
  process.stderr.write('Synthetic access denied.');
  process.exit(1);
}
if (state.unreadable) {
  process.stderr.write('Synthetic policy refusal.');
  process.exit(1);
}
const found = state.computers[process.env.NOD_DISTRIBUTION];
if (found) process.stdout.write([...found.path].map((letter) => letter.charCodeAt(0)).join(','));
`,
    { mode: 0o755 },
  );
  await writeFile(
    join(system, 'System32', 'wsl.exe'),
    `#!${process.execPath}
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { existsSync, mkdirSync, readFileSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } = require('node:fs');
const { basename, dirname, join } = require('node:path');
const path = ${JSON.stringify(statePath)};
const state = JSON.parse(readFileSync(path, 'utf8'));
const args = process.argv.slice(2);
const finish = (code = 0) => {
  writeFileSync(path, JSON.stringify(state));
  process.exitCode = code;
};
const failed = (code, text = 'Synthetic WSL failure.', exit = 255) => {
  process.stdout.write(Buffer.from(text + '\\r\\nError code: Wsl/' + code + '\\r\\n', 'utf16le'));
  finish(exit);
};
const mounted = (context, disk) => {
  if (!existsSync(disk)) return failed(context + '/MountDisk/ERROR_FILE_NOT_FOUND');
  if ((state.locked ?? []).includes(disk)) return failed(context + '/MountDisk/ERROR_SHARING_VIOLATION');
  const bytes = readFileSync(disk, 'utf8');
  if (bytes === 'cut short') return failed(context + '/E_FAIL', 'The distribution failed to start. Error code: 6, failure step: 2');
  if (bytes === 'WSL_E_DISK_CORRUPTED') return failed(context + '/WSL_E_DISK_CORRUPTED');
  if (!bytes.startsWith('{')) return failed(context + '/MountDisk/HCS/' + (bytes || 'ERROR_FILE_CORRUPT'));
  return JSON.parse(bytes);
};
state.calls.push(args.slice(0, 2).join(' '));
const [command, name, folder] = args;
if (state.removed) {
  process.stdout.write(Buffer.from('Synthetic WSL is not on this PC.\\r\\n', 'utf16le'));
  finish(command === '--status' ? 50 : 1);
} else if (state.failing?.[command]) failed(...state.failing[command]);
else if (command === '--list') {
  const names = Object.keys(state.computers).filter((item) => args.includes('--all') || state.computers[item].ready);
  process.stdout.write(Buffer.from('\\uFEFF' + names.join('\\r\\n') + '\\r\\n', 'utf16le'));
  finish();
} else if (command === '--unregister') {
  const found = state.computers[name];
  if (!found) return failed('Service/WSL_E_DISTRO_NOT_FOUND');
  delete state.computers[name];
  if (existsSync(join(found.path, 'ext4.vhdx'))) unlinkSync(join(found.path, 'ext4.vhdx'));
  if (existsSync(found.path) && !readdirSync(found.path).length) rmdirSync(found.path);
  finish();
} else if (command === '--import') {
  if (state.computers[name]) return failed('Service/RegisterDistro/ERROR_ALREADY_EXISTS');
  const pack = createHash('sha256').update(readFileSync(args[3])).digest('hex');
  state.imported = args[3];
  const disk = JSON.stringify({ id: ++state.created, pack, images: [] });
  writeFileSync(join(folder, 'ext4.vhdx'), state.fresh ?? disk);
  state.computers[name] = { path: folder, ready: true };
  finish();
} else if (command === '--import-in-place') {
  if (state.computers[name]) return failed('Service/RegisterDistro/ERROR_ALREADY_EXISTS');
  if (!mounted('Service/RegisterDistro', folder)) return;
  state.computers[name] = { path: dirname(folder), ready: true };
  finish();
} else if (command === '--terminate') {
  if (state.engine?.cure === 'restart') delete state.engine;
  finish();
} else if (command === '--distribution') {
  if (args.at(-1) === '/bin/cat') return process.stdin.resume();
  const found = state.computers[name];
  if (!found?.ready) return failed('Service/WSL_E_DISTRO_NOT_FOUND');
  const path = join(found.path, 'ext4.vhdx');
  const disk = mounted('Service/CreateInstance', path);
  if (!disk) return;
  const chunks = [];
  process.stdin.on('data', (bytes) => chunks.push(bytes)).on('end', () => {
    const input = Buffer.concat(chunks);
    const text = args.join(' ');
    let code = 0;
    if (text.includes(' docker stop ')) {}
    else if (/ image$/.test(text)) {
      const image = JSON.parse(input);
      if (disk.script && !disk.images.includes(image.id)) {
        if (disk.pack === state.pack) disk.images.push(image.id);
        else code = 65;
      }
    } else if (text.includes('tar -xzf')) disk.pack = createHash('sha256').update(input).digest('hex');
    else if (/windows-guest\\.py.* start$/.test(text)) {
      const guest = join(${JSON.stringify(root)}, 'guest ' + basename(found.path));
      const setup = args.at(-1).replaceAll(/\\/(?:usr\\/local|var)\\/lib\\/nod/g, '"$guest"').replace(/exec .*/, '');
      execFileSync('/bin/bash', ['-ec', setup], { input, env: { PATH: '/usr/bin:/bin', guest } });
      const written = (name) => readFileSync(join(guest, name), 'utf8');
      disk.script = written('windows-guest.py');
      if (existsSync(join(guest, 'identity'))) disk.identity = written('identity');
      disk.docker ??= 'new computer';
      if (state.engine) {
        process.stderr.write('Docker did not start: ' + state.engine.log);
        code = 1;
      }
    } else if (/root\\.damaged/.test(input)) {
      state.rebuilds = (state.rebuilds ?? 0) + 1;
      if (state.engine?.cure === 'rebuild') delete state.engine;
    } else if (/\\/var\\/lib\\/docker/.test(input)) code = disk.docker ? 0 : 65;
    else if (/df /.test(input)) process.stdout.write(String(disk.used ?? 0));
    if (code) process.stderr.write('Synthetic guest failure.');
    writeFileSync(path, JSON.stringify(disk));
    finish(code);
  });
} else finish();
`,
    { mode: 0o755 },
  );
  const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
  await writeFile(join(resources, 'windows-runtime', 'bin', 'docker.exe'), 'synthetic transport');
  const expanded = Buffer.alloc(8192, 'synthetic computer image ');
  const archive = gzipSync(expanded);
  const distribution = `nod-${sha256(profile.toLowerCase()).slice(0, 12)}`;
  const configPath = join(profile, 'desktop-runtime', 'state.json');
  await mkdir(dirname(configPath), { recursive: true });
  await writeFile(
    join(resources, 'windows-runtime', 'manifest.json'),
    JSON.stringify({
      version: 1,
      platform: 'win32-x64',
      guest: {
        file: 'guest.tar.gz',
        sha256: sha256(archive),
        bytes: archive.length,
        expandedBytes: expanded.length,
      },
      images: ['workspace', 'browser', 'postgres'].map((name) => ({
        name,
        id: `sha256:${sha256(name)}`,
        size: 1000,
      })),
    }),
  );
  await writeFile(
    statePath,
    JSON.stringify({ calls: [], computers: {}, created: 0, pack: sha256(archive) }),
  );
  const wsl = async (change) => {
    const state = JSON.parse(await readFile(statePath, 'utf8'));
    if (change) await writeFile(statePath, JSON.stringify({ ...state, ...change, calls: [] }));
    return state;
  };
  const f = {
    ...runtime,
    root,
    resources,
    profile,
    elsewhere,
    distribution,
    configPath,
    archive,
    expanded,
    script,
    wsl,
    downloads: 0,
    pack: join(profile, 'desktop-runtime', `guest-${sha256(archive).slice(0, 12)}.tar.gz`),
    saved: async () => JSON.parse(await readFile(configPath, 'utf8')),
    state: {
      version: 1,
      distribution,
      password: '1'.repeat(64),
      guest: sha256(archive),
      initializing: false,
    },
    computer: async (name, { registered = true, ready = true, parent, disk } = {}) => {
      const path = join(parent ?? elsewhere, `${distribution}-${name}`);
      await mkdir(path, { recursive: true });
      await writeFile(
        join(path, 'ext4.vhdx'),
        disk ?? JSON.stringify({ docker: `owner data ${name}`, images: [] }),
      );
      await wsl({ computers: registered ? { [distribution]: { path, ready } } : {} });
      return path;
    },
    disk: async (path) =>
      JSON.parse((await readFile(join(path, 'ext4.vhdx'), 'utf8').catch(() => '')) || 'null'),
    attached: async () => (await wsl()).computers[distribution]?.path,
    prepare: ({ finishRuntime = async (value) => value, ...options } = {}) =>
      runtime.prepareWindowsRuntime(
        {
          dataRoot: profile,
          resourcesPath: resources,
          resolveDownloadUrl: async () => 'https://runtime.example.invalid/guest.tar.gz',
          fetch: async () => {
            f.downloads++;
            return new Response(archive);
          },
          finishRuntime: async (value) => ({
            ...(await finishRuntime(value)),
            notice: await settleComputer(value),
          }),
          ...options,
        },
        () => {},
      ),
  };
  t.after(() => runtime.stopWindowsRuntime({ dataRoot: profile }).catch(() => {}));
  return f;
}

test(
  'a private computer that Windows still has keeps its disk when Nod’s own record of it is lost or damaged',
  windowsOnly,
  async (t) => {
    const f = await windowsComputerFixture(t);
    const computer = await f.computer('aaaaaa');
    const complete = { ...f.state, computerPath: computer };
    for (const [scenario, bytes, listed = true] of [
      ['missing'],
      ['cut off', '{'],
      ['zero-filled', Buffer.alloc(300)],
      ['null', 'null'],
      ['relative path', JSON.stringify({ ...complete, computerPath: 'relative' })],
      ['another version', JSON.stringify({ ...complete, version: 2 })],
      ['invalid password', JSON.stringify({ ...complete, password: 'invalid' })],
      ['invalid marker', JSON.stringify({ ...complete, initializing: 'false' })],
      ['WSL calls it unfinished', JSON.stringify(complete), false],
      ['WSL calls it unfinished and the record is lost', '{', false],
      [
        'an earlier version set out to replace it',
        JSON.stringify({ ...complete, initializing: true, guest: '1'.repeat(64) }),
        false,
      ],
    ])
      await t.test(scenario, async () => {
        if (bytes === undefined) await rm(f.configPath, { force: true });
        else await writeFile(f.configPath, bytes);
        await f.wsl({ computers: { [f.distribution]: { path: computer, ready: listed } } });
        await f.prepare();
        assert.equal((await f.disk(computer))?.docker, 'owner data aaaaaa');
        assert.equal(await f.attached(), computer);
        const saved = await f.saved();
        assert.equal(saved.computerPath, computer);
        assert.equal(saved.initializing, false);
        assert.match(saved.password, /^[a-f0-9]{64}$/);
        const folder = dirname(f.configPath);
        const copies = (await readdir(folder)).filter((name) => name.includes('.damaged-'));
        const lost = bytes !== undefined && saved.password !== complete.password;
        assert.equal(copies.length, lost ? 1 : 0);
        for (const name of copies) {
          assert.deepEqual(await readFile(join(folder, name)), Buffer.from(bytes));
          await rm(join(folder, name));
        }
      });
    assert.equal(f.downloads, 0);
  },
);

test(
  'a Windows computer that never started finishes its first start on the same disk when Nod’s record of it is damaged',
  windowsOnly,
  async (t) => {
    const f = await windowsComputerFixture(t);
    const computer = await f.computer('aaaaaa', { disk: JSON.stringify({ images: [] }) });
    await mkdir(`${f.configPath}.damaged-20260101000000-abcdef`);
    await writeFile(f.configPath, '{');
    const refused = ['Service/CreateInstance/E_UNEXPECTED'];
    await f.wsl({ failing: { '--distribution': refused } });
    await assert.rejects(f.prepare(), /E_UNEXPECTED/);
    const first = (await f.wsl({ failing: undefined })).calls;
    assert.equal((await f.disk(computer)).docker, undefined);
    await f.prepare();
    const { calls } = await f.wsl();
    assert.equal(
      [...first, ...calls].some((call) => /^--(?:unregister|import)/.test(call)),
      false,
    );
    assert.equal(await f.attached(), computer);
    const disk = await f.disk(computer);
    assert.equal(disk.identity, f.distribution.slice(4));
    assert.equal(disk.docker, 'new computer');
    assert.equal((await f.saved()).computerPath, computer);
    assert.equal(f.downloads, 0);
  },
);

test(
  'a private computer disk that Windows cannot open is found, kept aside or waited for, and never deleted',
  windowsOnly,
  async (t) => {
    const f = await windowsComputerFixture(t);
    const scenario = (name, run) =>
      t.test(name, async () => {
        for (const folder of [f.elsewhere, dirname(f.configPath)]) {
          await rm(folder, { recursive: true, force: true });
          await mkdir(folder);
        }
        await f.wsl({ computers: {}, locked: [], failing: {}, unreadable: false });
        await run();
      });
    const record = (computerPath, extra) =>
      writeFile(f.configPath, JSON.stringify({ ...f.state, computerPath, ...extra }));

    await scenario('its folder is gone and an earlier disk is in another folder', async () => {
      const gone = await f.computer('aaaaaa');
      const older = await f.computer('bbbbbb', { registered: false });
      await f.wsl({ computers: { [f.distribution]: { path: gone, ready: true } } });
      await record(gone);
      await rm(gone, { recursive: true });
      assert.match((await f.prepare()).notice, new RegExp(older));
      assert.equal(await f.attached(), older);
      assert.equal((await f.saved()).computerPath, older);
      assert.equal((await f.disk(older)).docker, 'owner data bbbbbb');
    });

    await scenario('its folder is gone and there is no other disk', async () => {
      const gone = await f.computer('aaaaaa');
      await record(gone);
      await rm(gone, { recursive: true });
      await f.prepare();
      const { computerPath } = await f.saved();
      assert.notEqual(computerPath, gone);
      assert.equal(await f.attached(), computerPath);
      assert.equal((await f.disk(computerPath)).docker, 'new computer');
    });

    await scenario('its folder is gone and still holds unmoved saved data', async () => {
      const gone = await f.computer('aaaaaa');
      await record(gone);
      const away = join(f.root, 'moved away');
      await rename(gone, away);
      const database = { pendingMove: true };
      for (let attempt = 0; attempt < 2; attempt++)
        await assert.rejects(f.prepare({ database }), (error) => {
          assert.equal(error.code, 'NOD_DATABASE_MOVE_FAILED');
          assert.ok(error.message.includes(gone));
          return true;
        });
      assert.deepEqual(await readdir(f.elsewhere), []);
      await rename(away, gone);
      let moving = 0;
      await f.prepare({
        database,
        onMoving: () => moving++,
        finishRuntime: async (value) => {
          value.onMoving();
          return value;
        },
      });
      assert.equal(moving, 1);
      assert.equal(await f.attached(), gone);
      assert.equal((await f.disk(gone)).docker, 'owner data aaaaaa');
    });

    await scenario('WSL lost the registration', async () => {
      const computer = await f.computer('aaaaaa', { registered: false });
      await f.computer('bbbbbb', { registered: false });
      await record(computer);
      assert.equal((await f.prepare()).notice, undefined);
      assert.equal(await f.attached(), computer);
      assert.equal((await f.disk(computer)).docker, 'owner data aaaaaa');
    });

    for (const [registered, code] of [
      [true, 'ERROR_FILE_CORRUPT'],
      [true, 'WSL_E_DISK_CORRUPTED'],
      [false, 'ERROR_FILE_CORRUPT'],
    ])
      await scenario(`the disk is damaged, ${code}, registered ${registered}`, async () => {
        const damaged = await f.computer('aaaaaa', { registered, disk: code });
        await record(damaged);
        const finishRuntime = async () => {
          throw new Error('Synthetic network failure');
        };
        await assert.rejects(f.prepare({ finishRuntime }), /Synthetic network/);
        assert.match((await f.prepare()).notice, new RegExp(damaged));
        assert.equal((await f.prepare()).notice, undefined);
        const saved = await f.saved();
        assert.notEqual(saved.computerPath, damaged);
        assert.ok(saved.keptPaths.includes(damaged));
        const [kept, ...others] = await readdir(damaged);
        assert.deepEqual(others, []);
        assert.equal(await readFile(join(damaged, kept), 'utf8'), code);
        await f.prepare();
        assert.equal((await f.saved()).computerPath, saved.computerPath);
      });

    for (const [name, change] of [
      ['another program has the disk open', (disk) => f.wsl({ locked: [disk] })],
      ['WSL refuses it for a reason Nod does not know', (disk) => writeFile(disk, 'E_FAIL')],
    ])
      for (const registered of [true, false])
        await scenario(`${name}, ${registered ? '' : 'not '}registered`, async () => {
          const computer = await f.computer('aaaaaa', { registered });
          await record(computer);
          const disk = join(computer, 'ext4.vhdx');
          const bytes = await readFile(disk);
          await change(disk);
          for (let attempt = 0; attempt < 2; attempt++) await assert.rejects(f.prepare());
          assert.deepEqual(await readdir(f.elsewhere), [basename(computer)]);
          assert.equal((await f.saved()).computerPath, computer);
          await writeFile(disk, bytes);
          await f.wsl({ locked: [] });
          await f.prepare();
          assert.equal(await f.attached(), computer);
          assert.equal((await f.disk(computer)).docker, 'owner data aaaaaa');
        });

    await scenario('its drive is not connected', async () => {
      const computer = await f.computer('aaaaaa');
      await record(computer);
      const away = `${f.elsewhere} away`;
      await rename(f.elsewhere, away);
      const inspectDisk = async () => {
        throw Object.assign(new Error('Synthetic missing drive'), { code: 'ENOENT' });
      };
      await assert.rejects(f.prepare({ inspectDisk }), {
        code: 'NOD_COMPUTER_FOLDER_UNAVAILABLE',
      });
      for (const computerDirectory of [undefined, dirname(f.configPath)])
        await assert.rejects(
          f.prepare({ inspectDisk, computerDirectory, database: { pendingMove: true } }),
          (error) => {
            assert.equal(error.code, 'NOD_DATABASE_MOVE_FAILED');
            assert.equal(ownerAction(error), undefined);
            assert.equal(resettable(error, true), true);
            return true;
          },
        );
      assert.equal((await f.saved()).computerPath, computer);
      await rename(away, f.elsewhere);
      await f.prepare();
      assert.equal(await f.attached(), computer);
      assert.equal((await f.disk(computer)).docker, 'owner data aaaaaa');
    });

    await scenario('its record is out of date and Windows does not say where it is', async () => {
      const computer = await f.computer('aaaaaa');
      const disk = join(computer, 'ext4.vhdx');
      const bytes = await readFile(disk);
      await writeFile(disk, 'ERROR_FILE_CORRUPT');
      await record(join(f.elsewhere, `${f.distribution}-bbbbbb`));
      await f.wsl({ unreadable: true });
      await assert.rejects(f.prepare());
      assert.equal(await f.attached(), computer);
      assert.equal(await readFile(disk, 'utf8'), 'ERROR_FILE_CORRUPT');
      await f.wsl({ unreadable: false });
      await writeFile(disk, bytes);
      await f.prepare();
      assert.equal((await f.disk(computer)).docker, 'owner data aaaaaa');
    });

    await scenario('an earlier one opens in its place, but not at once', async () => {
      const damaged = await f.computer('aaaaaa', { disk: 'ERROR_FILE_CORRUPT' });
      const older = await f.computer('bbbbbb', { registered: false });
      await record(damaged);
      await f.wsl({
        failing: { '--distribution': ['Service/CreateInstance/CreateVm/HCS/ERROR_TIMEOUT'] },
      });
      await assert.rejects(f.prepare());
      assert.equal((await f.saved()).computerPath, older);
      await f.wsl({ failing: {} });
      assert.match((await f.prepare()).notice, new RegExp(older));
      assert.equal((await f.prepare()).notice, undefined);
      const { replaceComputer } = await import('../runtime/index.mjs');
      await replaceComputer({ dataRoot: f.profile });
      await f.prepare();
      assert.equal(await f.disk(older), null);
      assert.equal((await readdir(damaged)).length, 1);
      assert.ok((await f.saved()).keptPaths.includes(damaged));
    });

    await scenario('it is damaged and Nod cannot write its record at that moment', async () => {
      const damaged = await f.computer('aaaaaa', { disk: 'ERROR_FILE_CORRUPT' });
      await record(damaged);
      await f.wsl({ computers: {} });
      await chmod(dirname(f.configPath), 0o500);
      await assert.rejects(f.prepare(), { code: 'EACCES' });
      await chmod(dirname(f.configPath), 0o700);
      assert.match((await f.prepare()).notice, /kept/);
      assert.ok((await f.saved()).keptPaths.includes(damaged));
      assert.equal((await readdir(damaged)).length, 1);
    });

    await scenario('it is damaged and still holds the conversations', async () => {
      const computer = await f.computer('aaaaaa');
      const older = await f.computer('bbbbbb', { registered: false });
      const disk = join(computer, 'ext4.vhdx');
      const bytes = await readFile(disk);
      await f.wsl({ computers: { [f.distribution]: { path: computer, ready: true } } });
      await record(computer);
      await writeFile(disk, 'ERROR_FILE_CORRUPT');
      const { created } = await f.wsl();
      const database = { pendingMove: true };
      for (let attempt = 0; attempt < 2; attempt++)
        await assert.rejects(f.prepare({ database }), (error) => {
          assert.equal(error.code, 'NOD_DATABASE_MOVE_FAILED');
          assert.match(error.message, new RegExp(computer));
          return true;
        });
      await rm(older, { recursive: true });
      await rename(disk, `${disk}.away`);
      await assert.rejects(f.prepare({ database }), { code: 'NOD_DATABASE_MOVE_FAILED' });
      assert.equal((await f.wsl()).created, created);
      await writeFile(disk, bytes);
      await f.prepare({ database });
      assert.equal(await f.attached(), computer);
      assert.equal((await f.disk(computer)).docker, 'owner data aaaaaa');
    });

    await scenario('its record is lost and the owner resets it', async () => {
      const leftover = await f.computer('aaaaaa', {
        registered: false,
        parent: dirname(f.configPath),
        disk: 'E_FAIL',
      });
      await assert.rejects(f.prepare());
      const { replaceComputer } = await import('../runtime/index.mjs');
      await replaceComputer({ dataRoot: f.profile });
      await f.prepare();
      assert.equal((await f.disk((await f.saved()).computerPath)).docker, 'new computer');
      await rm(leftover, { recursive: true });
    });

    await scenario('an earlier version left an unfinished one', async () => {
      const unfinished = await f.computer('aaaaaa', { ready: false, disk: '{"images":[]}' });
      await record(unfinished, { initializing: true, guest: '1'.repeat(64) });
      await f.prepare();
      assert.notEqual((await f.saved()).computerPath, unfinished);
      assert.deepEqual(await readdir(f.elsewhere), []);
    });
    assert.equal((await f.wsl()).calls.includes('--shutdown'), false);
  },
);

test(
  'an owner’s fresh start on Windows keeps every old disk in its folder and never opens it again',
  windowsOnly,
  async (t) => {
    const { replaceComputer } = await import('../runtime/index.mjs');
    for (const [name, { registered = true, recorded = true, disk, older, at, reset }] of [
      ['a damaged disk', { disk: 'ERROR_FILE_CORRUPT' }],
      ['a disk that opens', {}],
      ['a lost registration', { registered: false, disk: 'E_FAIL' }],
      ['a lost record', { recorded: false, older: true }],
      ['a lost record and registration', { recorded: false, registered: false }],
      ['a reset before it finished', { reset: true, at: 'database' }],
      ['cut off before the disk is released', { at: 'unregister' }],
      ['cut off before the disk is renamed', { at: 'record' }],
      ['cut off before the database knows', { at: 'database', older: true }],
    ])
      await t.test(name, async (t) => {
        const f = await windowsComputerFixture(t);
        const places = [];
        if (older)
          places.push(
            await f.computer('bbbbbb', { registered: false, parent: dirname(f.configPath) }),
          );
        const old = await f.computer('aaaaaa', {
          registered,
          disk,
          ...(!recorded && !registered && { parent: dirname(f.configPath) }),
        });
        places.unshift(old);
        const contents = (folder) => readFile(join(folder, 'ext4.vhdx'), 'utf8');
        const bytes = await Promise.all(places.map(contents));
        if (recorded)
          await writeFile(f.configPath, JSON.stringify({ ...f.state, computerPath: old }));
        const options = { dataRoot: f.profile };
        assert.deepEqual((await f.windowsComputerPlaces(options)).sort(), places.toSorted());
        const stop = { at, error: Object.assign(new Error('Synthetic stop')) };
        const database = freshStart(stop);
        if (at) {
          if (at === 'unregister')
            await f.wsl({ failing: { '--unregister': ['Service/E_UNEXPECTED'] } });
          if (at === 'record') await chmod(dirname(f.configPath), 0o500);
          const notes = [];
          const onNote = (note) => notes.push(note);
          for (let start = 0; start < 2; start++)
            await assert.rejects(f.prepare({ database, onNote }));
          assert.equal(notes[0]?.includes(old) ?? false, at === 'database');
          assert.equal(database.keepComputer, true);
          await chmod(dirname(f.configPath), 0o700);
          await f.wsl({ failing: {} });
          stop.at = undefined;
        }
        if (reset) await replaceComputer(options);
        const { notice } = await f.prepare({ database });
        assert.equal(database.keepComputer, undefined);
        const kept = async () => {
          for (const [index, folder] of places.entries()) {
            const [name, ...others] = await readdir(folder);
            assert.deepEqual(others, []);
            assert.match(name, /^ext4\.vhdx\.damaged-/);
            assert.equal(await readFile(join(folder, name), 'utf8'), bytes[index]);
          }
        };
        await kept();
        const saved = await f.saved();
        assert.ok(notice.includes(old));
        assert.deepEqual(saved.keptPaths.toSorted(), places.toSorted());
        assert.equal(places.includes(saved.computerPath), false);
        assert.equal(await f.attached(), saved.computerPath);
        assert.equal((await f.disk(saved.computerPath)).docker, 'new computer');
        assert.equal((await f.prepare({ database })).notice, undefined);
        await writeFile(join(saved.computerPath, 'ext4.vhdx'), 'ERROR_FILE_CORRUPT');
        await f.prepare({ database });
        await replaceComputer(options);
        await f.prepare({ database });
        await kept();
        await f.removeWindowsComputer(f.profile);
        for (const folder of places) assert.equal(existsSync(folder), false);
      });
    await t.test('looking for the old disk changes nothing', async (t) => {
      const f = await windowsComputerFixture(t);
      const old = await f.computer('aaaaaa');
      await writeFile(f.configPath, JSON.stringify({ ...f.state, computerPath: old }));
      const disk = join(old, 'ext4.vhdx');
      await rename(disk, `${disk}.kept`);
      assert.deepEqual(await f.windowsComputerPlaces({ dataRoot: f.profile }), [old]);
      assert.deepEqual(await readdir(old), ['ext4.vhdx.kept']);
    });
    for (const registered of [true, false])
      await t.test(`a drive that is not connected, registered ${registered}`, async (t) => {
        const f = await windowsComputerFixture(t);
        const old = await f.computer('aaaaaa', { registered });
        const disk = join(old, 'ext4.vhdx');
        const bytes = await readFile(disk, 'utf8');
        await writeFile(f.configPath, JSON.stringify({ ...f.state, computerPath: old }));
        const away = `${f.elsewhere} away`;
        await rename(f.elsewhere, away);
        const inspectDisk = async (path) => {
          if (path === parse(path).root)
            throw Object.assign(new Error('Synthetic missing drive'), { code: 'ENOENT' });
          return statfs(path);
        };
        const database = freshStart({});
        const { notice } = await f.prepare({ database, inspectDisk });
        assert.ok(notice.includes(old));
        assert.equal(database.keepComputer, undefined);
        const { computerPath } = await f.saved();
        assert.equal(await f.attached(), computerPath);
        await rename(away, f.elsewhere);
        await rm(computerPath, { recursive: true });
        await f.wsl({ computers: {} });
        for (const reset of [false, true]) {
          if (reset) await replaceComputer({ dataRoot: f.profile });
          await f.prepare({ database });
          assert.equal((await f.disk((await f.saved()).computerPath)).docker, 'new computer');
          assert.deepEqual(await readdir(old), ['ext4.vhdx']);
          assert.equal(await readFile(disk, 'utf8'), bytes);
        }
        await f.removeWindowsComputer(f.profile);
        assert.equal(existsSync(old), false);
      });
    await t.test('the old disk is gone', async (t) => {
      const f = await windowsComputerFixture(t);
      const old = await f.computer('aaaaaa');
      await writeFile(f.configPath, JSON.stringify({ ...f.state, computerPath: old }));
      await rm(old, { recursive: true });
      assert.deepEqual(await f.windowsComputerPlaces({ dataRoot: f.profile }), []);
      const database = freshStart({});
      assert.equal((await f.prepare({ database })).notice, undefined);
      assert.equal(database.keepComputer, undefined);
      assert.equal((await f.disk((await f.saved()).computerPath)).docker, 'new computer');
    });
  },
);

test(
  'Windows setup replaces a half-installed or reset computer, keeps its download for the retry and installs in a chosen folder',
  windowsOnly,
  async (t) => {
    const f = await windowsComputerFixture(t);
    const { startupErrorFacts } = await import('../../src/shared/startup-feedback-facts.mjs');
    await writeFile(f.configPath, JSON.stringify({ ...f.state, initializing: true }));
    const occupied = join(f.elsewhere, f.distribution);
    await mkdir(occupied);
    await writeFile(join(occupied, 'ext4.vhdx'), 'synthetic existing computer');
    await f.wsl({
      computers: { [f.distribution]: { path: join(f.root, 'gone'), ready: false } },
      failing: {
        '--import': [
          'Service/RegisterDistro/CreateVm/HCS/HCS_E_SERVICE_NOT_AVAILABLE',
          'La machine virtuelle n’a pas pu être démarrée car une fonctionnalité requise n’est pas installée.',
        ],
      },
    });
    await assert.rejects(f.prepare({ computerDirectory: f.elsewhere }), (error) => {
      assert.equal(error.step, 'import');
      assert.equal(error.wslCode, 'HCS_E_SERVICE_NOT_AVAILABLE');
      assert.match(error.message, /une fonctionnalité requise n’est pas installée/);
      assert.equal(error.message.includes('\0'), false);
      return true;
    });
    const failed = await f.saved();
    assert.equal(failed.initializing, true);
    assert.deepEqual(await readFile(f.pack), f.archive);
    for (const [context, code] of [
      ['Service/RegisterDistro/ERROR_DISK_FULL', 'NOD_COMPUTER_STORAGE_FULL'],
      ['Service/RegisterDistro/E_ACCESSDENIED'],
      ['Service/RegisterDistro/0x80072747'],
      ['Service/RegisterDistro/ERROR_TIMEOUT', 'NOD_WSL_FAILED'],
    ]) {
      await f.wsl({ failing: { '--import': [context] } });
      await assert.rejects(f.prepare({ computerDirectory: f.elsewhere }), (error) => {
        const wslCode = context.split('/').at(-1);
        assert.equal(error.code, code);
        assert.equal(startupErrorFacts(error).wslCode, wslCode);
        assert.equal(error.step, 'import');
        assert.match(error.message, new RegExp(wslCode));
        return true;
      });
    }
    await assert.rejects(stat(failed.computerPath), { code: 'ENOENT' });
    await f.wsl({ failing: {} });
    await f.prepare({ computerDirectory: f.elsewhere });
    assert.equal(f.downloads, 1);
    await assert.rejects(stat(f.pack), { code: 'ENOENT' });
    const { computerPath: computer, initializing } = await f.saved();
    assert.equal(initializing, false);
    assert.equal(dirname(computer), f.elsewhere);
    assert.equal(await f.attached(), computer);
    assert.deepEqual((await readdir(f.elsewhere)).sort(), [f.distribution, basename(computer)]);
    assert.equal(
      await readFile(join(occupied, 'ext4.vhdx'), 'utf8'),
      'synthetic existing computer',
    );
    await f.prepare({ computerDirectory: join(f.root, 'unused folder') });
    assert.equal((await f.saved()).computerPath, computer);

    const { replaceComputer } = await import('../runtime/index.mjs');
    await replaceComputer({ dataRoot: f.profile });
    await f.prepare();
    const reset = await f.saved();
    assert.notEqual(reset.computerPath, computer);
    await assert.rejects(stat(computer), { code: 'ENOENT' });

    const keep = await f.computer('cccccc', { registered: false });
    await writeFile(join(f.elsewhere, 'keep.txt'), 'synthetic owner file');
    await writeFile(f.configPath, JSON.stringify({ ...reset, keptPaths: [keep, f.root] }));
    await f.wsl({
      computers: { [f.distribution]: { path: reset.computerPath, ready: true } },
      failing: { '--list': ['Service/E_FAIL', 'Synthetic WSL service failure.'] },
    });
    await assert.rejects(f.stopWindowsRuntime({ dataRoot: f.profile }), (error) => {
      assert.equal(error.code, 'NOD_RUNTIME_STOP_FAILED');
      assert.match(error.cause.details, /Synthetic WSL service failure/);
      return true;
    });
    await assert.rejects(f.removeWindowsComputer(f.profile));
    assert.ok(await f.disk(keep));
    await f.wsl({ failing: {} });
    await f.stopWindowsRuntime({ dataRoot: f.profile });
    assert.ok((await f.wsl()).calls.includes(`--terminate ${f.distribution}`));
    await f.removeWindowsComputer(f.profile);
    assert.equal(await f.attached(), undefined);
    assert.deepEqual((await readdir(f.elsewhere)).sort(), ['keep.txt', f.distribution]);
    assert.deepEqual(await readdir(occupied), ['ext4.vhdx']);
  },
);

test(
  'a Windows computer that a full drive cut short is built again before its first use and never after it',
  windowsOnly,
  async (t) => {
    const f = await windowsComputerFixture(t);
    const gigabyte = 1024 ** 3;
    const space = { free: 100 * gigabyte };
    const inspectDisk = async () => ({ bavail: space.free, bsize: 1, dev: 1 });
    const prepare = (options) => f.prepare({ inspectDisk, ...options });
    const failure = async (options) => {
      let failed;
      await assert.rejects(prepare(options), (error) => Boolean((failed = error)));
      const action = ownerAction(failed);
      assert.notEqual(action, 'install-wsl');
      return { failed, action };
    };
    const reset = async (values) => {
      await f.removeWindowsComputer(f.profile);
      await rm(f.configPath, { force: true });
      space.free = 100 * gigabyte;
      await f.wsl({ created: 0, fresh: undefined, ...values });
    };
    const refused = async () =>
      writeFile(join((await f.saved()).computerPath, 'ext4.vhdx'), 'cut short');
    const created = async () => (await f.wsl()).created;
    const broken = Object.assign(new Error('Synthetic browser failure'), { step: 'browser' });
    const fails = async () => {
      throw broken;
    };

    await t.test('the drive fills during the import', async () => {
      await reset({ fresh: 'cut short' });
      const { failed, action } = await failure({
        inspectDisk: async () => ({
          bavail: (await created()) ? 0.4 * gigabyte : 100 * gigabyte,
          bsize: 1,
          dev: 1,
        }),
      });
      assert.equal(action, 'choose-folder');
      assert.equal(failed.freeBytes, 0.4 * gigabyte);
      assert.equal(await f.attached(), undefined);
      await f.wsl({ fresh: undefined });
      await prepare();
      const { computerPath, unproven } = await f.saved();
      assert.equal(await f.attached(), computerPath);
      assert.equal((await f.disk(computerPath)).docker, 'new computer');
      assert.equal(unproven, undefined);
      assert.equal(f.downloads, 1);
    });

    await t.test('the drive fills while the first images load', async () => {
      await reset();
      const { failed, action } = await failure({
        finishRuntime: async () => {
          await refused();
          space.free = 0.4 * gigabyte;
          throw Object.assign(new Error('Synthetic load failure'), {
            exitCode: 1,
            details: 'write /blobs/sha256/1: read-only file system',
          });
        },
      });
      assert.equal(action, 'free-space');
      assert.equal(failed.freeBytes, 0.4 * gigabyte);
      assert.ok(failed.details.includes('Synthetic load failure'));
      space.free = 100 * gigabyte;
      await prepare();
      assert.equal(await created(), 2);
      assert.equal((await f.disk((await f.saved()).computerPath)).docker, 'new computer');
    });

    await t.test('another failure of the first setup keeps the computer', async () => {
      await reset();
      for (let attempt = 0; attempt < 3; attempt++)
        await assert.rejects(prepare({ finishRuntime: fails }), broken);
      await prepare();
      assert.equal(await created(), 1);
    });

    await t.test('a computer that is refused again after its first start', async () => {
      await reset();
      const finishRuntime = async () => {
        await refused();
        throw broken;
      };
      for (let attempt = 0; attempt < 3; attempt++) await failure({ finishRuntime });
      assert.equal(await created(), 2);
      const { replaceComputer } = await import('../runtime/index.mjs');
      await replaceComputer({ dataRoot: f.profile });
      await prepare();
      assert.equal(await created(), 3);
    });

    await t.test('every new computer is damaged at once', async () => {
      await reset({ fresh: 'ERROR_FILE_CORRUPT' });
      for (let attempt = 0; attempt < 4; attempt++) await failure();
      assert.equal(await created(), 2);
      const { computerPath, keptPaths } = await f.saved();
      assert.equal(keptPaths, undefined);
      const names = await readdir(dirname(computerPath), { recursive: true });
      assert.equal(names.filter((name) => name.includes('ext4.vhdx')).length, 1);
      await f.wsl({ computers: {}, fresh: undefined });
      await prepare();
      assert.equal((await f.disk((await f.saved()).computerPath)).docker, 'new computer');
      await assert.rejects(stat(computerPath), { code: 'ENOENT' });
    });

    await t.test('a second computer that is refused too', async () => {
      await reset({ fresh: 'cut short' });
      for (let attempt = 0; attempt < 3; attempt++) {
        const { failed, action } = await failure();
        assert.equal(failed.wslCode, 'E_FAIL');
        assert.equal(action, 'restart-windows');
        assert.equal(resettable(failed), false);
      }
      assert.equal(await created(), 2);
      await writeFile(f.configPath, JSON.stringify({ ...(await f.saved()), refused: 1 }));
      const { failed } = await failure();
      assert.equal(resettable(failed), true);
    });

    for (const [name, change] of [
      ['a computer that was ready once', {}],
      ['a computer that an earlier version used', { unproven: true, guest: '1'.repeat(64) }],
    ])
      await t.test(name, async () => {
        await reset();
        await prepare();
        const saved = await f.saved();
        await writeFile(f.configPath, JSON.stringify({ ...saved, ...change }));
        const disk = join(saved.computerPath, 'ext4.vhdx');
        const bytes = await readFile(disk);
        await refused();
        space.free = 0.4 * gigabyte;
        assert.equal((await failure()).action, 'free-space');
        space.free = 100 * gigabyte;
        for (let attempt = 0; attempt < 2; attempt++)
          assert.equal((await failure()).action, 'restart-windows');
        assert.equal(await readFile(disk, 'utf8'), 'cut short');
        assert.equal(await f.attached(), saved.computerPath);
        await writeFile(disk, bytes);
        await prepare();
        assert.equal(await created(), 1);
        assert.equal((await f.saved()).refused, undefined);
      });
  },
);

test(
  'WSL failures keep the code Windows reported and lead to the step that fits it',
  windowsOnly,
  async (t) => {
    const f = await windowsComputerFixture(t);
    await writeFile(
      f.configPath,
      JSON.stringify({ ...f.state, computerPath: await f.computer('aaaaaa') }),
    );
    for (const [command, context, code, action] of [
      ['--status', 'WSL_E_WSL_OPTIONAL_COMPONENT_REQUIRED', 'NOD_WSL_REQUIRED', 'install-wsl'],
      ['--status', 'CallMsi/Install/REGDB_E_CLASSNOTREG', 'NOD_WSL_FAILED', 'install-wsl'],
      ['--list', 'Service/E_FAIL', 'NOD_WSL_FAILED', 'install-wsl'],
      ['--status', 'Service/ERROR_SERVICE_DISABLED', 'NOD_WSL_FAILED', 'enable-wsl-service'],
      ...['HCS_E_HYPERV_NOT_INSTALLED', 'HCS_E_SERVICE_NOT_AVAILABLE'].map((wslCode) => [
        '--distribution',
        `Service/CreateInstance/CreateVm/HCS/${wslCode}`,
        'NOD_WSL_FAILED',
        wslCode === 'HCS_E_HYPERV_NOT_INSTALLED' ? 'virtualization' : 'restart-windows',
      ]),
      ['--distribution', 'Service/CreateInstance/CreateVm/HCS/ERROR_TIMEOUT', 'NOD_WSL_FAILED'],
      [
        '--distribution',
        'Service/CreateInstance/E_FAIL',
        'NOD_WSL_RESTART_REQUIRED',
        'restart-windows',
      ],
    ]) {
      await f.wsl({ failing: { [command]: [context, 'Synthetic Windows reason.'] } });
      await assert.rejects(f.prepare(), (error) => {
        assert.equal(error.code, code, context);
        assert.equal(ownerAction(error), action, context);
        assert.equal(error.wslCode, context.split('/').at(-1));
        assert.match(error.message, /Synthetic Windows reason/);
        return true;
      });
    }
    await f.wsl({ failing: {} });
    await f.prepare();
    assert.equal(f.downloads, 0);

    await f.wsl({ removed: true });
    await assert.rejects(f.prepare(), (error) => {
      assert.equal(error.code, 'NOD_WSL_REQUIRED');
      assert.equal(ownerAction(error), 'install-wsl');
      return true;
    });
    const { computerPath } = await f.saved();
    await f.stopWindowsRuntime({ dataRoot: f.profile });
    assert.ok(await f.disk(computerPath));
    await f.removeWindowsComputer(f.profile);
    await assert.rejects(stat(computerPath), { code: 'ENOENT' });
  },
);

test(
  'folder permissions stop only a chosen folder, and an unusable one leads to choosing another',
  windowsOnly,
  async (t) => {
    const f = await windowsComputerFixture(t);
    await f.wsl({ unprotectable: true });
    const notes = [];
    const onNote = (note) => notes.push(note);
    await f.prepare({ onNote });
    const { computerPath } = await f.saved();
    assert.equal(dirname(computerPath), dirname(f.configPath));
    assert.equal(notes.length, 1);
    await f.wsl({ protected: [] });
    await f.prepare({ onNote });
    assert.deepEqual((await f.wsl()).protected, []);
    await f.stopWindowsRuntime({ dataRoot: f.profile });

    await f.removeWindowsComputer(f.profile);
    await rm(f.configPath);
    const file = join(f.root, 'synthetic-file');
    await writeFile(file, '');
    const refused = async () => {
      throw Object.assign(new Error('operation not permitted, statfs'), { code: 'EPERM' });
    };
    const { downloads } = f;
    for (const options of [
      { computerDirectory: f.elsewhere, inspectDisk: refused },
      { computerDirectory: join(file, 'folder') },
      { computerDirectory: f.elsewhere },
    ]) {
      assert.equal(f.downloads, downloads);
      await assert.rejects(f.prepare(options), (error) => {
        assert.equal(error.code, 'NOD_COMPUTER_FOLDER_UNAVAILABLE');
        assert.equal(ownerAction(error), 'choose-folder');
        return true;
      });
    }
    assert.equal(await f.attached(), undefined);
    const another = join(f.root, 'another folder');
    await f.wsl({ unprotectable: false });
    await f.prepare({ computerDirectory: another });
    assert.equal(dirname((await f.saved()).computerPath), another);
    assert.deepEqual(await readdir(f.elsewhere), []);
  },
);

test(
  'an existing Windows computer gets its script at every start, and the large pack only for an image it lacks',
  windowsOnly,
  async (t) => {
    const f = await windowsComputerFixture(t);
    const computer = await f.computer('aaaaaa');
    await writeFile(
      f.configPath,
      JSON.stringify({ ...f.state, computerPath: computer, guest: '1'.repeat(64) }),
    );
    const placed = join(f.resources, 'windows-runtime/guest.tar.gz');
    const disk = join(computer, 'ext4.vhdx');
    const change = async (value) =>
      writeFile(disk, JSON.stringify({ ...(await f.disk(computer)), ...value }));
    const images = JSON.parse(
      await readFile(join(f.resources, 'windows-runtime/manifest.json'), 'utf8'),
    ).images.filter(({ name }) => name !== 'postgres');
    const ids = images.map(({ id }) => id);
    const full = async () => ({ bavail: 2 * 1024 ** 3, bsize: 1, dev: 1 });
    const prepare = (options) =>
      f.prepare({
        ...options,
        finishRuntime: async ({ prepareImage }) => {
          for (const { name } of images)
            await prepareImage(name, (run) => run({ timeout: 600_000 }));
          return {};
        },
      });

    await change({ images: ids, script: '' });
    await writeFile(placed, f.archive);
    await prepare({ inspectDisk: full });
    assert.equal((await f.disk(computer)).script, f.script);
    assert.equal((await f.disk(computer)).identity, f.distribution.slice(4));
    assert.equal((await f.disk(computer)).pack, undefined);
    await assert.rejects(stat(placed), { code: 'ENOENT' });
    assert.equal(f.downloads, 0);

    await change({ images: [ids[0]], pack: 'damaged' });
    await assert.rejects(prepare({ inspectDisk: full }), {
      code: 'RUNTIME_DISK_SPACE',
      step: 'assets',
      freeBytes: 2 * 1024 ** 3,
    });
    assert.equal((await f.disk(computer)).pack, 'damaged');
    assert.equal(f.downloads, 0);

    await prepare();
    assert.deepEqual((await f.disk(computer)).images.sort(), [...ids].sort());
    assert.equal((await f.disk(computer)).docker, 'owner data aaaaaa');
    assert.equal(f.downloads, 1);
    await assert.rejects(stat(f.pack), { code: 'ENOENT' });

    await change({ images: [], pack: 'damaged' });
    await writeFile(placed, 'an earlier pack');
    await prepare();
    assert.deepEqual((await f.disk(computer)).images.sort(), [...ids].sort());
    assert.equal(f.downloads, 2);
    assert.equal(await f.attached(), computer);
  },
);

test(
  'a Windows computer whose Docker does not start restarts, then gets a new store, and keeps its disk',
  windowsOnly,
  async (t) => {
    const f = await windowsComputerFixture(t);
    const computer = await f.computer('aaaaaa');
    await writeFile(f.configPath, JSON.stringify({ ...f.state, computerPath: computer }));
    const damaged = 'error while opening volume store metadata database: invalid database';
    for (const [scenario, engine, repairs, rebuilds] of [
      ['a restart helps', { log: damaged, cure: 'restart' }, ['guest-restart'], 0],
      [
        'a new store helps',
        { log: damaged, cure: 'rebuild' },
        ['guest-restart', 'store-rebuild'],
        1,
      ],
      [
        'read-only',
        { log: 'failed to mount overlay: read-only file system' },
        ['guest-restart'],
        0,
      ],
      ['nothing helps', { log: damaged }, ['guest-restart', 'store-rebuild'], 1],
      ['a second attempt', { log: damaged }, ['guest-restart'], 0],
    ])
      await t.test(scenario, async () => {
        const events = [];
        await f.wsl({ engine, rebuilds: 0 });
        const start = f.prepare({ onEvent: (event) => events.push(event) });
        if (engine.cure) await start;
        else
          await assert.rejects(start, (error) => {
            assert.equal(error.code, 'NOD_COMPUTER_DOCKER_UNAVAILABLE');
            assert.equal(error.step, 'start');
            assert.ok(error.details.includes(engine.log));
            return true;
          });
        const { rebuilds: done, calls } = await f.wsl();
        assert.equal(done, rebuilds);
        assert.deepEqual(
          events
            .filter(({ event }) => event === 'repair')
            .map(({ repair, worked }) => [repair, worked]),
          repairs.map((name, index) => [
            name,
            Boolean(engine.cure) && index === repairs.length - 1,
          ]),
        );
        assert.ok(!calls.some((call) => /^--(?:unregister|import)/.test(call)));
        assert.equal((await f.disk(computer)).docker, 'owner data aaaaaa');
      });
  },
);

test('computer repairs run in order, once each, and keep the first cause', async () => {
  const steps = [];
  const events = [];
  const report = ({ event, repair, worked, error }) =>
    events.push([event, repair, worked, error.code]);
  const repair = (name, code, run = async () => {}) => ({
    name,
    when: (error) => error.code === code,
    run: async (error) => {
      steps.push(`${name}:${error.code}`);
      await run();
    },
  });
  const fails = (codes) => async () => {
    const code = codes.shift();
    if (code) throw Object.assign(new Error(`Synthetic ${code}`), { code });
    return 'ready';
  };
  assert.equal(
    await withRepairs(fails(['A', 'B']), [repair('one', 'A'), repair('two', 'B')], report),
    'ready',
  );
  assert.deepEqual(steps, ['one:A', 'two:B']);
  assert.deepEqual(events.splice(0), [
    ['repair', 'one', false, 'A'],
    ['repair', 'two', true, 'B'],
  ]);
  steps.length = 0;
  await assert.rejects(
    withRepairs(
      fails(['A', 'A']),
      [repair('one', 'A', fails(['B'])), repair('two', 'B'), repair('three', 'C')],
      report,
    ),
    { code: 'A' },
  );
  assert.deepEqual(steps, ['one:A', 'two:B']);
  assert.deepEqual(events, [
    ['repair', 'one', false, 'A'],
    ['repair', 'two', false, 'B'],
  ]);
  await assert.rejects(withRepairs(fails(['A']), [repair('one', 'A', fails(['B']))]), (error) => {
    assert.equal(error.code, 'B');
    assert.equal(error.cause.code, 'A');
    return true;
  });
});

async function windowsImageFixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'nod-windows-image-order-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'images'));
  const images = await Promise.all(
    ['postgres', 'workspace', 'browser'].map(async (name) => {
      const bytes = Buffer.from(`synthetic-${name}-image`);
      const digest = createHash('sha256').update(bytes).digest('hex');
      await writeFile(join(root, 'images', `${name}.tar.zst`), bytes);
      return {
        name,
        id: `sha256:${digest}`,
        sha256: digest,
        reference: `synthetic:${name}`,
        file: `images/${name}.tar.zst`,
      };
    }),
  );
  await writeFile(join(root, 'manifest.json'), JSON.stringify({ images }));
  await writeFile(join(root, 'state.json'), JSON.stringify({ images: {}, commands: [] }));
  const runner = join(root, 'run.py');
  await writeFile(
    runner,
    `import builtins, json, os, subprocess, sys
source, root, command = sys.argv[1:]
original_open = builtins.open
source_code = original_open(source).read()
state_path = os.path.join(root, 'state.json')
state = json.load(original_open(state_path))
manifest = json.load(original_open(os.path.join(root, 'manifest.json')))
def mapped(path):
    path = os.fspath(path)
    for prefix in ['/opt/nod-assets/', '/etc/docker/', '/var/log/']:
        if path.startswith(prefix): return os.path.join(root, path[len(prefix):])
    raise RuntimeError('Unexpected fixture path')
class Daemon:
    def __init__(self, *args, **kwargs):
        state['commands'].append(['dockerd'])
        state['runtimeFolder'] = (kwargs.get('env') or os.environ).get('XDG_RUNTIME_DIR')
        if state.get('failing'): original_open(os.path.join(root, 'nod-docker.log'), 'w').write('synthetic daemon failure')
    def poll(self): return 1 if state.get('failing') else None
def run(args, **kwargs):
    if args[0] == 'pgrep':
        return subprocess.CompletedProcess(args, 1 if state.get('failing') or ['dockerd'] not in state['commands'] else 0)
    state['commands'].append(args[1:])
    if args[1:] == ['info']:
        if state.get('stuck'):
            state['stuck'] = False
            raise subprocess.TimeoutExpired(args, kwargs['timeout'])
        return subprocess.CompletedProcess(args, 1 if state.get('failing') else 0)
    if args[1:3] == ['image', 'inspect']:
        value = state['images'].get(args[-1])
        result = subprocess.CompletedProcess(args, 0 if value else 1, stdout=value or '')
    elif args[1:3] == ['load', '--input']:
        image = next(image for image in manifest['images'] if args[-1].endswith('/' + image['file']))
        if state.get('wrong') != image['name']: state['images'][image['id']] = image['id']
        result = subprocess.CompletedProcess(args, 0)
    else: raise RuntimeError('Unexpected Docker command')
    if kwargs.get('check') and result.returncode: raise subprocess.CalledProcessError(result.returncode, args)
    return result
builtins.open = lambda path, *args, **kwargs: original_open(mapped(path), *args, **kwargs)
os.makedirs = lambda path, **kwargs: None
subprocess.run = run
subprocess.Popen = Daemon
sys.argv = [source, command]
try:
    exec(compile(source_code, source, 'exec'), {'__name__': '__main__'})
finally:
    with original_open(state_path, 'w') as target: json.dump(state, target)
`,
  );
  return {
    root,
    async read() {
      return JSON.parse(await readFile(join(root, 'state.json'), 'utf8'));
    },
    images,
    async set(change) {
      const state = JSON.parse(await readFile(join(root, 'state.json'), 'utf8'));
      await writeFile(join(root, 'state.json'), JSON.stringify({ ...state, ...change }));
    },
    run(command, name) {
      return execFileSync(
        process.platform === 'win32' ? 'python' : 'python3',
        [
          runner,
          fileURLToPath(new URL('../runtime/windows-guest.py', import.meta.url)),
          root,
          command,
        ],
        {
          input: JSON.stringify(images.find((image) => image.name === name) ?? {}),
          stdio: ['pipe', 'pipe', 'pipe'],
          env: { ...process.env, XDG_RUNTIME_DIR: '/mnt/wslg/runtime-dir' },
        },
      );
    },
  };
}

test('the Windows guest waits for a slow Docker, reports one that stopped and asks again for a damaged packed image', async (t) => {
  const windows = await windowsImageFixture(t);
  await windows.set({ stuck: true });
  windows.run('start');
  const { commands, runtimeFolder } = await windows.read();
  assert.deepEqual(commands, [['info'], ['dockerd'], ['info']]);
  assert.equal(runtimeFolder, null);
  const packed = join(windows.root, 'images/browser.tar.zst');
  const bytes = await readFile(packed);
  for (const damage of [() => writeFile(packed, ''), () => rm(packed)]) {
    await damage();
    assert.throws(() => windows.run('image', 'browser'), { status: 65 });
  }
  await writeFile(packed, bytes);
  windows.run('image', 'browser');
  await rm(packed);
  windows.run('image', 'browser');
  await windows.set({ failing: true, commands: [] });
  const started = Date.now();
  assert.throws(() => windows.run('start'), /synthetic daemon failure/);
  assert.ok(Date.now() - started < 30_000);
});

test('the computer starts without PostgreSQL unless a data move is pending, and a failed move stays pending', async (t) => {
  const { computerNames, finishRuntime } = await import('../runtime/index.mjs');
  const { checkNetworks, protectNetworks } = await import('../runtime/guest-config.mjs');
  const { ownerAction } = await import('../../src/shared/failures.mjs');
  const { default: pg } = await import('pg');
  for (const outcome of [
    'ready',
    'low-memory',
    'low-memory-no-swap',
    'single-cpu',
    'aborted',
    'move-failed',
    'move-stopped',
    'move-drive-full',
    'windows-ready',
    'windows-failed',
    'windows-damaged',
  ]) {
    await t.test(outcome, async (t) => {
      const root = await mkdtemp(join(tmpdir(), 'nod-computer-ready-'));
      t.after(() => rm(root, { recursive: true, force: true }));
      const names = computerNames(root);
      const identity = names.workspace.slice('nod-workspace-'.length);
      const signal = new AbortController();
      const windows = outcome.startsWith('windows-') ? await windowsImageFixture(t) : undefined;
      if (windows) {
        windows.run('start');
        if (outcome === 'windows-failed') await windows.set({ wrong: 'browser' });
        if (outcome === 'windows-damaged')
          await writeFile(
            join(windows.root, 'images/browser.tar.zst'),
            'corrupt synthetic archive',
          );
      }
      const calls = [];
      let moved = 0;
      const database = {
        url: 'postgresql://nod:synthetic-host-password@127.0.0.1:1/nod',
        password: 'synthetic-host-password',
        pendingMove: outcome.startsWith('move-'),
        moved: async () => {
          moved++;
          database.pendingMove = false;
        },
      };
      t.mock.method(pg.Client.prototype, 'connect', async () => {
        calls.push('database-connect');
      });
      t.mock.method(pg.Client.prototype, 'end', async () => {});
      t.mock.method(pg.Client.prototype, 'query', async (text) => {
        if (text === 'CREATE TABLE synthetic ()')
          throw Object.assign(
            new Error('could not extend file "base/5/16384": No space left on device'),
            { code: '53100' },
          );
        return { rows: [{ value: false, bytes: '1' }] };
      });
      let blocked;
      const waiting = new Promise((resolve) => {
        blocked = resolve;
      });
      const created = new Set([names.postgres]);
      const runDocker = async (args) => {
        signal.signal.throwIfAborted();
        calls.push(args);
        if (args[0] === 'info') return outcome === 'single-cpu' ? '1' : '4';
        if (args[0] === 'ps') return [...created].join('\n');
        if (args[0] === 'run') {
          if (outcome === 'single-cpu' && Number(args[args.indexOf('--cpus') + 1]) > 1)
            throw new Error('The guest has only one CPU.');
          created.add(args[args.indexOf('--name') + 1]);
        }
        if (args[0] === 'rm') for (const name of args.slice(1)) created.delete(name);
        if (args.includes('pg_dump') && outcome === 'move-drive-full')
          return 'CREATE TABLE synthetic ()';
        if (args[0] === 'exec' && args.includes('pg_dump'))
          throw new Error('Synthetic dump failure synthetic-host-password synthetic-old-password');
        if (args[0] === 'inspect' && args.length > 4) return stopped ? 'true\nfalse' : 'true\ntrue';
        if (args[0] === 'inspect')
          return outcome === 'move-stopped' ? 'exited 1 false ' : 'running 0 false 0 ';
        if (args[0] === 'exec' && args.includes(names.browser) && outcome === 'aborted') {
          blocked();
          await new Promise((_, reject) =>
            signal.signal.addEventListener('abort', () => reject(signal.signal.reason), {
              once: true,
            }),
          );
        }
        return '';
      };
      const runs = (name) =>
        calls.filter(
          (command) => Array.isArray(command) && command[0] === 'run' && command.includes(name),
        ).length;
      let onMoved = 0;
      let stopped = false;
      let rebooted = false;
      let readOnly = false;
      const result = finishRuntime({
        dataRoot: root,
        resourcesPath: root,
        assets: root,
        identity,
        manifest: {
          images: ['postgres', 'workspace', 'browser'].map((name) => ({
            name,
            id: `sha256:${name}`,
          })),
        },
        saved: { port: 54329, password: 'synthetic-old-password' },
        save: async () => {},
        startGuest: async () => ({ swap: outcome === 'low-memory' }),
        stopGuest: async () => {},
        controlRoot: root,
        docker: join(root, 'docker-fixture'),
        path: process.env.PATH,
        dockerEnvironment: {
          DOCKER_HOST: 'unix://synthetic-docker',
          DOCKER_CONFIG: join(root, 'docker-config'),
        },
        runDocker,
        runGuest: async (script) => {
          calls.push(['guest', script]);
          if (script.includes(`docker logs --tail 20 ${names.postgres} `))
            return 'Synthetic initdb reason';
          if (script === checkNetworks && rebooted)
            throw new Error('iptables: No chain by that name');
          if (script.startsWith('touch /var/lib/docker/') && readOnly)
            throw new Error("touch: cannot touch 'nod-check': Read-only file system");
        },
        signal: signal.signal,
        status() {},
        memoryBytes:
          outcome.startsWith('low-memory') || outcome === 'move-failed'
            ? 8 * 1024 ** 3
            : 16 * 1024 ** 3,
        prepareImage: (name, load) =>
          load(async () => {
            calls.push(['prepare-image', name]);
            windows?.run('image', name);
          }),
        database,
        onMoving: () => calls.push('moving'),
        onMoved: async () => {
          onMoved++;
        },
      }).then(
        (runtime) => ({ runtime }),
        (error) => ({ error }),
      );
      if (outcome === 'aborted') {
        await waiting;
        signal.abort(new Error('Synthetic setup cancelled'));
      }
      const { runtime, error } = await result;
      const began = calls.indexOf('moving');
      const dumped = calls.findIndex((command) => command.includes('pg_dump'));
      assert.equal(began >= 0, outcome.startsWith('move-'));
      assert.ok(dumped < 0 || began < dumped);
      assert.equal(onMoved, 0);
      assert.equal(moved, 0);
      assert.equal(
        calls.includes('database-connect'),
        ['move-failed', 'move-drive-full'].includes(outcome),
      );
      assert.ok(
        !calls.some(
          (command) =>
            Array.isArray(command) &&
            command[0] === 'volume' &&
            ['rm', 'prune'].includes(command[1]),
        ),
      );
      const memoryOf = (name) => {
        const run = calls.find(
          (command) => Array.isArray(command) && command[0] === 'run' && command.includes(name),
        );
        return run?.[run.indexOf('--memory') + 1];
      };
      const tmpfsOf = (name) => {
        const run = calls.find(
          (command) => Array.isArray(command) && command[0] === 'run' && command.includes(name),
        );
        return run?.flatMap((arg, index) => (arg === '--tmpfs' ? [run[index + 1]] : []));
      };
      const swapOf = (name) => {
        const run = calls.find(
          (command) => Array.isArray(command) && command[0] === 'run' && command.includes(name),
        );
        return run?.includes('--memory-swap') ? run[run.indexOf('--memory-swap') + 1] : undefined;
      };
      if (outcome === 'move-drive-full') {
        assert.equal(error.code, 'NOD_DATABASE_STORAGE_FULL');
        assert.equal(ownerAction(error), 'free-space');
        assert.equal(database.pendingMove, true);
        assert.equal(runs(names.postgres), 1);
        return;
      }
      if (outcome === 'move-stopped') {
        assert.equal(error.code, 'NOD_DATABASE_MOVE_FAILED');
        assert.match(error.details, /Exit code 1\.[^]*Synthetic initdb reason/);
        assert.equal(database.pendingMove, true);
        return;
      }
      if (outcome === 'move-failed') {
        assert.equal(error.code, 'NOD_DATABASE_MOVE_FAILED');
        assert.match(error.details, /Synthetic dump failure/);
        assert.doesNotMatch(
          startupErrorDetails(error),
          /synthetic-host-password|synthetic-old-password/,
        );
        assert.equal(database.pendingMove, true);
        assert.equal(runs(names.postgres), 1);
        assert.equal(memoryOf(names.postgres), '256m');
        assert.equal(runs(names.workspace), 0);
        assert.deepEqual(
          calls.filter((command) => command[0] === 'prepare-image'),
          [['prepare-image', 'postgres']],
        );
        return;
      }
      assert.equal(runs(names.postgres), 0);
      assert.equal(
        calls.some((command) => Array.isArray(command) && command.includes('pg_isready')),
        false,
      );
      assert.equal(
        calls.some((command) => command[0] === 'prepare-image' && command[1] === 'postgres'),
        false,
      );
      const removal = calls.findIndex(
        (command) => Array.isArray(command) && command.join(' ') === `rm --force ${names.postgres}`,
      );
      assert.ok(removal >= 0);
      assert.ok(
        removal <
          calls.findIndex(
            (command) =>
              Array.isArray(command) && command[0] === 'run' && command.includes(names.workspace),
          ),
      );
      if (windows)
        assert.deepEqual(
          Object.keys((await windows.read()).images).sort(),
          windows.images
            .filter(
              ({ name }) =>
                name === 'workspace' || (name === 'browser' && outcome === 'windows-ready'),
            )
            .map(({ id }) => id)
            .sort(),
        );
      if (outcome === 'windows-failed' || outcome === 'windows-damaged') {
        assert.ok(error);
        assert.equal(runs(names.browser), 0);
        return;
      }
      if (outcome === 'aborted') {
        assert.equal(error?.name, 'AbortError');
        assert.equal(error?.cause, signal.signal.reason);
        return;
      }
      assert.equal(runs(names.workspace), 1);
      assert.equal(error, undefined);
      assert.deepEqual(
        [memoryOf(names.workspace), memoryOf(names.browser), swapOf(names.browser)],
        {
          'low-memory': ['1g', '1536m', '3g'],
          'low-memory-no-swap': ['1g', '1g', undefined],
        }[outcome] ?? ['2g', '2g', undefined],
      );
      assert.deepEqual(tmpfsOf(names.browser), [
        outcome.startsWith('low-memory') ? '/tmp:size=256m' : '/tmp:size=1g',
        '/home/node:uid=1000,gid=1000,mode=700,size=256m',
      ]);
      let isolated = false;
      for (const command of calls) {
        if (command[0] === 'guest') isolated ||= command[1] === protectNetworks;
        if (command[0] === 'run') assert.ok(isolated && !command.includes('--restart'));
      }
      calls.length = 0;
      await runtime.check();
      assert.ok(!calls.some((command) => command[0] === 'start'));
      readOnly = true;
      await assert.rejects(runtime.check(), /Read-only file system/);
      readOnly = false;
      stopped = true;
      await runtime.check();
      const started = ['start', names.workspace, names.browser];
      assert.deepEqual(calls.slice(-2), [['guest', checkNetworks], started]);
      calls.length = 0;
      rebooted = true;
      await assert.rejects(runtime.check(), /No chain/);
      assert.ok(!calls.some((command) => command[0] === 'start'));
      assert.deepEqual(Object.keys(runtime.environment).sort(), [
        'DOCKER_CONFIG',
        'DOCKER_CONTEXT',
        'DOCKER_HOST',
        'PATH',
      ]);
      if (process.platform !== 'win32') assert.ok((await stat(join(root, 'bin/docker'))).isFile());
    });
  }
});

function syntheticComputer(names) {
  const identity = names.workspace.slice('nod-workspace-'.length);
  const containers = new Map();
  const networks = new Map();
  const images = new Map();
  const volumes = new Map(
    ['postgres', 'workspace', 'tools', 'browser'].map((name) => [
      `nod-${name}-${identity}`,
      'owner data',
    ]),
  );
  const steps = [];
  const computer = {
    containers,
    networks,
    images,
    volumes,
    steps,
    protected: false,
    broken: () => {},
    state: () => 'running 0 false 0 ',
    failed(details, exitCode = 1) {
      return Object.assign(new Error(`Nod runtime command failed (${exitCode}).`), {
        exitCode,
        details,
      });
    },
  };
  const option = (args, name) => args[args.indexOf(name) + 1];
  const daemon = (text, exitCode) =>
    computer.failed(`Error response from daemon: ${text}`, exitCode);
  computer.runDocker = async (args) => {
    const [command, action] = args;
    const step = ['network', 'image', 'volume'].includes(command)
      ? `${command} ${action}`
      : command;
    const error = computer.broken(step, args);
    if (error) throw error;
    if (step === 'ps') return [...containers.keys()].join('\n');
    if (step === 'info') return '4';
    if (step === 'rm') for (const name of args.slice(2)) containers.delete(name);
    if (step === 'network prune')
      for (const name of networks.keys())
        if (![...containers.values()].some(({ network }) => network === name))
          networks.delete(name);
    if (step === 'network create') {
      const subnet = option(args, '--subnet');
      if (networks.has(args.at(-1)))
        throw daemon(`network with name ${args.at(-1)} already exists`);
      if ([...networks.values()].some((network) => network.subnet === subnet))
        throw daemon('invalid pool request: Pool overlaps with other one on this address space');
      networks.set(args.at(-1), { subnet, options: args.filter((arg) => arg.includes('=')) });
    }
    if (step === 'image ls') return [...images.keys()].join('\n');
    if (step === 'image rm') {
      if ([...containers.values()].some(({ image }) => image === args.at(-1)))
        throw daemon('conflict: unable to delete image, it is being used by running container');
      images.delete(args.at(-1));
      steps.push('remove image');
    }
    if (step === 'volume ls') return [...volumes.keys()].join('\n');
    if (step === 'run') {
      const name = option(args, '--name');
      const image = args.find((arg) => images.has(arg));
      const network = networks.get(option(args, '--network'));
      if (!image) throw daemon('No such image', 125);
      if (!network) throw daemon('network not found', 125);
      if (containers.has(name)) throw daemon(`Conflict. The container name ${name} is in use`, 125);
      assert.equal(computer.protected, true);
      assert.ok(network.options.includes('com.docker.network.bridge.enable_icc=false'));
      assert.ok(
        network.options.includes(
          `com.docker.network.bridge.name=${option(args, '--network').replace(`-${identity}`, '')}`,
        ),
      );
      for (const [index, arg] of args.entries())
        if (arg === '--volume') {
          const volume = args[index + 1].split(':')[0];
          if (!volumes.has(volume)) volumes.set(volume, 'empty');
        }
      containers.set(name, { image, network: option(args, '--network') });
      steps.push(`run ${name.split('-')[1]}`);
    }
    if (step === 'inspect') return computer.state(args.at(-1));
    return '';
  };
  computer.runGuest = async (script) => {
    const { protectNetworks, rebuildStore } = await import('../runtime/guest-config.mjs');
    const error = computer.broken(script === rebuildStore ? 'rebuild' : 'guest', script);
    if (error) throw error;
    if (script.includes('docker logs')) return `connection refused, says ${script.split(' ')[4]}`;
    if (script === protectNetworks) computer.protected = true;
    if (script === rebuildStore) {
      for (const store of [containers, networks, images]) store.clear();
      computer.protected = false;
      steps.push('rebuild');
    }
    return '';
  };
  return computer;
}

test('a damaged private computer is repaired in order inside its network rules and always keeps the owner’s volumes', async (t) => {
  const { computerNames, finishRuntime } = await import('../runtime/index.mjs');
  const ran = ['run workspace', 'run browser'];
  const start = async (t, { arrange = () => {}, options = {} }) => {
    const root = await mkdtemp(join(tmpdir(), 'nod-computer-repair-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const names = computerNames(root);
    const identity = names.workspace.slice('nod-workspace-'.length);
    const computer = syntheticComputer(names);
    const damaged = { ...arrange(computer, { names, identity }) };
    const attempt = () =>
      finishRuntime({
        dataRoot: root,
        resourcesPath: root,
        assets: root,
        identity,
        manifest: {
          images: ['postgres', 'workspace', 'browser'].map((name) => ({ name, id: `new-${name}` })),
        },
        saved: { port: 54329, password: 'synthetic-old-password' },
        save: async () => {},
        startGuest: async () => {},
        stopGuest: async () => {},
        controlRoot: root,
        docker: join(root, 'docker-fixture'),
        path: process.env.PATH,
        dockerEnvironment: { DOCKER_HOST: '', DOCKER_CONFIG: '' },
        runDocker: computer.runDocker,
        runGuest: computer.runGuest,
        status() {},
        prepareImage: async (name, load) => {
          if (computer.images.has(`new-${name}`)) return;
          const error = computer.broken('assets', name);
          if (error) throw Object.assign(error, { step: 'assets' });
          await load(async () => {
            const error = computer.broken('load', name);
            if (error) throw error;
            computer.images.set(`new-${name}`, {});
            computer.steps.push(`load ${name}`);
          });
        },
        ...options,
      }).then(
        () => undefined,
        (error) => error,
      );
    const error = await attempt();
    for (const name of damaged.lost ? [] : ['postgres', 'workspace', 'tools', 'browser'])
      assert.equal(computer.volumes.get(`nod-${name}-${identity}`), 'owner data');
    return { ...computer, computer, names, identity, error, attempt, ...damaged };
  };
  const once = (computer, match, details, exitCode) => {
    let left = 1;
    computer.broken = (step, detail) =>
      match(step, detail) && left-- > 0 ? computer.failed(details, exitCode) : undefined;
  };
  const loaded = (computer) => {
    for (const name of ['workspace', 'browser']) computer.images.set(`new-${name}`, {});
  };

  await t.test(
    'an update removes old containers and images before it loads new ones',
    async (t) => {
      const { error, steps } = await start(t, {
        arrange(computer, { names, identity }) {
          for (const name of ['workspace', 'browser']) {
            computer.images.set(`old-${name}`, {});
            computer.containers.set(names[name], {
              image: `old-${name}`,
              network: `nod-${name}-${identity}`,
            });
          }
          computer.broken = (step) =>
            step === 'load' && [...computer.images.keys()].some((id) => id.startsWith('old-'))
              ? computer.failed('write /var/lib/docker/tmp/layer.tar: no space left on device')
              : undefined;
        },
      });
      assert.equal(error, undefined);
      assert.deepEqual(steps, [
        'remove image',
        'remove image',
        'load workspace',
        'run workspace',
        'load browser',
        'run browser',
      ]);
    },
  );

  await t.test(
    'changed networks, containers and leftovers are replaced, not refused',
    async (t) => {
      const { error, steps, networks, identity } = await start(t, {
        arrange(computer, { names, identity }) {
          loaded(computer);
          computer.networks.set(`nod-workspace-${identity}`, {
            subnet: '10.9.0.0/24',
            options: [],
          });
          computer.networks.set('nod-browser-earlier', { subnet: '172.31.82.0/24', options: [] });
          computer.containers.set(names.workspace, { image: 'old', network: 'host' });
          computer.containers.set('foreign', { image: 'old', network: 'nod-browser-earlier' });
        },
      });
      assert.equal(error, undefined);
      assert.deepEqual(steps, ran);
      assert.equal(networks.get(`nod-workspace-${identity}`).subnet, '172.31.81.0/24');
      assert.deepEqual([...networks.keys()].sort(), [
        `nod-browser-${identity}`,
        `nod-workspace-${identity}`,
      ]);
    },
  );

  await t.test('one passing failure needs no new images', async (t) => {
    const { error, steps } = await start(t, {
      arrange(computer) {
        loaded(computer);
        once(computer, (step) => step === 'run', 'Error response from daemon: Address in use', 125);
      },
    });
    assert.equal(error, undefined);
    assert.deepEqual(steps, ran);
  });

  await t.test('a workspace that runs but answers no command gets fresh images', async (t) => {
    const { error, steps } = await start(t, {
      arrange(computer) {
        loaded(computer);
        computer.broken = (step, args) =>
          step === 'exec' && args.includes('bash') && !computer.steps.includes('load workspace')
            ? computer.failed('OCI runtime exec failed: exec format error', 126)
            : undefined;
      },
    });
    assert.equal(error, undefined);
    assert.equal(steps.filter((step) => step === 'remove image').length, 2);
    assert.ok(!steps.includes('rebuild'));
    assert.deepEqual(steps.slice(-4), ['load workspace', ran[0], 'load browser', ran[1]]);
  });

  await t.test('a workspace that stops gets fresh images, unless memory ran out', async (t) => {
    for (const [state, repaired] of [
      ['exited 127 false 0 exec: "sleep": executable file not found in $PATH', true],
      ['exited 1 false 0 ', true],
      ['exited 137 true 0 ', false],
    ]) {
      const { error, steps, images, names } = await start(t, {
        arrange(computer, { names }) {
          loaded(computer);
          computer.state = (name) =>
            name === names.workspace && !computer.steps.includes('load workspace')
              ? state
              : 'running 0 false 0 ';
        },
      });
      assert.equal(error?.code, repaired ? undefined : 'NOD_CONTAINER_STOPPED');
      if (error) assert.ok(error.details.endsWith(`says ${names.workspace}`));
      assert.deepEqual(
        [error?.container, error?.outOfMemory],
        repaired ? [undefined, undefined] : ['workspace', true],
      );
      assert.equal(steps.includes('load workspace'), repaired);
      assert.ok(images.has('new-workspace') && !steps.includes('rebuild'));
    }
  });

  await t.test('an image without its user is loaded again', async (t) => {
    const { error, steps } = await start(t, {
      arrange(computer) {
        loaded(computer);
        computer.broken = (step) =>
          step === 'run' && !computer.steps.includes('load workspace')
            ? computer.failed('unable to find user node: no matching entries in passwd file', 125)
            : undefined;
      },
    });
    assert.equal(error, undefined);
    assert.ok(steps.includes('load workspace') && !steps.includes('rebuild'));
  });

  await t.test('a damaged store is rebuilt when an image can no longer be loaded', async (t) => {
    const { error, steps } = await start(t, {
      arrange(computer) {
        computer.broken = (step) =>
          step === 'load' && !computer.steps.includes('rebuild')
            ? computer.failed('Error processing tar file: invalid diffID for layer 3')
            : undefined;
      },
    });
    assert.equal(error, undefined);
    assert.deepEqual(steps, ['rebuild', 'load workspace', ran[0], 'load browser', ran[1]]);
  });

  await t.test('a full guest disk is cleared once, then named, until a start works', async (t) => {
    const result = await start(t, {
      arrange(computer) {
        computer.broken = (step) =>
          step === 'load' ? computer.failed('no space left on device') : undefined;
      },
    });
    assert.equal(result.error.code, 'NOD_GUEST_STORAGE_FULL');
    assert.equal(failureReason(result.error), 'no-space');
    assert.equal(ownerAction(result.error), undefined);
    assert.deepEqual(result.steps, ['rebuild']);
    assert.equal((await result.attempt()).code, 'NOD_GUEST_STORAGE_FULL');
    assert.deepEqual(result.steps, ['rebuild']);
    result.computer.broken = () => {};
    assert.equal(await result.attempt(), undefined);
    result.steps.length = 0;
    result.computer.broken = (step) =>
      step === 'run' && !result.steps.includes('rebuild')
        ? result.computer.failed('layer does not exist', 125)
        : undefined;
    assert.equal(await result.attempt(), undefined);
    assert.ok(result.steps.includes('rebuild'));
  });

  await t.test(
    'a read-only disk, a stopped engine and a failed download never cost an image',
    async (t) => {
      for (const [step, details, facts] of [
        ['run', 'mkdir /var/lib/docker/overlay2/x: read-only file system', 'read-only'],
        ['run', 'Cannot connect to the Docker daemon. Is the docker daemon running?', 'refused'],
        ['assets', 'The Nod runtime download did not complete.', 'unknown'],
      ]) {
        const { error, steps, images } = await start(t, {
          arrange(computer) {
            computer.images.set('new-workspace', {});
            computer.broken = (current) =>
              current === step ? computer.failed(details) : undefined;
          },
        });
        assert.equal(failureReason(error), facts);
        assert.ok(images.has('new-workspace'));
        assert.ok(!steps.includes('rebuild') && !steps.includes('remove image'));
      }
    },
  );

  await t.test('the computer restarts before any image or store is replaced', async (t) => {
    for (const [details, cure, expected, seen] of [
      ['read-only file system', 'restart', ran, [['guest-restart', true]]],
      [
        'exec format error',
        'restart',
        ran,
        [
          ['retry', false],
          ['guest-restart', true],
        ],
      ],
      [
        'input/output error',
        'rebuild',
        undefined,
        [
          ['guest-restart', false],
          ['store-rebuild', true],
        ],
      ],
      [
        'exec format error',
        'never',
        undefined,
        [
          ['retry', false],
          ['guest-restart', false],
          ['image-reload', false],
          ['store-rebuild', false],
        ],
      ],
    ]) {
      let cured = false;
      const repairs = [];
      let computer;
      const { error, steps } = await start(t, {
        arrange(created) {
          computer = created;
          loaded(computer);
          computer.broken = (step) => {
            if (cure === 'rebuild') cured = computer.steps.includes('rebuild');
            return step === 'run' && !cured ? computer.failed(details, 125) : undefined;
          };
        },
        options: {
          stopGuest: async () => {
            computer.protected = false;
            cured = cure === 'restart';
          },
          onEvent: ({ event, repair, worked }) => {
            assert.equal(event, 'repair');
            repairs.push([repair, worked]);
          },
        },
      });
      assert.deepEqual(repairs, seen);
      assert.equal(error === undefined, cure !== 'never');
      if (expected) assert.deepEqual(steps, expected);
    }
  });

  await t.test('an engine that stays down gets a new store after one restart', async (t) => {
    const down = Object.assign(new Error('Synthetic engine'), {
      code: 'NOD_COMPUTER_DOCKER_UNAVAILABLE',
    });
    const repairs = [];
    let computer;
    const { error, steps } = await start(t, {
      arrange(created) {
        computer = created;
      },
      options: {
        startGuest: async () => {
          if (!computer.steps.includes('rebuild')) throw down;
        },
        onEvent: ({ repair, worked }) => repairs.push([repair, worked]),
      },
    });
    assert.equal(error, undefined);
    assert.deepEqual(steps, ['rebuild', 'load workspace', ran[0], 'load browser', ran[1]]);
    assert.deepEqual(repairs, [
      ['guest-restart', false],
      ['store-rebuild', true],
    ]);
  });

  await t.test('only a store that cannot be rebuilt means a broken computer', async (t) => {
    for (const [exitCode, broken] of [
      [65, true],
      [1, false],
      [255, false],
    ]) {
      const { error, steps, attempt } = await start(t, {
        arrange(computer) {
          loaded(computer);
          computer.broken = (step) =>
            ['run', 'rebuild'].includes(step)
              ? computer.failed('layer does not exist', step === 'run' ? 125 : exitCode)
              : undefined;
        },
      });
      assert.equal(computerBroken(error), broken);
      assert.ok(steps.includes('load workspace'));
      steps.length = 0;
      assert.ok(await attempt());
      assert.deepEqual(steps, []);
    }
  });

  await t.test('files that are gone from a used computer are told once', async (t) => {
    for (const used of [true, undefined]) {
      const saved = { port: 54329, password: 'synthetic', used };
      const notes = [];
      const { attempt, error, computer } = await start(t, {
        arrange(computer) {
          computer.volumes.clear();
          loaded(computer);
          computer.broken = (step, args) =>
            step === 'run' && args.includes('new-browser') ? computer.failed('', 125) : undefined;
          return { lost: true };
        },
        options: { saved, onNote: (note) => notes.push(note) },
      });
      assert.ok(error);
      assert.deepEqual(notes, []);
      computer.broken = () => {};
      for (let start = 0; start < 2; start++) assert.equal(await attempt(), undefined);
      assert.equal(notes.length, used ? 1 : 0);
      assert.equal(saved.used, true);
    }
  });

  await t.test('saved data on a kept disk is never replaced by an empty database', async (t) => {
    let moved = 0;
    const database = { pendingMove: true, moved: async () => moved++ };
    const { error, steps, computer } = await start(t, {
      arrange(computer, { identity }) {
        computer.volumes.set(`nod-postgres-${identity}`, 'owner data');
        computer.runDocker = ((run) => async (args) =>
          args[0] === 'volume' && args[1] === 'ls' ? `nod-workspace-${identity}` : run(args))(
          computer.runDocker,
        );
      },
      options: {
        database,
        saved: { port: 54329, password: 'synthetic', keptPaths: ['/synthetic/earlier-computer'] },
      },
    });
    assert.equal(error.code, 'NOD_DATABASE_MOVE_FAILED');
    assert.match(error.message, /earlier-computer/);
    assert.equal(moved, 0);
    assert.equal(computer.containers.size, 0);
    assert.deepEqual(steps, []);
  });
});

test('a slow image load goes on while the disk changes and ends when nothing moves', async () => {
  const { whileProgressing } = await import('../runtime/index.mjs');
  const until = ({ signal }) =>
    new Promise((_, reject) =>
      signal.addEventListener('abort', () => reject(new Error('Nod setup was cancelled.'))),
    );
  const limits = { idle: 60, interval: 10 };
  let used = 0;
  assert.equal(
    await whileProgressing(
      () => new Promise((resolve) => setTimeout(resolve, 300, 'loaded')),
      async () => used++,
      limits,
    ),
    'loaded',
  );
  for (const measure of [
    async () => 1,
    async () => {
      throw new Error('Synthetic hung computer');
    },
  ])
    await assert.rejects(whileProgressing(until, measure, limits), { name: 'TimeoutError' });
  const full = new Error('Synthetic full drive');
  const check = async () => {
    if (used++ > 40) throw full;
  };
  await assert.rejects(
    whileProgressing(until, async () => used++, { ...limits, check }),
    full,
  );
  const owner = new AbortController();
  const stopped = whileProgressing(until, async () => used++, { ...limits, signal: owner.signal });
  owner.abort(new Error('Synthetic quit'));
  await assert.rejects(stopped, /Synthetic quit/);
});

test('runtime fingerprints cover the locked packages and every source the images use, and reject symlinked input roots', async (t) => {
  const { cp, realpath } = await import('node:fs/promises');
  const { build } = await import('esbuild');
  const { browserEntries, browserInputs, browserTools, runtimeInputs } =
    await import('../scripts/runtime-inputs.mjs');
  const root = await realpath(await mkdtemp(join(tmpdir(), 'nod-runtime-inputs-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const repository = fileURLToPath(new URL('../../', import.meta.url));
  const bundle = await build({
    entryPoints: browserEntries,
    absWorkingDir: repository,
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
    metafile: true,
    outdir: 'out',
    logLevel: 'silent',
  });
  const browser = await browserInputs();
  const input = await runtimeInputs();
  const windows = await runtimeInputs('win32-x64');
  const locked = (inputs, name) => inputs.some((path) => path.startsWith(`lock:${name}@`));
  const dependencyManifest = (path) =>
    /^(?:package\.json|pnpm-lock\.yaml|patches(?:\/|$))/.test(path);
  for (const path of Object.keys(bundle.metafile.inputs)) {
    if (!path.includes('node_modules/')) {
      assert.ok(browser.sources.includes(path), path);
      continue;
    }
    const name = path
      .split('node_modules/')
      .at(-1)
      .match(/^(?:@[^/]+\/)?[^/]+/)[0];
    assert.ok(locked(input.inputs, name) && locked(windows.inputs, name), path);
  }
  const browserDockerfile = await readFile(join(repository, 'Dockerfile.browser'), 'utf8');
  assert.ok(browserDockerfile.includes(`esbuild ${browserEntries.join(' ')} `));
  for (const [, name] of browserDockerfile.matchAll(
    /node_modules\/(?:\.bin\/)?((?:@[\w.-]+\/)?[\w.-]+)/g,
  )) {
    assert.ok(browserTools.includes(name), name);
    assert.ok(locked(input.inputs, name) && locked(windows.inputs, name), name);
  }
  const windowsCopies = [
    ...(
      await readFile(join(repository, 'desktop/scripts/prepare-windows-runtime.mjs'), 'utf8')
    ).matchAll(/copyFile\(join\(root, '([^']+)'\)/g),
  ].map(([, path]) => path);
  assert.ok(windowsCopies.length);
  for (const path of windowsCopies) assert.ok(windows.inputs.includes(path), path);
  const covered = (inputs, path) => {
    const full = join(repository, path);
    if (!existsSync(full) || !statSync(full).isDirectory()) return inputs.includes(path);
    return readdirSync(full, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .every((entry) =>
        inputs.includes(
          relative(repository, join(entry.parentPath, entry.name)).replaceAll('\\', '/'),
        ),
      );
  };
  for (const path of ['Dockerfile.workspace', 'Dockerfile.browser']) {
    const dockerfile = await readFile(join(repository, path), 'utf8');
    for (const [, sources] of dockerfile.matchAll(
      /^(?:COPY|ADD)(?! --from)(?:\s+--\S+)*\s+(.+)\s+\S+$/gm,
    ))
      for (const source of sources.split(/\s+/))
        if (source !== 'src' && !dependencyManifest(source))
          assert.ok(covered(input.inputs, source), `${path}: ${source}`);
    for (const [source] of dockerfile.matchAll(/\bsrc\/[\w./-]+/g))
      assert.ok(covered(input.inputs, source), `${path}: ${source}`);
  }
  for (const [inputs, roots] of [
    [input.inputs, ['desktop/scripts/prepare-runtime.mjs', 'desktop/scripts/runtime-pack.mjs']],
    [
      windows.inputs,
      ['desktop/scripts/prepare-runtime.mjs', 'desktop/scripts/prepare-windows-runtime.mjs'],
    ],
  ]) {
    const seen = new Set();
    const visit = async (path) => {
      if (
        seen.has(path) ||
        path === 'desktop/scripts/runtime-inputs.mjs' ||
        dependencyManifest(path)
      )
        return;
      seen.add(path);
      assert.ok(covered(inputs, path), path);
      if (!path.endsWith('.mjs')) return;
      const source = await readFile(join(repository, path), 'utf8');
      const targets = [
        ...[...source.matchAll(/(?:from\s*|import\(\s*)'(\.{1,2}\/[^']+\.mjs)'/g)].map(
          ([, target]) => posix.join(posix.dirname(path), target),
        ),
        ...[
          ...source.matchAll(
            /'((?:desktop|src|patches)\/[^'*]+|Dockerfile\.[\w.]+|\.dockerignore|package\.json|pnpm-[\w.-]+\.yaml)'/g,
          ),
        ].map(([, target]) => target),
      ];
      for (const target of targets)
        if (await stat(join(repository, target)).catch(() => undefined)) await visit(target);
    };
    for (const root of roots) await visit(root);
    assert.ok(seen.size > roots.length);
  }
  for (const path of [
    'Dockerfile.browser',
    'Dockerfile.workspace',
    'desktop/runtime/Dockerfile.windows',
  ])
    for (const stage of (await readFile(join(repository, path), 'utf8')).split(/^FROM /m))
      if (stage.includes('apt-get install'))
        assert.match(
          stage.slice(0, stage.indexOf('apt-get install')),
          /^ARG NOD_RUNTIME_REFRESH$/m,
          path,
        );
  const dockerfiles = `${browserDockerfile}\n${await readFile(join(repository, 'Dockerfile.workspace'), 'utf8')}`;
  for (const [, path] of dockerfiles.matchAll(/^COPY (?:--\S+ )*(src\/\S+)/gm))
    assert.ok(input.inputs.includes(path), path);
  const sourcePaths = [...input.inputs, ...windows.inputs].filter(
    (path) => !path.includes(':') && !path.startsWith('@') && !path.startsWith('signing.'),
  );
  for (const path of new Set([
    ...sourcePaths,
    'package.json',
    'pnpm-lock.yaml',
    'desktop/package.json',
    'desktop/pnpm-lock.yaml',
    'desktop/scripts/runtime-inputs.mjs',
  ])) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await cp(join(repository, path), join(root, path));
  }
  const run = () =>
    promisify(execFile)(process.execPath, [join(root, 'desktop/scripts/runtime-inputs.mjs')], {
      env: { PATH: process.env.PATH },
    });
  const before = JSON.parse((await run()).stdout).fingerprint;
  const lockPath = join(root, 'pnpm-lock.yaml');
  const lockSource = await readFile(lockPath, 'utf8');
  for (const [name, image] of [
    ['zod', true],
    ['agent-browser', true],
    ['@esbuild/linux-arm64', true],
    ['posthog-node', false],
    ['react', false],
  ]) {
    const entry = new RegExp(
      `^( {2}'?${name.replaceAll('/', '\\/')}@[^:\\s]+'?:\\n {4}resolution: \\{integrity: )\\S+\\}`,
      'm',
    );
    assert.match(lockSource, entry, name);
    await writeFile(lockPath, lockSource.replace(entry, '$1sha512-synthetic}'));
    const fingerprint = JSON.parse((await run()).stdout).fingerprint;
    if (image) assert.notEqual(fingerprint, before, name);
    else assert.equal(fingerprint, before, name);
  }
  await writeFile(lockPath, `${lockSource}\nsyntheticDependencyChange: true\n`);
  assert.equal(JSON.parse((await run()).stdout).fingerprint, before);
  await writeFile(lockPath, lockSource);
  const manifestPath = join(root, 'package.json');
  const manifestSource = await readFile(manifestPath, 'utf8');
  const manifest = JSON.parse(manifestSource);
  await writeFile(
    manifestPath,
    JSON.stringify({ ...manifest, dependencies: { ...manifest.dependencies, synthetic: '1.0.0' } }),
  );
  assert.equal(JSON.parse((await run()).stdout).fingerprint, before);
  await writeFile(manifestPath, JSON.stringify({ ...manifest, packageManager: 'pnpm@0.0.0' }));
  assert.notEqual(JSON.parse((await run()).stdout).fingerprint, before);
  await writeFile(manifestPath, manifestSource);
  for (const path of [
    'src/shared/public-address.ts',
    'src/providers/docker/save-video.py',
    'pnpm-workspace.yaml',
  ]) {
    const file = join(root, path);
    const source = await readFile(file, 'utf8');
    await writeFile(file, `${source}\n// synthetic runtime change\n`);
    assert.notEqual(JSON.parse((await run()).stdout).fingerprint, before);
    await writeFile(file, source);
  }
  for (const path of [
    'src/server/index.ts',
    'src/web/pages/chat/index.tsx',
    '.github/workflows/desktop-release.yml',
    'patches/libsignal@6.0.0.patch',
    'desktop/scripts/runtime-inputs.mjs',
  ]) {
    const file = join(root, path);
    await mkdir(dirname(file), { recursive: true });
    const source = await readFile(file, 'utf8').catch(() => '');
    await writeFile(file, `${source}\nexport const syntheticAppChange = true;\n`);
  }
  assert.equal(JSON.parse((await run()).stdout).fingerprint, before);
  const windowsRun = (env = {}) =>
    promisify(execFile)(process.execPath, [join(root, 'desktop/scripts/runtime-inputs.mjs')], {
      env: { PATH: process.env.PATH, NOD_DESKTOP_TARGET: 'win32-x64', ...env },
    }).then(({ stdout }) => JSON.parse(stdout).fingerprint);
  const windowsBefore = await windowsRun();
  const refreshed = await promisify(execFile)(
    process.execPath,
    [join(root, 'desktop/scripts/runtime-inputs.mjs')],
    { env: { PATH: process.env.PATH, NOD_RUNTIME_REFRESH: '2026-10-19' } },
  );
  assert.notEqual(JSON.parse(refreshed.stdout).fingerprint, before);
  assert.notEqual(await windowsRun({ NOD_RUNTIME_REFRESH: '2026-10-19' }), windowsBefore);
  assert.equal(
    await windowsRun({
      NOD_SIGNING_MODE: 'self-signed',
      NOD_SIGNING_IDENTITY: 'Synthetic Nod Signing',
      NOD_SIGNING_CERTIFICATE_SHA256: 'a'.repeat(64),
    }),
    windowsBefore,
  );
  for (const path of [
    ...windowsCopies,
    'desktop/scripts/prepare-windows-runtime.mjs',
    'desktop/scripts/speech-sources.mjs',
    'desktop/licenses/speech.md',
  ]) {
    const file = join(root, path);
    const source = await readFile(file, 'utf8');
    await writeFile(file, `${source}\n# synthetic runtime change\n`);
    assert.notEqual(await windowsRun(), windowsBefore, path);
    assert.equal(JSON.parse((await run()).stdout).fingerprint, before, path);
    await writeFile(file, source);
  }
  const outside = join(root, 'outside');
  await mkdir(outside);
  await writeFile(join(outside, 'must-not-be-hashed'), 'Synthetic outside-checkout content');
  const ports = join(root, 'src/ports');
  await rm(ports, { recursive: true });
  await symlink(outside, ports);
  await assert.rejects(run());
  await rm(ports);
  await cp(join(repository, 'src/ports'), ports, { recursive: true });
  assert.equal(JSON.parse((await run()).stdout).fingerprint, before);
  await rm(join(root, 'Dockerfile.workspace'));
  await symlink(join(outside, 'must-not-be-hashed'), join(root, 'Dockerfile.workspace'));
  await assert.rejects(run());
});

test('remote runtime preparation rejects forged content IDs and changed installed descriptors, and downloads a damaged installed runtime again', async (t) => {
  const { prepareRuntimeUpdate } = await import('../runtime/assets.mjs');
  const f = await fixture(t);
  const installed = await installRuntimeArchive(f);
  const before = await readFile(join(installed, 'lima/bin/limactl'));
  const marker = await readFile(join(installed, '.ready.json'));
  const options = {
    ...f,
    downloadUrl: 'https://updates.example.invalid/runtime',
    fetch: () => assert.fail('A rejected descriptor must not download'),
  };
  await assert.rejects(prepareRuntimeUpdate({ ...f.release, id: '0'.repeat(64) }, options));
  await assert.rejects(
    prepareRuntimeUpdate(
      { ...f.release, archive: { ...f.release.archive, sha256: 'a'.repeat(64) } },
      options,
    ),
  );
  assert.equal(
    await prepareRuntimeUpdate(
      { ...f.release, url: 'https://updates.example.invalid/replaced' },
      options,
    ),
    installed,
  );
  await writeFile(
    join(f.resourcesPath, 'runtime-release.json'),
    JSON.stringify({ ...f.release, url: 'https://updates.example.invalid/original' }),
  );
  assert.equal(
    await prepareRuntimeUpdate(
      { ...f.release, url: 'https://updates.example.invalid/replaced' },
      options,
    ),
    installed,
  );
  assert.equal(await prepareRuntimeUpdate(f.release, options), installed);
  assert.equal(await prepareRuntimeUpdate(f.release, options), installed);
  assert.deepEqual(await readFile(join(installed, 'lima/bin/limactl')), before);
  assert.deepEqual(await readFile(join(installed, '.ready.json')), marker);
  assert.deepEqual(await readdir(f.cacheRoot), [f.release.id]);
  const archive = await readFile(f.archivePath);
  let downloads = 0;
  let repairs = 0;
  const repairing = {
    ...options,
    fetch: async () => {
      downloads++;
      return new Response(Buffer.from(archive));
    },
    onRepair: () => repairs++,
  };
  const limactl = f.release.files.find((entry) => entry.path === 'lima/bin/limactl');
  await chmod(join(installed, 'lima/bin/limactl'), limactl.mode ^ 0o100);
  await assert.rejects(
    prepareRuntimeUpdate(f.release, {
      ...repairing,
      inspectDisk: async () => ({ bavail: 0n, bsize: 4096n }),
    }),
    { code: 'RUNTIME_DISK_SPACE' },
  );
  assert.deepEqual(await readFile(join(installed, '.ready.json')), marker);
  assert.deepEqual(await readFile(join(installed, 'lima/bin/limactl')), before);
  await chmod(join(installed, 'lima/bin/limactl'), limactl.mode);
  assert.equal(await findRuntimeAssets(f), installed);
  for (const damage of [
    () => writeFile(join(installed, 'lima/bin/limactl'), 'Changed synthetic executable'),
    () => chmod(join(installed, 'lima/bin/limactl'), limactl.mode ^ 0o100),
  ]) {
    await damage();
    assert.equal(await findRuntimeAssets(f), undefined);
    assert.equal(
      await prepareRuntimeUpdate(
        { ...f.release, url: 'https://updates.example.invalid/replaced' },
        repairing,
      ),
      installed,
    );
    assert.equal(await findRuntimeAssets(f), installed);
    assert.deepEqual(await readFile(join(installed, 'lima/bin/limactl')), before);
  }
  assert.equal(downloads, 2);
  assert.equal(repairs, 2);
  assert.equal(await prepareRuntimeUpdate(f.release, repairing), installed);
  assert.equal(downloads, 2);
  assert.deepEqual(await readdir(f.cacheRoot), [f.release.id]);
  await writeFile(join(installed, 'lima/bin/limactl'), 'Changed synthetic executable');
  await assert.rejects(
    prepareRuntimeUpdate(f.release, {
      ...repairing,
      fetch: async () => new Response(null, { status: 503 }),
    }),
  );
  assert.equal(repairs, 2);
  assert.equal(await prepareRuntimeUpdate(f.release, repairing), installed);
  assert.equal(downloads, 3);
  assert.equal(repairs, 3);
  await rm(installed, { recursive: true, force: true });
  assert.equal(await prepareRuntimeUpdate(f.release, repairing), installed);
  assert.equal(downloads, 4);
  assert.equal(repairs, 3);
  assert.equal(await findRuntimeAssets(f), installed);
  assert.deepEqual(await readdir(f.cacheRoot), [f.release.id]);
});

test('a different verified runtime downloads into its own cache, survives corrupt downloads, and is reused without starting a VM', async (t) => {
  const { prepareRuntimeUpdate } = await import('../runtime/assets.mjs');
  const current = await fixture(t);
  const installed = await installRuntimeArchive(current);
  const next = await fixture(t);
  const executable = join(next.source, 'lima/bin/limactl');
  await writeFile(executable, 'Synthetic second runtime');
  const file = next.release.files.find((entry) => entry.path === 'lima/bin/limactl');
  file.bytes = (await stat(executable)).size;
  file.sha256 = await assetHash(executable);
  next.release.id = createHash('sha256').update(JSON.stringify(next.release.files)).digest('hex');
  await create(
    { cwd: next.source, file: next.archivePath, portable: true, noMtime: true, gzip: true },
    next.release.files.map((entry) => entry.path),
  );
  next.release.archive = {
    bytes: (await stat(next.archivePath)).size,
    sha256: await assetHash(next.archivePath),
  };
  const bytes = await readFile(next.archivePath);
  let downloads = 0;
  let corrupt = true;
  const options = {
    ...current,
    downloadUrl: 'https://updates.example.invalid/runtime',
    fetch: async () => {
      downloads++;
      const content = Buffer.from(bytes);
      if (corrupt) content[30] ^= 1;
      return new Response(content);
    },
  };
  await assert.rejects(prepareRuntimeUpdate(next.release, options));
  assert.equal(await findRuntimeAssets(current), installed);
  assert.deepEqual(
    (await readdir(current.cacheRoot)).sort(),
    [current.release.id, next.release.id].sort(),
  );
  assert.equal(await findRuntimeAssets({ ...options, release: next.release }), undefined);
  corrupt = false;
  const prepared = await prepareRuntimeUpdate(next.release, options);
  assert.notEqual(prepared, installed);
  assert.equal(
    await readFile(join(prepared, 'lima/bin/limactl'), 'utf8'),
    'Synthetic second runtime',
  );
  assert.equal(await prepareRuntimeUpdate(next.release, options), prepared);
  assert.equal(downloads, 2);
  assert.equal(await findRuntimeAssets(current), installed);
  assert.deepEqual(
    (await readdir(current.cacheRoot)).sort(),
    [current.release.id, next.release.id].sort(),
  );
});

test('runtime cleanup removes only old unmounted packs and leftovers inside the managed cache', async (t) => {
  const { removeUnusedRuntimes } = await import('../runtime/assets.mjs');
  const cacheRoot = await realpath(await mkdtemp(join(tmpdir(), 'nod-runtime-cleanup-')));
  t.after(() => rm(cacheRoot, { recursive: true, force: true }));
  const id = (letter) => letter.repeat(64);
  const names = {
    current: id('a'),
    mounted: id('b'),
    old: id('c'),
    recent: id('d'),
    download: `${id('e')}.${'1'.repeat(12)}.download`,
    install: `${id('f')}.install-${'2'.repeat(12)}`,
    other: 'notes',
  };
  for (const name of Object.values(names)) await mkdir(join(cacheRoot, name));
  const past = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
  for (const name of Object.values(names))
    if (name !== names.recent) await utimes(join(cacheRoot, name), past, past);
  const elsewhere = join(cacheRoot, 'outside', id('a'));
  assert.deepEqual(await removeUnusedRuntimes({ current: elsewhere, cacheRoot }), []);
  const removed = await removeUnusedRuntimes({
    current: join(cacheRoot, names.current),
    keep: [join(cacheRoot, names.mounted)],
    cacheRoot,
  });
  assert.deepEqual(removed.sort(), [names.old, names.download, names.install].sort());
  assert.deepEqual(
    (await readdir(cacheRoot)).sort(),
    [names.current, names.mounted, names.recent, names.other].sort(),
  );
});

test('runtime removes images outside its manifest and leaves an image that is in use', async () => {
  const { removeImages } = await import('../runtime/index.mjs');
  const current = `sha256:${'a'.repeat(64)}`;
  const stale = [`sha256:${'b'.repeat(64)}`, `sha256:${'c'.repeat(64)}`];
  const removed = [];
  const runDocker = async (args) => {
    if (args[1] === 'ls') return [current, ...stale, stale[0]].join('\n');
    assert.ok(!args.includes('--force'));
    removed.push(args[2]);
    if (args[2] === stale[1]) throw new Error('image is being used by running container');
    return '';
  };
  assert.equal(await removeImages(runDocker, [current]), 2);
  assert.deepEqual(removed, stale);
});

test(
  'removing all data restarts after deletion and preserves the app and other profiles',
  { skip: process.platform === 'win32' },
  async (t) => {
    const { removeProfile } = await import('../runtime/index.mjs');
    const root = await realpath(await mkdtemp(join(tmpdir(), 'nod-remove-profile-')));
    const home = process.env.HOME;
    process.env.HOME = join(root, 'home');
    t.after(async () => {
      process.env.HOME = home;
      await rm(root, { recursive: true, force: true });
    });
    const homes = join(root, 'home', '.nod-desktop');
    const profiles = [join(root, 'nod/profiles/local'), join(root, 'Other/profiles/local')];
    const generation = 'a'.repeat(32);
    const original = (profile) =>
      join(homes, createHash('sha256').update(profile).digest('hex').slice(0, 12));
    const computer = (profile) =>
      profile === profiles[0] ? original(profile + '\0' + generation) : original(profile);
    const state = (profile) =>
      JSON.stringify({
        version: 1,
        limaHome: computer(profile),
        generation: profile === profiles[0] ? generation : undefined,
      });
    await mkdir(original(profiles[0]), { recursive: true });
    await writeFile(join(original(profiles[0]), 'disk'), 'Previous workspace');
    const application = join(root, 'nod.app');
    await writeFile(application, 'synthetic app');
    for (const profile of profiles) {
      await mkdir(join(profile, 'desktop-runtime'), { recursive: true });
      await writeFile(join(profile, 'desktop-runtime/state.json'), state(profile));
      await mkdir(join(computer(profile), 'nod'), { recursive: true });
      await writeFile(join(computer(profile), 'nod/lima.yaml'), '{}');
    }
    const source = await readFile(new URL('../main/main.mjs', import.meta.url), 'utf8');
    let response = 1;
    let storageCleared = false;
    let cacheCleared = false;
    let relaunched = false;
    let exited = false;
    const copiedIds = [];
    const removeAllData = runInNewContext(
      `${source
        .slice(
          source.indexOf('async function removeAllData()'),
          source.indexOf('async function finishQuit('),
        )
        .replace(/await import\([\s\S]*?\);/, 'runtime;')}; removeAllData`,
      {
        quitting: false,
        remoteConnection: undefined,
        analyticsConfiguration: async () => ({
          distinctId: 'local:00000000-0000-4000-8000-000000000001',
        }),
        clipboard: { writeText: (value) => copiedIds.push(value) },
        dialog: {
          showMessageBox: async () => {
            const current = response;
            if (current === 2) response = 1;
            return { response: current };
          },
        },
        quit: async (complete) => complete(),
        runtime: { removeProfile },
        profileRoot: profiles[0],
        engineRoot: root,
        session: {
          fromPartition: () => ({
            clearStorageData: async () => {
              storageCleared = true;
            },
            clearCache: async () => {
              cacheCleared = true;
            },
          }),
        },
        setOpenAtLogin() {},
        app: {
          relaunch() {
            assert.equal(storageCleared && cacheCleared, true);
            assert.equal(existsSync(profiles[0]), false);
            assert.equal(existsSync(computer(profiles[0])), false);
            assert.equal(readFileSync(application, 'utf8'), 'synthetic app');
            relaunched = true;
          },
          exit() {
            assert.equal(relaunched, true);
            exited = true;
          },
        },
      },
    );
    response = 2;
    await removeAllData();
    assert.deepEqual(copiedIds, ['local:00000000-0000-4000-8000-000000000001']);
    assert.equal(exited, false);
    assert.equal(existsSync(profiles[0]), true);
    assert.equal(
      await readFile(join(profiles[0], 'desktop-runtime/state.json'), 'utf8'),
      state(profiles[0]),
    );
    assert.equal(await readFile(join(computer(profiles[0]), 'nod/lima.yaml'), 'utf8'), '{}');
    assert.equal(storageCleared, false);
    assert.equal(cacheCleared, false);
    assert.equal(relaunched, false);
    response = 0;
    await removeAllData();
    assert.equal(exited, true);
    await assert.rejects(stat(profiles[0]), { code: 'ENOENT' });
    await assert.rejects(stat(computer(profiles[0])), { code: 'ENOENT' });
    assert.equal(
      await readFile(join(profiles[1], 'desktop-runtime/state.json'), 'utf8'),
      state(profiles[1]),
    );
    assert.equal(await readFile(join(computer(profiles[1]), 'nod/lima.yaml'), 'utf8'), '{}');
    const secondState = join(profiles[1], 'desktop-runtime/state.json');
    await assert.rejects(stat(original(profiles[0])), { code: 'ENOENT' });
    await mkdir(original(profiles[0]));
    for (const damaged of [
      JSON.stringify({ version: 1, limaHome: original(profiles[0]) }),
      '{"version":1,',
      undefined,
    ]) {
      await mkdir(dirname(secondState), { recursive: true });
      if (damaged === undefined) await rm(secondState, { force: true });
      else await writeFile(secondState, damaged);
      await mkdir(join(computer(profiles[1]), 'nod.damaged-20260102030405'), { recursive: true });
      await removeProfile({ dataRoot: profiles[1], resourcesPath: root });
      await assert.rejects(stat(profiles[1]), { code: 'ENOENT' });
      assert.deepEqual(await readdir(homes), [basename(original(profiles[0]))]);
    }
    assert.deepEqual(await readdir(join(root, 'nod/profiles')), []);
  },
);

test(
  'removing a profile with damaged private computer settings removes its only computer',
  windowsOnly,
  async (t) => {
    const { removeProfile } = await import('../runtime/index.mjs');
    const root = await realpath(await mkdtemp(join(tmpdir(), 'nod-remove-damaged-')));
    const home = process.env.HOME;
    process.env.HOME = join(root, 'home');
    t.after(async () => {
      process.env.HOME = home;
      await rm(root, { recursive: true, force: true });
    });
    const homes = join(root, 'home', '.nod-desktop');
    const dataRoot = join(root, 'nod/profiles/local');
    const statePath = join(dataRoot, 'desktop-runtime/state.json');
    const computer = createHash('sha256').update(dataRoot).digest('hex').slice(0, 12);
    for (const damaged of ['', '{"version":1,"limaHo', 'null', '{"version":1}']) {
      await mkdir(dirname(statePath), { recursive: true });
      await writeFile(statePath, damaged);
      await mkdir(join(homes, computer, 'nod'), { recursive: true });
      await writeFile(join(homes, computer, 'nod/disk'), 'Synthetic owner data');
      assert.deepEqual(await readdir(homes), [computer]);
      await removeProfile({ dataRoot, resourcesPath: root });
      await assert.rejects(stat(dataRoot), { code: 'ENOENT' }, damaged);
      await assert.rejects(stat(homes), { code: 'ENOENT' }, damaged);
      assert.deepEqual(await readdir(dirname(dataRoot)), [], damaged);
    }
  },
);

test('local test installs refuse normal apps and cannot reuse or follow foreign profiles', async (t) => {
  const { testProfile, validateTestApplication } = await import('../scripts/test-install.mjs');
  const temporary = await realpath(await mkdtemp(join(tmpdir(), 'nod-test-install-')));
  t.after(() => rm(temporary, { recursive: true, force: true }));
  const application = join(temporary, 'nod.app');
  const packagePath = join(application, 'Contents', 'Resources', 'app', 'package.json');
  await mkdir(dirname(packagePath), { recursive: true });
  await writeFile(packagePath, JSON.stringify({ name: 'nod-desktop', productName: 'nod' }));
  await assert.rejects(validateTestApplication(application), /not an isolated Nod test/);
  await writeFile(
    packagePath,
    JSON.stringify({
      name: 'nod-setup-test',
      productName: 'nod Setup Test',
      nodBuild: { testProfile: true },
    }),
  );
  await validateTestApplication(application);
  const linkedApp = join(temporary, 'linked.app');
  await symlink(application, linkedApp, 'dir');
  await assert.rejects(validateTestApplication(linkedApp), /real directory/);
  const profiles = join(temporary, 'profiles');
  const fresh = await testProfile(profiles, 'fresh', true);
  const saved = join(fresh, 'saved-data');
  await writeFile(saved, 'synthetic preserved account data');
  assert.equal(await testProfile(profiles, 'fresh'), fresh);
  await assert.rejects(testProfile(profiles, 'fresh', true), { code: 'EEXIST' });
  await assert.rejects(testProfile(profiles, '../normal', true), /profile name/);
  const foreign = join(temporary, 'normal');
  await mkdir(foreign);
  await writeFile(join(foreign, 'test-profile.json'), '{}');
  await symlink(foreign, join(profiles, 'foreign'), 'dir');
  await assert.rejects(testProfile(profiles, 'foreign'), /must not be a link/);
  await mkdir(join(profiles, 'unowned'));
  await writeFile(join(profiles, 'unowned', 'test-profile.json'), '{}');
  await assert.rejects(testProfile(profiles, 'unowned'), /not created by the test installer/);
  assert.equal(await readFile(saved, 'utf8'), 'synthetic preserved account data');
  assert.deepEqual(await readdir(foreign), ['test-profile.json']);
});

test(
  'Windows guest holder exits automatically when its parent process is killed with SIGKILL',
  { skip: process.platform === 'win32' },
  async (t) => {
    const { spawn } = await import('node:child_process');
    const root = await mkdtemp(join(tmpdir(), 'nod-holder-kill-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const fakeWsl = join(root, 'fake-wsl.sh');
    const holderPidFile = join(root, 'holder.pid');
    const parentReadyFile = join(root, 'parent.ready');
    await writeFile(
      fakeWsl,
      `#!/bin/sh
echo "$$" > "${holderPidFile}"
while [ "$#" -gt 0 ]; do
  if [ "$1" = "--exec" ]; then
    shift
    break
  fi
  shift
done
if [ "$1" = "/usr/bin/sleep" ]; then
  exec /bin/sleep 30
fi
exec "$@"
`,
      { mode: 0o755 },
    );
    const windowsUrl = new URL('../runtime/windows.mjs', import.meta.url).href;
    const parent = spawn(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import { writeFileSync } from 'node:fs';
const mod = await import(${JSON.stringify(windowsUrl)});
if (typeof mod.spawnDistributionHolder !== 'function') process.exit(2);
mod.spawnDistributionHolder(${JSON.stringify(fakeWsl)}, ['--distribution', 'nod-synthetic', '--user', 'root', '--exec'], process.env);
writeFileSync(${JSON.stringify(parentReadyFile)}, 'ready');
setInterval(() => {}, 1000);`,
      ],
      { stdio: 'ignore' },
    );
    let holderPid = 0;
    t.after(() => {
      try {
        process.kill(parent.pid, 'SIGKILL');
      } catch {}
      if (holderPid) {
        try {
          process.kill(holderPid, 'SIGKILL');
        } catch {}
      }
    });
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
      if (parent.exitCode !== null) break;
      const raw = await readFile(holderPidFile, 'utf8').catch(() => '');
      if (raw.trim() && existsSync(parentReadyFile)) {
        holderPid = Number(raw.trim());
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.equal(
      parent.exitCode,
      null,
      'Expected spawnDistributionHolder to start and keep parent alive',
    );
    assert.ok(holderPid > 0, 'Expected holder PID to be recorded');

    process.kill(parent.pid, 'SIGKILL');
    await new Promise((resolve) => parent.once('exit', resolve));

    let holderExited = false;
    const exitDeadline = Date.now() + 3_000;
    while (Date.now() < exitDeadline) {
      try {
        process.kill(holderPid, 0);
      } catch (error) {
        if (error.code === 'ESRCH') {
          holderExited = true;
          break;
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.equal(holderExited, true, 'Expected holder process to exit on parent SIGKILL');
  },
);

function windowsProgram(imports) {
  const names = imports.map((name) => Buffer.from(`${name}\0`, 'latin1'));
  const section = Buffer.alloc(
    20 * (imports.length + 1) + names.reduce((sum, n) => sum + n.length, 0),
  );
  let at = 20 * (imports.length + 1);
  names.forEach((name, index) => {
    section.writeUInt32LE(0x1000 + at, index * 20 + 12);
    name.copy(section, at);
    at += name.length;
  });
  const header = Buffer.alloc(0x200);
  header.write('MZ', 0, 'latin1');
  header.writeUInt32LE(0x40, 0x3c);
  header.writeUInt32LE(0x4550, 0x40);
  header.writeUInt16LE(0x8664, 0x44);
  header.writeUInt16LE(1, 0x46);
  header.writeUInt16LE(240, 0x54);
  header.writeUInt16LE(0x20b, 0x58);
  header.writeUInt32LE(16, 0x58 + 108);
  header.writeUInt32LE(0x1000, 0x58 + 120);
  header.writeUInt32LE(section.length, 0x58 + 124);
  const table = 0x58 + 240;
  header.writeUInt32LE(section.length, table + 8);
  header.writeUInt32LE(0x1000, table + 12);
  header.writeUInt32LE(section.length, table + 16);
  header.writeUInt32LE(0x200, table + 20);
  return Buffer.concat([header, section]);
}

test('the Windows build finds every library that PostgreSQL loads and its tools look there first', async (t) => {
  const { toolEnvironment } = await import('../runtime/database.mjs');
  const { missingWindowsLibraries } = await import('../scripts/postgres-binaries.mjs');
  assert.equal(
    toolEnvironment('C:\\Nod\\resources\\engine\\postgres\\bin', 'win32', {
      SYSTEMROOT: 'C:\\Windows',
    }).PATH,
    'C:\\Nod\\resources\\engine\\postgres\\bin;C:\\Windows\\System32',
  );
  const tools = await mkdtemp(join(tmpdir(), 'nod-pg-bin-'));
  t.after(() => rm(tools, { recursive: true, force: true }));
  const crt = ['VCRUNTIME140.dll', 'api-ms-win-crt-runtime-l1-1-0.dll', 'KERNEL32.dll'];
  const bundle = {
    'initdb.exe': ['libpq.dll', 'icuuc67.dll', ...crt],
    'pg_ctl.exe': ['libpq.dll', ...crt],
    'postgres.exe': ['liblz4.dll', 'api-ms-win-core-synch-l1-2-0.dll', ...crt],
    'libpq.dll': ['libintl-9.dll', ...crt],
    'libintl-9.dll': ['KERNEL32.dll'],
    'icuuc67.dll': ['MSVCP140.dll', ...crt],
    'liblz4.dll': crt,
    'vcruntime140.dll': ['KERNEL32.dll'],
    'testplug.dll': ['perl540.dll'],
  };
  for (const [file, imports] of Object.entries(bundle))
    await writeFile(join(tools, file), windowsProgram(imports));
  const windows = ['kernel32.dll', 'ucrtbase.dll', 'msvcp140.dll'];
  const missing = (...system) => missingWindowsLibraries(tools, new Set(system));
  assert.deepEqual(await missing(...windows), []);
  assert.deepEqual(await missing('kernel32.dll', 'msvcp140.dll'), ['ucrtbase.dll']);
  await rm(join(tools, 'libintl-9.dll'));
  await rm(join(tools, 'vcruntime140.dll'));
  assert.deepEqual((await missing(...windows)).sort(), ['libintl-9.dll', 'vcruntime140.dll']);
  await writeFile(join(tools, 'liblz4.dll'), '');
  await assert.rejects(missing(...windows));
});

test('the Windows database tools get a path they can open', windowsOnly, async (t) => {
  const { openDatabase } = await import('../runtime/database.mjs');
  const root = await realpath(await mkdtemp(join(tmpdir(), 'nod-path-')));
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  const { ProgramData, SYSTEMROOT } = process.env;
  t.after(async () => {
    Object.defineProperty(process, 'platform', platform);
    for (const [name, value] of Object.entries({ ProgramData, SYSTEMROOT }))
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    await rm(root, { recursive: true, force: true });
  });
  const tools = join(root, 'engine', 'postgres', 'bin');
  const seen = join(root, 'seen');
  await mkdir(tools, { recursive: true });
  await mkdir(join(root, 'links'));
  await writeFile(
    join(tools, 'initdb.exe'),
    `#!/bin/sh\nprintf %s "$2" > '${seen}'\n[ -s "$8" ] && exit 3\nexit 1\n`,
    { mode: 0o755 },
  );
  Object.defineProperty(process, 'platform', { ...platform, value: 'win32' });
  Object.assign(process.env, { ProgramData: join(root, 'links'), SYSTEMROOT: root });
  const short = 'profile';
  const long = join('p'.repeat(100), 'q'.repeat(100));
  for (const [name, linked] of [
    [short, false],
    [long, true],
    ['профиль', true],
  ]) {
    const dataRoot = join(root, name);
    await assert.rejects(
      openDatabase({ dataRoot, resourcesPath: join(root, 'engine') }),
      (error) => error.cause.exitCode === 3,
    );
    const used = await readFile(seen, 'utf8');
    assert.equal(used.startsWith(join(root, 'links')), linked, name);
  }
});

test('computer facts name what this computer has, and how far the guest booted, without a path', async (t) => {
  const { bootLog } = await import('../runtime/computer.mjs');
  const { computerFacts, containerFacts } = await import('../runtime/computer-facts.mjs');
  const { startupComputerFacts } = await import('../../src/shared/startup-feedback-facts.mjs');
  const root = await mkdtemp(join(tmpdir(), 'nod-synthetic-owner-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const identity = createHash('sha256').update(root).digest('hex').slice(0, 12);
  const limaHome = join(root, '.nod-desktop', identity);
  const inspectDisk = async (path) => {
    if (path !== root && (path !== limaHome || !existsSync(path))) throw new Error('No drive');
    return { bavail: path === root ? 5 : 3, bsize: 1024 ** 3 };
  };
  const read = async (options) => {
    const { host, error } = await computerFacts({
      dataRoot: root,
      home: root,
      inspectDisk,
      ...options,
    });
    const facts = startupComputerFacts(host);
    assert.ok(facts.memoryMb > 0);
    delete facts.memoryMb;
    return { facts, error };
  };
  const mac = { platform: 'darwin', osVersion: '15.7.2', remote: false };
  const base = { osVersion: '15.7.2', otherDrive: false, remote: false, profileFreeMb: 5120 };
  assert.deepEqual((await read(mac)).facts, { ...base, computer: 'missing', computerDisk: false });
  const statePath = join(root, 'desktop-runtime', 'state.json');
  await mkdir(dirname(statePath), { recursive: true });
  await writeFile(statePath, '');
  assert.equal((await read(mac)).facts.computer, 'damaged');
  await mkdir(join(limaHome, 'nod'), { recursive: true });
  await writeFile(join(limaHome, 'nod', 'diffdisk'), '');
  assert.deepEqual((await read(mac)).facts, {
    ...base,
    computer: 'damaged',
    computerDisk: true,
    computerFreeMb: 3072,
  });
  await writeFile(statePath, JSON.stringify({ version: 1, limaHome, initializing: false }));
  assert.deepEqual((await read(mac)).facts, {
    ...base,
    computer: 'ready',
    computerDisk: true,
    computerFreeMb: 3072,
  });

  const systemRoot = process.env.SYSTEMROOT;
  process.env.SYSTEMROOT ??= join(root, 'Windows');
  t.after(() => {
    if (systemRoot === undefined) delete process.env.SYSTEMROOT;
  });
  await writeFile(
    statePath,
    JSON.stringify({ version: 1, initializing: true, computerPath: join(root, 'missing-drive') }),
  );
  const windows = {
    platform: 'win32',
    osVersion: '10.0.26100',
    run: async () =>
      'Versión de WSL: 2.6.1.0\nVersión de kernel: 6.6.87.2-1\nVersión de WSLg: 1.0.66',
  };
  const found = await read(windows);
  assert.equal(found.error, undefined);
  assert.deepEqual(found.facts, {
    osVersion: '10.0.26100',
    wslVersion: '2.6.1',
    wslKernelVersion: '6.6.87',
    computer: 'unfinished',
    computerDisk: false,
    otherDrive: true,
    profileFreeMb: 5120,
  });
  const refused = await read({
    ...windows,
    run: async () => {
      throw Object.assign(new Error('Synthetic'), { exitCode: 1 });
    },
  });
  assert.equal(refused.error.exitCode, 1);
  assert.equal(refused.facts.computer, 'unfinished');

  const instance = join(limaHome, 'nod');
  assert.deepEqual(await bootLog(instance, 0), { text: '', stage: 'silent' });
  const kernel = '[    0.000000] Linux version 7.0.0-synthetic\n';
  for (const [stage, text] of [
    ['other', kernel],
    ['login', `${kernel}\u001b[!p\u001b[0m\r\nlima-nod login: `],
    [
      'filesystem-error',
      `${kernel}/dev/vda1: UNEXPECTED INCONSISTENCY\nYou are in emergency mode.`,
    ],
  ]) {
    await writeFile(join(instance, 'serialv.log'), text);
    const log = await bootLog(instance, 0);
    assert.equal(log.stage, stage);
    assert.ok(log.text.startsWith('serialv.log:\n[    0.000000] Linux version'));
    assert.doesNotMatch(log.text, /\u001b/);
  }
  assert.equal((await bootLog(instance, Date.now() + 60_000)).stage, 'silent');

  assert.deepEqual(
    await containerFacts(async () => 'exited 137 true synthetic reason', 'one', 'browser'),
    {
      container: 'browser',
      containerState: 'exited',
      containerExitCode: 137,
      outOfMemory: true,
      reason: 'synthetic reason',
    },
  );
});
