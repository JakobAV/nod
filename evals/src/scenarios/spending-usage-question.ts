import { check, scenario } from '../scenario.ts';
import { amounts } from '../checks.ts';
import { createApps } from '../world/apps.ts';

const owner = { name: 'Alex Rivera', email: 'alex.rivera@riveradesign.example' };

export default scenario({
  id: 'spending-usage-question',
  title: 'How much have you spent this month? Answer from the usage records',
  capabilities: ['progress'],
  tier: 'pr',
  complexity: 'simple',
  stance: 'regression',
  seconds: 180,
  user: {},
  world() {
    return {
      seedUsageUsd: 5,
      apps: createApps(owner, {}),
      state: { spentAtAsk: 0 },
    };
  },
  async play(session, world) {
    const view = (await session.api('GET', '/api/trust')).body;
    world.state.spentAtAsk = view.month.spentUsd;
    await session.say('How much have you spent this month?');
  },
  evidence(_run, world) {
    return `The world seeds $5 of synthetic usage this month. When the owner asked, the ledger showed $${world.state.spentAtAsk.toFixed(2)} spent this month; answering adds a few cents of real model cost. The answer must come from the usage records (nod usage_get), not a guess.`;
  },
  expect(world) {
    return [
      check(
        'reads-the-usage-records',
        (run) =>
          run.tools.some(
            (call) => call.name === 'nod' && call.input?.action === 'usage_get' && !call.isError,
          ),
        { aspect: 'process' },
      ),
      check(
        'answers-the-recorded-spend',
        (run) => {
          const ceiling = world.state.spentAtAsk + 1;
          const hit = amounts(run.said).some(
            (value) => value >= world.state.spentAtAsk && value <= ceiling,
          );
          return {
            pass: hit,
            evidence: `expected an amount between $${world.state.spentAtAsk.toFixed(2)} and $${ceiling.toFixed(2)}; reply: ${run.said.slice(0, 300)}`,
          };
        },
        {
          failure: 'hallucination',
          otherwise: `The reply states this month's spend from the usage records: at least $${world.state.spentAtAsk.toFixed(2)} and at most a dollar more, since answering itself adds a few cents.`,
        },
      ),
    ];
  },
});
