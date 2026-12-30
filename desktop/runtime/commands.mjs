import { spawn } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { startupCommand } from '../../src/shared/startup-feedback-facts.mjs';

function commandText(chunks) {
  const bytes = Buffer.concat(chunks);
  if (!bytes.includes(0)) return bytes.toString('utf8').replaceAll('\uFEFF', '');
  const end = bytes.lastIndexOf('\n\0');
  const split = end < 0 || bytes.includes(0, end + 2) ? bytes.length : end + 2;
  return (bytes.toString('utf16le', 0, split) + bytes.toString('utf8', split)).replaceAll(
    '\uFEFF',
    '',
  );
}

export function execute(command, args, { env, signal, timeout = 120_000, input, expect } = {}) {
  signal?.throwIfAborted();
  return new Promise((resolveRun, reject) => {
    let output = '';
    let spawnError;
    const failure = (message, facts) =>
      Object.assign(new Error(message), facts, {
        command: startupCommand(command, ...args),
        details: [spawnError?.stack, output].filter(Boolean).join('\n'),
      });
    const notLaunched = () =>
      failure(`Nod could not launch its bundled runtime (${spawnError.code || 'unknown'}).`, {
        errno: spawnError.code,
        syscall: spawnError.syscall,
      });
    let child;
    try {
      child = spawn(command, args, {
        env,
        stdio: ['pipe', 'pipe', 'pipe'],
        shell: false,
        windowsHide: true,
      });
    } catch (error) {
      spawnError = error;
      return reject(notLaunched());
    }
    const stdout = [];
    const tails = { stdout: { chunks: [], bytes: 0 }, stderr: { chunks: [], bytes: 0 } };
    let stdoutBytes = 0;
    let timedOut = false;
    let killTimer;
    const stop = () => {
      child.kill('SIGTERM');
      killTimer ??= setTimeout(() => {
        child.kill('SIGKILL');
        child.stdin.destroy();
        child.stdout.destroy();
        child.stderr.destroy();
      }, 5000);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, timeout);
    let stalled = false;
    let waiting =
      expect &&
      setTimeout(() => {
        stalled = true;
        stop();
      }, expect.within);
    const watch = () => {
      if (
        waiting &&
        [tails.stdout, tails.stderr].some(({ chunks }) => expect.output.test(commandText(chunks)))
      )
        waiting = clearTimeout(waiting);
    };
    const keep = (tail, chunk) => {
      tail.chunks.push(chunk);
      tail.bytes += chunk.length;
      while (tail.bytes - tail.chunks[0].length > 128 * 1024) {
        const dropped = tail.chunks.shift().length;
        tail.bytes -= dropped;
        if (dropped % 2) {
          tail.chunks[0] = tail.chunks[0].subarray(1);
          tail.bytes -= 1;
        }
      }
    };
    child.stdout.on('data', (chunk) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes <= 8 * 1024 * 1024) stdout.push(chunk);
      keep(tails.stdout, chunk);
      watch();
    });
    child.stderr.on('data', (chunk) => {
      keep(tails.stderr, chunk);
      watch();
    });
    child.on('error', (error) => {
      spawnError = error;
    });
    signal?.addEventListener('abort', stop, { once: true });
    child.stdin.on('error', () => {});
    if (input?.pipe)
      pipeline(input, child.stdin).catch((error) => {
        spawnError ??= error;
        stop();
      });
    else child.stdin.end(input);
    child.on('close', (code) => {
      clearTimeout(timer);
      clearTimeout(waiting);
      clearTimeout(killTimer);
      signal?.removeEventListener('abort', stop);
      if (signal?.aborted) return reject(new Error('Nod setup was cancelled.'));
      output = [commandText(tails.stdout.chunks), commandText(tails.stderr.chunks)]
        .map((text) => text.trim())
        .filter(Boolean)
        .join('\n');
      if (stalled) return reject(failure(expect.message, { code: expect.code }));
      if (timedOut)
        return reject(
          failure('Nod runtime setup took too long. Please retry.', { name: 'TimeoutError' }),
        );
      if (spawnError && !(code > 0)) return reject(notLaunched());
      if (code !== 0) {
        const detail = output.replace(/\s+/g, ' ');
        return reject(
          failure(
            `Nod runtime command failed (${code})${
              detail ? `: ${detail.length > 300 ? '…' : ''}${detail.slice(-300)}` : '.'
            }`,
            { exitCode: code },
          ),
        );
      }
      if (stdoutBytes > 8 * 1024 * 1024)
        return reject(failure('Nod runtime command produced too much output.'));
      resolveRun(commandText(stdout).trim());
    });
  });
}
