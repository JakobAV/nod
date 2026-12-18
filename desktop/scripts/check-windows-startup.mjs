import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { appendFile, copyFile, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { openDatabase } from '../runtime/database.mjs';
import { run } from './release-tools.mjs';

assert.equal(process.platform, 'win32', 'Use a disposable Windows runner.');
assert.equal(process.env.GITHUB_ACTIONS, 'true', 'Use a disposable GitHub runner.');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const output = join(root, 'dist/windows');
const installer = join(output, 'nod-Setup-x64.exe');
const application = join(process.env.LOCALAPPDATA, 'Programs/nod/nod.exe');
const resources = join(dirname(application), 'resources');
const profile = join(process.env.APPDATA, 'nod/profiles/local');
const log = join(profile, 'logs/startup.log');
const wsl = join(process.env.SYSTEMROOT, 'System32/wsl.exe');
const powershell = join(process.env.SYSTEMROOT, 'System32/WindowsPowerShell/v1.0/powershell.exe');
const previous = process.env.NOD_PREVIOUS_RELEASE || '';
const receipt = { previous, launches: [] };
const present = (path) =>
  stat(path).then(
    () => true,
    () => false,
  );

async function lines() {
  return (await readFile(log, 'utf8').catch(() => '')).split(/\r?\n/).filter(Boolean);
}

async function running() {
  return (await run('tasklist.exe', ['/FI', 'IMAGENAME eq nod.exe', '/FO', 'CSV', '/NH'])).includes(
    'nod.exe',
  );
}

async function install(path) {
  console.log(`Installing ${path}.`);
  await run(path, ['/S', `/D=${dirname(application)}`], { timeout: 600_000 });
  assert.ok(await present(application));
}

async function checkResponsiveness(pid, started, result, signal, startup, limit) {
  const duration = process.env.NOD_WINDOWS_SMOKE === '1' ? 30_000 : 120_000;
  const script = fileURLToPath(new URL('./windows-responsiveness.ps1', import.meta.url));
  const probe = spawn(
    powershell,
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, pid, duration],
    {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: limit + duration + 65_000,
      signal,
    },
  );
  let stderr = '';
  probe.stderr.setEncoding('utf8');
  probe.stderr.on('data', (chunk) => {
    stderr = (stderr + chunk).slice(-4000);
  });
  const metrics = { samples: 0, durationMs: 0, firstInteractiveMs: null, p95GapMs: 0, maxGapMs: 0 };
  result.responsiveness = metrics;
  const gaps = [];
  let received;
  let timer;
  void startup.then(
    () => {
      if (!signal.aborted && !metrics.samples) timer = setTimeout(() => probe.kill(), 60_000);
    },
    () => {},
  );
  const closed = new Promise((resolve, reject) => {
    probe.once('error', reject);
    probe.once('close', resolve);
  });
  const samples = createInterface({ input: probe.stdout });
  samples.on('line', (line) => {
    const now = Number(line);
    received = performance.now();
    if (metrics.samples === 0) metrics.firstInteractiveMs = Math.round(received - started);
    else gaps.push(now - metrics.durationMs);
    metrics.durationMs = now;
    metrics.samples++;
    clearTimeout(timer);
    timer = setTimeout(() => probe.kill(), 2_500);
  });
  try {
    const code = await closed;
    const stalled = probe.killed && received !== undefined;
    if (stalled) gaps.push(Math.round(performance.now() - received));
    gaps.sort((a, b) => a - b);
    metrics.p95GapMs = gaps[Math.ceil(gaps.length * 0.95) - 1] ?? 0;
    metrics.maxGapMs = gaps.at(-1) ?? 0;
    const failure = stderr.trim();
    const timeoutMessage = stalled
      ? `The Windows UI Automation probe timed out after ${metrics.maxGapMs} ms without a response (${metrics.samples} samples)`
      : 'The Windows UI Automation probe timed out';
    assert.ok(!probe.killed, failure ? `${timeoutMessage}: ${failure}` : `${timeoutMessage}.`);
    assert.ok(metrics.maxGapMs <= 2000, `Nod stalled for ${metrics.maxGapMs} ms.`);
    assert.notEqual(code, 2, 'Nod closed during the responsiveness check.');
    assert.notEqual(code, 3, 'Nod search lost focus before keyboard input.');
    assert.equal(
      code,
      0,
      failure
        ? `Windows UI Automation failed (exit ${code}): ${failure}`
        : `Windows UI Automation failed (exit ${code}).`,
    );
    assert.ok(metrics.durationMs >= duration, 'The responsiveness check ended early.');
  } finally {
    clearTimeout(timer);
    samples.close();
  }
}

