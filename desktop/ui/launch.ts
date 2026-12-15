import { initializeFocusVisibility } from '../../src/web/lib/focus';
import {
  desktopBridge,
  applyPreferences,
  firstSetup,
  parameters,
  progressView,
  type Launcher,
  type StartupState,
} from './startup';

const desktop = desktopBridge();
declare const NodStartup: typeof import('./setup');

document.documentElement.dataset.theme = window.matchMedia?.('(prefers-color-scheme: dark)').matches
  ? 'dark'
  : 'light';

initializeFocusVisibility();

const root = document.getElementById('root')!;
const settingsPage = parameters.get('server') === 'true' || parameters.get('onboarding') === 'true';
let state: StartupState = {
  status: !desktop
    ? { phase: 'error', error: 'Open Nod to finish setup.' }
    : parameters.has('unlocking')
      ? { phase: 'starting', unlockingKeys: true, platform: parameters.get('unlocking')! }
      : { phase: 'preparing' },
  settingsError: '',
  localChoiceSaved: false,
  feedbackOpen: false,
};

let acknowledged = false;
const launcher: Launcher = {
  progressView,
  read: () => state,
  update(change) {
    state = { ...state, ...change };
    render();
  },
  ready() {
    if (acknowledged) return;
    acknowledged = true;
    void desktop?.ready?.();
  },
};

let loading = false;
let interactive: (() => void) | undefined;
let panel: HTMLElement | undefined;
let local: boolean | undefined;
function render() {
  if (interactive) return interactive();
  if (loading) return;
  const { failure, updating, content } = progressView(state);
  if (
    settingsPage ||
    firstSetup ||
    state.feedbackOpen ||
    failure ||
    content.progress !== undefined
  ) {
    loading = true;
    const script = document.createElement('script');
    script.src = './setup.js';
    script.onload = () => {
      interactive = NodStartup.mount(launcher);
      interactive();
    };
    script.onerror = () => {
      const error = document.createElement('p');
      error.className = 'ob-native-error';
      error.setAttribute('role', 'alert');
      error.textContent =
        'Nod could not load the setup controls. Close and reopen Nod to try again.';
      root.replaceChildren(error);
      launcher.ready();
    };
    document.head.append(script);
    return;
  }
  const initial = !panel;
  if (!panel || local !== content.local) {
    local = content.local;
    const template = document.querySelector<HTMLTemplateElement>(local ? '#local' : '#remote')!;
    if (!panel) {
      root.replaceChildren(template.content.cloneNode(true));
      panel = root.querySelector('main')!;
      panel.querySelector('button')!.onclick = () => void desktop?.openConnectionSettings();
    } else {
      const note = '.setup-progress-note';
      panel.querySelector(note)!.replaceWith(template.content.querySelector(note)!.cloneNode(true));
    }
  }
  const heading = panel.querySelector('h1')!;
  if (heading.textContent !== content.title) {
    panel.setAttribute('aria-label', content.title);
    heading.textContent = content.title;
  }
  const description = panel.querySelector<HTMLElement>('[role="status"] p')!;
  if (description.textContent !== (content.description ?? '')) {
    description.textContent = content.description ?? '';
    description.hidden = !content.description;
  }
  panel.querySelector('button')!.hidden = updating;
  panel.querySelector<HTMLElement>('.setup-progress-actions')!.hidden = updating;
  if (initial) panel.focus();
  launcher.ready();
}

desktop?.onStartupFeedback?.(() => launcher.update({ feedbackOpen: true }));
if (desktop && !settingsPage) {
  let receivedStatus = false;
  desktop.onStatus((status) => {
    receivedStatus = true;
    launcher.update({ status });
  });
  desktop.onPreferences(applyPreferences);
  void desktop.status().then(
    (status) => {
      if (!receivedStatus) launcher.update({ status });
    },
    () => {
      if (!receivedStatus)
        launcher.update({ status: { phase: 'error', error: 'Nod could not start. Try again.' } });
    },
  );
  void Promise.all([desktop.getPreferences(), desktop.getSettings()])
    .then(([preferences, settings]) => {
      applyPreferences(preferences);
      if (firstSetup) {
        launcher.update({
          localChoiceSaved: Boolean(settings.welcome),
          welcome: settings.welcome ?? { usageData: true, continued: false },
        });
        void desktop.warmup?.().catch(() => {});
      }
    })
    .catch(() =>
      launcher.update({ settingsError: 'Your saved settings could not be opened. Try again.' }),
    );
}
render();
