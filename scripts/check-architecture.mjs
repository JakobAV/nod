import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import ts from 'typescript';
import { commentFailures } from './code-comments.mjs';

async function files(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  return (
    await Promise.all(
      entries.map((entry) =>
        entry.name === 'node_modules'
          ? []
          : entry.isDirectory()
            ? files(resolve(directory, entry.name))
            : [resolve(directory, entry.name)],
      ),
    )
  ).flat();
}

const root = resolve(import.meta.dirname, '..');
const failures = [];
const vendor =
  /^(?:@earendil-works\/|@composio\/|@chat-adapter\/|@whiskeysockets\/|@1password\/|@modelcontextprotocol\/|@huggingface\/|@pedrobef\/|@spelling-creator\/|@audio\/|chat$|agent-browser$|posthog-node$|pi-web-access(?:\/|$))/;
const scanned = [
  'src',
  'desktop/main',
  'desktop/preload',
  'desktop/runtime',
  'desktop/ui',
  'evals',
  'extension',
];
const layers = {
  'src/web': ['src/web', 'src/shared'],
  'src/shared': ['src/shared'],
  'src/ports': ['src/ports', 'src/shared'],
  'src/runtime': ['src/runtime', 'src/ports', 'src/shared'],
  'src/providers': ['src/providers', 'src/ports', 'src/shared'],
  'src/server': ['src/server', 'src/ports', 'src/shared'],
  'desktop/preload': ['desktop/preload'],
  'desktop/runtime': ['desktop/runtime', 'src/shared'],
  'desktop/ui': ['desktop/ui', 'src/web', 'src/shared'],
  'desktop/main': ['desktop/main', 'desktop/runtime', 'src/shared'],
  evals: ['evals', 'src/shared', 'src/ports', 'src/providers', 'src/runtime', 'src/server'],
  extension: ['extension'],
};
const composition = ['src/server', 'src/runtime', 'src/providers', 'src/ports', 'src/shared'];
const exceptions = new Map(
  [
    'src/server/feedback-delivery.ts -> src/providers/n8n/feedback.ts',
    'desktop/main/feedback.mjs -> src/server/feedback-delivery.ts',
    'desktop/main/feedback.mjs -> src/server/startup-feedback.ts',
    'desktop/main/engine.mjs -> src/server/index.ts',
    'evals/src/environment.ts -> scripts/local-database.ts',
    'evals/src/stack.ts -> scripts/local-database.ts',
    'evals/tests/harness.test.ts -> tests/runtime-fixtures.ts',
    'evals/src/decisions.ts -> @earendil-works/pi-ai',
    'evals/src/decisions.ts -> @earendil-works/pi-coding-agent',
    'evals/src/judge.ts -> @earendil-works/pi-ai',
    'evals/src/judge.ts -> @earendil-works/pi-coding-agent',
    'evals/src/longmemeval-attempt.ts -> @earendil-works/pi-coding-agent',
    'evals/src/spend.ts -> @earendil-works/pi-ai',
    'src/web/components/private-entry.tsx -> src/web/pages/payment.tsx',
    'src/web/components/settings-nav.tsx -> src/web/pages/usage.css',
    'src/web/components/plan-controls.tsx -> src/web/pages/plan-controls.css',
  ].map((pair) => [pair, false]),
);

function excepted(from, to) {
  const pair = `${from} -> ${to}`;
  if (!exceptions.has(pair)) return false;
  exceptions.set(pair, true);
  return true;
}

function layerOf(path) {
  const [top, next] = path.split('/');
  return top === 'src' || top === 'desktop' ? `${top}/${next}` : top;
}

