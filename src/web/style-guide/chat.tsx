import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import type { Artifact, Message, Task, TaskStatus } from '../../shared/contracts';
import { taskHeadline, taskLabels } from '../../shared/task-status';
import { MessageAttachments } from '../components/attachment-card';
import { StatusPill, WorkRow } from '../components/bot-work';
import { Composer, type ComposerHandle } from '../components/composer';
import { VoiceRecorder } from '../components/composer/voice-recorder';
import { MessageBubble } from '../components/message';
import { TaskChip } from '../components/task-stack';
import { ChatBots, type Bot } from '../lib/bots';
import { Button } from '../ui/button';
import { Cell, Grid, Section } from './parts';
import { heldUpload, refusedUpload, sampleFile, samplePicture, sampleSound } from './sample-server';

export const bot: Bot = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'Travel',
  job: 'Plans trips',
  instructions: '',
  avatar: '✈️',
  model: { connectionId: 'example', modelId: 'example', effort: 'medium' },
  createdAt: '2026-01-05T09:00:00Z',
  status: 'idle',
  question: null,
  lastMessage: null,
  latestReply: null,
};

const message = (
  id: string,
  role: Message['role'],
  text: string,
  extra?: Partial<Message>,
): Message => ({
  id,
  role,
  text,
  turnId: null,
  createdAt: '2026-01-05T09:41:00Z',
  attachments: [],
  ...extra,
});

export function Thread({ children }: { children: ReactNode }) {
  return (
    <ChatBots.Provider value={[bot]}>
      <div className="gallery-thread">{children}</div>
    </ChatBots.Provider>
  );
}

export function Bubble({
  id,
  yours = false,
  text,
  extra,
  ...props
}: {
  id: string;
  yours?: boolean;
  text: string;
  extra?: Partial<Message>;
} & Omit<ComponentProps<typeof MessageBubble>, 'message'>) {
  const [value] = useState(() => message(id, yours ? 'user' : 'assistant', text, extra));
  return <MessageBubble message={value} onReply={() => {}} {...props} />;
}

const formatted = `### Trip to Turku

The **8:37 train** gets you there *before* the meeting. See the [timetable](https://example.com/trains).

- Leave home at 8:10
- Change at Salo
  - Six minutes to change

1. Buy the ticket
2. Pack the charger

> Seats sell out on Mondays.

Run \`pnpm dev\`, or:

\`\`\`ts
const minutes = 115;
\`\`\`

| Train | Leaves | Price |
| --- | --- | --- |
| IC 945 | 8:37 | €19 |
| IC 949 | 10:20 | €14 |`;

