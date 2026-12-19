import 'dotenv/config';
import { resolve } from 'node:path';
import { Pool } from 'pg';
import { parseVaultKey } from './vault-crypto.ts';
import { rotateVaultKey } from './vault-rotate.ts';

async function main() {
  const current = process.env.NOD_VAULT_KEY;
  const next = process.env.NOD_NEW_VAULT_KEY;
  if (!current) {
    throw new Error('Set NOD_VAULT_KEY to the current 32-byte base64 Vault key.');
  }
  if (!next) {
    throw new Error('Set NOD_NEW_VAULT_KEY to the replacement 32-byte base64 Vault key.');
  }
  const oldKey = parseVaultKey(current);
  const newKey = parseVaultKey(next);
  const databaseUrl = process.env.DATABASE_URL;
  const pool = new Pool(databaseUrl ? { connectionString: databaseUrl } : undefined);
  const dataRoot = resolve(process.env.NOD_DATA_ROOT?.trim() || '.local');
  const ownerIds = process.env.NOD_OWNER_ID?.trim() ? [process.env.NOD_OWNER_ID.trim()] : undefined;
  try {
    const summary = await rotateVaultKey(pool, { oldKey, newKey, dataRoot, ownerIds });
    process.stdout.write(`${JSON.stringify({ rotated: true, ...summary })}\n`);
  } finally {
    oldKey.fill(0);
    newKey.fill(0);
    await pool.end();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`Vault key rotation failed: ${message}\n`);
  process.exit(1);
});
