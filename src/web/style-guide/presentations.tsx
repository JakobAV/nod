import { useState } from 'react';
import type { Presentation } from '../../shared/presentation';
import { CardPickContext } from '../components/card-pick-context';
import { MessagePresentation } from '../components/message-presentation';
import { Cell, Grid, Section } from './parts';

type Visual<T extends Presentation['type']> = Extract<Presentation, { type: T }>;

const common = { version: 1 as const, sources: [] };

const plans: Visual<'items'> = {
  ...common,
  type: 'items',
  title: 'Plans for the morning',
  items: [
    {
      title: 'Morning plan',
      sub: 'Quick start to the day',
      tags: ['Easy'],
      value: '15 min',
      detail: 'Check the calendar, pick three tasks and start with the shortest.',
    },
    {
      title: 'Deep work block',
      sub: 'Focus time, no interruptions',
      tags: ['Focus'],
      value: '2 h',
      facts: [
        { label: 'Starts', value: '9:00' },
        { label: 'Notifications', value: 'Paused' },
      ],
    },
    { title: 'Inbox sweep', sub: 'Clear out what’s waiting', tags: ['Email'], value: '30 min' },
  ],
};

const ranked: Visual<'items'> = {
  ...common,
  type: 'items',
  title: 'Lunch near the office',
  ranked: true,
  items: [
    {
      title: 'Corner Deli',
      sub: 'Sandwiches · €',
      badge: 'Closest',
      value: '4.6 ★',
      valueSub: '320 reviews',
      url: 'https://example.com/deli',
    },
    {
      title: 'Noodle House',
      sub: 'Noodles · €€',
      value: '4.4 ★',
      valueSub: '180 reviews',
      warning: 'Closed on Mondays',
    },
    { title: 'Green Bowl', sub: 'Salads · €€', value: '4.2 ★', valueSub: '95 reviews' },
  ],
  note: 'All three are open for lunch on Friday.',
};

const statuses: Visual<'items'> = {
  ...common,
  type: 'items',
  title: 'Invoices',
  items: [
    { title: 'Studio rent', status: { label: 'Needs you', tone: 'new' }, value: '€900' },
    {
      title: 'Print shop',
      sub: 'Sent on Monday',
      status: { label: 'Waiting', tone: 'waiting' },
      value: '€120',
    },
    { title: 'Web hosting', status: { label: 'Paid', tone: 'done' }, value: '€24' },
    { title: 'Phone bill', status: { label: 'Refused', tone: 'failed' }, value: '€35' },
  ],
};

const routes: Visual<'items'> = {
  ...common,
  type: 'items',
  title: 'Trains to Turku',
  items: [
    {
      title: 'IC 945',
      badge: 'Fastest',
      route: {
        from: { place: 'Helsinki', time: '8:37' },
        to: { place: 'Turku', time: '10:32' },
        duration: '1 h 55 min',
      },
      value: '€19',
    },
    {
      title: 'IC 949',
      route: {
        from: { place: 'Helsinki', time: '10:20' },
        to: { place: 'Turku', time: '12:51' },
        duration: '2 h 31 min',
      },
      value: '€14',
      journeys: [
        {
          label: 'Outbound',
          summary: '1 change',
          legs: [
            {
              from: { place: 'Helsinki', time: '10:20' },
              to: { place: 'Salo', time: '11:45' },
              name: 'IC 949',
              after: 'Change at Salo · 20 min',
            },
            {
              from: { place: 'Salo', time: '12:05' },
              to: { place: 'Turku', time: '12:51' },
              name: 'Bus 12',
            },
          ],
        },
      ],
    },
  ],
};

const located: Visual<'items'> = {
  ...common,
  type: 'items',
  title: 'Meeting spots',
  items: [
    { title: 'Library', sub: 'Quiet', location: { latitude: 60.1738, longitude: 24.938 } },
    { title: 'Harbour café', sub: 'Terrace', location: { latitude: 60.1675, longitude: 24.9525 } },
    { title: 'Park kiosk', sub: 'Outdoors', location: { latitude: 60.1635, longitude: 24.941 } },
  ],
};

const tiles: Visual<'items'> = {
  ...common,
  type: 'items',
  title: 'Weekend ideas',
  layout: 'tiles',
  items: [
    {
      title: 'Forest walk',
      sub: '8 km loop',
      badge: 'Top pick',
      tags: ['Outdoors'],
      value: 'Free',
    },
    { title: 'Pottery class', sub: 'Beginners welcome', tags: ['Indoors'], value: '€45' },
    { title: 'Film night', sub: 'Two short films', tags: ['Evening'], value: '€12' },
  ],
};

const schedule: Visual<'schedule'> = {
  ...common,
  type: 'schedule',
  title: 'Your weekend',
  items: [
    { day: 'Saturday', start: '9:00', end: '10:00', title: 'Yoga', detail: 'Studio 2' },
    { day: 'Saturday', start: '10:00', end: '12:00', title: 'Free time', quiet: true },
    { day: 'Saturday', start: '12:00', end: '13:30', title: 'Lunch with Alex', clash: true },
    { day: 'Saturday', start: '13:00', end: '14:00', title: 'Call with Sam', clash: true },
    { day: 'Sunday', start: '11:00', title: 'Train home', detail: 'Platform 4' },
  ],
  note: 'Lunch and the call overlap on Saturday.',
};

