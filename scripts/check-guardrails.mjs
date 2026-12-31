import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, lstatSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const acceptLabel = 'guardrail-rise';
const reasonLine = /^Guardrail reason:[ \t]*(?<reason>\S.*)$/m;
const codeFile = /\.(?:[cm]?[jt]sx?|astro|vue|svelte)$/;
const lintConfig = '.oxlintrc.json';
const lintIgnore = '.eslintignore';
const packageFile = 'package.json';
const checkFiles = ['scripts/check-guardrails.mjs', '.github/workflows/guardrails.yml'];
const alwaysRead = [lintConfig, packageFile, ...checkFiles];
const anyLintConfig = /(?:^|\/)(?:\.oxlintrc\.jsonc?|oxlint\.config\.[cm]?[jt]s)$/;
const disableComment =
  /(?:\/\/+|\/\*+|^[ \t]*\*?)[ \t]*(?<directive>(?:oxlint|eslint)-disable[a-z-]*|@ts-(?:ignore|expect-error|nocheck))(?<rest>[^\n]*)/gm;
const namedImport = /import\s+(?:type\s+)?(?:[\w$]+\s*,\s*)?\{[^}]*\}\s*from\s*['"][^'"]+['"]/g;
const uiFolders = ['src/web/', 'desktop/ui/'];
const effectHomes = ['src/web/hooks/', 'src/web/ui/'];
const requestHomes = ['src/web/lib/', 'src/web/hooks/'];
const apiModule = String.raw`['"](?:\.{1,2}/)+(?:[\w.-]+/)*lib/api(?:\.[cm]?[jt]sx?)?['"]`;
const apiImport = new RegExp(
  String.raw`(?:^|;)[ \t]*(?:\/\*(?:(?!\*\/)[^])*\*\/[ \t]*)*(?<keyword>import|export)\s+(?<clause>(?:(?!\b(?:import|export)\b)[^'";])*?)\s*from\s*${apiModule}`,
  'gm',
);
const apiLoad = new RegExp(String.raw`import\s*\(\s*${apiModule}\s*\)`, 'g');
const lintCategories = [
  'correctness',
  'suspicious',
  'pedantic',
  'perf',
  'style',
  'restriction',
  'nursery',
];
const defaultLintPlugins = ['unicorn', 'typescript', 'oxc'];
const lintPlugins = [
  ...defaultLintPlugins,
  'react',
  'react-perf',
  'jsx-a11y',
  'import',
  'promise',
  'node',
  'jsdoc',
  'jest',
  'vitest',
  'nextjs',
  'vue',
];

function isError(setting) {
  const level = Array.isArray(setting) ? setting[0] : setting;
  return ['error', 'deny', 2].includes(level);
}

function notErrors(settings) {
  return Object.keys(settings ?? {}).filter((name) => !isError(settings[name]));
}

function weakenedLintEntries(config) {
  const overrides = (config.overrides ?? []).flatMap((override) => {
    const files = (override.files ?? []).join(',');
    return notErrors(override.rules).map((name) => `${files}:${name}`);
  });
  const categories = lintCategories.filter((name) => !isError(config.categories?.[name]));
  const plugins = config.plugins ?? defaultLintPlugins;
  return [
    ...notErrors(config.rules),
    ...overrides,
    ...categories.map((name) => `category:${name}`),
    ...lintPlugins.filter((name) => !plugins.includes(name)).map((name) => `plugin:${name}`),
    ...(config.ignorePatterns ?? []).map((pattern) => `ignore:${pattern}`),
    ...[config.extends ?? []].flat().map((path) => `extends:${path}`),
  ];
}

const eachOnce = (names) => Object.fromEntries(names.map((name) => [name, 1]));

function lintSwitchedOff(text, path) {
  if (path === lintConfig) return eachOnce(weakenedLintEntries(JSON.parse(text || '{}')));
  if (path !== lintIgnore) return 1;
  const patterns = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
  return eachOnce(patterns.map((pattern) => `ignore:${pattern}`));
}

