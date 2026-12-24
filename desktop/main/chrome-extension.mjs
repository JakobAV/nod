import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { cp, mkdir, rename, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { StringDecoder } from 'node:string_decoder';

export const CHROME_NATIVE_HOST_NAME = 'com.nod.chrome';
export const DEFAULT_EXTENSION_ID = 'ejkfgniaigdhakpgbfaldodabcokjnma';

function detectChromeInstalled(platform = process.platform) {
  if (platform === 'darwin') {
    return (
      existsSync('/Applications/Google Chrome.app') ||
      existsSync(join(homedir(), 'Applications', 'Google Chrome.app'))
    );
  }
  if (platform === 'win32') {
    const programFiles = process.env.PROGRAMFILES || 'C:\\Program Files';
    const programFilesX86 = process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)';
    const localAppData = process.env.LOCALAPPDATA || '';
    return [
      join(programFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      join(programFilesX86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      localAppData ? join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
    ].some((candidate) => candidate && existsSync(candidate));
  }
  return ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium'].some(
    (candidate) => existsSync(candidate),
  );
}

export function nativeMessagingHostsDir(platform = process.platform, home = homedir()) {
  if (platform === 'darwin') {
    return join(home, 'Library', 'Application Support', 'Google', 'Chrome', 'NativeMessagingHosts');
  }
  if (platform === 'linux') {
    return join(home, '.config', 'google-chrome', 'NativeMessagingHosts');
  }
  return null;
}

function nativeMessagingHostDirs(platform = process.platform, home = homedir()) {
  if (platform === 'linux') {
    return [
      join(home, '.config', 'google-chrome', 'NativeMessagingHosts'),
      join(home, '.config', 'chromium', 'NativeMessagingHosts'),
    ];
  }
  const single = nativeMessagingHostsDir(platform, home);
  return single ? [single] : [];
}

function shSingleQuote(value) {
  return `'${String(value).replace(/'/g, "'\\''")}'`;
}

function windowsCmdEscape(value) {
  return String(value).replace(/%/g, '%%');
}

function tokensMatch(expected, actual) {
  if (typeof actual !== 'string') return false;
  const left = Buffer.from(expected, 'utf8');
  const right = Buffer.from(actual, 'utf8');
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

function windowsCmdQuote(value) {
  return `"${String(value).replace(/"/g, '""')}"`;
}

export function createChromeExtensionBridge(options = {}) {
  const stateDir = resolve(options.stateDir || join(homedir(), '.nod', 'chrome-bridge'));
  const extensionId = options.extensionId || DEFAULT_EXTENSION_ID;
  const { extensionSource, extensionDir, showExtension } = options;
  const onStop = options.onStop;
  const hostScript = resolve(
    options.hostScript || join(import.meta.dirname, 'chrome-native-host.mjs'),
  );
  const nodePath = options.nodePath || process.execPath;
  const platform = options.platform || process.platform;
  const flatpakId =
    options.flatpakId !== undefined ? options.flatpakId : process.env.FLATPAK_ID || '';
  const registerManifest = options.registerManifest !== false;
  const manifestDirs = options.manifestDir
    ? [options.manifestDir]
    : nativeMessagingHostDirs(platform);

  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const token = randomBytes(32).toString('hex');
  const tokenFile = join(stateDir, 'chrome-bridge.token');
  const disconnectedFile = join(stateDir, 'chrome-bridge.disconnected');
  writeFileSync(tokenFile, `${token}\n`, { mode: 0o600 });

  const socketPath =
    platform === 'win32'
      ? `\\\\.\\pipe\\nod-chrome-${randomBytes(8).toString('hex')}`
      : join(stateDir, 'chrome-bridge.sock');
  if (platform !== 'win32' && existsSync(socketPath)) {
    rmSync(socketPath, { force: true });
  }

  let nativeHostRegistered = false;
  if (registerManifest) {
    try {
      if (platform === 'win32') {
        const launcherPath = join(stateDir, 'nod-chrome-host.cmd');
        const targetDir = manifestDirs[0] || stateDir;
        const manifestPath = join(targetDir, `${CHROME_NATIVE_HOST_NAME}.json`);
        mkdirSync(targetDir, { recursive: true });
        writeFileSync(
          launcherPath,
          `@echo off\r\nset "ELECTRON_RUN_AS_NODE=1"\r\nset "NOD_CHROME_STATE_DIR=${windowsCmdEscape(stateDir)}"\r\nset "NOD_CHROME_SOCKET=${windowsCmdEscape(socketPath)}"\r\nset "NOD_CHROME_TOKEN_FILE=${windowsCmdEscape(tokenFile)}"\r\n${windowsCmdQuote(windowsCmdEscape(nodePath))} ${windowsCmdQuote(windowsCmdEscape(hostScript))} %*\r\n`,
          'utf8',
        );
        const manifest = {
          name: CHROME_NATIVE_HOST_NAME,
          description: 'Nod Desktop Chrome browser bridge',
          path: launcherPath,
          type: 'stdio',
          allowed_origins: [`chrome-extension://${extensionId}/`],
        };
        writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
        if (options.writeWindowsRegistry !== false) {
          execFileSync(
            'reg.exe',
            [
              'add',
              `HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\${CHROME_NATIVE_HOST_NAME}`,
              '/ve',
              '/t',
              'REG_SZ',
              '/d',
              manifestPath,
              '/f',
            ],
            { stdio: 'ignore', windowsHide: true, timeout: 5000 },
          );
        }
        nativeHostRegistered = true;
      } else if (manifestDirs.length > 0) {
        const launcherPath = join(stateDir, 'nod-chrome-host.sh');
        const execLine =
          platform === 'linux' && flatpakId
            ? `exec flatpak run --env=ELECTRON_RUN_AS_NODE=1 --env=NOD_CHROME_STATE_DIR=${shSingleQuote(stateDir)} --env=NOD_CHROME_SOCKET=${shSingleQuote(socketPath)} --env=NOD_CHROME_TOKEN_FILE=${shSingleQuote(tokenFile)} --command=${shSingleQuote(nodePath)} ${shSingleQuote(flatpakId)} ${shSingleQuote(hostScript)}`
            : `export ELECTRON_RUN_AS_NODE=1\nexport NOD_CHROME_STATE_DIR=${shSingleQuote(stateDir)}\nexport NOD_CHROME_SOCKET=${shSingleQuote(socketPath)}\nexport NOD_CHROME_TOKEN_FILE=${shSingleQuote(tokenFile)}\nexec ${shSingleQuote(nodePath)} ${shSingleQuote(hostScript)}`;
        writeFileSync(launcherPath, `#!/bin/sh\n${execLine}\n`, { mode: 0o700 });
        chmodSync(launcherPath, 0o700);
        const manifest = {
          name: CHROME_NATIVE_HOST_NAME,
          description: 'Nod Desktop Chrome browser bridge',
          path: launcherPath,
          type: 'stdio',
          allowed_origins: [`chrome-extension://${extensionId}/`],
        };
        for (const dir of manifestDirs) {
          mkdirSync(dir, { recursive: true });
          writeFileSync(
            join(dir, `${CHROME_NATIVE_HOST_NAME}.json`),
            `${JSON.stringify(manifest, null, 2)}\n`,
            { mode: 0o644 },
          );
        }
        nativeHostRegistered = true;
      }
    } catch {
      nativeHostRegistered = false;
    }
  }

  let activeSocket = null;
  let disconnectedByNod = existsSync(disconnectedFile);
  let extensionInfo = {
    connected: false,
    extensionId: null,
    extensionVersion: null,
    profileName: null,
    activeTab: null,
  };
  const pending = new Map();

  function rejectPending(reason, step) {
    for (const [id, entry] of pending.entries()) {
      if (step && entry.step !== step) continue;
      clearTimeout(entry.timer);
      pending.delete(id);
      entry.reject(new Error(reason));
    }
  }

  function handleExtensionMessage(message) {
    if (!message || typeof message !== 'object') return;
    if (message.type === 'hello') {
      extensionInfo = {
        connected: true,
        extensionId: typeof message.extensionId === 'string' ? message.extensionId : extensionId,
        extensionVersion: typeof message.version === 'string' ? message.version : '0.1.0',
        profileName: typeof message.profileName === 'string' ? message.profileName : 'Chrome',
        activeTab: null,
      };
      return;
    }
    if (message.type === 'event') {
      if (message.event === 'stopped') {
        extensionInfo = { ...extensionInfo, activeTab: null };
        rejectPending('IN_FLIGHT_STOPPED: Stopped from Chrome while the step was running.');
        if (typeof onStop === 'function') void Promise.resolve(onStop()).catch(() => {});
      }
      return;
    }
    if (message.type === 'response' && typeof message.id === 'string') {
      const entry = pending.get(message.id);
      if (!entry) return;
      clearTimeout(entry.timer);
      pending.delete(message.id);
      if (message.error) entry.reject(new Error(String(message.error)));
      else
        entry.resolve(message.result && typeof message.result === 'object' ? message.result : {});
    }
  }

  const server = createServer((socket) => {
    let authenticated = false;
    const decoder = new StringDecoder('utf8');
    let buffer = '';

    socket.on('data', (chunk) => {
      buffer += decoder.write(chunk);
      let newline = buffer.indexOf('\n');
      while (newline !== -1) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (line) {
          let parsed;
          try {
            parsed = JSON.parse(line);
          } catch {
            socket.destroy();
            return;
          }
          if (!authenticated) {
            if (parsed?.type !== 'auth' || !tokensMatch(token, parsed.token)) {
              socket.destroy();
              return;
            }
            if (disconnectedByNod) {
              socket.end(`${JSON.stringify({ type: 'disconnected' })}\n`);
              return;
            }
            if (activeSocket && activeSocket !== socket && !activeSocket.destroyed) {
              socket.destroy();
              return;
            }
            authenticated = true;
            activeSocket = socket;
            extensionInfo = { ...extensionInfo, connected: true };
          } else {
            handleExtensionMessage(parsed);
          }
        }
        newline = buffer.indexOf('\n');
      }
    });

    const cleanup = () => {
      if (activeSocket === socket) {
        activeSocket = null;
        extensionInfo = {
          connected: false,
          extensionId: null,
          extensionVersion: null,
          profileName: null,
          activeTab: null,
        };
        rejectPending('IN_FLIGHT_DISCONNECTED: Chrome disconnected while the step was running.');
      }
    };

    socket.on('close', cleanup);
    socket.on('error', cleanup);
  });

  const nextExtension = join(stateDir, 'extension-next');
  const previousExtension = join(stateDir, 'extension-previous');
  const discard = (path) => rm(path, { recursive: true, force: true });
  let extensionError = null;
  let installing;

  async function replaceExtension() {
    try {
      await discard(nextExtension);
      await cp(extensionSource, nextExtension, { recursive: true });
      await mkdir(dirname(extensionDir), { recursive: true });
      const replacing = existsSync(extensionDir);
      if (replacing) {
        await discard(previousExtension);
        await rename(extensionDir, previousExtension);
      }
      try {
        await rename(nextExtension, extensionDir);
      } catch (error) {
        if (replacing) await rename(previousExtension, extensionDir);
        throw error;
      }
      extensionError = null;
      await discard(previousExtension).catch(() => {});
    } finally {
      await discard(nextExtension).catch(() => {});
    }
  }

  function installExtension() {
    installing ??= replaceExtension().finally(() => {
      installing = undefined;
    });
    return installing;
  }

  async function refreshExtension() {
    try {
      if (!existsSync(extensionDir)) {
        if (!existsSync(previousExtension)) return;
        await rename(previousExtension, extensionDir);
      }
      await installExtension();
    } catch (error) {
      extensionError = `Could not update the Nod Chrome extension. Restart Nod to try again. ${error.message}`;
    }
  }

  const listening = new Promise((resolveReady, rejectReady) => {
    server.once('error', rejectReady);
    server.listen(socketPath, () => {
      server.removeListener('error', rejectReady);
      if (platform !== 'win32') {
        try {
          chmodSync(socketPath, 0o600);
        } catch {}
      }
      resolveReady();
    });
  });
  const ready = Promise.all([listening, refreshExtension()]);

  function status() {
    return {
      chromeInstalled: detectChromeInstalled(platform),
      nativeHostRegistered,
      connected: extensionInfo.connected && Boolean(activeSocket && !activeSocket.destroyed),
      extensionVersion: extensionInfo.extensionVersion,
      profileName: extensionInfo.profileName,
      activeTab: extensionInfo.activeTab,
      extensionError,
    };
  }

  function sendToExtension(request, timeoutMs = 40_000) {
    if (typeof request?.deadline === 'number' && Date.now() > request.deadline) {
      return Promise.reject(new Error('CANCELLED: Chrome step expired before it could run.'));
    }
    if (!activeSocket || activeSocket.destroyed || !extensionInfo.connected) {
      return Promise.reject(
        new Error(
          'EXTENSION_NOT_CONNECTED: Connect the Nod Chrome extension in Settings > Computer use before using your Chrome browser.',
        ),
      );
    }
    const id = randomUUID();
    const step = typeof request?.step === 'string' ? request.step : undefined;
    return new Promise((resolveRequest, rejectRequest) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        rejectRequest(new Error('Chrome extension did not respond in time.'));
      }, timeoutMs);
      pending.set(id, { resolve: resolveRequest, reject: rejectRequest, timer, step });
      try {
        activeSocket.write(`${JSON.stringify({ id, request })}\n`);
      } catch (error) {
        clearTimeout(timer);
        pending.delete(id);
        rejectRequest(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  async function request(input) {
    await ready;
    const op = typeof input?.op === 'string' ? input.op : '';
    if (op === 'status') return status();
    if (op === 'connect') {
      const wasDisconnected = disconnectedByNod;
      disconnectedByNod = false;
      try {
        rmSync(disconnectedFile, { force: true });
      } catch {}
      if (!wasDisconnected) {
        try {
          if (extensionError || !existsSync(extensionDir)) await installExtension();
        } catch (error) {
          throw new Error(`Could not prepare the Nod Chrome extension folder. ${error.message}`);
        }
        showExtension(extensionDir);
      }
      return { ...status(), opened: !wasDisconnected };
    }
    if (op === 'idle') {
      extensionInfo = { ...extensionInfo, activeTab: null };
      if (activeSocket && !activeSocket.destroyed) {
        await sendToExtension({ op: 'idle' }, 3000).catch(() => {});
      }
      return { idle: true, ...status() };
    }
    if (op === 'cancel') {
      const step = typeof input?.step === 'string' ? input.step : undefined;
      if (step) {
        rejectPending('IN_FLIGHT_CANCELLED: Chrome step cancelled while running.', step);
        if (activeSocket && !activeSocket.destroyed) {
          await sendToExtension({ op: 'cancel', step }, 3000).catch(() => {});
        }
        return { cancelled: true, ...status() };
      }
      extensionInfo = { ...extensionInfo, activeTab: null };
      rejectPending('IN_FLIGHT_CANCELLED: Chrome work cancelled while running.');
      if (activeSocket && !activeSocket.destroyed) {
        await sendToExtension({ op: 'cancel' }, 3000).catch(() => {});
      }
      return { cancelled: true, ...status() };
    }
    if (op === 'stop') {
      extensionInfo = { ...extensionInfo, activeTab: null };
      rejectPending('IN_FLIGHT_STOPPED: Stopped by owner while the step was running.');
      if (activeSocket && !activeSocket.destroyed) {
        await sendToExtension({ op: 'stop' }, 5000).catch(() => {});
      }
      return { stopped: true, ...status() };
    }
    if (op === 'disconnect') {
      disconnectedByNod = true;
      try {
        writeFileSync(disconnectedFile, '1\n', { mode: 0o600 });
      } catch {}
      const socket = activeSocket;
      if (socket && !socket.destroyed) {
        await sendToExtension({ op: 'disconnect' }, 3000).catch(() => {});
        if (!socket.destroyed) socket.destroy();
      }
      activeSocket = null;
      extensionInfo = {
        connected: false,
        extensionId: null,
        extensionVersion: null,
        profileName: null,
        activeTab: null,
      };
      rejectPending('IN_FLIGHT_DISCONNECTED: Chrome was disconnected while the step was running.');
      return { disconnected: true, ...status() };
    }
    const result = await sendToExtension(input);
    if (result && typeof result.tabId === 'number' && typeof result.url === 'string') {
      let host = '';
      try {
        host = new URL(result.url).hostname;
      } catch {}
      extensionInfo = {
        ...extensionInfo,
        activeTab: {
          tabId: result.tabId,
          url: result.url,
          host,
          title: typeof result.title === 'string' ? result.title : '',
        },
      };
    } else if (op === 'close') {
      extensionInfo = { ...extensionInfo, activeTab: null };
    }
    return result;
  }

  async function close() {
    rejectPending('Chrome bridge shut down.');
    if (activeSocket && !activeSocket.destroyed) activeSocket.destroy();
    activeSocket = null;
    await new Promise((resolveClose) => server.close(() => resolveClose()));
    if (platform !== 'win32' && existsSync(socketPath)) {
      rmSync(socketPath, { force: true });
    }
    if (existsSync(tokenFile)) {
      rmSync(tokenFile, { force: true });
    }
  }

  return {
    ready,
    socketPath,
    tokenFile,
    status,
    request,
    close,
  };
}
