import { useEffect, useId, useRef, useState } from 'react';
import type { AccountPreferences, AccountTheme } from '../../shared/account';
import type { ModelsResponse } from '../../shared/models';
import type { HourCycle } from '../../shared/contracts';
import type { AccountControls } from './account-menu';
import type { useDesktopSettings } from './desktop-settings';
import { MinusIcon, MonitorIcon, MoonIcon, PlusIcon, SunIcon } from '../ui/icons';
import { Switch } from '../ui/check-controls';
import { Button, Loading, Notice, Toggle, ToggleGroup } from '../ui/ui';
import { SearchPicker } from '../ui/search-picker';
import { TimeZonePicker } from '../ui/time-zone-picker';
import { TimePicker } from '../ui/time-picker';
import { useSettingsDraft } from './settings-drafts';
import { SettingRow } from '../ui/setting-row';
import { usePageData } from '../hooks/use-page-data';
import { errorMessage } from '../lib/api';
import {
  desktopRuntimeAvailable,
  desktopZoomAvailable,
  getDesktopZoomFactor,
  setDesktopZoomFactor,
} from '../lib/desktop';
import { savePreferences } from '../lib/preferences';
import { localeRegion } from '../../shared/date-locale';
import { communityLinks, legalLinks } from '../../shared/onboarding';
import {
  dateFormatFrom,
  formatCalendarDate,
  formatClockTime,
  dayKey,
  formatTime,
  regionLocale,
  regions,
  useBrowserRegion,
  usesTwelveHourClock,
} from '../lib/date-format';

const clocks: Array<{ value: HourCycle; label: string }> = [
  { value: 'auto', label: 'Automatic' },
  { value: 'h12', label: '12-hour' },
  { value: 'h23', label: '24-hour' },
];
const regionLabels = {
  choose: 'Choose region',
  search: 'Search regions',
  placeholder: 'Search country or region',
  clear: 'Clear region search',
  list: 'Regions',
  empty: 'No regions found.',
};
const fontSizeSteps = [0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];