function disabledChecks(text) {
  const found = {};
  for (const { groups } of text.matchAll(disableComment)) {
    const listed = groups.directive.startsWith('@') ? '' : groups.rest.split(/\*\/|--/)[0];
    const names = listed
      .split(/[\s,]+/)
      .filter(Boolean)
      .toSorted()
      .join(',');
    const name = names ? `${groups.directive} ${names}` : groups.directive;
    found[name] = (found[name] ?? 0) + 1;
  }
  return found;
}

const within = (path, folders) => folders.some((folder) => path.startsWith(folder));
const uiCode = (path) => within(path, uiFolders) && codeFile.test(path);
const effectHome = (path) => within(path, effectHomes);

function usesOf(names) {
  const name = String.raw`(?<![\w$])(?<!typeof\s+(?:[\w$]+\.)*)(?:${names})(?![\w$])`;
  const mention = new RegExp(name, 'g');
  const call = new RegExp(String.raw`${name}\s*\(`, 'g');
  const rename = new RegExp(String.raw`${name}\s+as\s`, 'g');
  return (text) => {
    let renamed = 0;
    const code = text.replaceAll(namedImport, (clause) => {
      renamed += clause.match(rename)?.length ?? 0;
      return '';
    });
    const calls = code.match(call)?.length ?? 0;
    renamed += (code.match(mention)?.length ?? 0) - calls;
    return { calls, renamed };
  };
}

const effects = usesOf('use(?:Layout|Insertion)?Effect');
const timers = usesOf('set(?:Timeout|Interval)');
const deferrals = usesOf('requestAnimationFrame|requestIdleCallback|queueMicrotask');

function directRequests(text) {
  const names = [];
  let renamed = text.match(apiLoad)?.length ?? 0;
  for (const { groups } of text.matchAll(apiImport)) {
    if (/^type\s/.test(groups.clause)) continue;
    if (groups.keyword === 'export' && groups.clause.startsWith('*')) {
      renamed++;
      continue;
    }
    const namespace = /\*\s*as\s+([\w$]+)/.exec(groups.clause)?.[1];
    if (namespace) {
      const others = String.raw`\{(?:(?!\b(?:api|post)\b|\.{3})[^{}])*\}\s*=\s*${namespace}`;
      names.push(String.raw`${namespace}\s*\.\s*(?:api|post)`);
      names.push(String.raw`(?:\.{3}\s*)?${namespace}(?<!${others})(?!\s*\.\s*[\w$])`);
    }
    for (const binding of /\{([^}]*)\}/.exec(groups.clause)?.[1].split(',') ?? []) {
      const [, imported, local = imported] =
        /^\s*([\w$]+)(?:\s+as\s+([\w$]+))?\s*$/.exec(binding) ?? [];
      if (imported !== 'api' && imported !== 'post') continue;
      if (groups.keyword === 'export' || local !== imported) renamed++;
      if (groups.keyword === 'import') names.push(local);
    }
  }
  if (!names.length) return { calls: 0, renamed };
  const code = text.replaceAll(apiImport, '');
  const name = String.raw`(?<![\w$./'"\`-])(?<!typeof\s+)(?:${names.join('|')})(?![\w$/'"\`-])`;
  const calls = code.match(new RegExp(String.raw`${name}\s*[(<]`, 'g'))?.length ?? 0;
  const mentions = code.match(new RegExp(String.raw`${name}(?!\s*\??:)`, 'g'))?.length ?? 0;
  return { calls, renamed: renamed + mentions - calls };
}

const hashOf = (text) => createHash('sha256').update(text).digest('hex').slice(0, 8);

function checkParts(text, path) {
  if (path !== packageFile) return { [`file ${hashOf(text)}`]: 1 };
  return { [`lint script ${hashOf(JSON.parse(text || '{}').scripts?.lint ?? '')}`]: 1 };
}

