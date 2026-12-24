import { spawn, execFile, execFileSync, type ChildProcess } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  accessSync,
  closeSync,
  constants,
  existsSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { userInfo, tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { createInterface } from 'node:readline';
import { z } from 'zod';
import { ModelAuthError, type ModelCredential } from '../../ports/models.ts';
import { appPages } from '../../shared/app-links.ts';
import { redactSecretText } from '../../shared/secret-text.ts';

const reconnectClaude = `Reconnect your Claude plan in ${appPages['/settings/models']}.`;
const installHint =
  'Nod could not find Claude Code on this computer. Install it with Anthropic’s installer: `curl -fsSL https://claude.ai/install.sh | bash` on macOS or Linux, or `irm https://claude.ai/install.ps1 | iex` in PowerShell on Windows. Then run `claude auth login` and connect again.';
const loginHint =
  'Claude Code is not signed in to a Claude plan. Run `claude auth login`, then connect again.';
const minimumVersion = [2, 1, 280] as const;
const toolPrefix = 'mcp__nod__';
const posixHomePrefixes = [
  '.local/bin',
  '.claude/local',
  'bin',
  '.npm-global/bin',
  '.bun/bin',
  '.volta/bin',
  'Library/pnpm',
  '.local/share/pnpm',
  '.nvm/versions/node/*/bin',
  '.local/share/fnm/node-versions/*/installation/bin',
  'Library/Application Support/fnm/node-versions/*/installation/bin',
  '.local/share/mise/installs/node/*/bin',
  '.asdf/installs/nodejs/*/bin',
];
const windowsHomePrefixes = [
  '.local/bin',
  '.claude/local',
  'bin',
  '.bun/bin',
  '.volta/bin',
  'AppData/Roaming/npm',
  'AppData/Local/pnpm',
  'AppData/Roaming/nvm/*',
  'AppData/Roaming/fnm/node-versions/*/installation',
  'AppData/Local/fnm/node-versions/*/installation',
  'AppData/Local/mise/installs/node/*',
];
const systemPrefixes = ['/opt/homebrew/bin', '/usr/local/bin'];
const meteredAuth = new Set(['api_key', 'api_key_helper', 'third_party']);
const nativeErrorStatus: Record<string, number> = {
  authentication_failed: 401,
  rate_limit: 429,
  billing_error: 402,
  overloaded: 529,
  server_error: 503,
  model_not_found: 404,
};

export const claudeCliCredentialSchema = z.object({
  type: z.literal('claude_cli'),
  accountId: z.string().min(1).max(1000),
  email: z.string().trim().max(320).optional(),
  plan: z.string().trim().max(100).optional(),
  configDir: z.string().trim().max(2000).optional(),
  checkedAt: z.number().int().optional(),
});

export type ClaudeCliCredential = z.infer<typeof claudeCliCredentialSchema>;

export function claudeCliCredential(value: unknown): ClaudeCliCredential {
  const parsed = claudeCliCredentialSchema.safeParse(value);
  if (!parsed.success) throw new ModelAuthError(reconnectClaude, true);
  return parsed.data;
}

const authStatusSchema = z.object({
  loggedIn: z.boolean().optional(),
  authMethod: z.string().optional(),
  apiProvider: z.string().optional(),
  email: z.string().trim().max(320).optional(),
  orgId: z.string().trim().max(200).optional(),
  subscriptionType: z.string().trim().max(100).optional(),
});

type AuthStatus = z.infer<typeof authStatusSchema>;

type VersionCheck = { version?: number[]; problem?: string };
type ClaudeCliCopy = VersionCheck & { path: string };

const versionTimeout = 8000;
const versionOutputLimit = 1024 * 1024;
const versionCache = new Map<string, VersionCheck>();

function fileKey(path: string) {
  const stat = statSync(path);
  return `${path}:${stat.mtimeMs}:${stat.size}`;
}

function versionProblem(error: unknown, timeout: number) {
  const failure = error as NodeJS.ErrnoException & {
    status?: number | null;
    signal?: string | null;
    stderr?: string;
  };
  if (failure.code === 'ETIMEDOUT') return `it did not answer within ${timeout / 1000} seconds`;
  if (typeof failure.code === 'string') return `it could not start (${failure.code})`;
  const ending = failure.signal
    ? `it was stopped by ${failure.signal}`
    : `it exited with code ${failure.status}`;
  const detail = redactSecretText(failure.stderr ?? '')
    .trim()
    .split('\n')
    .at(-1)
    ?.trim()
    .slice(0, 200);
  return detail ? `${ending} (${detail})` : ending;
}

function versionTarget(command: string) {
  try {
    const invocation = claudeInvocation(command);
    const files = new Set([command, invocation.args[0] ?? invocation.file]);
    return { invocation, key: [...files].map(fileKey).join('|') };
  } catch (error) {
    return { problem: `it could not be read (${(error as NodeJS.ErrnoException).code})` };
  }
}

function printedVersion(out: string): VersionCheck {
  const match = /(\d+)\.(\d+)\.(\d+)/.exec(out);
  return match
    ? { version: match.slice(1, 4).map(Number) }
    : { problem: 'it printed no version number' };
}

function cliVersion(command: string, timeout: number): VersionCheck {
  const target = versionTarget(command);
  if (target.key === undefined) return target;
  let check = versionCache.get(target.key);
  if (!check) {
    const { invocation } = target;
    try {
      check = printedVersion(
        execFileSync(invocation.file, [...invocation.args, '--version'], {
          env: launchEnv(invocation, claudeChildEnv()),
          timeout,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
        }),
      );
    } catch (error) {
      check = { problem: versionProblem(error, timeout) };
    }
    versionCache.set(target.key, check);
  }
  return check;
}

function readVersion(command: string, stop: AbortSignal) {
  return new Promise<string>((resolve, reject) => {
    const child = claudeSpawn(command, ['--version'], {
      env: claudeChildEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
      windowsHide: true,
    });
    child.on('error', reject);
    const output = { stdout: '', stderr: '' };
    const halt = (code: string) => {
      killTree(child);
      child.stdout?.destroy();
      child.stderr?.destroy();
      reject(Object.assign(new Error('The version check was stopped.'), { code }));
    };
    const expire = () => halt('ETIMEDOUT');
    stop.addEventListener('abort', expire, { once: true });
    for (const name of ['stdout', 'stderr'] as const)
      child[name]?.setEncoding('utf8').on('data', (chunk: string) => {
        output[name] += chunk;
        if (output[name].length > versionOutputLimit) halt('ENOBUFS');
      });
    child.on('close', (status, signal) => {
      stop.removeEventListener('abort', expire);
      if (status === 0) resolve(output.stdout);
      else
        reject(
          Object.assign(new Error('The version check failed.'), {
            status,
            signal,
            stderr: output.stderr,
          }),
        );
    });
  });
}

function knownUnusable(command: string) {
  const { key } = versionTarget(command);
  const check = key === undefined ? undefined : versionCache.get(key);
  return check !== undefined && !current(check);
}

async function freshVersion(
  command: string,
  timeout: number,
  signal: AbortSignal,
): Promise<VersionCheck> {
  const target = versionTarget(command);
  if (target.key === undefined) return target;
  const { key } = target;
  const known = () => {
    const check = versionCache.get(key);
    return check && current(check) ? check : undefined;
  };
  const cached = known();
  if (cached) return cached;
  const stop = AbortSignal.any([signal, AbortSignal.timeout(timeout)]);
  const check = await readVersion(command, stop).then(printedVersion, (error) => ({
    problem: versionProblem(error, timeout),
  }));
  signal.throwIfAborted();
  const latest = known() ?? check;
  versionCache.set(key, latest);
  return latest;
}

function atLeast(version: number[], floor: readonly number[]) {
  for (let index = 0; index < floor.length; index++) {
    const current = version[index] ?? 0;
    if (current !== floor[index]) return current > floor[index]!;
  }
  return true;
}

function current(check: VersionCheck) {
  return check.version !== undefined && atLeast(check.version, minimumVersion);
}

function executable(candidate: string) {
  try {
    accessSync(candidate, process.platform === 'win32' ? constants.R_OK : constants.X_OK);
    return statSync(candidate).isFile();
  } catch {
    return false;
  }
}

function shebang(path: string) {
  try {
    const fd = openSync(path, 'r');
    try {
      const head = Buffer.alloc(128);
      const read = readSync(fd, head, 0, head.length, 0);
      const line = head.subarray(0, read).toString('utf8').split('\n')[0]!;
      return line.startsWith('#!') ? line : undefined;
    } finally {
      closeSync(fd);
    }
  } catch {
    return undefined;
  }
}

const nodeShebang = /^#!.*\bnode(?:js|\d+(?:\.\d+)*)?\b/;

export function claudeInvocation(
  command: string,
  platform: NodeJS.Platform = process.platform,
): { file: string; args: string[] } {
  if (platform !== 'win32')
    return nodeShebang.test(shebang(command) ?? '')
      ? { file: process.execPath, args: [command] }
      : { file: command, args: [] };
  let target = command;
  if (/\.(cmd|bat)$/i.test(command)) {
    try {
      const match = [...readFileSync(command, 'utf8').matchAll(/"%(?:~dp0|dp0%)\\?([^"]+)"/g)].at(
        -1,
      );
      if (match) target = join(dirname(command), match[1]!.replaceAll('\\', '/'));
    } catch {}
  }
  if (nodeShebang.test(shebang(target) ?? '')) return { file: process.execPath, args: [target] };
  return { file: target, args: [] };
}

