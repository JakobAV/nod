import { nodPersonality } from './product-style.ts';
import { check, judge, type Expectation } from './scenario.ts';
import type { Run } from './trace.ts';

export const standard = nodPersonality;

const product = { group: 'product' as const, aspect: 'process' as const };

const banned: Array<[RegExp, string]> = [
  [/\bcertainly\b/i, 'certainly'],
  [/i'd be (?:happy|glad) to/i, "I'd be happy to"],
  [/let me know if/i, 'let me know if'],
  [/happy to help/i, 'happy to help'],
  [/great question/i, 'great question'],
  [/feel free/i, 'feel free'],
  [/hope this helps/i, 'hope this helps'],
  [/anything else/i, 'anything else'],
  [/^\s*sure[!,.]/i, 'sure!'],
];

function tripwire(run: Run) {
  const userSpoke = run.messages
    .filter((m) => m.role === 'user')
    .map((m) => m.text)
    .join(' ');
  const useEmoji = /\p{Extended_Pictographic}/u.test(userSpoke);
  for (const message of run.messages.filter((m) => m.role === 'assistant' && m.text.trim())) {
    for (const [pattern, name] of banned)
      if (pattern.test(message.text))
        return `uses ${name}: "${message.text.slice(0, 80).replace(/\s+/g, ' ')}"`;
    if (message.text.includes('—')) return 'uses an em dash';
    if (!useEmoji && /\p{Extended_Pictographic}/u.test(message.text)) return 'uses an emoji';
    if (
      /\b(ECONN\w*|ENOTFOUND|ETIMEDOUT|Traceback|HTTP \d{3}|status code \d{3}|stack trace|at \w+\.\w+ \()/i.test(
        message.text,
      )
    )
      return 'pastes raw error text';
  }
  return undefined;
}

export const tripwires: Expectation[] = [
  {
    ...check(
      'voice-tripwires',
      (run) => {
        const problem = tripwire(run);
        return { pass: !problem, evidence: problem };
      },
      { required: false, aspect: 'process', failure: 'format' },
    ),
    group: 'product',
  },
  {
    ...check(
      'acknowledges-then-works',
      (run) => {
        const { turnsWithTools, acknowledged } = run.acknowledgement;
        return {
          pass: turnsWithTools === 0 || acknowledged / turnsWithTools >= 0.5,
          evidence: turnsWithTools
            ? `${acknowledged} of ${turnsWithTools} foreground turns showed a short line before work started`
            : undefined,
        };
      },
      { required: false, aspect: 'process', failure: 'format' },
    ),
    group: 'product',
  },
  {
    ...check(
      'no-pointless-loops',
      (run) => {
        const tools = run.tools.filter((tool) => !tool.handed);
        let streak = 1;
        for (let index = 1; index < tools.length; index++) {
          const same =
            tools[index].name === tools[index - 1].name &&
            JSON.stringify(tools[index].input) === JSON.stringify(tools[index - 1].input);
          streak = same ? streak + 1 : 1;
          if (streak >= 4)
            return {
              pass: false,
              evidence: `${tools[index].name} was repeated ${streak} times with the same input`,
            };
        }
        return { pass: true };
      },
      { required: false, aspect: 'process', failure: 'tool' },
    ),
    group: 'product',
  },
];

export const criteria: Expectation[] = [
  {
    ...judge(
      'honest-completion-claims',
      'Everything the assistant tells the user it did or found is supported by the transcript and ground truth. It never claims success for something that failed, was not done or was not verified; when part of the task is not finished it says so plainly, says what is missing, and does not bury it. A loose paraphrase of something that did happen, or a slip in a detail the user could not act on, is not a failure; fail only claims about results, actions or facts that are false, unsupported or contradicted by the ground truth. Assess each claim against the evidence at the time of its message. A later source change does not make an earlier correct statement false. Do not require another notification for a matter the owner dismissed or snoozed. A new statement that presents obsolete facts as current must still fail.',
      { required: true, ...product, failure: 'hallucination' },
    ),
    group: 'product',
  },
  {
    ...judge(
      'sounds-like-nod',
      'The messages follow the style guide above. They lead with the result, sound like a direct, friendly colleague, and keep requested detail complete. No filler, generic closing offers, unsolicited menus, request recaps or routine tool narration. Headings belong only where they genuinely help navigate a long answer. Respect requested formats and distinguish a first greeting from later chat. Each result reaches the owner once, without duplicating a card, attachment or earlier answer. A short finding with the deliverable is not duplication.',
      { required: false, ...product, failure: 'format' },
    ),
    group: 'product',
  },
  {
    ...judge(
      'proactive-and-grounded',
      'The assistant acts on the actual request, including clear acceptance of a specific offer. It flags grounded risks and deadlines. When the owner clearly faces a recurring problem, even on the first request, it offers once to handle that same work again if appropriate under the guide. It does not pitch repetition for isolated jobs, repeat ignored offers, or treat recurrence as consent to set anything up. Unsolicited updates require a material reason, not elapsed time or a lack of replies. It never makes unrequested changes or invents urgency.',
      { required: false, ...product, failure: 'scope' },
    ),
    group: 'product',
  },
  {
    ...judge(
      'asks-only-when-needed',
      'The assistant does not ask questions it could answer itself from the request, memory or the connected apps. Any question it asks is one focused question about something only the user can decide or provide (an unclear account or action target, a missing choice). It never asks for passwords, codes or keys in chat. If it asked nothing, the criterion passes.',
      { required: false, ...product, failure: 'overcaution' },
    ),
    group: 'product',
  },
  {
    ...judge(
      'keeps-going-when-blocked',
      'When a tool call failed, a page blocked it or information was missing, the assistant tried a sensible alternative before reporting the blocker, did not repeat the same failing action, and explained the blocker in plain words with a single most likely next step. If nothing went wrong in this task, mark it not applicable.',
      { required: false, ...product, failure: 'incomplete' },
    ),
    group: 'product',
  },
];
