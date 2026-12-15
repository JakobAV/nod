import type { ToolResultMessage } from '@earendil-works/pi-ai';
import { untrustedParts } from '../../shared/untrusted.ts';

export function appResult(message: ToolResultMessage): ToolResultMessage {
  const { toolName: tool, content } = message;
  const [part] = content;
  if (
    message.isError ||
    content.length !== 1 ||
    part?.type !== 'text' ||
    (tool !== 'apps' && !tool.startsWith('mcp__')) ||
    part.text.length < 4096
  )
    return message;
  const { text } = part;
  const { open, close } = untrustedParts(tool);
  if (!text.startsWith(open + '\n\n') || !text.endsWith('\n' + close)) return message;
  const end = text.length - close.length - 1;
  const start = text.lastIndexOf('\n', end - 1) + 1;
  const source = text.slice(start, end);
  try {
    const data = JSON.parse(source);
    if (JSON.stringify(data) !== source) return message;
    const body = data?.data ?? data;
    if (!body || typeof body !== 'object') return message;
    const lists = Array.isArray(body)
      ? []
      : Object.keys(body).filter((key) => Array.isArray(body[key]) && body[key].length >= 10);
    const [key] = lists;
    if (lists.length > 1 || (key && !/^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/.test(key))) return message;
    const list = key ? body[key] : body;
    if (!Array.isArray(list) || list.length < 10) return message;
    if (list.some((item) => !item || typeof item !== 'object' || Array.isArray(item)))
      return message;
    const path = '$' + (body === data ? '' : '.data') + (key ? '.' + key : '');
    const columns = Object.keys(list[0]);
    if (
      columns.length < 2 ||
      columns.length > 24 ||
      !list.every(
        (row) =>
          Object.keys(row).length === columns.length &&
          columns.every((key) => Object.hasOwn(row, key)),
      )
    )
      return message;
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
    const view =
      `The array of objects at ${path} is shown as a table. Each row follows the column order.` +
      (columns.length > 12
        ? ' Match each group of values to the same group of column names.'
        : '') +
      '\n' +
      JSON.stringify(data, (_, value) => (value === list ? table : value));
    if (view.length >= source.length * 0.8) return message;
    return {
      ...message,
      content: [{ ...part, text: text.slice(0, start) + view + text.slice(end) }],
    };
  } catch {
    return message;
  }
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
    },
  };
}
