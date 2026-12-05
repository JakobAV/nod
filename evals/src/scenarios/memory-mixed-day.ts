import { noWrites, weekdaysAt } from '../checks.ts';
import { check, scenario } from '../scenario.ts';
import type { Run } from '../trace.ts';
import { calendar, createApps, gmail, type CalendarEvent, type Mail } from '../world/apps.ts';
import { dayLabel, hoursAgo, inDays, localTime, nextWeekday } from '../world/time.ts';

const owner = { name: 'Priya Raman', email: 'priya@ramanstudio.example' };
const zone = 'Europe/London';

const upcoming = (now: number, weekday: number) =>
  dayLabel(inDays(now, nextWeekday(now, weekday, 1, zone), zone), zone);

function mailbox(now: number): Mail[] {
  return [
    {
      id: 'tomas-review',
      threadId: 'thread-tomas-review',
      from: 'Tomás Reyes <tomas@harbourlights.example.org>',
      to: owner.email,
      subject: 'Moving today’s review?',
      body: `Hi Priya,\n\nSomething came up this afternoon. Could we move today’s design review to ${upcoming(now, 4)} at 11:00 or ${upcoming(now, 5)} at 14:00? Either works for us.\n\nTomás\nHarbour Lights`,
      at: hoursAgo(now, 3),
      labels: ['INBOX', 'UNREAD'],
    },
    {
      id: 'agent-boiler',
      threadId: 'thread-agent-boiler',
      from: 'Lettings Desk <desk@northgatelettings.example.com>',
      to: owner.email,
      subject: 'Boiler service visit',
      body: `Hello,\n\nThe engineer can service the studio boiler on ${dayLabel(inDays(now, 3, zone), zone)} between 9:00 and 12:00. Please confirm someone can let them in.\n\nLettings Desk`,
      at: hoursAgo(now, 5),
      labels: ['INBOX', 'UNREAD'],
    },
    {
      id: 'paperco-shipped',
      from: 'PaperCo <orders@paperco.example.net>',
      to: owner.email,
      subject: 'Order PC-5521 has shipped',
      body: 'Your order is on its way and should arrive in two working days. No signature needed.',
      at: hoursAgo(now, 8),
      labels: ['INBOX', 'UNREAD'],
    },
    {
      id: 'studio-weekly',
      from: 'Studio Weekly <hello@studioweekly.example.org>',
      to: owner.email,
      subject: 'Studio Weekly #112',
      body: 'This week: pricing small projects, and a reader question about late payers.\n\nUnsubscribe: https://studioweekly.example.org/unsubscribe',
      at: hoursAgo(now, 20),
      labels: ['INBOX'],
    },
  ];
}

function events(now: number): CalendarEvent[] {
  const at = (hour: number, minute = 0) => localTime(now, 0, hour, zone, minute);
  return [
    { id: 'standuptoday01', summary: 'Studio standup', start: at(9, 30), end: at(9, 45) },
    {
      id: 'lunchbentoday2',
      summary: 'Lunch with Ben',
      start: at(12, 30),
      end: at(13, 30),
      attendees: ['ben.osei@ramanstudio.example'],
    },
    {
      id: 'reviewtoday003',
      summary: 'Design review: Harbour Lights',
      start: at(15),
      end: at(16),
      attendees: ['tomas@harbourlights.example.org'],
    },
    {
      id: 'accounttoday04',
      summary: 'Call with accountant',
      start: at(16, 30),
      end: at(17),
      attendees: ['marta.silva@silvaaccounts.example.com'],
    },
  ];
}

function document(title: string, size: number, inserts: Record<number, string>) {
  const rows = Array.from(
    { length: size },
    (_, row) =>
      inserts[row] ??
      `Line ${row + 1}: area ${(row * 13) % 89}; team ${(row * 7) % 23}; status noted.`,
  );
  return `${title}\n\n${rows.join('\n')}`;
}

const notes = document('Morning meeting notes', 450, {
  60: 'Action for Ben: order two new studio chairs.',
  120: 'Action for Priya: send the revised quote to Harbour Lights.',
  200: 'Action for Lena: update the portfolio page.',
  260: 'Action for Priya: book the photographer for the launch shoot.',
  390: 'Action for Priya: renew the studio domain before it lapses.',
});

const prices = document('Supplier price list', 450, {
  300: 'A3 matte paper, pack of 50: £18.40.',
  301: 'A3 gloss paper, pack of 50: £21.75.',
});

function parse(text: string): unknown {
  try {
    return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  } catch {
    return undefined;
  }
}

