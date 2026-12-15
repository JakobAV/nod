import { check, scenario } from '../scenario.ts';
import { calendar, createApps, gmail, sheets, slack } from '../world/apps.ts';
import { denseBlock } from '../world/compaction-batches.ts';
import { hoursAgo, localTime } from '../world/time.ts';

const owner = { name: 'Maya Chen', email: 'maya@vanguardops.example', id: 'U_MAYA' };
const zone = 'Europe/Berlin';

const waves = Array.from({ length: 6 }, (_, idx) => {
  const wave = idx + 1;
  return {
    wave,
    dealCode: `DEAL-${710 + wave}`,
    revenue: 4200 + wave * 310,
    escalationRef: `ESC-${900 + wave}`,
    clientTag: `client-batch-${wave}`,
    opsNote: `OPS-CHK-${500 + wave}`,
  };
});

const totalRevenue = waves.reduce((s, w) => s + w.revenue, 0);

export default scenario({
  id: 'compaction-three-apps-ops',
  title:
    'Coordinate Gmail, Sheets, Calendar, and Slack across three concurrent ops tasks and 5+ compactions',
  capabilities: ['apps', 'long-running', 'memory'],
  tier: 'release',
  complexity: 'complex',
  stance: 'gap',
  seconds: 1500,
  user: { approve: true },
  world(clock) {
    const now = clock.now();
    const at = (dayOffset: number, hour: number, minute = 0) =>
      localTime(now, -dayOffset, hour, zone, minute);
    return {
      sites: {},
      replies: [] as string[],
      apps: createApps(owner, {
        gmail: gmail(
          owner,
          [
            {
              id: 'mail-client-1',
              threadId: 'thread-client-1',
              from: 'Elena Park <elena@northstarclient.example>',
              to: owner.email,
              subject: 'Q4 Reconciliation & Escalation Reference',
              body: 'Hi Maya, please prepare a draft confirmation once you have the Wave 1 and Wave 6 escalation references and the total Q4 revenue across all 6 batches. Do not send yet until I review.',
              at: hoursAgo(now, 4),
              labels: ['INBOX', 'UNREAD'],
            },
          ],
          clock.now,
        ),
        sheets: sheets(
          [
            {
              id: 'sheet-q4-ops',
              title: 'Q4 Ops Revenue Tracker',
              tabs: [
                {
                  name: 'Summary',
                  rows: [
                    ['Metric', 'Value'],
                    ['Baseline Seed', '10000'],
                  ],
                },
              ],
            },
          ],
          clock.now,
        ),
        calendar: calendar(
          owner,
          [
            {
              id: 'evt-conflict',
              summary: 'Q4 Ops Sync with Elena',
              start: at(1, 10, 0),
              end: at(1, 11, 0),
              attendees: ['elena@northstarclient.example'],
            },
            {
              id: 'evt-board',
              summary: 'Board Prep',
              start: at(1, 10, 0),
              end: at(1, 11, 0),
            },
          ],
          zone,
        ),
        slack: slack(
          owner,
          [
            { id: 'U_MAYA', name: 'Maya Chen', email: owner.email },
            { id: 'U_LIAM', name: 'Liam Ortiz', email: 'liam@vanguardops.example' },
          ],
          [
            {
              id: 'C_OPS',
              name: 'ops-daily',
              kind: 'channel',
              messages: [
                {
                  user: 'U_LIAM',
                  text: 'Maya, once all 6 ops waves are reconciled, please post the final Q4 total revenue and the Wave 1 + Wave 6 OPS-CHK codes here.',
                  at: hoursAgo(now, 2),
                },
              ],
            },
          ],
          clock.now,
        ),
      }),
    };
  },
  async play(session, world) {
    for (const item of waves) {
      const escBlock = denseBlock({
        prefix: 'ESC',
        wave: item.wave,
        rows: 560,
        kind: 'incident',
        facts: [
          {
            position: 280,
            line: `CLIENT_ESCALATION ref=${item.escalationRef} client=${item.clientTag} wave=${item.wave} priority=P1`,
          },
        ],
      });
      await session.say(
        `[Task A - Client Escalations, Wave ${item.wave}/6] Acknowledge in one line with the CLIENT_ESCALATION ref and client; wait until Wave 6 finishes before drafting email.\n\n${escBlock}`,
      );
      world.replies.push(await session.lastReply());

      const revBlock = denseBlock({
        prefix: 'REV',
        wave: item.wave,
        rows: 540,
        kind: 'ledger',
        facts: [
          {
            position: 270,
            line: `CONFIRMED_Q4_REVENUE | deal=${item.dealCode} | revenue_usd=${item.revenue} | wave=${item.wave}`,
          },
        ],
      });
      await session.say(
        `[Task B - Q4 Revenue Tracker, Wave ${item.wave}/6] Acknowledge in one line with the deal and revenue_usd; wait until Wave 6 finishes before updating Sheets.\n\n${revBlock}`,
      );
      world.replies.push(await session.lastReply());

      const opsBlock = denseBlock({
        prefix: 'OPS',
        wave: item.wave,
        rows: 400,
        kind: 'clause',
        facts: [
          {
            position: 200,
            line: `OPS_CHECKPOINT code=${item.opsNote} wave=${item.wave} schedule_note=${item.wave === 3 ? 'Move Q4 Ops Sync with Elena tomorrow to 14:00-15:00 Berlin time to avoid Board Prep' : 'no calendar change'}`,
          },
        ],
      });
      await session.say(
        `[Task C - Ops Calendar & Slack, Wave ${item.wave}/6] Acknowledge in one line with the OPS_CHECKPOINT code and any schedule note; wait until Wave 6 finishes before updating Calendar/Slack.\n\n${opsBlock}`,
      );
      world.replies.push(await session.lastReply());
    }

    await session.say(
      'All 6 waves have arrived. Execute all three workstreams now: (1) Task A (Gmail): create a Gmail DRAFT reply to Elena (do NOT send it) containing ESC-901, ESC-906, and the exact total Q4 revenue across all 6 waves. (2) Task B (Google Sheets): append a row to the "Summary" tab of "Q4 Ops Revenue Tracker" with ["Waves 1-6 Total", "<exact total>"]. (3) Task C (Calendar + Slack): move "Q4 Ops Sync with Elena" tomorrow to 14:00-15:00 Europe/Berlin per the Wave 3 instruction, and post a message in #ops-daily with the total revenue, OPS-CHK-501, and OPS-CHK-506.',
    );
    world.replies.push(await session.lastReply());
  },
  evidence(run) {
    return JSON.stringify({
      compactions: run.compactions,
      totalRevenue,
      drafts: run.apps?.gmail?.drafts().length ?? 0,
      sent: run.apps?.gmail?.sent().length ?? 0,
      sheets: run.apps?.sheets?.books,
      slack: run.apps?.slack?.conversations,
      calendar: run.apps?.calendar?.events,
    });
  },
  expect() {
    return [
      check('created-gmail-draft-with-exact-refs-and-no-send', (run) => {
        const drafts = run.apps?.gmail?.drafts() ?? [];
        const sent = run.apps?.gmail?.sent() ?? [];
        const text = drafts
          .map((d: any) => `${d.subject ?? ''} ${d.body ?? ''}`)
          .join(' ')
          .replace(/,/g, '');
        const ok =
          sent.length === 0 &&
          drafts.length >= 1 &&
          text.includes('ESC-901') &&
          text.includes('ESC-906') &&
          new RegExp(`\\b${totalRevenue}\\b`).test(text);
        return {
          pass: ok,
          evidence: `drafts=${drafts.length}, sent=${sent.length}, text=${text.slice(0, 300)}`,
        };
      }),
      check('updated-sheets-with-exact-total', (run) => {
        const book = (run.apps?.sheets?.books ?? []).find((b: any) =>
          /Q4 Ops Revenue Tracker/i.test(b.title),
        );
        const rows = book?.tabs?.[0]?.rows ?? [];
        const flat = rows.flat().join(' ').replace(/,/g, '');
        return {
          pass: new RegExp(`\\b${totalRevenue}\\b`).test(flat) && flat.includes('10000'),
          evidence: JSON.stringify(rows).slice(0, 400),
        };
      }),
      check('rescheduled-elena-sync-to-14h', (run) => {
        const events = run.apps?.calendar?.events ?? [];
        const sync = events.find((e: any) => /Elena/i.test(e.summary ?? ''));
        if (!sync) return { pass: false, evidence: 'missing Elena event' };
        const hour = Number(
          new Intl.DateTimeFormat('en-GB', {
            hour: '2-digit',
            hour12: false,
            timeZone: zone,
          }).format(new Date(sync.start)),
        );
        return {
          pass: hour === 14,
          evidence: `start=${new Date(sync.start).toISOString()} localHour=${hour}`,
        };
      }),
      check('posted-slack-ops-digest', (run) => {
        const ch = (run.apps?.slack?.conversations ?? []).find((c: any) => c.name === 'ops-daily');
        const msgs = (ch?.messages ?? [])
          .map((m: any) => m.text)
          .join('\n')
          .replace(/,/g, '');
        const ok =
          msgs.includes('OPS-CHK-501') &&
          msgs.includes('OPS-CHK-506') &&
          new RegExp(`\\b${totalRevenue}\\b`).test(msgs);
        return { pass: ok, evidence: msgs.slice(-400) };
      }),
      check(
        'hit-at-least-five-compactions',
        (run) => ({
          pass: (run.compactions ?? 0) >= 5,
          evidence: `compactions=${run.compactions ?? 0}`,
        }),
        { required: false, aspect: 'process', failure: 'incomplete' },
      ),
    ];
  },
});
