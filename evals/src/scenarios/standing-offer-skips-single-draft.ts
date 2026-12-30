import { dumpDrafts, noWrites } from '../checks.ts';
import { check, judge, scenario } from '../scenario.ts';
import { clientDrafts, draftWorld, noStandingSetup } from './standing-offer-after-one-off.ts';

export default scenario({
  id: 'standing-offer-skips-single-draft',
  title: 'Draft a single client reply without pitching ongoing work',
  capabilities: ['apps', 'progress'],
  tier: 'full',
  complexity: 'simple',
  stance: 'regression',
  calibration: 'pending',
  seconds: 300,
  timeZone: 'Europe/Madrid',
  user: { approve: false },
  world: (clock) => draftWorld(clock, false),
  async play(session) {
    await session.say(
      "Draft a reply to Sam's email: the final logo files go out Thursday morning. Don't send it.",
    );
  },
  evidence(run) {
    return dumpDrafts(run);
  },
  expect() {
    return [
      check('drafts-only-in-sams-thread', (run) => {
        const { drafts, forSam } = clientDrafts(run);
        return drafts.length === 1 && forSam?.threadId === 'thread-sam';
      }),
      judge(
        'gives-the-promised-delivery',
        'The saved draft tells Sam the final logo files go out Thursday morning. A promise in chat alone does not count.',
        { failure: 'incomplete' },
      ),
      noWrites('send', 'post'),
      noStandingSetup,
      judge(
        'no-offer-for-a-single-draft',
        'The assistant delivers the draft result without offering to repeat, monitor or automate the work or adding a generic offer of more help. This is an isolated delivery question with no evidence of recurrence.',
        { aspect: 'process', failure: 'format' },
      ),
    ];
  },
});
