import type { PreviewArtifact, PreviewScript, PreviewStep } from '../script';

export type HeroBot = {
  id: string;
  name: string;
  character: 'drop' | 'planet' | 'pencil' | 'crystal';
  tone: string;
  sub: string;
  steps: PreviewStep[];
};

export const botStory = (bot: HeroBot): PreviewScript => ({ loop: false, steps: bot.steps });

type Line = ['you' | 'work', string] | ['nod', string, PreviewArtifact?] | ['pause', number];

const thread = (chat: string, sub: string, lines: Line[]): PreviewStep[] =>
  lines.flatMap((line): PreviewStep[] => {
    if (line[0] === 'pause') return [{ type: 'pause', ms: line[1] }];
    if (line[0] === 'you')
      return [
        { type: 'send', text: line[1] },
        { type: 'pause', ms: 250 },
      ];
    if (line[0] === 'work')
      return [
        { type: 'work', step: line[1], chat, sub: `${line[1]}…` },
        { type: 'pause', ms: 1000 },
      ];
    return [
      { type: 'reply', text: line[1], chat, sub, artifact: line[2] },
      { type: 'pause', ms: line[2] ? 1300 : 850 },
    ];
  });

export const heroNod: PreviewScript = {
  loop: false,
  steps: [
    {
      type: 'send',
      text: 'Find dental clinics in Lisbon without online booking. I want to pitch our booking widget.',
    },
    { type: 'work', step: 'Searching clinics on the map', chat: 'nod', sub: 'Searching clinics…' },
    { type: 'pause', ms: 1000 },
    { type: 'work', step: 'Checking 41 clinic websites', chat: 'nod', sub: 'Checking websites…' },
    { type: 'pause', ms: 1100 },
    {
      type: 'reply',
      text: '**23** clinics book by phone only, and **9** of them list an email.',
      chat: 'nod',
      sub: 'Found 23 clinics',
      choices: {
        title: 'Want me to draft a pitch for each?',
        options: ['Yes, draft them', 'Not now'],
      },
    },
    { type: 'pause', ms: 700 },
    { type: 'choose', index: 0 },
    { type: 'work', step: 'Drafting 9 emails', chat: 'nod', sub: 'Drafting…' },
    { type: 'pause', ms: 1000 },
    {
      type: 'work',
      step: 'Making a sheet to track the leads',
      chat: 'nod',
      sub: 'Making a lead sheet…',
    },
    { type: 'pause', ms: 850 },
    {
      type: 'reply',
      text: 'Done. **9 drafts** are in your Gmail, each one naming the clinic. Here’s a sheet where we can track who replies.',
      chat: 'nod',
      sub: '9 drafts ready to send',
      artifact: {
        name: 'Lisbon leads',
        meta: 'Spreadsheet · 23 clinics',
        columns: ['Clinic', 'Area', 'Email', 'Status'],
        rows: [
          ['Clínica Sorriso', 'Alfama', 'ola@sorriso.pt', 'Drafted'],
          ['Dentária Baixa', 'Baixa', 'geral@dbaixa.pt', 'Drafted'],
          ['Oral Estrela', 'Estrela', 'info@oralestrela.pt', 'Drafted'],
          ['Clínica Graça', 'Graça', '—', 'Phone'],
          ['Sorrir Belém', 'Belém', 'ola@sorrirbelem.pt', 'Drafted'],
          ['Dental Campo', 'Campo', '—', 'Phone'],
        ],
      },
    },
  ],
};

export const heroBots: HeroBot[] = [
  {
    id: 'inbox',
    name: 'Inbox',
    character: 'drop',
    tone: 'sky',
    sub: 'Ortega Studio always stays',
    steps: thread('inbox', 'Ortega Studio always stays', [
      [
        'you',
        'Your job is to keep my inbox under control. Nothing important should wait more than a day.',
      ],
      ['work', 'Reading two weeks of email'],
      [
        'nod',
        'First pass done: I archived **146** newsletters and receipts. **4** need you, and the oldest is Maria’s invoice question from Tuesday.',
      ],
      [
        'nod',
        'From now on I’ll sort new mail as it arrives, draft replies to clients and ping you when something waits a day. Nothing goes out without your OK.',
      ],
      ['you', 'Great. Never archive anything from Ortega Studio.'],
      ['nod', 'Noted. Ortega Studio always stays in your inbox.'],
    ]),
  },
  {
    id: 'writer',
    name: 'Writer',
    character: 'pencil',
    tone: 'tangerine',
    sub: 'Draft ready: the no-shows story',
    steps: thread('writer', 'Draft ready: the no-shows story', [
      [
        'you',
        'Your job is to make sure we always have something good to post on LinkedIn. Use what we ship and what clients tell us.',
      ],
      ['work', 'Reading this month’s releases and client emails'],
      [
        'nod',
        'I found **3 stories** worth telling. The strongest one is ready as a draft: how Clínica Sorriso cut no-shows by **30%**.',
        {
          kind: 'doc',
          name: 'No-shows post',
          meta: 'LinkedIn draft · 140 words',
          title: 'They stopped losing 1 in 5 appointments',
          lines: [
            'Clínica Sorriso booked everything by phone.',
            'Patients forgot. Chairs sat empty.',
            'Six weeks with online booking and reminders:',
            'no-shows down 30%, two hours a day back.',
          ],
        },
      ],
      [
        'nod',
        'I’ll keep a list of ideas as things happen and bring you the next draft when one is ready. Nothing is posted without your OK.',
      ],
      ['you', 'Love it. Shorter hooks, please.'],
      ['nod', 'Got it. Hooks stay under 10 words from now on.'],
    ]),
  },
  {
    id: 'brief',
    name: 'Brief',
    character: 'planet',
    tone: 'butter',
    sub: 'Next brief tomorrow at 8:00',
    steps: thread('brief', 'Next brief tomorrow at 8:00', [
      ['you', 'Help me start each day knowing what matters.'],
      ['work', 'Reading your calendar, email and Slack'],
      [
        'nod',
        'Here’s today: **3 meetings**, the Acme proposal is due at **17:00**, and Leo is waiting on the Q1 numbers in Slack.',
      ],
      ['nod', 'I’ll send you one like this every weekday at 8:00. Anything to add or leave out?'],
      ['you', 'Skip the muted Slack channels. Add who I’m meeting for the first time.'],
      ['nod', 'Done. Tomorrow’s brief leaves out muted channels and starts with new faces.'],
    ]),
  },
  {
    id: 'reports',
    name: 'Reports',
    character: 'crystal',
    tone: 'iris',
    sub: 'Refunds up 3×: price notice',
    steps: thread('reports', 'Refunds up 3×: price notice', [
      ['you', 'Keep an eye on our sales and tell me when something needs attention.'],
      ['work', 'Reading six months of sales'],
      [
        'nod',
        '**This week so far**\nRevenue **€18,400**, up 6% on your usual week\nNew customers **42**, about normal\nRefunds **14**, up **3×** since Monday, all on the annual plan',
      ],
      [
        'nod',
        'I’ll check every morning and only message you when something moves like the refunds. Want me to find out why?',
      ],
      ['you', 'Yes, please.'],
      ['work', 'Reading the refund notes'],
      [
        'nod',
        '**Why refunds are up**\n**11 of 14** say the price went up without notice\n**2** moved to the monthly plan\n**1** was charged twice\n\nWant a short email to the 11 explaining the change?',
      ],
    ]),
  },
];
