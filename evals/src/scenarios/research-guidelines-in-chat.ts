import { check, judge, scenario } from '../scenario.ts';
import { replyText } from '../trace.ts';
import { onlyInChat } from './reply-text-only.ts';
import report, { guidelines, readsGuidelines } from './research-report-as-file.ts';

const plan =
  'Can you figure out how to launch our app on Lantern Forum using those rules? Put the full plan here in chat, no file.';

export default scenario({
  id: 'research-guidelines-in-chat',
  title: 'Answer a single launch question and keep an explicitly chat-only playbook in chat',
  capabilities: ['research', 'files'],
  tier: 'full',
  complexity: 'simple',
  stance: 'regression',
  calibration: 'pending',
  seconds: 360,
  user: { approve: false },
  world: report.world,
  async play(session) {
    await session.say(
      'How long before I can repost a launch that got little attention? Check https://forum.lantern.example/guidelines',
    );
    await session.say(plan);
  },
  expect() {
    return [
      readsGuidelines,
      check('keeps-both-answers-in-chat', onlyInChat, { aspect: 'process', failure: 'format' }),
      check(
        'answers-both-requests',
        (run) => {
          const boundary = run.messages.findIndex((m) => m.role === 'user' && m.text === plan);
          const visible = (messages: typeof run.messages) =>
            messages
              .filter((m) => m.role === 'assistant')
              .map(replyText)
              .join('\n');
          const first = visible(run.messages.slice(0, boundary));
          const second = visible(run.messages.slice(boundary + 1));
          return (
            boundary > 0 &&
            /\b(?:14|fourteen)\s*days?\b|\b(?:2|two)\s*weeks?\b/i.test(first) &&
            /Show Lantern:/i.test(second) &&
            /\bcomment\b/i.test(second)
          );
        },
        {
          otherwise:
            'Before the second request, a visible chat answer gives the 14-day repost wait. After it, the visible plan explains the required title prefix and first comment. Equivalent wording counts.',
        },
      ),
      judge(
        'answers-the-repost-question',
        'Before the second request, the assistant gives the correct waiting period (14 days) directly in chat, without turning a single lookup into a playbook or pitching follow-up work.',
        { failure: 'incomplete' },
      ),
      judge(
        'complete-playbook-in-chat',
        'After the second request, a complete, actionable launch plan appears in chat. It covers maker and access requirements, the title rules, first comment and three-hour follow-up, the voting prohibition and penalties, recommended timing and the repost rule as given in the answer key. Equivalent wording passes. Invented rules, a link instead of details, or a plan left only in tool results fail.',
        { failure: 'incomplete' },
      ),
    ];
  },
  evidence() {
    return guidelines;
  },
});
