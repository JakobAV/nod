import { useEffect, useState } from 'react';
import { KeepOutList } from './keep-out-list';
import { Switch } from '../ui/check-controls';
import { SettingRow } from '../ui/setting-row';
import { Button, Input, Notice } from '../ui/ui';
import { api, errorMessage, post } from '../lib/api';
import { usePageData } from '../hooks/use-page-data';

export type ChromeBrowserStatus = {
  available: boolean;
  enabled: boolean;
  allowAllSites: boolean;
  chromeInstalled: boolean;
  nativeHostRegistered: boolean;
  connected: boolean;
  extensionVersion: string | null;
  profileName: string | null;
  activeTab: { tabId: number; url: string; host: string; title: string } | null;
  bridgeError?: string | null;
  extensionError?: string | null;
  allowedHosts: string[];
  onceHosts: string[];
};

const path = '/api/chrome-browser';

export function ChromeBrowserSettings() {
  const { data, error: loadError, update, refresh } = usePageData<ChromeBrowserStatus>(path);
  const [busy, setBusy] = useState(false);
  const [connecting, setConnecting] = useState<'' | 'waiting' | 'install'>('');
  const [hostInput, setHostInput] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!connecting || data?.connected) {
      if (data?.connected && connecting) setConnecting('');
      return;
    }
    const timer = window.setInterval(() => {
      void refresh();
    }, 2000);
    return () => window.clearInterval(timer);
  }, [connecting, data?.connected, refresh]);

  if (!data) {
    return loadError ? (
      <section className="account-region">
        <Notice>{loadError}</Notice>
        <Button variant="secondary" size="sm" onClick={() => void refresh()}>
          Try again
        </Button>
      </section>
    ) : null;
  }

  if (!data.available) {
    return (
      <section className="account-region">
        <p className="field-hint">Personal Chrome access works in the Nod desktop app.</p>
      </section>
    );
  }

  async function save(request: () => Promise<ChromeBrowserStatus>): Promise<boolean> {
    setBusy(true);
    setError('');
    try {
      const saved = await request();
      update(() => saved);
      return true;
    } catch (failure) {
      setError(errorMessage(failure));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function connect() {
    setConnecting('waiting');
    const ok = await save(async () => {
      const saved = await post<ChromeBrowserStatus & { opened: boolean }>(`${path}/connect`, {});
      if (saved.opened) setConnecting('install');
      return saved;
    });
    if (!ok) setConnecting('');
  }

  async function addHost() {
    const trimmed = hostInput.trim();
    if (!trimmed) return;
    await save(() =>
      post<ChromeBrowserStatus>(`${path}/allow-host`, { host: trimmed, mode: 'always' }),
    );
    setHostInput('');
  }

  const connectionSummary = data.connected
    ? `Connected (${data.profileName || 'Chrome'}${data.extensionVersion ? `, v${data.extensionVersion}` : ''})`
    : data.bridgeError
      ? `Chrome bridge error: ${data.bridgeError}`
      : connecting
        ? 'Waiting for the Chrome extension to connect...'
        : data.chromeInstalled
          ? 'Not connected'
          : 'Google Chrome not detected';

  return (
    <>
      <section className="account-region">
        <SettingRow
          label="Use your Chrome browser (on your machine)"
          description="Let Nod work on websites you are already signed into in Chrome on your machine. Nod opens tabs in its own tab group, never reads password fields, and asks before sending, submitting or changing anything."
        >
          <Switch
            checked={data.enabled}
            disabled={busy}
            aria-label="Use your Chrome browser (on your machine)"
            onCheckedChange={(enabled) =>
              void save(() =>
                api<ChromeBrowserStatus>(path, {
                  method: 'PATCH',
                  body: JSON.stringify({ enabled }),
                }),
              )
            }
          />
        </SettingRow>
      </section>

      {data.enabled && (
        <section className="account-region">
          <SettingRow
            label={connectionSummary}
            description={
              data.connected ? (
                'Nod Desktop pairs with the Chrome extension automatically.'
              ) : (
                <>
                  {connecting === 'install' ? (
                    <>
                      In Chrome, go to <code>chrome://extensions</code> and turn on{' '}
                      <strong>Developer mode</strong>. Then drag the <strong>Nod for Chrome</strong>{' '}
                      folder that Nod just opened onto that page, and keep Developer mode on.
                    </>
                  ) : (
                    'Add the Nod extension to Chrome once; it then connects automatically.'
                  )}{' '}
                  If you already added it and disconnected,{' '}
                  {!connecting && (
                    <>
                      select <strong>Connect Chrome</strong>, then{' '}
                    </>
                  )}
                  open the Nod extension in Chrome and select <strong>Reconnect</strong>.
                </>
              )
            }
          >
            {data.connected ? (
              <Button
                variant="secondary"
                size="sm"
                disabled={busy}
                onClick={() => void save(() => post<ChromeBrowserStatus>(`${path}/disconnect`, {}))}
              >
                Disconnect
              </Button>
            ) : (
              <Button
                variant="secondary"
                size="sm"
                disabled={busy || !data.chromeInstalled}
                onClick={() => void connect()}
              >
                {connecting === 'install'
                  ? 'Open folder again'
                  : connecting
                    ? 'Connecting...'
                    : 'Connect Chrome'}
              </Button>
            )}
          </SettingRow>
          {data.extensionError && <Notice>{data.extensionError}</Notice>}
        </section>
      )}

      {data.enabled && data.activeTab && (
        <section className="account-region">
          <SettingRow label={`Active tab: ${data.activeTab.host || data.activeTab.url}`}>
            <Button
              variant="secondary"
              size="sm"
              disabled={busy}
              onClick={() => void save(() => post<ChromeBrowserStatus>(`${path}/stop`, {}))}
            >
              Stop
            </Button>
          </SettingRow>
        </section>
      )}

      {data.enabled && (
        <section className="account-region">
          <SettingRow
            label="Allow all public websites"
            description={
              data.allowAllSites
                ? 'Nod can open and read any public website in Chrome; actions that click, type, or submit go through your approval policy. Turn off to limit Chrome access to specific domains. Local and private network addresses are always blocked.'
                : 'Only public websites on your allowlist below can be opened in Chrome. Local and private network addresses are always blocked.'
            }
          >
            <Switch
              checked={data.allowAllSites}
              disabled={busy}
              aria-label="Allow all public websites"
              onCheckedChange={(allowAllSites) =>
                void save(() =>
                  api<ChromeBrowserStatus>(path, {
                    method: 'PATCH',
                    body: JSON.stringify({ allowAllSites }),
                  }),
                )
              }
            />
          </SettingRow>
        </section>
      )}

      {data.enabled && !data.allowAllSites && (
        <section className="account-region">
          <SettingRow
            label="Allowed domain"
            description="Add domains Nod is allowed to open and read in your Chrome browser."
          >
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <Input
                type="text"
                value={hostInput}
                disabled={busy}
                placeholder="vercel.com"
                aria-label="Website domain to allow"
                onChange={(event) => setHostInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') void addHost();
                }}
              />
              <Button
                variant="secondary"
                size="sm"
                disabled={busy || !hostInput.trim()}
                onClick={() => void addHost()}
              >
                Allow site
              </Button>
            </div>
          </SettingRow>
        </section>
      )}

      {data.enabled && !data.allowAllSites && data.allowedHosts.length > 0 && (
        <section className="account-region">
          <KeepOutList
            title="Allowed websites in Chrome"
            hint="Nod can open and read these websites in your Chrome browser during requests you start."
            items={data.allowedHosts}
            removeLabel={(host) => `Remove Chrome access for ${host}`}
            disabled={busy}
            onRemove={(host) =>
              void save(() =>
                api<ChromeBrowserStatus>(`${path}/allow-host`, {
                  method: 'DELETE',
                  body: JSON.stringify({ host }),
                }),
              )
            }
          />
        </section>
      )}

      {error && <Notice onDismiss={() => setError('')}>{error}</Notice>}
    </>
  );
}