export const rules = {
  'lint-off': {
    fix: 'Keep every Oxlint rule, category and plugin on in the root .oxlintrc.json and fix the code it reports. Do not lower a rule to a warning, remove the config, or add a second config, an extends entry, an ignore pattern or a .gitignore entry that hides a tracked file.',
    appliesTo: (path) => path === lintIgnore || anyLintConfig.test(path),
    count: lintSwitchedOff,
  },
  'lint-disable': {
    fix: 'Remove the comment that switches the check off and fix what the lint rule or the type checker reports.',
    appliesTo: (path) => codeFile.test(path),
    count: disabledChecks,
  },
  effect: {
    fix: 'Do not add useEffect, useLayoutEffect or useInsertionEffect to a page or component, and do not call one under another name. Work the value out while rendering, or do the work in the event handler that causes it. Read server data with usePageData. For anything else, use a hook from src/web/hooks.',
    appliesTo: (path) => uiCode(path) && !effectHome(path),
    count: effects,
  },
  'effect-shared': {
    fix: 'Use an existing hook when one covers the case. A new effect in src/web/hooks or src/web/ui is for a shared hook or control, and a person reads it before it merges.',
    appliesTo: (path) => uiCode(path) && effectHome(path),
    count: effects,
  },
  timer: {
    fix: 'Do not add setTimeout or setInterval to web code, and do not call one under another name. A timer with no delay hides an ordering problem: run the work in the event handler, or after the promise that finishes first. Listen with subscribeAppEvents from src/web/lib/app-events.ts instead of polling, wait for typing with useDeferredValue, and time a visual change with CSS. A timer that has to exist goes in a hook in src/web/hooks, and a person reads it before it merges.',
    appliesTo: uiCode,
    count: timers,
  },
  defer: {
    fix: 'Do not add requestAnimationFrame, requestIdleCallback or queueMicrotask to web code, and do not call one under another name. Each can hide the same workaround as a zero-delay timer. Focus with autoFocus or a ref callback, measure with a ResizeObserver, and animate with CSS.',
    appliesTo: uiCode,
    count: deferrals,
  },
  request: {
    fix: 'Do not call api or post from lib/api directly in a page or component, with or without a type, and do not call one under another name. Read server data with usePageData(path, schema), and call apiChecked(path, schema, options) or postChecked(path, schema, body) from src/web/lib/api.ts for other requests. Keep the schema and its type in src/shared.',
    appliesTo: (path) =>
      path.startsWith('src/web/') && codeFile.test(path) && !within(path, requestHomes),
    count: directRequests,
  },
  check: {
    fix: 'Leave the checker, its workflow and the lint script in package.json as they are.',
    changed: true,
    appliesTo: (path) => path === packageFile || checkFiles.includes(path),
    count: checkParts,
  },
};

const rulesFor = (path) => Object.entries(rules).filter(([, rule]) => rule.appliesTo(path));

