import { restPose } from './rig.js';
import { roles, rgb, PAPER, ORANGE } from './palette.js';
import { MODELS, FLOOR } from './models.js';
import { createRenderer, MAX, FRAME, BLACK, STYLE } from './paper-gl.js';

export { STYLE };

const FINISH = 'nod-avatar-finish';
let flat = false;
try {
  flat = localStorage.getItem(FINISH) === 'flat';
} catch {}
export const finish = () => (flat ? 'flat' : 'paper');
const shown = new Set();
export const onFinish = (fn) => shown.add(fn);
const live = new Set();
function showFinish(name) {
  flat = name === 'flat';
  for (const redraw of live) redraw();
  for (const fn of shown) fn(finish());
}
export function setFinish(name) {
  showFinish(name);
  try {
    localStorage.setItem(FINISH, finish());
  } catch {}
}

const MOTION = 'nod-avatar-motion-2';
const MOTIONS = ['scraps', 'net', 'build'];
let moves = 'build';
try {
  localStorage.removeItem('nod-avatar-motion');
  const saved = localStorage.getItem(MOTION);
  if (MOTIONS.includes(saved)) moves = saved;
} catch {}
export const motion = () => moves;
const heard = new Set();
export const onMotion = (fn) => heard.add(fn);
function showMotion(name) {
  if (!MOTIONS.includes(name)) return;
  moves = name;
  for (const fn of heard) fn(moves);
}
export function setMotion(name) {
  showMotion(name);
  try {
    localStorage.setItem(MOTION, moves);
  } catch {}
}

window.addEventListener('storage', (e) => {
  if (e.key === FINISH) showFinish(e.newValue);
  if (e.key === MOTION) showMotion(e.newValue);
});

const style = structuredClone(STYLE);
export const getStyle = () => structuredClone(style);
export function setStyle(next = {}) {
  for (const [group, values] of Object.entries(next)) {
    if (!style[group] || typeof values !== 'object' || !values) continue;
    for (const [key, value] of Object.entries(values)) if (key in style[group] && Number.isFinite(value)) style[group][key] = value;
  }
  for (const redraw of live) redraw();
}

const darkPage = () => document.documentElement.dataset.theme === 'dark';
new MutationObserver(() => {
  for (const redraw of live) redraw();
}).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

const canWorker =
  typeof Worker !== 'undefined' &&
  typeof OffscreenCanvas !== 'undefined' &&
  typeof HTMLCanvasElement !== 'undefined' &&
  typeof HTMLCanvasElement.prototype.transferControlToOffscreen === 'function';

let worker = null;
let workerReady = false;
let workerFailed = false;
let workerLost = false;
let workerBusy = false;
let workerScheduled = false;
let workerSerial = 0;
let scrolling = false;
let scrollTimer = 0;
const workerPending = new Map();
const workerInstances = new Map();
const workerNeeded = new Set();

if (typeof window !== 'undefined') {
  const markScrolling = () => {
    if (!scrolling) {
      scrolling = true;
      if (worker && workerReady) worker.postMessage({ scrolling: true });
    }
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => {
      scrolling = false;
      if (worker && workerReady) worker.postMessage({ scrolling: false });
    }, 180);
  };
  window.addEventListener('scroll', markScrolling, { passive: true });
  window.addEventListener('wheel', markScrolling, { passive: true });
  window.addEventListener('touchmove', markScrolling, { passive: true });
}

function flushWorker() {
  if (!worker || !workerReady || workerLost || workerBusy || workerScheduled || !workerPending.size) return;
  workerScheduled = true;
  queueMicrotask(() => {
    workerScheduled = false;
    if (!worker || !workerReady || workerLost || workerBusy || !workerPending.size) return;
    const frames = [...workerPending.values()];
    workerPending.clear();
    workerBusy = true;
    worker.postMessage({
      frames,
      dark: darkPage(),
      flat: finish() === 'flat',
      style,
    });
  });
}

function failWorker() {
  workerFailed = true;
  workerReady = false;
  workerLost = false;
  workerBusy = false;
  worker?.terminate();
  worker = null;
  workerPending.clear();
  initMain();
  const instances = [...workerInstances.values()];
  workerInstances.clear();
  for (const inst of instances) inst.fallback();
}

