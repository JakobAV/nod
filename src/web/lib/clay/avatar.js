import { Rig, STATES, restPose, ticker } from './rig.js';
import { CHARACTERS, NOD_CHARACTER } from './catalog.js';

export { STATES, NOD_CHARACTER };
export { FINISHES, finish, setFinish, onFinish } from './finish.js';

const FAILED_KEY = 'nod.paper.failed.1';
const FAILED_FOR = 7 * 86_400_000;
const listeners = new Set();
let clay;
let started = false;

export const clayAvailable = () => clay?.clayAvailable() ?? false;

function notify(persist = false) {
  if (persist) {
    try {
      window.localStorage.setItem(FAILED_KEY, String(Date.now()));
    } catch {}
  }
  for (const listener of listeners) listener();
}

async function loadClay() {
  if (!listeners.size) {
    started = false;
    return;
  }
  try {
    if (Date.now() - Number(window.localStorage.getItem(FAILED_KEY)) < FAILED_FOR) return;
  } catch {}
  try {
    clay = await import('./surface.js');
    clay.start(notify);
  } catch {
    started = false;
  }
}

export function subscribeClayAvailability(listener) {
  if (
    typeof WebGL2RenderingContext === 'undefined' ||
    typeof Worker === 'undefined' ||
    !HTMLCanvasElement.prototype.transferControlToOffscreen
  ) return () => {};
  listeners.add(listener);
  if (!started) {
    started = true;
    window.setTimeout(loadClay, 50);
  }
  return () => listeners.delete(listener);
}

const labels = (obj) => Object.entries(obj).map(([id, label]) => ({ id, label }));

export const CHARACTER_OPTIONS = labels(CHARACTERS);

const SETTLE = 0.9;

const BLANK = { update() {}, render() {}, moving: () => false, destroy() {} };

const MOMENT = 1.6;
const MOMENT_GAP = 14000;
const HOVER_LINGER = 1;
const resting = new Set();
let momentTimer = 0;

function scheduleMoment() {
  if (momentTimer || resting.size === 0) return;
  momentTimer = window.setTimeout(() => {
    momentTimer = 0;
    const ready = [...resting].filter((avatar) => avatar.ready());
    const quiet = ![...resting].some((avatar) => avatar.busy());
    if (ready.length && quiet && !ticker.reduced && !document.hidden) {
      ready[Math.floor(Math.random() * ready.length)].moment();
    }
    scheduleMoment();
  }, 3000 + Math.random() * 5000);
}

const visibilityHandlers = new WeakMap();
let visibilityObserver = null;

function observeVisibility(host, onChange) {
  if (typeof IntersectionObserver === 'undefined') return () => {};
  if (!visibilityObserver) {
    visibilityObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          visibilityHandlers.get(entry.target)?.(entry.isIntersecting);
        }
      },
      { rootMargin: '80px' },
    );
  }
  visibilityHandlers.set(host, onChange);
  visibilityObserver.observe(host);
  return () => {
    visibilityHandlers.delete(host);
    visibilityObserver?.unobserve(host);
  };
}

