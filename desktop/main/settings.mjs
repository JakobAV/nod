import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { access, mkdir, open, readFile, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, resolve } from 'node:path';
import { readState, setAside, writeState } from '../runtime/files.mjs';

const preferenceFields = ['launchAtLogin', 'notifications'];
const onboardingPreferenceSteps = ['notifications', 'launchAtLogin', 'complete'];
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export function desktopContentPolicy(posthogHost) {
  return `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data: blob:; font-src 'self' data:; connect-src 'self' ${new URL(posthogHost).origin}; media-src 'self' https: data: blob:; frame-src 'self' blob: data: https://www.openstreetmap.org; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`;
}

export function setupResource(value) {
  try {
    const url = new URL(value);
    if (
      url.protocol === 'nod-setup:' &&
      url.hostname === 'app' &&
      !url.username &&
      !url.password &&
      !url.port &&
      [
        '/index.html',
        '/launch.js',
        '/setup.js',
        '/setup.css',
        '/InterVariable.woff2',
        '/nod-logo.png',
      ].includes(url.pathname)
    )
      return url.pathname.slice(1);
  } catch {}
}

export function serverOrigin(value) {
  try {
    if (typeof value !== 'string' || value.length > 2048) throw new Error();
    const url = new URL(value.trim());
    if (
      (url.protocol !== 'https:' &&
        !(
          url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
        )) ||
      url.username ||
      url.password ||
      url.pathname !== '/' ||
      url.search ||
      url.hash
    )
      throw new Error();
    return url.origin;
  } catch {
    throw new Error('Enter an HTTPS server address, or a localhost address for an SSH tunnel.');
  }
}

export function serverToken(value) {
  const token = typeof value === 'string' ? value.trim() : '';
  if (!/^[A-Za-z0-9_-]{43,}$/.test(token))
    throw new Error('Enter the authentication token configured on your server.');
  return token;
}

const record = (input) => Boolean(input) && typeof input === 'object' && !Array.isArray(input);
const boolean = (input) => typeof input === 'boolean';

const savedFields = {
  theme: (input) => ['system', 'light', 'dark'].includes(input),
  launchAtLogin: boolean,
  notifications: boolean,
  notificationSound: boolean,
  keepAwake: boolean,
  onboardingCompleted: boolean,
  onboardingPreferenceStep: (input) => onboardingPreferenceSteps.includes(input),
  zoomFactor: (input) => Number.isFinite(input) && input >= 0.25 && input <= 5,
  computerDirectory: (input) =>
    typeof input === 'string' &&
    input.length <= 4096 &&
    isAbsolute(input) &&
    resolve(input) === input,
  keptOnNotice: (input) => input === true,
  announcedPackageVersion: (input) => typeof input === 'string' && versionPattern.test(input),
  vaultKeyReplaced: (input) => input === true,
  serverUrl: (input) => {
    try {
      return serverOrigin(input) === input;
    } catch {
      return false;
    }
  },
  welcome: (input) =>
    record(input) &&
    Object.keys(input).every((field) =>
      ['usageData', 'continued', 'acknowledged'].includes(field),
    ) &&
    boolean(input.usageData) &&
    boolean(input.continued) &&
    (input.acknowledged === undefined || (input.acknowledged === true && input.continued)),
};

