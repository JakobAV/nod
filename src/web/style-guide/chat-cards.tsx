import { useState, type ReactNode } from 'react';
import type { ChannelProvider, PhoneOfferTrigger } from '../../shared/contracts';
import { describeModelFailure, modelFailureAlternative } from '../../shared/model-quota';
import type { Presentation, ScheduleRunPresentation } from '../../shared/presentation';
import { BugReportCard, BugReportNotice } from '../components/bug-report-card';
import { MessagePresentation } from '../components/message-presentation';
import { BrowserHandoff } from '../components/message/browser-handoff';
import { ModelFailureCard } from '../components/model-failure';
import { PhoneOfferCard } from '../components/phone-offer';
import { ScheduleRunTrack } from '../components/schedule-run';
import { SurveyForm } from '../components/survey-card';
import { ApiError } from '../lib/api';
import type { AnalyticsSurvey, AnalyticsSurveyQuestion } from '../lib/analytics';
import { bot, Bubble, Thread } from './chat';
import { Cell, Grid, Section } from './parts';
import { bugSummary, handoffs } from './sample-server';

const uuid = (value: number) => `00000000-0000-4000-8000-${String(value).padStart(12, '0')}`;
const common = { version: 1 as const, sources: [] };

function Examples({
  title,
  examples,
}: {
  title?: string;
  examples: { label: string; card: ReactNode }[];
}) {
  return (
    <Section title={title}>
      <Grid columns={2}>
        {examples.map(({ label, card }) => (
          <Cell key={label} label={label} wide>
            <Thread>{card}</Thread>
          </Cell>
        ))}
      </Grid>
    </Section>
  );
}

const appsVisual: Presentation = {
  ...common,
  type: 'apps',
  title: 'Connect your apps',
  services: ['gmail', 'googlecalendar', 'googledrive'],
};

export function ConnectAppsPage() {
  return (
    <>
      <Examples
        title="ConnectApps"
        examples={[
          {
            label: 'Connected and not connected',
            card: <MessagePresentation value={appsVisual} />,
          },
        ]}
      />
      <Examples
        title="SetupActions"
        examples={[
          {
            label: 'Ready and expired',
            card: (
              <Bubble
                id="setup"
                text={`Connect these so I can plan the week.\n\n[Connect Google Calendar](/apps?connect=${uuid(11)})\n\n[Connect Google Drive](/apps?connect=${uuid(12)})`}
              />
            ),
          },
        ]}
      />
    </>
  );
}

const pass: Presentation = {
  ...common,
  type: 'pass',
  title: 'Trip details for Travel',
  botId: bot.id,
  body: 'Find a hotel in Turku for Monday night. It should be within a five-minute walk of the station and cost less than €120.',
};

export function PassPage() {
  const send = () => Promise.resolve({ botId: bot.id, alreadySent: false });
  return (
    <Examples
      examples={[
        { label: 'Ready to send', card: <MessagePresentation value={pass} onPass={send} /> },
        { label: 'Sent', card: <MessagePresentation value={pass} onPass={send} passed /> },
        {
          label: 'Can’t be sent now',
          card: <MessagePresentation value={pass} onPass={send} passDisabled />,
        },
        {
          label: 'The bot is waiting for an answer (send to see)',
          card: (
            <MessagePresentation
              value={pass}
              onPass={() =>
                Promise.reject(
                  new ApiError(
                    'Travel is waiting for your answer.',
                    409,
                    undefined,
                    undefined,
                    'bot_waiting',
                  ),
                )
              }
            />
          ),
        },
        {
          label: 'Removed bot',
          card: <MessagePresentation value={{ ...pass, botId: uuid(99) }} onPass={send} />,
        },
      ]}
    />
  );
}

function PhoneExample({
  trigger,
  channels,
}: {
  trigger: PhoneOfferTrigger;
  channels: ChannelProvider[];
}) {
  return (
    <PhoneOfferCard offer={{ trigger, channels }} path="chat" viewKey={`style-guide:${trigger}`} />
  );
}

export function PhoneOfferPage() {
  return (
    <Examples
      examples={[
        {
          label: 'After the first answer (choose an app to see an error)',
          card: <PhoneExample trigger="first_answer" channels={['telegram', 'whatsapp']} />,
        },
        {
          label: 'After a schedule, one app',
          card: <PhoneExample trigger="schedule" channels={['telegram']} />,
        },
      ]}
    />
  );
}

export function BrowserHandoffPage() {
  return (
    <Examples
      examples={[
        { label: 'You have control', card: <BrowserHandoff turnId={handoffs.live} /> },
        {
          label: 'Opening (gives up after 45 seconds)',
          card: <BrowserHandoff turnId={handoffs.opening} />,
        },
        { label: 'Paused', card: <BrowserHandoff turnId={handoffs.live} paused /> },
        { label: 'Can’t connect', card: <BrowserHandoff turnId={handoffs.lost} /> },
        { label: 'Ended', card: <BrowserHandoff turnId={handoffs.ended} /> },
      ]}
    />
  );
}