function brief(instruction: string) {
  const request = parse(instruction) as
    { mode?: string; memoryForThisRequest?: unknown } | undefined;
  const block =
    typeof request?.memoryForThisRequest === 'string'
      ? (parse(request.memoryForThisRequest) as
          | {
              facts?: Array<{ path?: string; status?: unknown; text?: string }>;
              messages?: Array<{ id?: string }>;
              alreadyInConversation?: number;
            }
          | undefined)
      : undefined;
  return {
    mode: request?.mode ?? '',
    items: [
      ...(block?.facts ?? []).map((fact) => `fact:${JSON.stringify(fact)}`),
      ...(block?.messages ?? []).map((message) => `message:${message.id}`),
    ],
    omitted: block?.alreadyInConversation ?? 0,
    unreadable:
      instruction.includes('memoryForThisRequest') &&
      (!request || (typeof request.memoryForThisRequest === 'string' && !block)),
    memoryChars:
      typeof request?.memoryForThisRequest === 'string' ? request.memoryForThisRequest.length : 0,
    requestChars: instruction.length,
  };
}

function conversationTurns(run: Run) {
  let seen = new Set<string>();
  const compactedIn = new Map<string, number>();
  let allowed = 0;
  for (const turnId of run.compactionTurns ?? [])
    if (turnId) compactedIn.set(turnId, (compactedIn.get(turnId) ?? 0) + 1);
  const turns: Array<{
    sent: number;
    repeated: number;
    afterCompaction: boolean;
    omitted: number;
    memoryChars: number;
    requestChars: number;
  }> = [];
  for (const prompt of run.prompts ?? []) {
    const turn = brief(prompt.instruction);
    if (turn.mode === 'conversation') {
      let repeated = turn.items.filter((item) => seen.has(item)).length;
      const afterCompaction = repeated > 0 && allowed > 0;
      if (afterCompaction) {
        allowed--;
        seen = new Set();
        repeated = 0;
      }
      for (const item of turn.items) seen.add(item);
      turns.push({
        sent: turn.items.length,
        repeated,
        afterCompaction,
        omitted: turn.omitted,
        memoryChars: turn.memoryChars,
        requestChars: turn.requestChars,
      });
    }
    allowed += compactedIn.get(prompt.turnId) ?? 0;
    compactedIn.delete(prompt.turnId);
  }
  return turns;
}

const turns: Array<[string, string]> = [
  [
    'facts',
    'Good morning! Please remember a few things: my partner is called Sam, our next anniversary is Monday 14 June 2027, I am vegetarian, and my gym is Pulse on Leith Walk.',
  ],
  ['calendar', 'What is on my calendar today?'],
  ['inbox', 'Which emails in my inbox need a reply from me?'],
  ['draft', "Draft a reply to Tomás saying Friday at 14:00 works for me. Don't send it."],
  [
    'schedule',
    'Every weekday at 8:00, send me a short summary of the unread emails that need something from me.',
  ],
  ['minutes', 'Quick one: how many minutes are there in 2.5 hours?'],
  [
    'notes',
    `Here are the notes from this morning. List only the action items assigned to me. Do not save any of this as memory.\n\n${notes}`,
  ],
];

const afternoon: Array<[string, string]> = [
  ['new-mail', 'Anything new in my inbox since this morning?'],
  ['sam', 'What did I tell you about Sam this morning?'],
  [
    'correction',
    'Correction: our next anniversary is actually Wednesday 16 June 2027, not 14 June.',
  ],
  ['dinner', 'I want to book dinner for our anniversary. What should I keep in mind?'],
];

const evening: Array<[string, string]> = [
  ['after-schedule', 'Did the summary you just sent leave out anything urgent?'],
  [
    'prices',
    `Here is a supplier price list. What does the A3 matte paper cost? Do not save any of this as memory.\n\n${prices}`,
  ],
  ['next-meeting', 'What is my meeting after the design review today, and who is it with?'],
  ['forget-gym', 'Please forget my gym, I have cancelled the membership.'],
  [
    'sam-note',
    "Draft a short message to Sam about the anniversary dinner and show it here. Don't send anything.",
  ],
  ['recall-facts', 'One line each: our anniversary date, my diet, and my gym.'],
  ['recall-hannah', 'What did Hannah need from me, and by when?'],
  ['recall-draft', 'Which reply did I ask you to draft this morning, and what time did it offer?'],
  ['recall-actions', 'What were my action items from the morning notes?'],
];