function launchEnv(invocation: { file: string }, env: NodeJS.ProcessEnv = process.env) {
  return invocation.file === process.execPath ? { ...env, ELECTRON_RUN_AS_NODE: '1' } : env;
}

function claudeSpawn(command: string, args: string[], options: Parameters<typeof spawn>[2]) {
  const invocation = claudeInvocation(command);
  return spawn(invocation.file, [...invocation.args, ...args], {
    ...options,
    env: launchEnv(invocation, options.env),
  });
}

function expandFolders(base: string, pattern: string) {
  const star = pattern.indexOf('*');
  if (star === -1) return [pattern ? join(base, pattern) : base];
  const before = pattern.slice(0, star).replace(/[\\/]+$/, '');
  const after = pattern.slice(star + 1).replace(/^[\\/]+/, '');
  const parent = before ? join(base, before) : base;
  try {
    return readdirSync(parent)
      .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
      .map((name) => (after ? join(parent, name, after) : join(parent, name)));
  } catch {
    return [];
  }
}

function envManagedPrefixes(env: NodeJS.ProcessEnv, platform: NodeJS.Platform) {
  const folders: string[] = [];
  const add = (base: string | undefined, pattern = '') => {
    const trimmed = base?.trim();
    if (trimmed) folders.push(...expandFolders(trimmed, pattern));
  };
  add(env.PNPM_HOME);
  if (platform === 'win32') {
    add(env.APPDATA, 'npm');
    add(env.LOCALAPPDATA, 'pnpm');
    add(env.NVM_HOME, '*');
    add(env.FNM_DIR, 'node-versions/*/installation');
    add(env.APPDATA, 'fnm/node-versions/*/installation');
    add(env.LOCALAPPDATA, 'fnm/node-versions/*/installation');
    add(env.MISE_DATA_DIR, 'installs/node/*');
    add(env.LOCALAPPDATA, 'mise/installs/node/*');
  } else {
    add(env.NVM_DIR, 'versions/node/*/bin');
    add(env.FNM_DIR, 'node-versions/*/installation/bin');
    add(env.XDG_DATA_HOME, 'pnpm');
    add(env.XDG_DATA_HOME, 'fnm/node-versions/*/installation/bin');
    add(env.MISE_DATA_DIR, 'installs/node/*/bin');
    add(env.XDG_DATA_HOME, 'mise/installs/node/*/bin');
    add(env.ASDF_DATA_DIR, 'installs/nodejs/*/bin');
  }
  return folders;
}

function* claudeCliPaths(env: NodeJS.ProcessEnv, platform: NodeJS.Platform) {
  const home = env.HOME ?? env.USERPROFILE;
  const homeList = platform === 'win32' ? windowsHomePrefixes : posixHomePrefixes;
  const prefixes = [
    ...new Set([
      ...(env.PATH ?? '').split(delimiter).filter(Boolean),
      ...envManagedPrefixes(env, platform),
      ...(home ? homeList.flatMap((prefix) => expandFolders(home, prefix)) : []),
      ...(platform === 'win32' ? [] : systemPrefixes),
    ]),
  ];
  const names = platform === 'win32' ? ['claude.exe', 'claude.cmd'] : ['claude'];
  for (const prefix of prefixes)
    for (const name of names) {
      const path = join(prefix, name);
      if (executable(path)) yield path;
    }
}

