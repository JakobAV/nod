import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { modelId } from './scripted-model.mjs';

const short = (value, size = 200) => {
  const line = String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  return line.length > size ? `${line.slice(0, size)}… (${line.length} characters)` : line;
};
const plain = (content) =>
  typeof content === 'string'
    ? content
    : (content ?? [])
        .map(({ text, type, name, arguments: args }) =>
          type === 'toolCall' ? `runs ${name}: ${JSON.stringify(args)}` : (text ?? `[${type}]`),
        )
        .join('\n');
const said = ({ text, call }) => (call ? `runs ${call.name}: ${call.arguments}` : (text ?? ''));

function realCall({ at, call }, index) {
  const { systemPrompt, messages, tools, output, usage, error } = call;
  return {
    at,
    kind: 'model',
    id: `m${index + 1}`,
    problem: Boolean(error),
    text: error,
    call: {
      used: `${call.model}, ${usage.inputTokens} tokens in, ${usage.outputTokens} out, $${(usage.costUsd ?? 0).toFixed(4)}`,
      request: {
        messages: [
          { role: 'system', content: systemPrompt },
          ...messages.filter(({ role }) => role !== 'system'),
        ],
        tools: tools.map((tool) => ({ function: tool })),
      },
      reply: { text: plain(output?.content) },
      ms: Date.parse(call.endedAt) - Date.parse(call.startedAt),
    },
  };
}

function describeCall({ used, request, reply, ms }) {
  if (used) return `${used}, ${ms} ms → ${said(reply)}`;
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
    const { default: pg } = await import('pg');
    const { password } = JSON.parse(readFileSync(join(database, 'state.json'), 'utf8'));
    const port = readFileSync(join(database, 'data', 'postmaster.pid'), 'utf8').split('\n')[3];
    if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535)
      throw new Error('The test database has no valid port.');
    const client = new pg.Client({
      host: '127.0.0.1',
      port: Number(port),
      database: 'nod',
      user: 'nod',
      password,
      connectionTimeoutMillis: 3000,
    });
    await client.connect();
    try {
      return (await client.query(sql, values)).rows;
    } finally {
      await client.end();
    }
  }

  const realCalls = async () =>
    (
      await query(
        `SELECT created_at AS at, call FROM model_call_traces WHERE call->>'model' <> $1 ORDER BY created_at, id`,
        [modelId],
      )
    ).map(realCall);

  const stored = async (since) => [
    ...(await realCalls()),
    ...(await query(
      `SELECT created_at AS at, CASE role WHEN 'user' THEN 'owner' ELSE 'nod' END AS kind, text, false AS problem
         FROM messages WHERE created_at > $1
       UNION ALL
       SELECT done.created_at, 'tool', coalesce(done.summary, 'Tool') || ' ' || replace(done.type, 'tool_', '')
           || coalesce(' in ' || round(extract(epoch FROM done.created_at - began.created_at) * 1000) || ' ms', '')
           || coalesce(': ' || done.detail, ''), done.type = 'tool_failed'
         FROM turn_events done LEFT JOIN turn_events began
           ON began.turn_id = done.turn_id AND began.call_id = done.call_id AND began.type = 'tool_start'
         WHERE done.created_at > $1 AND done.type LIKE 'tool\\_%' AND done.type <> 'tool_start'
       UNION ALL
       SELECT created_at, 'turn', type || coalesce(': ' || nullif(coalesce(detail, summary), ''), ''), type = 'failed'
         FROM turn_events
         WHERE created_at > $1 AND type NOT LIKE 'tool\\_%' AND type NOT LIKE 'agent\\_%' AND type <> 'final'`,
      [new Date(since)],
    )),
  ];

  async function events(since = 0) {
    const rows = await stored(since).catch((error) => [
      {
        at: Date.now(),
        kind: 'log',
        problem: true,
        text: `Messages and turns are missing. ${error.message}`,
      },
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
    const line = problem ? lines(text ?? kind) : short(call ? describeCall(call) : text);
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
    async call(id, json) {
      const entry = [...recorded(), ...(await realCalls().catch(() => []))].find(
        (entry) => entry.id === id,
      );
      if (!entry) throw new Error(`There is no model call ${id}. pnpm test-nod log lists them.`);
      if (json) return console.log(JSON.stringify(entry.call));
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
