import { ReadStream } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { Readable } from 'node:stream';
import { promisify } from 'node:util';
import {
  brotliCompress,
  constants as zlibConstants,
  createBrotliCompress,
  createGzip,
  gzip,
} from 'node:zlib';

const compressGzip = promisify(gzip);
const compressBrotli = promisify(brotliCompress);
const brotliOptions = { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 4 } };
const gzipOptions = { level: 6 };
const compressibleType =
  /^(?:application\/(?:json|javascript)|text\/(?!event-stream)|image\/svg\+xml)/i;

function preferredEncoding(header: unknown): 'br' | 'gzip' | null {
  const accept =
    typeof header === 'string' ? header : Array.isArray(header) ? header.join(',') : '';
  if (!accept) return null;
  let br = 0;
  let gzipQ = 0;
  let star = 0;
  for (const part of accept.split(',')) {
    const [rawName, ...params] = part.trim().toLowerCase().split(';');
    if (!rawName) continue;
    let q = 1;
    for (const param of params) {
      const [k, v] = param.trim().split('=');
      if (k === 'q') {
        const parsed = Number(v);
        q = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
      }
    }
    if (rawName === 'br') br = Math.max(br, q);
    else if (rawName === 'gzip') gzipQ = Math.max(gzipQ, q);
    else if (rawName === '*') star = Math.max(star, q);
  }
  const brAllowed = br > 0 || (br === 0 && !/\bbr\b/i.test(accept) && star > 0);
  const gzipAllowed = gzipQ > 0 || (gzipQ === 0 && !/\bgzip\b/i.test(accept) && star > 0);
  if (brAllowed && (!gzipAllowed || br >= gzipQ)) return 'br';
  if (gzipAllowed) return 'gzip';
  return null;
}

function varyEncoding(reply: FastifyReply) {
  const existingVary = reply.getHeader('vary');
  const varyText = Array.isArray(existingVary)
    ? existingVary.join(', ')
    : existingVary
      ? String(existingVary)
      : '';
  if (!varyText) reply.header('vary', 'Accept-Encoding');
  else if (!/\baccept-encoding\b/i.test(varyText))
    reply.header('vary', `${varyText}, Accept-Encoding`);
}

const assetPath = /^\/assets\/[^/]+-[\w-]{8}\.(?:m?js|css|woff2)$/;

export async function registerCompression(
  app: FastifyInstance,
  { compressAssets = true, root }: { compressAssets?: boolean; root?: string } = {},
) {
  const prebuilt = new Map<string, Buffer>();
  if (compressAssets && root) {
    const directory = join(root, 'assets');
    const files = await readdir(directory, { withFileTypes: true }).catch(() => []);
    await Promise.all(
      files.map(async (file) => {
        if (!file.isFile() || !file.name.endsWith('.br')) return;
        const name = file.name.slice(0, -3);
        if (!assetPath.test('/assets/' + name)) return;
        const bytes = await readFile(join(directory, file.name)).catch(() => null);
        if (bytes) prebuilt.set(join(directory, name), bytes);
      }),
    );
  }
  app.addHook('onSend', async (request, reply, payload) => {
    const route = request.routeOptions.url;
    const webAsset = assetPath.test(route ?? '');
    const contentType = String(reply.getHeader('content-type') ?? '');
    const webFile =
      webAsset ||
      ((!route || route === '/' || route === '/index.html') && contentType.startsWith('text/html'));
    if (webFile && [200, 206, 304].includes(reply.statusCode)) {
      if (webAsset) reply.header('cache-control', 'public, max-age=31536000, immutable');
      else reply.header('cache-control', 'private, no-store');
      if (!compressAssets || route?.endsWith('.woff2')) return payload;
      varyEncoding(reply);
    }
    if (
      payload == null ||
      reply.getHeader('content-encoding') ||
      reply.getHeader('content-range') ||
      request.method === 'HEAD' ||
      reply.statusCode < 200 ||
      reply.statusCode === 204 ||
      reply.statusCode === 206 ||
      reply.statusCode === 304
    )
      return payload;
    if (!compressibleType.test(contentType)) return payload;
    const body =
      typeof payload === 'string'
        ? Buffer.from(payload)
        : Buffer.isBuffer(payload) || (webFile && payload instanceof Readable)
          ? payload
          : null;
    if (!body) return payload;
    const size = Buffer.isBuffer(body) ? body.length : Number(reply.getHeader('content-length'));
    if (size < 1024) return payload;
    const encoding = preferredEncoding(request.headers['accept-encoding']);
    if (!encoding) return payload;
    reply.header('content-encoding', encoding);
    if (!webFile) varyEncoding(reply);
    reply.removeHeader('content-length');
    if (body instanceof Readable) {
      reply.removeHeader('accept-ranges');
      if (
        webAsset &&
        encoding === 'br' &&
        body instanceof ReadStream &&
        typeof body.path === 'string'
      ) {
        const bytes = prebuilt.get(body.path);
        if (bytes) {
          body.destroy();
          return bytes;
        }
      }
      const compressed =
        encoding === 'br' ? createBrotliCompress(brotliOptions) : createGzip(gzipOptions);
      body.once('error', (error: Error) => compressed.destroy(error));
      compressed.once('close', () => body.destroy());
      return body.pipe(compressed);
    }
    return encoding === 'br'
      ? compressBrotli(body, brotliOptions)
      : compressGzip(body, gzipOptions);
  });
}
