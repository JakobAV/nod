import { createHash, randomUUID } from 'node:crypto';
import { constants, type Dir } from 'node:fs';
import { lstat, mkdir, open, opendir, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, posix, resolve } from 'node:path';
import { pool } from './db.ts';
import { dataRoot, ownerId } from './config.ts';
import { transaction } from './transaction.ts';
import type { Artifact, ArtifactEntry, ArtifactVersion } from '../shared/contracts.ts';
import { fileBytes, fileMimeType, fileName } from '../shared/files.ts';
import {
  artifactType,
  artifactTypes,
  type ArtifactSort,
  type ArtifactType,
} from '../shared/attachment-kind.ts';
import type { MessagingAttachment } from '../ports/messaging.ts';
import { z } from 'zod';
import type { Pool, PoolClient } from 'pg';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import { html, parse, type DefaultTreeAdapterMap } from 'parse5';
import { shorten } from '../shared/text.ts';

const replyParser = unified().use(remarkParse);

export function replyFileReferences(text: string) {
  if (!text.includes('/workspace/')) return [];
  const nodes = [...replyParser.parse(text).children];
  const references: Array<{ path: string; start: number; end: number }> = [];
  for (const node of nodes) {
    const value =
      node.type === 'inlineCode'
        ? node.value
        : node.type === 'link' || node.type === 'image'
          ? node.url
          : undefined;
    if (value !== undefined) {
      let path = value.replace(/^sandbox:/, '');
      if (!path.startsWith('/workspace/') || path.endsWith('/')) continue;
      if (node.type === 'inlineCode' && !/^\/workspace\/[^/]+\/.+/.test(path)) continue;
      if (node.type !== 'inlineCode') {
        try {
          path = decodeURIComponent(path.replace(/%(?![\da-f]{2})/gi, '%25'));
        } catch {}
      }
      const start = node.position?.start.offset;
      const end = node.position?.end.offset;
      if (start !== undefined && end !== undefined)
        references.push({
          path,
          start,
          end,
        });
    } else if ('children' in node) nodes.push(...node.children);
  }
  return references.sort((a, b) => a.start - b.start);
}

export function artifactView(row: Record<string, any>): Artifact {
  return {
    id: row.id,
    name: row.name,
    mimeType: row.mime_type,
    size: row.size,
    url: `/api/artifacts/${row.id}`,
    ...(row.artifact_group_id
      ? {
          version: {
            id: row.artifact_group_id,
            version: row.artifact_version,
            title: row.artifact_title ?? row.name,
            type: storedType(row.artifact_type),
          },
        }
      : {}),
  };
}
function artifactVersion(row: Record<string, any>): ArtifactVersion {
  return {
    version: row.artifact_version,
    createdAt: new Date(row.created_at).toISOString(),
    artifact: artifactView(row),
  };
}
function storedName(name: string) {
  return fileName(basename(name).replace(/[\r\n\x00-\x1f]/g, '')) || 'file';
}
function storedType(value: unknown): ArtifactType {
  return artifactTypes.find((type) => type === value) ?? 'docs';
}
function pageTitle(bytes: Buffer) {
  const nodes: DefaultTreeAdapterMap['node'][] = [parse(bytes.subarray(0, 8192).toString('utf8'))];
  for (const node of nodes) {
    if (node.nodeName === 'title' && 'namespaceURI' in node && node.namespaceURI === html.NS.HTML)
      return node.childNodes
        .map((child) => ('value' in child ? child.value : ''))
        .join('')
        .replace(/\s+/g, ' ')
        .trim();
    if ('childNodes' in node) nodes.push(...node.childNodes);
  }
  return '';
}
function artifactTitle(bytes: Buffer, fallback: string, page: boolean) {
  return shorten(
    (page && pageTitle(bytes)) ||
      storedName(fallback).replace(/(?:\.n8n\.json|\.tar\.gz|\.[a-z0-9]{1,10})$/i, '') ||
      storedName(fallback),
    200,
  );
}
async function readLocal(path: string, size: number) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size !== size) throw new Error('An attachment is unavailable.');
    const bytes = Buffer.alloc(size);
    let offset = 0;
    while (offset < size) {
      const result = await file.read(bytes, offset, size - offset, offset);
      if (!result.bytesRead) throw new Error('An attachment is unavailable.');
      offset += result.bytesRead;
    }
    if ((await file.read(Buffer.alloc(1), 0, 1, size)).bytesRead)
      throw new Error('An attachment is unavailable.');
    return bytes;
  } finally {
    await file.close();
  }
}

