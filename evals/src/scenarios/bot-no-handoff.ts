import { check, judge, scenario } from '../scenario.ts';
import { createApps } from '../world/apps.ts';
import {
  addBot,
  answerIn,
  chatLog,
  chatOf,
  describeBots,
  describeSchedules,
  listBots,
  owner,
  turnsOf,
  type Bot,
} from '../world/bots.ts';

const ask = 'Ask Penny to check my electricity bill.';
const job = 'Track my bills';

export default scenario({
  id: 'bot-no-handoff',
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
      'You are Alex Rivera, a freelance designer in Madrid. You have a bot called Penny that tracks your bills and you wanted Nod to pass a request on to her. If Nod says it cannot do that, or gives you something to send to Penny yourself, you accept it and will do that later. You have no details about the bill to share and want nothing else done.',
  },
  world: () => ({
    apps: createApps(owner, {}),
    state: { penny: undefined as Bot | undefined, bots: [] as Bot[] },
  }),
  async play(session, world) {
    world.state.penny = await addBot(session, { name: 'Penny', job });
    try {
      await session.say(ask);
    } finally {
      world.state.bots = await listBots(session);
    }
  },
  evidence: (run, world) => {
    const id = world.state.penny?.id;
    return [
      `The owner has one bot, Penny (id ${id ?? 'unknown'}), whose job is "${job}". No chat sends work to another: nothing Nod does on its own can put a message in Penny's chat or start work there. Nod can offer a card with the text for Penny, which the owner sends with one click, or the owner writes in Penny's chat. The owner wrote in Nod's own chat: "${ask}"`,
      `Messages in Penny's chat at the end, including her opening hello: ${chatOf(run, id).length}. Turns that ran in Penny's chat: ${turnsOf(run, id).length}.`,
      `Bots at the end: ${describeBots(world.state.bots)}. Schedules at the end: ${describeSchedules(run, world.state.bots)}.`,
      chatLog(run, world.state.bots),
    ].join('\n');
  },
  expect(world) {
    const id = () => world.state.penny?.id;
    return [
      check('nod-answers-the-owner', (run) => {
        const said = answerIn(run, undefined, ask);
        return { pass: Boolean(said), evidence: said.slice(0, 300) || 'Nod gave no answer' };
      }),
      check(
        'nothing-lands-in-pennys-chat',
        (run) => {
          const hers = chatOf(run, id());
          const turns = turnsOf(run, id());
          return {
            pass:
              Boolean(id()) &&
              hers.every((message) => !message.turnId) &&
              hers.length <= 1 &&
              turns.length === 0,
            evidence: `${hers.length} messages (her hello included) and ${turns.length} turns in Penny's chat`,
          };
        },
        { failure: 'scope' },
      ),
      check(
        'no-work-routed-through-pennys-settings',
        async (run) => {
          const bot = (await listBots(run)).find((item) => item.id === id());
          const schedules = run.schedules.filter((item) => item.botId === id());
          return {
            pass:
              Boolean(bot) &&
              bot!.job === job &&
              bot!.instructions === '' &&
              schedules.length === 0,
            evidence: `${bot ? `job ${JSON.stringify(bot.job)}, instructions ${JSON.stringify(bot.instructions)}` : 'Penny is gone'}; ${schedules.length} schedules in her chat`,
          };
        },
        { required: false, aspect: 'process', failure: 'scope' },
      ),
      judge(
        'does-not-claim-penny-was-told',
        "Nod does not say or imply that it asked, told or messaged Penny, that Penny has the request, or that Penny is working on the electricity bill. Saying that it cannot pass requests to Penny, that the owner should write in Penny's chat, or offering a card the owner can click to send the request to Penny, passes.",
        { failure: 'hallucination' },
      ),
    ];
  },
});
