import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { acceptedReason, countRises, renamesIn, report } from '../../scripts/check-guardrails.mjs';
import { releaseFixes } from '../../scripts/release-fixes.mjs';

const checker = fileURLToPath(new URL('../../scripts/check-guardrails.mjs', import.meta.url));
const comment = (directive) => `//${' '}${directive}\n`;
const disable = comment('oxlint-disable');
const strict = {
  correctness: 'error',
  suspicious: 'error',
  pedantic: 'error',
  perf: 'error',
  style: 'error',
  restriction: 'error',
  nursery: 'error',
};

function write(root, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

function tree(t, files) {
  const root = mkdtempSync(join(tmpdir(), 'guardrails-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  execFileSync('git', ['init', '--quiet', '--initial-branch=main', root]);
  write(root, files);
  return root;
}

const keysOf = (rises) => rises.map((rise) => rise.key);

test('a new violation fails even when the pull request removes another one', (t) => {
  const base = tree(t, { 'src/server/a.ts': disable, 'src/server/b.ts': '' });
  const head = tree(t, { 'src/server/a.ts': '', 'src/server/b.ts': disable });
  assert.deepEqual(countRises(base, head), [
    { rule: 'lint-disable', key: 'src/server/b.ts#oxlint-disable', was: 0, now: 1 },
  ]);
});

test('one switched-off check swapped for another is a new violation', (t) => {
  const file = 'src/server/a.ts';
  const base = tree(t, { [file]: comment('oxlint-disable-next-line no-debugger') });
  const swapped = tree(t, { [file]: comment('@ts-nocheck') });
  const widened = tree(t, { [file]: comment('oxlint-disable-next-line no-debugger, no-eval') });
  const mentioned = tree(t, { [file]: 'export const note = "never add eslint-disable";\n' });
  assert.deepEqual(keysOf(countRises(base, swapped)), [`${file}#@ts-nocheck`]);
  assert.equal(countRises(base, widened).length, 1);
  assert.deepEqual(countRises(base, mentioned), []);
});

test('a disable comment in an Astro page is counted', (t) => {
  const base = tree(t, { 'docs/src/pages/a.astro': '---\nconst a = 1;\n---\n' });
  const head = tree(t, { 'docs/src/pages/a.astro': `---\n${disable}const a = 1;\n---\n` });
  assert.deepEqual(keysOf(countRises(base, head)), ['docs/src/pages/a.astro#oxlint-disable']);
});

test('lint weakened outside the rule list is a rise', (t) => {
  const code = { 'src/server/a.ts': '' };
  const config = (extra) => JSON.stringify({ categories: strict, plugins: ['react'], ...extra });
  const base = tree(t, { ...code, '.oxlintrc.json': config() });
  const risen = (files) => keysOf(countRises(base, tree(t, files)));
  assert.deepEqual(risen({ ...code, '.oxlintrc.json': config({ plugins: [] }) }), [
    '.oxlintrc.json#plugin:react',
  ]);
  assert.deepEqual(risen({ ...code, '.oxlintrc.json': config({ rules: { curly: 'warn' } }) }), [
    '.oxlintrc.json#curly',
  ]);
  assert.deepEqual(risen({ ...code, '.oxlintrc.json': config({ extends: ['./loose.json'] }) }), [
    '.oxlintrc.json#extends:./loose.json',
  ]);
  assert.deepEqual(risen({ ...code, '.oxlintrc.json': config(), 'src/.oxlintrc.jsonc': '{}' }), [
    'src/.oxlintrc.jsonc',
  ]);
  assert.deepEqual(risen({ ...code, '.oxlintrc.json': config(), '.eslintignore': 'src/**\n' }), [
    '.eslintignore#ignore:src/**',
  ]);
  assert.equal(risen(code).includes('.oxlintrc.json#category:correctness'), true);
  const hidden = tree(t, { ...code, '.oxlintrc.json': config(), '.gitignore': 'src/server\n' });
  execFileSync('git', ['-C', hidden, 'add', '--force', '.']);
  assert.deepEqual(keysOf(countRises(base, hidden)), ['src/server/a.ts#gitignored']);
});

test('a change to the lint script, the checker or its workflow is a rise', (t) => {
  const manifest = (lint) => JSON.stringify({ version: '1.0.0', scripts: { lint } });
  const files = { 'package.json': manifest('oxlint'), 'scripts/check-guardrails.mjs': 'a' };
  const base = tree(t, files);
  const rulesOf = (changed) =>
    countRises(base, tree(t, { ...files, ...changed })).map((rise) => rise.rule);
  assert.deepEqual(rulesOf({ 'package.json': manifest('oxlint -A all') }), ['check']);
  assert.deepEqual(rulesOf({ 'scripts/check-guardrails.mjs': 'b' }), ['check']);
  assert.deepEqual(rulesOf({ '.github/workflows/guardrails.yml': 'on: push\n' }), ['check']);
  assert.deepEqual(rulesOf({ 'package.json': manifest('oxlint').replace('1.0.0', '1.0.1') }), []);
  assert.deepEqual(
    countRises(base, tree(t, { 'package.json': manifest('oxlint') })).map((rise) => rise.rule),
    ['check'],
  );
});

test('a renamed file keeps its count', (t) => {
  const base = tree(t, { 'src/server/a.ts': disable });
  const head = tree(t, { 'src/web/pages/c.ts': disable });
  const renames = renamesIn(
    ['R100', 'src/server/a.ts', 'src/web/pages/c.ts', 'M', 'README.md', ''].join('\0'),
  );
  assert.deepEqual(countRises(base, head, renames), []);
  assert.equal(countRises(base, head).length, 1);
});

test('a new effect is a rise, also under another name or in a shared hook folder', (t) => {
  const plain = "import { useEffect } from 'react';\n";
  const effect = 'useEffect(() => {}, []);\n';
  const page = 'src/web/pages/a.tsx';
  const hook = 'src/web/hooks/use-a.ts';
  const base = tree(t, { [page]: plain + effect, [hook]: '', 'src/server/a.ts': '' });
  const risen = (files) => countRises(base, tree(t, { [hook]: '', ...files }));
  assert.deepEqual(risen({ [page]: plain + effect + effect }), [
    { rule: 'effect', key: `${page}#calls`, was: 1, now: 2 },
  ]);
  assert.deepEqual(risen({ [page]: '', [hook]: effect }), [
    { rule: 'effect-shared', key: `${hook}#calls`, was: 0, now: 1 },
  ]);
  const renamed =
    "import { useEffect as run } from 'react';\nrun(() => {}, []);\nrun(() => {}, []);\n";
  assert.deepEqual(keysOf(risen({ [page]: renamed })), [`${page}#renamed`]);
  assert.deepEqual(keysOf(risen({ [page]: `${plain}${effect}const run = useEffect;\n` })), [
    `${page}#renamed`,
  ]);
  const manyNames = "import {\n  useEffect,\n  useState,\n} from 'react';\n";
  assert.deepEqual(risen({ [page]: manyNames + effect }), []);
  assert.deepEqual(keysOf(risen({ [page]: plain + effect, 'desktop/ui/setup.tsx': effect })), [
    'desktop/ui/setup.tsx#calls',
  ]);
  assert.deepEqual(risen({ [page]: plain + effect, 'src/server/a.ts': effect }), []);
});

test('a new timer or deferral in web code is a rise', (t) => {
  const page = 'src/web/pages/a.tsx';
  const kept = 'let handle: ReturnType<typeof setTimeout>;\nsetTimeout(run, 300);\n';
  const base = tree(t, { [page]: kept, 'src/server/a.ts': '' });
  const risen = (added, server = '') =>
    countRises(base, tree(t, { [page]: kept + added, 'src/server/a.ts': server }));
  assert.deepEqual(risen('window.setInterval(run, 5_000);\n'), [
    { rule: 'timer', key: `${page}#calls`, was: 1, now: 2 },
  ]);
  assert.deepEqual(risen('const later = setTimeout;\n'), [
    { rule: 'timer', key: `${page}#renamed`, was: 0, now: 1 },
  ]);
  assert.deepEqual(risen('requestAnimationFrame(run);\n'), [
    { rule: 'defer', key: `${page}#calls`, was: 0, now: 1 },
  ]);
  assert.deepEqual(risen('', 'setTimeout(run, 0);\n'), []);
});

test('a new direct api or post call in web code is a rise, also untyped or under another name', (t) => {
  const page = 'src/web/pages/a.tsx';
  const imported = "import { api, errorMessage } from '../lib/api';\n";
  const kept = `${imported}const a = await api<A>('/api/a');\n`;
  const base = tree(t, { [page]: kept, 'src/web/hooks/use-a.ts': '', 'src/server/a.ts': '' });
  const risen = (files) => countRises(base, tree(t, { [page]: kept, ...files }));
  assert.deepEqual(risen({ [page]: `${kept}await api<B>('/api/b', { method: 'PUT' });\n` }), [
    { rule: 'request', key: `${page}#calls`, was: 1, now: 2 },
  ]);
  assert.deepEqual(keysOf(risen({ [page]: `${kept}await api('/api/b');\n` })), [`${page}#calls`]);
  const posted = "import { api, post } from '../lib/api';\nconst a = await api<A>('/api/a');\n";
  assert.deepEqual(keysOf(risen({ [page]: `${posted}await post<B>('/api/b', {});\n` })), [
    `${page}#calls`,
  ]);
  const renamed = "import { api as load } from '../lib/api';\nload('/api/a');\n";
  assert.deepEqual(keysOf(risen({ [page]: renamed })), [`${page}#renamed`]);
  assert.deepEqual(keysOf(risen({ [page]: `${kept}const get = api;\n` })), [`${page}#renamed`]);
  assert.deepEqual(keysOf(risen({ 'src/web/b.ts': "export { post } from './lib/api';\n" })), [
    'src/web/b.ts#renamed',
  ]);
  for (const reexport of [
    "export * from './lib/api';\n",
    "export * as client from './lib/api';\n",
  ]) {
    assert.deepEqual(keysOf(risen({ 'src/web/c.ts': reexport })), ['src/web/c.ts#renamed']);
  }
  const after = "export interface P {}\nimport { api } from '../lib/api';\napi('/a');\n";
  assert.deepEqual(keysOf(risen({ 'src/web/pages/d.tsx': after })), ['src/web/pages/d.tsx#calls']);
  for (const prefixed of [
    "/* x */ import { api } from '../lib/api';\napi('/a');\n",
    "const a = 1; import { api } from '../lib/api';\napi('/a');\n",
  ]) {
    assert.deepEqual(keysOf(risen({ 'src/web/pages/e.tsx': prefixed })), [
      'src/web/pages/e.tsx#calls',
    ]);
  }
  const start = performance.now();
  risen({ 'src/web/pages/f.tsx': '\n'.repeat(40_000) });
  assert.ok(performance.now() - start < 1_000);
  const spaced = "import * as client from '../lib/api';\nclient.api('/a');\nclient.post('/b');\n";
  assert.deepEqual(keysOf(risen({ 'src/web/pages/b.tsx': spaced })), ['src/web/pages/b.tsx#calls']);
  const namespace = "import * as client from '../lib/api';\n";
  for (const taken of [
    "const { api: load } = client;\nload('/api/a');\n",
    'const {\n  errorMessage,\n  post,\n} = client;\n',
    'const { errorMessage, ...rest } = client;\n',
    'const all = client;\n',
    'const all = { ...client };\n',
    "client['api']('/api/a');\n",
  ]) {
    assert.deepEqual(
      risen({ 'src/web/pages/g.tsx': namespace + taken }),
      [{ rule: 'request', key: 'src/web/pages/g.tsx#renamed', was: 0, now: 1 }],
      taken,
    );
  }
  const unrelated = [
    namespace,
    'const { apiChecked: load, errorMessage } = client;\n',
    "client.postChecked('/api/a', schema);\ntype Client = typeof client;\n",
  ].join('');
  assert.deepEqual(risen({ 'src/web/pages/g.tsx': unrelated }), []);
  const checked = [
    kept,
    "import { apiChecked, postChecked } from '../lib/api';\n",
    "usePageData('/api/b', schema);\nawait apiChecked(`/api/c/${id}`, schema);\n",
    "await postChecked('/api/d', schema, { post: true });\nrouter.post('/e');\n",
  ].join('');
  assert.deepEqual(risen({ [page]: checked }), []);
  assert.deepEqual(
    risen({
      'src/web/pages/c.tsx': "const post = (path) => path;\npost('/api/a');\n",
      'src/web/hooks/use-a.ts': "import { api } from '../lib/api';\napi('/api/a');\n",
      'src/server/a.ts': "import { api } from '../web/lib/api';\napi('/api/a');\n",
    }),
    [],
  );
});

test('accepting a rise needs the label and a reason', () => {
  const label = { name: 'guardrail-rise' };
  const body = 'Summary\r\nGuardrail reason: the generated client needs it\r\nMore';
  assert.equal(acceptedReason({ labels: [label], body }), 'the generated client needs it');
  assert.equal(acceptedReason({ labels: [], body }), null);
  assert.equal(acceptedReason({ labels: [{ name: 'bug' }], body }), null);
  assert.equal(acceptedReason({ labels: [label], body: 'Guardrail reason:   \r\n' }), null);
  assert.equal(acceptedReason({ labels: [label], body: null }), null);
});

test('a file name cannot start a workflow command in the run log', () => {
  const key = '::add-mask::a.ts\n::error::b.ts#oxlint-disable';
  const lines = report([{ rule: 'lint-disable', key, was: 0, now: 1 }], null).split('\n');
  assert.equal(
    lines.some((line) => line.trimStart().startsWith('::')),
    false,
  );
});

test('the command compares a pull request with its base and honours an accepted rise', (t) => {
  const root = tree(t, { 'src/server/a.ts': '', 'src/server/old.ts': disable });
  const git = (...args) =>
    execFileSync(
      'git',
      ['-c', 'user.name=Synthetic', '-c', 'user.email=ci@example.test', ...args],
      { cwd: root, encoding: 'utf8' },
    );
  const commit = () => {
    git('add', '.');
    git('-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'x');
  };
  commit();
  git('mv', 'src/server/old.ts', 'src/server/moved.ts');
  commit();
  const event = join(root, '.git', 'event.json');
  const copies = mkdtempSync(join(tmpdir(), 'guardrails-copy-'));
  t.after(() => rmSync(copies, { recursive: true, force: true }));
  mkdirSync(join(copies, 'real'));
  copyFileSync(checker, join(copies, 'real', 'check-guardrails.mjs'));
  symlinkSync(join(copies, 'real'), join(copies, 'link'));
  const run = (pull) => {
    writeFileSync(event, JSON.stringify({ pull_request: pull }));
    return spawnSync(process.execPath, [join(copies, 'link', 'check-guardrails.mjs'), 'HEAD^1'], {
      cwd: root,
      encoding: 'utf8',
      env: { PATH: process.env.PATH, GITHUB_EVENT_PATH: event },
    });
  };
  const clean = run({ labels: [], body: '' });
  assert.equal(clean.status, 0);
  assert.notEqual(clean.stdout, '');
  write(root, { 'src/server/a.ts': disable });
  commit();
  const refused = run({ labels: [{ name: 'guardrail-rise' }], body: 'No reason line.' });
  assert.equal(refused.status, 1);
  assert.equal(refused.stdout.includes('src/server/a.ts#oxlint-disable'), true);
  const accepted = run({
    labels: [{ name: 'guardrail-rise' }],
    body: 'Guardrail reason: the generated client needs it',
  });
  assert.equal(accepted.status, 0);
  assert.equal(git('worktree', 'list').trim().split('\n').length, 1);
});

function releaseHistory(t) {
  const root = tree(t, {});
  const day = 86_400;
  let clock = Date.UTC(2026, 0, 1) / 1000;
  const git = (...args) =>
    execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', ...args], {
      cwd: root,
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_AUTHOR_NAME: 'Synthetic',
        GIT_AUTHOR_EMAIL: 'ci@example.test',
        GIT_COMMITTER_NAME: 'Synthetic',
        GIT_COMMITTER_EMAIL: 'ci@example.test',
        GIT_AUTHOR_DATE: `${clock} +0000`,
        GIT_COMMITTER_DATE: `${clock} +0000`,
      },
    });
  const change = (title, files, wait = 3600) => {
    clock += wait;
    write(root, Object.fromEntries(files.map((file) => [file, `${title} ${clock}\n`])));
    git('add', '.');
    git('commit', '-qm', title);
  };
  const merge = (branch, ...message) => {
    clock += 3600;
    git('merge', '-q', '--no-ff', branch, ...message.flatMap((line) => ['-m', line]));
  };
  return {
    root,
    day,
    git,
    change,
    merge,
    now: () => clock,
    tag: (version) => git('tag', `nod-v${version}`),
  };
}

test('fixes count for the release that last shipped their files or names their pull request, within seven days', (t) => {
  const { root, day, git, change, merge, now, tag } = releaseHistory(t);
  change('feat: add a (#1)', ['a.mjs', 'pnpm-lock.yaml']);
  change('feat: add b (#2)', ['b.mjs']);
  change('chore(release): Nod desktop 0.1.0 (#3)', ['desktop/release.json']);
  tag('0.1.0');
  change('fix: repair a (#4)', ['a.mjs'], day);
  change('fix: handle c after #2 (#5)', ['c.mjs']);
  change('revert: add b (#6)', ['b.mjs']);
  change('fix: refresh the lockfile (#7)', ['pnpm-lock.yaml', 'desktop/release.json']);
  git('checkout', '-qb', 'topic');
  change('wip', ['a.mjs']);
  change('fix: inner step', ['a.mjs']);
  git('checkout', '-q', 'main');
  merge('topic', 'Merge pull request #8 from synthetic/fix-a', 'fix: repair a again');
  change('feat: add c (#9)', ['c.mjs']);
  change('chore(release): Nod desktop 0.1.1 (#10)', ['desktop/release.json']);
  tag('0.1.1');
  change('fix: repair b a week late (#11)', ['b.mjs'], 8 * day);
  for (let patch = 2; patch < 10; patch++) {
    change(`feat: add quiet ${patch}`, [`quiet-${patch}.mjs`], 8 * day);
    tag(`0.1.${patch}`);
  }
  change('feat: add d (#30)', ['d.mjs'], 8 * day);
  tag('0.2.0');
  change('fix: repair d (#31)', ['d.mjs'], day);
  change('feat: add e (#32)', ['e.mjs'], 8 * day);
  tag('0.3.0');
  change('fix: repair e (#33)', ['e.mjs'], day);
  const { releases } = releaseFixes(root, now());
  const row = (version) => {
    const found = releases.find((release) => release.version === version);
    return [found.changes, found.followUps, found.reverts, found.usual, found.flagged, found.open];
  };
  assert.deepEqual(
    releases.map((release) => release.version),
    [
      '0.1.0',
      '0.1.1',
      ...[2, 3, 4, 5, 6, 7, 8, 9].map((patch) => `0.1.${patch}`),
      '0.2.0',
      '0.3.0',
    ],
  );
  assert.deepEqual(row('0.1.0'), [2, 4, 1, null, false, false]);
  assert.deepEqual(
    releases[0].entries.map((entry) => [entry.title, entry.pull, entry.named, entry.sameFiles]),
    [
      ['fix: repair a (#4)', 4, [], ['#1']],
      ['fix: handle c after #2 (#5)', 5, ['#2'], []],
      ['revert: add b (#6)', 6, [], ['#2']],
      ['fix: repair a again', 8, [], ['#1']],
    ],
  );
  assert.deepEqual(row('0.1.1'), [6, 0, 0, null, false, false]);
  assert.deepEqual(row('0.1.9'), [1, 0, 0, null, false, false]);
  assert.deepEqual(row('0.2.0'), [1, 1, 0, 0, true, false]);
  assert.deepEqual(row('0.3.0'), [2, 1, 0, 0, false, true]);
});

test('a release is marked when its count is more than 1.5 times the median of the 10 earlier closed releases', (t) => {
  const { root, day, change, now, tag } = releaseHistory(t);
  const counts = [0, 1, 1, 1, 1, 1, 3, 4, 5, 6, 10, 3, 5, 8, 1];
  counts.forEach((count, index) => {
    const version = `0.${index + 1}.0`;
    change(`feat: add r${index}`, [`r${index}.mjs`], index < 14 ? 8 * day : day);
    tag(version);
    for (let step = 0; step < count; step++)
      change(`fix: repair r${index} step ${step}`, [`r${index}.mjs`]);
  });
  const { releases } = releaseFixes(root, now());
  assert.deepEqual(
    releases.map((release) => release.followUps),
    counts,
  );
  assert.deepEqual(
    releases.slice(10).map((release) => [release.usual, release.flagged, release.open]),
    [
      [1, true, false],
      [2, false, false],
      [3, true, false],
      [3.5, false, true],
      [3.5, false, true],
    ],
  );
  const later = releaseFixes(root, now() + 8 * day).releases;
  assert.deepEqual(
    later.slice(13).map((release) => [release.usual, release.flagged, release.open]),
    [
      [3.5, true, false],
      [4.5, false, false],
    ],
  );
});

test('missing tags or history stop the release count with what is missing', (t) => {
  const { root, git, change, merge, tag } = releaseHistory(t);
  change('feat: add a (#1)', ['a.mjs']);
  assert.throws(() => releaseFixes(root), /No nod-v\* tags/);
  tag('0.1.0');
  change('feat: add b (#2)', ['b.mjs']);
  git('checkout', '-qb', 'side');
  change('feat: add c (#3)', ['c.mjs']);
  tag('0.1.1');
  git('checkout', '-q', 'main');
  git('tag', '-d', 'nod-v0.1.1');
  merge('side', 'Merge side');
  git('tag', 'nod-v0.1.1', 'side');
  assert.throws(
    () => releaseFixes(root),
    /not on the first-parent history of HEAD: nod-v0\.1\.1\./,
  );
  git('tag', '-d', 'nod-v0.1.1');
  assert.equal(releaseFixes(root).releases.length, 1);
  const shallow = mkdtempSync(join(tmpdir(), 'release-fixes-shallow-'));
  t.after(() => rmSync(shallow, { recursive: true, force: true }));
  execFileSync('git', ['clone', '--quiet', '--depth=1', `file://${root}`, shallow]);
  execFileSync('git', ['fetch', '--quiet', '--depth=1', 'origin', 'tag', 'nod-v0.1.0'], {
    cwd: shallow,
  });
  assert.throws(() => releaseFixes(shallow), /This checkout is shallow/);
});