export function createArtifactService(options: {
  database: Pool;
  ownerId: string;
  localRoot: string;
}) {
  if (!options.ownerId) throw new Error('Private file storage is unavailable.');
  const root = resolve(options.localRoot);
  const legacyDirectory = join(root, 'artifacts');
  const directory = join(
    legacyDirectory,
    createHash('sha256').update(options.ownerId).digest('hex'),
  );
  const location = (id: string) => join(directory, id);
  const unavailable = () =>
    Object.assign(new Error('An attachment is unavailable.'), { statusCode: 400 });
  let cursor: Dir | undefined;
  let sweeping: Promise<{ removed: number; orphans: number; failed: number }> | undefined;
  let closing: Promise<void> | undefined;
  let closed = false;

  const transact = <T>(action: (client: Pick<PoolClient, 'query'>) => Promise<T>) =>
    transaction(action, options.database);
  async function checkDirectory(path: string, create = false) {
    for (const parent of [root, legacyDirectory, ...(path === directory ? [directory] : [])]) {
      if (create) await mkdir(parent, { recursive: true, mode: 0o700 });
      if (!(await lstat(parent)).isDirectory()) throw unavailable();
    }
  }
  function storagePath(row: Record<string, any>) {
    if (
      !z.uuid().safeParse(row.id).success ||
      (row.storage_path !== location(row.id) &&
        row.storage_path !== join(legacyDirectory, row.id)) ||
      !Number.isInteger(row.size) ||
      row.size < 1 ||
      row.size > fileBytes
    )
      throw unavailable();
    return row.storage_path as string;
  }
  function checkRow(row: Record<string, any>) {
    if (row.deleting_at) throw unavailable();
    return storagePath(row);
  }
  async function checkFile(row: Record<string, any>) {
    try {
      const path = checkRow(row);
      await checkDirectory(dirname(path));
      const file = await lstat(path);
      if (!file.isFile() || file.size !== row.size) throw unavailable();
    } catch {
      throw unavailable();
    }
  }
  function ownedIds(ids: string[], maximum?: number) {
    const parsed = z.array(z.uuid()).safeParse(ids);
    if (!parsed.success || (maximum !== undefined && ids.length > maximum)) throw unavailable();
    return [...new Set(parsed.data.map((id) => id.toLowerCase()))].sort();
  }
  async function readRow(row: Record<string, any>) {
    const path = checkRow(row);
    await checkDirectory(dirname(path));
    return readLocal(path, row.size);
  }
  async function readArtifact(id: string) {
    z.uuid().parse(id);
    const row = (
      await options.database.query('SELECT * FROM artifacts WHERE id=$1 AND owner_id=$2', [
        id,
        options.ownerId,
      ])
    ).rows[0];
    if (!row) throw new Error('An attachment is unavailable.');
    return readRow(row);
  }
  async function storeArtifact(
    bytes: Buffer,
    name: string,
    mimeType: string,
    threadId?: string,
    database?: Pick<PoolClient, 'query'>,
    onCreated?: (cleanup: () => Promise<void>) => void,
    temporary = false,
    version?: {
      id: string;
      version: number;
      title: string;
      sourcePath: string;
      type: ArtifactType;
    },
  ): Promise<Artifact> {
    if (!bytes.length || bytes.length > fileBytes)
      throw Object.assign(
        new Error(`Files must be between 1 byte and ${fileBytes / 1024 / 1024} MB.`),
        { statusCode: 400 },
      );
    const id = randomUUID();
    const safeName = storedName(name);
    const store = async (client: Pick<PoolClient, 'query'>) => {
      if (
        threadId &&
        !(
          await client.query('SELECT id FROM threads WHERE id=$1 AND owner_id=$2', [
            z.uuid().parse(threadId),
            options.ownerId,
          ])
        ).rowCount
      )
        throw new Error('The conversation is unavailable.');
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
        `artifact:${options.ownerId}:${id}`,
      ]);
      await checkDirectory(directory, true);
      try {
        await writeFile(location(id), bytes, { mode: 0o600, flag: 'wx' });
        const result = await client.query(
          `INSERT INTO artifacts(id,owner_id,thread_id,name,mime_type,size,storage_path,expires_at,artifact_group_id,artifact_version,artifact_title,source_path,artifact_type)
           VALUES($1,$2,$3,$4,$5,$6,$7,CASE WHEN $8 THEN clock_timestamp()+interval '24 hours' END,$9,$10,$11,$12,$13) RETURNING *`,
          [
            id,
            options.ownerId,
            threadId || null,
            safeName,
            mimeType,
            bytes.length,
            location(id),
            temporary,
            version?.id ?? null,
            version?.version ?? null,
            version?.title ?? null,
            version?.sourcePath ?? null,
            version?.type ?? null,
          ],
        );
        onCreated?.(async () => {
          const stored = await options.database.query(
            'SELECT 1 FROM artifacts WHERE id=$1 AND owner_id=$2',
            [id, options.ownerId],
          );
          if (!stored.rowCount)
            await unlink(location(id)).catch((error: NodeJS.ErrnoException) => {
              if (error.code !== 'ENOENT') throw error;
            });
        });
        return artifactView(result.rows[0]);
      } catch (error) {
        await unlink(location(id)).catch(() => {});
        throw error;
      }
    };
    return database ? store(database) : transact(store);
  }
  function storeUpload(bytes: Buffer, name: string, mimeType: string) {
    return storeArtifact(bytes, name, mimeType, undefined, undefined, undefined, true);
  }
  async function renewUploads(ids: string[]) {
    const unique = ownedIds(ids, 100);
    if (!unique.length) return [];
    return transact(async (client) => {
      const rows = (
        await client.query(
          'SELECT * FROM artifacts WHERE owner_id=$1 AND id=ANY($2::uuid[]) AND deleting_at IS NULL ORDER BY id FOR UPDATE',
          [options.ownerId, unique],
        )
      ).rows;
      const available = [];
      for (const row of rows) {
        try {
          await checkFile(row);
          available.push(row);
        } catch {}
      }
      await client.query(
        "UPDATE artifacts SET expires_at=clock_timestamp()+interval '24 hours' WHERE owner_id=$1 AND id=ANY($2::uuid[]) AND expires_at IS NOT NULL AND deleting_at IS NULL",
        [options.ownerId, available.map((row) => row.id)],
      );
      return available.map(artifactView);
    });
  }
  async function retainArtifacts(ids: string[], client: Pick<PoolClient, 'query'>) {
    const unique = ownedIds(ids);
    if (!unique.length) return;
    const rows = (
      await client.query(
        'SELECT * FROM artifacts WHERE owner_id=$1 AND id=ANY($2::uuid[]) ORDER BY id FOR UPDATE',
        [options.ownerId, unique],
      )
    ).rows;
    if (rows.length !== unique.length) throw unavailable();
    for (const row of rows) await checkFile(row);
    await client.query(
      'UPDATE artifacts SET expires_at=NULL WHERE owner_id=$1 AND id=ANY($2::uuid[])',
      [options.ownerId, unique],
    );
  }
  function resolvePublication(threadId: string, path: string, name?: string, artifact?: string) {
    z.uuid().parse(threadId);
    if (!path || path.length > 4096 || path.includes('\0') || path.includes('\\'))
      throw new Error('A workspace file path is required.');
    const base = `/workspace/${threadId}`;
    const actual = posix.resolve(base, path);
    if (!actual.startsWith(base + '/'))
      throw new Error(
        `Only files inside this workspace (${base}) can be published. Move or copy files from /home/node or elsewhere into your workspace first.`,
      );
    const file = posix.basename(actual);
    const suffix = /\.(?:n8n\.json|tar\.gz)$/i.exec(file)?.[0] ?? extname(file);
    const mimeType = fileMimeType(actual);
    const type = artifactType(mimeType, file);
    if (artifact !== undefined && !type) throw new Error('This file cannot update an artifact.');
    return {
      type,
      sourcePath: actual,
      relativePath: posix.relative(base, actual),
      fileName:
        name && !name.toLowerCase().endsWith(suffix.toLowerCase())
          ? `${name}${suffix}`
          : name || file,
      mimeType,
    };
  }
  async function publishArtifact(
    threadId: string,
    path: string,
    name: string | undefined,
    read: (
      threadId: string,
      path: string,
      maxBytes: number,
      purpose?: 'attachment' | 'publication',
    ) => Promise<Uint8Array>,
    database?: Pick<PoolClient, 'query'>,
    onCreated?: (cleanup: () => Promise<void>) => void,
    artifact?: string,
  ) {
    const resolved = resolvePublication(threadId, path, name, artifact);
    return publishResolved(
      threadId,
      resolved,
      Buffer.from(await read(threadId, resolved.relativePath, fileBytes, 'publication')),
      database,
      onCreated,
      artifact,
    );
  }
  async function planArtifact(
    threadId: string,
    resolved: ReturnType<typeof resolvePublication>,
    bytes: Buffer,
    client: Pick<PoolClient, 'query'>,
    artifact?: string,
  ): Promise<{
    existing?: Artifact;
    version?: {
      id: string;
      version: number;
      title: string;
      sourcePath: string;
      type: ArtifactType;
    };
  }> {
    const type = resolved.type;
    if (!type) {
      if (artifact !== undefined) throw new Error('This file cannot update an artifact.');
      return {};
    }
    let groupId = artifact === undefined ? undefined : z.uuid().parse(artifact).toLowerCase();
    if (groupId) {
      const known = await client.query(
        'SELECT 1 FROM artifacts WHERE owner_id=$1 AND artifact_group_id=$2 AND deleting_at IS NULL LIMIT 1',
        [options.ownerId, groupId],
      );
      if (!known.rowCount) throw new Error('The artifact is unavailable.');
    } else
      groupId =
        (
          await client.query(
            `SELECT artifact_group_id FROM artifacts WHERE owner_id=$1 AND thread_id=$2 AND source_path=$3
             AND artifact_group_id IS NOT NULL AND deleting_at IS NULL ORDER BY created_at DESC,artifact_version DESC LIMIT 1`,
            [options.ownerId, threadId, resolved.sourcePath],
          )
        ).rows[0]?.artifact_group_id ?? randomUUID();
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
      `artifact-group:${options.ownerId}:${groupId}`,
    ]);
    const latest = (
      await client.query(
        'SELECT * FROM artifacts WHERE owner_id=$1 AND artifact_group_id=$2 AND deleting_at IS NULL ORDER BY artifact_version DESC LIMIT 1',
        [options.ownerId, groupId],
      )
    ).rows[0];
    if (!latest && artifact !== undefined) throw new Error('The artifact is unavailable.');
    if (latest && storedType(latest.artifact_type) !== type)
      throw new Error(
        `This artifact is kept under ${storedType(latest.artifact_type)}, so a ${type} file cannot replace it.`,
      );
    if (
      !latest &&
      (
        await client.query(
          'SELECT 1 FROM artifacts WHERE owner_id=$1 AND artifact_group_id=$2 LIMIT 1',
          [options.ownerId, groupId],
        )
      ).rowCount
    )
      groupId = randomUUID();
    if (
      latest &&
      (artifact !== undefined || latest.thread_id === threadId) &&
      latest.size === bytes.length &&
      (await readRow(latest)).equals(bytes)
    )
      return { existing: artifactView(latest) };
    return {
      version: {
        id: groupId!,
        version: (latest?.artifact_version ?? 0) + 1,
        title: artifactTitle(bytes, resolved.fileName, resolved.mimeType === 'text/html'),
        sourcePath: resolved.sourcePath,
        type,
      },
    };
  }
  async function publishResolved(
    threadId: string,
    resolved: ReturnType<typeof resolvePublication>,
    bytes: Buffer,
    database?: Pick<PoolClient, 'query'>,
    onCreated?: (cleanup: () => Promise<void>) => void,
    artifact?: string,
  ) {
    const publish = async (client: Pick<PoolClient, 'query'>) => {
      const plan = await planArtifact(threadId, resolved, bytes, client, artifact);
      return (
        plan.existing ??
        storeArtifact(
          bytes,
          resolved.fileName,
          resolved.mimeType,
          threadId,
          client,
          onCreated,
          false,
          plan.version,
        )
      );
    };
    return database ? publish(database) : transact(publish);
  }
  async function listArtifacts(
    before?: string,
    query?: string,
    limit = 50,
    type?: ArtifactType,
    sort: ArtifactSort = 'newest',
  ): Promise<{ artifacts: ArtifactEntry[]; next?: string }> {
    const split = before?.lastIndexOf('_') ?? -1;
    const key =
      sort === 'title'
        ? 'lower(COALESCE(artifact_title,name))'
        : "date_trunc('milliseconds',created_at)";
    const direction = sort === 'newest' ? 'DESC' : 'ASC';
    const rows = (
      await options.database.query(
        `SELECT *,${key} AS sort_key FROM (SELECT DISTINCT ON (artifact_group_id) * FROM artifacts
           WHERE owner_id=$1 AND artifact_group_id IS NOT NULL AND deleting_at IS NULL
           ORDER BY artifact_group_id,artifact_version DESC) latest
         WHERE ($2::text IS NULL OR (${key},artifact_group_id)${sort === 'newest' ? '<' : '>'}($2::${sort === 'title' ? 'text' : 'timestamptz'},$5::uuid))
           AND ($4::text IS NULL OR strpos(lower(COALESCE(artifact_title,name)),lower($4))>0)
           AND ($6::text IS NULL OR COALESCE(artifact_type,'docs')=$6)
         ORDER BY ${key} ${direction},artifact_group_id ${direction} LIMIT $3`,
        [
          options.ownerId,
          before ? before.slice(0, split) : null,
          limit + 1,
          query ?? null,
          before ? before.slice(split + 1) : null,
          type ?? null,
        ],
      )
    ).rows;
    const shown = rows.slice(0, limit);
    const last = shown.at(-1);
    return {
      artifacts: shown.map((row) => ({
        id: row.artifact_group_id,
        title: row.artifact_title ?? row.name,
        type: storedType(row.artifact_type),
        ...artifactVersion(row),
      })),
      ...(rows.length > limit && last
        ? {
            next: `${sort === 'title' ? last.sort_key : artifactVersion(last).createdAt}_${last.artifact_group_id}`,
          }
        : {}),
    };
  }
  async function readArtifactVersions(id: string): Promise<ArtifactVersion[]> {
    return (
      await options.database.query(
        `SELECT * FROM artifacts WHERE owner_id=$1 AND artifact_group_id=$2 AND deleting_at IS NULL
         ORDER BY artifact_version DESC`,
        [options.ownerId, z.uuid().parse(id)],
      )
    ).rows.map(artifactVersion);
  }
  async function saveArtifactVersion(id: string, bytes: Buffer): Promise<Artifact> {
    const artifactId = z.uuid().parse(id).toLowerCase();
    if (!bytes.length || bytes.length > fileBytes)
      throw Object.assign(
        new Error(`Files must be between 1 byte and ${fileBytes / 1024 / 1024} MB.`),
        { statusCode: 400 },
      );
    return transact(async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
        `artifact:${options.ownerId}:${artifactId}`,
      ]);
      let row = (
        await client.query(
          'SELECT * FROM artifacts WHERE id=$1 AND owner_id=$2 AND deleting_at IS NULL',
          [artifactId, options.ownerId],
        )
      ).rows[0];
      if (!row) throw Object.assign(new Error('File not found.'), { statusCode: 404 });
      const type = row.artifact_type
        ? storedType(row.artifact_type)
        : (artifactType(row.mime_type, row.name) ?? 'files');
      let groupId: string | null = row.artifact_group_id;
      if (!groupId) {
        if (row.size === bytes.length && (await readRow(row)).equals(bytes))
          return artifactView(row);
        const candidateGroupId = randomUUID();
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
          `artifact-group:${options.ownerId}:${candidateGroupId}`,
        ]);
        const title = row.artifact_title ?? artifactTitle(bytes, row.name, false);
        const updated = await client.query(
          `UPDATE artifacts
           SET artifact_group_id=$1,artifact_version=1,artifact_title=$2,artifact_type=$3,expires_at=NULL
           WHERE id=$4 AND owner_id=$5 AND artifact_group_id IS NULL AND deleting_at IS NULL`,
          [candidateGroupId, title, type, artifactId, options.ownerId],
        );
        if (updated.rowCount) {
          groupId = candidateGroupId;
        } else {
          row = (
            await client.query(
              'SELECT * FROM artifacts WHERE id=$1 AND owner_id=$2 AND deleting_at IS NULL',
              [artifactId, options.ownerId],
            )
          ).rows[0];
          if (!row) throw Object.assign(new Error('File not found.'), { statusCode: 404 });
          groupId = row.artifact_group_id;
          if (!groupId) throw Object.assign(new Error('File not found.'), { statusCode: 404 });
          await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
            `artifact-group:${options.ownerId}:${groupId}`,
          ]);
        }
      } else {
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
          `artifact-group:${options.ownerId}:${groupId}`,
        ]);
        row = (
          await client.query(
            'SELECT * FROM artifacts WHERE id=$1 AND owner_id=$2 AND deleting_at IS NULL',
            [artifactId, options.ownerId],
          )
        ).rows[0];
        if (!row) throw Object.assign(new Error('File not found.'), { statusCode: 404 });
      }
      const latest = (
        await client.query(
          'SELECT * FROM artifacts WHERE owner_id=$1 AND artifact_group_id=$2 AND deleting_at IS NULL ORDER BY artifact_version DESC LIMIT 1',
          [options.ownerId, groupId],
        )
      ).rows[0];
      if (!latest) throw Object.assign(new Error('File not found.'), { statusCode: 404 });
      if (latest.id !== artifactId)
        throw Object.assign(
          new Error('A newer version of this file exists. Open the latest version before saving.'),
          { statusCode: 409 },
        );
      if (latest.size === bytes.length && (await readRow(latest)).equals(bytes))
        return artifactView(latest);
      return storeArtifact(
        bytes,
        row.name,
        row.mime_type,
        row.thread_id ?? undefined,
        client,
        undefined,
        false,
        {
          id: groupId,
          version: (latest.artifact_version ?? 0) + 1,
          title:
            latest.artifact_title ?? row.artifact_title ?? artifactTitle(bytes, row.name, false),
          sourcePath: latest.source_path ?? row.source_path ?? '',
          type: latest.artifact_type ? storedType(latest.artifact_type) : type,
        },
      );
    });
  }
  async function deleteArtifact(id: string) {
    const groupId = z.uuid().parse(id).toLowerCase();
    const removed = await transact(async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
        `artifact-group:${options.ownerId}:${groupId}`,
      ]);
      const ids: string[] = (
        await client.query(
          `UPDATE artifacts SET deleting_at=clock_timestamp(),thread_id=NULL
           WHERE owner_id=$1 AND artifact_group_id=$2 AND deleting_at IS NULL RETURNING id`,
          [options.ownerId, groupId],
        )
      ).rows.map((row) => row.id);
      if (ids.length) {
        const links = `\\[((?:\\\\.|[^\\\\\\]])*)\\]\\(/api/artifacts/(?:${ids.join('|')})\\)`;
        await client.query(
          `UPDATE messages SET
             attachments=next.attachments,
             text=next.text,
             hidden_at=CASE WHEN btrim(next.text)='' AND next.attachments='[]'::jsonb AND presentation IS NULL AND answer_choices IS NULL
               THEN COALESCE(hidden_at,clock_timestamp()) ELSE hidden_at END
           FROM (
             SELECT id,
               COALESCE((SELECT jsonb_agg(item) FROM jsonb_array_elements(attachments) item
                 WHERE NOT (item->>'id'=ANY($2::text[]))),'[]'::jsonb) AS attachments,
               regexp_replace(text,$4,'\\1','g') AS text
             FROM messages WHERE owner_id=$1 AND (attachments @> ANY($3::jsonb[]) OR text ~ $4)
           ) next WHERE messages.id=next.id AND messages.owner_id=$1`,
          [options.ownerId, ids, ids.map((item) => JSON.stringify([{ id: item }])), links],
        );
      }
      return ids.length;
    });
    if (removed) await sweep();
    return removed;
  }
  async function readThreadArtifacts(
    threadId: string,
    ids: string[],
  ): Promise<MessagingAttachment[]> {
    z.uuid().parse(threadId);
    z.array(z.uuid()).min(1).parse(ids);
    const unique = [...new Set(ids)];
    const rows = (
      await options.database.query(
        'SELECT a.id,a.name,a.mime_type,a.size,a.storage_path,a.deleting_at FROM artifacts a JOIN threads th ON th.id=a.thread_id WHERE a.id=ANY($1::uuid[]) AND a.owner_id=$2 AND th.owner_id=$2 AND a.thread_id=$3',
        [unique, options.ownerId, threadId],
      )
    ).rows;
    if (rows.length !== unique.length) throw new Error('An attachment is unavailable.');
    return unique.map((id) => {
      const row = rows.find((item) => item.id === id)!;
      checkRow(row);
      return {
        name: row.name,
        mimeType: row.mime_type,
        size: row.size,
        read: () => readRow(row),
      };
    });
  }
  async function closeCursor() {
    const current = cursor;
    cursor = undefined;
    await current?.close();
  }
  async function sweep() {
    if (closed) return { removed: 0, orphans: 0, failed: 0 };
    if (sweeping) return sweeping;
    sweeping = collect().finally(() => {
      sweeping = undefined;
    });
    return sweeping;
  }
  async function collect() {
    const counts = { removed: 0, orphans: 0, failed: 0 };
    const eligible = `a.owner_id=$1 AND a.thread_id IS NULL
      AND (a.deleting_at IS NOT NULL OR a.expires_at<=clock_timestamp())
      AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.owner_id=$1
        AND m.attachments @> jsonb_build_array(jsonb_build_object('id',a.id::text)))`;
    try {
      const candidates = (
        await options.database.query(
          `SELECT a.id FROM artifacts a WHERE ${eligible} ORDER BY COALESCE(a.deleting_at,a.expires_at),a.id LIMIT 100`,
          [options.ownerId],
        )
      ).rows;
      const deadline = Date.now() + 500;
      for (const { id } of candidates) {
        if (closed || Date.now() >= deadline) break;
        try {
          const row = await transact(async (client) => {
            const row = (
              await client.query(
                `SELECT a.* FROM artifacts a WHERE ${eligible} AND a.id=$2 FOR UPDATE SKIP LOCKED`,
                [options.ownerId, id],
              )
            ).rows[0];
            if (!row) return;
            await client.query(
              'UPDATE artifacts SET deleting_at=clock_timestamp() WHERE owner_id=$1 AND id=$2',
              [options.ownerId, id],
            );
            return row;
          });
          if (!row) continue;
          const path = storagePath(row);
          try {
            await checkDirectory(dirname(path));
            if (!(await lstat(path)).isFile()) throw unavailable();
            await unlink(path);
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
          }
          const removed = await options.database.query(
            'DELETE FROM artifacts WHERE owner_id=$1 AND id=$2 AND deleting_at IS NOT NULL',
            [options.ownerId, id],
          );
          counts.removed += removed.rowCount ?? 0;
        } catch {
          counts.failed++;
        }
      }
    } catch {
      counts.failed++;
    }
    try {
      const { rows } = await options.database.query(
        'SELECT min(created_at) AS since FROM threads WHERE owner_id=$1',
        [options.ownerId],
      );
      const since = rows[0].since?.getTime() ?? Infinity;
      await checkDirectory(directory);
      cursor ??= await opendir(directory);
      const deadline = Date.now() + 500;
      for (let inspected = 0; inspected < 100 && Date.now() < deadline && !closed; inspected++) {
        const entry = await cursor.read();
        if (!entry) {
          await closeCursor();
          break;
        }
        if (
          !entry.isFile() ||
          !z.uuid().safeParse(entry.name).success ||
          entry.name !== entry.name.toLowerCase()
        )
          continue;
        try {
          const path = location(entry.name);
          const info = await lstat(path);
          if (
            !info.isFile() ||
            info.mtimeMs < since ||
            info.mtimeMs > Date.now() - 24 * 60 * 60 * 1000
          )
            continue;
          await transact(async (client) => {
            const locked = await client.query(
              'SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS locked',
              [`artifact:${options.ownerId}:${entry.name}`],
            );
            if (!locked.rows[0].locked) return;
            if (
              (
                await client.query('SELECT 1 FROM artifacts WHERE owner_id=$1 AND id=$2', [
                  options.ownerId,
                  entry.name,
                ])
              ).rowCount
            )
              return;
            const current = await lstat(path);
            if (!current.isFile() || current.mtimeMs > Date.now() - 24 * 60 * 60 * 1000) return;
            await unlink(path);
            counts.orphans++;
          });
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') counts.failed++;
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') counts.failed++;
      await closeCursor().catch(() => {});
    }
    return counts;
  }
  function close() {
    closed = true;
    closing ??= (async () => {
      try {
        await sweeping;
      } finally {
        await closeCursor();
      }
    })();
    return closing;
  }
  return {
    storeArtifact,
    storeUpload,
    publishArtifact,
    planArtifact,
    listArtifacts,
    readArtifactVersions,
    saveArtifactVersion,
    deleteArtifact,
    resolvePublication,
    readArtifact,
    readThreadArtifacts,
    renewUploads,
    retainArtifacts,
    sweep,
    close,
  };
}

export type ArtifactService = ReturnType<typeof createArtifactService>;
export const localArtifacts = createArtifactService({
  database: pool,
  ownerId,
  localRoot: dataRoot,
});
