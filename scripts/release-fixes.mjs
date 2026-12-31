import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const repository = resolve(import.meta.dirname, '..');
const days = 7;
const week = days * 24 * 60 * 60;
const sample = 10;
const factor = 1.5;
const silentFiles = /(?:^|\/)(?:pnpm-lock\.yaml|CHANGELOG\.md)$|^desktop\/release\.json$/;

function git(root, args) {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function readHistory(root) {
  return git(root, [
    'log',
    '--first-parent',
    '--diff-merges=first-parent',
    '--reverse',
    '--name-only',
    '--no-renames',
    '-z',
    '--format=%x01%H%x00%ct%x00%s%x00%b%x00',
  ])
    .split('\u0001')
    .slice(1)
    .map((entry) => {
      const [hash, time, subject, body, ...files] = entry.split('\0');
      const merged = /^Merge pull request #(\d+) from /.exec(subject);
      const title = merged ? body.trim().split('\n')[0].trim() || subject : subject;
      const pull = merged?.[1] ?? /\(#(\d+)\)\s*$/.exec(title)?.[1];
      const kind = /^fix/i.test(title) ? 'fix' : /^revert/i.test(title) ? 'revert' : null;
      return {
        hash,
        time: Number(time),
        title,
        pull: pull ? Number(pull) : null,
        kind,
        names: [...`${subject}\n${body}`.matchAll(/#(\d+)\b/g)].map((match) => Number(match[1])),
        files: files
          .map((file) => file.replace(/^\n/, ''))
          .filter((file) => file && !silentFiles.test(file)),
      };
    });
}

function readReleases(root, history) {
  const position = new Map(history.map((commit, index) => [commit.hash, index]));
  const tags = git(root, [
    'for-each-ref',
    '--format=%(refname:short) %(objectname) %(*objectname)',
    'refs/tags/nod-v*',
  ])
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split(' '))
    .map(([tag, object, commit]) => ({ tag, index: position.get(commit || object) }));
  if (!tags.length)
    throw new Error(
      'No nod-v* tags in this checkout. Fetch them with git fetch --tags, or check out with fetch-tags.',
    );
  const missing = tags.filter((release) => release.index === undefined).map(({ tag }) => tag);
  if (missing.length)
    throw new Error(
      `These tags are not on the first-parent history of HEAD: ${missing.join(', ')}. Check out the newest main with its full history.`,
    );
  return tags
    .toSorted(
      (left, right) =>
        left.index - right.index || left.tag.localeCompare(right.tag, 'en', { numeric: true }),
    )
    .map(({ tag, index }) => ({
      version: tag.slice('nod-v'.length),
      commit: history[index].hash,
      time: history[index].time,
      index,
      changes: 0,
      followUps: [],
    }));
}

function median(values) {
  const sorted = values.toSorted((left, right) => left - right);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

const key = (commit) => (commit.pull ? `#${commit.pull}` : commit.hash.slice(0, 8));
const date = (time) => new Date(time * 1000).toISOString();

export function releaseFixes(root = repository, now = Math.floor(Date.now() / 1000)) {
  if (git(root, ['rev-parse', '--is-shallow-repository']).trim() === 'true')
    throw new Error(
      'This checkout is shallow, so the history behind the releases is missing. Run git fetch --unshallow --tags, or check out with fetch-depth: 0.',
    );
  const history = readHistory(root);
  const releases = readReleases(root, history);
  const shipped = new Map();
  const pulls = new Map();
  let pending = [];
  let next = 0;
  history.forEach((commit, index) => {
    if (commit.kind) {
      const found = new Map();
      const link = (change, how) => {
        const { release } = change ?? {};
        if (!release || commit.time <= release.time || commit.time > release.time + week) return;
        const entry = found.get(release) ?? { named: new Set(), sameFiles: new Set() };
        entry[how].add(key(change));
        found.set(release, entry);
      };
      for (const number of commit.names)
        if (number !== commit.pull) link(pulls.get(number), 'named');
      for (const file of commit.files) link(shipped.get(file), 'sameFiles');
      for (const [release, entry] of found)
        release.followUps.push({
          commit: commit.hash,
          pull: commit.pull,
          title: commit.title,
          kind: commit.kind,
          date: date(commit.time),
          named: [...entry.named],
          sameFiles: [...entry.sameFiles],
        });
    }
    if (!/^chore\(release\)/.test(commit.title)) pending.push(commit);
    while (releases[next]?.index === index) {
      const release = releases[next++];
      release.changes = pending.length;
      for (const change of pending) {
        change.release = release;
        if (change.pull) pulls.set(change.pull, change);
        for (const file of change.files) shipped.set(file, change);
      }
      pending = [];
    }
  });
  const closed = [];
  return {
    days,
    countedAt: date(now),
    releases: releases.map(({ version, commit, time, changes, followUps: entries }) => {
      const reverts = entries.filter((entry) => entry.kind === 'revert').length;
      const open = time + week > now;
      const usual = closed.length >= sample ? median(closed.slice(-sample)) : null;
      if (!open) closed.push(entries.length);
      return {
        version,
        commit,
        date: date(time),
        changes,
        followUps: entries.length,
        fixes: entries.length - reverts,
        reverts,
        usual,
        open,
        flagged: !open && usual !== null && entries.length > factor * usual,
        entries,
      };
    }),
  };
}

const note = (release) =>
  release.open ? 'week not over' : release.flagged ? 'more than usual' : '';

function table(releases) {
  const rows = [
    ['Release', 'Date', 'Changes', 'Follow-ups', 'Reverts', 'Usual', ''],
    ...releases.map((release) => [
      release.version,
      release.date.slice(0, 10),
      release.changes,
      release.followUps,
      release.reverts,
      release.usual ?? '-',
      note(release),
    ]),
  ].map((row) => row.map(String));
  const widths = rows[0].map((_, column) => Math.max(...rows.map((row) => row[column].length)));
  return rows
    .map((row) =>
      row
        .map((cell, column) =>
          column > 1 && column < 6 ? cell.padStart(widths[column]) : cell.padEnd(widths[column]),
        )
        .join('  ')
        .trimEnd(),
    )
    .join('\n');
}

function detail(release) {
  const state = note(release);
  return [
    `${release.version}, ${release.date.slice(0, 10)}: ${release.changes} changes, then ${release.fixes} fixes and ${release.reverts} reverts, usual ${release.usual ?? '-'}${state ? ` (${state})` : ''}`,
    ...release.entries.map(
      (entry) =>
        `  ${entry.date.slice(0, 10)} ${entry.commit.slice(0, 8)} ${entry.title} <- ${[
          entry.named.length ? `names ${entry.named.join(', ')}` : '',
          entry.sameFiles.length ? `same files as ${entry.sameFiles.join(', ')}` : '',
        ]
          .filter(Boolean)
          .join('; ')}`,
    ),
  ].join('\n');
}

function run(args) {
  const option = (name) => args.find((arg) => arg.startsWith(`${name}=`))?.slice(name.length + 1);
  const unknown = args.find((arg) => !/^--(json|last=[1-9]\d*|release=\S+)$/.test(arg));
  if (unknown) {
    console.error(
      `Unknown option ${unknown}. Use --json, --last=<count> or --release=<version>, such as --release=0.11.4.`,
    );
    return 1;
  }
  const report = releaseFixes();
  const version = option('--release');
  const last = option('--last');
  if (version) report.releases = report.releases.filter((release) => release.version === version);
  else if (last) report.releases = report.releases.slice(-Number(last));
  if (version && !report.releases.length) {
    console.error(`No nod-v${version} tag in this checkout.`);
    return 1;
  }
  if (args.includes('--json')) console.log(JSON.stringify(report, null, 2));
  else if (version) console.log(detail(report.releases[0]));
  else
    console.log(
      `Fixes and reverts merged within ${report.days} days after each desktop release that change a file it shipped or name one of its pull requests. Counted at ${report.countedAt.slice(0, 16)}Z.\n\n${table(report.releases)}`,
    );
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    process.exitCode = run(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
