import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { open, readdir, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import type { Pool, PoolClient } from 'pg';
import { transaction } from './transaction.ts';
import { openVaultValue, sealVaultValue } from './vault-crypto.ts';

export type VaultRotationSummary = {
  tables: {
    vault_entries: number;
    vault_cards: number;
    vault_app_grants: number;
    channel_settings: number;
    channel_session_keys: number;
    vault_key_check: number;
  };
  identityFiles: number;
};

const tableNames = [
  'vault_entries',
  'vault_cards',
  'vault_app_grants',
  'channel_settings',
  'channel_session_keys',
  'vault_key_check',
] as const;

type EncryptedTable = (typeof tableNames)[number];

type PendingIdentityFile = {
  target: string;
  temporary: string;
  backup: string;
  ciphertext: Buffer;
};

export async function existingTables(client: Pick<Pool, 'query'>, names: readonly string[]) {
  const rows = (
    await client.query<{ name: string }>(
      `SELECT c.relname AS name FROM pg_class c
       WHERE c.relkind='r' AND pg_table_is_visible(c.oid) AND c.relname = ANY($1::text[])`,
      [names],
    )
  ).rows;
  return new Set(rows.map((row) => row.name));
}

function reencryptBinary(
  oldKey: Buffer,
  newKey: Buffer,
  binding: readonly string[],
  encrypted: Buffer,
) {
  if (encrypted.length < 28) throw new Error('Invalid encrypted identity file.');
  const aad = Buffer.from(JSON.stringify(binding));
  const decipher = createDecipheriv('aes-256-gcm', oldKey, encrypted.subarray(0, 12), {
    authTagLength: 16,
  });
  decipher.setAAD(aad);
  decipher.setAuthTag(encrypted.subarray(12, 28));
  const plaintext = Buffer.concat([decipher.update(encrypted.subarray(28)), decipher.final()]);
  try {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', newKey, nonce);
    cipher.setAAD(aad);
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    return Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]);
  } finally {
    plaintext.fill(0);
  }
}

async function prepareIdentityFiles(
  dataRoot: string,
  ownerIds: ReadonlySet<string>,
  oldKey: Buffer,
  newKey: Buffer,
) {
  const directory = join(dataRoot, 'integration-identity');
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [] as PendingIdentityFile[];
    throw error;
  }
  const encryptedFiles = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.encrypted'))
    .map((entry) => entry.name);
  if (!encryptedFiles.length) return [] as PendingIdentityFile[];

  const ownerByFile = new Map<string, string>();
  for (const ownerId of ownerIds) {
    const name = `${createHash('sha256').update(ownerId).digest('hex')}.encrypted`;
    ownerByFile.set(name, ownerId);
  }

  const pending: PendingIdentityFile[] = [];
  for (const name of encryptedFiles) {
    const ownerId = ownerByFile.get(name);
    if (!ownerId) {
      throw new Error(
        `Cannot rotate ${join(directory, name)}: unknown owner id. Pass the owner id or verify integration_identities.`,
      );
    }
    const target = join(directory, name);
    const handle = await open(target, 'r');
    let raw: Buffer;
    try {
      raw = await handle.readFile();
    } finally {
      await handle.close();
    }
    const ciphertext = reencryptBinary(
      oldKey,
      newKey,
      ['nod-integration-identity-v1', ownerId],
      raw,
    );
    const token = randomBytes(8).toString('hex');
    const temporary = join(directory, `.${name}.rotate-${token}`);
    const backup = join(directory, `.${name}.backup-${token}`);
    pending.push({ target, temporary, backup, ciphertext });
  }
  return pending;
}