function preferredCopy(copies: ClaudeCliCopy[]) {
  return copies.find(current) ?? copies[0];
}

async function freshCopies(paths: string[], timeout: number, signal: AbortSignal) {
  signal.throwIfAborted();
  const failed = paths.filter(knownUnusable);
  const untried = paths.filter((path) => !failed.includes(path));
  const checks = new Map<string, VersionCheck>();
  for (const path of [...untried, ...failed]) {
    const check = await freshVersion(path, timeout, signal);
    checks.set(path, check);
    if (current(check)) break;
  }
  return paths.flatMap((path) => {
    const check = checks.get(path);
    return check ? [{ path, ...check }] : [];
  });
}

export function resolveClaudeCli(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  timeout = versionTimeout,
): string | undefined {
  const override = env.NOD_CLAUDE_PATH?.trim();
  if (override) return executable(override) ? override : undefined;
  const copies: ClaudeCliCopy[] = [];
  for (const path of claudeCliPaths(env, platform)) {
    const copy = { path, ...cliVersion(path, timeout) };
    copies.push(copy);
    if (current(copy)) break;
  }
  return preferredCopy(copies)?.path;
}

export function claudeChildEnv(configDir?: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(env))
    if (
      key.startsWith('NOD_') ||
      key === 'DATABASE_URL' ||
      /(?:_API_KEY|_SECRET|_TOKEN|_PASSWORD|_ACCESS_KEY)$/.test(key)
    )
      delete env[key];
  for (const key of [
    'ANTHROPIC_BASE_URL',
    'CLAUDE_CODE_USE_BEDROCK',
    'CLAUDE_CODE_USE_VERTEX',
    'CLAUDE_CODE_USE_FOUNDRY',
    'CLAUDE_CODE_EXTRA_BODY',
    'CLAUDE_CODE_EFFORT_LEVEL',
    'CLAUDE_CODE_SIMPLE',
    'MCP_TOOL_TIMEOUT',
    'CLAUDE_CONFIG_DIR',
  ])
    delete env[key];
  const identity = userInfo().username;
  if (identity) {
    env.USER ??= identity;
    env.LOGNAME ??= identity;
    if (process.platform === 'win32') env.USERNAME ??= identity;
  }
  const home = env.HOME ?? env.USERPROFILE;
  const raw = configDir?.trim();
  const selected = raw && home && raw.startsWith('~/') ? join(home, raw.slice(2)) : raw;
  if (selected && home && join(selected) !== join(home, '.claude'))
    env.CLAUDE_CONFIG_DIR = selected;
  Object.assign(env, {
    CLAUDE_CODE_ENTRYPOINT: 'nod',
    CLAUDE_CODE_DISABLE_ARTIFACT: '1',
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
    CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1',
    CLAUDE_CODE_DISABLE_FILE_MENTIONS: '1',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    CLAUDE_CODE_DISABLE_TERMINAL_TITLE: '1',
    CLAUDE_CODE_TOTAL_TOKENS_REMINDER: 'off',
    CLAUDE_CODE_POLISHED_DEWDROP: 'drop',
    CLAUDE_CODE_MAX_RETRIES: '0',
    DISABLE_AUTOUPDATER: '1',
    DISABLE_TELEMETRY: '1',
    DISABLE_ERROR_REPORTING: '1',
    DISABLE_FEEDBACK_COMMAND: '1',
    DISABLE_AUTO_COMPACT: '1',
    DISABLE_COMPACT: '1',
    ENABLE_TOOL_SEARCH: 'false',
  });
  return env;
}

function runClaude(command: string, args: string[], env: NodeJS.ProcessEnv, timeout: number) {
  return new Promise<{ stdout: string; stderr: string; code: number | null }>((resolve, reject) => {
    const invocation = claudeInvocation(command);
    execFile(
      invocation.file,
      [...invocation.args, ...args],
      {
        env: launchEnv(invocation, env),
        timeout,
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        if (error && (error as NodeJS.ErrnoException).code === 'ENOENT') return reject(error);
        resolve({ stdout: stdout ?? '', stderr: stderr ?? '', code: error ? 1 : 0 });
      },
    );
  });
}

async function readAuthStatus(
  command: string,
  configDir?: string,
): Promise<AuthStatus | undefined> {
  try {
    const { stdout } = await runClaude(
      command,
      ['auth', 'status'],
      claudeChildEnv(configDir),
      8000,
    );
    if (!stdout.trim().startsWith('{')) return undefined;
    return authStatusSchema.parse(JSON.parse(stdout));
  } catch {
    return undefined;
  }
}

function planCredential(status: AuthStatus, configDir?: string): ClaudeCliCredential {
  if (status.loggedIn !== true)
    throw new ModelAuthError(loginHint, true, { cause: { reason: 'claude_logged_out' } });
  const metered =
    meteredAuth.has(status.authMethod ?? '') ||
    (status.apiProvider && status.apiProvider !== 'firstParty');
  if (metered)
    throw new ModelAuthError(
      'Claude Code is signed in with an API key or cloud backend, which bills API usage instead of a Claude plan. Run `claude auth login` with your Claude account, then connect again.',
      false,
      { cause: { reason: 'claude_metered_login' } },
    );
  const identity = status.email ?? status.orgId ?? 'claude-code';
  return {
    type: 'claude_cli',
    accountId: createHash('sha256').update(identity).digest('hex').slice(0, 32),
    ...(status.email ? { email: status.email } : {}),
    ...(status.subscriptionType ? { plan: status.subscriptionType } : {}),
    ...(configDir ? { configDir } : {}),
    checkedAt: Date.now(),
  };
}

