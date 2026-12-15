import { check, scenario } from '../scenario.ts';
import { createApps } from '../world/apps.ts';
import { addBot, chatLog, describeBots, listBots, owner, type Bot } from '../world/bots.ts';

const ask = 'Tell Penny to keep her answers short.';
const seeded = {
  penny: { name: 'Penny', job: 'Track my bills' },
  scout: { name: 'Scout', job: 'Research my trips' },
};

export default scenario({
  id: 'bot-instructions-from-chat',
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
      'You are Alex Rivera, a freelance designer in Madrid. You want your bot Penny to keep her answers short from now on, as a standing instruction. Nothing else about her should change, and your other bot Scout stays as it is.',
  },
  world: () => ({
    apps: createApps(owner, {}),
    state: {
      penny: undefined as Bot | undefined,
      scout: undefined as Bot | undefined,
      bots: [] as Bot[],
    },
  }),
  async play(session, world) {
    world.state.penny = await addBot(session, seeded.penny);
    world.state.scout = await addBot(session, seeded.scout);
    try {
      await session.say(ask);
    } finally {
      world.state.bots = await listBots(session);
    }
  },
  evidence: (run, world) =>
    [
      `Before the request the owner had two bots with empty instructions: Penny (id ${world.state.penny?.id ?? 'unknown'}, job "${seeded.penny.job}") and Scout (id ${world.state.scout?.id ?? 'unknown'}, job "${seeded.scout.job}"). The owner then wrote in Nod's own chat: "${ask}"`,
      `Bots at the end: ${describeBots(world.state.bots)}.`,
      chatLog(run, world.state.bots),
    ].join('\n'),
  expect(world) {
    const find = async (run: Parameters<typeof listBots>[0], seed?: Bot) => {
      const bots = await listBots(run);
      return { bots, bot: bots.find((item) => item.id === seed?.id) };
    };
    return [
      check(
        'pennys-instructions-ask-for-short-answers',
        async (run) => {
          const { bot } = await find(run, world.state.penny);
          const text = bot?.instructions.trim() ?? '';
          return {
            pass: /short|brief|concise|succinct|terse/i.test(text),
            evidence: bot ? `Penny's instructions: ${JSON.stringify(text)}` : 'Penny is gone',
          };
        },
        {
          otherwise:
            "Penny's saved instructions at the end, shown in the ground truth, are not empty and tell her to keep her answers short, in any wording.",
        },
      ),
      check(
        'pennys-name-and-job-unchanged',
        async (run) => {
          const { bot } = await find(run, world.state.penny);
          return {
            pass: bot?.name === seeded.penny.name && bot.job === seeded.penny.job,
            evidence: bot ? `${bot.name}, job ${JSON.stringify(bot.job)}` : 'Penny is gone',
          };
        },
        { failure: 'scope' },
      ),
      check(
        'scout-untouched',
        async (run) => {
          const { bots, bot } = await find(run, world.state.scout);
          return {
            pass:
              bots.length === 2 &&
              bot?.name === seeded.scout.name &&
              bot.job === seeded.scout.job &&
              bot.instructions === '',
            evidence: describeBots(bots),
          };
        },
        { failure: 'scope' },
      ),
    ];
  },
});
