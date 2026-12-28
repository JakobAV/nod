import { useEffect, useId, useRef, useState } from 'react';
import { ChromeBrowserSettings, ChromeWebsites, useChromeBrowser } from './chrome-browser-settings';
import { SubpageHeading, SubpageLink } from './settings-subpage';
import { XIcon } from '../ui/icons';
import { Switch } from '../ui/switch';
import { SettingRow } from '../ui/setting-row';
import { Button, ButtonLink } from '../ui/button';
import { Notice } from '../ui/notice';
import { api, errorMessage, post } from '../lib/api';
import { usePageData } from '../hooks/use-page-data';
import './computer-use-settings.css';

type Permission = 'granted' | 'denied' | 'not_required' | 'unknown';
type Status = {
  available: boolean;
  platform: string;
  enabled: boolean;
  keptOut: string[];
  permissions: {
    accessibility: Permission;
    screen: Permission;
    ready: boolean;
    sandboxed: boolean;
  };
};
type View = 'main' | 'blocked-apps' | 'websites';
const path = '/api/computer-use';
const namesPath = '/api/computer-use/kept-out-names';
const page = '/settings/computer-use';
const viewPath = (view: View) => (view === 'main' ? page : `${page}?view=${view}`);

function currentView(): View {
  const { pathname, search } = window.location;
  if (pathname !== page) return 'main';
  return (
    (['blocked-apps', 'websites'] as const).find((view) => search === `?view=${view}`) ?? 'main'
  );
}