const failures = [
  {
    label: 'Out of credits',
    text: 'openrouter/example-model: HTTP 402 Insufficient credits.',
  },
  { label: 'Sign-in rejected', text: 'openai/example-model: HTTP 401 invalid_api_key' },
  { label: 'Rate limit', text: 'anthropic/example-model: HTTP 429 Too many requests' },
  {
    label: 'Rate limit, with another model ready',
    text: 'anthropic/example-model: HTTP 429 Too many requests',
    other: 'Example model',
  },
];

export function ModelFailurePage() {
  return (
    <Examples
      examples={failures.map(({ label, text, other }) => ({
        label,
        card: (
          <ModelFailureCard
            failure={describeModelFailure(text)!}
            alternative={modelFailureAlternative(text)}
            useAlternative={other ? { label: other, use: () => {} } : undefined}
            onRetry={() => {}}
          />
        ),
      }))}
    />
  );
}

const run: ScheduleRunPresentation = {
  ...common,
  type: 'schedule-run',
  title: 'Morning summary',
  scheduleId: uuid(21),
  revision: 1,
  outcome: 'failed',
  dueAt: '2026-01-05T08:00:00Z',
  startedAt: '2026-01-05T08:00:00Z',
  skipped: [],
  timeZone: 'UTC',
};

const runs: { label: string; value: Partial<ScheduleRunPresentation> }[] = [
  { label: 'Ran late', value: { outcome: 'ran', startedAt: '2026-01-05T10:25:00Z' } },
  {
    label: 'Ran after skipped runs',
    value: {
      outcome: 'ran',
      skipped: [
        { at: '2026-01-03T08:00:00Z', reason: 'stopped' },
        { at: '2026-01-04T08:00:00Z', reason: 'stopped' },
      ],
    },
  },
  {
    label: 'Failed, can run now',
    value: {
      reason: 'The network connection dropped. No reply was received.',
      code: 'network_error',
      link: 'server',
    },
  },
  {
    label: 'Failed after it had acted',
    value: { reason: 'The network connection dropped.', acted: true },
  },
  {
    label: 'Model failed',
    value: { reason: 'openai/example-model: HTTP 401 invalid_api_key', link: 'models' },
  },
  {
    label: 'Spending limit reached',
    value: { reason: 'The monthly spending limit was reached.', link: 'usage' },
  },
];

export function ScheduleRunPage() {
  return (
    <Examples
      examples={runs.map(({ label, value }) => ({
        label,
        card: <ScheduleRunTrack run={{ ...run, ...value }} />,
      }))}
    />
  );
}

const reports = [
  { id: 'ready', label: 'Ready to send' },
  { id: 'sent', label: 'Sent' },
  { id: 'partial', label: 'Sent without the diagnostic report' },
  { id: 'unknown', label: 'Not confirmed' },
  { id: 'disabled', label: 'Sending not available' },
];

export function BugReportPage() {
  const title = 'Invoice export stops halfway';
  return (
    <>
      <Examples
        title="BugReportNotice"
        examples={[
          {
            label: 'Unexpected error',
            card: (
              <BugReportNotice
                draftId="ready"
                title={title}
                summary={bugSummary}
                details="The file could not be written: HTTP 500"
              />
            ),
          },
        ]}
      />
      <Examples
        title="BugReportCard"
        examples={reports.map(({ id, label }) => ({
          label,
          card: <BugReportCard draftId={id} title={title} summary={bugSummary} />,
        }))}
      />
    </>
  );
}

function SurveyExample({ questions }: { questions: AnalyticsSurveyQuestion[] }) {
  const [round, setRound] = useState(0);
  const [survey] = useState<AnalyticsSurvey>(() => ({
    id: crypto.randomUUID(),
    iteration: null,
    questions,
  }));
  return <SurveyForm key={round} survey={survey} onClose={() => setRound(round + 1)} />;
}

const rating: AnalyticsSurveyQuestion = {
  id: uuid(31),
  text: 'How easy is it to use Nod?',
  optional: false,
  kind: 'rating',
  scale: 5,
  low: 'Very hard',
  high: 'Very easy',
};
const recommend: AnalyticsSurveyQuestion = {
  id: uuid(32),
  text: 'How likely are you to recommend Nod to a friend?',
  optional: false,
  kind: 'rating',
  scale: 10,
  low: 'Not likely',
  high: 'Very likely',
};
const open: AnalyticsSurveyQuestion = {
  id: uuid(33),
  text: 'What would make Nod better?',
  optional: false,
  kind: 'open',
};

export function SurveyPage() {
  return (
    <Section>
      <Grid columns={2}>
        <Cell label="Rating, then a question" wide>
          <SurveyExample questions={[rating, open]} />
        </Cell>
        <Cell label="Zero to ten" wide>
          <SurveyExample questions={[recommend]} />
        </Cell>
        <Cell label="Written answer" wide>
          <SurveyExample questions={[open]} />
        </Cell>
      </Grid>
    </Section>
  );
}