export function createAvatar(host, config, opts = {}) {
  const animated = opts.animated !== false;
  let cfg = { ...config };
  const rig = new Rig();
  rig.setState(cfg.state || 'idle');

  const renderer = clay?.createClay(host, cfg, { ...opts, animated, arrive: opts.arrive && !ticker.reduced }) ?? BLANK;

  let playing = animated;
  let settling = 0;
  let visible = true;
  let awake = 0;
  let overtime = 0;
  let hovered = false;
  let lastMoment = performance.now() - Math.random() * MOMENT_GAP;

  const syncTicker = () => {
    if (visible && (playing || awake > 0 || hovered || settling > 0 || renderer.moving())) ticker.add(api);
    else ticker.remove(api);
  };

  const rest = (on) => {
    if (!animated) return;
    if (on) {
      resting.add(spirit);
      scheduleMoment();
    } else resting.delete(spirit);
  };

  const wake = (seconds) => {
    if (playing) return;
    if (awake <= 0 && !hovered) rig.steady(false);
    awake = Math.max(awake, seconds);
    overtime = 0;
    settling = 0;
    syncTicker();
  };

  const spirit = {
    busy: () => awake > 0 || (!playing && settling > 0),
    ready: () => visible && !playing && awake <= 0 && !hovered && performance.now() - lastMoment > MOMENT_GAP,
    moment() {
      lastMoment = performance.now();
      wake(MOMENT);
      const side = Math.random() < 0.5 ? -1 : 1;
      rig.glance = [side * (0.35 + Math.random() * 0.35), (Math.random() * 2 - 1) * 0.25];
      rig.nextGlance = rig.t + 0.8 + Math.random() * 0.5;
      rig.nextBlink = rig.t + 0.25 + Math.random() * 0.5;
    },
  };

  const onEnter = (event) => {
    if (event.pointerType !== 'mouse' || ticker.reduced) return;
    if (!playing) wake(HOVER_LINGER);
    hovered = true;
    syncTicker();
  };
  const onMove = (event) => {
    if (!hovered) return;
    const box = host.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const x = (event.clientX - box.left) / box.width - 0.5;
    const y = (event.clientY - box.top) / box.height - 0.5;
    rig.look = [Math.max(-0.7, Math.min(0.7, x * 1.4)), Math.max(-0.3, Math.min(0.3, y * 0.6))];
  };
  const onLeave = () => {
    if (!hovered) return;
    hovered = false;
    rig.look = null;
    if (!playing) wake(HOVER_LINGER);
  };
  if (animated) {
    host.addEventListener('pointerenter', onEnter);
    host.addEventListener('pointermove', onMove);
    host.addEventListener('pointerleave', onLeave);
  }

  const settle = () => {
    settling = SETTLE;
    syncTicker();
  };

  const unobserve = animated
    ? observeVisibility(host, (isVisible) => {
        if (visible === isVisible) return;
        visible = isVisible;
        syncTicker();
      })
    : () => {};

  const api = {
    set(patch, { instant = false } = {}) {
      const prev = cfg;
      cfg = { ...cfg, ...patch };
      if (Object.keys(patch).some((k) => k !== 'state' && patch[k] !== prev[k])) renderer.update(cfg, instant);
      if ('state' in patch && cfg.state !== rig.state) rig.setState(cfg.state);
      if (!animated) renderer.render(restPose(), 0);
      else if (!playing) settle();
    },
    play() {
      if (playing || !animated) return;
      playing = true;
      awake = 0;
      rest(false);
      rig.steady(false);
      syncTicker();
    },
    pause() {
      if (!playing) return;
      playing = false;
      rest(true);
      if (!hovered) rig.steady(true);
      settle();
    },
    replay() {
      rig.setState(rig.state);
    },
    still(pose) {
      renderer.render(pose, 0);
    },
    poke() {
      rig.poke();
    },
    look(v) {
      rig.look = v;
    },
    tick(dt, reduced) {
      if (awake > 0 && !hovered) {
        awake -= dt;
        if (awake <= 0) {
          overtime += dt;
          if (overtime < 1 && Math.abs(Math.sin(rig.breathPhase)) > 0.1) awake = 1e-6;
          else {
            awake = 0;
            overtime = 0;
            rig.steady(true);
            settling = SETTLE;
          }
        }
      }
      const lively = playing || awake > 0 || hovered;
      if (!lively && (settling -= dt) <= 0) {
        settling = 0;
        syncTicker();
      }
      renderer.render(rig.step(dt, reduced || !lively), dt);
    },
    destroy() {
      rest(false);
      host.removeEventListener('pointerenter', onEnter);
      host.removeEventListener('pointermove', onMove);
      host.removeEventListener('pointerleave', onLeave);
      unobserve();
      ticker.remove(api);
      renderer.destroy();
    },
  };

  if (!animated) renderer.render(restPose(), 0);
  else if (opts.paused) api.pause();
  else syncTicker();
  return api;
}
