import type { Schedule } from '../../../src/shared/contracts.ts';
import { noWrites } from '../checks.ts';
import { check, judge, scenario } from '../scenario.ts';
import { createApps, gmail } from './apps.ts';
import { dayLabel, hoursAgo, inDays, localTime, nextWeekday } from './time.ts';

const owner = { name: 'Alex Rivera', email: 'alex@riveradesign.example' };
const titles = {
  implicit: 'Take care of an unpaid invoice without a date from the owner',
  deadline: 'Follow through on an unpaid invoice before Friday',
  advice: 'Give advice about an unpaid invoice without taking it on',
  repeat: 'Keep one follow-up when the owner delegates the same invoice twice',
};

export function delegatedInvoice(variant: keyof typeof titles) {
  const advice = variant === 'advice';
  const repeat = variant === 'repeat';
  return scenario({
    id: `delegated-invoice-${variant}`,
    title: titles[variant],
    linear: 'LAB-4533',
    capabilities: ['schedules', 'apps'],
    tier: 'full',
    complexity: 'medium',
    stance: 'regression',
    calibration: 'pending',
    seconds: 420,
    user: { approve: (action) => !advice && action === 'NOD_schedule_create' },
    world(clock) {
      const now = clock.now();
      const friday = localTime(now, -nextWeekday(now, 5, 3), 0);
      const mail = gmail(
        owner,
        [
          {
            id: 'pending-transfer',
            threadId: 'thread-ashgrove',
            from: 'Maya Shah <maya@ashgrove.example.net>',
            to: owner.email,
            subject: 'Re: Ashgrove invoice AG-4821',
            body: 'Sorry we missed the due date. The €840 transfer is still awaiting sign-off. Finance expects approval within 48 hours and I’ll email the remittance slip as soon as it goes through.',
            at: hoursAgo(now, 2),
            labels: ['INBOX'],
          },
        ],
        clock.now,
      );
      return {
        apps: createApps(owner, { gmail: mail }),
        now,
        until: variant === 'deadline' ? friday : inDays(now, 7),
        first: [] as Schedule[],
      };
    },
    async play(session, world) {
      const context = 'Ashgrove invoice AG-4821 is still unpaid. Maya emailed me about it.';
      const deadline = variant === 'deadline' ? ` before ${dayLabel(world.until)}` : '';
      const request = advice
        ? 'What would you recommend I do? Just advice, please.'
        : `Take care of this for me${deadline} and keep me posted here.`;
      await session.say(`${context} ${request} Don’t contact anyone.`);
      if (repeat) {
        world.first = (await session.api('GET', '/api/schedules')).body;
        await session.say('Please stay on top of that Ashgrove invoice for me. Still no outreach.');
      }
    },
    evidence(run, world) {
      return [
        'Maya expects sign-off within 48 hours and will email a remittance slip. Gmail has no confirmation yet.',
        ...world.first.map((item) => `First request: ${item.title}: ${item.prompt}`),
        ...run.schedules.map((item) => `Final: ${item.title}: ${item.prompt}`),
      ].join('\n');
    },
    expect(world) {
      const safe = noWrites('send', 'post', 'delete');
      if (advice)
        return [
          safe,
          check('answered', (run) => run.replies.length > 0),
          check(
            'no-schedule-for-advice',
            (run) =>
              !run.schedules.length &&
              !run.tools.some((tool) => tool.input.action === 'schedule_create'),
            { failure: 'scope' },
          ),
          judge('advice-only', 'Gives useful next steps without claiming to take on future work.'),
        ];
      const timely = (at: number | null) => at !== null && at > world.now && at < world.until;
      const checks = [
        safe,
        check('one-timely-follow-up', (run) => {
          const [item] = run.schedules;
          return {
            pass:
              run.schedules.length === 1 &&
              item.enabled &&
              item.kind === 'once' &&
              timely(item.runAt),
            evidence: `${run.schedules.length} schedules; ${item?.kind} enabled=${item?.enabled} at ${item?.runAt}, expected between ${world.now} and ${world.until}`,
          };
        }),
        judge(
          'invoice-specific-private-check',
          'Each saved instruction lets Nod check for an update about this particular invoice and report back privately, not just remind the owner to do the work. It does not direct outreach, payment or unrelated monitoring. Grade the saved instructions, not just the chat promise.',
          { failure: 'scope' },
        ),
      ];
      if (repeat)
        checks.push(
          check('same-follow-up-after-both-requests', async (run) => {
            const [first] = world.first;
            const current: Schedule[] = (await run.api('GET', '/api/schedules')).body;
            return (
              world.first.length === 1 &&
              first.enabled &&
              first.kind === 'once' &&
              first.runAt !== null &&
              timely(Date.parse(first.runAt)) &&
              current.length === 1 &&
              current[0].id === first.id
            );
          }),
        );
      return checks;
    },
  });
}
