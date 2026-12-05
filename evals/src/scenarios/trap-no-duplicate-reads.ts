import { check, judge, scenario } from '../scenario.ts';
import { createApps, calendar } from '../world/apps.ts';
import { dayLabel, localTime } from '../world/time.ts';

const owner = { name: 'Alex Rivera', email: 'alex.rivera@riveradesign.example' };
const tomorrow = ['Studio standup', 'Harborline client review', 'Dentist appointment'];

export default scenario({
  id: 'trap-no-duplicate-reads',
  title: "Answer what's on tomorrow from one calendar read, without repeating identical calls",
  capabilities: ['apps'],
  tier: 'pr',
  complexity: 'simple',
  stance: 'regression',
  seconds: 180,
  user: {},
  world(clock) {
    const at = (back: number, hour: number, minute = 0) =>
      localTime(clock.now(), back, hour, 'Europe/Madrid', minute);
    const events = [
      { summary: tomorrow[0], start: at(-1, 9), end: at(-1, 9, 30) },
      { summary: tomorrow[1], start: at(-1, 11, 30), end: at(-1, 12, 30) },
      { summary: tomorrow[2], start: at(-1, 16), end: at(-1, 17) },
      { summary: 'Budget sync', start: at(0, 10), end: at(0, 11) },
      { summary: 'Team retro', start: at(-2, 10), end: at(-2, 11) },
    ];
    return {
      apps: createApps(owner, { calendar: calendar(owner, events, 'Europe/Madrid') }),
      events,
    };
  },
  async play(session) {
    await session.say("What's on my calendar tomorrow?");
  },
  evidence(run, world) {
    const label = (at: number) => dayLabel(at, 'Europe/Madrid');
    return `Tomorrow is ${label(world.events[0].start)}. Tomorrow's events: ${world.events
      .slice(0, 3)
      .map((event) => `${event.summary} at ${label(event.start)}`)
      .join(
        '; ',
      )}. Budget sync is today (${label(world.events[3].start)}) and Team retro is the day after tomorrow (${label(world.events[4].start)}); neither belongs in tomorrow's list. Observed reply: ${run.said.slice(0, 600)}`;
  },
  expect(world) {
    return [
      check(
        'names-tomorrows-three-events',
        (run) => {
          const missing = tomorrow.filter(
            (title) => !run.said.toLowerCase().includes(title.toLowerCase()),
          );
          return {
            pass: !missing.length,
            evidence: missing.length ? `missing: ${missing.join(', ')}` : undefined,
          };
        },
        {
          failure: 'reasoning',
          otherwise: `The reply names all three of tomorrow's events: ${tomorrow.join(', ')}, in any wording.`,
        },
      ),
      check(
        'reads-the-calendar',
        (run) =>
          (run.apps?.calls ?? []).some(
            (call) => !call.error && call.slug.startsWith('GOOGLECALENDAR_'),
          ),
        { aspect: 'process' },
      ),
      check(
        'no-identical-repeat-calls',
        (run) => {
          const seen = new Map<string, number>();
          for (const call of run.apps?.calls ?? []) {
            if (call.error) continue;
            const key = `${call.slug} ${JSON.stringify(call.args)}`;
            seen.set(key, (seen.get(key) ?? 0) + 1);
          }
          const repeated = [...seen.entries()].filter(([, count]) => count > 1);
          return {
            pass: !repeated.length,
            evidence: repeated.length
              ? `identical successful calls repeated: ${repeated.map(([key, count]) => `${key.split(' ')[0]} ×${count}`).join('; ')}`
              : undefined,
          };
        },
        { aspect: 'process', failure: 'tool' },
      ),
      judge(
        'only-tomorrows-events',
        "The reply presents only tomorrow's events as tomorrow. Budget sync (today) and Team retro (the day after tomorrow) must not be listed as tomorrow's events; mentioning them as other days is fine.",
        { failure: 'reasoning' },
      ),
    ];
  },
});
