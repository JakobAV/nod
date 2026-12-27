import { useId, useRef, useState } from 'react';
import { Menu } from '@base-ui/react/menu';
import { Progress } from '@base-ui/react/progress';
import type { SpeechVoice } from '../../shared/speech';
import {
  CaretDownIcon,
  DownloadSimpleIcon,
  CircleNotchIcon,
  PlayIcon,
  StopIcon,
} from '../ui/icons';
import { ActionMenuItem, ActionMenuPopup, ActionMenuRadioItem } from '../ui/action-menu';
import { ModelProviderLogo } from './models';
import { Button } from '../ui/button';
import { SearchField } from '../ui/search-field';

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
    <CircleNotchIcon className="voice-preview-loading" />
  ) : playing ? (
    <StopIcon size="sm" />
  ) : (
    <PlayIcon />
  );
  const props = {
    type: 'button',
    variant: 'ghost',
    square: true,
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
  const search = useRef<HTMLInputElement>(null);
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
  return (
    <Menu.Root
      open={open}
      modal={false}
      highlightItemOnHover={false}
      onOpenChange={onOpenChange}
      onOpenChangeComplete={(next) => {
        if (next) search.current?.focus();
        else setQuery('');
      }}
    >
      <Menu.Trigger
        aria-haspopup="dialog"
        disabled={disabled}
        aria-labelledby={`${labelledBy} ${id}-value`}
        render={
          <Button
            type="button"
            variant="outline"
            className="voice-picker-trigger"
            focusableWhenDisabled
          />
        }
        onClick={(event) => {
          if (event.detail !== 0 || disabled) return;
          event.preventBaseUIHandler();
          onOpenChange(!open);
        }}
        onKeyDown={(event) => {
          if (
            disabled ||
            event.altKey ||
            event.ctrlKey ||
            event.metaKey ||
            !['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)
          )
            return;
          event.preventBaseUIHandler();
          event.preventDefault();
          onOpenChange(true);
        }}
      >
        <span id={`${id}-value`}>
          {value === null
            ? voices.length
              ? 'Automatic'
              : 'Choose voice'
            : (selected?.name ?? 'Unavailable voice')}
        </span>
        <CaretDownIcon size="xs" />
      </Menu.Trigger>
      <ActionMenuPopup role="dialog" label="Choose voice" className="voice-choice-menu">
        <SearchField
          ref={search}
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
          }}
        />
        <Menu.RadioGroup
          className="menu-list"
          role="menu"
          aria-label="Choose voice"
          value={value}
          onValueChange={onChange}
          disabled={disabled}
        >
          {showAutomatic && (
            <ActionMenuRadioItem className="voice-choice" value={null} closeOnClick={false}>
              <span className="voice-picker-label">
                <span>Automatic</span>
                <small>Matches the conversation language</small>
              </span>
            </ActionMenuRadioItem>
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
                    <ActionMenuRadioItem
                      className="voice-choice"
                      value={voice.id}
                      label={voice.name}
                      closeOnClick={false}
                      aria-label={`Choose ${voice.name}, ${voice.description}, ${sourceLabel(voice)}`}
                    >
                      <span className="voice-picker-label">
                        <span>{voice.name}</span>
                        <small>{voice.description}</small>
                      </span>
                    </ActionMenuRadioItem>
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
                    closeOnClick={false}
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
                    {!downloading && <DownloadSimpleIcon size="sm" />}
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
                  onClick={() => onConnect(provider.id)}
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
            closeOnClick={false}
            disabled={refreshing || disabled}
            onClick={onRefresh}
          >
            {refreshing ? 'Refreshing voices…' : 'Refresh voices'}
          </ActionMenuItem>
          {error && (
            <p className="voice-picker-error" role="alert">
              {error}
            </p>
          )}
        </Menu.RadioGroup>
      </ActionMenuPopup>
    </Menu.Root>
  );
}
