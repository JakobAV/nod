import { createRenderer, MAX } from './paper-gl.js';

const canvas = new OffscreenCanvas(MAX, MAX);
const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: true, depth: true, powerPreference: 'high-performance' });
const failed = () => self.postMessage('failed');

if (!gl) {
  failed();
} else {
  let renderer = createRenderer(gl, canvas);
  let contextLost = false;
  const contexts = new Map();
  const needed = new Set();
  let lastDark = false;
  let scrolling = false;
  let foldTimer = 0;

  const scheduleFold = () => {
    if (foldTimer || scrolling || contextLost) return;
    foldTimer = setTimeout(() => {
      foldTimer = 0;
      if (scrolling || contextLost) return;
      let next = null;
      for (const id of needed) {
        if (!renderer.hasModel(id, lastDark)) {
          next = id;
          break;
        }
      }
      if (!next) return;
      renderer.modelFor(next, lastDark);
      scheduleFold();
    }, 120);
  };

  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    contextLost = true;
    clearTimeout(foldTimer);
    foldTimer = 0;
    self.postMessage('lost');
  });

  canvas.addEventListener('webglcontextrestored', () => {
    contextLost = false;
    renderer = createRenderer(gl, canvas);
    self.postMessage('restored');
    if (!scrolling) scheduleFold();
  });

  self.onmessage = ({ data }) => {
    if (data.scrolling !== undefined) {
      scrolling = data.scrolling;
      if (!scrolling) scheduleFold();
      return;
    }
    if (data.need) {
      needed.add(data.need);
      scheduleFold();
      return;
    }
    const { id, surface, frames, dark, flat, style } = data;
    if (surface) {
      const ctx = surface.getContext('2d');
      if (!ctx) return failed();
      contexts.set(id, ctx);
    } else if (frames) {
      lastDark = dark;
      if (!contextLost && !gl.isContextLost()) {
        frames.sort((a, b) => a.px - b.px);
        for (const frame of frames) {
          const ctx = contexts.get(frame.id);
          if (!ctx) continue;
          const layers = frame.layers.map((l) => ({ ...l, model: renderer.modelFor(l.id, dark) }));
          renderer.draw(ctx, frame.px, layers, frame.sheet, frame.pose, frame.opts, frame.eyes, frame.size, style, frame.flat ?? flat);
        }
      }
      self.postMessage('drawn');
      if (!scrolling) scheduleFold();
    } else if (id !== undefined) {
      contexts.delete(id);
    }
  };
  self.postMessage('ready');
}
