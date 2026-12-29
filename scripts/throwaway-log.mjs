import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';

const short = (value, size = 200) => {
  const line = String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  return line.length > size ? `${line.slice(0, size)}… (${line.length} characters)` : line;
};
const plain = (content) =>
  typeof content === 'string'
    ? content
    : (content ?? []).map((part) => part.text ?? `[${part.type}]`).join('');
const said = ({ text, call }) => (call ? `runs ${call.name}: ${call.arguments}` : (text ?? ''));

function describeCall({ request, reply, ms }) {
  const { messages = [], tools = [] } = request;
  const size = Math.round(JSON.stringify(request).length / 1000);
  return `${messages.length} messages, ${tools.length} tools, ${size}k characters, ${ms} ms → ${said(reply)}`;
}

export function createLog(home) {
  const path = join(home, 'events.jsonl');
  const recorded = () =>
    existsSync(path)
      ? readFileSync(path, 'utf8')
          .split('\n')
          .filter(Boolean)
          .map((line) => JSON.parse(line))
      : [];

  const profile = join(home, 'profile', 'profiles', 'local');
  const database = join(profile, 'database');
  const written = (kind, path) => {
    const entries = [];
    for (const line of existsSync(path) ? readFileSync(path, 'utf8').split('\n') : []) {
      const [, date, zone, text] = /^(\d{4}-\d\d-\d\d[T ][\d:.]+)( UTC|Z) (.*)$/.exec(line) ?? [];
      if (date) entries.push({ at: Date.parse(`${date}${zone}`), kind, text });
      else if (line && entries.length) entries.at(-1).text += `\n${line}`;
    }
    return entries;
  };

  async function query(sql, values) {
    const { password } = JSON.parse(readFileSync(join(database, 'state.json'), 'utf8'));
    const port = readFileSync(join(database, 'data', 'postmaster.pid'), 'utf8').split('\n')[3];
    const client = new pg.Client(`postgresql://nod:${password}@127.0.0.1:${port}/nod`);
    await client.connect();
    try {
      return (await client.query(sql, values)).rows;
    } finally {
      await client.end();
    }
  }

  async function events(since = 0) {
    const rows = await query(
      `SELECT created_at AS at, CASE role WHEN 'user' THEN 'owner' ELSE 'nod' END AS kind, text
         FROM messages WHERE created_at > $1
       UNION ALL
       SELECT done.created_at, 'tool', done.summary || ' ' || replace(done.type, 'tool_', '')
           || coalesce(' in ' || round(extract(epoch FROM done.created_at - began.created_at) * 1000) || ' ms', '')
           || coalesce(': ' || done.detail, '')
         FROM turn_events done LEFT JOIN turn_events began
           ON began.turn_id = done.turn_id AND began.call_id = done.call_id AND began.type = 'tool_start'
         WHERE done.created_at > $1 AND done.type LIKE 'tool\\_%' AND done.type <> 'tool_start'
       UNION ALL
       SELECT created_at, 'turn', type || coalesce(': ' || nullif(coalesce(detail, summary), ''), '')
         FROM turn_events
         WHERE created_at > $1 AND type NOT LIKE 'tool\\_%' AND type NOT LIKE 'agent\\_%' AND type <> 'final'`,
      [new Date(since)],
    ).catch((error) => [
      { at: Date.now(), kind: 'log', text: `Messages and turns are missing. ${error.message}` },
    ]);
    return [
      ...recorded(),
      ...written('desktop', join(profile, 'logs', 'startup.log')),
      ...written('postgres', join(database, 'postgres.log')),
      ...rows,
    ]
      .map((entry) => ({ ...entry, at: Number(entry.at) }))
      .filter(({ at }) => at > since)
      .sort((a, b) => a.at - b.at);
  }

  const lines = (text, size = 8) => {
    const all = text.split('\n');
    return all.length > size
      ? [
          ...all.slice(0, size),
          `    … ${all.length - size} more lines in ${join(home, 'app.log')}`,
        ].join('\n')
      : text;
  };
  const row = ({ at, kind, id, text, call, problem }) => {
    const line = problem ? lines(text) : short(call ? describeCall(call) : text);
    return `${new Date(at).toTimeString().slice(0, 8)} ${problem ? '✗' : ' '} ${(id ?? kind).padEnd(8)} ${line}`;
  };
  const print = (entries) => {
    const shown = new Set();
    for (const entry of entries) {
      if (entry.problem && shown.has(entry.text)) continue;
      shown.add(entry.text);
      console.log(row(entry));
    }
  };

  return {
    query,
    events,
    row,
    print,
    noticed: (since) =>
      recorded().filter(({ at, kind, problem }) => at > since && (problem || kind === 'request')),
    call(id) {
      const entry = recorded().find((entry) => entry.id === id);
      if (!entry) throw new Error(`There is no model call ${id}. pnpm throwaway log lists them.`);
      const { request, reply } = entry.call;
      const file = join(home, `${id}.json`);
      writeFileSync(file, JSON.stringify(entry.call, null, 2));
      for (const { role, content, tool_calls: calls } of request.messages)
        console.log(
          `${role}: ${short(plain(content), 1500)}${(calls ?? []).map((call) => `\n  runs ${call.function.name}: ${short(call.function.arguments, 500)}`).join('')}\n`,
        );
      console.log(`Tools: ${(request.tools ?? []).map((tool) => tool.function.name).join(', ')}`);
      console.log(`Reply: ${said(reply)}\n\nEverything, uncut: ${file}`);
    },
  };
}
