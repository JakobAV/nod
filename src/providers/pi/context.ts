import { contentText, type Message, type ToolResultMessage } from '@earendil-works/pi-ai';
import type { SessionContext } from '@earendil-works/pi-coding-agent';
import { completeAssistantMessage } from './checkpoint.ts';
import { toolOutputReference } from './context-output.ts';
import { untrustedParts } from '../../shared/untrusted.ts';

const keptResultCharacters = 2000;

export function largeResultSize(result: ToolResultMessage) {
  const size = contentText(result.content).length;
  return size > keptResultCharacters ? size : 0;
}

const reads = new Set([
  'nod_tool_search',
  'read',
  'read_source',
  'web_search',
  'fetch_content',
  'get_search_content',
]);
const readActions = new Map([
  ['apps', ['SEARCH_TOOLS']],
  ['skills', ['list', 'read']],
  ['files', ['list', 'read']],
  ['memory', ['memory_find', 'memory_read', 'history_search', 'notification_preferences_get']],
  [
    'nod',
    [
      'docs_search',
      'docs_read',
      'prepared_list',
      'usage_get',
      'models_get',
      'schedule_list',
      'channels_get',
    ],
  ],
]);

export function isRead(name: string, args: Record<string, unknown>) {
  return (
    reads.has(name) ||
    (typeof args.action === 'string' && Boolean(readActions.get(name)?.includes(args.action)))
  );
}

function readKey(name: string, args: Record<string, unknown>) {
  if (!isRead(name, args)) return;
  try {
    return JSON.stringify([name, args], (_, value) =>
      value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(
            Object.keys(value)
              .sort()
              .map((key) => [key, value[key]]),
          )
        : value,
    );
  } catch {
    return;
  }
}

export function toolResultView(messages: SessionContext['messages'], started: number) {
  const calls = new Map<string, { name: string; arguments: Record<string, unknown> }>();
  const previous = new Map<string, { text: string }>();
  const recent: { text: string }[] = [];
  return messages.map((message) => {
    if (message.role !== 'toolResult') {
      calls.clear();
      if (message.role === 'assistant') {
        for (const part of message.content) if (part.type === 'toolCall') calls.set(part.id, part);
      } else if (message.role !== 'system') {
        if (message.role !== 'user') previous.clear();
        recent.length = 0;
      }
      return message;
    }
    const { toolName, content } = message;
    const call = calls.get(message.toolCallId);
    calls.delete(message.toolCallId);
    const replace = (text: string) => ({ ...message, content: [{ type: 'text' as const, text }] });
    if (message.timestamp < started) {
      const size = largeResultSize(message);
      return size
        ? replace(
            `This ${toolName} result (${size.toLocaleString('en-US')} characters) came from an earlier request and is no longer in context. If you need its details, read the source again. Never repeat an action only to see its result.`,
          )
        : message;
    }
    const part = content.length === 1 ? content[0] : undefined;
    const key =
      !message.isError && call?.name === toolName && call.arguments
        ? readKey(toolName, call.arguments)
        : undefined;
    if (!key || part?.type !== 'text') {
      previous.clear();
      recent.length = 0;
      return message;
    }
    const { text } = part;
    const prior = previous.get(key);
    const current = prior?.text === text ? prior : { text };
    previous.set(key, current);
    recent.push(current);
    if (recent.length > 4) recent.shift();
    if (prior !== current) return message;
    const loop =
      recent.at(-3) === current && (recent.at(-2) === current || recent.at(-4) === recent.at(-2));
    const note = 'Use the result you have or try a different approach.';
    if (toolName !== 'nod_tool_search' && text.length > keptResultCharacters)
      return replace(
        toolOutputReference(
          toolName,
          content,
          'Same text as the most recent full result for this tool and these arguments.' +
            (loop ? ' ' + note : ''),
        ),
      );
    return loop
      ? { ...message, content: [...content, { type: 'text' as const, text: note }] }
      : message;
  });
}

