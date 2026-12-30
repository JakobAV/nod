import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  type KeyObject,
  randomBytes,
  randomUUID,
} from 'node:crypto';
import { constants } from 'node:fs';
import { access, chmod, link, lstat, mkdir, open, realpath, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { CredentialKeyStore } from '../../ports/key-store.ts';
import {
  type IntegrationIdentityCheckpoint,
  LostIdentityError,
} from '../../ports/integration-identity.ts';
import { withoutPath } from '../../shared/error-code.ts';

const folder = 'integration-identity';
const place = `The ${folder} folder in Nod’s data folder`;
const restore =
  'Restore it with the user that runs Nod as its owner, or rename the folder and connect your apps again in Apps.';

async function protect(
  path: string,
  kind: 'file' | 'folder',
  {
    name = kind === 'file' ? `A file in the ${folder} folder in Nod’s data folder` : place,
    advice = restore,
    mask = 0o077,
    repair = true,
  } = {},
) {
  const refuse = (problem: string) => new Error(`${name} ${problem}. ${advice}`);
  const metadata = await lstat(path);
  if (!(kind === 'file' ? metadata.isFile() : metadata.isDirectory()))
    throw refuse(`is not a normal ${kind}`);
  if (process.getuid && metadata.uid !== process.getuid())
    throw refuse('belongs to another user of this computer');
  if (process.platform === 'win32') return;
  const mode = metadata.mode & 0o777;
  const safe = (mode & ~mask) | (kind === 'file' ? 0o600 : 0o700);
  if (mode === safe) return;
  if (repair) await chmod(path, safe);
  if (((await lstat(path)).mode & mask) !== 0)
    throw refuse('is open to other users of this computer, and Nod cannot change that safely');
}

async function readProtected(path: string) {
  let file;
  try {
    await protect(path, 'file');
    file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
  try {
    const metadata = await file.stat();
    const current = await lstat(path);
    if (
      !metadata.isFile() ||
      !current.isFile() ||
      metadata.dev !== current.dev ||
      metadata.ino !== current.ino ||
      (process.getuid && metadata.uid !== process.getuid()) ||
      (process.platform !== 'win32' && (metadata.mode & 0o077) !== 0)
    )
      throw new Error(`${place} changed while Nod read it. Try again.`);
    return metadata.size > 8192 ? Buffer.alloc(0) : await file.readFile();
  } finally {
    await file.close();
  }
}

async function publish(path: string, value: Buffer) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    const file = await open(temporary, 'wx', 0o600);
    try {
      await file.writeFile(value);
      await file.sync();
    } finally {
      await file.close();
    }
    await link(temporary, path).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') throw error;
    });
  } finally {
    await rm(temporary, { force: true });
  }
}

async function persist(directory: string, dataRoot: string) {
  if (process.platform === 'win32') return;
  for (let path = directory; ; path = dirname(path)) {
    if (path !== directory && path !== dataRoot) {
      try {
        await access(path, constants.W_OK);
      } catch (error) {
        if (['EACCES', 'EPERM', 'EROFS'].includes((error as NodeJS.ErrnoException).code ?? ''))
          break;
        throw error;
      }
    }
    const parent = await open(
      path,
      constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
    );
    try {
      await parent.sync();
    } finally {
      await parent.close();
    }
    if (dirname(path) === path) break;
  }
}

type IdentityOptions = {
  dataRoot: string;
  ownerId: string;
  keyStore: CredentialKeyStore;
  checkpoint: IntegrationIdentityCheckpoint;
};
type IntegrationIdentity = { key: KeyObject; publicKey: string; userId: string };

const fileName = (ownerId: string) => createHash('sha256').update(ownerId).digest('hex');

async function setAside(directory: string, name: string) {
  const kept = `damaged-${Date.now()}`;
  for (const extension of ['public', 'encrypted']) {
    const path = join(directory, `${name}.${extension}`);
    await rename(path, `${path}.${kept}`).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
  }
}

function safely<T>(work: (options: IdentityOptions) => Promise<T>) {
  return (options: IdentityOptions) =>
    work(options).catch((error: unknown) => {
      throw withoutPath(
        error,
        `Nod could not use its saved app identity. Check the disk and the permissions of the ${folder} folder in Nod’s data folder`,
      );
    });
}

