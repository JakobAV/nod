import http from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const requestBytes = 65_536;
const replyBytes = 16 * 1024 * 1024;
const idleExecutionMs = 300_000;

const failure = (status, message) => Object.assign(new Error(message), { status });
const engineFailure = (error) =>
  error.status
    ? error
    : failure(502, `Runtime unavailable (${error.code || 'unreadable reply from Docker'}).`);

async function readReply(incoming) {
  const text = await readText(incoming, replyBytes);
  if (incoming.statusCode < 400) return text ? JSON.parse(text) : {};
  let reason = text;
  try {
    reason = JSON.parse(text).message;
  } catch {}
  throw failure(
    incoming.statusCode,
    String(reason || 'Docker refused the operation without a reason.')
      .replace(/\/[^\s"':]*\/[^\s"':]*/g, '[path]')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(-500),
  );
}

export function createRuntimeProxy({
  socketPath = '/var/run/docker.sock',
  workspace = process.env.WORKSPACE_CONTAINER,
  browser = process.env.BROWSER_CONTAINER,
  recoveryMs = 20_000,
} = {}) {
  if (!/^nod-workspace-[a-zA-Z0-9_-]+$/.test(workspace || ''))
    throw new Error('A workspace container is required.');
  if (!/^nod-browser-[a-zA-Z0-9_-]+$/.test(browser || ''))
    throw new Error('A browser container is required.');
  const executions = new Map();
  const settling = new Map();
  const send = (method, path, body, headers) => {
    const bytes = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
    const upstream = http.request({
      socketPath,
      path,
      method,
      headers: {
        ...(bytes && { 'Content-Type': 'application/json', 'Content-Length': bytes.length }),
        ...headers,
      },
    });
    upstream.end(bytes);
    return upstream;
  };
  const engine = (method, path, body) =>
    new Promise((resolve, reject) => {
      const fail = (error) => reject(engineFailure(error));
      send(method, path, body)
        .on('error', fail)
        .on('response', (incoming) => readReply(incoming).then(resolve, fail));
    });
  const settle = async (name, deadline) => {
    while (true) {
      const found = await engine('GET', `/containers/${name}/json`);
      const network = /^container:([a-f0-9]{64})$/.exec(found.HostConfig?.NetworkMode)?.[1];
      const shared = network && (await settle(network, deadline));
      const { Running, Restarting, Paused, StartedAt, Health } = found.State;
      const late = Date.now() > deadline;
      if (shared && !['healthy', undefined].includes(shared.State.Health?.Status))
        throw failure(409, 'The workspace waits for its network rules, which are not ready.');
      if (Paused || late) return found;
      if (!Running && !Restarting) await engine('POST', `/containers/${name}/start`);
      else if (shared && Date.parse(StartedAt) < Date.parse(shared.State.StartedAt))
        await engine('POST', `/containers/${name}/restart?t=2`);
      else if (Running && !Restarting && Health?.Status !== 'starting') return found;
      else await delay(250);
    }
  };
  const settled = (name) => {
    if (!settling.has(name))
      settling.set(
        name,
        settle(name, Date.now() + recoveryMs).finally(() => settling.delete(name)),
      );
    return settling.get(name);
  };
  const reply = (response, status, value) => {
    response.writeHead(status, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(value));
  };
  const denied = (response) => response.writeHead(403).end('Runtime operation refused.');
  const start = (response, request, id, body) => {
    const upstream = send('POST', `/exec/${id}/start`, body, {
      Connection: 'Upgrade',
      Upgrade: 'tcp',
    });
    const fail = (error) => {
      if (response.headersSent) return response.destroy();
      const { status, message } = engineFailure(error);
      response.writeHead(status).end(message);
    };
    upstream.on('error', fail);
    upstream.on('response', (incoming) =>
      readReply(incoming).then(
        () => fail(failure(502, 'Docker did not open the command stream.')),
        fail,
      ),
    );
    upstream.on('upgrade', (_incoming, socket, head) => {
      const downstream = response.socket;
      if (!downstream) return socket.destroy();
      executions.set(id, Infinity);
      downstream.write(
        'HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: tcp\r\n\r\n',
      );
      if (head.length) downstream.write(head);
      socket.pipe(downstream);
      downstream.pipe(socket);
      socket.on('error', () => downstream.destroy());
      downstream.on('error', () => socket.destroy());
      socket.on('close', () => {
        if (executions.has(id)) executions.set(id, Date.now());
        if (!socket.readableEnded) downstream.destroy();
      });
      downstream.on('close', () => socket.destroy());
      request.resume();
    });
    response.on('close', () => upstream.destroy());
  };
  const handle = async (request, response, source = request) => {
    const path = request.url?.replace(/^\/v1\.\d+(?=\/)/, '') || '';
    const method = request.method;
    const now = Date.now();
    for (const [id, used] of executions) if (now - used > idleExecutionMs) executions.delete(id);
    try {
      if ((method === 'GET' || method === 'HEAD') && path === '/_ping') {
        response.writeHead(200, { 'API-Version': '1.44', 'Docker-Experimental': 'false' });
        return response.end('OK');
      }
      if (method === 'GET' && path === '/version')
        return reply(response, 200, { ApiVersion: '1.44', MinAPIVersion: '1.44' });
      const create = path.match(/^\/containers\/([^/]+)\/exec$/);
      const inspect = path.match(/^\/containers\/([^/]+)\/json$/);
      const execute = path.match(/^\/exec\/([a-f0-9]{64})\/(start|json)$/);
      if (method === 'GET' && inspect && [workspace, browser].includes(inspect[1])) {
        const { State } = await settled(inspect[1]);
        return reply(response, 200, {
          Id: inspect[1],
          Name: `/${inspect[1]}`,
          Config: { Tty: false },
          State: {
            Running: State.Running === true,
            Paused: State.Paused === true,
            Restarting: State.Restarting === true,
          },
        });
      }
      if (method === 'POST' && create && [workspace, browser].includes(create[1])) {
        if (executions.size >= 4096)
          return response.writeHead(503).end('Too many runtime commands are open.');
        const body = await readJson(await source);
        const allowed = new Set([
          'User',
          'WorkingDir',
          'Cmd',
          'AttachStdin',
          'AttachStdout',
          'AttachStderr',
          'Tty',
          'Privileged',
          'Env',
          'DetachKeys',
          'Detach',
        ]);
        const emptyEnv =
          body.Env === undefined ||
          body.Env === null ||
          (Array.isArray(body.Env) && !body.Env.length);
        if (
          Object.keys(body).some((key) => !allowed.has(key)) ||
          (body.Privileged !== undefined && body.Privileged !== false) ||
          (body.Detach !== undefined && body.Detach !== false) ||
          (body.Tty !== undefined && body.Tty !== false) ||
          (body.DetachKeys !== undefined && body.DetachKeys !== '') ||
          body.AttachStdin !== true ||
          body.AttachStdout !== true ||
          body.AttachStderr !== true ||
          !Array.isArray(body.Cmd) ||
          !body.Cmd.length ||
          body.Cmd.some((part) => typeof part !== 'string' || part.includes('\0'))
        )
          return denied(response);
        if (create[1] === browser) {
          const cmd = JSON.stringify(body.Cmd);
          if (
            !emptyEnv ||
            body.User !== 'node' ||
            (body.WorkingDir !== undefined && body.WorkingDir !== '') ||
            (cmd !== JSON.stringify(['node', '/app/bridge.mjs']) &&
              cmd !== JSON.stringify(['node', '/app/bridge.mjs', '--multiplex']))
          )
            return denied(response);
        } else if (body.User === 'node') {
          if (
            !emptyEnv ||
            (body.WorkingDir !== '/var/tmp' &&
              !/^\/workspace\/[0-9a-f-]{36}$/.test(body.WorkingDir || ''))
          )
            return denied(response);
        } else if (/^[2-5]\d{4}:1002$/.test(body.User || '')) {
          if (!emptyEnv || body.WorkingDir !== '/var/tmp') return denied(response);
        } else if (!isBotUser(body.User) || !allowedBotEnv(body.Env, body.WorkingDir))
          return denied(response);
        const { Id } = await engine('POST', path, body);
        if (!/^[a-f0-9]{64}$/.test(Id)) throw failure(502, 'Runtime execution could not start.');
        executions.set(Id, Date.now());
        return reply(response, 201, { Id });
      }
      if (!execute || !executions.has(execute[1])) return denied(response);
      if (execute[2] === 'start' && method === 'POST') {
        const body = await readJson(await source);
        if (
          Object.keys(body).some((key) => !['Detach', 'Tty'].includes(key)) ||
          body.Detach !== false ||
          body.Tty !== false
        )
          return denied(response);
        return start(response, request, execute[1], body);
      }
      if (execute[2] !== 'json' || method !== 'GET') return denied(response);
      const { ID, Running, ExitCode } = await engine('GET', path);
      if (Running === false) executions.delete(execute[1]);
      reply(response, 200, { ID, Running, ExitCode });
    } catch (error) {
      if (!response.headersSent)
        response
          .writeHead(error.status || 400)
          .end(error.status ? error.message : 'Invalid runtime request.');
    }
  };
  const gateway = http.createServer((request, response) => handle(request, response));
  gateway.on('upgrade', (request, socket, head) => {
    socket.on('error', () => socket.destroy());
    request.socket.setTimeout(10_000, () => socket.destroy());
    const response = new http.ServerResponse(request);
    response.assignSocket(socket);
    response.on('finish', () => socket.end());
    if (!request.complete || request.readableLength) {
      request.once('end', () => request.socket.setTimeout(0));
      if (head.length) socket.unshift(head);
      return handle(request, response);
    }
    const body = upgradeBody(request, socket, head);
    body.catch(() => {});
    handle(request, response, body);
  });
  gateway.headersTimeout = 10_000;
  gateway.requestTimeout = 30_000;
  gateway.maxHeadersCount = 32;
  return gateway;
}

function isBotUser(user) {
  const uid = Number(/^([1-9]\d{4,9}):1003$/.exec(user || '')?.[1]);
  return uid >= 60_000 && uid <= 1_000_000_000;
}

function allowedBotEnv(env, workdir) {
  if (!Array.isArray(env) || env.length !== 5 || env.some((value) => typeof value !== 'string'))
    return false;
  const match = /^HOME=(\/workspace\/([0-9a-f-]{36})\/bots\/[0-9a-f-]{36}\/\.home)$/.exec(env[0]);
  if (!match) return false;
  const [, home, thread] = match;
  if (workdir !== '/var/tmp' && workdir !== `/workspace/${thread}`) return false;
  return (
    env[1] === `NPM_CONFIG_PREFIX=${home}/.local` &&
    env[2] === `PIPX_HOME=${home}/.local/pipx` &&
    env[3] === `PIPX_BIN_DIR=${home}/.local/bin` &&
    env[4] ===
      `PATH=${home}/.local/bin:/opt/nod-artifacts/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin`
  );
}

function upgradeBody(request, socket, head) {
  const length = Number(request.headers['content-length'] ?? 0);
  if (!Number.isSafeInteger(length) || length < 0 || length > requestBytes)
    return Promise.reject(new Error('Invalid body length.'));
  return new Promise((resolve, reject) => {
    let data = head;
    const take = (chunk) => {
      if (chunk) data = Buffer.concat([data, chunk]);
      if (data.length < length) return;
      socket.off('data', take);
      socket.off('end', end);
      socket.pause();
      socket.setTimeout(0);
      if (data.length > length) socket.unshift(data.subarray(length));
      resolve([data.subarray(0, length)]);
    };
    const end = () => reject(new Error('The request body ended early.'));
    socket.on('data', take);
    socket.once('end', end);
    take();
  });
}

async function readText(stream, limit) {
  const chunks = [];
  let length = 0;
  for await (const chunk of stream) {
    length += chunk.length;
    if (length > limit) throw new Error('Message too large.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString();
}

async function readJson(stream) {
  const value = JSON.parse(await readText(stream, requestBytes));
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid body.');
  return value;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  createRuntimeProxy().listen(2375, '0.0.0.0');
