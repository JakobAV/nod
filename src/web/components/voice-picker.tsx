import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Menu } from '@base-ui/react/menu';
import { Progress } from '@base-ui/react/progress';
import type { SpeechVoice } from '../../shared/speech';
import { Check, ChevronDown, Download, LoaderCircle, Play, RefreshCw, Square } from '../ui/icons';
import { ActionMenuItem, ActionMenuPopup, useActionMenu } from '../ui/action-menu';
import { ModelProviderLogo } from './models';
import { Button, SearchField } from '../ui/ui';

export const voiceProviderNames = {
  local: 'Free voices',
  elevenlabs: 'ElevenLabs',
  openrouter: 'OpenRouter',
  openai: 'OpenAI',
} as const;
export type ConnectedVoiceProvider = 'elevenlabs' | 'openrouter' | 'openai';
export interface LocalVoiceStatus {
  state: 'not_downloaded' | 'downloading' | 'ready' | 'failed';
  progress?: number;
}

export function voiceProvider(voice: SpeechVoice | string): NonNullable<SpeechVoice['source']> {
  if (typeof voice !== 'string') return voice.source ?? voiceProvider(voice.id);
  return voice.startsWith('local:')
    ? 'local'
    : voice.startsWith('openai:')
      ? 'openai'
      : voice.startsWith('elevenlabs-direct:')
        ? 'elevenlabs'
        : 'openrouter';
}

function sourceLabel(voice: SpeechVoice) {
  return voiceProvider(voice) === 'openrouter'
    ? `${voice.engine} · OpenRouter`
    : voiceProviderNames[voiceProvider(voice)];
}

export function VoiceSample({
  voice,
  loading,
  playing,
  disabled,
  menu = false,
  onPlay,
}: {
  voice?: SpeechVoice;
  loading: boolean;
  playing: boolean;
  disabled?: boolean;
  menu?: boolean;
  onPlay(): void;
}) {
  const label = voice
    ? `${loading || playing ? 'Stop' : 'Play'} ${voice.name} sample, ${voice.description}`
    : 'Preview voice';
  const icon = loading ? (
    <LoaderCircle size={16} className="voice-preview-loading" />
  ) : playing ? (
    <Square size={14} solid />
  ) : (
    <Play size={16} solid />
  );
  const props = {
    type: 'button',
    variant: 'ghost',
    size: 'icon',
    className: 'voice-sample',
    'aria-label': label,
    title: label,
    'aria-pressed': menu ? undefined : loading || playing,
    'data-active': loading || playing,
    onClick: onPlay,
  } as const;
  return menu ? (
    <Menu.Item nativeButton closeOnClick={false} disabled={disabled} render={<Button {...props} />}>
      {icon}
    </Menu.Item>
  ) : (
    <Button {...props} disabled={disabled}>
      {icon}
    </Button>
  );
}

