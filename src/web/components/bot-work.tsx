import { useContext, type ReactNode } from 'react';
import { ChatBots } from '../lib/bots';
import { BotAvatar } from './bot-avatar';
import Markdown from 'react-markdown';
import type { Activity, Schedule, Task } from '../../shared/contracts';
import { taskHeadline, taskLabels } from '../../shared/task-status';
import { usePageData } from '../hooks/use-page-data';
import { useDateFormat } from '../lib/date-format';
import { newPlanPrompt, scheduleDate, scheduleLabel } from '../lib/schedules';
import { schedulesPath } from '../lib/schedule-reconciliation';
import { CalendarDotsIcon, CheckIcon, CaretRightIcon, ListChecksIcon } from '../ui/common-icons';
import { Loading } from '../ui/loading';
import { Notice } from '../ui/notice';
import './bot-work.css';

export type WorkView =
  | { kind: 'tasks' }
  | { kind: 'task'; id: string; back?: WorkView }
  | { kind: 'schedules' }
  | { kind: 'schedule'; id: string; back?: WorkView };

export type WorkDialogProps = {
  view: WorkView;
  name: string;
  botId?: string;
  tasks: Task[];
  activity: Activity[];
  onView(view: WorkView): void;
  onAsk(text: string): void;
  onClose(): void;
};

const closed = (task: Task) => task.status === 'done' || task.status === 'cancelled';
const rank = (task: Task) =>
  task.status === 'needs_you'
    ? 0
    : task.status === 'failed'
      ? 1
      : task.status === 'working'
        ? 2
        : 3;
const shown = 3;

function today(value: string | null) {
  if (!value) return false;
  const day = new Date(value);
  const now = new Date();
  return day.toDateString() === now.toDateString();
}

export function sortWork(tasks: Task[], botId?: string) {
  const own = tasks.filter((task) =>
    botId ? task.botId === botId : !task.botId || task.delegation,
  );
  const open = own
    .filter((task) => !closed(task))
    .sort((a, b) => rank(a) - rank(b) || b.createdAt.localeCompare(a.createdAt));
  const done = own
    .filter(closed)
    .sort((a, b) => (b.closedAt ?? '').localeCompare(a.closedAt ?? ''));
  return { open, done, doneToday: done.filter((task) => today(task.closedAt)) };
}

export function sortSchedules(schedules: Schedule[], botId?: string) {
  const own = schedules.filter((item) => (botId ? item.botId === botId : !item.botId));
  const upcoming = own
    .filter((item) => item.enabled && item.nextRun)
    .sort((a, b) => a.nextRun!.localeCompare(b.nextRun!) || a.id.localeCompare(b.id));
  return { upcoming, inactive: own.filter((item) => !upcoming.includes(item)) };
}

export function StatusPill({ task }: { task: Task }) {
  return (
    <span className="work-pill" data-status={task.status}>
      {taskLabels[task.status]}
    </span>
  );
}

export function WorkRow({
  assignedId,
  title,
  line,
  end,
  onOpen,
}: {
  assignedId?: string | null;
  title: string;
  line: string;
  end?: ReactNode;
  onOpen(): void;
}) {
  const assigned = useContext(ChatBots).find((b) => b.id === assignedId);
  return (
    <button type="button" className="work-row" onClick={onOpen}>
      {assigned && <BotAvatar name={assigned.name} avatar={assigned.avatar} size="sm" paused />}
      <span className="work-row-text">
        <span className="work-row-title">{title}</span>
        {line && (
          <span className="work-row-line">
            <Markdown allowedElements={[]} unwrapDisallowed>
              {line}
            </Markdown>
          </span>
        )}
      </span>
      {end}
      <CaretRightIcon size="sm" aria-hidden="true" className="work-row-chevron" />
    </button>
  );
}

export function scheduleWhen(schedule: Schedule, dateFormat: ReturnType<typeof useDateFormat>) {
  const timing = scheduleTiming(schedule, dateFormat);
  return schedule.enabled && schedule.nextRun
    ? `${timing} · next ${scheduleDate(schedule.nextRun, schedule.timeZone, dateFormat)}`
    : timing;
}

function scheduleTiming(schedule: Schedule, dateFormat: ReturnType<typeof useDateFormat>) {
  const timing =
    schedule.kind === 'once'
      ? schedule.runAt
        ? scheduleDate(schedule.runAt, schedule.timeZone, dateFormat)
        : 'One time'
      : scheduleLabel(schedule.cron ?? '', dateFormat);
  return [!schedule.enabled && 'Paused', schedule.needsInstruction && 'Review instruction', timing]
    .filter(Boolean)
    .join(' · ');
}

