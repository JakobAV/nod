import { useEffect, useState, type ReactNode } from 'react';
import type { Activity, Schedule, Task } from '../../shared/contracts';
import { taskHeadline } from '../../shared/task-status';
import { usePageData } from '../hooks/use-page-data';
import { schedulesPath } from '../lib/schedule-reconciliation';
import { ScheduleDetail, ScheduleRow } from '../pages/schedule';
import { TaskCard } from '../pages/tasks';
import { NewPlan } from './plan-controls';
import { ScheduleIdeas } from './schedule-ideas';
import { CaretDownIcon, CaretLeftIcon } from '../ui/icons';
import { Button } from '../ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../ui/dialog';
import { Loading } from '../ui/loading';
import { Notice } from '../ui/notice';
import {
  StatusPill,
  WorkRow,
  scheduleWhen,
  sortSchedules,
  sortWork,
  type WorkView,
} from './bot-work';
import { useDateFormat } from '../lib/date-format';
import './work-dialog.css';
import '../pages/tasks.css';

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="work-group" aria-label={label}>
      <h3>{label}</h3>
      <div className="work-card">{children}</div>
    </section>
  );
}

export default function WorkDialog({
  view,
  name,
  botId,
  tasks,
  activity,
  onView,
  onAsk,
  onClose,
}: {
  view: WorkView;
  name: string;
  botId?: string;
  tasks: Task[];
  activity: Activity[];
  onView(view: WorkView): void;
  onAsk(text: string): void;
  onClose(): void;
}) {
  const dateFormat = useDateFormat();
  const schedules = usePageData<Schedule[]>(schedulesPath);
  const [finishedOpen, setFinishedOpen] = useState(false);
  useEffect(() => {
    window.addEventListener('nod:focus-message', onClose);
    return () => window.removeEventListener('nod:focus-message', onClose);
  }, [onClose]);
  const work = sortWork(tasks, botId);
  const plans = sortSchedules(schedules.data ?? [], botId);
  const ask = (text: string) => {
    onClose();
    onAsk(text);
  };
  const owner = botId ? `${name}’s` : 'Your';
  const task = view.kind === 'task' ? tasks.find((item) => item.id === view.id) : undefined;
  const schedule =
    view.kind === 'schedule' ? schedules.data?.find((item) => item.id === view.id) : undefined;
  const back = (view.kind === 'task' || view.kind === 'schedule') && view.back;
  const head = (title: string, description: string, end?: ReactNode) => (
    <header className="work-dialog-head">
      {back && (
        <Button variant="ghost" square aria-label="Back" onClick={() => onView(back)}>
          <CaretLeftIcon aria-hidden="true" />
        </Button>
      )}
      <div className="work-dialog-title">
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </div>
      {end}
    </header>
  );
  const openTask = (id: string) => onView({ kind: 'task', id, back: view });
  let body: ReactNode;
  if (view.kind === 'tasks') {
    body = (
      <>
        {head(`${owner} tasks`, `${work.open.length} open · ${work.doneToday.length} done today`)}
        <div className="work-dialog-body">
          {work.open.length > 0 && (
            <Group label="Open">
              {work.open.map((item) => (
                <WorkRow
                  key={item.id}
                  assignedId={!botId ? item.botId : null}
                  title={
                    !botId && item.delegation
                      ? `${item.delegation.name} · ${item.title}`
                      : item.title
                  }
                  line={taskHeadline(item)}
                  end={<StatusPill task={item} />}
                  onOpen={() => openTask(item.id)}
                />
              ))}
            </Group>
          )}
          {work.done.length > 0 && (
            <Group label="Finished">
              {(finishedOpen ? work.done : work.done.slice(0, 5)).map((item) => (
                <WorkRow
                  key={item.id}
                  assignedId={!botId ? item.botId : null}
                  title={
                    !botId && item.delegation
                      ? `${item.delegation.name} · ${item.title}`
                      : item.title
                  }
                  line={taskHeadline(item)}
                  onOpen={() => openTask(item.id)}
                />
              ))}
              {work.done.length > 5 && (
                <button
                  type="button"
                  className="work-more"
                  onClick={() => setFinishedOpen(!finishedOpen)}
                >
                  {finishedOpen ? 'Show less' : `Show all ${work.done.length}`}
                  <CaretDownIcon size="sm" aria-hidden="true" data-open={finishedOpen} />
                </button>
              )}
            </Group>
          )}
          {!work.open.length && !work.done.length && <p className="panel-note">No tasks yet.</p>}
        </div>
      </>
    );
  } else if (view.kind === 'task') {
    body = task ? (
      <>
        {head(
          task.title,
          botId ? `${name}’s task` : (task.delegation?.name ?? 'Task'),
          <StatusPill task={task} />,
        )}
        <div className="work-dialog-body work-dialog-task">
          <TaskCard key={task.id} task={task} open onAnswered={onClose} />
        </div>
      </>
    ) : (
      <>
        {head('Task', 'This task is no longer here.')}
        <div className="work-dialog-body">
          <p className="panel-note">It may have been removed.</p>
        </div>
      </>
    );
  } else if (view.kind === 'schedules') {
    body = (
      <>
        {head(
          `${owner} schedules`,
          'They run only while your computer is on.',
          <NewPlan onAsk={ask} />,
        )}
        <div className="work-dialog-body">
          {schedules.error && !schedules.data ? (
            <Notice kind="error">{schedules.error}</Notice>
          ) : !schedules.data ? (
            <Loading label="Loading schedules…" />
          ) : (
            <>
              {plans.upcoming.length > 0 && (
                <div className="schedule-list">
                  {plans.upcoming.map((item) => (
                    <ScheduleRow
                      key={item.id}
                      schedule={item}
                      activity={activity}
                      onAsk={ask}
                      onOpen={() => onView({ kind: 'schedule', id: item.id, back: view })}
                    />
                  ))}
                </div>
              )}
              {plans.inactive.length > 0 && (
                <details className="schedule-inactive" open={!plans.upcoming.length}>
                  <summary>
                    Inactive <span>{plans.inactive.length}</span>
                    <CaretDownIcon aria-hidden="true" />
                  </summary>
                  <div className="schedule-list">
                    {plans.inactive.map((item) => (
                      <ScheduleRow
                        key={item.id}
                        schedule={item}
                        activity={activity}
                        onAsk={ask}
                        onOpen={() => onView({ kind: 'schedule', id: item.id, back: view })}
                      />
                    ))}
                  </div>
                </details>
              )}
              <ScheduleIdeas first={!plans.upcoming.length && !plans.inactive.length} onAsk={ask} />
            </>
          )}
        </div>
      </>
    );
  } else {
    body = schedule ? (
      <>
        {head(schedule.title, scheduleWhen(schedule, dateFormat))}
        <div className="work-dialog-body">
          <div className="schedule-list">
            <ScheduleDetail
              key={schedule.id}
              schedule={schedule}
              activity={activity}
              onAsk={ask}
              askLabel={`Ask ${name}`}
            />
          </div>
        </div>
      </>
    ) : (
      <>
        {head('Schedule', schedules.data ? 'This schedule is no longer here.' : 'Loading…')}
        <div className="work-dialog-body">
          {!schedules.data && <Loading label="Loading schedule…" />}
        </div>
      </>
    );
  }
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent bare className="work-dialog">
        {body}
      </DialogContent>
    </Dialog>
  );
}
