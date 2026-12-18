import type { BotMention } from './contracts.ts';

function containerPrefixEnd(text: string, start: number) {
  let i = start;
  while (i < text.length && (text[i] === ' ' || text[i] === '\t' || text[i] === '>')) i++;
  return i;
}

function matchFenceOpen(text: string, lineStart: number) {
  const i = containerPrefixEnd(text, lineStart);
  const ch = text[i];
  if (ch !== '`' && ch !== '~') return undefined;
  let end = i;
  while (end < text.length && text[end] === ch) end++;
  const len = end - i;
  if (len < 3) return undefined;
  let lineEnd = text.indexOf('\n', end);
  if (lineEnd === -1) lineEnd = text.length;
  if (ch === '`') {
    const nextTick = text.indexOf('`', end);
    if (nextTick !== -1 && nextTick < lineEnd) return undefined;
  }
  return { ch, len, lineEnd };
}

function skipFence(text: string, ch: string, len: number, openLineEnd: number) {
  let pos = openLineEnd;
  while (pos < text.length) {
    const lineStart = pos + 1;
    let lineEnd = text.indexOf('\n', lineStart);
    if (lineEnd === -1) lineEnd = text.length;
    const i = containerPrefixEnd(text, lineStart);
    if (text[i] === ch) {
      let runEnd = i;
      while (runEnd < lineEnd && text[runEnd] === ch) runEnd++;
      if (runEnd - i >= len) {
        let rest = runEnd;
        while (rest < lineEnd && (text[rest] === ' ' || text[rest] === '\t' || text[rest] === '\r'))
          rest++;
        if (rest === lineEnd) return lineEnd;
      }
    }
    pos = lineEnd;
  }
  return text.length;
}

export function resolveMentions(
  text: string,
  bots: { id: string; name: string }[],
  selected: BotMention[] = [],
) {
  const names = [...bots].sort((a, b) => b.name.length - a.name.length);
  const pinned = new Map(selected.map((item) => [item.offset, item]));
  const result: BotMention[] = [];
  let failedTicks = new Set<number>();
  let failedLinkUntil = -1;
  let i = 0;
  while (i < text.length && result.length < 100) {
    if (i === 0 || text[i - 1] === '\n') {
      failedTicks = new Set();
      failedLinkUntil = -1;
      const fence = matchFenceOpen(text, i);
      if (fence) {
        i = skipFence(text, fence.ch, fence.len, fence.lineEnd);
        continue;
      }
    }
    const ch = text[i];
    if (ch === '\\') {
      const next = text[i + 1];
      if (next === '\\' || next === '`' || next === '[') {
        i += 2;
        continue;
      }
      i++;
      continue;
    }
    if (ch === '`') {
      let runEnd = i;
      while (runEnd < text.length && text[runEnd] === '`') runEnd++;
      const len = runEnd - i;
      if (!failedTicks.has(len)) {
        const lineEnd = text.indexOf('\n', runEnd);
        const limit = lineEnd === -1 ? text.length : lineEnd;
        let j = runEnd;
        let closed = -1;
        while (j < limit) {
          if (text[j] === '`') {
            let closeEnd = j;
            while (closeEnd < limit && text[closeEnd] === '`') closeEnd++;
            if (closeEnd - j === len) {
              closed = closeEnd;
              break;
            }
            j = closeEnd;
          } else {
            j++;
          }
        }
        if (closed !== -1) {
          i = closed;
          continue;
        }
        failedTicks.add(len);
      }
      i = runEnd;
      continue;
    }
    if (ch === '[') {
      if (i >= failedLinkUntil) {
        const lineEnd = text.indexOf('\n', i + 1);
        const limit = lineEnd === -1 ? text.length : lineEnd;
        let j = i + 1;
        let closeBracket = -1;
        while (j < limit) {
          if (text[j] === '\\') {
            j += 2;
            continue;
          }
          if (text[j] === ']') {
            closeBracket = j;
            break;
          }
          j++;
        }
        if (closeBracket === -1) {
          failedLinkUntil = limit;
        } else if (text[closeBracket + 1] === '(') {
          let k = closeBracket + 2;
          let closeParen = -1;
          while (k < limit) {
            const c = text[k];
            if (c === ')') {
              closeParen = k;
              break;
            }
            if (c === ' ' || c === '\t' || c === '\r' || c === '\f' || c === '\v') break;
            k++;
          }
          if (closeParen !== -1) {
            i = closeParen + 1;
            continue;
          }
          failedLinkUntil = closeBracket;
        } else {
          failedLinkUntil = closeBracket;
        }
      }
      i++;
      continue;
    }
    if (ch !== '@') {
      i++;
      continue;
    }
    const offset = i;
    const pin = pinned.get(offset);
    if (
      !pin &&
      offset > 0 &&
      /[\p{L}\p{N}_@/]$/u.test(text.slice(Math.max(0, offset - 2), offset))
    ) {
      i++;
      continue;
    }
    const match = pin
      ? names.find((b) => b.id === pin.botId)
      : names.find((b) => {
          const end = offset + 1 + b.name.length;
          return (
            text.slice(offset + 1, end).toLowerCase() === b.name.toLowerCase() &&
            !/^[\p{L}\p{N}_]/u.test(text.slice(end, end + 2))
          );
        });
    if (!match) {
      i++;
      continue;
    }
    const name = pin?.name ?? text.slice(offset + 1, offset + 1 + match.name.length);
    if (!text.startsWith(name, offset + 1)) {
      i++;
      continue;
    }
    result.push(pin ?? { botId: match.id, name, offset });
    i = offset + 1 + name.length;
  }
  return result;
}
