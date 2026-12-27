import { useState } from 'react';
import { Button, ButtonLink } from '../ui/button';
import { Loading, Skeleton } from '../ui/loading';
import { Notice } from '../ui/notice';
import { Toggle } from '@base-ui/react/toggle';
import { ToggleGroup } from '@base-ui/react/toggle-group';
import { ChoiceBadge } from '../components/choice';
import { TaskMark } from '../components/task-mark';
import { StatusIcon, statusLabels } from '../components/turn-status';
import { SetupProgress } from '../components/setup-progress';
import { ArrowUpIcon } from '../ui/core-icons';
import { PencilSimpleIcon } from '../ui/common-icons';
import { taskLabels } from '../../shared/task-status';
import type { TaskStatus, TurnStatus } from '../../shared/contracts';
import { Section, Grid, Cell } from './parts';

const turnStatuses: TurnStatus[] = [
  'queued',
  'running',
  'waiting',
  'succeeded',
  'failed',
  'cancelled',
];
const taskStatuses = Object.keys(taskLabels) as TaskStatus[];
function SetupProgressPreview() {
  const [state, setState] = useState<'idle' | 'progress' | 'error' | 'actions'>('idle');
  const [shown, setShown] = useState(false);
  if (!shown)
    return (
      <Button variant="outline" onClick={() => setShown(true)}>
        Show SetupProgress
      </Button>
    );
  return (
    <>
      <ToggleGroup
        aria-label="SetupProgress state"
        className="gallery-toggle"
        value={[state]}
        onValueChange={([next]) => next && setState(next as typeof state)}
      >
        <Toggle value="idle">Indeterminate</Toggle>
        <Toggle value="progress">Download progress</Toggle>
        <Toggle value="error">Error with details</Toggle>
        <Toggle value="actions">With actions</Toggle>
      </ToggleGroup>
      <div className="gallery-frame">
        {state === 'idle' && (
          <SetupProgress
            key={state}
            title="Starting Nod…"
            description="This takes a moment."
            local
          />
        )}
        {state === 'progress' && (
          <SetupProgress
            key={state}
            title="Downloading the local model"
            progress={0.42}
            secondsLeft={540}
            local
          />
        )}
        {state === 'error' && (
          <SetupProgress
            key={state}
            title="Nod couldn’t start"
            error="The workspace container exited with status 125."
            details="docker: Error response from daemon: port is already allocated."
            local={false}
          />
        )}
        {state === 'actions' && (
          <SetupProgress
            key={state}
            title="Nod needs Docker"
            description="Install Docker Desktop, then try again."
            local
          >
            <Button>Try again</Button>
            <Button variant="ghost">Get help</Button>
          </SetupProgress>
        )}
      </div>
    </>
  );
}