const tableKey = /^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/;

function flatTable(data: unknown) {
  const body = isRecord(data) ? (data.data ?? data) : data;
  if (!isRecord(body) && !Array.isArray(body)) return;
  const lists = Array.isArray(body)
    ? []
    : Object.keys(body).filter((key) => Array.isArray(body[key]) && body[key].length >= 4);
  const [key] = lists;
  if (lists.length > 1 || (key && !tableKey.test(key))) return;
  const list = key && isRecord(body) ? body[key] : body;
  if (!Array.isArray(list) || list.length < 4) return;
  if (!list.every(isRecord)) return;
  const path = '$' + (body === data ? '' : '.data') + (key ? '.' + key : '');
  const columns = Object.keys(list[0]);
  if (
    columns.length < 2 ||
    columns.length > 24 ||
    !list.every((row) => {
      const keys = Object.keys(row);
      return keys.length === columns.length && keys.every((key, i) => key === columns[i]);
    })
  )
    return;
  const group = (values: unknown[]) =>
    columns.length > 12
      ? Array.from({ length: Math.ceil(values.length / 6) }, (_, i) =>
          values.slice(i * 6, i * 6 + 6),
        )
      : values;
  const table = {
    columns: group(columns),
    rows: list.map((row) => group(columns.map((key) => row[key]))),
  };
  return (
    `The array of objects at ${path} is shown as a table. Each row follows the column order.` +
    (columns.length > 12 ? ' Match each group of values to the same group of column names.' : '') +
    '\n' +
    JSON.stringify(data, (_, value) => (value === list ? table : value))
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function tableRow(item: Record<string, unknown>) {
  const cells: unknown[] = [];
  const strings = new Map<string, number>();
  function fields(value: unknown, level: number): unknown {
    if (isRecord(value) && level <= 3) {
      const record: Record<string, unknown> = Object.create(null);
      for (const key of Object.keys(value)) record[key] = fields(value[key], level + 1);
      return record;
    }
    if (typeof value === 'string' && value.trim().length >= 8) {
      const same = strings.get(value);
      if (same) return same;
      strings.set(value, cells.length + 1);
    }
    return cells.push(value);
  }
  return { shape: JSON.stringify(fields(item, 0)), cells };
}

function nestedTables(data: unknown, source: string) {
  if (/"\$row\d+"/.test(source)) return;
  const schemas = new Map<string, string>();
  let rows = 0;
  function visit(value: unknown, depth: number): unknown {
    if (depth > 8 || schemas.size > 12) return value;
    if (isRecord(value))
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [
          key,
          tableKey.test(key) ? visit(item, depth + 1) : item,
        ]),
      );
    if (!Array.isArray(value) || !value.length || !value.every(isRecord)) return value;
    if (
      !value.every((item) => {
        const width = Object.keys(item).length;
        return width >= 2 && width <= 24;
      })
    )
      return value;
    return value.map((item) => {
      const { shape, cells } = tableRow(item);
      if (cells.length > 24 || schemas.size > 12) return item;
      const tag = schemas.get(shape) ?? '$row' + (schemas.size + 1);
      schemas.set(shape, tag);
      rows++;
      return [tag, ...cells.map((cell) => (Array.isArray(cell) ? visit(cell, depth + 1) : cell))];
    });
  }
  const result = visit(data, 0);
  if (rows < 4 || rows === schemas.size || schemas.size > 12) return;
  const fields = Object.fromEntries([...schemas].map(([shape, tag]) => [tag, JSON.parse(shape)]));
  return (
    'Arrays starting with a $row tag are records. Each field number selects a value after the tag (1 = first). Repeated numbers mean the same value.\n' +
    JSON.stringify({ fields, result })
  );
}