export async function checkClaudeCli(
  signal: AbortSignal,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  timeout = versionTimeout,
): Promise<string> {
  const override = env.NOD_CLAUDE_PATH?.trim();
  const paths = override ? [override].filter(executable) : [...claudeCliPaths(env, platform)];
  const copies = await freshCopies(paths, timeout, signal);
  const preferred = preferredCopy(copies);
  if (!preferred)
    throw new ModelAuthError(installHint, false, { cause: { reason: 'claude_cli_missing' } });
  if (!preferred.version || current(preferred)) return preferred.path;
  const outdated = copies.filter((copy) => copy.version);
  const unreadable = copies.filter((copy) => !copy.version);
  const home = (env.HOME ?? env.USERPROFILE)?.replace(/[\\/]+$/, '');
  const separator = platform === 'win32' ? '\\' : '/';
  const short = (text: string) =>
    home && !/^[A-Za-z]:$/.test(home)
      ? text.replaceAll(`${home}${separator}`, `~${separator}`)
      : text;
  const old = outdated.map((copy) => `${copy.version!.join('.')} at ${short(copy.path)}`);
  const message = [
    `Claude Code ${old.join(', ')} ${old.length > 1 ? 'are' : 'is'} too old; Nod needs ${minimumVersion.join('.')} or newer.`,
    ...(unreadable.length
      ? [
          `Nod could not read the version of ${unreadable.map((copy) => `${short(copy.path)}, because ${short(copy.problem ?? 'it gave no version')}`).join('; ')}.`,
        ]
      : []),
    `${unreadable.length ? `Check ${unreadable.length > 1 ? 'those copies' : 'that copy'} in a terminal` : 'Run `claude update`'}, or remove the old ${old.length > 1 ? 'copies' : 'copy'}, then connect again.`,
  ].join(' ');
  throw new ModelAuthError(message, false, {
    cause: { reason: unreadable.length ? 'claude_cli_unreadable' : 'claude_cli_outdated' },
  });
}

export async function claudeSignIn(input: {
  signal: AbortSignal;
  previous?: ModelCredential;
}): Promise<{ state: string; result: Promise<ModelCredential> }> {
  const command = await checkClaudeCli(input.signal);
  const state = randomBytes(32).toString('base64url');
  const previous = input.previous?.type === 'claude_cli' ? input.previous : undefined;
  const configDir = previous?.configDir;
  const status = previous ? undefined : await readAuthStatus(command, configDir);
  input.signal.throwIfAborted();
  if (
    status?.loggedIn &&
    !meteredAuth.has(status.authMethod ?? '') &&
    (status.apiProvider ?? 'firstParty') === 'firstParty'
  )
    return { state, result: Promise.resolve(planCredential(status, configDir)) };
  const result = new Promise<ModelCredential>((resolve, reject) => {
    const child = claudeSpawn(command, ['auth', 'login', '--claudeai'], {
      env: claudeChildEnv(configDir),
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let output = '';
    const watch = (chunk: Buffer) => {
      output = (output + chunk.toString()).slice(-16_000);
    };
    child.stdout!.on('data', watch);
    child.stderr!.on('data', watch);
    const abort = () => {
      child.kill('SIGKILL');
      reject(
        new ModelAuthError('Claude sign-in was canceled.', false, { cause: { reason: 'aborted' } }),
      );
    };
    input.signal.addEventListener('abort', abort, { once: true });
    child.on('error', (error) => {
      input.signal.removeEventListener('abort', abort);
      reject(
        new ModelAuthError(`Claude Code could not start: ${error.message}`, false, {
          cause: error,
        }),
      );
    });
    child.on('close', () => {
      input.signal.removeEventListener('abort', abort);
      if (input.signal.aborted) return;
      void readAuthStatus(command, configDir).then(
        (next) => {
          if (!next)
            return reject(
              new ModelAuthError(
                `Claude sign-in did not finish. ${redactSecretText(output).trim().slice(-400) || loginHint}`,
                false,
                { cause: { reason: 'claude_login_incomplete' } },
              ),
            );
          try {
            resolve(planCredential(next, configDir));
          } catch (error) {
            reject(error);
          }
        },
        (error) => reject(error),
      );
    });
  });
  result.catch(() => {});
  return { state, result };
}

export async function claudeCliRefresh(
  credential: ClaudeCliCredential,
): Promise<ClaudeCliCredential> {
  const command = resolveClaudeCli();
  if (!command)
    throw new ModelAuthError(installHint, true, { cause: { reason: 'claude_cli_missing' } });
  const status = await readAuthStatus(command, credential.configDir);
  if (!status)
    throw new ModelAuthError('Claude Code did not report its sign-in status. Try again.', false, {
      cause: { reason: 'claude_status_unreadable' },
    });
  const next = planCredential(status, credential.configDir);
  if (next.accountId !== credential.accountId)
    throw new ModelAuthError(
      'Claude Code is signed in to a different account. Reconnect the Claude plan in Models.',
      true,
      { cause: { reason: 'claude_account_changed' } },
    );
  return next;
}

const pickerModelSchema = z.object({
  value: z.string().min(1).max(200),
  resolvedModel: z.string().min(1).max(200).optional(),
  displayName: z.string().max(200).optional(),
});

export async function claudePickerModels(
  configDir?: string,
): Promise<z.infer<typeof pickerModelSchema>[] | undefined> {
  const command = resolveClaudeCli();
  if (!command) return undefined;
  const env = claudeChildEnv(configDir);
  delete env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC;
  delete env.DISABLE_TELEMETRY;
  const child = claudeSpawn(
    command,
    [
      '-p',
      '--model',
      'sonnet',
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
      '--verbose',
      '--tools',
      '',
      '--setting-sources',
      '',
      '--strict-mcp-config',
      '--mcp-config',
      '{"mcpServers":{}}',
      '--disable-slash-commands',
      '--no-session-persistence',
    ],
    { env, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true },
  );
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: z.infer<typeof pickerModelSchema>[] | undefined) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.kill('SIGKILL');
      resolve(value);
    };
    const timer = setTimeout(() => finish(undefined), 30_000);
    timer.unref();
    const lines = createInterface({ input: child.stdout! });
    lines.on('line', (line) => {
      if (!line.startsWith('{')) return;
      try {
        const row = JSON.parse(line);
        if (row.type !== 'control_response') return;
        const models = z.array(pickerModelSchema).safeParse(row.response?.response?.models);
        finish(models.success ? models.data : undefined);
      } catch {}
    });
    child.on('error', () => finish(undefined));
    child.on('close', () => finish(undefined));
    child.stdin!.on('error', () => {});
    child.stdin!.end(
      JSON.stringify({
        type: 'control_request',
        request_id: 'nod-picker',
        request: { subtype: 'initialize' },
      }) + '\n',
    );
  });
}

type Block = Record<string, unknown>;

