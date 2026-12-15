import { restPose, ticker } from './rig.js';
import { roles, rgb, BLACK as BLACK_CARD } from './palette.js';
import { finish, onFinish } from './finish.js';

let worker;
let serial = 0;
let available = false;
let busy = false;
let scheduled = false;
let timeout;
let notify;
const pending = new Map();
const live = new Set();
const redraw = () => {
  for (const render of live) render();
};
const theme = new MutationObserver(redraw);
let unsubscribe;

export const clayAvailable = () => available;

function stop(persist) {
  if (!worker) return;
  clearTimeout(timeout);
  worker.terminate();
  worker = undefined;
  theme.disconnect();
  unsubscribe?.();
  available = false;
  pending.clear();
  notify(persist);
}

function armTimeout() {
  timeout = setTimeout(() => stop(false), 10_000);
}

function schedule() {
  if (busy || scheduled || !pending.size) return;
  scheduled = true;
  queueMicrotask(() => {
    scheduled = false;
    if (!worker || !pending.size) return;
    busy = true;
    armTimeout();
    worker.postMessage({
      frames: [...pending.values()],
      dark: document.documentElement.dataset.theme === 'dark',
      flat: finish() === 'flat',
    });
    pending.clear();
  });
}

export function start(onChange) {
  notify = onChange;
  worker = new Worker(new URL('./clay-worker.js', import.meta.url), { type: 'module' });
  armTimeout();
  worker.onerror = () => stop(false);
  worker.onmessage = ({ data }) => {
    if (!worker) return;
    clearTimeout(timeout);
    if (data === 'failed') return stop(!available);
    if (data === 'ready') {
      available = true;
      theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
      unsubscribe = onFinish(redraw);
      notify();
    } else {
      busy = false;
      schedule();
    }
  };
}

const MOVE = { IN: 0.95, CHANGE: 1.3, OUT: 0.26, AT: 0.26 };
const DYE = 0.22;
const within = (v) => Math.max(0, Math.min(1, v));
const BLACK = Float32Array.from(BLACK_CARD.ramp.flatMap(rgb));
const sheetOf = (color) => {
  const c = roles(color);
  return Float32Array.from([...c.ramp.flatMap(rgb), ...rgb(c.ink), ...BLACK]);
};
function samePose(a, b) {
  for (const key in b) {
    if (Math.abs((a[key] ?? 0) - (b[key] ?? 0)) > 0.003) return false;
  }
  return true;
}

export function createClay(host, cfg, opts = {}) {
  const id = ++serial;
  const canvas = document.createElement('canvas');
  try {
    const surface = canvas.transferControlToOffscreen();
    worker.postMessage({ id, surface }, [surface]);
  } catch {
    stop(false);
    return;
  }
  canvas.className = 'avatar-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  host.append(canvas);
  const still = opts.animated === false;
  let now = cfg.character;
  let was = null;
  let swap = opts.arrive && !still ? 0 : 1;
  let wasFolded = 1;
  const foldedNow = () => (swap >= 1 ? 1 : was ? within((swap - MOVE.AT) / (1 - MOVE.AT)) : swap);
  let sheet = sheetOf(cfg.color);
  let dyeFrom = null, dyeTo = null, dye = 1;
  let px = 0;
  let eyes = 1;
  let size = 0;
  let lastPose = null;
  let lastDrawn = null;

  function resize(width) {
    const css = width || host.clientWidth || 48;
    size = css;
    eyes = css < 44 ? 1.22 : css < 72 ? 1.1 : 1;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const next = Math.min(720, Math.max(16, Math.round(css * dpr)));
    if (next === px) return false;
    px = next;
    lastDrawn = null;
    return true;
  }
  resize();

  const watch =
    'ResizeObserver' in window
      ? new ResizeObserver((entries) => {
          if (resize(entries[0]?.contentRect?.width) && lastPose) api.render(lastPose, 0);
        })
      : null;
  watch?.observe(host);

  const api = {
    update(next, instant = false) {
      const target = next.character;
      if (target !== now) {
        const cut = still || instant || ticker.reduced;
        wasFolded = foldedNow();
        was = cut ? null : now;
        swap = cut ? 1 : 0;
        now = target;
      } else if (instant) {
        was = null;
        swap = 1;
      }
      if (next.color !== cfg.color) {
        const to = sheetOf(next.color);
        if (still || instant) {
          sheet = to;
          dye = 1;
        } else {
          dyeFrom = sheet.slice();
          dyeTo = to;
          dye = 0;
        }
      } else if (instant && dye < 1) {
        sheet = dyeTo;
        dye = 1;
      }
      cfg = next;
      lastDrawn = null;
    },
    render(pose, dt = 0) {
      if (swap < 1) {
        swap = Math.min(1, swap + dt / (was ? MOVE.CHANGE : MOVE.IN));
        if (swap >= 1) was = null;
      }
      if (dye < 1) {
        dye = Math.min(1, dye + dt / DYE);
        const k = dye * dye * (3 - 2 * dye);
        sheet = dyeFrom.map((v, i) => v + (dyeTo[i] - v) * k);
      }
      const p = pose || restPose();
      lastPose = p;
      if (!px) resize();
      if (!available) return;
      const moving = swap < 1 || dye < 1;
      if (!moving && lastDrawn && lastDrawn.px === px && samePose(lastDrawn.pose, p)) return;
      const layers = [];
      if (swap < 1) {
        if (was) {
          const open = within(swap / MOVE.OUT);
          if (open < 1) layers.push({ id: was, grow: 1, seen: 1 - within(open / 0.15), fold: wasFolded * (1 - open) });
        }
        const fold = foldedNow();
        layers.push({ id: now, grow: 1, fold, seen: within((fold - 0.86) / 0.12) });
      } else {
        layers.push({ id: now, grow: 1, seen: 1 });
      }
      pending.set(id, { id, px, layers, sheet, pose: p, opts, eyes, size });
      schedule();
      lastDrawn = moving ? null : { px, pose: { ...p } };
    },
    moving: () => swap < 1 || dye < 1,
    destroy() {
      live.delete(redraw);
      pending.delete(id);
      worker?.postMessage({ id });
      watch?.disconnect();
      canvas.remove();
    },
  };
  const redraw = () => {
    lastDrawn = null;
    if (lastPose) api.render(lastPose, 0);
  };
  live.add(redraw);
  return api;
}
