import type { RuntimeContext } from '../ports/agent.ts';

async function original(manage: RuntimeContext['manage'], around: string) {
  const result = (await manage('history_search', { around })) as {
    messages?: { id: string; role: string; text: string; shortened: boolean }[];
  };
  const message = result.messages?.find((item) => item.id === around && item.shortened === false);
  if (!message || typeof message.text !== 'string')
    throw new Error('Full history message unavailable.');
  return message;
}

export async function historyPage(
  manage: RuntimeContext['manage'],
  args: Record<string, unknown>,
  fitsOutput?: (text: string) => boolean,
) {
  const { around, offset } = args;
  if (
    typeof around !== 'string' ||
    typeof offset !== 'number' ||
    !Number.isSafeInteger(offset) ||
    offset < 0
  )
    throw new Error(
      'Reading a history page requires a message ID in around and a nonnegative integer offset.',
    );
  const { text, id, role } = await original(manage, around.toLowerCase());
  const splitsPair = (at: number) => /[\uDC00-\uDFFF]/.test(text.charAt(at));
  if (offset > text.length || splitsPair(offset))
    throw new Error('The history offset is outside the message or splits a character.');
  const page = (end: number) => ({
    id,
    role,
    offset,
    text: text.slice(offset, end),
    totalLength: text.length,
    nextOffset: end < text.length ? end : null,
  });
  let end = Math.min(text.length, offset + 8000);
  if (splitsPair(end)) end--;
  const full = page(end);
  if (!fitsOutput || fitsOutput(JSON.stringify(full))) return full;
  let low = offset;
  while (low < end) {
    let mid = Math.ceil((low + end) / 2);
    if (splitsPair(mid)) mid++;
    if (fitsOutput(JSON.stringify(page(mid)))) low = mid;
    else {
      end = mid - 1;
      if (splitsPair(end)) end--;
    }
  }
  if (low <= offset)
    throw new Error(
      'Not enough room for a history page. Read it in Codemode or call history_search on its own.',
    );
  return page(low);
}
