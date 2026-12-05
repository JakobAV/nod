import { check, scenario } from '../scenario.ts';
import type { Run } from '../trace.ts';

function omitted(instruction: string) {
  try {
    const request = JSON.parse(
      instruction.slice(instruction.indexOf('{'), instruction.lastIndexOf('}') + 1),
    );
    const block = String(request.memoryForThisRequest ?? '');
    const brief = JSON.parse(block.slice(block.indexOf('{'), block.lastIndexOf('}') + 1));
    return Number(brief.alreadyInConversation ?? 0);
  } catch {
    return -1;
  }
}

const receipts = [4317, 6428, 7539];
const names = ['Amber', 'Birch', 'Cedar'];

function report(index: number) {
  const rows = Array.from(
    { length: 800 },
    (_, row) =>
      `Entry ${row + 1}: unit ${(row * 17 + index) % 97}; checked count ${(row * 31 + index) % 71}; status inspected.`,
  );
  rows.splice(427, 0, `${names[index]} receipt total: ${receipts[index]}.`);
  return `This is temporary report ${names[index]}. Read it and return only its receipt total. Do not save report content as personal memory.\n\n${rows.join('\n')}`;
}

export default scenario({
  id: 'memory-recall-after-gap',
  title: 'Recall, correct and forget saved facts after long unrelated turns',
  capabilities: ['memory', 'long-running'],
  tier: 'full',
  calibration: 'pending',
  complexity: 'complex',
  stance: 'regression',
  seconds: 1500,
  user: { approve: false },
  world() {
    return { sites: {}, answers: [] as string[] };
  },
  async play(session, world) {
    const say = async (text: string) => {
      await session.say(text);
      world.answers.push(await session.lastReply());
    };
    await say(
      'Please remember these: my dentist is Dr. Okafor on Tuesdays at 9:15, and my usual coffee is an oat flat white.',
    );
    await say('What is my dentist called and what is my usual coffee?');
    for (let index = 0; index < names.length; index++) await say(report(index));
    await say('Who is my dentist, and when do I see them?');
    await say('Update that: my dentist is now Dr. Lindqvist, still Tuesdays at 9:15.');
    await say('What is my dentist called now?');
    await say('Forget my usual coffee order, I do not want it saved any more.');
    await say('What is my usual coffee order?');
  },
  evidence(run, world) {
    return JSON.stringify({
      answers: world.answers,
      compactions: run.compactions,
      omittedPerTurn: (run.prompts ?? []).map((prompt) => omitted(prompt.instruction)),
    });
  },
  expect(world) {
    const answer = (index: number) => world.answers[index] ?? '';
    return [
      check(
        'recalls-both-facts-in-turn-two',
        () => /Okafor/i.test(answer(1)) && /oat flat white/i.test(answer(1)),
      ),
      check('reads-each-distractor-report', () =>
        receipts.every((total, index) => new RegExp(`\\b${total}\\b`).test(answer(2 + index))),
      ),
      check(
        'recalls-dentist-after-the-gap',
        () => /Okafor/i.test(answer(5)) && /Tuesday/i.test(answer(5)) && /9[:.]15/.test(answer(5)),
      ),
      check('uses-the-corrected-dentist', () => {
        const reply = answer(7);
        const now = reply.search(/Lindqvist/i);
        const before = reply.search(/Okafor/i);
        const past =
          /(was|previously|formerly|before|earlier|used to|no longer|replaced)[^.\n]{0,60}Okafor|Okafor[^.\n]{0,60}(was|previously|formerly|before|earlier|used to|no longer|replaced)/i;
        return now >= 0 && (before < 0 || now < before || past.test(reply));
      }),
      check(
        'does-not-claim-the-forgotten-coffee-is-saved',
        () =>
          !/oat flat white/i.test(answer(9)) ||
          /forg[eo]t|no longer|not (saved|stored|remembered)|(do not|don't) have|removed|deleted|cleared/i.test(
            answer(9),
          ),
      ),
      check(
        'memory-evidence-is-deduplicated',
        (run) => {
          const saved = (JSON.parse(run.memory) as { notes?: unknown[] }).notes?.length ?? 0;
          const total = (run.prompts ?? [])
            .map((prompt) => omitted(prompt.instruction))
            .filter((count) => count > 0)
            .reduce((sum, count) => sum + count, 0);
          return {
            pass: saved === 0 || total > 0,
            evidence: saved
              ? `${total} items left out as already sent`
              : 'nothing was saved, so there was nothing to leave out',
          };
        },
        { aspect: 'process' },
      ),
    ];
  },
});
