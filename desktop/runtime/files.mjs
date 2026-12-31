import { randomBytes } from 'node:crypto';
import { copyFile, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const heldCodes = ['EPERM', 'EBUSY', 'EACCES'];
const heldDelays = [100, 200, 400, 800, 1_600, 3_200, 3_200];

async function whileHeld(action) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await action();
    } catch (error) {
      if (
        process.platform !== 'win32' ||
        attempt >= heldDelays.length ||
        !heldCodes.includes(error.code)
      )
        throw error;
      await delay(heldDelays[attempt]);
    }
  }
}

export const movePath = (from, to) => whileHeld(() => rename(from, to));

export const removePath = (path) => whileHeld(() => rm(path, { recursive: true, force: true }));

const damagedPath = (path) =>
  `${path}.damaged-${new Date().toISOString().replace(/\D/g, '').slice(0, 14)}-${randomBytes(3).toString('hex')}`;

export async function setAside(path, { copy = false } = {}) {
  const kept = damagedPath(path);
  try {
    await (copy ? copyFile(path, kept) : movePath(path, kept));
    return kept;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

export async function keepDamagedFile(path) {
  const bytes = await whileHeld(() => readFile(path)).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (!bytes) return;
  const folder = dirname(path);
  for (const name of await readdir(folder))
    if (
      name.startsWith(`${basename(path)}.damaged-`) &&
      (await readFile(join(folder, name)).catch(() => undefined))?.equals(bytes)
    )
      return;
  await writeFile(damagedPath(path), bytes, { mode: 0o600, flag: 'wx', flush: true });
}

export async function writeState(path, value) {
  const temporary = `${path}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(value), { mode: 0o600, flag: 'wx', flush: true });
    await movePath(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
}

export async function readState(path, valid = () => true) {
  let text;
  try {
    text = await whileHeld(() => readFile(path, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  try {
    const value = JSON.parse(text);
    return value && valid(value) ? value : null;
  } catch {
    return null;
  }
}