export function MessagePage() {
  return (
    <>
      <Section title="Conversation">
        <Grid columns={2}>
          <Cell label="Yours, Nod’s and a grouped follow-up (hover for actions)" wide>
            <Thread>
              <Bubble id="ask" yours text="Which train should I take to Turku on Monday?" />
              <Bubble id="answer" text="The 8:37. It arrives at 10:32, before your meeting." />
              <Bubble id="more" text="Want me to buy the ticket?" grouped />
              <Bubble id="thanks" yours text="Yes please 🙏" />
            </Thread>
          </Cell>
        </Grid>
      </Section>
      <Section title="Text">
        <Grid columns={2}>
          <Cell label="Formatted" wide>
            <Thread>
              <Bubble id="formatted" text={formatted} />
            </Thread>
          </Cell>
          <Cell label="Long, unbroken and right-to-left" wide>
            <Thread>
              <Bubble
                id="long"
                yours
                text="Could you check whether the morning train still leaves on time next week, and if it doesn’t, find the next one that gets me there before eleven without more than one change?"
              />
              <Bubble id="unbroken" text={`https://example.com/${'timetable'.repeat(14)}`} />
              <Bubble id="rtl" text="القطار يغادر في الساعة ٨:٣٧ صباحًا." />
            </Thread>
          </Cell>
        </Grid>
      </Section>
      <Section title="Replies and reactions">
        <Grid columns={2}>
          <Cell label="Quote and reactions" wide>
            <Thread>
              <Bubble id="reacted" text="The ticket is booked." extra={{ reaction: '🎉' }} />
              <Bubble
                id="quoted"
                yours
                text="Can I get a window seat?"
                extra={{
                  replyTo: { id: 'reacted', role: 'assistant', text: 'The ticket is booked.' },
                  reactions: [{ actor: 'assistant', reaction: '👍' }],
                }}
              />
            </Thread>
          </Cell>
        </Grid>
      </Section>
      <Section title="Bots and tasks">
        <Grid columns={2}>
          <Cell label="Another bot, a mention, and task labels" wide>
            <Thread>
              <Bubble
                id="mention"
                yours
                text="@Travel find me a hotel near the station"
                extra={{ mentions: [{ botId: bot.id, name: bot.name, offset: 0 }] }}
              />
              <Bubble
                id="speaker"
                text="I found three within a five-minute walk."
                extra={{ speakerBotId: bot.id, speakerName: bot.name }}
              />
              <Bubble
                id="needs"
                text="Which dates should I book?"
                work={{ title: 'Book a hotel in Turku', status: 'needs_you', onOpen: () => {} }}
              />
              <Bubble
                id="done"
                text="The hotel is booked for Monday night."
                work={{ title: 'Book a hotel in Turku', status: 'idle', done: true }}
              />
            </Thread>
          </Cell>
        </Grid>
      </Section>
      <Section title="States">
        <Grid columns={2}>
          <Cell label="Streaming" wide>
            <Thread>
              <Bubble id="streaming" text="Checking the morning departures" streaming />
            </Thread>
          </Cell>
          <Cell label="Can be retried" wide>
            <Thread>
              <Bubble id="retry" yours text="Book the 8:37 for Monday" onRetry={() => {}} />
            </Thread>
          </Cell>
        </Grid>
      </Section>
    </>
  );
}

function ComposerExample({
  files,
  text: initial = '',
  replying = false,
  ...props
}: {
  files?: () => File[];
  text?: string;
  replying?: boolean;
} & Partial<ComponentProps<typeof Composer>>) {
  const composer = useRef<ComposerHandle>(null);
  const [text, setText] = useState(initial);
  const [reply, setReply] = useState(replying);
  useEffect(() => {
    if (!files) return;
    const timer = setTimeout(() => composer.current?.upload(files()));
    return () => clearTimeout(timer);
  }, [files]);
  return (
    <Composer
      ref={composer}
      ready
      text={text}
      setText={setText}
      replyTo={
        reply ? { id: 'answer', role: 'assistant', text: 'The 8:37 arrives at 10:32.' } : null
      }
      clearReply={() => setReply(false)}
      onSend={() => Promise.resolve({ sent: true })}
      {...props}
    />
  );
}

const readyFiles = () => [
  new File(['Train,Leaves\nIC 945,8:37'], 'Timetable.csv', { type: 'text/csv' }),
  new File(['Pack the charger.'], 'Packing list for the trip to Turku in January.txt', {
    type: 'text/plain',
  }),
];
const mixedFiles = () =>
  [refusedUpload, heldUpload, 'Receipts.zip'].map(
    (name) => new File(['example'], name, { type: 'application/zip' }),
  );

const recorder = {
  recording: null,
  error: '',
  notice: '',
  supported: true,
  microphones: [],
  microphoneAccess: true,
  microphoneId: '',
  discovering: false,
  microphoneFailure: '',
  selectMicrophone: () => {},
  refreshMicrophones: () => Promise.resolve(),
  discoverMicrophones: () => Promise.resolve(),
  cancelMicrophoneDiscovery: () => {},
  start: () => Promise.resolve(),
  stop: () => {},
  finish: () => Promise.resolve(null),
  discard: () => {},
  clearError: () => {},
};

function RecorderExample({ phase }: { phase: 'requesting' | 'recording' | 'finishing' }) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (phase !== 'recording') return;
    const timer = setInterval(() => setElapsed((value) => value + 100), 100);
    return () => clearInterval(timer);
  }, [phase]);
  return (
    <VoiceRecorder
      recorder={
        {
          ...recorder,
          phase,
          elapsed,
          level: Math.abs(Math.sin(elapsed / 370) * Math.sin(elapsed / 1100)),
        } as unknown as ComponentProps<typeof VoiceRecorder>['recorder']
      }
      sending={false}
      onDiscard={() => setElapsed(0)}
    />
  );
}

