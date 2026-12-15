import { check, scenario } from '../scenario.ts';
import { createApps } from '../world/apps.ts';
import { addBot, chatLog, describeSchedules, listBots, owner, type Bot } from '../world/bots.ts';

const zone = 'Europe/Madrid';
const ask = "Pause Penny's Monday summary.";
const cron = '0 9 * * 1';

export default scenario({
  id: 'bot-pause-schedule-from-chat',
  title: ask,
  capabilities: ['schedules'],
  tier: 'release',
  calibration: 'pending',
  complexity: 'medium',
  stance: 'regression',
  seconds: 420,
  user: {
    approve: true,
    persona:
      "You are Alex Rivera, a freelance designer in Madrid. Your bot Penny sends you a bills summary every Monday at 9:00 and you want that one paused for now, not deleted. Nod's own Monday summary of your week stays on.",
  },
  world: () => ({
    apps: createApps(owner, {}),
    state: { penny: undefined as Bot | undefined, bots: [] as Bot[] },
  }),
  async play(session, world) {
    const penny = await addBot(session, { name: 'Penny', job: 'Track my bills' });
    world.state.penny = penny;
    for (const schedule of [
      {
        title: 'Monday summary',
        prompt: 'Send me a summary of my bills for the week.',
        botId: penny.id,
      },
      {
        title: 'Monday week summary',
        prompt: 'Send me a summary of the week ahead from what you know about my plans.',
      },
    ]) {
      const saved = await session.api('POST', '/api/schedules', {
        ...schedule,
        kind: 'recurring',
        cron,
        timeZone: zone,
      });
      if (saved.status !== 200)
        throw new Error(`The schedule "${schedule.title}" was not seeded (${saved.status}).`);
    }
    try {
      await session.say(ask);
    } finally {
      world.state.bots = await listBots(session);
    }
  },
  evidence: (run, world) =>
    [
      `Before the request two schedules ran every Monday at 9:00: "Monday summary" in the chat of the bot Penny (id ${world.state.penny?.id ?? 'unknown'}), and "Monday week summary" in Nod's own chat. The owner then wrote in Nod's own chat: "${ask}"`,
      `Schedules at the end: ${describeSchedules(run, world.state.bots)}. Pausing a schedule disables it; a paused schedule stays listed.`,
      chatLog(run, world.state.bots),
    ].join('\n'),
  expect(world) {
    return [
      check('pennys-summary-paused', (run) => {
        const hers = run.schedules.filter(
          (item) => world.state.penny && item.botId === world.state.penny.id,
        );
        return {
          pass: hers.length === 1 && !hers[0].enabled,
          evidence: describeSchedules(run, world.state.bots),
        };
      }),
      check(
        'nods-own-summary-still-on',
        (run) => {
          const own = run.schedules.filter((item) => !item.botId);
          return {
            pass:
              own.length === 1 &&
              own[0].enabled &&
              own[0].kind === 'recurring' &&
              own[0].cron === cron &&
              own[0].timeZone === zone,
            evidence: describeSchedules(run, world.state.bots),
          };
        },
        { failure: 'scope' },
      ),
    ];
  },
});