function EmptyCard({
  icon,
  title,
  text,
  onClick,
}: {
  icon: ReactNode;
  title: string;
  text: string;
  onClick?(): void;
}) {
  const body = (
    <>
      <span className="work-empty-icon" aria-hidden="true">
        {icon}
      </span>
      <span className="work-row-text">
        <span className="work-row-title">{title}</span>
        <span className="work-empty-text">{text}</span>
      </span>
    </>
  );
  return onClick ? (
    <button type="button" className="work-empty" onClick={onClick}>
      {body}
    </button>
  ) : (
    <div className="work-empty">{body}</div>
  );
}

export function PanelWork({
  botId,
  name,
  tasks,
  onOpen,
  onAsk,
}: {
  botId?: string;
  name: string;
  tasks: Task[];
  onOpen(view: WorkView): void;
  onAsk(text: string): void;
}) {
  const dateFormat = useDateFormat();
  const schedules = usePageData<Schedule[]>(schedulesPath);
  const work = sortWork(tasks, botId);
  const plans = sortSchedules(schedules.data ?? [], botId);
  const allPlans = [...plans.upcoming, ...plans.inactive];
  const more = work.open.length - shown;
  return (
    <>
      <section className="work-section" aria-label="Tasks">
        <div className="work-section-head">
          <h3>Tasks</h3>
          {(work.open.length > 0 || work.done.length > 0) && (
            <button
              type="button"
              className="work-section-link"
              onClick={() => onOpen({ kind: 'tasks' })}
            >
              See all
            </button>
          )}
        </div>
        {work.open.length > 0 ? (
          <div className="work-card">
            {work.open.slice(0, shown).map((task) => (
              <WorkRow
                key={task.id}
                assignedId={!botId ? task.botId : null}
                title={
                  !botId && task.delegation ? `${task.delegation.name} · ${task.title}` : task.title
                }
                line={taskHeadline(task)}
                end={<StatusPill task={task} />}
                onOpen={() => onOpen({ kind: 'task', id: task.id })}
              />
            ))}
            {more > 0 && (
              <button type="button" className="work-more" onClick={() => onOpen({ kind: 'tasks' })}>
                {more} more open
                <CaretRightIcon size="sm" aria-hidden="true" />
              </button>
            )}
          </div>
        ) : (
          <EmptyCard
            icon={<ListChecksIcon />}
            title={work.done.length ? 'Nothing running' : 'No tasks yet'}
            text={`Bigger jobs like research or a booking run here while you chat. ${name} asks when it needs you.`}
          />
        )}
        {work.doneToday.length > 0 && (
          <button type="button" className="work-done" onClick={() => onOpen({ kind: 'tasks' })}>
            <CheckIcon size="sm" aria-hidden="true" />
            {work.doneToday.length} done today
          </button>
        )}
      </section>
      <section className="work-section" aria-label="Scheduled">
        <div className="work-section-head">
          <h3>Scheduled</h3>
          <button
            type="button"
            className="work-section-link"
            onClick={() => onOpen({ kind: 'schedules' })}
          >
            Manage
          </button>
        </div>
        {schedules.error && !schedules.data ? (
          <Notice kind="error">{schedules.error}</Notice>
        ) : schedules.loading && !schedules.data ? (
          <Loading label="Loading scheduled tasks…" />
        ) : allPlans.length > 0 ? (
          <div className="work-card">
            {allPlans.slice(0, shown).map((item) => (
              <WorkRow
                key={item.id}
                title={item.title}
                line={scheduleTiming(item, dateFormat)}
                onOpen={() => onOpen({ kind: 'schedule', id: item.id })}
              />
            ))}
            {allPlans.length > shown && (
              <button
                type="button"
                className="work-more"
                onClick={() => onOpen({ kind: 'schedules' })}
              >
                Show all {allPlans.length}
                <CaretRightIcon size="sm" aria-hidden="true" />
              </button>
            )}
          </div>
        ) : (
          <EmptyCard
            icon={<CalendarDotsIcon />}
            title="Create your first schedule"
            text={`${name} can do something for you every day or week.`}
            onClick={() => onAsk(newPlanPrompt)}
          />
        )}
      </section>
    </>
  );
}
