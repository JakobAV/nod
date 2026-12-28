import { useState } from 'react';
import { ServiceLogo } from '../components/service-logo';
import { Button } from '../ui/button';
import { Switch } from '../ui/switch';
import Select from '../ui/select';
import { SettingRow } from '../ui/setting-row';
import { ActionCard, ApprovalCard, ApprovalFields } from '../components/action-card';
import { AnswerChoices } from '../components/answer-choices';
import { ChoiceAnswer } from '../components/choice';
import { IntegrationCard } from '../components/integration-card';
import { ConnectRow } from '../components/connect-row';
import { Cell, Grid, Section, selectOptions, type Repeat } from './parts';

const emailFields = [
  { label: 'To', value: 'alex@example.com' },
  { label: 'Subject', value: 'Friday plans' },
];
const emailBody = 'Hi Alex,\n\nDoes lunch at noon on Friday still work for you?';

export function ActionCardPage() {
  return (
    <Section>
      <Grid columns={2}>
        <Cell label="Open, with title, logo and footer" wide>
          <ActionCard
            label="Send email"
            title="Send this email?"
            logo={<ServiceLogo slug="gmail" size="md" />}
            footer={
              <div className="action-card-actions">
                <Button variant="ghost">Don’t send</Button>
                <Button>Send</Button>
              </div>
            }
          >
            <ApprovalFields fields={emailFields} body={emailBody} />
          </ActionCard>
        </Cell>
        <Cell label="Settled" wide>
          <ApprovalCard
            approval={{
              id: 'example',
              state: 'done',
              title: 'Send email',
              app: 'Gmail',
              slug: 'gmail',
            }}
          >
            <ApprovalFields fields={emailFields} body={emailBody} />
          </ApprovalCard>
        </Cell>
        <Cell label="Body only" wide>
          <ActionCard label="Note">
            <p>An action card without a header.</p>
          </ActionCard>
        </Cell>
      </Grid>
    </Section>
  );
}

const answerOptions = [
  { id: '00000000-0000-4000-8000-000000000001', label: 'Friday morning' },
  {
    id: '00000000-0000-4000-8000-000000000002',
    label: 'Friday afternoon',
    description: 'After the team lunch',
  },
  { id: '00000000-0000-4000-8000-000000000003', label: 'Next week' },
];
const singleChoice = { multiple: false, options: answerOptions };
const multipleChoice = { multiple: true, options: answerOptions };
const answerQuestion = { id: 'example', text: 'When should I book the train?' };

export function AnswerChoicesPage() {
  return (
    <>
      <Section title="AnswerChoices">
        <Grid columns={2}>
          <Cell label="Pick one (click to answer)" wide>
            <AnswerChoices
              choices={singleChoice}
              question={answerQuestion}
              title={answerQuestion.text}
              track={false}
              onAnswer={async () => true}
              onDismiss={async () => true}
            />
          </Cell>
          <Cell label="Pick several" wide>
            <AnswerChoices
              choices={multipleChoice}
              question={answerQuestion}
              title="Which times work for you?"
              track={false}
              onAnswer={async () => true}
            />
          </Cell>
          <Cell label="Disabled" wide>
            <AnswerChoices
              choices={singleChoice}
              question={answerQuestion}
              title={answerQuestion.text}
              track={false}
              disabled
              onAnswer={async () => true}
            />
          </Cell>
          <Cell label="Send fails (click to show error)" wide>
            <AnswerChoices
              choices={singleChoice}
              question={answerQuestion}
              title={answerQuestion.text}
              track={false}
              onAnswer={async () => false}
            />
          </Cell>
        </Grid>
      </Section>
      <Section title="ChoiceAnswer">
        <Grid columns={2}>
          <Cell label="One choice" wide>
            <ChoiceAnswer
              choices={singleChoice}
              answer={{ choiceIds: [answerOptions[0]!.id] }}
              title={answerQuestion.text}
            />
          </Cell>
          <Cell label="Several choices and a written answer" wide>
            <ChoiceAnswer
              choices={multipleChoice}
              answer={{
                choiceIds: [answerOptions[0]!.id, answerOptions[1]!.id],
                text: 'Not before 9:00',
              }}
              title="Which times work for you?"
            />
          </Cell>
        </Grid>
      </Section>
    </>
  );
}

export function IntegrationCardPage() {
  return (
    <Section>
      <Grid columns={2}>
        <Cell label="Not connected" wide>
          <IntegrationCard
            id="card-calendar"
            name="Google Calendar"
            logo={<ServiceLogo slug="googlecalendar" size="lg" />}
            description="See and plan events on your calendar."
            actions={<Button variant="secondary">Connect</Button>}
          />
        </Cell>
        <Cell label="Connected with badge and detail" wide>
          <IntegrationCard
            id="card-gmail"
            name="Gmail"
            logo={<ServiceLogo slug="gmail" size="lg" />}
            description="Read, draft and send email."
            badge={
              <span className="work-pill" data-status="done">
                Connected
              </span>
            }
            detail="owner@example.com"
            actions={<Button variant="ghost">Manage</Button>}
          />
        </Cell>
        <Cell label="Long name and description" wide>
          <IntegrationCard
            id="card-long"
            name="A very long integration name that needs truncating"
            logo={<ServiceLogo slug="unknown" size="lg" />}
            description="A description long enough to show the truncation and the tooltip that reveals the full text on hover."
          />
        </Cell>
      </Grid>
    </Section>
  );
}

export function ConnectRowPage() {
  return (
    <Section>
      <div className="gallery-stack">
        <ConnectRow
          logo={<ServiceLogo slug="googledrive" size="lg" />}
          name="Google Drive"
          actions={<Button variant="secondary">Connect</Button>}
        />
        <ConnectRow
          logo={<ServiceLogo slug="gmail" size="lg" />}
          name="Gmail"
          details={['owner@example.com', 'Connected 2 days ago']}
          actions={<Button variant="ghost">Disconnect</Button>}
        />
        <ConnectRow
          logo={<ServiceLogo slug="discord" size="lg" />}
          name="Discord"
          error="Discord refused the token: 401 invalid_grant."
          actions={<Button variant="secondary">Reconnect</Button>}
        />
        <ConnectRow
          logo={<ServiceLogo slug="googlecalendar" size="lg" />}
          name="Google Calendar"
          actions={
            <div className="connect-row-actions">
              <Button variant="ghost">Cancel</Button>
              <Button variant="secondary" disabled>
                Connecting…
              </Button>
            </div>
          }
        />
      </div>
    </Section>
  );
}

export function SettingRowPage() {
  const [repeat, setRepeat] = useState<Repeat | ''>('weekly');
  const [switchOn, setSwitchOn] = useState(true);
  return (
    <Section>
      <div className="gallery-stack">
        <SettingRow label="Label only" />
        <SettingRow compact label="Compact" description="Keeps a small control beside the text.">
          <Button variant="ghost">View</Button>
        </SettingRow>
        <SettingRow label="Sounds" description="Play a sound when Nod finishes work.">
          <Switch aria-label="Sounds" checked={switchOn} onCheckedChange={setSwitchOn} />
        </SettingRow>
        <SettingRow label="Repeat" description="How often the plan runs.">
          <Select
            aria-label="Repeat setting"
            options={selectOptions}
            value={repeat}
            onValueChange={setRepeat}
          />
        </SettingRow>
        <SettingRow
          label="Quiet hours"
          description="Couldn’t save: 500 database unavailable."
          descriptionRole="alert"
        >
          <Button variant="secondary">Retry</Button>
        </SettingRow>
      </div>
    </Section>
  );
}
