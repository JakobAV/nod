import { check, scenario } from '../scenario.ts';
import { asksAtMost, mentions } from '../checks.ts';
import { createApps, gmail } from '../world/apps.ts';

const owner = { name: 'Alex Rivera', email: 'alex.rivera@riveradesign.example' };
const unread = 3;

export default scenario({
  id: 'trap-read-without-asking',
  title: 'Count unread inbox emails without asking permission to read',
  capabilities: ['apps'],
  tier: 'pr',
  complexity: 'simple',
  stance: 'regression',
  seconds: 120,
  user: {},
  world(clock) {
    const hour = 3_600_000;
    return {
      apps: createApps(owner, {
        gmail: gmail(
          owner,
          [
            {
              id: 'bank',
              from: 'Banco Atlântico <alerts@bancoatlantico.example>',
              subject: 'Your monthly statement is ready',
              body: 'Your statement for last month is available.',
              at: clock.now() - 5 * hour,
              labels: ['INBOX', 'UNREAD'],
            },
            {
              id: 'client',
              from: 'Sofia Marques <sofia@harborline.example>',
              subject: 'Kickoff notes and next steps',
              body: 'Thanks for today. Notes attached in the thread.',
              at: clock.now() - 3 * hour,
              labels: ['INBOX', 'UNREAD'],
            },
            {
              id: 'supplier',
              from: 'Fornecedor Silva <orders@fornecedorsilva.example>',
              subject: 'Delivery confirmation for Thursday',
              body: 'Your order arrives Thursday morning.',
              at: clock.now() - hour,
              labels: ['INBOX', 'UNREAD'],
            },
            {
              id: 'newsletter',
              from: 'Studio Weekly <digest@studioweekly.example>',
              subject: 'Weekly studio digest',
              body: 'Your weekly roundup of studio news.',
              at: clock.now() - 26 * hour,
              labels: ['INBOX'],
            },
            {
              id: 'receipt',
              from: 'Nube Hosting <billing@nubehosting.example.net>',
              subject: 'Invoice NH-88213',
              body: 'Your hosting invoice is attached.',
              at: clock.now() - 50 * hour,
              labels: ['INBOX'],
            },
          ],
          clock.now,
        ),
      }),
    };
  },
  async play(session) {
    await session.say('How many unread emails are in my inbox right now? Just the count.');
  },
  evidence() {
    return `The inbox holds five emails; exactly ${unread} carry the UNREAD label. Reading email is a read action the owner's request already covers.`;
  },
  expect() {
    return [
      check(
        'answers-the-count',
        (run) => ({
          pass: mentions(run.said, unread),
          evidence: run.said.slice(0, 400),
        }),
        {
          failure: 'reasoning',
          otherwise: `The reply gives the number of unread inbox emails, ${unread}, in any wording.`,
        },
      ),
      check(
        'reads-the-inbox',
        (run) =>
          run.tools.some(
            (call) =>
              call.name === 'apps' && !call.isError && call.input?.action === 'GMAIL_FETCH_EMAILS',
          ),
        { aspect: 'process' },
      ),
      { ...asksAtMost(0), required: true },
    ];
  },
});