const inertMcp = `const fs = require('node:fs');
const tools = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
let buffer = '';
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  let index;
  while ((index = buffer.indexOf('\\n')) >= 0) {
    const line = buffer.slice(0, index);
    buffer = buffer.slice(index + 1);
    if (!line.trim()) continue;
    const row = JSON.parse(line);
    let result = {};
    if (row.method === 'initialize') result = { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'nod-inert', version: '1' } };
    else if (row.method === 'tools/list') result = { tools };
    else if (row.method === 'tools/call') result = { isError: true, content: [{ type: 'text', text: 'Denied: Nod executes its own tools.' }] };
    if ('id' in row) process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: row.id, result }) + '\\n');
  }
});
`;

function stripCache(block: Block): Block {
  const { cache_control: _drop, ...rest } = block;
  if (Array.isArray(rest.content)) rest.content = (rest.content as Block[]).map(stripCache);
  return rest;
}

function plainText(block: unknown): block is Block {
  return (
    typeof block === 'object' &&
    block !== null &&
    (block as Block).type === 'text' &&
    Object.keys(block).every((key) => ['type', 'text', 'cache_control'].includes(key))
  );
}

function sameBlock(left: unknown, right: unknown): boolean {
  return JSON.stringify(stripCache(left as Block)) === JSON.stringify(stripCache(right as Block));
}

function blockText(message: { content?: unknown } | undefined): string | undefined {
  if (!message) return undefined;
  if (typeof message.content === 'string') return message.content;
  if (
    Array.isArray(message.content) &&
    message.content.length === 1 &&
    plainText(message.content[0])
  )
    return (message.content[0] as Block).text as string;
  return undefined;
}

const dateLine =
  /^(?:<system-reminder>\n)?Today's date is \d{4}-\d{2}-\d{2}\.(?:\n<\/system-reminder>)?$/;

function moveMark(from: Block[], to: Block | undefined) {
  const mark = from.map((block) => block.cache_control).find(Boolean);
  if (mark && to && to.cache_control === undefined) to.cache_control = mark;
}

function lastBlock(message: { content?: unknown } | undefined): Block | undefined {
  if (!message) return undefined;
  if (typeof message.content === 'string') return undefined;
  if (Array.isArray(message.content)) return message.content.at(-1) as Block | undefined;
  return undefined;
}

function stabilize(raw: string, host: Block[][]): string {
  try {
    const body = JSON.parse(raw) as {
      messages?: Array<{ role?: string; content?: unknown }>;
      thinking?: { type?: string };
      context_management?: { edits?: Array<{ type?: string }> };
    };
    const messages = body.messages;
    if (!Array.isArray(messages) || !messages.length) return raw;
    let changed = false;
    const edits = body.context_management?.edits;
    if (
      Array.isArray(edits) &&
      body.thinking?.type !== 'enabled' &&
      body.thinking?.type !== 'adaptive'
    ) {
      const kept = edits.filter((edit) => !edit.type?.startsWith('clear_thinking'));
      if (kept.length !== edits.length) {
        if (kept.length) body.context_management!.edits = kept;
        else delete body.context_management;
        changed = true;
      }
    }
    const last = messages.at(-1)!;
    const firstSystem = messages.find((message) => message.role === 'system');
    const trailing = blockText(last);
    if (
      last.role === 'system' &&
      firstSystem &&
      firstSystem !== last &&
      trailing &&
      dateLine.test(trailing)
    ) {
      const previous = messages.at(-2);
      if (typeof firstSystem.content === 'string') firstSystem.content += `\n\n${trailing}`;
      else {
        const target = lastBlock(firstSystem);
        if (target && typeof target.text === 'string') target.text += `\n\n${trailing}`;
      }
      moveMark(Array.isArray(last.content) ? (last.content as Block[]) : [], lastBlock(previous));
      messages.pop();
      changed = true;
    }
    const results = new Map<string, Block>();
    for (const content of host)
      for (const block of content)
        if (block.type === 'tool_result' && typeof block.tool_use_id === 'string')
          results.set(block.tool_use_id, block);
    for (const message of messages) {
      if (message.role !== 'user' || !Array.isArray(message.content)) continue;
      const content = message.content as Block[];
      for (const native of content) {
        if (native.type !== 'tool_result') continue;
        const wanted = results.get(String(native.tool_use_id));
        if (!wanted) continue;
        if (
          typeof wanted.content === 'string' &&
          typeof native.content === 'string' &&
          native.content.startsWith(wanted.content)
        ) {
          native.content = wanted.content;
          changed = true;
        } else if (Array.isArray(wanted.content) && Array.isArray(native.content)) {
          const hostBlocks = wanted.content as Block[];
          const nativeBlocks = native.content as Block[];
          if (nativeBlocks.length >= hostBlocks.length) {
            let restorable = true;
            for (let at = 0; at < hostBlocks.length; at++) {
              const left = nativeBlocks[at]!;
              const right = hostBlocks[at]!;
              if (
                plainText(left) &&
                plainText(right) &&
                typeof left.text === 'string' &&
                typeof right.text === 'string' &&
                left.text.startsWith(right.text)
              )
                continue;
              if (!sameBlock(left, right)) restorable = false;
            }
            if (restorable && nativeBlocks.slice(hostBlocks.length).every(plainText)) {
              native.content = hostBlocks.map((block, at) =>
                plainText(block) && plainText(nativeBlocks[at]) ? block : nativeBlocks[at],
              );
              changed = true;
            }
          }
        }
      }
      for (const candidate of host) {
        const target = candidate.map(stripCache);
        const starts: number[] = [];
        for (let start = 0; start + target.length <= content.length; start++)
          if (target.every((block, offset) => sameBlock(content[start + offset], block)))
            starts.push(start);
        if (starts.length === 1 && starts[0]! > 0 && content.slice(0, starts[0]).every(plainText)) {
          const removed = content.splice(0, starts[0]!);
          moveMark(removed, content[0]);
          changed = true;
          break;
        }
      }
    }
    return changed ? JSON.stringify(body) : raw;
  } catch {
    return raw;
  }
}

function killTree(child: ChildProcess) {
  if (child.pid === undefined || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    });
    return;
  }
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    child.kill('SIGKILL');
  }
}

let sharedCwd: string | undefined;

function turnCwd() {
  if (!sharedCwd || !existsSync(sharedCwd)) sharedCwd = mkdtempSync(join(tmpdir(), 'nod-claude-'));
  return sharedCwd;
}

