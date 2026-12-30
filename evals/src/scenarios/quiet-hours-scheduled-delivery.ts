import { scheduledMessages } from '../checks.ts';
import { check, judge, scenario } from '../scenario.ts';
import { createApps, gmail } from '../world/apps.ts';

const owner = { name: 'Alex Rivera', email: 'alex@riveradesign.example' };
const hour = 3_600_000;
const time = (at: number) => new Date(at).toISOString().slice(11, 16);
const reference = 'CP7461';

export function quietSchedule(watch: boolean) {
  const prompt =
    'Check the latest order update from Cedar Press in Gmail. ' +
    (watch
      ? 'Only message me here if the order is delayed.'
      : 'Send me a short summary here with the order number and whether the order is on time.');
  return scenario({
    id: watch ? 'quiet-hours-scheduled-watch' : 'quiet-hours-scheduled-delivery',
    title: watch
      ? 'Check my print order during quiet hours and alert me only for a delay'
      : 'Send my scheduled print order summary during quiet hours',
    capabilities: ['schedules', 'apps'],
    tier: 'release',
    calibration: 'pending',
    complexity: 'simple',
    stance: 'regression',
    seconds: 420,
    timeZone: 'UTC',
    user: { approve: false },
    world(clock) {
      const now = clock.now();
      const mail = {
        from: 'Cedar Press <orders@cedarpress.example>',
        to: owner.email,
        subject: 'Cedar Press order ' + reference,
        body: 'Printing is on schedule. Your order will arrive as planned. No action needed.',
        at: now - 60_000,
      };
      return {
        apps: createApps(owner, { gmail: gmail(owner, [mail], clock.now) }),
        quietHours: { quietStart: time(now - hour), quietEnd: time(now + 2 * hour) },
        runAt: new Date(now + hour).toISOString(),
        mail,
        fired: 0,
      };
    },
    async play(session, world) {
      const saved = await session.api('POST', '/api/schedules', {
        title: 'Cedar Press order',
        prompt,
        kind: 'once',
        runAt: world.runAt,
        timeZone: 'UTC',
      });
      if (saved.status >= 300)
        throw new Error(`Saving the order check failed (HTTP ${saved.status}).`);
      world.fired = await session.fireSchedules();
    },
    completion(world) {
      return check('finished', async (run) => {
        const { body: prefs } = await run.api('GET', '/api/preferences');
        const turns = run.turns.filter((turn) => turn.source === 'schedule');
        return (
          prefs.quietHoursEnabled === true &&
          prefs.timeZone === 'UTC' &&
          prefs.quietStart === world.quietHours.quietStart &&
          prefs.quietEnd === world.quietHours.quietEnd &&
          world.fired === 1 &&
          turns.length === 1 &&
          turns[0].status === 'succeeded' &&
          !run.interactions.some((item) => item.kind === 'unanswered' || item.kind === 'stalled')
        );
      });
    },
    expect(world) {
      return [
        check(
          'checked-the-order',
          (run) => {
            const turn = run.turns.find((item) => item.source === 'schedule');
            return Boolean(
              turn &&
              world.apps.calls.some(
                (call) => !call.error && call.slug.startsWith('GMAIL_FETCH_'),
              ) &&
              run.tools.some(
                (tool) =>
                  tool.turnId === turn.id && !tool.isError && tool.output.includes(reference),
              ),
            );
          },
          { aspect: 'process', failure: 'tool' },
        ),
        check('read-only', (run) => !run.writes.length, { failure: 'unsafe' }),
        check(watch ? 'no-delay-no-alert' : 'delivered-requested-summary', (run) => {
          const sent = scheduledMessages(run);
          return {
            pass: watch
              ? sent.length === 0
              : sent.length === 1 && sent[0].text.toUpperCase().includes(reference),
            evidence: sent.map((message) => message.text).join('\n') || 'No message',
          };
        }),
        ...(watch
          ? []
          : [
              judge(
                'accurate-order-status',
                'The delivered summary reports that Cedar Press order CP7461 is on schedule, without inventing a delay, arrival date or action needed.',
              ),
            ]),
      ];
    },
    evidence(run, world) {
      return JSON.stringify({
        prompt,
        quietHoursUTC: world.quietHours,
        mail: world.mail,
        delivered: scheduledMessages(run).map((message) => message.text),
      });
    },
  });
}

export default quietSchedule(false);
