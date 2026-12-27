import { Tooltip } from '../ui/tooltip';
import { lazy, Suspense, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ContextMenu } from '@base-ui/react/context-menu';
import { Menu } from '@base-ui/react/menu';
import { Popover } from '@base-ui/react/popover';
import { Meter } from '@base-ui/react/meter';
import type { useVoiceRecorder } from '../hooks/use-voice-recorder';
import {
  CircleNotchIcon,
  MicrophoneIcon,
  PauseIcon,
  PlayIcon,
  TrashIcon,
  XIcon,
} from '../ui/common-icons';
import { Button } from '../ui/button';
import { ActionMenuItem, ActionMenuPopup, ActionMenuRadioItem } from '../ui/action-menu';
import './audio-player.css';
import './voice-recorder.css';

export function MicrophonePicker({
  recorder,
  disabled,
  children,
  setup,
  setupOpen,
  onSetupOpenChange,
}: {
  recorder: ReturnType<typeof useVoiceRecorder>;
  disabled: boolean;
  children: ReactNode;
  setup: ReactNode;
  setupOpen: boolean;
  onSetupOpenChange(open: boolean): void;
}) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const selected = recorder.microphones.find((device) => device.deviceId === recorder.microphoneId);
  function changeOpen(value: boolean) {
    if (value && disabled) return;
    setOpen(value);
    if (value) {
      onSetupOpenChange(false);
      void recorder.refreshMicrophones();
    } else recorder.cancelMicrophoneDiscovery();
  }
  useEffect(() => {
    if (disabled || setupOpen) changeOpen(false);
  }, [disabled, setupOpen]);
  return (
    <>
      <ContextMenu.Root open={open} onOpenChange={changeOpen} disabled={disabled}>
        <ContextMenu.Trigger
          ref={anchor}
          className="composer-microphone"
          onKeyDown={(event) => {
            if (
              event.key === 'ContextMenu' ||
              (event.shiftKey && event.key === 'F10') ||
              (event.altKey && event.key === 'ArrowDown')
            ) {
              event.preventDefault();
              changeOpen(true);
            }
          }}
        >
          {children}
        </ContextMenu.Trigger>
        <ActionMenuPopup
          label="Microphone"
          className="microphone-picker"
          anchor={anchor}
          side="top"
          data-analytics-private
        >
          <p className="microphone-picker-heading">Microphone</p>
          {recorder.microphoneAccess ? (
            <Menu.RadioGroup
              value={selected?.deviceId ?? ''}
              onValueChange={recorder.selectMicrophone}
            >
              <ActionMenuRadioItem value="" aria-label="System default">
                <span>System default</span>
              </ActionMenuRadioItem>
              {recorder.microphones.map((device, index) => {
                const label = device.label || `Microphone ${index + 1}`;
                return (
                  <ActionMenuRadioItem
                    key={device.deviceId}
                    value={device.deviceId}
                    aria-label={label}
                  >
                    <span>{label}</span>
                  </ActionMenuRadioItem>
                );
              })}
            </Menu.RadioGroup>
          ) : (
            <ActionMenuItem
              aria-label="Allow microphone access"
              closeOnClick={false}
              disabled={recorder.discovering}
              onClick={() => void recorder.discoverMicrophones()}
            >
              {recorder.discovering ? (
                <CircleNotchIcon size="sm" className="spin" />
              ) : (
                <MicrophoneIcon size="sm" />
              )}
              {recorder.discovering ? 'Waiting for permission…' : 'Allow microphone access'}
            </ActionMenuItem>
          )}
          {recorder.microphoneFailure && <p role="alert">{recorder.microphoneFailure}</p>}
        </ActionMenuPopup>
      </ContextMenu.Root>
      <Popover.Root open={setupOpen} onOpenChange={onSetupOpenChange}>
        <Popover.Portal>
          <Popover.Positioner
            anchor={anchor}
            align="end"
            side="top"
            sideOffset={8}
            collisionPadding={12}
          >
            <Popover.Popup
              className="microphone-setup"
              data-analytics-private
              aria-label="Audio messages"
            >
              {setup}
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    </>
  );
}

