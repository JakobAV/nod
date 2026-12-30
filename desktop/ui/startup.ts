import { startupMessage, type StartupStage } from '../../src/shared/desktop-startup';
import type { StartupFeedbackDesktop } from './feedback';

type RuntimeStatus = {
  phase?: string;
  stage?: StartupStage;
  message?: string;
  error?: string;
  details?: string;
  progress?: number;
  secondsLeft?: number;
};

export type Status = RuntimeStatus & {
  remote?: boolean;
  engineReady?: boolean;
  windowError?: string;
  unlockingKeys?: boolean;
  platform?: string;
  needsServerConnection?: boolean;
  runtime?: RuntimeStatus & {
    needsWsl?: boolean;
    needsStorage?: boolean;
    needsComputerReset?: boolean;
    dataInComputer?: boolean;
    needsRuntimeArchive?: boolean;
  };
};

type Preferences = {
  theme: 'system' | 'light' | 'dark';
  resolvedTheme?: 'light' | 'dark';
};

export type WelcomeChoice = { usageData: boolean; continued: boolean };

type Desktop = StartupFeedbackDesktop & {
  ready?(): Promise<void>;
  getSettings(): Promise<{ welcome?: WelcomeChoice }>;
  saveSettings(change: { welcome: WelcomeChoice }): Promise<{ welcome?: WelcomeChoice }>;
  status(): Promise<Status>;
  getPreferences(): Promise<Preferences>;
  getConnection(): Promise<{ url: string }>;
  saveConnection(connection: { url: string; token: string } | null): Promise<void>;
  openConnectionSettings(): Promise<void>;
  closeConnectionSettings(): Promise<void>;
  continueOnboarding(): Promise<void>;
  prepare(options?: { retry: boolean }): Promise<Status>;
  warmup?(): Promise<void>;
  installWsl(): Promise<Status>;
  chooseComputerDirectory(): Promise<Status>;
  resetComputer(): Promise<Status>;
  showStartupLog(): Promise<void>;
  importRuntime(): Promise<Status | undefined>;
  onStatus(listener: (status: Status) => void): (() => void) | undefined;
  onPreferences(listener: (preferences: Preferences) => void): (() => void) | undefined;
};

export function desktopBridge() {
  return (window as Window & { nodDesktop?: Desktop }).nodDesktop;
}
export const parameters = new URLSearchParams(location.search);
export const firstSetup = parameters.get('firstSetup') === 'true';
export function applyPreferences(value: Preferences) {
  document.documentElement.dataset.theme =
    value.theme === 'system'
      ? value.resolvedTheme ||
        (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
      : value.theme;
}

export interface StartupState {
  status: Status;
  settingsError: string;
  welcome?: WelcomeChoice;
  localChoiceSaved: boolean;
  feedbackOpen: boolean;
}

export interface Launcher {
  progressView: typeof progressView;
  read(): StartupState;
  update(change: Partial<StartupState>): void;
  ready(): void;
}

export function progressView({ status, settingsError }: StartupState, working = false) {
  const runtime = status.runtime;
  const failure: Status | undefined = settingsError
    ? { phase: 'error', error: settingsError }
    : status.windowError
      ? { phase: 'error', error: status.windowError }
      : status.phase === 'error' || status.error
        ? status
        : runtime?.phase === 'error'
          ? runtime
          : undefined;
  const active =
    runtime && runtime.phase !== 'ready' && !['starting', 'ready'].includes(status.phase || '')
      ? runtime
      : status;
  const unlocking = status.unlockingKeys && !failure;
  const error =
    !working && failure
      ? failure.error || failure.message || 'Nod could not start. Try again.'
      : undefined;
  const progress =
    !failure &&
    !unlocking &&
    Number.isFinite(active.progress) &&
    active.progress! >= 0 &&
    active.progress! <= 1
      ? active.progress
      : undefined;
  const updating = status.phase === 'updating';
  const title = updating
    ? 'Updating Nod…'
    : error
      ? 'Nod needs another try'
      : status.remote
        ? 'Connecting to your server…'
        : active.message || startupMessage(active.stage);
  const description = updating
    ? 'Nod reopens when it’s done.'
    : unlocking
      ? status.platform === 'darwin'
        ? 'Nod uses your Mac’s Keychain to protect your saved connections. Allow access if macOS asks.'
        : 'Nod uses your system’s secure storage to protect your saved connections.'
      : error
        ? 'Your progress is saved.'
        : undefined;
  return {
    failure,
    updating,
    content: {
      local: !status.remote,
      title,
      description,
      error: updating ? undefined : error,
      details: !updating && error ? failure?.details : undefined,
      progress: updating ? undefined : progress,
      secondsLeft: updating || progress === undefined ? undefined : active.secondsLeft,
    },
  };
}
