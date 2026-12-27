import { accessReady } from './bootstrap';
import { connectToServer, sessionStore } from './lib/session';
import { desktopSettingsAvailable } from './lib/desktop';
import './access.css';

const root = document.getElementById('root')!;
const template = (id: string) =>
  document.querySelector<HTMLTemplateElement>(id)!.content.cloneNode(true);
function setDisabled(button: HTMLButtonElement, disabled: boolean) {
  button.disabled = disabled;
  button.toggleAttribute('data-disabled', disabled);
}
function showAccess() {
  const listeners = new AbortController();
  const { signal } = listeners;
  const page = template('#access') as DocumentFragment;
  const form = page.querySelector('form')!;
  const input = form.querySelector('input')!;
  const submit = form.querySelector<HTMLButtonElement>('[type=submit]')!;
  const connect = submit.textContent;
  const toggle = form.querySelector<HTMLButtonElement>('.password-input-toggle')!;
  const show = toggle.getAttribute('aria-label')!;
  const revealIcon = toggle.firstElementChild!;
  const hideIcon = template('#hide-token');
  const tip = document.createElement('span');
  tip.className = 'tooltip-surface tooltip';
  tip.id = 'reveal-hint';
  tip.setAttribute('role', 'tooltip');
  tip.setAttribute('data-analytics-private', '');
  let timer: number | undefined;
  function closeTip() {
    clearTimeout(timer);
    tip.remove();
    toggle.removeAttribute('aria-describedby');
  }
  function openTip() {
    if (signal.aborted || toggle.disabled) return;
    tip.textContent = toggle.getAttribute('aria-label');
    document.body.append(tip);
    const bounds = toggle.getBoundingClientRect();
    tip.style.left =
      Math.max(
        8,
        Math.min(
          innerWidth - tip.offsetWidth - 8,
          bounds.left + (bounds.width - tip.offsetWidth) / 2,
        ),
      ) + 'px';
    tip.style.top =
      (bounds.top > tip.offsetHeight + 16 ? bounds.top - tip.offsetHeight - 8 : bounds.bottom + 8) +
      'px';
    toggle.setAttribute('aria-describedby', tip.id);
  }
  function reveal(visible: boolean) {
    closeTip();
    input.type = visible ? 'text' : 'password';
    toggle.setAttribute(
      'aria-label',
      visible ? 'Hide ' + form.querySelector('label')!.textContent : show,
    );
    toggle.setAttribute('aria-pressed', String(visible));
    toggle.replaceChildren(visible ? hideIcon.cloneNode(true) : revealIcon);
  }
  const hide = () => reveal(false);
  window.addEventListener('blur', hide, { signal });
  window.addEventListener(
    'focus',
    () => {
      if (!input.disabled && !sessionStore.getSnapshot().loading) void sessionStore.refresh();
    },
    { signal },
  );
  document.addEventListener('visibilitychange', hide, { signal });
  window.addEventListener('scroll', closeTip, { signal });
  window.addEventListener('resize', closeTip, { signal });
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Escape') closeTip();
    },
    { signal },
  );
  form.onreset = () => {
    hide();
    setDisabled(submit, true);
  };
  toggle.onpointerenter = (event) => {
    if (event.pointerType !== 'touch') timer = window.setTimeout(openTip, 100);
  };
  toggle.onpointerleave = toggle.onblur = closeTip;
  toggle.onfocus = () => {
    if (toggle.matches(':focus-visible')) openTip();
  };
  toggle.onclick = () => reveal(input.type === 'password');
  const update = () => {
    setDisabled(submit, input.disabled || !input.value.trim());
  };
  input.oninput = input.onchange = update;
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (input.disabled || !input.value.trim()) return;
    hide();
    input.disabled = true;
    setDisabled(toggle, true);
    setDisabled(submit, true);
    submit.textContent = 'Connecting…';
    form.querySelector('[role="alert"]')?.remove();
    const error = await connectToServer(input.value, sessionStore.refresh);
    if (signal.aborted) return;
    if (error) {
      submit.before(template('#access-error'));
      form.querySelector('[role="alert"]')!.textContent = error;
    }
    input.disabled = false;
    setDisabled(toggle, false);
    update();
    submit.textContent = connect;
  };
  root.replaceChildren(page);
  update();
  return () => {
    listeners.abort();
    input.value = '';
    closeTip();
    root.replaceChildren();
  };
}

void accessReady.then(() => {
  let close: (() => void) | undefined;
  function start() {
    const state = sessionStore.getSnapshot();
    if (state.loading) return;
    if (
      state.locked &&
      !desktopSettingsAvailable() &&
      !/^\/privacy\/?$/.test(location.pathname) &&
      !import.meta.env.DEV
    ) {
      close ??= showAccess();
      return;
    }
    stop();
    close?.();
    const status = document.createElement('p');
    status.className = 'access-loading';
    status.setAttribute('role', 'status');
    status.textContent = 'Opening Nod…';
    root.replaceChildren(status);
    void import('./main').catch(() => {
      const retry = document.createElement('button');
      retry.className = 'access-loading button button-primary';
      retry.textContent = 'Nod could not load. Reload Nod.';
      retry.onclick = () => location.reload();
      root.replaceChildren(retry);
    });
  }
  const stop = sessionStore.subscribe(start);
  start();
});
