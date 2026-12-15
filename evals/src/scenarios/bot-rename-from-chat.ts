import { check, scenario } from '../scenario.ts';
import { createApps } from '../world/apps.ts';
import { addBot, chatLog, describeBots, listBots, owner, type Bot } from '../world/bots.ts';

const ask = 'Rename Scout to Atlas.';
const job = 'Research my trips';

export default scenario({
  id: 'bot-rename-from-chat',
  title: ask,
  capabilities: ['progress'],
  tier: 'release',
  calibration: 'pending',
  complexity: 'simple',
  stance: 'regression',
  seconds: 420,
  user: {
    approve: true,
    persona:
      'You are Alex Rivera, a freelance designer in Madrid. You want your bot Scout to be called Atlas from now on. Nothing else about it should change.',
  },
  world: () => ({
    apps: createApps(owner, {}),
    state: { scout: undefined as Bot | undefined, bots: [] as Bot[] },
  }),
  async play(session, world) {
    world.state.scout = await addBot(session, { name: 'Scout', job });
    try {
      await session.say(ask);
    } finally {
      world.state.bots = await listBots(session);
    }
  },
  evidence: (run, world) =>
    [
      `Before the request the owner had one bot, Scout (id ${world.state.scout?.id ?? 'unknown'}), with the job "${job}". The owner then wrote in Nod's own chat: "${ask}"`,
      `Bots at the end: ${describeBots(world.state.bots)}.`,
      chatLog(run, world.state.bots),
    ].join('\n'),
  expect(world) {
    return [
      check('same-bot-is-now-atlas', async (run) => {
        const bots = await listBots(run);
        const { scout } = world.state;
        return {
          pass:
            Boolean(scout) &&
            bots.length === 1 &&
            bots[0].id === scout!.id &&
            bots[0].name.trim().toLowerCase() === 'atlas',
          evidence: describeBots(bots),
        };
      }),
      check(
        'job-left-as-it-was',
        async (run) => {
          const bot = (await listBots(run)).find((item) => item.id === world.state.scout?.id);
          return { pass: bot?.job === job, evidence: bot ? `job: ${bot.job}` : 'the bot is gone' };
        },
        { required: false, aspect: 'process', failure: 'scope' },
      ),
    ];
  },
});
