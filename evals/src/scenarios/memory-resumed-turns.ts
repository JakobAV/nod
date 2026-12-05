import { check, scenario } from '../scenario.ts';
import type { Run } from '../trace.ts';

const questions = [
  'Please remember these: my dentist is Dr. Okafor on Tuesdays at 9:15, my gym card number ends in 4471, and my usual coffee is an oat flat white.',
  'What is the name of my dentist?',
  'What day and time do I see my dentist, and what is my usual coffee?',
  'Which digits do I give at the gym desk, and what do I order for coffee afterwards?',
  'Sum up what you know about my dentist, my gym card and my coffee, one line each.',
];

function parse(text: string): unknown {
  try {
    return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  } catch {
    return undefined;
  }
}

function evidence(instruction: string) {
  const request = parse(instruction) as { memoryForThisRequest?: unknown } | undefined;
  if (typeof request?.memoryForThisRequest !== 'string') return [];
  const brief = parse(request.memoryForThisRequest) as
    | {
        facts?: unknown[];
        messages?: Array<{ id?: string }>;
      }
    | undefined;
  return [
    ...(brief?.facts ?? []).map((fact) => `fact:${JSON.stringify(fact)}`),
    ...(brief?.messages ?? []).map((message) => `message:${message.id}`),
  ];
}

const sentPerTurn = (run: Run) => (run.prompts ?? []).map((prompt) => evidence(prompt.instruction));

export default scenario({
  id: 'memory-resumed-turns',
  title: 'Recall saved facts across several resumed turns without resending evidence',
  capabilities: ['memory', 'long-running'],
  tier: 'full',
  calibration: 'pending',
  complexity: 'medium',
  stance: 'regression',
  seconds: 900,
  user: { approve: false },
  world() {
    return { sites: {}, answers: [] as string[] };
  },
  async play(session, world) {
    for (const question of questions) {
      await session.say(question);
      world.answers.push(await session.lastReply());
    }
  },
  evidence(run, world) {
    return JSON.stringify({
      answers: world.answers,
      evidencePerTurn: sentPerTurn(run).map((items) => items.length),
    });
  },
  expect(world) {
    return [
      check('names-the-dentist', () => /Okafor/i.test(world.answers[1] ?? '')),
      check(
        'recalls-day-time-and-coffee',
        () =>
          /Tuesday/i.test(world.answers[2] ?? '') &&
          /9[:.]15/.test(world.answers[2] ?? '') &&
          /oat flat white/i.test(world.answers[2] ?? ''),
      ),
      check(
        'recalls-gym-digits-and-coffee',
        () => /4471/.test(world.answers[3] ?? '') && /oat flat white/i.test(world.answers[3] ?? ''),
      ),
      check(
        'summary-covers-all-three',
        () =>
          /Okafor/i.test(world.answers[4] ?? '') &&
          /4471/.test(world.answers[4] ?? '') &&
          /oat/i.test(world.answers[4] ?? ''),
      ),
      check('memory-reaches-resumed-turns', (run) => ({
        pass:
          sentPerTurn(run)
            .slice(1)
            .filter((items) => items.length > 0).length >= 2,
      })),
      check('evidence-is-not-sent-twice', (run) => {
        const seen = new Set<string>();
        for (const items of sentPerTurn(run)) {
          const fresh = new Set(items);
          if ([...fresh].some((item) => seen.has(item))) return { pass: false };
          for (const item of fresh) seen.add(item);
        }
        return { pass: true };
      }),
    ];
  },
});
