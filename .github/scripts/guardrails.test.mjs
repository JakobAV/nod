import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { acceptedReason, countRises, renamesIn, report } from '../../scripts/check-guardrails.mjs';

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

test('a new timer or deferral in web code is a rise, and an instant timer is named', (t) => {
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
  const instant = (call) =>
    risen(call)
      .filter((rise) => rise.rule === 'timer-instant')
      .map((rise) => rise.key);
  assert.deepEqual(instant('setTimeout(() => {\n  run(a, b);\n}, 0);\n'), [page]);
  assert.deepEqual(instant('setTimeout(run);\n'), [page]);
  assert.deepEqual(instant('setTimeout(run, 1);\n'), [page]);
  assert.deepEqual(instant('setTimeout(run, 10);\n'), []);
  assert.deepEqual(instant("setTimeout(() => log('Saved :)'), 300);\n"), []);
  assert.deepEqual(instant("setTimeout(() => log('Wait (' + name), 0);\n"), [page]);
  assert.deepEqual(instant('setTimeout(() => log(`${names.join(")")} (`), 0);\n'), [page]);
  assert.deepEqual(instant("setTimeout(() => value.replace(/[(']/g, ''), 250);\n"), []);
  assert.deepEqual(risen('', 'setTimeout(run, 0);\n'), []);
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
