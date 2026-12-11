import { execFileSync, spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = execFileSync('git', ['rev-parse', '--show-toplevel'], {
  cwd: here,
  encoding: 'utf8',
}).trim();
const CLAY = 'src/web/lib/clay';
const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i < 0 ? fallback : args[i + 1];
};
const base = flag('base', '');
const out = resolve(flag('out', join(tmpdir(), `clay-bench-${Date.now()}`)));
const skipSoftware = args.includes('--no-software');
const skipCrowd = args.includes('--no-crowd');
const crowdSecs = flag('crowd-secs', '10');
const port = Number(flag('port', '4519'));

const chrome = [
  process.env.CHROME,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].find((path) => path && existsSync(path));
if (!chrome) throw new Error('Chrome not found: set CHROME to its binary');

function copySide(name, ref) {
  const dir = join(out, name, 'clay');
  mkdirSync(dir, { recursive: true });
  const files = ref
    ? execFileSync('git', ['ls-tree', '--name-only', `${ref}:${CLAY}`], {
        cwd: repo,
        encoding: 'utf8',
      }).split('\n')
    : readdirSync(join(repo, CLAY));
  for (const file of files.filter((f) => f.endsWith('.js'))) {
    const text = ref
      ? execFileSync('git', ['show', `${ref}:${CLAY}/${file}`], {
          cwd: repo,
          encoding: 'utf8',
          maxBuffer: 1 << 26,
        })
      : readFileSync(join(repo, CLAY, file), 'utf8');
    writeFileSync(join(dir, file), text);
  }
  writeFileSync(join(out, name, 'bench.html'), readFileSync(join(here, 'bench.html')));
}

const results = new Map();
const server = createServer((req, res) => {
  if (req.method === 'POST') {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      const data = JSON.parse(body);
      results.set(data.run, data);
      res.end('ok');
    });
    return;
  }
  const path = join(out, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (!path.startsWith(out) || !existsSync(path)) {
    res.statusCode = 404;
    res.end();
    return;
  }
  const type =
    { '.html': 'text/html', '.js': 'text/javascript' }[extname(path)] || 'application/octet-stream';
  res.setHeader('content-type', type);
  res.end(readFileSync(path));
});

async function run(side, mode) {
  const runId = `${side}-${mode}`;
  const profile = mkdtempSync(join(tmpdir(), 'clay-bench-chrome-'));
  const gpu =
    mode === 'software'
      ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
      : [
          ...(process.platform === 'darwin' ? ['--use-angle=metal'] : []),
          '--enable-gpu',
          '--ignore-gpu-blocklist',
        ];
  const query = new URLSearchParams({
    run: runId,
    stills: mode === 'gpu' ? '1' : '0',
    crowd: mode === 'gpu' && !skipCrowd ? '1' : '0',
    crowdSecs,
    n: mode === 'gpu' ? '60' : '6',
  });
  const child = spawn(
    chrome,
    [
      '--headless=new',
      ...gpu,
      '--force-device-scale-factor=2',
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--window-size=1200,900',
      `http://127.0.0.1:${port}/${side}/bench.html?${query}`,
    ],
    { stdio: 'ignore' },
  );
  const started = Date.now();
  while (!results.has(runId) && Date.now() - started < 300000)
    await new Promise((r) => setTimeout(r, 500));
  child.kill('SIGKILL');
  rmSync(profile, { recursive: true, force: true });
  return (
    results.get(runId) || {
      error: 'no result within 5 minutes: the page hung or the GPU process crashed',
    }
  );
}

const ok = (r) => r && !r.error;
const fmt = (n) => (n == null ? '–' : n < 10 ? n.toFixed(2) : n.toFixed(1));
const delta = (now, was) =>
  was ? `${now >= was ? '+' : ''}${Math.round(((now - was) / was) * 100)}%` : '';

mkdirSync(out, { recursive: true });
const sides = [['current', '']];
if (base) sides.unshift(['base', base]);
for (const [name, ref] of sides) copySide(name, ref);
await new Promise((r) => server.listen(port, '127.0.0.1', r));
const report = {};
try {
  for (const [name] of sides) {
    report[name] = { gpu: await run(name, 'gpu') };
    if (!skipSoftware) report[name].software = await run(name, 'software');
  }
} finally {
  server.close();
}

