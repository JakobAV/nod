import { type FormEvent, useEffect, useId, useState } from 'react';
import { SubpageLink } from './settings-subpage';
import { XIcon } from '../ui/icons';
import { Switch } from '../ui/switch';
import { SettingRow } from '../ui/setting-row';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Notice } from '../ui/notice';
import Select, { type SelectOption } from '../ui/select';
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

const chromeBrowserPath = '/api/chrome-browser';

const siteChoices: readonly SelectOption<'allowed' | 'all'>[] = [
  { value: 'allowed', label: 'Only ones I allow' },
  { value: 'all', label: 'All public websites' },
];

export function useChromeBrowser() {
  const {
    data,
    error: loadError,
    update,
    refresh,
  } = usePageData<ChromeBrowserStatus>(chromeBrowserPath);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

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

  const change = (values: { enabled: boolean } | { allowAllSites: boolean }) =>
    save(() =>
      api<ChromeBrowserStatus>(chromeBrowserPath, {
        method: 'PATCH',
        body: JSON.stringify(values),
      }),
    );

  return { data, loadError, refresh, busy, error, setError, save, change };
}

export function ChromeBrowserSettings({
  chrome,
  websitesPath,
}: {
  chrome: ReturnType<typeof useChromeBrowser>;
  websitesPath: string;
}) {
  const id = useId();
  const { data, loadError, refresh, busy, error, setError, save, change } = chrome;
  const [connecting, setConnecting] = useState<'' | 'waiting' | 'install'>('');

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

  if (!data)
    return loadError ? (
      <section className="account-region">
        <Notice>{loadError}</Notice>
        <Button variant="secondary" onClick={() => void refresh()}>
          Try again
        </Button>
      </section>
    ) : null;
  if (!data.available) return null;

  async function connect() {
    setConnecting('waiting');
    const ok = await save(async () => {
      const saved = await post<ChromeBrowserStatus & { opened: boolean }>(
        `${chromeBrowserPath}/connect`,
        {},
      );
      if (saved.opened) setConnecting('install');
      return saved;
    });
    if (!ok) setConnecting('');
  }

  const connection = data.connected
    ? data.profileName
      ? `Connected to your ${data.profileName} profile.`
      : 'Connected.'
    : data.bridgeError
      ? `Nod couldn’t reach Chrome: ${data.bridgeError}`
      : !data.chromeInstalled
        ? 'Google Chrome wasn’t found on this computer.'
        : connecting === 'waiting'
          ? 'Waiting for the extension to connect.'
          : 'Add Nod to Chrome once. After that it connects by itself.';

  return (
    <section className="account-region" aria-labelledby={id}>
      <h3 id={id}>Chrome</h3>
      <SettingRow
        label="Use your Chrome"
        description="Nod works on websites you’re already signed in to, in its own tab group. It never reads password fields."
      >
        <Switch
          checked={data.enabled}
          readOnly={busy}
          aria-label="Use your Chrome"
          onCheckedChange={(enabled) => void change({ enabled })}
        />
      </SettingRow>
      {data.enabled && (
        <>
          {data.activeTab && (
            <div className="computer-use-active">
              <span>Nod is working on {data.activeTab.host || data.activeTab.url}</span>
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  void save(() => post<ChromeBrowserStatus>(`${chromeBrowserPath}/stop`, {}))
                }
              >
                Stop
              </Button>
            </div>
          )}
          <SettingRow label="Chrome extension" description={connection}>
            {data.connected ? (
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  void save(() => post<ChromeBrowserStatus>(`${chromeBrowserPath}/disconnect`, {}))
                }
              >
                Disconnect
              </Button>
            ) : (
              <Button
                variant="secondary"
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
          {connecting && !data.connected && (
            <div className="computer-use-steps">
              {connecting === 'install' && (
                <ol>
                  <li>
                    In Chrome, open <code>chrome://extensions</code> and turn on{' '}
                    <strong>Developer mode</strong>. Keep it on.
                  </li>
                  <li>
                    Drag the <strong>Nod for Chrome</strong> folder that Nod just opened onto that
                    page.
                  </li>
                </ol>
              )}
              <p>
                Added it before? Open the Nod extension in Chrome and select{' '}
                <strong>Reconnect</strong>.
              </p>
            </div>
          )}
          {data.extensionError && <Notice>{data.extensionError}</Notice>}
          <SubpageLink
            label="Websites"
            description="Where Nod can work in Chrome."
            value={data.allowAllSites ? 'All public' : `${data.allowedHosts.length} allowed`}
            path={websitesPath}
          />
        </>
      )}
      {error && <Notice onDismiss={() => setError('')}>{error}</Notice>}
    </section>
  );
}

export function ChromeWebsites({ chrome }: { chrome: ReturnType<typeof useChromeBrowser> }) {
  const { data, loadError, busy, error, setError, save, change } = chrome;
  const [host, setHost] = useState('');

  async function add(event: FormEvent) {
    event.preventDefault();
    const trimmed = host.trim();
    if (!trimmed || busy) return;
    const added = await save(() =>
      post<ChromeBrowserStatus>(`${chromeBrowserPath}/allow-host`, {
        host: trimmed,
        mode: 'always',
      }),
    );
    if (added) setHost('');
  }

  return (
    <>
      <p className="computer-use-intro">
        Choose where Nod can work in Chrome. Local and private network addresses are always blocked.
      </p>
      {loadError && <Notice>{loadError}</Notice>}
      {data && (
        <SettingRow label="Nod can work on">
          <Select
            options={siteChoices}
            value={data.allowAllSites ? 'all' : 'allowed'}
            disabled={busy || !data.available}
            aria-label="Websites Nod can work on"
            onValueChange={(value) => void change({ allowAllSites: value === 'all' })}
          />
        </SettingRow>
      )}
      {data && !data.allowAllSites && (
        <div className="computer-use-card">
          <form className="computer-use-add" onSubmit={(event) => void add(event)}>
            <Input
              type="text"
              value={host}
              disabled={busy}
              placeholder="example.com"
              aria-label="Website to allow"
              onChange={(event) => setHost(event.target.value)}
            />
            <Button type="submit" variant="secondary" disabled={busy || !host.trim()}>
              Add
            </Button>
          </form>
          {data.allowedHosts.map((allowed) => (
            <SettingRow key={allowed} compact label={allowed}>
              <Button
                variant="ghost"
                square
                aria-label={`Remove Chrome access for ${allowed}`}
                disabled={busy}
                onClick={() =>
                  void save(() =>
                    api<ChromeBrowserStatus>(`${chromeBrowserPath}/allow-host`, {
                      method: 'DELETE',
                      body: JSON.stringify({ host: allowed }),
                    }),
                  )
                }
              >
                <XIcon size="sm" aria-hidden="true" />
              </Button>
            </SettingRow>
          ))}
        </div>
      )}
      {error && <Notice onDismiss={() => setError('')}>{error}</Notice>}
    </>
  );
}
