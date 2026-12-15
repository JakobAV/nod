const canvas = new OffscreenCanvas(720, 720);
const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: true, depth: true });
const failed = () => self.postMessage('failed');

if (!gl) {
  failed();
} else {
  canvas.addEventListener('webglcontextlost', failed);
  const { start, draw } = await import('./clay.js');
  start(gl);
  const contexts = new Map();
  self.onmessage = ({ data: { id, surface, frames, dark, flat } }) => {
    if (surface) {
      const ctx = surface.getContext('2d');
      if (!ctx) return failed();
      contexts.set(id, ctx);
    } else if (frames) {
      for (const frame of frames) draw(contexts.get(frame.id), frame, dark, flat);
      self.postMessage('drawn');
    } else {
      contexts.delete(id);
    }
  };
  self.postMessage('ready');
}
