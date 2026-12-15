import { app } from 'electron';
import { writeFileSync } from 'node:fs';

const result = new URL('../../dist/windows/windows-avatars.json', import.meta.url);
let done = false;

function report(value) {
  if (done) return;
  done = true;
  writeFileSync(result, JSON.stringify(value), { flag: 'wx' });
}

async function checkAvatars() {
  let last = performance.now();
  let maxGapMs = 0;
  const sample = () => {
    const now = performance.now();
    maxGapMs = Math.max(maxGapMs, Math.round(now - last));
    last = now;
  };
  const timer = setInterval(sample, 50);
  const drawn = (selector) => {
    const canvas = document.querySelector(selector);
    if (!canvas?.width || !canvas.height || !canvas.getClientRects().length) return false;
    const { width, height } = canvas;
    const copy = document.createElement('canvas');
    copy.width = width;
    copy.height = height;
    const context = copy.getContext('2d');
    context.drawImage(canvas, 0, 0);
    const { data } = context.getImageData(0, 0, width, height);
    let visible = 0;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] > 128) visible++;
    }
    return visible > width * height * 0.01 && visible < width * height;
  };
  const wait = async (selector, name) => {
    const deadline = performance.now() + 15000;
    while (!drawn(selector)) {
      if (performance.now() > deadline) throw new Error(`The ${name} avatar did not render.`);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return Math.round(performance.now());
  };
  try {
    const sidebarMs = await wait('.bot-brand canvas', 'sidebar');
    const add = document.querySelector('.bot-top button');
    if (!add) throw new Error('The sidebar did not show the button to add a bot.');
    add.click();
    const previewMs = await wait('.clay-dialog-preview canvas', 'preview');
    await new Promise((resolve) => setTimeout(resolve, 1500));
    if (!drawn('.bot-brand canvas') || !drawn('.clay-dialog-preview canvas'))
      throw new Error('The app lost an avatar after the picker opened.');
    sample();
    if (maxGapMs > 2000) throw new Error(`The window did not respond for ${maxGapMs} ms.`);
    return { sidebarMs, previewMs, maxGapMs };
  } finally {
    clearInterval(timer);
  }
}

app.on('child-process-gone', (_event, details) => {
  if (details.type === 'GPU' && details.reason !== 'clean-exit')
    report({ error: 'The GPU process stopped.', reason: details.reason, code: details.exitCode });
});
app.on('browser-window-created', (_event, window) => {
  const contents = window.webContents;
  window.on('unresponsive', () => report({ error: 'The window stopped responding.' }));
  contents.on('render-process-gone', (_event, details) => {
    if (details.reason !== 'clean-exit')
      report({ error: 'The renderer stopped.', reason: details.reason, code: details.exitCode });
  });
  contents.once('dom-ready', async () => {
    if (!contents.getURL().startsWith('http://127.0.0.1:')) return;
    try {
      const timings = await contents.executeJavaScript(`(${checkAvatars})()`);
      report(window.isVisible() ? timings : { error: 'The main window did not open.' });
    } catch (error) {
      report({ error: error.message });
    }
  });
});
