import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { commentFailures } from '../../scripts/code-comments.mjs';

const repository = fileURLToPath(new URL('../../', import.meta.url));
const checker = join(repository, 'scripts/check-architecture.mjs');
const scannedFolders = [
  'src',
  'desktop/main',
  'desktop/preload',
  'desktop/runtime',
  'desktop/ui',
  'evals',
  'extension',
];

function reported(name, ...lines) {
  const source = ts.createSourceFile(name, lines.join('\n'), ts.ScriptTarget.Latest, true);
  return commentFailures(name, source).map((failure) => /^(.+?:\d+): /.exec(failure)[1]);
}

test('every kind of code comment is reported with its file and line', () => {
  assert.deepEqual(
    reported(
      'src/web/sample.tsx',
      'import { load } from "./load";',
      '// a line comment',
      'const a = 1; /* a block comment */',
      '/**',
      ' * A JSDoc block',
      ' */',
      'export function empty() {',
      '  // inside an empty block',
      '}',
      'export const view = (',
      '  <div>',
      '    {/* inside JSX braces */}',
      '    {load(a /* inside call */)}',
      '  </div>',
      ');',
      'const b = 2; // at the end of a line',
      '// at the end of the file',
    ),
    [
      'src/web/sample.tsx:2',
      'src/web/sample.tsx:3',
      'src/web/sample.tsx:4',
      'src/web/sample.tsx:8',
      'src/web/sample.tsx:12',
      'src/web/sample.tsx:13',
      'src/web/sample.tsx:16',
      'src/web/sample.tsx:17',
    ],
  );
  assert.deepEqual(reported('src/edge.ts', '// x', 'f(a,/*x*/b);', '1;/* x */'), [
    'src/edge.ts:1',
    'src/edge.ts:2',
    'src/edge.ts:3',
  ]);
});

test('comment-like text in strings, templates, regular expressions and JSX text is accepted', () => {
  assert.deepEqual(
    reported(
      'scripts/sample.tsx',
      '#!/usr/bin//env node',
      'const site = "https://example.com";',
      'const pattern = /https?:\\/\\/[^/]+\\/*/g;',
      'const block = `/* ${site} // */`;',
      "const single = '/* not a comment */';",
      'export const view = <p>// not a comment /* either */ {site}</p>;',
      'export const ratio = pattern.lastIndex / 2 / 3;',
    ),
    [],
  );
});

test('a complete reference directive at the top of a file is reported like any other comment', () => {
  assert.deepEqual(
    reported(
      'src/sample.d.ts',
      '/// <reference types="vite/client" />',
      "/// <reference path='./globals.d.ts' />",
      '/// <reference lib="es2023" preserve="retry three times because the API flakes" />',
      '/// <reference path="some prose here" />',
      'export type Sample = string;',
    ),
    ['src/sample.d.ts:1', 'src/sample.d.ts:2', 'src/sample.d.ts:3', 'src/sample.d.ts:4'],
  );
});

function checkerRepository(t) {
  const root = mkdtempSync(join(tmpdir(), 'code-comments-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const folder of [...scannedFolders, 'scripts'])
    mkdirSync(join(root, folder), { recursive: true });
  copyFileSync(
    join(repository, 'scripts/code-comments.mjs'),
    join(root, 'scripts/code-comments.mjs'),
  );
  writeFileSync(
    join(root, 'scripts/check-architecture.mjs'),
    readFileSync(checker, 'utf8').replace(
      /const exceptions = new Map\(\s*\[[^\]]*\]/,
      'const exceptions = new Map([]',
    ),
  );
  symlinkSync(join(repository, 'node_modules'), join(root, 'node_modules'));
  return root;
}

function write(root, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

function check(root) {
  return spawnSync(process.execPath, [join(root, 'scripts/check-architecture.mjs')], {
    encoding: 'utf8',
    env: { ...process.env, LC_ALL: 'C' },
  });
}

test('the architecture check reports comments in files git would add, outside the exempt folders', (t) => {
  const root = checkerRepository(t);
  execFileSync('git', ['init', '--quiet', root]);
  write(root, {
    '.gitignore': 'node_modules\nignored/\n',
    'tests/new.test.ts': 'const site = "https://example.com";\n',
    'src/shared/value.ts': 'export const value = 1;\n',
    'src/shared/gone.ts': 'export const gone = 1;\n',
    'src/web/lib/clay/shader.ts': '// exempt\n',
    'docs/src/scripts/nod-avatars/rig.mjs': '// exempt\n',
    'ignored/output.js': '// ignored\n',
  });
  execFileSync('git', ['add', 'src/shared/value.ts', 'src/shared/gone.ts'], { cwd: root });
  rmSync(join(root, 'src/shared/gone.ts'));
  symlinkSync(join(root, 'src'), join(root, 'tests/linked.js'));
  const clean = check(root);
  assert.equal(clean.status, 0, clean.stderr);
  write(root, {
    'tests/new.test.ts': 'const site = "https://example.com";\n// a new comment\n',
    'src/shared/value.ts': 'export const value = 1; /* a block comment */\n',
  });
  const commented = check(root);
  assert.equal(commented.status, 1);
  assert.deepEqual(commented.stderr.match(/^\S+:\d+: /gm)?.toSorted(), [
    'src/shared/value.ts:1: ',
    'tests/new.test.ts:2: ',
  ]);
});

test('the architecture check stops with one line outside a git repository', (t) => {
  const result = check(checkerRepository(t));
  assert.equal(result.status, 1);
  const lines = result.stderr.trim().split('\n');
  assert.equal(lines.length, 1, result.stderr);
  assert.match(lines[0], /needs git to list files: .*not a git repository/);
});

test('the architecture check stops with one line when git cannot run', (t) => {
  const empty = mkdtempSync(join(tmpdir(), 'no-git-'));
  t.after(() => rmSync(empty, { recursive: true, force: true }));
  const result = spawnSync(process.execPath, [checker], {
    encoding: 'utf8',
    env: { PATH: empty },
  });
  assert.equal(result.status, 1);
  const lines = result.stderr.trim().split('\n');
  assert.equal(lines.length, 1, result.stderr);
  assert.match(lines[0], /needs git to list files: .*ENOENT/);
  assert.doesNotMatch(result.stderr, /\n\s+at /);
});