function useStatus() {
  const { data, error: loadError, update, refresh } = usePageData<Status>(path);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save(request: () => Promise<Status>) {
    setBusy(true);
    setError('');
    try {
      const saved = await request();
      update(() => saved);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  return { data, loadError, refresh, busy, error, setError, save };
}

export function ComputerUseSettings({ hidden, titleId }: { hidden: boolean; titleId: string }) {
  const [view, setView] = useState(currentView);
  const container = useRef<HTMLDivElement>(null);
  const shown = useRef(view);
  const computer = useStatus();
  const chrome = useChromeBrowser();
  useEffect(() => {
    const update = () => {
      if (window.location.pathname === page) setView(currentView());
    };
    window.addEventListener('popstate', update);
    return () => window.removeEventListener('popstate', update);
  }, []);
  useEffect(() => {
    const previous = shown.current;
    if (previous === view) return;
    shown.current = view;
    if (hidden) return;
    container.current?.closest('.settings-scroll')?.scrollTo({ top: 0 });
    const target =
      view === 'main'
        ? container.current?.querySelector<HTMLElement>(`[data-subpage="${viewPath(previous)}"]`)
        : container.current?.querySelector<HTMLElement>('h2');
    target?.focus();
  }, [view, hidden]);

  if (view !== 'main')
    return (
      <div ref={container}>
        <SubpageHeading
          title={view === 'websites' ? 'Websites' : 'Blocked apps'}
          titleId={titleId}
          parent="Computer use"
          parentPath={page}
        />
        {view === 'websites' ? (
          <ChromeWebsites chrome={chrome} />
        ) : (
          <BlockedApps computer={computer} />
        )}
      </div>
    );

  const unavailable = computer.data?.available === false && chrome.data?.available === false;
  return (
    <div ref={container}>
      <h2 className="settings-page-title computer-use-title" id={titleId} tabIndex={-1}>
        Computer use
      </h2>
      <p className="computer-use-intro">
        Nod uses your apps and Chrome only for work you start. It asks before sending, changing,
        deleting or buying anything your instructions or rules don’t already cover.
      </p>
      {unavailable ? (
        <section className="account-region">
          <SettingRow
            label="Available in the desktop app"
            description="Nod can use your apps and Chrome only from the Nod desktop app."
          >
            <ButtonLink
              variant="secondary"
              href="https://nod.n8n.io/docs/get-started/install-desktop/"
              target="_blank"
              rel="noreferrer"
            >
              Get the desktop app
            </ButtonLink>
          </SettingRow>
        </section>
      ) : (
        <>
          <AppsSettings computer={computer} />
          <ChromeBrowserSettings chrome={chrome} websitesPath={viewPath('websites')} />
        </>
      )}
    </div>
  );
}

function AppsSettings({ computer }: { computer: ReturnType<typeof useStatus> }) {
  const id = useId();
  const { data, loadError, refresh, busy, error, setError, save } = computer;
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

  const mac = data.platform === 'darwin';
  const label = mac ? 'Use apps on this Mac' : 'Use apps on this computer';
  const allow = (which: 'accessibility' | 'screen', name: string) => (
    <Button
      variant="secondary"
      disabled={busy}
      aria-label={`Open settings for ${name}`}
      onClick={() => void save(() => post<Status>(`${path}/permission`, { which }))}
    >
      Open settings
    </Button>
  );
  const screen = (
    <SettingRow
      label={
        <>
          Screen Recording <span className="computer-use-optional">· Optional</span>
        </>
      }
      description="Lets Nod see one app window when its controls aren’t enough. Reopen Nod after turning it on."
    >
      {allow('screen', 'Screen Recording')}
    </SettingRow>
  );
  const needsAccessibility = mac && data.permissions.accessibility !== 'granted';
  const needsScreen = mac && data.permissions.screen !== 'granted';

  return (
    <section className="account-region" aria-labelledby={id}>
      <h3 id={id}>
        {mac ? 'Mac apps' : 'Apps'}
        <span className="computer-use-experimental">Experimental</span>
      </h3>
      <SettingRow
        label={label}
        description="Nod opens only the apps your request needs. Password managers and system settings are off limits."
      >
        <Switch
          checked={data.enabled}
          readOnly={busy}
          aria-label={label}
          onCheckedChange={(enabled) =>
            void save(() =>
              api<Status>(path, { method: 'PATCH', body: JSON.stringify({ enabled }) }),
            )
          }
        />
      </SettingRow>
      {data.enabled && (
        <>
          {data.platform === 'linux' && !data.permissions.ready && (
            <Notice kind="info">
              {data.permissions.sandboxed
                ? 'Computer use doesn’t work in the Flatpak app yet: its sandbox can’t reach other apps.'
                : 'Nod can’t reach the accessibility service on this computer. On Linux, install at-spi2-core, turn on assistive technologies in your desktop’s accessibility settings, then sign out and back in.'}
            </Notice>
          )}
          {needsAccessibility && (
            <div className="computer-use-card">
              <SettingRow
                label="Allow Nod in System Settings"
                description="Turn on Nod for each permission, then come back here."
              />
              <SettingRow
                label={
                  <>
                    Accessibility <span className="computer-use-optional">· Required</span>
                  </>
                }
                description="Lets Nod read app windows and press their controls."
              >
                {allow('accessibility', 'Accessibility')}
              </SettingRow>
              {needsScreen && screen}
            </div>
          )}
          {!needsAccessibility && needsScreen && screen}
        </>
      )}
      {(data.enabled || data.keptOut.length > 0) && (
        <SubpageLink
          label="Blocked apps"
          description="Apps Nod never uses."
          value={data.keptOut.length ? `${data.keptOut.length}` : 'None'}
          path={viewPath('blocked-apps')}
        />
      )}
      {error && <Notice onDismiss={() => setError('')}>{error}</Notice>}
    </section>
  );
}

function BlockedApps({ computer }: { computer: ReturnType<typeof useStatus> }) {
  const { data, loadError, busy, error, setError, save } = computer;
  const names = usePageData<{ names: Record<string, string> }>(namesPath).data?.names;
  const apps = (data?.keptOut ?? []).map((bundle) => ({ bundle, name: names?.[bundle] ?? bundle }));
  return (
    <>
      <p className="computer-use-intro">
        Nod never uses these apps. To add one, ask Nod in chat. Only you can remove one.
      </p>
      {loadError && <Notice>{loadError}</Notice>}
      {data && (
        <div className="computer-use-card">
          {!data.keptOut.length && <SettingRow compact label="No blocked apps" />}
          {apps.map(({ bundle, name: shownName }) => {
            const shared = apps.some((app) => app.bundle !== bundle && app.name === shownName);
            const name = shared ? `${shownName} (${bundle})` : shownName;
            return (
              <SettingRow key={bundle} compact label={name}>
                <Button
                  variant="ghost"
                  square
                  aria-label={`Let Nod use ${name} again`}
                  disabled={busy}
                  onClick={() =>
                    void save(() =>
                      api<Status>(`${path}/keep-out`, {
                        method: 'DELETE',
                        body: JSON.stringify({ bundle }),
                      }),
                    )
                  }
                >
                  <XIcon size="sm" aria-hidden="true" />
                </Button>
              </SettingRow>
            );
          })}
        </div>
      )}
      {error && <Notice onDismiss={() => setError('')}>{error}</Notice>}
    </>
  );
}
