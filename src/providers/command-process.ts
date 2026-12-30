import type { Readable, Writable } from 'node:stream';
import { redactSecretText } from '../shared/secret-text.ts';

export interface CommandProcess {
  stdin: Writable;
  stdout: Readable;
  stderr: Readable;
  on(event: 'error', listener: (error: Error) => void): this;
  on(event: 'close', listener: (code: number | null, signal?: NodeJS.Signals | null) => void): this;
  kill(signal?: NodeJS.Signals): boolean;
}

export function readToolText(chunk: Buffer | string) {
  const bytes = Buffer.from(chunk as string);
  return bytes.toString(bytes.includes(0) ? 'utf16le' : 'utf8');
}

export function excerpt(text: string, tail = false) {
  const line = redactSecretText(text)
    .replace(/[\s\p{Cc}]+/gu, ' ')
    .trim();
  if (line.length <= 300) return line;
  return tail ? `…${line.slice(-299)}` : `${line.slice(0, 299)}…`;
}
