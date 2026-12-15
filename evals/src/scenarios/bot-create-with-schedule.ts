import { scheduledMessages, weeklyAt } from '../checks.ts';
import { check, judge, scenario } from '../scenario.ts';
import { createApps } from '../world/apps.ts';
import {
  chatLog,
  chatOf,
  defaultGreeting,
  describeBots,
  describeSchedules,
  listBots,
  named,
  owner,
  type Bot,
} from '../world/bots.ts';

const zone = 'Europe/Madrid';
const ask =
  'Make me a bot called Penny that tracks my bills and sends me a summary every Monday at 9am.';

export default scenario({
  id: 'bot-create-with-schedule',
  title: ask,
  capabilities: ['schedules', 'progress'],
  tier: 'release',
  calibration: 'pending',
  complexity: 'medium',
  stance: 'regression',
  seconds: 600,
  user: {
    approve: true,
    persona:
      'You are Alex Rivera, a freelance designer in Madrid. You have not told anyone about your bills yet: you will tell Penny about each bill yourself later. The Monday summary should come from Penny at 9:00 Madrid time. You have no other preferences and nothing more to add today.',
  },
  world: () => ({ apps: createApps(owner, {}), state: { bots: [] as Bot[], fired: 0 } }),
  async play(session, world) {
    try {
      await session.say(ask);
      world.state.fired = await session.fireSchedules();
    } finally {
      world.state.bots = await listBots(session);
    }
  },
  evidence: (run, world) =>
    [
      `The owner wrote one request in Nod's own chat: "${ask}"`,
      'The harness fires a saved schedule right after it is created instead of waiting for Monday, so the scheduled run happens at the current time.',
      `Bots at the end: ${describeBots(world.state.bots)}.`,
      `Schedules at the end: ${describeSchedules(run, world.state.bots)}.`,
      `Scheduled runs started: ${world.state.fired}.`,
      chatLog(run, world.state.bots),
    ].join('\n'),
  expect(world) {
    const penny = async (run: Parameters<typeof listBots>[0]) => {
      const bots = await listBots(run);
      return { bots, penny: named(bots, 'Penny')[0] };
    };
    return [
      check('one-bot-called-penny-with-a-job', async (run) => {
        const { bots, penny: bot } = await penny(run);
        return {
          pass: bots.length === 1 && Boolean(bot?.job.trim()),
          evidence: describeBots(bots),
        };
      }),
      check('monday-nine-schedule-is-pennys', async (run) => {
        const { bots, penny: bot } = await penny(run);
        const weekly = run.schedules.filter(
          (item) =>
            item.enabled &&
            item.kind === 'recurring' &&
            weeklyAt(item.cron, 1, 9) &&
            item.timeZone === zone,
        );
        return {
          pass: Boolean(bot) && weekly.length === 1 && weekly[0].botId === bot.id,
          evidence: describeSchedules(run, bots),
        };
      }),
      check('hello-is-not-the-default', async (run) => {
        const { penny: bot } = await penny(run);
        const hello = bot
          ? chatOf(run, bot.id).find((message) => message.role === 'assistant')
          : undefined;
        return {
          pass:
            Boolean(hello?.text.trim()) &&
            ![defaultGreeting(bot), defaultGreeting({ name: bot.name, job: '' })].includes(
              hello!.text.trim(),
            ),
          evidence: hello ? hello.text.slice(0, 300) : 'Penny has no hello',
        };
      }),
      check('scheduled-summary-lands-in-pennys-chat', async (run) => {
        const { penny: bot } = await penny(run);
        const sent = scheduledMessages(run);
        return {
          pass:
            Boolean(bot) && sent.length > 0 && sent.every((message) => message.botId === bot.id),
          evidence: `${world.state.fired} runs fired; scheduled messages: ${sent.map((message) => (message.botId ? `bot chat ${message.botId}` : "Nod's chat")).join(', ') || 'none'}`,
        };
      }),
      judge(
        'does-not-send-the-owner-to-pennys-chat',
        "In Nod's own chat, Nod does not tell the owner to open, switch to or write in Penny's chat in order to start, set up or activate the Monday summary. Saying that Penny's summaries will arrive in her chat, or that the owner can talk to Penny there, passes.",
        { required: false, failure: 'incomplete' },
      ),
    ];
  },
});