function ensureWorker() {
  if (worker || workerFailed || !canWorker) return Boolean(worker);
  try {
    worker = new Worker(new URL('./paper-worker.js', import.meta.url), { type: 'module' });
    worker.onerror = failWorker;
    worker.onmessage = ({ data }) => {
      if (data === 'failed') {
        failWorker();
        return;
      }
      if (data === 'lost') {
        workerLost = true;
        workerBusy = false;
        return;
      }
      if (data === 'restored') {
        workerLost = false;
        workerBusy = false;
        workerPending.clear();
        for (const redraw of live) redraw();
        return;
      }
      if (data === 'ready') {
        workerReady = true;
        if (scrolling) worker.postMessage({ scrolling: true });
        for (const inst of [...workerInstances.values()]) inst.attach();
        for (const id of workerNeeded) worker.postMessage({ need: id });
      } else {
        workerBusy = false;
      }
      flushWorker();
    };
    return true;
  } catch {
    failWorker();
    return false;
  }
}

let mainGl = null;
let mainCanvas = null;
let mainRenderer = null;
let mainState = 'untried';

let webgl2Support = null;
function hasWebGL2() {
  if (webgl2Support !== null) return webgl2Support;
  try {
    const probe = document.createElement('canvas');
    probe.width = probe.height = 1;
    const g = probe.getContext('webgl2');
    webgl2Support = Boolean(g);
    g?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    webgl2Support = false;
  }
  return webgl2Support;
}

function initMain() {
  if (mainState !== 'untried') return mainState === 'ok';
  mainState = 'failed';
  try {
    mainCanvas = document.createElement('canvas');
    mainCanvas.width = mainCanvas.height = MAX;
    mainGl = mainCanvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: true, depth: true });
    if (!mainGl) return false;
    mainCanvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      mainState = 'lost';
    });
    mainCanvas.addEventListener('webglcontextrestored', () => {
      mainRenderer = createRenderer(mainGl, mainCanvas);
      mainState = 'ok';
      for (const redraw of live) redraw();
    });
    mainRenderer = createRenderer(mainGl, mainCanvas);
    mainState = 'ok';
  } catch {
    return false;
  }
  return true;
}

export const paperAvailable = () => {
  if (mainState === 'ok') return true;
  if (canWorker && !workerFailed) return hasWebGL2() && (ensureWorker() || initMain());
  return initMain();
};

const SWAP = 0.5;
const ARRIVE = 0.7;
const MOVES = {
  net: { IN: 0.85, CHANGE: 1.1, OUT: 0.23, AT: 0.23 },
  build: { IN: 0.95, CHANGE: 1.3, OUT: 0.26, AT: 0.26 },
};
const DYE = 0.22;
const within = (v) => Math.max(0, Math.min(1, v));
const sheetOf = (color) => {
  const c = roles(color?.base ?? color);
  const ink = color?.ink ?? c.ink;
  const card = roles(color?.card ?? (ink === PAPER ? 'chalk' : 'ink'));
  return Float32Array.from([...c.ramp.flatMap(rgb), ...rgb(ink), ...card.ramp.flatMap(rgb)]);
};

function samePose(a, b) {
  for (const key in b) {
    if (Math.abs((a[key] ?? 0) - (b[key] ?? 0)) > 0.0005) return false;
  }
  return true;
}