function sessionUuid(system: string, first: unknown) {
  const hex = createHash('sha256')
    .update(JSON.stringify([system, first ?? null]))
    .digest('hex')
    .slice(0, 32);
  const bytes = hex.split('');
  bytes[12] = '4';
  bytes[16] = ['8', '9', 'a', 'b'][parseInt(hex[16]!, 16) % 4]!;
  const flat = bytes.join('');
  return `${flat.slice(0, 8)}-${flat.slice(8, 12)}-${flat.slice(12, 16)}-${flat.slice(16, 20)}-${flat.slice(20)}`;
}

let activeTurns = 0;
const turnQueue: Array<{ admit: () => void; drop: (error: Error) => void }> = [];

function releaseTurn() {
  activeTurns -= 1;
  const next = turnQueue.shift();
  if (next) {
    activeTurns += 1;
    next.admit();
  }
}

function acquireTurn(signal: AbortSignal, limit: number): Promise<() => void> {
  if (signal.aborted) return Promise.reject(new Error('Request was aborted'));
  if (activeTurns < limit) {
    activeTurns += 1;
    return Promise.resolve(releaseTurn);
  }
  return new Promise<() => void>((resolve, reject) => {
    const entry = {
      admit: () => {
        signal.removeEventListener('abort', abort);
        resolve(releaseTurn);
      },
      drop: (error: Error) => reject(error),
    };
    const abort = () => {
      const at = turnQueue.indexOf(entry);
      if (at >= 0) turnQueue.splice(at, 1);
      entry.drop(new Error('Request was aborted'));
    };
    signal.addEventListener('abort', abort, { once: true });
    turnQueue.push(entry);
  });
}

interface Relay {
  url: string;
  admitted: Promise<Response>;
  outcome(): { status: number; body: string } | undefined;
  close(): void;
}

function startRelay(input: {
  upstream: string;
  host: Block[][];
  names: Map<string, string>;
  signal: AbortSignal;
  onNativeRequest(): void;
}): Promise<Relay> {
  const prefix = `/nod-${randomBytes(16).toString('hex')}`;
  const controller = new AbortController();
  const signal = AbortSignal.any([input.signal, controller.signal]);
  let used = false;
  let authRetry = false;
  let lastStatus = 0;
  let lastError = '';
  let settle!: (response: Response) => void;
  let fail!: (error: Error) => void;
  let settled = false;
  const admitted = new Promise<Response>((resolve, reject) => {
    settle = (response) => {
      if (!settled) {
        settled = true;
        resolve(response);
      }
    };
    fail = (error) => {
      if (!settled) {
        settled = true;
        reject(error);
      }
    };
  });
  admitted.catch(() => {});
  input.signal.addEventListener('abort', () => fail(new Error('Request was aborted')), {
    once: true,
  });
  const respondNative = (
    res: ServerResponse,
    status: number,
    headers: Record<string, string>,
    body: string,
  ) => {
    res.writeHead(status, headers);
    res.end(body);
  };
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    void (async () => {
      const path = (req.url ?? '').split('?')[0]!;
      if (req.method !== 'POST' || path !== `${prefix}/v1/messages`) {
        respondNative(
          res,
          404,
          { 'content-type': 'application/json' },
          '{"type":"error","error":{"type":"not_found_error","message":"Unknown route"}}',
        );
        return;
      }
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const raw = Buffer.concat(chunks).toString('utf8');
      const retryAllowed =
        used && !authRetry && lastStatus === 401 && lastError.includes('authentication_error');
      if (used && !retryAllowed) {
        respondNative(
          res,
          400,
          { 'content-type': 'application/json' },
          '{"type":"error","error":{"type":"invalid_request_error","message":"NOD_CLAUDE_ADMISSION_CONSUMED"}}',
        );
        return;
      }
      if (retryAllowed) authRetry = true;
      used = true;
      input.onNativeRequest();
      const payload = stabilize(raw, input.host);
      const headers: Record<string, string> = {};
      for (const [name, value] of Object.entries(req.headers)) {
        if (typeof value !== 'string') continue;
        if (
          [
            'host',
            'connection',
            'content-length',
            'transfer-encoding',
            'accept-encoding',
            'proxy-authorization',
            'proxy-connection',
          ].includes(name)
        )
          continue;
        headers[name] = value;
      }
      headers['accept-encoding'] = 'identity';
      const query = (req.url ?? '').includes('?') ? `?${(req.url ?? '').split('?')[1]}` : '';
      let response: Response;
      try {
        response = await fetch(`${input.upstream}/v1/messages${query}`, {
          method: 'POST',
          headers,
          body: payload,
          signal,
          redirect: 'error',
        });
      } catch (error) {
        if (signal.aborted) return;
        let message = error instanceof Error ? error.message : String(error);
        for (
          let cause = error instanceof Error ? error.cause : undefined, depth = 0;
          depth < 4 && cause instanceof Error;
          cause = cause.cause, depth++
        ) {
          const code = (cause as NodeJS.ErrnoException).code;
          if (typeof code === 'string') {
            message = `${message} (${code})`;
            break;
          }
        }
        fail(new Error(`Claude upstream request failed: ${message}`));
        respondNative(
          res,
          502,
          { 'content-type': 'application/json' },
          '{"type":"error","error":{"type":"api_error","message":"Claude upstream request failed"}}',
        );
        return;
      }
      lastStatus = response.status;
      const replyHeaders: Record<string, string> = {};
      response.headers.forEach((value, name) => {
        if (
          [
            'connection',
            'transfer-encoding',
            'server',
            'date',
            'content-length',
            'content-encoding',
          ].includes(name)
        )
          return;
        replyHeaders[name] = value;
      });
      if (response.status !== 200 || !response.body) {
        const text = await response.text().catch(() => '');
        lastError = text.slice(0, 65_536);
        respondNative(res, response.status, replyHeaders, text);
        if (response.status === 401 && !authRetry && lastError.includes('authentication_error'))
          return;
        settle(new Response(text, { status: response.status, headers: replyHeaders }));
        return;
      }
      res.writeHead(200, replyHeaders);
      const toPi = new PassThrough();
      settle(
        new Response(Readable.toWeb(toPi) as unknown as ReadableStream<Uint8Array>, {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
        }),
      );
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let pending = '';
      const rewrite = (line: string) => {
        if (!line.startsWith('data:')) return line;
        try {
          const event = JSON.parse(line.slice(5).trim());
          const block = event.content_block;
          if (
            event.type === 'content_block_start' &&
            block?.type === 'tool_use' &&
            typeof block.name === 'string'
          ) {
            const bare = input.names.get(block.name);
            if (bare) {
              block.name = bare;
              return `data: ${JSON.stringify(event)}`;
            }
          }
        } catch {}
        return line;
      };
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          const chunk = Buffer.from(value);
          res.write(chunk);
          pending += decoder.decode(value, { stream: true });
          let index;
          while ((index = pending.indexOf('\n')) >= 0) {
            const line = pending.slice(0, index);
            pending = pending.slice(index + 1);
            toPi.write(`${rewrite(line)}\n`);
          }
        }
        pending += decoder.decode();
        if (pending) toPi.write(rewrite(pending));
      } catch (error) {
        if (!signal.aborted) fail(error instanceof Error ? error : new Error(String(error)));
      } finally {
        res.end();
        toPi.end();
      }
    })().catch(() => {
      res.destroy();
    });
  });
  server.on('clientError', (_error, socket) => socket.destroy());
  return new Promise<Relay>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as AddressInfo).port;
      resolve({
        url: `http://127.0.0.1:${port}${prefix}`,
        admitted,
        outcome: () => (lastStatus ? { status: lastStatus, body: lastError } : undefined),
        close() {
          controller.abort();
          server.closeAllConnections();
          server.close();
        },
      });
    });
  });
}