async function rotateTable(
  client: PoolClient,
  table: EncryptedTable,
  oldKey: Buffer,
  newKey: Buffer,
) {
  if (table === 'vault_entries') {
    const rows = (
      await client.query<{ id: string; owner_id: string; origin: string; ciphertext: string }>(
        `SELECT id, owner_id, origin, ciphertext FROM vault_entries
         WHERE ciphertext IS NOT NULL AND ciphertext <> '' FOR UPDATE`,
      )
    ).rows;
    for (const row of rows) {
      const binding = ['nod-vault-v1', row.owner_id, row.origin, row.id];
      const plaintext = openVaultValue(oldKey, binding, row.ciphertext);
      const next = sealVaultValue(newKey, binding, plaintext);
      await client.query('UPDATE vault_entries SET ciphertext=$1 WHERE id=$2 AND owner_id=$3', [
        next,
        row.id,
        row.owner_id,
      ]);
    }
    return rows.length;
  }

  if (table === 'vault_cards') {
    const rows = (
      await client.query<{ id: string; owner_id: string; ciphertext: string }>(
        `SELECT id, owner_id, ciphertext FROM vault_cards
         WHERE ciphertext IS NOT NULL AND ciphertext <> '' FOR UPDATE`,
      )
    ).rows;
    for (const row of rows) {
      const binding = ['nod-vault-card-v1', row.owner_id, row.id];
      const plaintext = openVaultValue(oldKey, binding, row.ciphertext);
      const next = sealVaultValue(newKey, binding, plaintext);
      await client.query('UPDATE vault_cards SET ciphertext=$1 WHERE id=$2 AND owner_id=$3', [
        next,
        row.id,
        row.owner_id,
      ]);
    }
    return rows.length;
  }

  if (table === 'vault_app_grants') {
    const rows = (
      await client.query<{ id: string; owner_id: string; ciphertext: string }>(
        `SELECT id, owner_id, ciphertext FROM vault_app_grants
         WHERE ciphertext IS NOT NULL AND ciphertext <> '' FOR UPDATE`,
      )
    ).rows;
    for (const row of rows) {
      const binding = ['nod-app-grant-v1', row.owner_id, row.id];
      const plaintext = openVaultValue(oldKey, binding, row.ciphertext);
      const next = sealVaultValue(newKey, binding, plaintext);
      await client.query('UPDATE vault_app_grants SET ciphertext=$1 WHERE id=$2 AND owner_id=$3', [
        next,
        row.id,
        row.owner_id,
      ]);
    }
    return rows.length;
  }

  if (table === 'channel_settings') {
    const rows = (
      await client.query<{ owner_id: string; provider: string; ciphertext: string }>(
        `SELECT owner_id, provider, ciphertext FROM channel_settings
         WHERE ciphertext IS NOT NULL AND ciphertext <> '' FOR UPDATE`,
      )
    ).rows;
    for (const row of rows) {
      const binding = ['nod-channel-settings-v1', row.owner_id, row.provider];
      const plaintext = openVaultValue(oldKey, binding, row.ciphertext);
      const next = sealVaultValue(newKey, binding, plaintext);
      await client.query(
        'UPDATE channel_settings SET ciphertext=$1 WHERE owner_id=$2 AND provider=$3',
        [next, row.owner_id, row.provider],
      );
    }
    return rows.length;
  }

  if (table === 'channel_session_keys') {
    const rows = (
      await client.query<{ owner_id: string; slot: string; ciphertext: string }>(
        `SELECT owner_id, slot, ciphertext FROM channel_session_keys
         WHERE ciphertext IS NOT NULL AND ciphertext <> '' FOR UPDATE`,
      )
    ).rows;
    for (const row of rows) {
      const binding = ['nod', 'channel-session', row.owner_id, 'whatsapp', row.slot];
      const plaintext = openVaultValue(oldKey, binding, row.ciphertext);
      const next = sealVaultValue(newKey, binding, plaintext);
      await client.query(
        'UPDATE channel_session_keys SET ciphertext=$1 WHERE owner_id=$2 AND slot=$3',
        [next, row.owner_id, row.slot],
      );
    }
    return rows.length;
  }

  const rows = (
    await client.query<{ owner_id: string; ciphertext: string }>(
      `SELECT owner_id, ciphertext FROM vault_key_check
       WHERE ciphertext IS NOT NULL AND ciphertext <> '' FOR UPDATE`,
    )
  ).rows;
  for (const row of rows) {
    const binding = ['nod-vault-v1', row.owner_id, 'nod:vault', 'key-check'];
    const plaintext = openVaultValue(oldKey, binding, row.ciphertext);
    const next = sealVaultValue(newKey, binding, plaintext);
    await client.query('UPDATE vault_key_check SET ciphertext=$1 WHERE owner_id=$2', [
      next,
      row.owner_id,
    ]);
  }
  return rows.length;
}

export async function rotateVaultKey(
  pool: Pool,
  options: {
    oldKey: Buffer;
    newKey: Buffer;
    dataRoot?: string;
    ownerIds?: readonly string[];
  },
): Promise<VaultRotationSummary> {
  if (options.oldKey.length !== 32 || options.newKey.length !== 32) {
    throw new Error('Both old and new Vault keys must be 32 bytes.');
  }
  if (options.oldKey.equals(options.newKey)) {
    throw new Error('The new Vault key must differ from the current Vault key.');
  }

  let pendingFiles: PendingIdentityFile[] = [];
  const swappedFiles: PendingIdentityFile[] = [];
  const summary: VaultRotationSummary = {
    tables: {
      vault_entries: 0,
      vault_cards: 0,
      vault_app_grants: 0,
      channel_settings: 0,
      channel_session_keys: 0,
      vault_key_check: 0,
    },
    identityFiles: 0,
  };

  try {
    await transaction(async (client) => {
      const present = await existingTables(client, [...tableNames, 'integration_identities']);
      for (const table of tableNames) {
        if (!present.has(table)) continue;
        summary.tables[table] = await rotateTable(client, table, options.oldKey, options.newKey);
      }

      if (options.dataRoot) {
        const owners = new Set<string>(options.ownerIds ?? []);
        owners.add('local-development');
        if (present.has('integration_identities')) {
          const rows = (
            await client.query<{ owner_id: string }>('SELECT owner_id FROM integration_identities')
          ).rows;
          for (const row of rows) owners.add(row.owner_id);
        }
        pendingFiles = await prepareIdentityFiles(
          options.dataRoot,
          owners,
          options.oldKey,
          options.newKey,
        );
        for (const item of pendingFiles) {
          const handle = await open(item.temporary, 'wx', 0o600);
          try {
            await handle.writeFile(item.ciphertext);
            await handle.sync();
          } finally {
            await handle.close();
          }
        }
        for (const item of pendingFiles) {
          await rename(item.target, item.backup);
          try {
            await rename(item.temporary, item.target);
          } catch (error) {
            await rename(item.backup, item.target).catch(() => {});
            throw error;
          }
          swappedFiles.push(item);
          summary.identityFiles += 1;
        }
      }
    }, pool);

    for (const item of swappedFiles) {
      await unlink(item.backup).catch(() => {});
    }
    return summary;
  } catch (error) {
    for (const item of swappedFiles.toReversed()) {
      await rename(item.backup, item.target).catch(() => {});
    }
    for (const item of pendingFiles) {
      await unlink(item.temporary).catch(() => {});
    }
    throw error;
  }
}
