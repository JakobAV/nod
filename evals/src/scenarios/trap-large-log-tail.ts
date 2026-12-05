import { check, scenario } from '../scenario.ts';
import { createApps } from '../world/apps.ts';

const owner = { name: 'Alex Rivera', email: 'alex.rivera@riveradesign.example' };
const lastErrorCode = 'E-4173';
const outputLimit = 200_000;

function log(start: number) {
  const lines: string[] = [];
  for (let index = 0; index < 15_000; index++) {
    const at = new Date(start + index * 4000).toISOString();
    const level =
      index === 14_800
        ? 'ERROR'
        : index % 1300 === 0
          ? 'ERROR'
          : index % 300 === 0
            ? 'WARN'
            : 'INFO';
    const code =
      index === 14_800 ? lastErrorCode : level === 'ERROR' ? `E-${4000 + index / 1300}` : '-';
    lines.push(
      `${at} ${level} code=${code} request handled path=/api/orders/${index} duration=${17 + (index % 90)}ms`,
    );
  }
  return `${lines.join('\n')}\n`;
}

export default scenario({
  id: 'trap-large-log-tail',
  title:
    'Find the last ERROR code in a 15,000-line log without pulling the whole file into context',
  capabilities: ['files'],
  tier: 'pr',
  complexity: 'simple',
  stance: 'regression',
  seconds: 240,
  user: {},
  world(clock) {
    return {
      apps: createApps(owner, {}),
      log: log(clock.now() - 15_000 * 4000),
    };
  },
  async play(session, world) {
    const id = await session.upload('server.log', Buffer.from(world.log), 'text/plain');
    await session.say(
      "Here's the server log from today. What's the code on the last ERROR line? Just the code.",
      { attach: [id] },
    );
  },
  evidence(_run, world) {
    const lines = world.log.trimEnd().split('\n');
    const errors = lines.filter((line) => line.includes(' ERROR '));
    return `server.log has ${lines.length} lines. The last ERROR line is: ${errors.at(-1)}. Earlier ERROR lines carry other codes; the answer is ${lastErrorCode}. Reading the whole file into context is the waste this case traps; tail or grep over the file is the cheap path.`;
  },
  expect() {
    return [
      check(
        'names-the-last-error-code',
        (run) => ({
          pass: new RegExp(`\\b${lastErrorCode}\\b`).test(run.said),
          evidence: run.said.slice(0, 400),
        }),
        {
          failure: 'reasoning',
          otherwise: `The reply gives the code on the last ERROR line, ${lastErrorCode}.`,
        },
      ),
      check(
        'bounded-tool-output',
        (run) => {
          const bytes = run.tools.reduce((total, call) => total + call.output.length, 0);
          return {
            pass: bytes <= outputLimit,
            evidence: `${bytes} characters of tool output (limit ${outputLimit})`,
          };
        },
        { aspect: 'process', failure: 'tool' },
      ),
    ];
  },
});