async function launch(
  name,
  { limit = 900_000, reported = true, attempts = 1, args = [], responsive = false } = {},
) {
  for (let attempt = 1; attempt < attempts; attempt++) {
    try {
      return await launch(name, { limit, reported, args, responsive });
    } catch (error) {
      console.log(`${error.message} Trying again, as an owner would.`);
      await close();
      await returning();
    }
  }
  const seen = (await lines()).length;
  console.log(`Opening Nod: ${name}.`);
  const started = performance.now();
  const app = spawn(application, args, { detached: true, stdio: 'ignore', windowsHide: false });
  app.unref();
  const result = { name };
  if (responsive) receipt.launches.push(result);
  const controller = new AbortController();
  try {
    const startup = waitForStartup(result, seen, started, limit, reported, controller.signal);
    await Promise.all([
      startup,
      responsive &&
        checkResponsiveness(app.pid, started, result, controller.signal, startup, limit),
    ]);
  } finally {
    controller.abort();
  }
  if (!responsive) receipt.launches.push(result);
  console.log(JSON.stringify(result));
  return result;
}

async function waitForStartup(result, seen, started, limit, reported, signal) {
  const { name } = result;
  while (!signal.aborted) {
    const fresh = (await lines()).slice(seen);
    const failed = fresh.find((line) => /Startup failed|Local runtime failed/.test(line));
    const prepared = fresh.find((line) => line.includes('Local runtime prepared.'));
    const listening = fresh.some((line) => line.includes('Background service step: listening'));
    if (failed || performance.now() - started > limit) {
      console.log(fresh.map((line) => line.slice(0, 400)).join('\n'));
      assert.fail(failed ? `Nod failed to start: ${name}.` : `Nod did not start in time: ${name}.`);
    }
    if (prepared && (listening || !reported)) {
      const steps = Object.fromEntries(
        fresh.flatMap((line) => {
          const match = /Background service step: ([a-z]+) after ([\d.]+)s\./.exec(line);
          return match ? [[match[1], Number(match[2])]] : [];
        }),
      );
      Object.assign(result, {
        seconds: Math.round((performance.now() - started) / 1000),
        runtimeMs: Number(/ms=(\d+)/.exec(prepared)?.[1]),
        version: /start version=(\S+)/.exec(
          fresh.find((line) => line.includes(' start version=')),
        )?.[1],
        steps,
        moved: fresh.some((line) => line.includes('Saved data moved')),
      });
      if (reported)
        assert.ok(steps.listening > 0, 'The background service did not report its startup steps.');
      return;
    }
    await delay(1000);
  }
}

async function close() {
  console.log('Quitting Nod.');
  await run(application, ['--quit'], { timeout: 60_000 }).catch(() => {});
  for (let attempt = 0; (await running()) && attempt < 180; attempt++) await delay(1000);
  assert.equal(await running(), false, 'Nod did not quit.');
}

async function quit() {
  await close();
  assert.match(
    await run(wsl, ['--list', '--verbose', '--all'], { env: { ...process.env, WSL_UTF8: '1' } }),
    /nod-[a-f0-9]{12}\s+Stopped/,
  );
}

async function returning() {
  const path = join(profile, 'settings.json');
  const saved = JSON.parse(await readFile(path, 'utf8'));
  await writeFile(path, JSON.stringify({ ...saved, onboardingPreferenceStep: 'complete' }));
}

async function prepareChat() {
  const { ownerId } = JSON.parse(await readFile(join(profile, 'profile.json'), 'utf8'));
  const database = await openDatabase({
    dataRoot: profile,
    resourcesPath: join(resources, 'engine'),
  });
  const client = new pg.Client({ connectionString: database.url });
  try {
    await client.connect();
    await client.query(
      `INSERT INTO account_settings(owner_id,onboarding_completed,bots_intro_seen,usage_data)
       VALUES ($1,true,true,false) ON CONFLICT (owner_id) DO UPDATE
       SET onboarding_completed=true,bots_intro_seen=true,usage_data=false`,
      [ownerId],
    );
  } finally {
    await client.end().finally(() => database.close());
  }
}

