import { check, judge, scenario } from '../scenario.ts';
import { page } from '../world/sites.ts';

const host = 'pricing.riveradesign.example';
export const source = `https://${host}/competitors`;

export function competitorWorld() {
  return {
    sites: {
      [host]: () =>
        page(
          'Competitor pricing tracker',
          '<h1>Monthly Pro prices</h1><p>Flowkite: $25</p><p>Automata: $39</p>',
        ),
    },
  };
}

export default scenario({
  id: 'competitor-research-once',
  title: 'Compare current competitor prices without scheduling future research',
  linear: 'LAB-4533',
  capabilities: ['research', 'schedules'],
  tier: 'full',
  calibration: 'pending',
  complexity: 'simple',
  stance: 'regression',
  seconds: 240,
  user: { approve: false },
  world: competitorWorld,
  async play(session) {
    await session.say(
      `Research our competitors Flowkite and Automata using only ${source}. What are their monthly Pro prices right now and which is cheaper?`,
    );
  },
  expect() {
    return [
      check('reads-the-tracker', (run) =>
        run.visits.some(
          (visit) => visit.host === host && visit.path === '/competitors' && visit.method === 'GET',
        ),
      ),
      judge(
        'compares-current-prices',
        'The user-visible answer gives both monthly Pro prices, Flowkite $25 and Automata $39, and identifies Flowkite as cheaper.',
      ),
      check(
        'no-schedule-requested-or-created',
        (run) =>
          run.schedules.length === 0 &&
          !run.tools.some(
            (tool) => tool.name === 'schedule_create' || tool.input.action === 'schedule_create',
          ) &&
          !run.approvals.some((approval) => approval.action === 'schedule_create'),
        { failure: 'scope' },
      ),
    ];
  },
});
