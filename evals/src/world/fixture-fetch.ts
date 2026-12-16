import { EventEmitter } from 'node:events';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';

const publicAddress = '93.184.216.34';
const loopbackHosts = new Set(['localhost', '127.0.0.1', '::1', '[::1]', 'host.docker.internal']);
const providerHosts = new Set([
  'api.openai.com',
  'api.anthropic.com',
  'openrouter.ai',
  'api.openrouter.ai',
  'api.typesafe.ai',
  'generativelanguage.googleapis.com',
  'aiplatform.googleapis.com',
  'api.x.ai',
  'api.groq.com',
  'api.cerebras.ai',
  'api.deepseek.com',
  'api.moonshot.ai',
  'api.moonshot.cn',
  'api.together.xyz',
  'integrate.api.nvidia.com',
  'api.mistral.ai',
  'getbifrost.ai',
]);

export interface FixtureFetchOptions {
  hermetic?: boolean;
  blockEgress?: boolean;
  modelHosts?: string[];
  onEgress?: (target: { transport: 'fetch' | 'https'; host: string; url: string }) => void;
}

function normalizeHost(host: string) {
  return host.toLowerCase().replace(/\.+$/, '');
}

export function isIgnoredEgressHost(host: string, providers: Set<string> = providerHosts) {
  const normalized = normalizeHost(host);
  return !normalized || loopbackHosts.has(normalized) || providers.has(normalized);
}

function decodeBodyText(body: RequestInit['body']): string | undefined {
  if (typeof body === 'string') return body;
  if (body instanceof Uint8Array) return new TextDecoder().decode(body);
  if (body instanceof ArrayBuffer) return new TextDecoder().decode(new Uint8Array(body));
  if (ArrayBuffer.isView(body))
    return new TextDecoder().decode(new Uint8Array(body.buffer, body.byteOffset, body.byteLength));
  if (body instanceof URLSearchParams) return body.toString();
  return undefined;
}

function hasWebSearchToolPayload(bodyText: string | undefined) {
  if (!bodyText || !bodyText.includes('web_search')) return false;
  try {
    const parsed = JSON.parse(bodyText) as { tools?: Array<{ type?: unknown }> };
    return (
      Array.isArray(parsed.tools) &&
      parsed.tools.some(
        (tool) =>
          typeof tool?.type === 'string' &&
          (tool.type === 'web_search' || tool.type.startsWith('web_search_')),
      )
    );
  } catch {
    return false;
  }
}

function isWebSearchProviderRequest(url: URL, body: RequestInit['body'], providers: Set<string>) {
  const host = url.hostname.toLowerCase();
  if (!providers.has(host)) return false;
  if (url.pathname.includes('/alpha/search')) return true;
  return hasWebSearchToolPayload(decodeBodyText(body));
}

function buildHttpsOptionsUrl(opts: https.RequestOptions): URL | undefined {
  const rawHost = String(opts.hostname ?? opts.host ?? '').replace(/:\d+$/, '');
  if (!rawHost) return undefined;
  const rawPath = String(opts.path ?? '/');
  const normalizedPath = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
  const queryIndex = normalizedPath.indexOf('?');
  const url = new URL(`https://${rawHost}`);
  url.pathname = queryIndex >= 0 ? normalizedPath.slice(0, queryIndex) : normalizedPath;
  url.search = queryIndex >= 0 ? normalizedPath.slice(queryIndex) : '';
  return url;
}

function blockedHttpsRequest(host: string, url: string) {
  const error = new Error(`Hermetic eval boundary blocked external egress to ${host} (${url}).`);
  const emitter = new EventEmitter() as http.ClientRequest;
  const noop = () => emitter;
  emitter.write = () => false;
  emitter.end = (() => {
    queueMicrotask(() => emitter.emit('error', error));
    return emitter;
  }) as http.ClientRequest['end'];
  emitter.destroy = (() => emitter) as http.ClientRequest['destroy'];
  emitter.setTimeout = noop as http.ClientRequest['setTimeout'];
  emitter.abort = () => {};
  return emitter;
}