export function FeedbackPage() {
  const [notices, setNotices] = useState(true);
  return (
    <>
      <Section id="notices" source="notice.tsx">
        <div className="gallery-stack">
          <Notice kind="error">Gmail refused the request: 403 insufficient permissions.</Notice>
          <Notice kind="info">Nod checks back every morning at 9:00.</Notice>
          <Notice kind="success">Your Google Calendar is connected.</Notice>
          {notices ? (
            <Notice kind="info" onDismiss={() => setNotices(false)}>
              Dismissible notice. Dismiss it to see it go.
            </Notice>
          ) : (
            <Button variant="outline" onClick={() => setNotices(true)}>
              Show dismissible notice again
            </Button>
          )}
          <Notice kind="error" onDismiss={() => {}}>
            Dismissible error with a long message that wraps onto a second line to show how the
            layout copes with more text than fits on a single row.
          </Notice>
        </div>
      </Section>

      <Section id="desktop-toast" source="desktop-update-toast.css · desktop-update-toast.tsx">
        <Grid columns={2}>
          <Cell label="Sidebar update button">
            <div style={{ width: 236 }}>
              <button type="button" className="bot-foot-update">
                <ArrowUpIcon aria-hidden="true" />
                <span>Restart to update</span>
              </button>
            </div>
          </Cell>
          <Cell label="Update hover summary">
            <div className="desktop-update-card" role="region" aria-label="Nod 1.4.0 changes">
              <strong>Nod 1.4.0 is ready</strong>
              <ul className="desktop-update-card-list">
                <li>Message Nod from your phone via WhatsApp or Telegram</li>
                <li>Remove a Nod from its Settings tab</li>
                <li>Schedules with incomplete instructions now pause.</li>
              </ul>
              <p className="desktop-update-card-foot">
                Click to restart now · <a href="#desktop-toast">Release notes</a>
              </p>
            </div>
          </Cell>
          <Cell label="Update failure">
            <aside className="desktop-update-toast" role="status" aria-label="Nod update failure">
              <span className="desktop-update-toast-icon" aria-hidden="true">
                <ArrowUpIcon size="sm" />
              </span>
              <div className="desktop-update-toast-content">
                <strong>Nod could not download the update</strong>
                <p role="alert">The download server returned 503 Service Unavailable.</p>
                <p>You can keep using Nod.</p>
                <div className="desktop-update-toast-actions">
                  <Button type="button">Try again</Button>
                  <ButtonLink variant="outline" href="#desktop-toast">
                    Download Nod
                  </ButtonLink>
                  <Button type="button" variant="ghost">
                    Dismiss
                  </Button>
                </div>
              </div>
            </aside>
          </Cell>
          <Cell label="Status notice (without icon)">
            <aside className="desktop-update-toast" role="status" aria-label="Your Chrome activity">
              <div className="desktop-update-toast-content">
                <strong>Using your Chrome</strong>
                <p>docs.n8n.io · Default</p>
                <div className="desktop-update-toast-actions">
                  <Button type="button" variant="secondary">
                    Stop
                  </Button>
                </div>
              </div>
            </aside>
          </Cell>
        </Grid>
      </Section>

      <Section id="status" source="task-mark.tsx · turn-status.tsx · bot-work.tsx · choice.tsx">
        <h3>TaskMark</h3>
        <Grid>
          {(['working', 'needs_you', 'done'] as const).map((status) => (
            <Cell key={status} label={status}>
              <TaskMark status={status} size={24} />
            </Cell>
          ))}
        </Grid>
        <h3>Turn StatusIcon</h3>
        <Grid>
          {turnStatuses.map((status) => (
            <Cell key={status} label={status}>
              <span className="gallery-inline">
                <StatusIcon status={status} /> {statusLabels[status]}
              </span>
            </Cell>
          ))}
        </Grid>
        <h3>Work pill</h3>
        <Grid>
          {taskStatuses.map((status) => (
            <Cell key={status} label={status}>
              <span className="work-pill" data-status={status}>
                {taskLabels[status]}
              </span>
            </Cell>
          ))}
        </Grid>
        <h3>ChoiceBadge</h3>
        <Grid>
          <Cell label="Off">
            <ChoiceBadge index={0} />
          </Cell>
          <Cell label="On">
            <ChoiceBadge index={1} on />
          </Cell>
          <Cell label="Custom content on">
            <ChoiceBadge on>
              <PencilSimpleIcon size="sm" />
            </ChoiceBadge>
          </Cell>
        </Grid>
      </Section>

      <Section id="loading" source="loading.tsx">
        <Grid>
          <Cell label="Loading" wide>
            <Loading />
          </Cell>
          <Cell label="Loading with label" wide>
            <Loading label="Checking your apps…" />
          </Cell>
          <Cell label="Skeleton lines" wide>
            <span className="skeleton-lines gallery-skeleton">
              <Skeleton style={{ width: '70%' }} />
              <Skeleton style={{ width: '45%' }} />
            </span>
          </Cell>
        </Grid>
      </Section>

      <Section id="setup-progress" source="setup-progress.tsx">
        <SetupProgressPreview />
      </Section>
    </>
  );
}
