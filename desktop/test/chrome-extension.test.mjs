import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import {
  CHROME_NATIVE_HOST_NAME,
  DEFAULT_EXTENSION_ID,
  createChromeExtensionBridge,
} from '../main/chrome-extension.mjs';
import { createNativeFrameReader, encodeNativeMessage } from '../main/chrome-native-host.mjs';
import { checkPublicHttpUrl } from '../../extension/chrome/url-guard.js';

test('extension url guard allows public https/http and blocks local/private targets', () => {
  assert.equal(checkPublicHttpUrl('https://vercel.com/billing').ok, true);
  assert.equal(checkPublicHttpUrl('http://example.com').ok, true);
  assert.equal(checkPublicHttpUrl('http://localhost:3000').ok, false);
  assert.equal(checkPublicHttpUrl('http://localhost.:3000').ok, false);
  assert.equal(checkPublicHttpUrl('http://127.0.0.1:8080').ok, false);
  assert.equal(checkPublicHttpUrl('http://10.0.0.1/admin').ok, false);
  assert.equal(checkPublicHttpUrl('http://192.168.1.5').ok, false);
  assert.equal(checkPublicHttpUrl('http://[::1]:8000').ok, false);
  assert.equal(checkPublicHttpUrl('http://[::ffff:127.0.0.1]/').ok, false);
  assert.equal(checkPublicHttpUrl('http://[::ffff:c0a8:101]/').ok, false);
  assert.equal(checkPublicHttpUrl('http://printer.local').ok, false);
  assert.equal(checkPublicHttpUrl('http://printer.local.').ok, false);
  assert.equal(checkPublicHttpUrl('http://router.lan').ok, false);
  assert.equal(checkPublicHttpUrl('http://router.lan.').ok, false);
  assert.equal(checkPublicHttpUrl('file:///etc/passwd').ok, false);
  assert.equal(checkPublicHttpUrl('chrome://extensions').ok, false);
});