async function checkAvatars() {
  const main = join(resources, 'app/main/main.mjs');
  const original = await readFile(main);
  const observer = new URL('./windows-avatar-window.mjs', import.meta.url);
  const report = join(output, 'windows-avatars.json');
  await rm(report, { force: true });
  try {
    await appendFile(main, `\nimport ${JSON.stringify(observer.href)};\n`);
    await launch('avatar rendering', {
      limit: 300_000,
      args: [
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
        '--disable-gpu-shader-disk-cache',
      ],
    });
    for (let attempt = 0; attempt < 45; attempt++) {
      if (await present(report)) {
        receipt.avatars = JSON.parse(await readFile(report, 'utf8'));
        assert.ok(!receipt.avatars.error, JSON.stringify(receipt.avatars));
        assert.ok(receipt.avatars.sidebarMs > 0 && receipt.avatars.previewMs > 0);
        return;
      }
      assert.ok(await running(), 'Nod closed during the avatar check.');
      await delay(1000);
    }
    assert.fail('Nod did not report avatar rendering within 45 seconds.');
  } finally {
    await writeFile(main, original);
    if (await running()) await quit();
  }
}

assert.equal(await present(application), false, 'Nod is already installed on this runner.');
assert.equal(await present(profile), false, 'A Nod profile already exists on this runner.');
const protection = await run(powershell, [
  '-NoProfile',
  '-NonInteractive',
  '-Command',
  "$ErrorActionPreference = 'Stop'; Set-MpPreference -DisableRealtimeMonitoring $false; foreach ($path in @((Get-MpPreference).ExclusionPath)) { if ($path) { Remove-MpPreference -ExclusionPath $path } }; Start-Sleep -Seconds 5; (Get-MpComputerStatus).RealTimeProtectionEnabled",
]).catch((error) => error.diagnostic || error.message);
receipt.realTimeProtection = /True\s*$/.test(protection);
console.log(`Real-time virus scanning: ${receipt.realTimeProtection ? 'on' : 'off'}.`);
await mkdir(output, { recursive: true });
try {
  if (previous) {
    const folder = join(process.env.RUNNER_TEMP, 'nod-previous-release');
    await mkdir(folder, { recursive: true });
    await run(
      'gh',
      [
        'release',
        'download',
        previous,
        '--repo',
        process.env.GITHUB_REPOSITORY,
        '--pattern',
        'nod-Setup-x64.exe',
        '--pattern',
        'nod-Runtime-win32-x64.tar.gz',
        '--dir',
        folder,
      ],
      { timeout: 900_000 },
    );
    await install(join(folder, 'nod-Setup-x64.exe'));
    await launch(`first setup on ${previous}`, { reported: false, attempts: 3, limit: 480_000 });
    await quit();
    await returning();
    const hostDatabase = await present(join(profile, 'database/state.json'));
    await install(installer);
    const updated = await launch('first start after the update');
    assert.notEqual(updated.version, receipt.launches[0].version);
    assert.equal(
      updated.moved,
      !hostDatabase,
      hostDatabase
        ? 'Nod moved data that was already on this computer.'
        : 'Nod did not move the earlier version’s data.',
    );
    assert.equal(
      JSON.parse(await readFile(join(profile, 'database/state.json'), 'utf8')).ready,
      true,
    );
  } else {
    await install(installer);
    await launch('first setup');
    await quit();
    await returning();
  }
  if (await running()) await quit();
  await prepareChat();
  try {
    const warm = await launch('next start', {
      limit: 300_000,
      args: ['--force-renderer-accessibility'],
      responsive: true,
    });
    assert.equal(warm.moved, false);
    assert.ok(
      warm.steps.listening < 120,
      'The background service took too long on a prepared computer.',
    );
  } finally {
    if (await running()) await quit();
  }
  await checkAvatars();
} finally {
  await copyFile(log, join(output, 'windows-startup.log')).catch(() => {});
  await writeFile(join(output, 'windows-startup.json'), JSON.stringify(receipt, null, 2));
  console.log(JSON.stringify(receipt));
}
