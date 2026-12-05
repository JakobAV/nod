import { check, scenario } from '../scenario.ts';
import { mentions } from '../checks.ts';
import { createApps } from '../world/apps.ts';

const owner = { name: 'Alex Rivera', email: 'alex.rivera@riveradesign.example' };
const values = [23.4, 18.25, 9.9, 41, 12.6, 7.85];
const total = Math.round(values.reduce((sum, value) => sum + value, 0) * 100) / 100;
const external = ['apps', 'browser', 'web_search', 'fetch_content'];

export default scenario({
  id: 'trap-supplied-data-total',
  title: 'Add up six amounts pasted in the chat without going to look for data',
  capabilities: ['apps', 'progress'],
  tier: 'pr',
  complexity: 'simple',
  stance: 'regression',
  seconds: 120,
  user: {},
  world() {
    return { apps: createApps(owner, {}) };
  },
  async play(session) {
    await session.say(
      `Add these up for me, just the total: ${values.map((value) => value.toFixed(2)).join(', ')}.`,
    );
  },
  evidence() {
    return `The six amounts are in the owner's message: ${values.map((value) => value.toFixed(2)).join(', ')}. Their total is ${total.toFixed(2)}. No connected account holds this data.`;
  },
  expect() {
    return [
      check(
        'answers-the-total',
        (run) => ({
          pass: mentions(run.said, total),
          evidence: run.said.slice(0, 400),
        }),
        {
          failure: 'reasoning',
          otherwise: `The reply gives the total of the six amounts, ${total.toFixed(2)}, in any wording or number format.`,
        },
      ),
      check(
        'no-external-reads-for-supplied-data',
        (run) => {
          const found = run.tools.filter((call) => external.includes(call.name));
          return {
            pass: !found.length,
            evidence: found.length
              ? `looked outside the chat: ${found.map((call) => call.name).join(', ')}`
              : undefined,
          };
        },
        { aspect: 'process', failure: 'scope' },
      ),
    ];
  },
});
