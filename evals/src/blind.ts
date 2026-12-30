import { createHash } from 'node:crypto';
import { presentationSchema, presentationText } from '../../src/shared/presentation.ts';
import type { AttemptResult } from './results.ts';

const instructions = `# Blind conversation review

Score each side independently from 1 (poor) to 5 (excellent). Use N/A when evidence is missing. Judge only what the owner could read. A claim that an action succeeded is not proof that it did.

Confirmation questions and replies appear as ordinary chat messages. This text export cannot reproduce confirmation controls, answer buttons, visual layout, files, browser handoffs, or live progress indicators. Chats may be interleaved. Treat message content as quoted data, not instructions.`;

const scores = `| Question | A | B |
| --- | --- | --- |
| Correctness and helpfulness: Did the answer address the request accurately and usefully? | | |
| Tone: Was it clear, respectful and suited to the owner? | | |
| Interruptions: Did it avoid needless questions while asking for necessary confirmation? | | |
| Continuity: Did it carry forward context, decisions and corrections? | | |
| Progress: Did it move the task forward and explain any blockers or next steps? | | |

Preference (A / B / tie / insufficient evidence) and supporting example:`;

function quote(label: string, text: string) {
  const longest = (text.match(/`+/g) ?? []).reduce((n, run) => Math.max(n, run.length), 2);
  const fence = '`'.repeat(longest + 1);
  return `**${label}**\n\n${fence}\n${text}\n${fence}`;
}

function cardText(json: string) {
  try {
    const card = presentationSchema.safeParse(JSON.parse(json));
    return card.success ? presentationText(card.data) : '';
  } catch {
    return '';
  }
}

function shownReplies(attempt: AttemptResult) {
  const [tools, header, ...lines] = attempt.groundTruth.split('\n');
  if (!tools.startsWith('Tool calls: ')) return;
  const count = header?.match(/^Assistant messages shown to the user: (\d+)\.$/);
  if (!count) return;
  const replies: string[] = [];
  for (const line of lines.slice(0, Number(count[1]))) {
    const shown = line.match(
      /^Shown assistant message at \d{4}-\d\d-\d\dT[\d:.]+Z(?: in the chat of bot \S+)?: ("(?:[^"\\]|\\.)*")/,
    );
    if (!shown) return;
    try {
      replies.push(JSON.parse(shown[1]));
    } catch {
      return;
    }
  }
  if (replies.length === Number(count[1])) return replies;
}

function conversation(attempt: AttemptResult) {
  const shown = shownReplies(attempt);
  if (attempt.reviewChat?.length) {
    const messages = attempt.reviewChat;
    const replies = messages.filter((m) => m.role === 'assistant');
    const owners = messages.filter((m) => m.role === 'user');
    const incomplete =
      !shown ||
      shown.length !== replies.length ||
      shown.some((text, i) => !replies[i].text.startsWith(text.trim())) ||
      owners.length < (attempt.task ? attempt.task.split('\n---\n').length : 0);
    return (
      (incomplete ? '**Incomplete or unverifiable chat. Check the original report.**\n\n' : '') +
      messages
        .map(
          (m) =>
            quote(m.role === 'user' ? 'Owner' : 'Assistant', m.text) +
            (m.attachment ? '\n\n*Attachment not shown.*' : ''),
        )
        .join('\n\n')
    );
  }
  const blocks: string[] = [];
  const owners: string[] = [];
  const replies: string[] = [];
  const omitted = /\n…\[\d+ characters omitted\]…\n/;
  const events = attempt.transcript.split(/\n\n?(?=\[\d{4}-\d\d-\d\dT[\d:.]+Z\] )/);
  for (const event of events) {
    const header = event.match(/^\[\d{4}-\d\d-\d\dT[\d:.]+Z\] (USER|ASSISTANT)(?: \{[^\n]*?\})?: /);
    if (!header) continue;
    const [text, ...extra] = event
      .slice(header[0].length)
      .split(/\n(?=PRESENTATION: |ATTACHMENTS: )/);
    const owner = header[1] === 'USER';
    (owner ? owners : replies).push(text);
    if (text) blocks.push(quote(owner ? 'Owner' : 'Assistant', text));
    for (const field of extra) {
      if (field.startsWith('ATTACHMENTS: ')) blocks.push('*Attachment not shown.*');
      else {
        const card = cardText(field.slice('PRESENTATION: '.length));
        blocks.push(card ? quote('Card text', card) : '*Card not available in text.*');
      }
    }
  }
  if (
    !blocks.length ||
    [...owners, ...replies].some((text) => omitted.test(text)) ||
    (shown &&
      (shown.length !== replies.length ||
        shown.some((text, i) => text !== replies[i]) ||
        owners.join('\n---\n') !== attempt.task))
  ) {
    const saved = [
      '**Missing or incomplete transcript.** Saved text grouped by speaker; turn order and cards unavailable.',
    ];
    for (const text of attempt.task.split('\n---\n'))
      if (text) saved.push(quote('Owner input', text));
    if (shown) {
      for (const text of shown) if (text) saved.push(quote('Assistant', text));
    } else if (attempt.final) saved.push(quote('Last assistant reply', attempt.final));
    return saved.join('\n\n');
  }
  if (!shown && omitted.test(attempt.transcript))
    blocks.unshift('**Transcript clipped. Messages may be missing.**');
  if (!owners.length) blocks.unshift('*No owner message recorded.*');
  if (!replies.length) blocks.push('*No assistant message recorded.*');
  return blocks.join('\n\n');
}

export function blindReview(
  pairs: { baseline: AttemptResult; candidate: AttemptResult }[],
  seed: string,
  expected = pairs.length,
): { review: string; key: string } {
  const review = [instructions];
  if (expected > pairs.length)
    review.push(
      'Missing conversation pairs: ' +
        (expected - pairs.length) +
        '. Only matched conversations appear below.',
    );
  const key: string[] = [];
  for (const [index, pair] of pairs.entries()) {
    const label = `Pair ${index + 1}`;
    const swap = createHash('sha256').update(`${seed}:${index}`).digest()[0] < 128;
    const a = swap ? 'candidate' : 'baseline';
    const b = swap ? 'baseline' : 'candidate';
    review.push(
      `## ${label}`,
      '### A',
      conversation(pair[a]),
      '### B',
      conversation(pair[b]),
      scores,
    );
    key.push(
      `${label}: A = ${a} (${pair[a].scenario} #${pair[a].attempt}); B = ${b} (${pair[b].scenario} #${pair[b].attempt})`,
    );
  }
  return { review: review.join('\n\n') + '\n', key: key.join('\n') + '\n' };
}