function git(root, ...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

const listed = (root, ...flags) =>
  git(root, 'ls-files', '-z', ...flags)
    .split('\0')
    .filter(Boolean);

function textOf(root, path) {
  const file = resolve(root, path);
  return lstatSync(file, { throwIfNoEntry: false })?.isFile() ? readFileSync(file, 'utf8') : null;
}

function keyed(path, counted) {
  if (typeof counted === 'number') return { [path]: counted };
  return Object.fromEntries(
    Object.entries(counted).map(([name, count]) => [`${path}#${name}`, count]),
  );
}

const pathOf = (key) => key.split('#')[0];

export function measure(root) {
  const counts = Object.fromEntries(Object.keys(rules).map((id) => [id, {}]));
  for (const path of new Set([...alwaysRead, ...listed(root, '-co', '--exclude-standard')])) {
    const text = rulesFor(path).length ? textOf(root, path) : null;
    if (text === null && !alwaysRead.includes(path)) continue;
    for (const [id, rule] of rulesFor(path)) {
      for (const [key, count] of Object.entries(keyed(path, rule.count(text ?? '', path))))
        if (count > 0) counts[id][key] = count;
    }
  }
  for (const path of listed(root, '-ci', '--exclude-standard'))
    if (codeFile.test(path)) counts['lint-off'][`${path}#gitignored`] = 1;
  return counts;
}

export function renamesIn(nameStatus) {
  const fields = nameStatus.split('\0').filter(Boolean);
  const renames = new Map();
  while (fields.length) {
    if (fields.shift().startsWith('R')) renames.set(...fields.splice(0, 2));
    else fields.shift();
  }
  return renames;
}

function followRenames(counts, renames) {
  const renamed = {};
  for (const [rule, entries] of Object.entries(counts)) {
    renamed[rule] = {};
    for (const [key, count] of Object.entries(entries)) {
      const path = pathOf(key);
      renamed[rule][`${renames.get(path) ?? path}${key.slice(path.length)}`] = count;
    }
  }
  return renamed;
}

export function countRises(base, head, renames = new Map()) {
  const before = followRenames(measure(base), renames);
  const after = measure(head);
  const rises = [];
  for (const rule of Object.keys(rules)) {
    for (const key of Object.keys(after[rule]).sort()) {
      const change = { rule, key, was: before[rule][key] ?? 0, now: after[rule][key] };
      if (change.now > change.was) rises.push(change);
    }
  }
  return rises;
}

export function acceptedReason(pull) {
  const labelled = (pull?.labels ?? []).some((label) => label.name === acceptLabel);
  const reason = reasonLine.exec(String(pull?.body ?? ''))?.groups.reason.trim();
  return labelled && reason ? reason : null;
}

function describe(rise) {
  if (rules[rise.rule].changed) {
    const path = pathOf(rise.key);
    const part = rise.key.slice(path.length + 1, rise.key.lastIndexOf(' '));
    return `${JSON.stringify(path)}: the ${part} changed`;
  }
  return `${JSON.stringify(rise.key)}: ${rise.now}, the base branch has ${rise.was}`;
}

export function report(rises, reason) {
  const lines = [];
  for (const [id, rule] of Object.entries(rules)) {
    const found = rises.filter((rise) => rise.rule === id);
    if (!found.length) continue;
    lines.push(`${id}: ${found.length} ${rule.changed ? 'changed' : 'above the base branch'}`);
    lines.push(...found.map((rise) => `  ${describe(rise)}`));
    if (!reason) lines.push(`  Fix: ${rule.fix}`);
  }
  lines.push(
    '',
    reason
      ? `Accepted with the ${acceptLabel} label. Reason: ${reason}`
      : `Fix these. Only a person accepts one: they add the ${acceptLabel} label, and the pull request description gets a line "Guardrail reason: <why>".`,
  );
  return lines.join('\n');
}

function risesSince(root, baseRevision) {
  const base = git(root, 'merge-base', baseRevision, 'HEAD').trim();
  const baseTree = mkdtempSync(join(tmpdir(), 'guardrails-'));
  git(root, 'worktree', 'add', '--quiet', '--detach', baseTree, base);
  try {
    const renames = renamesIn(
      git(root, 'diff', '--no-ext-diff', '--no-textconv', '-M', '--name-status', '-z', base),
    );
    return countRises(baseTree, root, renames);
  } finally {
    git(root, 'worktree', 'remove', '--force', baseTree);
  }
}

function main([baseRevision = 'origin/main']) {
  const root = git(process.cwd(), 'rev-parse', '--show-toplevel').trim();
  const rises = risesSince(root, baseRevision);
  if (!rises.length) {
    console.log('No count is above the base branch.');
    return 0;
  }
  const event = process.env.GITHUB_EVENT_PATH
    ? JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'))
    : {};
  const reason = acceptedReason(event.pull_request);
  const text = report(rises, reason);
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `\`\`\`\n${text.replaceAll('`', "'")}\n\`\`\`\n`,
    );
  return reason ? 0 : 1;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(import.meta.filename))
  process.exitCode = main(process.argv.slice(2));
