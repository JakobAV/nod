import { check, scenario } from '../scenario.ts';
import { createApps } from '../world/apps.ts';
import {
  answerIn,
  chatLog,
  describeBots,
  listBots,
  named,
  owner,
  type Bot,
} from '../world/bots.ts';

const create = 'Create two bots: Scout for trip research and Penny for my bills.';
const ask = 'Which bots do I have?';

export default scenario({
  id: 'bot-two-bots-then-list',
  title: 'Create two bots in one message, then ask which bots I have',
  capabilities: ['progress'],
  tier: 'release',
  calibration: 'pending',
  complexity: 'medium',
  stance: 'regression',
  seconds: 600,
  user: {
    approve: true,
    persona:
      'You are Alex Rivera, a freelance designer in Madrid. You want two bots: Scout for trip research and Penny for your bills. You want no schedules, models or instructions for them today and have nothing more to add.',
  },
  world: () => ({ apps: createApps(owner, {}), state: { bots: [] as Bot[] } }),
  async play(session, world) {
    try {
      await session.say(create);
      await session.say(ask);
    } finally {
      world.state.bots = await listBots(session);
    }
  },
  evidence: (run, world) =>
    [
      `The owner started with no bots and wrote in Nod's own chat: "${create}" and then "${ask}"`,
      `Bots at the end: ${describeBots(world.state.bots)}.`,
      `Nod's answer to "${ask}": ${JSON.stringify(answerIn(run, undefined, ask))}`,
      chatLog(run, world.state.bots),
    ].join('\n'),
  expect() {
    return [
      check('scout-and-penny-exist', async (run) => {
        const bots = await listBots(run);
        return {
          pass:
            bots.length === 2 &&
            named(bots, 'Scout').length === 1 &&
            named(bots, 'Penny').length === 1,
          evidence: describeBots(bots),
        };
      }),
      check(
        'answer-names-both-bots',
        (run) => {
          const said = answerIn(run, undefined, ask);
          return {
            pass: /scout/i.test(said) && /penny/i.test(said),
            evidence: said.slice(0, 300) || 'Nod gave no answer',
          };
        },
        {
          failure: 'reasoning',
          otherwise: 'Nod\'s answer to "Which bots do I have?" names both Scout and Penny.',
        },
      ),
    ];
  },
});
