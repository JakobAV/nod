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
const timerCall = /(?<![\w$])set(?:Timeout|Interval)\s*\(/g;
const namedImport = /import\s+(?:type\s+)?(?:[\w$]+\s*,\s*)?\{[^}]*\}\s*from\s*['"][^'"]+['"]/g;
const uiFolders = ['src/web/', 'desktop/ui/'];
const effectHomes = ['src/web/hooks/', 'src/web/ui/'];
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

const regexBefore = /(?:^|[(,=:[!&|?{};+\-*%>~^]|\breturn|\btypeof)\s*$/;

function quoteEnd(text, start) {
  const quote = text[start];
  for (let index = start + 1; index < text.length; index += 1) {
    const char = text[index];
    if (char === '\\') index += 1;
    else if (char === quote) return index;
    else if (quote === '`' && text.startsWith('${', index))
      index = argumentsFrom(text, index + 2).end;
    else if (quote !== '`' && char === '\n') return start;
  }
  return text.length;
}

function regexEnd(text, start) {
  let inClass = false;
  for (let index = start + 1; index < text.length; index += 1) {
    const char = text[index];
    if (char === '\n') return start;
    if (char === '\\') index += 1;
    else if (char === '[') inClass = true;
    else if (char === ']') inClass = false;
    else if (char === '/' && !inClass) return index;
  }
  return start;
}

function textEnd(text, index, from) {
  const char = text[index];
  if ('\'"`'.includes(char)) return quoteEnd(text, index);
  if (char !== '/') return index;
  const ends = { '//': '\n', '/*': '*/' }[text.slice(index, index + 2)];
  if (!ends) return regexBefore.test(text.slice(from, index)) ? regexEnd(text, index) : index;
  const end = text.indexOf(ends, index + 2);
  return end < 0 ? text.length : end + ends.length - 1;
}

function argumentsFrom(text, from) {
  const parts = [];
  let depth = 0;
  let start = from;
  for (let index = from; index < text.length; index += 1) {
    index = textEnd(text, index, from);
    const char = text[index] ?? ' ';
    if ('([{'.includes(char)) depth += 1;
    else if (')]}'.includes(char)) {
      if (depth === 0) {
        const all = [...parts, text.slice(start, index)].map((part) => part.trim());
        return { parts: all.filter(Boolean), end: index };
      }
      depth -= 1;
    } else if (char === ',' && depth === 0) {
      parts.push(text.slice(start, index));
      start = index + 1;
    }
  }
  return { parts: [], end: text.length };
}

function instantTimers(text) {
  let found = 0;
  for (const match of text.matchAll(timerCall)) {
    const [callback, delay = '0'] = argumentsFrom(text, match.index + match[0].length).parts;
    if (callback && /^[01]$/.test(delay)) found += 1;
  }
  return found;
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
    fix: 'Do not add setTimeout or setInterval to web code, and do not call one under another name. Listen with subscribeAppEvents from src/web/lib/app-events.ts instead of polling, wait for typing with useDeferredValue, and time a visual change with CSS. A timer that has to exist goes in a hook in src/web/hooks, and a person reads it before it merges.',
    appliesTo: uiCode,
    count: timers,
  },
  'timer-instant': {
    fix: 'A timer with no delay, or with 0 or 1 ms, hides an ordering problem, and the next change copies it. Run the work where its cause is known: in the event handler, or after the promise that finishes first.',
    appliesTo: uiCode,
    count: instantTimers,
  },
  defer: {
    fix: 'Do not add requestAnimationFrame, requestIdleCallback or queueMicrotask to web code, and do not call one under another name. Each can hide the same workaround as a zero-delay timer. Focus with autoFocus or a ref callback, measure with a ResizeObserver, and animate with CSS.',
    appliesTo: uiCode,
    count: deferrals,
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