function recordingTime(milliseconds: number) {
  const seconds = Math.floor(milliseconds / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function RecordingWaveform({ levels, progress = 1 }: { levels: number[]; progress?: number }) {
  const clip = useId();
  const bars = Array.from({ length: 64 }, (_, index) => {
    const start = Math.floor((index * levels.length) / 64);
    const end = Math.max(start + 1, Math.floor(((index + 1) * levels.length) / 64));
    const peak = Math.max(0.12, Math.sqrt(Math.min(1, Math.max(0, ...levels.slice(start, end)))));
    return (
      <rect key={index} x={index * 5} y={16 - peak * 14} width="3" height={peak * 28} rx="1.5" />
    );
  });
  return (
    <svg viewBox="0 0 320 32" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <clipPath id={clip}>
          <rect width={320 * progress} height="32" />
        </clipPath>
      </defs>
      <g className="recording-waveform-base">{bars}</g>
      <g className="recording-waveform-progress" clipPath={`url(#${clip})`}>
        {bars}
      </g>
    </svg>
  );
}

const RecordingSeek = lazy(() => import('./recording-seek'));

function RecordingPreview({
  recording,
  sending,
  levels,
}: {
  recording: NonNullable<ReturnType<typeof useVoiceRecorder>['recording']>;
  sending: boolean;
  levels: number[];
}) {
  const audio = useRef<HTMLAudioElement>(null);
  const playButton = useRef<HTMLButtonElement>(null);
  const [playing, setPlaying] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [failed, setFailed] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(recording.duration / 1000);
  const timeLabel = `${recordingTime(current * 1000)} of ${recordingTime(Math.ceil(duration) * 1000)}`;
  const progress = duration ? Math.min(1, current / duration) : 0;
  useEffect(() => {
    const element = audio.current;
    if (element) element.src = recording.url;
    playButton.current?.focus();
    return () => {
      element?.pause();
      element?.removeAttribute('src');
      element?.load();
    };
  }, []);
  useEffect(() => {
    if (sending) audio.current?.pause();
  }, [sending]);
  function pause() {
    setPlaying(false);
    setWaiting(false);
  }
  return (
    <div className="recording-preview" role="group" aria-label="Preview recording">
      <audio
        ref={audio}
        src={recording.url}
        preload="metadata"
        onDurationChange={(event) => {
          const value = event.currentTarget.duration;
          if (Number.isFinite(value) && value > 0) setDuration(value);
        }}
        onPlay={(event) => {
          document.querySelectorAll('audio').forEach((other) => {
            if (other !== event.currentTarget) other.pause();
          });
          setPlaying(true);
        }}
        onPlaying={() => setWaiting(false)}
        onWaiting={() => setWaiting(true)}
        onPause={pause}
        onEnded={() => {
          pause();
          setCurrent(Math.ceil(duration));
        }}
        onTimeUpdate={(event) => setCurrent(event.currentTarget.currentTime)}
        onError={() => {
          pause();
          setFailed(true);
        }}
      />
      <button
        ref={playButton}
        type="button"
        className="audio-player-play"
        aria-label={playing ? 'Pause recording' : 'Play recording'}
        disabled={sending}
        onClick={() => {
          const element = audio.current;
          if (!element) return;
          if (!element.paused) {
            element.pause();
            return;
          }
          setFailed(false);
          setWaiting(true);
          if (element.error) element.load();
          if (element.ended || element.currentTime >= duration) element.currentTime = 0;
          void element.play().catch(() => {
            if (audio.current !== element) return;
            pause();
            setFailed(true);
          });
        }}
      >
        {waiting ? <CircleNotchIcon className="spin" /> : playing ? <PauseIcon /> : <PlayIcon />}
      </button>
      <Tooltip
        content={`${recordingTime(current * 1000)} / ${recordingTime(Math.ceil(duration) * 1000)}`}
      >
        <span className="recording-preview-time" aria-label={timeLabel}>
          {recordingTime((current > 0 || playing ? current : Math.ceil(duration)) * 1000)}
        </span>
      </Tooltip>
      <Suspense
        fallback={
          <div className="recording-preview-position" aria-busy="true">
            <RecordingWaveform levels={levels} progress={progress} />
          </div>
        }
      >
        <RecordingSeek
          current={current}
          duration={duration}
          disabled={sending || !duration || failed}
          label={timeLabel}
          onSeek={(value) => {
            if (!audio.current) return;
            audio.current.currentTime = value;
            setCurrent(audio.current.currentTime);
          }}
        >
          <RecordingWaveform levels={levels} progress={progress} />
        </RecordingSeek>
      </Suspense>
      {failed && <p role="alert">Preview unavailable. You can still send this recording.</p>}
    </div>
  );
}

export function VoiceRecorder({
  recorder,
  sending,
  preparing = false,
  progress,
  onCancel,
  onDiscard,
}: {
  recorder: ReturnType<typeof useVoiceRecorder>;
  sending: boolean;
  preparing?: boolean;
  progress?: number;
  onCancel?(): void;
  onDiscard(): void;
}) {
  const discardButton = useRef<HTMLButtonElement>(null);
  const sampledAt = useRef(-1);
  const [levels, setLevels] = useState<number[]>([]);
  const { phase, recording, elapsed, level } = recorder;
  const preview = phase === 'preview' && recording && !sending;
  useEffect(() => {
    if (phase === 'requesting') discardButton.current?.focus();
  }, [phase]);
  useEffect(() => {
    if (phase !== 'recording' || elapsed === sampledAt.current) return;
    const restart = elapsed < sampledAt.current;
    sampledAt.current = elapsed;
    setLevels((current) =>
      elapsed === 0 ? [] : [...(restart ? [] : current), level].slice(-3000),
    );
  }, [phase, elapsed, level]);
  if (phase === 'idle') return null;
  return (
    <section
      className="voice-recorder voice-recorder-inline"
      aria-label="Audio message"
      data-analytics-private
    >
      <div className="voice-recorder-bar">
        {preview ? (
          <RecordingPreview
            key={recording.url}
            recording={recording}
            sending={sending}
            levels={levels}
          />
        ) : phase === 'recording' ? (
          <div className="voice-recorder-input">
            <span className="voice-recorder-dot" aria-hidden="true" />
            <span className="voice-recorder-time" role="timer" aria-label="Recording duration">
              {recordingTime(elapsed)}
            </span>
            <Meter.Root
              className="voice-recorder-level"
              aria-label="Microphone input level"
              value={Math.round(level * 100)}
            >
              <RecordingWaveform levels={[...Array<number>(64).fill(0), ...levels].slice(-64)} />
            </Meter.Root>
          </div>
        ) : (
          <div className="voice-recorder-status" role="status">
            <CircleNotchIcon className="spin" />
            <span>
              {phase === 'requesting'
                ? 'Waiting for microphone…'
                : preparing
                  ? `Preparing audio messages${progress === undefined ? '…' : ` · ${progress}%`}`
                  : sending
                    ? 'Sending…'
                    : 'Preparing audio…'}
            </span>
          </div>
        )}
        <div className="voice-recorder-actions">
          <Button
            ref={discardButton}
            type="button"
            variant="ghost"
            square
            aria-label={
              preparing
                ? 'Cancel sending'
                : phase === 'requesting'
                  ? 'Cancel recording'
                  : 'Discard recording'
            }
            title={
              preparing
                ? 'Cancel sending'
                : phase === 'requesting'
                  ? 'Cancel recording'
                  : 'Discard recording'
            }
            onClick={preparing ? onCancel : onDiscard}
            disabled={sending && !preparing}
          >
            {preparing ? <XIcon /> : <TrashIcon />}
          </Button>
        </div>
      </div>
      {preview && recorder.notice && <p>{recorder.notice}</p>}
    </section>
  );
}

export function VoiceSetup({ error, onRetry }: { error: string; onRetry(): void }) {
  return (
    <div className="voice-setup">
      <p role="alert">{error}</p>
      <Button type="button" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}