const lines = [];
const row = (label, pick) => {
  const now = pick(report.current);
  const was = report.base ? pick(report.base) : null;
  lines.push(
    `${label.padEnd(34)}${report.base ? fmt(was).padStart(9) : ''}${fmt(now).padStart(9)}  ${report.base ? delta(now, was) : ''}`,
  );
};
lines.push(`${''.padEnd(34)}${report.base ? 'base'.padStart(9) : ''}${'current'.padStart(9)}`);
lines.push(`GPU: ${report.current.gpu.renderer || 'unknown'}`);
for (const [name] of sides) {
  for (const [mode, r] of Object.entries(report[name]))
    if (!ok(r)) lines.push(`${name} ${mode} FAILED: ${r.error}`);
}
const sizesOf = (mode) =>
  (sides.map(([name]) => report[name][mode]).find(ok)?.sizes || []).map((s) => s.css);
const size = (r, mode, css, key) =>
  ok(r[mode]) ? r[mode].sizes.find((s) => s.css === css)?.[key] : null;
row('compile ms', (r) => (ok(r.gpu) ? r.gpu.compileMs : null));
for (const css of sizesOf('gpu')) row(`GPU ms/frame @${css}px`, (r) => size(r, 'gpu', css, 'ms'));
if (!skipSoftware)
  for (const css of sizesOf('software'))
    row(`worst case ms/frame @${css}px`, (r) => size(r, 'software', css, 'ms'));
row('canvas px @38px', (r) => size(r, 'gpu', 38, 'px'));
const crowdOf = (r, i) => (ok(r.gpu) ? r.gpu.crowd?.[i] : null);
const crowdRows =
  sides.map(([name]) => report[name].gpu).find((r) => ok(r) && r.crowd)?.crowd || [];
if (crowdRows.length)
  lines.push('', 'Crowd of 38 px avatars, draws per second (idle ones resting unless noted):');
crowdRows.forEach((c, i) => {
  const label = `${c.idle} idle${c.working ? ` + ${c.working} working` : ''}${c.rest ? '' : ', not resting'}`;
  row(`  ${label}`, (r) => crowdOf(r, i)?.drawsPerSec);
  row(`    peak in one second`, (r) => crowdOf(r, i)?.peak);
  if (!skipSoftware)
    row(`    worst case ms of drawing per s`, (r) =>
      crowdOf(r, i) && ok(r.software)
        ? crowdOf(r, i).drawsPerSec * size(r, 'software', 38, 'ms')
        : null,
    );
});
for (const [name] of sides)
  if (report[name].gpu.lost) lines.push(`${name}: WebGL context lost during the run`);
console.log(lines.join('\n'));

const cell = (side, key) => {
  const src = report[side]?.gpu.stills?.[key];
  return src ? `<img src="${src}" width="${key.split('@')[1]}">` : '<span>missing</span>';
};
const keys = [...new Set(sides.flatMap(([name]) => Object.keys(report[name].gpu.stills || {})))];
const proof = `<!doctype html><meta charset="utf-8"><title>Clay proof sheet</title>
<style>body{font:14px system-ui;margin:24px;background:#fff;color:#191919}table{border-collapse:collapse}td,th{padding:6px 10px;border-bottom:1px solid #eee;text-align:center}th{font-weight:600}td:first-child{text-align:left}</style>
<h1>Clay proof sheet</h1><p>${report.base ? `Base ${base} beside the current working tree.` : 'Current working tree.'} Real size on a 2× screen.</p>
<pre>${lines.join('\n')}</pre>
<table><tr><th>Look</th>${report.base ? '<th>Base</th>' : ''}<th>Current</th></tr>
${keys.map((key) => `<tr><td>${key}</td>${report.base ? `<td>${cell('base', key)}</td>` : ''}<td>${cell('current', key)}</td></tr>`).join('\n')}
</table>`;
writeFileSync(join(out, 'proof.html'), proof);
writeFileSync(
  join(out, 'results.json'),
  JSON.stringify(report, (k, v) => (k === 'stills' ? undefined : v), 2),
);
console.log(`\nProof sheet: ${join(out, 'proof.html')}`);