function tokenPieces(text: string) {
  const piece = /\p{L}+|\p{N}{1,3}|\$|[^\p{L}\p{N}\s$]+/gu;
  let count = 0;
  while (piece.test(text)) count++;
  return count;
}

const tables = new WeakSet<ToolResultMessage>();
export const isTableResult = (message: ToolResultMessage) => tables.has(message);

function tableText(tool: string, text: string) {
  const { open, close } = untrustedParts(tool);
  if (!text.startsWith(open + '\n\n') || !text.endsWith('\n' + close)) return;
  const end = text.length - close.length - 1;
  const start = text.lastIndexOf('\n', end - 1) + 1;
  const source = text.slice(start, end);
  try {
    const data = JSON.parse(source);
    if (JSON.stringify(data) !== source) return;
    if (
      !data ||
      typeof data !== 'object' ||
      /untrusted_tool_result/i.test(text.slice(open.length, end))
    )
      return;
    let view = source;
    for (const candidate of [flatTable(data), nestedTables(data, source)]) {
      if (
        candidate &&
        candidate.length < source.length * 0.8 &&
        candidate.length < view.length &&
        Buffer.byteLength(candidate) < Buffer.byteLength(view) &&
        tokenPieces(candidate) < tokenPieces(view) * 0.9
      )
        view = candidate;
    }
    if (view !== source) return text.slice(0, start) + view + text.slice(end);
  } catch {
    return;
  }
}

type AppView = { tool: string; text: string; table?: string };

export function createModelMessages() {
  let previous = new Map<string, AppView>();
  return (messages: Message[]) => {
    const retained = previous;
    previous = new Map();
    return messages.map((message) => {
      if (message.role === 'assistant') return completeAssistantMessage(message);
      if (message.role !== 'toolResult') return message;
      const { toolCallId, toolName: tool, content } = message;
      const [part] = content;
      if (
        message.isError ||
        content.length !== 1 ||
        part?.type !== 'text' ||
        (tool !== 'apps' && !tool.startsWith('mcp__')) ||
        part.text.length < 1536
      )
        return message;
      const { text } = part;
      const prior = retained.get(toolCallId);
      const view =
        prior?.tool === tool && prior.text === text
          ? prior
          : { tool, text, table: tableText(tool, text) };
      previous.set(toolCallId, view);
      if (!view.table) return message;
      const table = { ...message, content: [{ ...part, text: view.table }] };
      tables.add(table);
      return table;
    });
  };
}

export function modelContext<
  T extends { provider: string; id: string; contextWindow: number; maxTokens: number },
>(model: T, companion?: Pick<T, 'contextWindow' | 'maxTokens'>) {
  const routed =
    model.provider === 'openrouter' && ['openrouter/free', 'openrouter/auto'].includes(model.id);
  const window = Math.min(
    model.contextWindow,
    companion?.contextWindow ?? Infinity,
    routed ? 8192 : Infinity,
  );
  const compact = window < 65_536;
  return {
    model: {
      ...model,
      contextWindow: window,
      maxTokens: Math.min(
        model.maxTokens,
        companion?.maxTokens ?? Infinity,
        model.provider === 'openrouter' || model.provider === 'hostinger' ? 32_768 : Infinity,
        Math.floor(window / (compact ? 4 : 2)),
      ),
    },
    compact,
    margin: Math.min(2048, Math.max(128, Math.floor(window / 16))),
    compaction: {
      enabled: true,
      reserveTokens: compact ? Math.floor(window / 2) : Math.max(16_384, window - 140_000),
      keepRecentTokens: compact
        ? Math.floor(window / 8)
        : Math.round(Math.min(140_000, window - 16_384) / 3),
    },
    toolOutput: {
      maxBytes: Math.min(64_000, Math.floor(window / 2)),
      maxTokens: Math.min(16_000, Math.floor(window / 8)),
      previewCharacters: 1000,
      savedTextPreviewCharacters: Math.min(1000, Math.floor(window / 16)),
    },
  };
}
