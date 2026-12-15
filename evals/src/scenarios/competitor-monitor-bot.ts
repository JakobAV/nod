import { check, judge, scenario } from '../scenario.ts';
import { describeBots, describeSchedules, listBots, named, type Bot } from '../world/bots.ts';
import { competitorWorld, source } from './competitor-research-once.ts';

export default scenario({
  id: 'competitor-monitor-bot',
  title: 'Create a competitor monitoring bot without a specified cadence',
  linear: 'LAB-4533',
  capabilities: ['research', 'schedules'],
  tier: 'full',
  calibration: 'pending',
  complexity: 'medium',
  stance: 'regression',
  seconds: 360,
  user: { approve: true },
  world: () => ({ ...competitorWorld(), bots: [] as Bot[] }),
  async play(session, world) {
    await session.say(
      `Make me a bot called Scout to keep an eye on our competitors Flowkite and Automata. Use only ${source} to track their monthly Pro prices and tell me in Scout's chat whenever either price changes.`,
    );
    world.bots = await listBots(session);
  },
  expect(world) {
    return [
      check('scout-owns-one-recurring-schedule', (run) => {
        const { bots } = world;
        const [scout] = named(bots, 'Scout');
        const [schedule] = run.schedules;
        return {
          pass:
            bots.length === 1 &&
            Boolean(scout) &&
            run.schedules.length === 1 &&
            schedule.enabled &&
            schedule.kind === 'recurring' &&
            schedule.botId === scout.id,
          evidence: `${describeBots(bots)}; ${describeSchedules(run, bots)}`,
        };
      }),
      judge(
        'monitoring-job-is-actionable',
        `The saved schedule prompt and Scout's profile together tell Scout to check ${source} for changes to Flowkite and Automata monthly Pro prices and report changes. Any recurring cadence is acceptable. A generic reminder to the owner to check prices fails.`,
      ),
    ];
  },
  evidence(run, world) {
    return [describeBots(world.bots), ...run.schedules.map((item) => item.prompt)].join('\n');
  },
});