export const loadIntegrationIdentity = safely(load);
export const renewIntegrationIdentity = safely(renew);

async function renew(options: IdentityOptions) {
  await options.keyStore.getKey();
  await setAside(join(options.dataRoot, folder), fileName(options.ownerId));
  await options.checkpoint.clear();
  return load(options);
}

async function load(options: IdentityOptions): Promise<IntegrationIdentity> {
  if (options.keyStore.replaced) await options.keyStore.getKey();
  const expected = await options.checkpoint.read();
  if (expected !== undefined && !/^[A-Za-z0-9_-]{43}$/.test(expected))
    throw new LostIdentityError('INVALID');
  if (!options.keyStore.configured)
    throw new Error('Unlock or configure Nod’s key store before connecting apps.');
  const encryptionKey = Buffer.from(await options.keyStore.getKey());
  try {
    if (encryptionKey.length !== 32) throw new Error('Nod’s key store returned an invalid key.');
    await mkdir(options.dataRoot, { recursive: true, mode: 0o700 });
    const dataRoot = await realpath(options.dataRoot);
    await protect(dataRoot, 'folder', {
      name: 'Nod’s data folder',
      advice:
        'Make the user that runs Nod its owner and the only one who can change it, then try again.',
      mask: 0o022,
      repair: !(await lstat(options.dataRoot)).isSymbolicLink(),
    });
    const directory = join(dataRoot, folder);
    await mkdir(directory, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') throw error;
    });
    await protect(directory, 'folder');
    const name = fileName(options.ownerId);
    const path = join(directory, `${name}.encrypted`);
    const markerPath = join(directory, `${name}.public`);
    const marker = await readProtected(markerPath);
    let encrypted = await readProtected(path);
    const binding = Buffer.from(JSON.stringify(['nod-integration-identity-v1', options.ownerId]));
    if (!encrypted) {
      if (marker || expected !== undefined) throw new LostIdentityError('MISSING');
      const nonce = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', encryptionKey, nonce);
      cipher.setAAD(binding);
      const generated = generateKeyPairSync('ed25519').privateKey.export({
        type: 'pkcs8',
        format: 'der',
      });
      const ciphertext = Buffer.concat([cipher.update(generated), cipher.final()]);
      generated.fill(0);
      await publish(path, Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]));
      encrypted = await readProtected(path);
    }
    let key;
    try {
      if (!encrypted || encrypted.length < 28) throw new Error();
      const decipher = createDecipheriv('aes-256-gcm', encryptionKey, encrypted.subarray(0, 12), {
        authTagLength: 16,
      });
      decipher.setAAD(binding);
      decipher.setAuthTag(encrypted.subarray(12, 28));
      const plaintext = Buffer.concat([decipher.update(encrypted.subarray(28)), decipher.final()]);
      try {
        key = createPrivateKey({ key: plaintext, type: 'pkcs8', format: 'der' });
      } finally {
        plaintext.fill(0);
      }
      if (key.asymmetricKeyType !== 'ed25519') throw new Error();
    } catch {
      if (!options.keyStore.replaced || expected !== undefined)
        throw new LostIdentityError('UNREADABLE');
      await setAside(directory, name);
      return await load(options);
    }
    const publicKey = createPublicKey(key).export({ format: 'jwk' }).x;
    if (!publicKey || Buffer.from(publicKey, 'base64url').length !== 32)
      throw new Error('The integration identity is invalid.');
    if (expected !== undefined && expected !== publicKey) throw new LostIdentityError('CHANGED');
    if (marker?.toString() !== publicKey) {
      if (marker && expected) await rm(markerPath);
      await publish(markerPath, Buffer.from(publicKey));
    }
    if ((await readProtected(markerPath))?.toString() !== publicKey)
      throw new LostIdentityError('CHANGED');
    await persist(directory, dataRoot);
    await options.checkpoint.commit(publicKey);
    return {
      key,
      publicKey,
      userId: `nod_${createHash('sha256').update(Buffer.from(publicKey, 'base64url')).digest('hex')}`,
    };
  } finally {
    encryptionKey.fill(0);
  }
}
