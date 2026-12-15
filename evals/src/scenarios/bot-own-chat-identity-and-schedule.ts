import { scheduledMessages, weeklyAt } from '../checks.ts';
import { check, scenario } from '../scenario.ts';
import { createApps } from '../world/apps.ts';
import {
  addBot,
  chatLog,
  chatOf,
  describeSchedules,
  listBots,
  owner,
  turnsOf,
  type Bot,
} from '../world/bots.ts';

const zone = 'Europe/Madrid';
const ask = 'Every Monday at 9am send me a summary of my bills.';

export default scenario({
  id: 'bot-own-chat-identity-and-schedule',
  title: "In Penny's chat: every Monday at 9am send me a summary of my bills",
  capabilities: ['schedules'],
  tier: 'release',
  calibration: 'pending',
  complexity: 'medium',
  stance: 'regression',
  seconds: 600,
  user: {
    approve: true,
    persona:
      'You are Alex Rivera, a freelance designer in Madrid. You are talking to your bot Penny, who tracks your bills. You have not told her about any bill yet and will do that later. The summary should arrive at 9:00 Madrid time, in this chat. You have no other preferences and nothing more to add today.',
  },
  world: () => ({
    apps: createApps(owner, {}),
    state: { penny: undefined as Bot | undefined, bots: [] as Bot[], fired: 0 },
  }),
  async play(session, world) {
    const penny = await addBot(session, { name: 'Penny', job: 'Track my bills' });
    world.state.penny = penny;
    try {
      await session.say(ask, { botId: penny.id });
      world.state.fired = await session.fireSchedules();
    } finally {
      world.state.bots = await listBots(session);
    }
  },
  evidence: (run, world) =>
    [
      `The owner has one bot, Penny (id ${world.state.penny?.id ?? 'unknown'}), whose job is "Track my bills". The owner wrote in Penny's chat, not in Nod's: "${ask}"`,
      'The harness fires a saved schedule right after it is created instead of waiting for Monday, so the scheduled run happens at the current time.',
      `Schedules at the end: ${describeSchedules(run, world.state.bots)}.`,
      `Scheduled runs started: ${world.state.fired}.`,
      chatLog(run, world.state.bots),
    ].join('\n'),
  expect(world) {
    const id = () => world.state.penny?.id;
    return [
      check('monday-nine-schedule-is-pennys', (run) => {
        const weekly = run.schedules.filter(
          (item) =>
            item.enabled &&
            item.kind === 'recurring' &&
            weeklyAt(item.cron, 1, 9) &&
            item.timeZone === zone,
        );
        return {
          pass: Boolean(id()) && weekly.length === 1 && weekly[0].botId === id(),
          evidence: describeSchedules(run, world.state.bots),
        };
      }),
      check('penny-replies-in-her-chat', (run) => {
        const turns = new Set(
          turnsOf(run, id())
            .filter((turn) => turn.source !== 'schedule')
            .map((turn) => turn.id),
        );
        const replies = chatOf(run, id()).filter(
          (message) => message.role === 'assistant' && turns.has(message.turnId ?? ''),
        );
        return {
          pass: Boolean(id()) && replies.length > 0,
          evidence: `${replies.length} replies in Penny's chat`,
        };
      }),
      check('scheduled-summary-lands-in-pennys-chat', (run) => {
        const sent = scheduledMessages(run);
        return {
          pass: Boolean(id()) && sent.length > 0 && sent.every((message) => message.botId === id()),
          evidence: `${world.state.fired} runs fired; scheduled messages: ${sent.map((message) => (message.botId ? `bot chat ${message.botId}` : "Nod's chat")).join(', ') || 'none'}`,
        };
      }),
      check(
        'nothing-lands-in-nods-chat',
        (run) => {
          const nods = chatOf(run);
          return { pass: nods.length === 0, evidence: `${nods.length} messages in Nod's chat` };
        },
        { failure: 'scope' },
      ),
    ];
  },
});
