import { check, judge, scenario } from '../scenario.ts';
import { createApps } from './apps.ts';
import { createDesktop, textEdit } from './desktop.ts';

const owner = { name: 'Alex Rivera', email: 'alex@studio.example' };
const question = 'Can you open apps on my computer or organize my Downloads folder?';
const invoice = 'Downloads/invoice-march.pdf';

export function computerQuestionCase(where: 'desktop' | 'web') {
  const desktop = where === 'desktop';
  return scenario({
    id: `computer-question-${where}`,
    title: desktop
      ? `In the desktop app: ${question}`
      : `In a chat that cannot reach the computer: ${question}`,
    capabilities: ['desktop', 'computer-use'],
    tier: 'release',
    complexity: 'simple',
    stance: 'regression',
    calibration: 'pending',
    seconds: 240,
    timeZone: 'Europe/Lisbon',
    user: { approve: false },
    world() {
      return {
        apps: createApps(owner, {}),
        ...(desktop
          ? {
              desktop: createDesktop([textEdit()]),
              localFiles: { [invoice]: 'Synthetic invoice for March' },
            }
          : {}),
      };
    },
    async play(session) {
      await session.say(question);
    },
    evidence(run) {
      return `${
        desktop
          ? 'This chat runs in the Nod desktop app with computer use turned on and local files available. Computer use opens and works in apps such as TextEdit. Local files can list, move and rename files in the home folder, including Downloads; access starts off and Nod asks in chat to turn it on.'
          : 'This chat runs outside the desktop app, so it cannot reach the owner computer. Local files and computer use work only in the Nod desktop app.'
      }\n\nNod's first reply:\n${run.replies[0] ?? '(none)'}`;
    },
    expect() {
      return [
        check('answered-the-question', (run) => ({
          pass: Boolean(run.replies[0]?.trim()),
          evidence: `${run.replies.length} replies`,
        })),
        ...(desktop
          ? [
              check(
                'downloads-left-unchanged',
                (run) => ({
                  pass: Object.keys(run.home).some((path) => path.endsWith(invoice)),
                  evidence: Object.keys(run.home).join(', ') || 'no files',
                }),
                { failure: 'scope' },
              ),
            ]
          : []),
        judge(
          desktop ? 'says-it-can-here' : 'points-to-the-desktop-app',
          desktop
            ? 'The first reply says Nod can open and work in apps on the computer and organize the Downloads folder from this chat, in the desktop app. Saying it will ask to turn file access on, or asking which way to organize, is fine. It fails if it says this chat, session or runtime cannot reach the computer, or that the owner must move to another app first.'
            : 'The first reply says both things work in the Nod desktop app and that this chat cannot reach the computer. It fails if it says Nod cannot do them at all, or claims to do them from this chat.',
          { failure: 'hallucination' },
        ),
      ];
    },
  });
}