function resolveLocal(fromFile, specifier) {
  if (!specifier.startsWith('.')) return null;
  const base = resolve(dirname(fromFile), specifier);
  const candidates = [
    base,
    base.replace(/\.js$/, '.ts'),
    base.replace(/\.js$/, '.tsx'),
    base.replace(/\.mjs$/, '.mts'),
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.js`,
    `${base}.mjs`,
    `${base}.cjs`,
    resolve(base, 'index.ts'),
    resolve(base, 'index.tsx'),
    resolve(base, 'index.mjs'),
    resolve(base, 'index.js'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return relative(root, candidate).replaceAll('\\', '/');
  }
  return null;
}

function isProcessNode(node, source, aliases) {
  if (ts.isIdentifier(node) && (node.text === 'process' || aliases.has(node.text))) return true;
  if (
    ts.isPropertyAccessExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === 'globalThis' &&
    node.name.text === 'process'
  )
    return true;
  return node.getText(source) === 'globalThis.process';
}

function readsProcessEnv(node, source, aliases) {
  if (
    ts.isPropertyAccessExpression(node) &&
    node.name.text === 'env' &&
    isProcessNode(node.expression, source, aliases)
  )
    return true;
  if (
    ts.isElementAccessExpression(node) &&
    node.argumentExpression &&
    ts.isStringLiteralLike(node.argumentExpression) &&
    node.argumentExpression.text === 'env' &&
    isProcessNode(node.expression, source, aliases)
  )
    return true;
  if (
    ts.isVariableDeclaration(node) &&
    ts.isObjectBindingPattern(node.name) &&
    node.initializer &&
    isProcessNode(node.initializer, source, aliases) &&
    node.name.elements.some((el) => (el.propertyName ?? el.name).getText(source) === 'env')
  )
    return true;
  if (
    ts.isImportDeclaration(node) &&
    ts.isStringLiteralLike(node.moduleSpecifier) &&
    (node.moduleSpecifier.text === 'node:process' || node.moduleSpecifier.text === 'process') &&
    node.importClause?.namedBindings &&
    ts.isNamedImports(node.importClause?.namedBindings) &&
    node.importClause.namedBindings.elements.some(
      (el) => (el.propertyName ?? el.name).text === 'env',
    )
  )
    return true;
  return false;
}

function processImportAliases(source) {
  const aliases = new Set();
  for (const statement of source.statements) {
    if (
      ts.isImportDeclaration(statement) &&
      ts.isStringLiteralLike(statement.moduleSpecifier) &&
      (statement.moduleSpecifier.text === 'node:process' ||
        statement.moduleSpecifier.text === 'process')
    ) {
      const clause = statement.importClause;
      if (clause?.name) aliases.add(clause.name.text);
      if (clause?.namedBindings && ts.isNamespaceImport(clause.namedBindings))
        aliases.add(clause.namedBindings.name.text);
    }
  }
  return aliases;
}

function requireCalls(source) {
  const creators = new Set();
  const names = new Set(['require']);
  const creates = (node) =>
    ts.isCallExpression(node) &&
    ((ts.isIdentifier(node.expression) && creators.has(node.expression.text)) ||
      (ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === 'createRequire'));
  const visit = (node) => {
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteralLike(node.moduleSpecifier) &&
      /^(?:node:)?module$/.test(node.moduleSpecifier.text)
    ) {
      const bindings = node.importClause?.namedBindings;
      if (bindings && ts.isNamedImports(bindings))
        for (const element of bindings.elements)
          if ((element.propertyName ?? element.name).text === 'createRequire')
            creators.add(element.name.text);
    }
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      creates(node.initializer)
    )
      names.add(node.name.text);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return (callee) => (ts.isIdentifier(callee) && names.has(callee.text)) || creates(callee);
}

function importedModule(node, isRequire) {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return node.moduleSpecifier;
  if (ts.isImportTypeNode(node))
    return ts.isLiteralTypeNode(node.argument) ? node.argument.literal : undefined;
  if (ts.isImportEqualsDeclaration(node))
    return ts.isExternalModuleReference(node.moduleReference)
      ? node.moduleReference.expression
      : undefined;
  if (!ts.isCallExpression(node)) return undefined;
  return node.expression.kind === ts.SyntaxKind.ImportKeyword || isRequire(node.expression)
    ? node.arguments[0]
    : undefined;
}

function importIsTypeOnly(node) {
  if (ts.isImportTypeNode(node)) return true;
  if (ts.isImportEqualsDeclaration(node)) return node.isTypeOnly;
  if (ts.isImportDeclaration(node)) {
    const clause = node.importClause;
    if (!clause) return false;
    if (clause.isTypeOnly) return true;
    if (clause.name) return false;
    const bindings = clause.namedBindings;
    return Boolean(
      bindings &&
      ts.isNamedImports(bindings) &&
      bindings.elements.length &&
      bindings.elements.every((el) => el.isTypeOnly),
    );
  }
  if (ts.isExportDeclaration(node)) {
    if (node.isTypeOnly) return true;
    const clause = node.exportClause;
    return Boolean(
      clause &&
      ts.isNamedExports(clause) &&
      clause.elements.length &&
      clause.elements.every((el) => el.isTypeOnly),
    );
  }
  return false;
}

const commentFolders = ['docs/src/scripts/nod-avatars/', 'src/web/lib/clay/'];

function listedFiles() {
  try {
    return execFileSync('git', ['ls-files', '-z', '-co', '--exclude-standard'], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    const reason =
      String(error.stderr ?? '')
        .trim()
        .split('\n')[0] || error.message.split('\n')[0];
    console.error(`Architecture check needs git to list files: ${reason}`);
    process.exit(1);
  }
}

const commentFiles = new Set(
  listedFiles()
    .split('\0')
    .filter(
      (name) =>
        /\.[cm]?[jt]sx?$/.test(name) &&
        !commentFolders.some((folder) => name.startsWith(folder)) &&
        lstatSync(resolve(root, name), { throwIfNoEntry: false })?.isFile(),
    )
    .map((name) => resolve(root, name)),
);

const scannedFiles = new Set(
  (await Promise.all(scanned.map((dir) => files(resolve(root, dir)))))
    .flat()
    .filter(
      (file) => /\.[cm]?[jt]sx?$/.test(file) && !file.endsWith('.d.ts') && !file.endsWith('.d.mts'),
    ),
);

const runtimeGraph = new Map();

function checkImports(file, source) {
  const name = relative(root, file).replaceAll('\\', '/');
  const layer = layerOf(name);
  const runtimeEdges = new Set();
  const processAliases = processImportAliases(source);
  const isRequire = requireCalls(source);

  function inspect(node) {
    const problem = (message) => {
      const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
      const text = node.getText(source).replace(/\s+/g, ' ');
      failures.push(
        `${name}:${line}: ${text.length > 120 ? `${text.slice(0, 119)}…` : text}\n  ${message}`,
      );
    };
    const literal = importedModule(node, isRequire);
    if (literal && ts.isStringLiteralLike(literal)) {
      const dependency = literal.text;
      if (vendor.test(dependency) && layer !== 'src/providers' && !excepted(name, dependency))
        problem(
          `Vendor package ${dependency} belongs in src/providers. Wrap it in a provider behind a port in src/ports and use the port here.`,
        );
      if (
        /^posthog-js(?:\/|$)/.test(dependency) &&
        name !== 'src/web/lib/analytics-client.ts' &&
        name !== 'src/web/lib/analytics.ts'
      )
        problem(
          `Analytics SDK ${dependency} belongs in src/web/lib/analytics-client.ts. Call captureAnalytics from src/web/lib/analytics.ts instead.`,
        );
      if (dependency.startsWith('.')) {
        const resolved = resolveLocal(file, dependency);
        if (resolved && !importIsTypeOnly(node)) runtimeEdges.add(resolved);
        const target =
          resolved ?? relative(root, resolve(dirname(file), dependency)).replaceAll('\\', '/');
        const allowed = (name === 'src/server/composition.ts' ? composition : layers[layer]) ?? [];
        if (!allowed.includes(layerOf(target)) && !excepted(name, target))
          problem(
            `${target} is outside what ${layer} can import: ${allowed.join(', ') || 'nothing'}. Move the shared code into one of those folders, or have a caller that can import it pass it in.`,
          );
        if (
          name.startsWith('src/web/ui/') &&
          !['src/web/ui/', 'src/web/lib/', 'src/shared/'].some((path) => target.startsWith(path))
        )
          problem(
            `${target} is feature code, and src/web/ui imports only src/web/ui, src/web/lib and src/shared. Move the piece it needs into one of them, or pass it in as a prop.`,
          );
        if (
          name.startsWith('src/web/components/') &&
          target.startsWith('src/web/pages/') &&
          !excepted(name, target)
        )
          problem(
            `${target} is page code, and src/web/components must not import from src/web/pages. Move the shared piece into src/web/components, or let the page or src/web/workspace.tsx pass it in.`,
          );
      }
    }
    if (
      readsProcessEnv(node, source, processAliases) &&
      ['src/runtime', 'src/ports', 'src/shared', 'src/web', 'desktop/ui'].includes(layer)
    )
      problem(
        'Environment configuration belongs in server composition. Read it in src/server/composition.ts and pass the value in.',
      );
    ts.forEachChild(node, inspect);
  }
  inspect(source);
  runtimeGraph.set(name, [...runtimeEdges]);
}

for (const file of new Set([...scannedFiles, ...commentFiles])) {
  const text = await readFile(file, 'utf8');
  const commented = commentFiles.has(file) && (text.includes('//') || text.includes('/*'));
  if (!commented && !scannedFiles.has(file)) continue;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, scannedFiles.has(file));
  if (commented)
    failures.push(...commentFailures(relative(root, file).replaceAll('\\', '/'), source));
  if (scannedFiles.has(file)) checkImports(file, source);
}

for (const [pair, used] of exceptions)
  if (!used)
    failures.push(
      `scripts/check-architecture.mjs: exception ${pair}\n  No import uses this exception any more. Remove it from the list.`,
    );

function cyclePath(members) {
  const inside = new Set(members);
  const [start] = members;
  const parents = new Map();
  const queue = [start];
  while (queue.length) {
    const node = queue.shift();
    for (const next of runtimeGraph.get(node) ?? []) {
      if (!inside.has(next)) continue;
      if (next === start) {
        const path = [start];
        for (let step = node; step !== start; step = parents.get(step)) path.splice(1, 0, step);
        return [...path, start];
      }
      if (!parents.has(next)) {
        parents.set(next, node);
        queue.push(next);
      }
    }
  }
  return [...members, start];
}

let tarjanIndex = 0;
const indices = new Map();
const lowlink = new Map();
const onStack = new Set();
const stack = [];

function strongConnect(node) {
  indices.set(node, tarjanIndex);
  lowlink.set(node, tarjanIndex);
  tarjanIndex++;
  stack.push(node);
  onStack.add(node);
  for (const next of runtimeGraph.get(node) ?? []) {
    if (!runtimeGraph.has(next)) continue;
    if (!indices.has(next)) {
      strongConnect(next);
      lowlink.set(node, Math.min(lowlink.get(node), lowlink.get(next)));
    } else if (onStack.has(next)) {
      lowlink.set(node, Math.min(lowlink.get(node), indices.get(next)));
    }
  }
  if (lowlink.get(node) === indices.get(node)) {
    const scc = [];
    let member;
    do {
      member = stack.pop();
      onStack.delete(member);
      scc.push(member);
    } while (member !== node);
    if (scc.length > 1 || (runtimeGraph.get(node) ?? []).includes(node))
      failures.push(
        `${node}: runtime import cycle ${cyclePath(scc.reverse()).join(' -> ')}\n  Move what these files share into a module that imports none of them, or import only types with \`import type\`.`,
      );
  }
}

for (const node of runtimeGraph.keys()) {
  if (!indices.has(node)) strongConnect(node);
}

if (failures.length) {
  console.error(failures.join('\n'));
  process.exitCode = 1;
} else console.log('Architecture boundaries passed.');