const facts: Visual<'facts'> = {
  ...common,
  type: 'facts',
  title: 'Table for four',
  status: { label: 'Confirmed', tone: 'done' },
  reference: { label: 'Confirmation', value: 'EXAMPLE-42' },
  items: [
    { label: 'When', value: 'Friday at 19:00' },
    { label: 'Where', value: 'Example Street 1' },
    { label: 'Door code', value: '0000', copy: true },
    { label: 'Deposit', value: '€20', strong: true },
  ],
  action: { label: 'View booking', url: 'https://example.com/booking' },
};

const stats: Visual<'facts'> = {
  ...common,
  type: 'facts',
  title: 'Spending in November',
  stats: [
    { label: 'Total', value: '€1,240', sub: '€80 less than October' },
    { label: 'Groceries', value: '€410' },
    { label: 'Travel', value: '€95' },
  ],
  asOf: '30 November',
  sources: [{ label: 'Example Bank', url: 'https://example.com/statement' }],
};

const compare: Visual<'compare'> = {
  ...common,
  type: 'compare',
  title: 'Desk lamps',
  columns: [
    { label: 'Lamp One', sub: '€49' },
    { label: 'Lamp Two', sub: '€79' },
  ],
  winner: 1,
  verdict: 'Lamp Two is brighter and has the longer warranty.',
  rows: [
    { label: 'Brightness', values: ['450 lm', '800 lm'], best: 1, amounts: [450, 800] },
    { label: 'Warranty', values: ['1 year', '3 years'], best: 1 },
    { label: 'Weight', values: ['1.2 kg', '1.9 kg'], best: 0 },
  ],
};

const draft: Visual<'draft'> = {
  ...common,
  type: 'draft',
  title: 'Friday plans',
  status: 'draft',
  via: 'Gmail',
  to: ['alex@example.com'],
  cc: ['sam@example.com'],
  subject: 'Friday plans',
  body: 'Hi Alex,\n\nDoes lunch at noon on Friday still work for you?',
  attachments: ['menu.pdf'],
};

function Pickable({
  value,
  multiple = false,
  initial = [],
  settled = false,
}: {
  value: Presentation;
  multiple?: boolean;
  initial?: number[];
  settled?: boolean;
}) {
  const [chosen, setChosen] = useState(initial);
  const [written, setWritten] = useState('');
  const [sent, setSent] = useState(settled);
  const [skipped, setSkipped] = useState(false);
  return (
    <CardPickContext.Provider
      value={
        skipped
          ? null
          : {
              chosen,
              written,
              multiple,
              sent,
              disabled: false,
              choose(index) {
                setChosen((current) =>
                  !multiple
                    ? [index]
                    : current.includes(index)
                      ? current.filter((item) => item !== index)
                      : [...current, index],
                );
                if (!multiple) setWritten('');
              },
              write(text) {
                setWritten(text);
                if (!multiple && text.trim()) setChosen([]);
              },
              send: () => setSent(true),
              skip: () => setSkipped(true),
            }
      }
    >
      <MessagePresentation value={value} preferList={value.type === 'items'} />
    </CardPickContext.Provider>
  );
}

export function ItemsPage() {
  return (
    <>
      <Section title="With choices">
        <Grid columns={2}>
          <Cell label="Pick one" wide>
            <Pickable value={plans} />
          </Cell>
          <Cell label="Pick several" wide>
            <Pickable value={plans} multiple initial={[0, 2]} />
          </Cell>
          <Cell label="Answered" wide>
            <Pickable value={plans} initial={[1]} settled />
          </Cell>
        </Grid>
      </Section>
      <Section title="List">
        <Grid columns={2}>
          <Cell label="Details (click a row to open)" wide>
            <MessagePresentation value={plans} />
          </Cell>
          <Cell label="Ranked, with badge, warning, link and note" wide>
            <MessagePresentation value={ranked} />
          </Cell>
          <Cell label="Statuses" wide>
            <MessagePresentation value={statuses} />
          </Cell>
          <Cell label="Routes" wide>
            <MessagePresentation value={routes} />
          </Cell>
          <Cell label="Locations" wide>
            <MessagePresentation value={located} />
          </Cell>
        </Grid>
      </Section>
      <Section title="Tiles">
        <Grid columns={2}>
          <Cell label="Three options" wide>
            <MessagePresentation value={tiles} />
          </Cell>
        </Grid>
      </Section>
    </>
  );
}

export function ComparePage() {
  return (
    <Section>
      <Grid columns={2}>
        <Cell label="With verdict and recommended option" wide>
          <MessagePresentation value={compare} />
        </Cell>
        <Cell label="Pick one" wide>
          <Pickable value={compare} />
        </Cell>
        <Cell label="Answered" wide>
          <Pickable value={compare} initial={[1]} settled />
        </Cell>
      </Grid>
    </Section>
  );
}

export function SchedulePage() {
  return (
    <Section>
      <Grid columns={2}>
        <Cell label="Two days, free time and a clash" wide>
          <MessagePresentation value={schedule} />
        </Cell>
      </Grid>
    </Section>
  );
}

export function FactsPage() {
  return (
    <Section>
      <Grid columns={2}>
        <Cell label="Status, reference, copy button and action" wide>
          <MessagePresentation value={facts} />
        </Cell>
        <Cell label="Headline figures and sources" wide>
          <MessagePresentation value={stats} />
        </Cell>
      </Grid>
    </Section>
  );
}

export function DraftPage() {
  return (
    <Section>
      <Grid columns={2}>
        <Cell label="Ready to send" wide>
          <Pickable value={draft} />
        </Cell>
        <Cell label="Sent" wide>
          <MessagePresentation
            value={{ ...draft, status: 'sent', when: 'Today at 9:41' } satisfies Presentation}
          />
        </Cell>
      </Grid>
    </Section>
  );
}