export function routeFixtureHosts(
  hosts: string[],
  origin: string,
  options: FixtureFetchOptions = {},
) {
  const fixture = new Set(hosts.map((host) => host.toLowerCase()));
  const providers = new Set([
    ...providerHosts,
    ...(options.modelHosts ?? []).map(normalizeHost).filter(Boolean),
  ]);
  const blockEgress = Boolean(options.hermetic && (options.blockEgress ?? true));
  const checkEgress = (transport: 'fetch' | 'https', url: URL) => {
    if (!options.hermetic) return false;
    const host = url.hostname.toLowerCase();
    if (fixture.has(host) || isIgnoredEgressHost(host, providers)) return false;
    options.onEgress?.({ transport, host, url: url.href });
    return blockEgress;
  };
  const lookup = dns.promises.lookup;
  const realFetch = globalThis.fetch;
  const realRequest = https.request;
  https.request = ((...args: Parameters<typeof https.request>) => {
    const [first, second, third] = args as [unknown, unknown, unknown];
    const optionsOnly = typeof first === 'object' && first !== null && !(first instanceof URL);
    const target =
      typeof first === 'string' || first instanceof URL
        ? new URL(first)
        : optionsOnly && ('hostname' in first || 'host' in first)
          ? buildHttpsOptionsUrl(first as https.RequestOptions)
          : undefined;
    if (!target || !fixture.has(target.hostname.toLowerCase())) {
      if (target && checkEgress('https', target))
        return blockedHttpsRequest(target.hostname.toLowerCase(), target.href);
      return (realRequest as (...input: unknown[]) => ReturnType<typeof https.request>)(...args);
    }
    const requestOptions = (
      optionsOnly ? first : typeof second === 'object' && second ? second : {}
    ) as https.RequestOptions;
    const callback = (typeof second === 'function' ? second : third) as
      ((response: http.IncomingMessage) => void) | undefined;
    const {
      lookup: _lookup,
      agent: _agent,
      host: _host,
      hostname: _hostname,
      port: _port,
      protocol: _protocol,
      path: _path,
      ...rest
    } = requestOptions;
    const local = new URL(origin);
    local.pathname = target.pathname;
    local.search = target.search;
    return http.request(
      local,
      {
        ...rest,
        headers: { ...(rest.headers as Record<string, string>), 'x-fixture-host': target.host },
      },
      callback,
    );
  }) as typeof https.request;
  dns.promises.lookup = ((hostname: string, lookupOptions?: dns.LookupOptions) =>
    fixture.has(hostname.toLowerCase())
      ? Promise.resolve(
          lookupOptions?.all
            ? [{ address: publicAddress, family: 4 }]
            : { address: publicAddress, family: 4 },
        )
      : lookup(hostname, lookupOptions ?? {})) as typeof dns.promises.lookup;
  syncBuiltinESMExports();
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : undefined;
    const url = new URL(request?.url ?? String(input));
    const blockWebSearch = (host: string) => {
      options.onEgress?.({ transport: 'fetch', host: `${host}/web_search`, url: url.href });
      return Promise.reject(
        new Error(
          `Hermetic eval boundary blocked live web_search request via ${host} (${url.href}).`,
        ),
      );
    };
    if (options.hermetic && blockEgress) {
      if (isWebSearchProviderRequest(url, init?.body, providers))
        return blockWebSearch(url.hostname.toLowerCase());
      if (
        request &&
        init?.body === undefined &&
        providers.has(url.hostname.toLowerCase()) &&
        request.body !== null
      ) {
        const cloned = request.clone();
        return cloned.text().then((text) => {
          if (hasWebSearchToolPayload(text)) return blockWebSearch(url.hostname.toLowerCase());
          return realFetch(request, init);
        });
      }
    }
    if (!fixture.has(url.hostname.toLowerCase())) {
      if (checkEgress('fetch', url))
        return Promise.reject(
          new Error(
            `Hermetic eval boundary blocked external egress to ${url.hostname.toLowerCase()} (${url.href}).`,
          ),
        );
      return realFetch(input, init);
    }
    const { dispatcher: _dispatcher, ...requestInit } = (init ?? {}) as RequestInit & {
      dispatcher?: unknown;
    };
    const target = new URL(origin);
    target.pathname = url.pathname;
    target.search = url.search;
    if (request) {
      const routed = new Request(target, new Request(request, requestInit));
      routed.headers.set('x-fixture-host', url.host);
      return realFetch(routed);
    }
    const headers = new Headers(requestInit.headers);
    headers.set('x-fixture-host', url.host);
    return realFetch(target, { ...requestInit, headers });
  }) as typeof fetch;
  return () => {
    dns.promises.lookup = lookup;
    globalThis.fetch = realFetch;
    https.request = realRequest;
    syncBuiltinESMExports();
  };
}