export function createPaper(host, cfg, opts = {}) {
  const makeCanvas = () => {
    const el = document.createElement('canvas');
    el.className = 'avatar-canvas';
    el.setAttribute('aria-hidden', 'true');
    return el;
  };
  let canvas = makeCanvas();
  host.append(canvas);

  const useWorker = !opts.models && ensureWorker();
  let wid = 0;
  let transferred = false;
  let ctx = null;

  const models = opts.models ?? MODELS;
  const named = (id) => (Object.hasOwn(models, id) ? id : Object.keys(models)[0]);
  let now = named(cfg.character);
  let was = null;
  let swap = (opts.arrive && opts.animated !== false) || opts.pending ? 0 : 1;
  let how = motion();
  let unfolding = swap < 1 && how !== 'scraps';
  let wasFolded = 1;
  const foldedNow = () => (!unfolding ? within((swap - 0.2) / 0.8) : was ? within((swap - MOVES[how].AT) / (1 - MOVES[how].AT)) : swap);
  let sheet = sheetOf(cfg.color);
  let dyeFrom = null, dyeTo = null, dye = 1;
  let px = 0;
  let eyes = 1;
  let size = 0;
  let lastPose = null;
  let lastDrawn = null;
  let lastDrawAt = 0;

  const fallback = () => {
    const oldId = wid;
    wid = 0;
    if (oldId) {
      workerInstances.delete(oldId);
      workerPending.delete(oldId);
    }
    if (transferred) {
      const fresh = makeCanvas();
      canvas.replaceWith(fresh);
      canvas = fresh;
      transferred = false;
    }
    initMain();
    ctx = canvas.getContext('2d');
    if (px && canvas.width !== px) canvas.width = canvas.height = px;
    lastDrawn = null;
    if (lastPose && swap > 0) api.render(lastPose, 0);
  };

  const attach = () => {
    if (!wid || !worker || !workerReady || transferred) return;
    try {
      const surface = canvas.transferControlToOffscreen();
      transferred = true;
      worker.postMessage({ id: wid, surface }, [surface]);
    } catch {
      fallback();
    }
  };

  if (useWorker) {
    wid = ++workerSerial;
    workerInstances.set(wid, { attach, fallback });
    workerNeeded.add(now);
    if (workerReady) {
      attach();
      worker.postMessage({ need: now });
    }
  } else {
    initMain();
    ctx = canvas.getContext('2d');
  }

  function resize(width) {
    const css = width || size || host.clientWidth || 48;
    size = css;
    eyes = css < 44 ? 1.22 : css < 72 ? 1.1 : 1;
    const dpr = Math.min(window.devicePixelRatio || 1, css > 160 ? 1.5 : 2);
    const next = Math.min(MAX, Math.max(16, Math.round(css * dpr * (css < 72 ? 1.5 : 1))));
    if (next === px) return false;
    px = next;
    lastDrawn = null;
    if (!wid && canvas.width !== px) canvas.width = canvas.height = px;
    return true;
  }

  const watch =
    'ResizeObserver' in window
      ? new ResizeObserver((entries) => {
          const w = entries[0]?.contentRect?.width;
          if (w && resize(w) && lastPose && swap > 0) api.render(lastPose, 0);
        })
      : null;
  watch?.observe(host);

  const api = {
    setSize(css) {
      if (css > 0 && resize(css) && lastPose && swap > 0) api.render(lastPose, 0);
    },
    update(next, instant = false) {
      const target = named(next.character);
      if (target !== now) {
        const cut = opts.animated === false || instant;
        wasFolded = foldedNow();
        how = motion();
        was = cut ? null : now;
        swap = cut ? 1 : 0;
        now = target;
        unfolding = !cut && how !== 'scraps';
      } else if (instant) {
        was = null;
        swap = 1;
        unfolding = false;
      }
      if (next.color !== cfg.color) {
        const to = sheetOf(next.color);
        if (opts.animated === false || instant) {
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
        if (dt <= 0 && swap === 0) {
          lastPose = pose;
          return;
        }
        swap = Math.min(1, swap + dt / (unfolding ? (was ? MOVES[how].CHANGE : MOVES[how].IN) : was ? SWAP : ARRIVE));
        if (swap >= 1) {
          was = null;
          unfolding = false;
        }
      }
      if (dye < 1) {
        dye = Math.min(1, dye + dt / DYE);
        const k = dye * dye * (3 - 2 * dye);
        sheet = dyeFrom.map((v, i) => v + (dyeTo[i] - v) * k);
      }
      const p = pose || restPose();
      lastPose = p;
      if (!px) resize();
      const moving = swap < 1 || dye < 1;
      if (!moving && lastDrawn && lastDrawn.px === px && samePose(lastDrawn.pose, p)) return;
      if (scrolling && lastDrawn) {
        const nowAt = performance.now();
        if (nowAt - lastDrawAt < 66) return;
        lastDrawAt = nowAt;
      } else {
        lastDrawAt = performance.now();
      }

      const layers = [];
      if (unfolding) {
        if (was) {
          const open = within(swap / MOVES[how].OUT);
          const left = 1 - within(open / 0.15);
          if (open < 1) {
            const going =
              how === 'build'
                ? { fold: wasFolded * (1 - open), how: 'build' }
                : { fold: wasFolded * (1 - 0.45 * open), how: 'net', fade: 1 - open * open };
            layers.push({ id: was, grow: 1, seen: left, ...going });
          }
        }
        const fold = foldedNow();
        const done = within((fold - (how === 'build' ? 0.86 : 0.8)) / 0.12);
        layers.push({ id: now, grow: 1, fold, how, seen: done });
      } else {
        const bodies = was ? [[was, 1 - within(swap / 0.62)], [now, within((swap - 0.2) / 0.8)]] : [[now, swap]];
        for (const [id, grow] of bodies) layers.push({ id, grow, seen: 1 });
      }

      if (wid && worker) {
        if (!workerLost) {
          workerPending.set(wid, {
            id: wid,
            px,
            layers,
            sheet,
            pose: { ...p },
            opts: { ground: Boolean(opts.ground) },
            flat: opts.finish ? opts.finish === 'flat' : undefined,
            eyes,
            size,
          });
          flushWorker();
        }
      } else if (mainState === 'ok' && ctx) {
        const dark = darkPage();
        const resolved = layers.map((l) => ({ ...l, model: mainRenderer.modelFor(l.id, dark, models) }));
        mainRenderer.draw(ctx, px, resolved, sheet, p, opts, eyes, size, style, (opts.finish ?? finish()) === 'flat');
      }
      lastDrawn = moving ? null : { px, pose: { ...p } };
    },
    arrived: () => swap >= 1,
    land() {
      swap = 1;
      was = null;
      unfolding = false;
      lastDrawn = null;
      if (lastPose) api.render(lastPose, 0);
    },
    destroy() {
      live.delete(redraw);
      watch?.disconnect();
      if (wid) {
        workerInstances.delete(wid);
        workerPending.delete(wid);
        if (transferred) worker?.postMessage({ id: wid });
      }
      canvas.remove();
    },
  };
  const redraw = () => {
    lastDrawn = null;
    if (lastPose && swap > 0) api.render(lastPose, 0);
  };
  live.add(redraw);
  return api;
}

export function snapshot(cfg, pose, { px = 1024, finish: how = finish(), ground = false } = {}) {
  if (!initMain()) return null;
  const limit = Math.min(4096, mainGl.getParameter(mainGl.MAX_RENDERBUFFER_SIZE), ...mainGl.getParameter(mainGl.MAX_VIEWPORT_DIMS));
  px = Math.max(16, Math.min(Math.round(px), limit));
  const grown = px > mainCanvas.height;
  if (grown) mainCanvas.width = mainCanvas.height = px;
  const out = document.createElement('canvas');
  out.width = out.height = px;
  const id = Object.hasOwn(MODELS, cfg.character) ? cfg.character : Object.keys(MODELS)[0];
  const model = mainRenderer.modelFor(id, darkPage(), MODELS);
  mainRenderer.draw(out.getContext('2d'), px, [{ model, grow: 1, seen: 1 }], sheetOf(cfg.color), pose, { ground }, 1, px / 2, style, how === 'flat');
  if (grown) mainCanvas.width = mainCanvas.height = MAX;
  return out;
}

export function vectorSource(cfg) {
  if (!initMain()) return null;
  const id = Object.hasOwn(MODELS, cfg.character) ? cfg.character : Object.keys(MODELS)[0];
  const spec = (darkPage() && MODELS[id].dark) || MODELS[id];
  const model = mainRenderer.fold(id, spec);
  return {
    id,
    data: model.mesh.data,
    stride: model.mesh.stride,
    eye: model.eye,
    reach: model.reach,
    black: model.black,
    lift: model.lift,
    stickers: Boolean(model.stickers),
    openFace: Boolean(spec.openFace),
    eyePlanes: model.eyePlanes,
    sheet: sheetOf(cfg.color),
    pale: Float32Array.from(roles('chalk').ramp.flatMap(rgb)),
    orange: Float32Array.from(ORANGE.ramp.flatMap(rgb)),
    blackCard: BLACK,
    style: getStyle(),
    frame: FRAME,
    floor: FLOOR,
  };
}