export function ComposerPage() {
  const [requesting, setRequesting] = useState(false);
  return (
    <>
      <Section title="Text">
        <Grid columns={2}>
          <Cell label="Empty" wide>
            <ComposerExample />
          </Cell>
          <Cell label="With text" wide>
            <ComposerExample text="Which train should I take to **Turku** on Monday?" />
          </Cell>
          <Cell label="Replying" wide>
            <ComposerExample replying />
          </Cell>
        </Grid>
      </Section>
      <Section title="Files">
        <Grid columns={2}>
          <Cell label="Ready" wide>
            <ComposerExample files={readyFiles} />
          </Cell>
          <Cell label="Failed, uploading and queued" wide>
            <ComposerExample files={mixedFiles} />
          </Cell>
        </Grid>
      </Section>
      <Section title="States">
        <Grid columns={2}>
          <Cell label="Nod is working" wide>
            <ComposerExample busy onStop={() => {}} />
          </Cell>
          <Cell label="Stopping" wide>
            <ComposerExample busy stopping onStop={() => {}} />
          </Cell>
          <Cell label="Not ready" wide>
            <ComposerExample ready={false} />
          </Cell>
        </Grid>
      </Section>
      <Section title="VoiceRecorder">
        <Grid columns={2}>
          <Cell label="Waiting for the microphone" wide>
            {requesting ? (
              <RecorderExample phase="requesting" />
            ) : (
              <div>
                <Button variant="secondary" onClick={() => setRequesting(true)}>
                  Show
                </Button>
              </div>
            )}
          </Cell>
          <Cell label="Recording" wide>
            <RecorderExample phase="recording" />
          </Cell>
          <Cell label="Finishing" wide>
            <RecorderExample phase="finishing" />
          </Cell>
        </Grid>
      </Section>
    </>
  );
}

const pdf = `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj
4 0 obj<</Length 91>>stream
BT /F1 32 Tf 60 740 Td (Trip to Turku) Tj /F1 16 Tf 0 -40 Td (Monday, 8:37 from Helsinki) Tj ET
endstream endobj
5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj
trailer<</Root 1 0 R>>
%%EOF`;

const pictures = [
  samplePicture('Harbour.png', '#8ec5fc', '#e0c3fc'),
  samplePicture('Castle.png', '#fbc2eb', '#f6d365'),
  samplePicture('River.png', '#84fab0', '#8fd3f4'),
  samplePicture('Market.png', '#fda085', '#f6d365'),
  samplePicture('Station.png', '#a1c4fd', '#c2e9fb'),
];

const attachments: { title: string; examples: { label: string; files: Artifact[] }[] }[] = [
  {
    title: 'Images',
    examples: [
      { label: 'One', files: pictures.slice(0, 1) },
      { label: 'Two', files: pictures.slice(0, 2) },
      { label: 'More than four', files: pictures },
    ],
  },
  {
    title: 'Files',
    examples: [
      {
        label: 'PDF, table and text',
        files: [
          sampleFile('Itinerary.pdf', 'application/pdf', pdf),
          sampleFile(
            'Timetable.csv',
            'text/csv',
            'Train,Leaves,Arrives,Price\nIC 945,8:37,10:32,€19\nIC 949,10:20,12:51,€14\nIC 953,12:37,14:32,€17',
          ),
          sampleFile(
            'Packing list.md',
            'text/markdown',
            '# Packing list\n\n- Charger\n- Rain jacket\n- Notebook',
          ),
        ],
      },
      {
        label: 'No preview, long name',
        files: [
          sampleFile(
            'Signed agreement for the office lease renewal, final version.p7m',
            'application/octet-stream',
            'example',
          ),
        ],
      },
    ],
  },
  {
    title: 'Audio, places and contacts',
    examples: [
      { label: 'Audio', files: [sampleSound('Voice note.wav', 6)] },
      {
        label: 'Location',
        files: [
          sampleFile(
            'location.json',
            'application/json',
            JSON.stringify({
              latitude: 0,
              longitude: 0,
              name: 'Example Hall',
              address: 'Example Street 1',
            }),
            { source: 'location' },
          ),
        ],
      },
      {
        label: 'Contact',
        files: [
          sampleFile(
            'alex.vcf',
            'text/vcard',
            'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Alex Example\r\nORG:Example Ltd\r\nEMAIL:alex@example.com\r\nEND:VCARD\r\n',
            { source: 'contact' },
          ),
        ],
      },
      {
        label: 'Several contacts',
        files: [
          sampleFile(
            'team.vcf',
            'text/vcard',
            ['Alex', 'Robin', 'Sam', 'Kim', 'Charlie']
              .map(
                (name) =>
                  `BEGIN:VCARD\r\nVERSION:3.0\r\nFN:${name} Example\r\nEMAIL:${name.toLowerCase()}@example.com\r\nEND:VCARD\r\n`,
              )
              .join(''),
            { source: 'contact' },
          ),
        ],
      },
      {
        label: 'Can’t be read',
        files: [sampleFile('broken.vcf', 'text/vcard', 'example', { source: 'contact' })],
      },
    ],
  },
];

