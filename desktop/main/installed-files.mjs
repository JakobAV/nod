import { createHash } from 'node:crypto';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const list = 'resources/files.json';
const blockedCodes = ['EPERM', 'EACCES', 'EBUSY', 'UNKNOWN'];
const names = (files) =>
  `${files
    .slice(0, 3)
    .map((file) => file.split('/').at(-1))
    .join(', ')}${files.length > 3 ? ` and ${files.length - 3} more` : ''}`;

async function inBatches(items, run) {
  const results = [];
  for (let index = 0; index < items.length; index += 8)
    results.push(...(await Promise.all(items.slice(index, index + 8).map(run))));
  return results;
}

const fileHash = async (path) =>
  createHash('sha256')
    .update(await readFile(path))
    .digest('hex');

export async function installedFiles(directory) {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  const files = entries
    .filter(
      (entry) => entry.isFile() && !/^(?:license|notice|readme)|\.(?:md|txt)$/i.test(entry.name),
    )
    .map((entry) => relative(directory, join(entry.parentPath, entry.name)).replaceAll('\\', '/'));
  return Object.fromEntries(
    await inBatches(files, async (file) => [file, await fileHash(join(directory, file))]),
  );
}

let reading;

async function damagedFiles(directory, saved) {
  const files = Object.entries(saved);
  const missing = await inBatches(files, ([file]) =>
    stat(join(directory, file)).then(
      () => undefined,
      ({ code }) => (['ENOENT', 'ENOTDIR'].includes(code) ? file : undefined),
    ),
  );
  if (missing.some(Boolean)) return missing.filter(Boolean);
  reading ??= inBatches(files, async ([file, expected]) => {
    const found = await fileHash(join(directory, file)).catch(() => expected);
    return found === expected ? undefined : file;
  });
  const changed = await Promise.race([reading, delay(2_000, undefined, { ref: false })]);
  if (changed) reading = undefined;
  return (changed ?? []).filter(Boolean);
}

function blockedProgram(error, files) {
  for (let current = error; current; current = current.cause) {
    const code = [current.errno, current.code].find((value) => blockedCodes.includes(value));
    const name = `/${current.command?.split(' ')[0]}.exe`;
    const file = code && files.find((path) => path.toLowerCase().endsWith(name));
    if (file) return { code, file };
  }
}

export async function installedFilesFailure(error, directory) {
  const text = await readFile(join(directory, list), 'utf8').catch(() => '{}');
  const saved = JSON.parse(text);
  const files = await damagedFiles(directory, saved);
  if (files.length)
    return Object.assign(
      new Error(`Files in the Nod folder are missing or damaged: ${names(files)}.`, {
        cause: error,
      }),
      { code: 'NOD_PROGRAM_FILES_MISSING', files: files.length },
    );
  const blocked = blockedProgram(error, Object.keys(saved));
  if (blocked)
    return Object.assign(
      new Error(
        `Windows blocked ${names([blocked.file])} in the Nod folder (${blocked.code}). Nod tries again by itself. If this stays, allow the Nod folder in your security software.`,
        { cause: error },
      ),
      { code: 'NOD_PROGRAM_BLOCKED' },
    );
}