test('desktop chrome bridge pairs with real native messaging host process end to end', async () => {
  const root = mkdtempSync(join(tmpdir(), 'nod-chrome-test-'));
  const stateDir = join(root, 'state');
  const manifestDir = join(root, 'manifests');
  const extensionSource = resolve(import.meta.dirname, '../../extension/chrome');
  const extensionDir = join(root, 'chrome-extension', 'Nod for Chrome');
  const shownFolders = [];
  const extensionId = 'abcdefghijklmnopabcdefghijklmnop';
  const bridge = createChromeExtensionBridge({
    stateDir,
    manifestDir,
    extensionId,
    writeWindowsRegistry: false,
    extensionSource,
    extensionDir,
    showExtension: (path) => shownFolders.push(path),
  });

  try {
    await bridge.ready;
    const manifestPath = join(manifestDir, `${CHROME_NATIVE_HOST_NAME}.json`);
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    assert.deepEqual(manifest.allowed_origins, [`chrome-extension://${extensionId}/`]);
    assert.equal(manifest.type, 'stdio');

    if (process.platform !== 'win32') {
      const mode = statSync(bridge.tokenFile).mode & 0o777;
      assert.equal(mode, 0o600);
    }

    const connectStatus = await bridge.request({ op: 'connect' });
    assert.equal(connectStatus.opened, true);
    assert.deepEqual(shownFolders, [extensionDir]);
    const installed = JSON.parse(readFileSync(join(extensionDir, 'manifest.json'), 'utf8'));
    const installedId = createHash('sha256')
      .update(Buffer.from(installed.key, 'base64'))
      .digest('hex')
      .slice(0, 32)
      .replace(/./g, (digit) => String.fromCharCode(97 + parseInt(digit, 16)));
    assert.equal(installedId, DEFAULT_EXTENSION_ID);

    await new Promise((resolveRejectTest) => {
      const badClient = createConnection(bridge.socketPath);
      badClient.on('connect', () => {
        badClient.write(`${JSON.stringify({ type: 'auth', token: 'wrong-token' })}\n`);
      });
      badClient.on('close', () => resolveRejectTest());
    });
    assert.equal(bridge.status().connected, false);

    const hostScript = resolve(import.meta.dirname, '../main/chrome-native-host.mjs');
    const child = spawn(process.execPath, [hostScript], {
      env: {
        ...process.env,
        NOD_CHROME_STATE_DIR: stateDir,
        NOD_CHROME_SOCKET: bridge.socketPath,
        NOD_CHROME_TOKEN_FILE: bridge.tokenFile,
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const received = [];
    const reader = createNativeFrameReader(
      (msg) => {
        received.push(msg);
        if (msg.request?.op === 'open') {
          child.stdin.write(
            encodeNativeMessage({
              type: 'response',
              id: msg.id,
              result: { tabId: 42, url: msg.request.url, title: 'Vercel Billing' },
            }),
          );
        } else if (msg.request?.op === 'stop') {
          child.stdin.write(
            encodeNativeMessage({
              type: 'response',
              id: msg.id,
              result: { stopped: true },
            }),
          );
        } else if (msg.request?.op === 'disconnect') {
          child.stdin.write(
            encodeNativeMessage({
              type: 'response',
              id: msg.id,
              result: { disconnected: true },
            }),
          );
        }
      },
      (err) => {
        throw err;
      },
    );
    child.stdout.on('data', reader);

    child.stdin.write(
      encodeNativeMessage({
        type: 'hello',
        extensionId,
        version: '0.1.0',
        profileName: 'Work Chrome',
      }),
    );

    const deadline = Date.now() + 3000;
    while (bridge.status().profileName === null && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(bridge.status().connected, true);
    assert.equal(bridge.status().profileName, 'Work Chrome');
    assert.equal(bridge.status().extensionVersion, '0.1.0');

    const openResult = await bridge.request({ op: 'open', url: 'https://vercel.com/billing' });
    assert.equal(openResult.tabId, 42);
    assert.equal(bridge.status().activeTab?.host, 'vercel.com');

    const stopResult = await bridge.request({ op: 'stop' });
    assert.equal(stopResult.stopped, true);
    assert.equal(bridge.status().activeTab, null);

    const disconnectResult = await bridge.request({ op: 'disconnect' });
    assert.equal(disconnectResult.disconnected, true);
    assert.equal(bridge.status().connected, false);

    child.kill();
    await assert.rejects(bridge.request({ op: 'tabs' }), /EXTENSION_NOT_CONNECTED/);

    const blockedHost = spawn(process.execPath, [hostScript], {
      env: {
        ...process.env,
        NOD_CHROME_STATE_DIR: stateDir,
        NOD_CHROME_SOCKET: bridge.socketPath,
        NOD_CHROME_TOKEN_FILE: bridge.tokenFile,
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const blockedMessages = [];
    blockedHost.stdout.on(
      'data',
      createNativeFrameReader(
        (msg) => blockedMessages.push(msg),
        (err) => {
          throw err;
        },
      ),
    );
    await new Promise((resolveExit) => blockedHost.once('exit', () => resolveExit()));
    assert.equal(bridge.status().connected, false);
    assert.deepEqual(blockedMessages, [{ type: 'disconnected' }]);

    await bridge.close();
    writeFileSync(join(extensionDir, 'background.js'), 'outdated');

    const restartedBridge = createChromeExtensionBridge({
      stateDir,
      manifestDir,
      extensionId,
      writeWindowsRegistry: false,
      extensionSource,
      extensionDir,
      showExtension: (path) => shownFolders.push(path),
    });
    try {
      await restartedBridge.ready;
      assert.equal(
        readFileSync(join(extensionDir, 'background.js'), 'utf8'),
        readFileSync(join(extensionSource, 'background.js'), 'utf8'),
      );
      const stillBlockedHost = spawn(process.execPath, [hostScript], {
        env: {
          ...process.env,
          NOD_CHROME_STATE_DIR: stateDir,
          NOD_CHROME_SOCKET: restartedBridge.socketPath,
          NOD_CHROME_TOKEN_FILE: restartedBridge.tokenFile,
        },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      const stillBlockedMessages = [];
      stillBlockedHost.stdout.on(
        'data',
        createNativeFrameReader(
          (msg) => stillBlockedMessages.push(msg),
          (err) => {
            throw err;
          },
        ),
      );
      await new Promise((resolveExit) => stillBlockedHost.once('exit', () => resolveExit()));
      assert.equal(restartedBridge.status().connected, false);
      assert.deepEqual(stillBlockedMessages, [{ type: 'disconnected' }]);

      const reconnectResult = await restartedBridge.request({ op: 'connect' });
      assert.equal(reconnectResult.opened, false);
      assert.equal(shownFolders.length, 1);

      const reconnectedHost = spawn(process.execPath, [hostScript], {
        env: {
          ...process.env,
          NOD_CHROME_STATE_DIR: stateDir,
          NOD_CHROME_SOCKET: restartedBridge.socketPath,
          NOD_CHROME_TOKEN_FILE: restartedBridge.tokenFile,
        },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      reconnectedHost.stdin.write(
        encodeNativeMessage({
          type: 'hello',
          extensionId,
          version: '0.1.0',
          profileName: 'Work Chrome',
        }),
      );
      const reconnectDeadline = Date.now() + 3000;
      while (!restartedBridge.status().connected && Date.now() < reconnectDeadline) {
        await new Promise((r) => setTimeout(r, 20));
      }
      assert.equal(restartedBridge.status().connected, true);
      reconnectedHost.kill();
    } finally {
      await restartedBridge.close();
    }
  } finally {
    await bridge.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('an extension update keeps the owner disconnected until they reconnect', async () => {
  const stored = { nod_chrome_disconnected: true };
  const listeners = {};
  const event = (name) => ({ addListener: (listener) => (listeners[name] = listener) });
  let connections = 0;
  globalThis.chrome = {
    runtime: {
      id: DEFAULT_EXTENSION_ID,
      getManifest: () => ({ version: '0.1.0' }),
      connectNative: () => {
        connections += 1;
        return { postMessage() {}, onMessage: event('host'), onDisconnect: event('hostGone') };
      },
      onMessage: event('message'),
      onInstalled: event('installed'),
      onStartup: event('startup'),
    },
    storage: {
      local: {
        get: async (key) => ({ [key]: stored[key] }),
        set: async (values) => void Object.assign(stored, values),
      },
    },
    tabs: { onRemoved: event('tabRemoved') },
  };
  try {
    await import('../../extension/chrome/background.js');
    listeners.installed({ reason: 'update' });
    await new Promise((settled) => setTimeout(settled, 20));
    assert.equal(connections, 0);
    assert.equal(stored.nod_chrome_disconnected, true);

    await new Promise((replied) => listeners.message({ type: 'popup_reconnect' }, null, replied));
    await new Promise((settled) => setTimeout(settled, 20));
    assert.equal(connections, 1);
  } finally {
    delete globalThis.chrome;
  }
});

test(
  'a failed extension update keeps the installed version whole and says why',
  { skip: process.platform === 'win32' || process.getuid?.() === 0 },
  async () => {
    const root = mkdtempSync(join(tmpdir(), 'nod-chrome-test-'));
    const extensionSource = join(root, 'source');
    const extensionDir = join(root, 'chrome-extension', 'Nod for Chrome');
    const stateDir = join(root, 'state');
    const files = ['background.js', 'manifest.json', 'popup.js'];
    const release = (version) =>
      files.forEach((file) => writeFileSync(join(extensionSource, file), version));
    const installed = () => files.map((file) => readFileSync(join(extensionDir, file), 'utf8'));
    const shownFolders = [];
    let bridge;
    const start = async () => {
      await bridge?.close();
      bridge = createChromeExtensionBridge({
        stateDir,
        registerManifest: false,
        extensionSource,
        extensionDir,
        showExtension: (path) => shownFolders.push(path),
      });
      await bridge.ready;
    };

    try {
      mkdirSync(extensionSource);
      release('1');
      await start();
      await bridge.request({ op: 'connect' });
      assert.deepEqual(installed(), ['1', '1', '1']);

      release('2');
      chmodSync(extensionSource, 0o555);
      await start();
      chmodSync(extensionSource, 0o755);
      chmodSync(join(stateDir, 'extension-next'), 0o755);
      assert.deepEqual(installed(), ['1', '1', '1']);
      assert.match(bridge.status().extensionError, /Could not update .*EACCES.*rename/);

      execFileSync('mkfifo', [join(extensionSource, 'uncopyable')]);
      await start();
      assert.deepEqual(installed(), ['1', '1', '1']);
      assert.match(bridge.status().extensionError, /Could not update .*FIFO/);
      await assert.rejects(bridge.request({ op: 'connect' }), /Could not prepare .*FIFO/);
      assert.deepEqual(installed(), ['1', '1', '1']);
      assert.equal(shownFolders.length, 1);

      rmSync(join(extensionSource, 'uncopyable'));
      await bridge.request({ op: 'connect' });
      assert.deepEqual(installed(), ['2', '2', '2']);
      assert.equal(bridge.status().extensionError, null);

      renameSync(extensionDir, join(stateDir, 'extension-previous'));
      release('3');
      await start();
      assert.deepEqual(installed(), ['3', '3', '3']);
    } finally {
      await bridge?.close();
      rmSync(root, { recursive: true, force: true });
    }
  },
);