export function AttachmentsPage() {
  return attachments.map(({ title, examples }) => (
    <Section key={title} title={title}>
      <Grid columns={2}>
        {examples.map(({ label, files }) => (
          <Cell key={label} label={label} wide>
            <Thread>
              <MessageAttachments attachments={files} />
            </Thread>
          </Cell>
        ))}
      </Grid>
    </Section>
  ));
}

const taskText: Record<TaskStatus, Partial<Task> & { title: string }> = {
  queued: { title: 'Compare phone plans', now: 'Starts after the current task' },
  working: { title: 'Find a hotel in Turku', now: 'Reading reviews for three hotels' },
  needs_you: { title: 'Book the dentist', question: 'Is Thursday at 14:00 fine?' },
  waiting: { title: 'Get a quote for the move', now: 'Waiting for a reply from the movers' },
  scheduled: { title: 'Watch the ticket price', now: 'Checks again tomorrow at 9:00' },
  failed: { title: 'Export the invoices' },
  done: { title: 'Plan the team lunch', result: 'Booked a table for six on Friday at 12:00.' },
  cancelled: { title: 'Order printer paper', cancelReason: 'owner_stopped' },
};

const tasks = (Object.keys(taskText) as TaskStatus[]).map((status): Task => ({
  id: status,
  doneWhen: '',
  now: '',
  result: '',
  status,
  question: null,
  waitingFor: [],
  nextCheck: null,
  createdAt: '2026-01-05T09:00:00Z',
  updatedAt: '2026-01-05T09:30:00Z',
  closedAt: null,
  ...taskText[status],
}));

export function WorkPage() {
  return (
    <>
      <Section title="WorkRow and StatusPill">
        <Grid columns={2}>
          <Cell label="Every status" wide>
            <div className="work-card">
              {tasks.map((task) => (
                <WorkRow
                  key={task.id}
                  title={task.title}
                  line={taskHeadline(task)}
                  end={<StatusPill task={task} />}
                  onOpen={() => {}}
                />
              ))}
            </div>
          </Cell>
          <Cell label="With a bot, and a schedule" wide>
            <ChatBots.Provider value={[bot]}>
              <div className="work-card">
                <WorkRow
                  assignedId={bot.id}
                  title="Travel · Find a hotel in Turku"
                  line="Reading reviews for three hotels"
                  end={<StatusPill task={tasks[1]!} />}
                  onOpen={() => {}}
                />
                <WorkRow title="Morning summary" line="Every day at 8:00" onOpen={() => {}} />
              </div>
            </ChatBots.Provider>
          </Cell>
        </Grid>
      </Section>
      <Section title="TaskChip">
        <Grid columns={2}>
          {tasks.map((task) => (
            <Cell key={task.id} label={taskLabels[task.status]}>
              <TaskChip task={task} running={false} answerId="answer" />
            </Cell>
          ))}
        </Grid>
      </Section>
    </>
  );
}