function FontSizeControls() {
  const id = useId();
  const [factor, setFactor] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  const revision = useRef(0);
  useEffect(() => {
    let active = true;
    const refresh = () => {
      if (pending.current) return;
      const current = ++revision.current;
      void getDesktopZoomFactor().then(
        (value) => {
          if (active && revision.current === current) {
            setFactor(value);
            setError('');
          }
        },
        (cause) => {
          if (active && revision.current === current) {
            setFactor(null);
            setError(errorMessage(cause));
          }
        },
      );
    };
    refresh();
    window.addEventListener('resize', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      active = false;
      window.removeEventListener('resize', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, []);
  async function change(value: number) {
    if (pending.current) return;
    pending.current = true;
    const current = ++revision.current;
    setBusy(true);
    setError('');
    try {
      const saved = await setDesktopZoomFactor(value);
      if (revision.current === current) setFactor(saved);
    } catch (cause) {
      if (revision.current === current) {
        setError(errorMessage(cause));
        try {
          const actual = await getDesktopZoomFactor();
          if (revision.current === current) setFactor(actual);
        } catch {
          if (revision.current === current) setFactor(null);
        }
      }
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  const percent = factor === null ? null : Math.round(factor * 100);
  const smaller =
    percent === null
      ? undefined
      : [...fontSizeSteps].reverse().find((value) => Math.round(value * 100) < percent);
  const larger =
    percent === null ? undefined : fontSizeSteps.find((value) => Math.round(value * 100) > percent);
  return (
    <>
      <SettingRow className="account-font-size" label="Font size" labelId={id}>
        <div className="account-font-size-actions" role="group" aria-labelledby={id}>
          <div className="settings-segmented account-font-size-stepper">
            <Button
              type="button"
              size="icon"
              variant="ghost"
              aria-label="Decrease font size"
              disabled={busy || smaller === undefined}
              onClick={() => {
                if (smaller !== undefined) void change(smaller);
              }}
            >
              <MinusIcon aria-hidden="true" />
            </Button>
            <output aria-live="polite">{percent === null ? '—' : `${percent}%`}</output>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              aria-label="Increase font size"
              disabled={busy || larger === undefined}
              onClick={() => {
                if (larger !== undefined) void change(larger);
              }}
            >
              <PlusIcon aria-hidden="true" />
            </Button>
          </div>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-label="Reset font size to 100%"
            disabled={busy || factor === null || Math.abs(factor - 1) < 0.001}
            onClick={() => void change(1)}
          >
            Reset
          </Button>
        </div>
      </SettingRow>
      {error && <Notice>{error}</Notice>}
    </>
  );
}

export function GeneralPreferences({
  account,
  native,
  desktop,
}: {
  account: AccountControls;
  native: ReturnType<typeof useDesktopSettings>;
  desktop: boolean;
}) {
  const {
    data,
    loading,
    error: loadError,
    refresh,
  } = usePageData<AccountPreferences>('/api/preferences');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const controller = useRef<AbortController | null>(null);
  const active = useRef(true);
  const id = useId();
  const detected = useBrowserRegion();
  const [example] = useState(() => new Date());
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      controller.current?.abort();
    };
  }, []);
  useSettingsDraft('general', { changes: [], busy, save: async () => !busy, discard: () => {} });
  async function save(change: Partial<AccountPreferences>) {
    if (controller.current) return;
    const request = new AbortController();
    controller.current = request;
    setBusy(true);
    setError('');
    try {
      await savePreferences(change, request.signal);
    } catch (cause) {
      if (!request.signal.aborted) setError(errorMessage(cause));
    } finally {
      if (controller.current === request) {
        controller.current = null;
        if (!request.signal.aborted) setBusy(false);
      }
    }
  }
  const theme = desktop ? native.settings?.theme : account.theme;
  const themeBusy = desktop ? native.busy || !native.settings : account.saving;
  const region = data ? (localeRegion(data.locale) ?? 'auto') : 'auto';
  const names = new Intl.DisplayNames(['en'], { type: 'region' });
  const regionOptions = [
    {
      value: 'auto',
      label: `Automatic (${names.of(detected) ?? detected})`,
      keywords: `location ${detected}`,
    },
    ...[...new Set([region, detected, ...regions])]
      .filter((value) => value !== 'auto')
      .map((value) => ({ value, label: names.of(value) ?? value, keywords: value }))
      .sort((a, b) => a.label.localeCompare(b.label, 'en')),
  ];
  const format = data ? dateFormatFrom(data) : null;
  return (
    <>
      <section className="account-region" aria-labelledby={`${id}-appearance`}>
        <h3 id={`${id}-appearance`}>Appearance</h3>
        <SettingRow
          label="Theme"
          labelId={`${id}-theme`}
          description="Use light or dark colors, or follow your system setting."
        >
          <ToggleGroup
            className="settings-segmented"
            aria-labelledby={`${id}-theme`}
            value={theme ? [theme] : ([] as AccountTheme[])}
            aria-busy={themeBusy || undefined}
            onValueChange={([value]) => {
              if (!value || themeBusy) return;
              setError('');
              void (desktop ? native.save({ theme: value }) : account.onTheme(value)).catch(
                (cause) => {
                  if (active.current) setError(errorMessage(cause));
                },
              );
            }}
          >
            {(['light', 'dark', 'system'] as AccountTheme[]).map((value) => {
              const Icon =
                value === 'system' ? MonitorIcon : value === 'light' ? SunIcon : MoonIcon;
              return (
                <Toggle key={value} value={value} render={<Button size="sm" variant="ghost" />}>
                  <Icon size="sm" aria-hidden="true" />
                  {value[0].toUpperCase() + value.slice(1)}
                </Toggle>
              );
            })}
          </ToggleGroup>
        </SettingRow>
        {desktop && desktopZoomAvailable() && <FontSizeControls />}
      </section>
      <section className="account-region" aria-labelledby={`${id}-date`}>
        <header className="settings-subheading">
          <h3 id={`${id}-date`}>Date & time</h3>
          {format && (
            <time
              className="settings-date-example"
              dateTime={example.toISOString()}
              aria-label="Date and time example"
            >
              <span>{formatCalendarDate(dayKey(example, format), format)}</span>
              <span>{formatTime(example, format)}</span>
            </time>
          )}
        </header>
        {data && format ? (
          <>
            <SettingRow
              label="Region"
              labelId={`${id}-region`}
              description="Date and number formatting."
            >
              <SearchPicker
                value={region}
                options={regionOptions}
                labels={regionLabels}
                labelledBy={`${id}-region`}
                disabled={busy}
                onChange={(value) => {
                  if (value !== region)
                    void save({ locale: value === 'auto' ? null : regionLocale(value) });
                }}
              />
            </SettingRow>
            <SettingRow label="Clock" labelId={`${id}-clock`}>
              <ToggleGroup
                className="settings-segmented"
                aria-labelledby={`${id}-clock`}
                value={[data.hourCycle]}
                disabled={busy}
                onValueChange={([value]) => {
                  if (value) void save({ hourCycle: value });
                }}
              >
                {clocks.map((option) => (
                  <Toggle
                    key={option.value}
                    value={option.value}
                    render={<Button size="sm" variant="ghost" />}
                  >
                    {option.label}
                  </Toggle>
                ))}
              </ToggleGroup>
            </SettingRow>
            <SettingRow
              label="Time zone"
              labelId={`${id}-zone`}
              description="Used for schedules and quiet hours."
            >
              <TimeZonePicker
                value={format.timeZone}
                labelledBy={`${id}-zone`}
                disabled={busy}
                onChange={(timeZone) => {
                  if (timeZone !== data.timeZone) void save({ timeZone });
                }}
              />
            </SettingRow>
          </>
        ) : loading ? (
          <Loading />
        ) : (
          <Notice>
            {loadError || 'Date and time settings could not be loaded.'}
            <Button variant="ghost" size="sm" onClick={() => void refresh()}>
              Try again
            </Button>
          </Notice>
        )}
      </section>
      {desktop && native.settings && (
        <section className="account-region" aria-labelledby={`${id}-desktop`}>
          <h3 id={`${id}-desktop`}>Desktop app</h3>
          <SettingRow
            label="Open at login"
            description="Starts Nod in the background when you sign in."
          >
            <Switch
              checked={native.settings.launchAtLogin}
              disabled={native.busy}
              aria-label="Open at login"
              onCheckedChange={(launchAtLogin) =>
                void native.save({ launchAtLogin }).catch(() => {})
              }
            />
          </SettingRow>
          {desktopRuntimeAvailable() && (
            <SettingRow
              label="Keep this computer awake when plugged in"
              description="Schedules and phone messages keep working. The screen still turns off, and closing the lid still sleeps."
            >
              <Switch
                checked={native.settings.keepAwake}
                disabled={native.busy}
                aria-label="Keep this computer awake when plugged in"
                onCheckedChange={(keepAwake) => void native.save({ keepAwake }).catch(() => {})}
              />
            </SettingRow>
          )}
        </section>
      )}
      <section className="account-region" aria-labelledby={`${id}-about`}>
        <h3 id={`${id}-about`}>About</h3>
        <SettingRow
          label="Community"
          description={
            <>
              Talk with other Nod users on{' '}
              <a href={communityLinks.discord} target="_blank" rel="noreferrer">
                Discord
              </a>{' '}
              or share ideas in the{' '}
              <a href={communityLinks.forum} target="_blank" rel="noreferrer">
                n8n Labs forum
              </a>
              .
            </>
          }
        />
        <SettingRow
          label="Legal"
          description={
            <>
              <a href={legalLinks.terms} target="_blank" rel="noreferrer">
                Terms of Use
              </a>
              {' · '}
              <a href={legalLinks.privacy} target="_blank" rel="noreferrer">
                Privacy policy
              </a>
            </>
          }
        />
      </section>
      {error && <Notice>{error}</Notice>}
    </>
  );
}

export function QuietHours() {
  const {
    data,
    loading,
    error: loadError,
    refresh,
  } = usePageData<AccountPreferences>('/api/preferences');
  const unpriced = usePageData<ModelsResponse>('/api/models').data?.unpricedPreparationModel;
  const [pending, setPending] = useState<Partial<AccountPreferences>>({});
  const [errors, setErrors] = useState<Partial<Record<keyof AccountPreferences, string>>>({});
  const active = useRef(true);
  const sequence = useRef(0);
  const latest = useRef<Partial<Record<keyof AccountPreferences, number>>>({});
  const waiting = useRef(new Map<keyof AccountPreferences, ReturnType<typeof setTimeout>>());
  const id = useId();
  useEffect(() => {
    active.current = true;
    const timers = waiting.current;
    return () => {
      active.current = false;
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, []);
  useSettingsDraft('quiet-hours', {
    changes: [],
    busy: Object.keys(pending).length > 0,
    save: async () => !Object.keys(pending).length,
    discard: () => {},
  });
  const draft = data && { ...data, ...pending };
  const format = data ? dateFormatFrom(data) : null;
  const error = Object.values(errors).find(Boolean) ?? '';
  function finish(keys: Array<keyof AccountPreferences>, request: number, message: string) {
    if (!active.current) return;
    const current = keys.filter(
      (key) => latest.current[key] === request && !waiting.current.has(key),
    );
    if (!current.length) return;
    setPending((values) =>
      Object.fromEntries(
        Object.entries(values).filter(
          ([key]) => !current.includes(key as keyof AccountPreferences),
        ),
      ),
    );
    setErrors((values) => {
      const nextErrors = { ...values };
      for (const key of current) {
        if (message) nextErrors[key] = message;
        else delete nextErrors[key];
      }
      return nextErrors;
    });
  }
  function send(next: Partial<AccountPreferences>) {
    const keys = Object.keys(next) as Array<keyof AccountPreferences>;
    const request = ++sequence.current;
    for (const key of keys) {
      latest.current[key] = request;
      waiting.current.delete(key);
    }
    savePreferences(next).then(
      () => finish(keys, request, ''),
      (cause) => finish(keys, request, errorMessage(cause)),
    );
  }
  function change(next: Partial<AccountPreferences>, delay = 0) {
    setPending((current) => ({ ...current, ...next }));
    const keys = Object.keys(next) as Array<keyof AccountPreferences>;
    for (const key of keys) clearTimeout(waiting.current.get(key));
    if (!delay) return send(next);
    const timer = setTimeout(() => send(next), delay);
    for (const key of keys) waiting.current.set(key, timer);
  }
  if (!data || !draft || !format)
    return loading ? (
      <Loading />
    ) : (
      <Notice>
        {loadError || 'Quiet hours could not be loaded.'}
        <Button variant="ghost" size="sm" onClick={() => void refresh()}>
          Try again
        </Button>
      </Notice>
    );
  return (
    <>
      <section className="account-region">
        <SettingRow
          label="Proactive work"
          labelId={`${id}-proactive`}
          description="Nod checks your email and apps for changes and prepares useful work before you ask. It has its own monthly limit, $5 by default, which you can change in Usage. Turning this off also pauses automatic email checks."
        >
          <Switch
            checked={!draft.proactivePaused}
            aria-labelledby={`${id}-proactive`}
            onCheckedChange={(enabled) => change({ proactivePaused: !enabled })}
          />
        </SettingRow>
        {!draft.proactivePaused && unpriced && (
          <Notice kind="info">
            {unpriced} has no price, so proactive work can't stay within its limit and doesn't run.
            In Models, choose a priced model or set a price for an OpenAI-compatible connection.
          </Notice>
        )}
      </section>
      <section className="account-region account-quiet-hours">
        <SettingRow
          label="Quiet hours"
          labelId={`${id}-heading`}
          description="Pause routine proactive work and notifications during these hours."
        >
          <Switch
            checked={draft.quietHoursEnabled}
            aria-labelledby={`${id}-heading`}
            onCheckedChange={(quietHoursEnabled) => change({ quietHoursEnabled })}
          />
        </SettingRow>
        {draft.quietHoursEnabled && (
          <div
            className="account-quiet-times"
            data-cycle={usesTwelveHourClock(format) ? 'h12' : 'h23'}
          >
            <TimePicker
              id={`${id}-start`}
              label="From"
              format={format}
              value={draft.quietStart}
              onChange={(quietStart) => change({ quietStart }, 600)}
            />
            <TimePicker
              id={`${id}-end`}
              label="Until"
              format={format}
              value={draft.quietEnd}
              onChange={(quietEnd) => change({ quietEnd }, 600)}
            />
          </div>
        )}
        {error && <Notice>{error}</Notice>}
      </section>
    </>
  );
}