function legibleFields(text) {
  const { vaultKey, serverToken, ...fields } = Object.fromEntries(
    Array.from(
      text.matchAll(/"(\w+)"\s*:\s*("[^"\\\n]*"|true|false|\d+(?:\.\d+)?(?=\s*[,}]))/g),
      ([, field, value]) => [field, JSON.parse(value)],
    ),
  );
  return {
    ...Object.fromEntries(Object.entries(fields).filter(([field]) => savedFields[field])),
    secrets: { vaultKey, serverToken },
  };
}

function restoreSettings({ secrets, ...fields }) {
  const value = {
    theme: 'system',
    launchAtLogin: false,
    notifications: false,
    onboardingPreferenceStep: 'launchAtLogin',
    secrets: {},
  };
  let complete = record(secrets);
  for (const [field, input] of Object.entries(fields))
    if (!Object.hasOwn(savedFields, field) || savedFields[field](input)) value[field] = input;
    else complete = false;
  for (const [field, input] of Object.entries(secrets ?? {}))
    if (typeof input === 'string' && input) value.secrets[field] = input;
    else complete = false;
  if (value.onboardingCompleted) value.onboardingPreferenceStep = 'complete';
  return { value, complete };
}

export function createSettingsStore(
  path,
  encryption,
  platform = process.platform,
  onRepair = () => {},
) {
  let current;
  let unsynced = false;
  let writing = Promise.resolve();
  async function durable() {
    if (!unsynced) return;
    if (process.platform !== 'win32') {
      const directory = await realpath(dirname(path));
      for (let parent = directory; ; parent = dirname(parent)) {
        if (parent !== directory) {
          try {
            await access(parent, constants.W_OK);
          } catch (error) {
            if (['EACCES', 'EPERM', 'EROFS'].includes(error.code)) break;
            throw error;
          }
        }
        const handle = await open(parent, 'r');
        try {
          await handle.sync();
        } finally {
          await handle.close();
        }
        if (dirname(parent) === parent) break;
      }
    }
    unsynced = false;
  }
  function exclusive(action) {
    const operation = writing.then(async () => {
      await durable();
      return action();
    });
    writing = operation.catch(() => {});
    return operation;
  }
  async function write(value) {
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    const { onboardingCompleted, ...saved } = { ...value, version: 2 };
    await writeState(path, saved);
    current = saved;
    unsynced = true;
    await durable();
  }
  async function read() {
    if (current) return current;
    try {
      const saved = await readState(path, record);
      const { value, complete } = restoreSettings(
        saved === null
          ? legibleFields(await readFile(path, 'utf8'))
          : (saved ?? { version: 2, secrets: {} }),
      );
      if (saved !== null && complete) {
        current = value;
        unsynced = saved !== undefined;
      } else {
        await setAside(path, { copy: true });
        await write(value);
        onRepair();
      }
    } catch (cause) {
      throw Object.assign(new Error('Nod could not read its saved settings.', { cause }), {
        code: 'NOD_SETTINGS_UNREADABLE',
      });
    }
    await durable();
    return current;
  }
  const vaultKeyLost = () =>
    Object.assign(
      new Error('Nod could not unlock the key for your saved logins, models and app connections.'),
      { code: 'NOD_VAULT_KEY_LOST' },
    );
  const keyStoreMessage =
    platform === 'darwin'
      ? 'Unlock your Mac keychain, then quit and reopen Nod.'
      : 'Unlock your system key store, then try again.';
  async function available() {
    try {
      if (
        !(platform === 'darwin'
          ? await encryption.isAsyncEncryptionAvailable()
          : encryption.isEncryptionAvailable()) ||
        encryption.getSelectedStorageBackend?.() === 'basic_text'
      )
        throw new Error();
    } catch {
      throw Object.assign(new Error(keyStoreMessage), { code: 'NOD_KEY_STORE_UNAVAILABLE' });
    }
  }
  async function protect(value) {
    try {
      await available();
      return (
        platform === 'darwin'
          ? await encryption.encryptStringAsync(value)
          : encryption.encryptString(value)
      ).toString('base64');
    } catch {
      throw Object.assign(new Error(keyStoreMessage), { code: 'NOD_KEY_STORE_UNAVAILABLE' });
    }
  }
  async function reveal(field, failure) {
    const value = current.secrets[field];
    if (!value) return '';
    await available();
    try {
      if (platform === 'darwin') {
        const ciphertext = Buffer.from(value, 'base64');
        const { result } = await encryption.decryptStringAsync(ciphertext);
        if (!(await encryption.encryptStringAsync(result)).equals(ciphertext))
          throw new Error(keyStoreMessage);
        return result;
      }
      return encryption.decryptString(Buffer.from(value, 'base64'));
    } catch {
      if (platform === 'darwin' && encryption.decryptLegacyStringAsync) {
        let result;
        let replacement;
        try {
          result = await encryption.decryptLegacyStringAsync(Buffer.from(value, 'base64'));
          if (
            field === 'vaultKey'
              ? Buffer.from(result, 'base64').length !== 32 ||
                Buffer.from(result, 'base64').toString('base64') !== result
              : !/^[A-Za-z0-9_-]{43,}$/.test(result)
          )
            throw new Error();
          replacement = await protect(result);
          if (
            (await encryption.decryptStringAsync(Buffer.from(replacement, 'base64'))).result !==
            result
          )
            throw new Error();
        } catch (error) {
          if (error.code === 'NOD_KEY_STORE_UNAVAILABLE') throw error;
          replacement = undefined;
        }
        if (replacement) {
          await write({
            ...current,
            secrets: { ...current.secrets, [field]: replacement },
          });
          return result;
        }
      }
      await protect('nod');
      throw failure;
    }
  }
  async function saveNewKey(value) {
    const vaultKey = await protect(randomBytes(32).toString('base64'));
    await write({ ...value, secrets: { ...value.secrets, vaultKey } });
  }
  function redacted(value) {
    return {
      launchAtLogin: value.launchAtLogin,
      notifications: value.notifications,
      notificationSound: value.notificationSound === true,
      keepAwake: value.keepAwake ?? true,
      theme: value.theme,
      zoomFactor: value.zoomFactor ?? 1,
      ...(value.serverUrl ? { serverUrl: value.serverUrl } : {}),
      ...(value.welcome ? { welcome: { ...value.welcome } } : {}),
      onboardingPreferenceStep:
        value.onboardingPreferenceStep === 'complete' ? 'complete' : 'launchAtLogin',
    };
  }
  return {
    get() {
      return exclusive(async () => redacted(await read()));
    },
    computerDirectory() {
      return exclusive(async () => (await read()).computerDirectory);
    },
    announcedPackageVersion() {
      return exclusive(async () => (await read()).announcedPackageVersion);
    },
    saveAnnouncedPackageVersion(version) {
      return exclusive(async () => {
        if (!savedFields.announcedPackageVersion(version))
          throw new Error('The announced update version is invalid.');
        await write({ ...(await read()), announcedPackageVersion: version });
      });
    },
    hasSavedKeys() {
      return exclusive(async () => Object.keys((await read()).secrets).length > 0);
    },
    connection() {
      return exclusive(async () => {
        const { serverUrl: url, secrets } = await read();
        if (!url && !secrets.serverToken) return null;
        const failure = Object.assign(
          new Error(
            url
              ? 'Nod could not unlock your saved server token. Reconnect with your server’s authentication token.'
              : 'Nod could not read your saved server address. Reconnect with your server’s address and authentication token.',
          ),
          { code: 'NOD_SERVER_TOKEN_UNAVAILABLE' },
        );
        if (!url || !secrets.serverToken) throw failure;
        return { url, token: await reveal('serverToken', failure) };
      });
    },
    saveConnection(input) {
      return exclusive(async () => {
        const previous = await read();
        const value = { ...previous, secrets: { ...previous.secrets } };
        if (input === null) {
          delete value.serverUrl;
          delete value.secrets.serverToken;
        } else {
          if (
            !input ||
            typeof input !== 'object' ||
            Array.isArray(input) ||
            Object.keys(input).some((field) => !['url', 'token'].includes(field))
          )
            throw new Error('Enter the authentication token configured on your server.');
          const token = serverToken(input.token);
          value.serverUrl = serverOrigin(input.url);
          value.secrets.serverToken = await protect(token);
        }
        await write(value);
        return redacted(value);
      });
    },
    save(input) {
      return exclusive(async () => {
        if (!input || typeof input !== 'object' || Array.isArray(input))
          throw new Error('Check your settings and try again.');
        if (
          Object.keys(input).some(
            (key) =>
              ![
                'theme',
                'zoomFactor',
                'computerDirectory',
                ...preferenceFields,
                'notificationSound',
                'keepAwake',
                'onboardingPreferenceStep',
                'welcome',
              ].includes(key),
          )
        )
          throw new Error('These settings are not supported.');
        const previous = await read();
        const value = {
          ...previous,
          secrets: { ...previous.secrets },
        };
        if (input.theme !== undefined) {
          if (!savedFields.theme(input.theme)) throw new Error('Choose a supported appearance.');
          value.theme = input.theme;
        }
        if (input.zoomFactor !== undefined) {
          if (!savedFields.zoomFactor(input.zoomFactor))
            throw new Error('Choose a supported zoom level.');
          value.zoomFactor = input.zoomFactor;
        }
        if (input.computerDirectory !== undefined) {
          if (!savedFields.computerDirectory(input.computerDirectory))
            throw new Error('Choose a valid private-computer storage folder.');
          value.computerDirectory = input.computerDirectory;
        }
        if (input.welcome !== undefined) {
          if (
            previous.onboardingPreferenceStep === 'complete' ||
            previous.welcome?.continued ||
            !input.welcome ||
            typeof input.welcome !== 'object' ||
            Array.isArray(input.welcome) ||
            Object.keys(input.welcome).some(
              (field) => !['usageData', 'continued'].includes(field),
            ) ||
            typeof input.welcome.usageData !== 'boolean' ||
            typeof input.welcome.continued !== 'boolean'
          )
            throw new Error('Welcome has already finished or its choices are invalid.');
          value.welcome = { ...input.welcome };
        }
        for (const field of [...preferenceFields, 'notificationSound']) {
          if (input[field] === undefined) continue;
          if (typeof input[field] !== 'boolean') throw new Error('Check your preferences.');
          value[field] = input[field];
        }
        if (input.keepAwake !== undefined) {
          if (typeof input.keepAwake !== 'boolean') throw new Error('Check your preferences.');
          value.keepAwake = input.keepAwake;
        }
        if (input.onboardingPreferenceStep !== undefined) {
          if (input.onboardingPreferenceStep !== 'complete')
            throw new Error('Choose your desktop preference before continuing.');
          value.onboardingPreferenceStep = input.onboardingPreferenceStep;
        }
        if (value.onboardingPreferenceStep === 'complete') delete value.welcome;
        await write(value);
        return redacted(value);
      });
    },
    keptOnNoticeShown() {
      return exclusive(async () => (await read()).keptOnNotice === true);
    },
    saveKeptOnNotice() {
      return exclusive(async () => {
        const value = await read();
        if (!value.keptOnNotice) await write({ ...value, keptOnNotice: true });
      });
    },
    acknowledgeWelcome(expected) {
      return exclusive(async () => {
        const value = await read();
        if (
          !value.welcome ||
          value.welcome.continued !== true ||
          value.welcome.usageData !== expected.usageData ||
          value.welcome.continued !== expected.continued
        )
          throw new Error('Welcome changed. Try again.');
        await write({ ...value, welcome: { ...value.welcome, acknowledged: true } });
      });
    },
    environment({ sealed = async () => false } = {}) {
      return exclusive(async () => {
        const value = await read();
        if (!value.secrets.vaultKey) {
          if (await sealed()) throw vaultKeyLost();
          await saveNewKey(value);
        }
        return {
          NOD_VAULT_KEY: await reveal('vaultKey', vaultKeyLost()),
          ...(current.vaultKeyReplaced ? { NOD_VAULT_KEY_REPLACED: 'true' } : {}),
        };
      });
    },
    replaceVaultKey() {
      return exclusive(async () => {
        const value = await read();
        try {
          if (await reveal('vaultKey', vaultKeyLost())) return;
        } catch (error) {
          if (error.code !== 'NOD_VAULT_KEY_LOST') throw error;
          await setAside(path, { copy: true });
        }
        await saveNewKey({ ...value, vaultKeyReplaced: true });
      });
    },
  };
}