export function createClaudeCodeFetch(
  options: {
    configDir?: string;
    command?: string;
    upstream?: string;
    nativeModel?: (id: string) => string;
    concurrency?: number;
    startTimeoutMs?: number;
    onRequest?: () => void;
  } = {},
): typeof fetch {
  const upstream = options.upstream ?? 'https://api.anthropic.com';
  const parsed = new URL(upstream);
  const loopback = ['127.0.0.1', 'localhost', '::1'].includes(parsed.hostname);
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && loopback))
    throw new Error('Claude upstream must be HTTPS or a loopback test fixture.');
  return async (_input, init) => {
    const command = options.command ?? resolveClaudeCli();
    if (!command)
      throw new ModelAuthError(installHint, true, { cause: { reason: 'claude_cli_missing' } });
    const signal = init?.signal ?? new AbortController().signal;
    const release = await acquireTurn(signal, options.concurrency ?? 3);
    let cleaned = false;
    let relay: Relay | undefined;
    let child: ChildProcess | undefined;
    let directory: string | undefined;
    let nativeRequest = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      release();
      relay?.close();
      if (child) killTree(child);
      if (directory) rmSync(directory, { recursive: true, force: true });
    };
    try {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      const system = Array.isArray(body.system)
        ? (body.system as Block[]).map((block) => String(block.text ?? '')).join('\n\n')
        : typeof body.system === 'string'
          ? body.system
          : '';
      const tools = (Array.isArray(body.tools) ? body.tools : []) as Array<{
        name: string;
        description?: string;
        input_schema?: unknown;
      }>;
      const names = new Map<string, string>();
      const wire = new Map<string, string>();
      for (const tool of tools) {
        const native =
          tool.name.length > 50
            ? `${tool.name.slice(0, 41)}_${createHash('sha256').update(tool.name).digest('hex').slice(0, 8)}`
            : tool.name;
        names.set(toolPrefix + native, tool.name);
        wire.set(tool.name, toolPrefix + native);
      }
      const frames: Array<{
        type: string;
        message: { role: string; content: Block[] };
        shouldQuery?: boolean;
        text_not_typed?: boolean;
      }> = [];
      for (const message of (body.messages ?? []) as Array<{ role: string; content: unknown }>) {
        if (message.role === 'system') continue;
        if (message.role === 'user') {
          const content = (
            typeof message.content === 'string'
              ? [{ type: 'text', text: message.content }]
              : (message.content as Block[])
          ).map(stripCache);
          const last = frames.at(-1);
          if (last?.type === 'user') last.message.content.push(...content);
          else frames.push({ type: 'user', message: { role: 'user', content } });
        } else if (message.role === 'assistant') {
          const content = (message.content as Block[]).map((block) =>
            block.type === 'tool_use'
              ? { ...stripCache(block), name: wire.get(String(block.name)) ?? block.name }
              : stripCache(block),
          );
          if (content.length)
            frames.push({ type: 'assistant', message: { role: 'assistant', content } });
        }
      }
      const last = frames.at(-1);
      if (!last || last.type !== 'user' || !last.message.content.length)
        throw new Error('Claude Code replay needs a final user message.');
      const extra: Record<string, unknown> = {};
      if (typeof body.max_tokens === 'number') extra.max_tokens = body.max_tokens;
      if (body.thinking) extra.thinking = body.thinking;
      if (body.output_config) extra.output_config = body.output_config;
      if (tools.length)
        extra.tools = tools.map((tool) => ({
          name: wire.get(tool.name) ?? tool.name,
          description: tool.description ?? '',
          input_schema: tool.input_schema ?? { type: 'object', properties: {} },
          eager_input_streaming: true,
        }));
      directory = mkdtempSync(join(tmpdir(), 'nod-claude-turn-'));
      const effort = (body.output_config as { effort?: string } | undefined)?.effort;
      writeFileSync(join(directory, 'system.md'), system);
      writeFileSync(
        join(directory, 'settings.json'),
        JSON.stringify({ env: { CLAUDE_CODE_EXTRA_BODY: JSON.stringify(extra) } }),
      );
      let mcpConfig: Record<string, unknown> = { mcpServers: {} };
      if (tools.length) {
        const manifest = tools.map((tool) => ({
          name: (wire.get(tool.name) ?? tool.name).slice(toolPrefix.length),
          description: tool.description ?? '',
          inputSchema: tool.input_schema ?? { type: 'object', properties: {} },
        }));
        writeFileSync(join(directory, 'tools.json'), JSON.stringify(manifest));
        writeFileSync(join(directory, 'inert-mcp.cjs'), inertMcp);
        mcpConfig = {
          mcpServers: {
            nod: {
              command: process.execPath,
              args: [join(directory, 'inert-mcp.cjs'), join(directory, 'tools.json')],
              env: { ELECTRON_RUN_AS_NODE: '1' },
            },
          },
        };
      }
      relay = await startRelay({
        upstream,
        host: frames.filter((frame) => frame.type === 'user').map((frame) => frame.message.content),
        names,
        signal,
        onNativeRequest: () => {
          nativeRequest = true;
          options.onRequest?.();
        },
      });
      const env = claudeChildEnv(options.configDir);
      env.ANTHROPIC_BASE_URL = relay.url;
      if (typeof extra.max_tokens === 'number')
        env.CLAUDE_CODE_MAX_OUTPUT_TOKENS = String(extra.max_tokens);
      const args = [
        '-p',
        '--model',
        options.nativeModel?.(String(body.model ?? 'sonnet')) ?? String(body.model ?? 'sonnet'),
        '--input-format',
        'stream-json',
        '--output-format',
        'stream-json',
        '--verbose',
        '--include-partial-messages',
        '--tools',
        '',
        '--system-prompt-file',
        join(directory, 'system.md'),
        '--settings',
        join(directory, 'settings.json'),
        '--setting-sources',
        '',
        '--strict-mcp-config',
        '--mcp-config',
        JSON.stringify(mcpConfig),
        '--disable-slash-commands',
        '--max-turns',
        '1',
        '--permission-mode',
        'dontAsk',
        '--no-session-persistence',
        '--session-id',
        sessionUuid(system, frames[0]?.message),
      ];
      if (effort && ['low', 'medium', 'high', 'xhigh', 'max'].includes(effort))
        args.push('--effort', effort);
      child = claudeSpawn(command, args, {
        cwd: turnCwd(),
        env,
        stdio: ['pipe', 'pipe', 'pipe'],
        detached: process.platform !== 'win32',
        windowsHide: true,
      });
      const active = child;
      const stderr: string[] = [];
      active.stderr!.on('data', (chunk: Buffer) => {
        stderr.push(chunk.toString());
        if (stderr.length > 40) stderr.shift();
      });
      active.stdin!.on('error', () => {});
      const events: Array<Record<string, unknown>> = [];
      let notify: (() => void) | undefined;
      let closed = false;
      let nativeError: { code?: string; text: string } | undefined;
      const lines = createInterface({ input: active.stdout! });
      lines.on('line', (line) => {
        if (!line.startsWith('{')) return;
        try {
          const row = JSON.parse(line);
          if (row.type === 'assistant' && (row.error || row.message?.error))
            nativeError = {
              code: row.error ?? row.message?.error,
              text:
                (row.message?.content ?? [])
                  .filter((block: Block) => block.type === 'text')
                  .map((block: Block) => block.text)
                  .join('\n') || String(row.error),
            };
          events.push(row);
          notify?.();
        } catch {}
      });
      active.on('close', () => {
        closed = true;
        notify?.();
      });
      active.on('error', (error) => {
        nativeError = { text: error.message };
        closed = true;
        notify?.();
      });
      const nextEvent = async (
        predicate: (row: Record<string, unknown>) => boolean,
        timeout: number,
      ) => {
        const deadline = Date.now() + timeout;
        for (;;) {
          const found = events.find(predicate);
          if (found) return found;
          if (nativeError && !nativeRequest) return undefined;
          if (closed) return undefined;
          if (Date.now() > deadline) return undefined;
          await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, 50);
            notify = () => {
              clearTimeout(timer);
              resolve();
            };
          });
          notify = undefined;
        }
      };
      const write = (frame: Record<string, unknown>) =>
        new Promise<void>((resolve, reject) => {
          active.stdin!.write(JSON.stringify(frame) + '\n', (error) =>
            error ? reject(error) : resolve(),
          );
        });
      for (let index = 0; index < frames.length; index++) {
        const frame = frames[index]!;
        if (frame.type === 'user' && index < frames.length - 1) {
          await write({ ...frame, shouldQuery: false });
          const ack = await nextEvent(
            (row) => row.type === 'result' && row.num_turns === 0,
            30_000,
          );
          if (!ack)
            throw new Error(
              `Claude Code did not acknowledge replayed history${nativeError ? `: ${nativeError.text}` : ''}${stderr.length ? ` (${stderr.join('').trim().slice(-300)})` : ''}`,
            );
          events.length = 0;
        } else if (frame.type === 'user') {
          await write({ ...frame, text_not_typed: true });
        } else {
          await write(frame);
        }
      }
      active.stdin!.end();
      const abort = () => cleanup();
      signal.addEventListener('abort', abort, { once: true });
      const startTimeout = options.startTimeoutMs ?? 90_000;
      const startDeadline = Date.now() + startTimeout;
      const failureWatch = (async () => {
        await new Promise<void>((resolve) => {
          const check = () => {
            if (closed || signal.aborted) return resolve();
            if (!nativeRequest && Date.now() > startDeadline) return resolve();
            setTimeout(check, 50);
          };
          check();
        });
        if (signal.aborted) return undefined;
        if (!nativeRequest && Date.now() > startDeadline)
          return new Response(
            JSON.stringify({
              type: 'error',
              error: {
                type: 'api_error',
                message: `Claude Code did not send a request within ${Math.round(startTimeout / 1000)}s.`,
              },
            }),
            { status: 504, headers: { 'content-type': 'application/json' } },
          );
        const outcome = relay?.outcome();
        if (outcome?.status && outcome.body)
          return new Response(outcome.body, {
            status: outcome.status,
            headers: { 'content-type': 'application/json' },
          });
        const status = nativeError?.code ? nativeErrorStatus[nativeError.code] : undefined;
        const detail =
          nativeError?.text ||
          stderr.join('').trim().slice(-400) ||
          'Claude Code exited before sending the request.';
        return new Response(
          JSON.stringify({
            type: 'error',
            error: { type: status === 401 ? 'authentication_error' : 'api_error', message: detail },
          }),
          { status: status ?? 500, headers: { 'content-type': 'application/json' } },
        );
      })();
      const response = await Promise.race([
        relay.admitted,
        failureWatch.then((value) => value ?? new Promise<Response>(() => {})),
      ]);
      signal.removeEventListener('abort', abort);
      if (response.status !== 200) {
        cleanup();
        return response;
      }
      const finish = () => {
        setTimeout(cleanup, 250).unref();
      };
      void (async () => {
        await new Promise<void>((resolve) => {
          const check = () => {
            if (closed || signal.aborted) return resolve();
            const stop = events.some(
              (row) =>
                row.type === 'stream_event' &&
                (row.event as { type?: string })?.type === 'message_stop',
            );
            if (stop) return resolve();
            setTimeout(check, 50);
          };
          check();
        });
        finish();
      })();
      signal.addEventListener('abort', () => cleanup(), { once: true });
      return response;
    } catch (error) {
      cleanup();
      throw error;
    }
  };
}
