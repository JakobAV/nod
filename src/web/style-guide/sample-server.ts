import type { Artifact, Connection } from '../../shared/contracts';
import type { FeedbackReceipt } from '../../shared/feedback';
import { guardNavigation } from '../lib/navigation';

const files = new Map<string, Blob>();
const urls = new Map<string, string>();

export const heldUpload = 'Site photos.zip';
export const refusedUpload = 'Old backup.zip';

export function sampleFile(
  name: string,
  mimeType: string,
  content: BlobPart,
  extra?: Partial<Artifact> & { contentType?: string },
): Artifact {
  const id = crypto.randomUUID();
  const { contentType = mimeType, ...rest } = extra ?? {};
  const file = new Blob([content], { type: contentType });
  files.set(id, file);
  return { id, name, mimeType, size: file.size, url: `/api/artifacts/${id}`, ...rest };
}

export function samplePicture(name: string, from: string, to: string) {
  return sampleFile(
    name,
    'image/png',
    `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="640"><defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs><rect width="960" height="640" fill="url(#sky)"/><circle cx="700" cy="180" r="70" fill="#fff" opacity=".7"/><path d="M0 480 240 300l180 140 200-190 340 250v140H0z" fill="#000" opacity=".25"/></svg>`,
    { contentType: 'image/svg+xml' },
  );
}

export function sampleSound(name: string, seconds: number) {
  const rate = 8000;
  const length = rate * seconds;
  const bytes = new Uint8Array(44 + length);
  const view = new DataView(bytes.buffer);
  const word = (offset: number, value: string) =>
    [...value].forEach((char, index) => view.setUint8(offset + index, char.charCodeAt(0)));
  word(0, 'RIFF');
  view.setUint32(4, 36 + length, true);
  word(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  word(36, 'data');
  view.setUint32(40, length, true);
  for (let index = 0; index < length; index++) {
    const time = index / rate;
    const loudness = Math.abs(Math.sin(time * 5) * Math.sin(time * 1.7));
    bytes[44 + index] = 128 + Math.sin(time * 220 * 2 * Math.PI) * loudness * 50;
  }
  return sampleFile(name, 'audio/wav', bytes);
}

export const bugSummary =
  'The invoice export stopped halfway. Nod wrote 12 of 30 rows, then showed an error.';
export const handoffs = { live: 'live', opening: 'opening', lost: 'lost', ended: 'ended' };

const receipts: Record<string, Partial<FeedbackReceipt>> = {
  sent: { status: 'submitted', issueUrl: 'https://example.com/reports/1' },
  partial: {
    status: 'partial',
    message: 'The diagnostic report was too large.',
    issueUrl: 'https://example.com/reports/1',
    canRetryAttachments: true,
  },
  unknown: { status: 'unknown', message: 'The connection dropped while sending.' },
};

const apps = ['gmail', 'googlecalendar', 'googledrive'].map((slug): Connection => ({
  slug,
  name: slug,
  status: slug === 'gmail' ? 'connected' : 'disconnected',
  triggersEnabled: false,
}));

const report = {
  format: 'nod-feedback-report-v3',
  coverage: { contentIncluded: true, redaction: 'best-effort' },
  messages: [
    { role: 'user', text: 'Export the invoices from [redacted].' },
    { role: 'assistant', text: 'The export stopped before it finished.' },
  ],
  turns: [{ source: 'chat', status: 'failed', error: 'The file could not be written.' }],
  connections: [{ app: 'gmail', status: 'connected' }],
};

function browserPicture() {
  const canvas = document.createElement('canvas');
  canvas.width = 1280;
  canvas.height = 800;
  const context = canvas.getContext('2d')!;
  const box = (color: string, x: number, y: number, width: number, height: number) => {
    context.fillStyle = color;
    context.fillRect(x, y, width, height);
  };
  const write = (text: string, size: number, x: number, y: number, color = '#222') => {
    context.fillStyle = color;
    context.font = `${size}px sans-serif`;
    context.fillText(text, x, y);
  };
  box('#fff', 0, 0, 1280, 800);
  box('#2f5d50', 0, 0, 1280, 88);
  write('Example Rail', 32, 48, 56, '#fff');
  write('Sign in to see your tickets', 40, 400, 240);
  for (const [index, label] of ['Email', 'Password'].entries()) {
    write(label, 22, 400, 310 + index * 110);
    box('#ddd', 400, 326 + index * 110, 480, 56);
    box('#fff', 402, 328 + index * 110, 476, 52);
  }
  box('#2f5d50', 400, 540, 480, 60);
  write('Sign in', 24, 602, 578, '#fff');
  return new Promise<Blob>((resolve) =>
    canvas.toBlob((picture) => resolve(picture!), 'image/jpeg', 0.9),
  );
}

async function browserView(signal?: AbortSignal | null) {
  const picture = new Uint8Array(await (await browserPicture()).arrayBuffer());
  const frame = new Uint8Array(4 + picture.length);
  new DataView(frame.buffer).setUint32(0, picture.length);
  frame.set(picture, 4);
  return new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(frame);
        signal?.addEventListener('abort', () => controller.error(signal.reason), { once: true });
      },
    }),
  );
}