export function VoicePicker({
  voices,
  value,
  defaultVoice,
  open,
  disabled,
  labelledBy,
  loading,
  playing,
  error,
  local,
  preparing,
  preparationError,
  refreshing,
  providers,
  onOpenChange,
  onChange,
  onPreview,
  onStop,
  onPrepare,
  onCancelPreparation,
  onConnect,
  onRefresh,
}: {
  voices: readonly SpeechVoice[];
  value: string | null;
  defaultVoice?: string;
  open: boolean;
  disabled: boolean;
  labelledBy: string;
  loading: string | null;
  playing: string | null;
  error: string;
  local?: LocalVoiceStatus;
  preparing: boolean;
  preparationError: string;
  refreshing: boolean;
  providers: { id: ConnectedVoiceProvider; action: string }[];
  onOpenChange(open: boolean): void;
  onChange(value: string | null): void;
  onPreview(voice: string): void;
  onStop(): void;
  onPrepare(): void;
  onCancelPreparation(): void;
  onConnect(provider: ConnectedVoiceProvider): void;
  onRefresh(): void;
}) {
  const [query, setQuery] = useState('');
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const handoff = useRef(false);
  const selected = voices.find((voice) => voice.id === (value ?? defaultVoice));
  const words = query.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().trim().split(/\s+/);
  const matchesText = (text: string) =>
    words.every((word) =>
      text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().includes(word),
    );
  const matches = voices.filter((voice) =>
    matchesText(
      `${voice.name} ${voice.description} ${voice.language ?? 'Multilingual'} ${voice.engine} ${sourceLabel(voice)}`,
    ),
  );
  const groups = [...new Set(matches.map(voiceProvider))];
  const showAutomatic =
    voices.length > 0 && matchesText('Automatic matches the conversation language');
  const showLocal = local?.state !== 'ready' && matchesText('Free voices on this device local');
  const more = providers.filter((provider) => matchesText(voiceProviderNames[provider.id]));
  const downloading = preparing || local?.state === 'downloading';
  const progress = Math.max(0, Math.min(100, local?.progress ?? 0));
  const initializing = downloading && progress >= 100;
  function changeOpen(next: boolean) {
    if (next && disabled) return;
    onOpenChange(next);
  }
  const menu = useActionMenu({
    open,
    onOpenChange: changeOpen,
    control: () => trigger.current,
    restoreFocus: () => !handoff.current,
    onOpened: () => search.current?.focus({ preventScroll: true }),
  });
  useLayoutEffect(() => {
    if (!open) return;
    handoff.current = false;
    setQuery('');
  }, [open]);
  return (
    <Menu.Root {...menu.root} highlightItemOnHover={false}>
      <Menu.Trigger
        aria-haspopup="dialog"
        render={
          <Button
            ref={trigger}
            type="button"
            variant="outline"
            className="voice-picker-trigger"
            aria-disabled={disabled}
            aria-labelledby={`${labelledBy} ${id}-value`}
          />
        }
        onClick={(event) => {
          if (event.detail !== 0) return;
          event.preventBaseUIHandler();
          changeOpen(!open);
        }}
        onKeyDown={(event) => {
          if (
            event.altKey ||
            event.ctrlKey ||
            event.metaKey ||
            !['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)
          )
            return;
          event.preventBaseUIHandler();
          event.preventDefault();
          changeOpen(true);
        }}
      >
        <span id={`${id}-value`}>
          {value === null
            ? voices.length
              ? 'Automatic'
              : 'Choose voice'
            : (selected?.name ?? 'Unavailable voice')}
        </span>
        <ChevronDown size={12} />
      </Menu.Trigger>
      <ActionMenuPopup
        menu={menu}
        label="Choose voice"
        className="voice-choice-menu"
        search={
          <SearchField
            inputRef={search}
            aria-label="Search voices"
            placeholder="Search voices or languages"
            value={query}
            autoComplete="off"
            spellCheck={false}
            onKeyDown={(event) => {
              if (event.key.length === 1 || event.key === 'Home' || event.key === 'End')
                event.stopPropagation();
            }}
            onChange={(event) => {
              onStop();
              setQuery(event.target.value);
            }}
            onClear={() => {
              onStop();
              setQuery('');
              search.current?.focus();
            }}
            clearLabel="Clear voice search"
          />
        }
      >
        {showAutomatic && (
          <ActionMenuItem
            className="voice-choice"
            checked={value === null}
            aria-disabled={disabled || undefined}
            onClick={() => onChange(null)}
          >
            <span className="voice-picker-label">
              <span>Automatic</span>
              <small>Matches the conversation language</small>
            </span>
            {value === null && <Check size={16} />}
          </ActionMenuItem>
        )}
        {groups.map((group) => (
          <div
            className="voice-choice-group"
            key={group}
            role="group"
            aria-label={voiceProviderNames[group]}
          >
            <div className="voice-choice-heading">
              {group !== 'local' && <ModelProviderLogo provider={group} />}
              <span>{voiceProviderNames[group]}</span>
            </div>
            {matches
              .filter((voice) => voiceProvider(voice) === group)
              .map((voice) => (
                <div
                  className="voice-picker-option"
                  key={voice.id}
                  data-selected={voice.id === value}
                >
                  <ActionMenuItem
                    className="voice-choice"
                    textValue={voice.name}
                    aria-label={`Choose ${voice.name}, ${voice.description}, ${sourceLabel(voice)}`}
                    checked={voice.id === value}
                    aria-disabled={disabled || undefined}
                    onClick={() => onChange(voice.id)}
                  >
                    <span className="voice-picker-label">
                      <span>{voice.name}</span>
                      <small>{voice.description}</small>
                    </span>
                    {voice.id === value && <Check size={16} />}
                  </ActionMenuItem>
                  <VoiceSample
                    voice={voice}
                    menu
                    loading={loading === voice.id}
                    playing={playing === voice.id}
                    disabled={disabled}
                    onPlay={() => onPreview(voice.id)}
                  />
                </div>
              ))}
          </div>
        ))}
        {showLocal && (
          <div
            className="voice-download-panel"
            data-state={initializing ? 'preparing' : local?.state}
          >
            <div className="voice-download-row">
              <span className="voice-picker-label">
                <span>Free voices</span>
                <small>
                  {!local
                    ? 'Unavailable on this server'
                    : initializing
                      ? 'Preparing voices…'
                      : downloading
                        ? `Downloading · ${Math.round(progress)}%`
                        : local.state === 'failed' || preparationError
                          ? 'Download interrupted'
                          : '180 MB download'}
                </small>
              </span>
              {local && (!downloading || preparing) && (
                <ActionMenuItem
                  className="voice-download-action"
                  disabled={disabled}
                  aria-label={
                    downloading
                      ? 'Cancel voice download'
                      : local.state === 'failed' || preparationError
                        ? 'Retry voice download'
                        : 'Download free voices'
                  }
                  onClick={downloading ? onCancelPreparation : onPrepare}
                >
                  {!downloading && <Download size={14} />}
                  {downloading
                    ? 'Cancel'
                    : local.state === 'failed' || preparationError
                      ? 'Retry'
                      : 'Download'}
                </ActionMenuItem>
              )}
            </div>
            <Progress.Root
              className="voice-download-progress"
              data-active={downloading}
              aria-label="Voice download"
              value={downloading ? progress : null}
              getAriaValueText={initializing ? () => 'Downloaded. Preparing voices.' : undefined}
            >
              <Progress.Indicator className="voice-download-bar" />
            </Progress.Root>
            {preparationError && (
              <p className="voice-picker-error" role="alert">
                {preparationError}
              </p>
            )}
          </div>
        )}
        {more.length > 0 && (
          <div className="voice-choice-group" role="group" aria-label="Voice connections">
            <div className="voice-choice-heading">
              {groups.some((group) => group !== 'local') ? 'Connections' : 'More voices'}
            </div>
            {more.map((provider) => (
              <ActionMenuItem
                key={provider.id}
                className="voice-provider-option"
                disabled={disabled}
                onClick={() => {
                  handoff.current = true;
                  changeOpen(false);
                  onConnect(provider.id);
                }}
              >
                <ModelProviderLogo provider={provider.id} />
                <span>{voiceProviderNames[provider.id]}</span>
                <small>{provider.action}</small>
              </ActionMenuItem>
            ))}
          </div>
        )}
        {!matches.length && !showAutomatic && !showLocal && !more.length && (
          <p className="voice-picker-empty" role="status">
            No voices found. Try another name or language.
          </p>
        )}
        <ActionMenuItem
          className="voice-refresh-option"
          disabled={refreshing || disabled}
          onClick={onRefresh}
        >
          <RefreshCw size={14} className={refreshing ? 'voice-preview-loading' : undefined} />
          {refreshing ? 'Refreshing voices…' : 'Refresh voices'}
        </ActionMenuItem>
        {error && (
          <p className="voice-picker-error" role="alert">
            {error}
          </p>
        )}
      </ActionMenuPopup>
    </Menu.Root>
  );
}
