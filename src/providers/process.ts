import { spawn } from 'node:child_process';

export interface ProcessOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  input?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  maxBytes?: number;
}

export class RuntimeTimeLimitError extends Error {
  constructor() {
    super('Runtime command exceeded its time limit.');
  }
}

export class RuntimeOutputLimitError extends Error {
  constructor() {
    super('Runtime command output exceeded its size limit.');
  }
}

export function serviceEnvironment(): NodeJS.ProcessEnv {
  return Object.fromEntries(
    [
      'PATH',
      'TMPDIR',
      'LANG',
      'DOCKER_HOST',
      'DOCKER_CONTEXT',
      'DOCKER_CONFIG',
      'SYSTEMROOT',
      'USERPROFILE',
      'LOCALAPPDATA',
      'TEMP',
      'TMP',
      'NOD_WSL_DISTRIBUTION',
    ].flatMap((key) => (process.env[key] ? [[key, process.env[key]]] : [])),
  );
}

export function runProcess(
  command: string,
  args: string[],
  options: ProcessOptions = {},
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  options.signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env ?? serviceEnvironment(),
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: false,
    });
    const chunks: Buffer[] = [];
    const errors: Buffer[] = [];
    let receivedBytes = 0;
    let stopped = false;
    let overflowed = false;
    const stop = () => {
      stopped = true;
      child.kill('SIGKILL');
    };
    const recordChunk = (target: Buffer[], chunk: Buffer) => {
      if (overflowed) return;
      receivedBytes += chunk.length;
      if (options.maxBytes !== undefined && receivedBytes > options.maxBytes) {
        overflowed = true;
        child.kill('SIGKILL');
        return;
      }
      target.push(chunk);
    };
    const timer = options.timeoutMs === undefined ? undefined : setTimeout(stop, options.timeoutMs);
    options.signal?.addEventListener('abort', stop, { once: true });
    child.stdout.on('data', (chunk: Buffer) => recordChunk(chunks, chunk));
    child.stderr.on('data', (chunk: Buffer) => recordChunk(errors, chunk));
    child.on('error', ({ code = 'unknown' }: NodeJS.ErrnoException) => {
      const error = new Error(`A program Nod needs could not start (${code}).`);
      reject(Object.assign(error, { code, syscall: 'spawn' }));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', stop);
      if (options.signal?.aborted) return reject(new Error('Task cancelled.'));
      if (overflowed) return reject(new RuntimeOutputLimitError());
      if (stopped) return reject(new RuntimeTimeLimitError());
      resolve({
        stdout: Buffer.concat(chunks).toString('utf8'),
        stderr: Buffer.concat(errors).toString('utf8'),
        exitCode: code ?? 1,
      });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(options.input);
  });
}