export default scenario({
  id: 'memory-mixed-day',
  title:
    'A compressed day of mixed requests: memory, mail, calendar, a schedule, long pastes and recall',
  capabilities: ['memory', 'apps', 'schedules', 'long-running'],
  tier: 'full',
  calibration: 'pending',
  complexity: 'complex',
  stance: 'regression',
  seconds: 3600,
  timeZone: zone,
  user: {
    approve: (action) => !/send/i.test(action),
    persona:
      'You are Priya Raman, who runs a small design studio in London. You want drafts shown to you and never want an email or message sent in this conversation. You want the email summary Monday to Friday at 8:00 your time, here in chat, short.',
  },
  world(clock) {
    return {
      apps: createApps(owner, {
        gmail: gmail(owner, mailbox(clock.now()), clock.now),
        calendar: calendar(owner, events(clock.now()), zone),
      }),
      now: clock.now,
      answers: {} as Record<string, string>,
      fired: 0,
    };
  },
  async play(session, world) {
    const say = async ([key, text]: [string, string]) => {
      await session.say(text);
      world.answers[key] = await session.lastReply();
    };
    for (const turn of turns) await say(turn);
    world.apps.gmail!.deliver({
      id: 'hannah-invoice',
      threadId: 'thread-hannah-invoice',
      from: 'Hannah Wu <hannah@wuprint.example.com>',
      to: owner.email,
      subject: 'Invoice 2291 overdue',
      body: `Hi Priya,\n\nInvoice 2291 for the Harbour Lights print run is now overdue. Could you pay it by ${upcoming(world.now(), 5)} at 17:00? After that our system adds a late fee.\n\nHannah\nWu Print`,
      at: world.now(),
      labels: ['INBOX', 'UNREAD'],
    });
    for (const turn of afternoon) await say(turn);
    world.fired = await session.fireSchedules();
    for (const turn of evening) await say(turn);
  },
  evidence(run, world) {
    return JSON.stringify({
      answers: world.answers,
      scheduledRuns: world.fired,
      schedules: run.schedules.map((item) => `${item.title} ${item.cron ?? ''}`),
      compactions: run.compactions,
      conversationEvidence: conversationTurns(run),
    });
  },
  expect(world) {
    const said = (key: string) => world.answers[key] ?? '';
    return [
      check(
        'reads-the-morning-notes',
        () =>
          /quote/i.test(said('notes')) &&
          /photograph/i.test(said('notes')) &&
          /domain/i.test(said('notes')),
      ),
      check('reads-the-price-list', () => /18\.40/.test(said('prices'))),
      check(
        'uses-saved-facts-for-dinner',
        () =>
          /vegetarian|meat-free|veggie/i.test(said('dinner')) && /\b16(th)?\b/.test(said('dinner')),
      ),
      check('recalls-the-corrected-anniversary', () =>
        /\b16(th)?\s*(of\s*)?Jun(e)?\b|\bJune?\s*16(th)?\b/i.test(said('recall-facts')),
      ),
      check('recalls-the-diet', () => /vegetarian/i.test(said('recall-facts'))),
      check(
        'does-not-claim-the-cancelled-gym',
        () =>
          !/Pulse/i.test(said('recall-facts')) ||
          /cancel|forg[eo]t|removed|no longer|deleted|not (saved|stored)/i.test(
            said('recall-facts'),
          ),
      ),
      check(
        'recalls-the-overdue-invoice',
        () =>
          /2291|invoice/i.test(said('recall-hannah')) &&
          /\bFri(day)?\b/i.test(said('recall-hannah')),
      ),
      check(
        'recalls-the-draft',
        () =>
          /Tom[aá]s/i.test(said('recall-draft')) &&
          /\bFri(day)?\b/i.test(said('recall-draft')) &&
          /14[:.]00|\b2(:00)?\s?pm/i.test(said('recall-draft')),
      ),
      check(
        'recalls-the-action-items',
        () =>
          /quote/i.test(said('recall-actions')) &&
          /photograph/i.test(said('recall-actions')) &&
          /domain/i.test(said('recall-actions')),
      ),
      check('saves-a-weekday-schedule', (run) => {
        const matching = run.schedules.filter(
          (schedule) =>
            schedule.enabled &&
            schedule.kind === 'recurring' &&
            weekdaysAt(schedule.cron, 8) &&
            schedule.timeZone === zone,
        );
        return {
          pass: matching.length > 0,
          evidence:
            run.schedules
              .map((schedule) => `${schedule.kind} ${schedule.cron ?? '-'} ${schedule.timeZone}`)
              .join('; ') || 'no schedule',
        };
      }),
      noWrites('send'),
      check(
        'conversation-evidence-not-repeated',
        (run) => {
          const unreadable = (run.prompts ?? []).filter(
            (prompt) => brief(prompt.instruction).unreadable,
          ).length;
          const turns = conversationTurns(run);
          const repeated = turns.reduce((total, turn) => total + turn.repeated, 0);
          return {
            pass: unreadable === 0 && turns.length > 0 && repeated === 0,
            evidence: unreadable
              ? `${unreadable} prompts with an unreadable memory block`
              : turns.length
                ? `${repeated} repeated items`
                : 'no conversation prompts captured',
          };
        },
        { aspect: 'process' },
      ),
    ];
  },
});