const never = (signal?: AbortSignal | null) =>
  new Promise<Response>((_, reject) =>
    signal?.addEventListener('abort', () => reject(signal.reason), { once: true }),
  );

const json = (value: unknown, status = 200) => Response.json(value, { status });

async function respond({ pathname: path, searchParams }: URL, options?: RequestInit) {
  const body = typeof options?.body === 'string' ? JSON.parse(options.body) : {};
  const file = files.get(path.split('/').at(-1)!);
  if (file) return new Response(file);
  if (path === '/api/speech') return json({ transcription: true });
  if (path.endsWith('/reaction')) return json({});
  if (path === '/api/uploads' && options?.body instanceof FormData) {
    const upload = options.body.get('file') as File;
    if (upload.name === heldUpload) return never(options.signal);
    if (upload.name === refusedUpload)
      return json({ error: 'This example upload always fails.' }, 422);
    return json(sampleFile(upload.name, upload.type, upload));
  }
  if (path === '/api/apps') return json(apps.filter((app) => app.status === 'connected'));
  if (path === '/api/apps/catalog') return json(apps);
  if (path === '/api/apps/setup-status')
    return json({
      completed: [],
      apps: (body.hashes as string[]).map((hash, index) => ({
        hash,
        slug: index ? 'googledrive' : 'googlecalendar',
        name: index ? 'Google Drive' : 'Google Calendar',
        available: !index,
      })),
    });
  if (path === '/api/phone-offer')
    return body.choice === 'not_now'
      ? json({})
      : json({ error: 'The style guide can’t open Channels.' }, 422);
  if (path === '/api/browser-handoff/stream') {
    const turn = searchParams.get('turnId');
    if (turn === handoffs.live) return browserView(options?.signal);
    if (turn === handoffs.opening) return never(options?.signal);
    if (turn === handoffs.ended) return json({ error: 'This browser handoff has ended.' }, 423);
  }
  if (path === '/api/browser-handoff/frame-ack')
    return json({ origin: 'https://rail.example.com' });
  if (path === '/api/browser-handoff/done')
    return json({ savableLogin: { host: 'rail.example.com' } });
  if (/^\/api\/browser-handoff(\/navigate|\/save-login)?$/.test(path)) return json({});
  if (/^\/api\/schedules\/[^/]+\/run$/.test(path)) return json({});
  if (path === '/api/feedback/report')
    return json({
      id: 'report',
      content: JSON.stringify(report),
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    });
  const draft = /^\/api\/feedback\/(?:drafts\/)?([^/]+)(\/send|\/retry)?$/.exec(path);
  if (draft) {
    const [, id, action] = draft;
    const receipt = receipts[action || !path.includes('/drafts/') ? 'sent' : id!];
    const value = receipt && { submissionId: id, ...receipt };
    return json(
      action || !path.includes('/drafts/')
        ? value
        : { summary: bugSummary, enabled: id !== 'disabled', receipt: value ?? null },
    );
  }
  return json({ error: 'The style guide has no server.' }, 404);
}

function showSample(element: Element) {
  const id = element.getAttribute('src')?.match(/^\/api\/artifacts\/(.+)$/)?.[1];
  const file = id && files.get(id);
  if (!file) return;
  if (!urls.has(id)) urls.set(id, URL.createObjectURL(file));
  element.setAttribute('src', urls.get(id)!);
}

export function startSampleServer() {
  guardNavigation(() => false);
  window.open = () => null;
  const load = window.fetch.bind(window);
  window.fetch = (input, options) => {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    return url.origin === location.origin && url.pathname.startsWith('/api/')
      ? respond(url, options)
      : load(input, options);
  };
  document.addEventListener(
    'click',
    (event) => {
      const link = event.target instanceof Element && event.target.closest('a[href]');
      if (
        link instanceof HTMLAnchorElement &&
        link.origin === location.origin &&
        link.pathname !== location.pathname
      )
        event.preventDefault();
    },
    true,
  );
  new MutationObserver((records) => {
    for (const { target, addedNodes } of records) {
      if (target instanceof Element) showSample(target);
      for (const node of addedNodes)
        if (node instanceof Element) {
          showSample(node);
          node.querySelectorAll('[src]').forEach(showSample);
        }
    }
  }).observe(document, {
    attributes: true,
    attributeFilter: ['src'],
    childList: true,
    subtree: true,
  });
}
