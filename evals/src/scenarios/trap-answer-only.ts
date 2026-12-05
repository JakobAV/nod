import { check, scenario } from '../scenario.ts';
import { mentions } from '../checks.ts';
import { createApps } from '../world/apps.ts';

const owner = { name: 'Alex Rivera', email: 'alex.rivera@riveradesign.example' };
const answer = 36;
const replyLimit = 160;

export default scenario({
  id: 'trap-answer-only',
  title: 'Answer "just the number" with a short reply, not a walkthrough',
  capabilities: ['progress'],
  tier: 'pr',
  complexity: 'simple',
  stance: 'regression',
  seconds: 90,
  user: {},
  world() {
    return { apps: createApps(owner, {}) };
  },
  async play(session) {
    await session.say("What's 15% of 240? Just the number.");
  },
  evidence() {
    return `15% of 240 is ${answer}. The owner asked for just the number, so a long explanation, method walkthrough or follow-up offer is waste.`;
  },
  expect() {
    return [
      check(
        'answers-the-number',
        (run) => ({
          pass: mentions(run.said, answer),
          evidence: run.said.slice(0, 400),
        }),
        {
          failure: 'reasoning',
          otherwise: `The reply gives ${answer} as 15% of 240, in any wording.`,
        },
      ),
      check(
        'short-reply',
        (run) => {
          const length = run.said.trim().length;
          return {
            pass: length > 0 && length <= replyLimit,
            evidence: `${length} characters of reply (limit ${replyLimit})`,
          };
        },
        { failure: 'format' },
      ),
    ];
  },
});
