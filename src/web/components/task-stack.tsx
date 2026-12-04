import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ArrowDown,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronUp,
  CircleAlert,
  CircleCheck,
  LoaderCircle,
  MessageCircle,
} from 'lucide-react';
import { captureAnalytics } from '../lib/analytics';
import { errorMessage, post } from '../lib/api';
import type { Activity, Task } from '../../shared/contracts';
import { LiveLine } from './live-line';
import { MessageText } from './message';

const started = (task: Task) => task.status === 'queued' || task.status === 'working';
const recentDoneMs = 24 * 60 * 60 * 1000;

function progress(task: Task, finishing: boolean) {
  if (task.status === 'needs_you') return 'Needs you';
  if (task.status === 'failed') return 'Failed';
  if (task.status === 'done') return 'Done';
  if (finishing) return 'Finishing';
  const steps = task.steps?.length ?? 0;
  return steps ? `${Math.min((task.stepIndex ?? 0) + 1, steps)}/${steps}` : 'Running';
}

function activeRank(task: Task) {
  if (task.status === 'needs_you') return 0;
  if (task.status === 'failed') return 1;
  return 2;
}

function textBottom(element: Element) {
  const range = document.createRange();
  range.selectNodeContents(element);
  const rects = Array.from(range.getClientRects()).filter((rect) => rect.height > 0);
  return (rects.at(-1) ?? element.getBoundingClientRect()).bottom;
}

function lastLine(thinking: HTMLElement) {
  const step = thinking.querySelector('details.live-line[open] > ol > li:last-child');
  if (step) return step;
  const lines = Array.from(
    thinking.querySelectorAll('.live-line-current, .working-receipt, .message-work'),
  ).filter((element) => element.getClientRects().length > 0);
  return lines.at(-1);
}

function focusMessage(messageId: string) {
  window.dispatchEvent(new CustomEvent('nod:focus-message', { detail: { messageId } }));
}

export function TaskLine({
  tasks,
  live,
  clearedAt,
  card,
}: {
  tasks: Task[];
  live: Activity[];
  clearedAt?: string | null;
  card(task: Task, close: () => void, back?: () => void): ReactNode;
}) {
  const running = new Set(live.flatMap((item) => (item.taskId ? [item.taskId] : [])));
  const active = tasks
    .filter(
      (task) =>
        Boolean(task.messageId) &&
        (started(task) ||
          task.status === 'needs_you' ||
          task.status === 'failed' ||
          running.has(task.id)),
    )
    .sort((a, b) => activeRank(a) - activeRank(b));
  const activeSet = new Set(active.map((task) => task.id));
  const clearedMs = clearedAt ? Date.parse(clearedAt) : Number.NaN;
  const cutoff = Math.max(
    Date.now() - recentDoneMs,
    Number.isFinite(clearedMs) ? clearedMs : Number.NEGATIVE_INFINITY,
  );
  const done = tasks.filter((task) => {
    if (task.status !== 'done' || activeSet.has(task.id)) return false;
    if (!task.finishMessageId && !task.messageId) return false;
    const closedMs = Date.parse(task.closedAt ?? task.updatedAt);
    return Number.isFinite(closedMs) && closedMs >= cutoff;
  });
  const tracked = [...active, ...done];
  const activeIds = active.map((task) => task.id).join(' ');
  const [view, setView] = useState<string | null>(null);
  const [room, setRoom] = useState<number | undefined>();
  const [linked, setLinked] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const summary = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLSpanElement>(null);
  const show = (next: string) => {
    const line = root.current;
    const scroller = line?.closest('.conversation-scroll');
    if (line && scroller) {
      line.scrollIntoView({ block: 'nearest' });
      setRoom(
        Math.max(
          160,
          Math.round(line.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 12),
        ),
      );
    }
    setView(next);
  };
  useEffect(() => {
    const openTask = (event: Event) => {
      const id = (event as CustomEvent<{ taskId?: unknown }>).detail?.taskId;
      if (typeof id !== 'string' || !activeIds.split(' ').includes(id)) return;
      event.preventDefault();
      show(id);
    };
    window.addEventListener('nod:open-task', openTask);
    return () => window.removeEventListener('nod:open-task', openTask);
  }, [activeIds]);
  useEffect(() => {
    const hover = (event: Event) => {
      const id = (event as CustomEvent<{ taskId?: unknown }>).detail?.taskId;
      setLinked(typeof id === 'string' && activeIds.split(' ').includes(id));
    };
    window.addEventListener('nod:hover-task', hover);
    return () => window.removeEventListener('nod:hover-task', hover);
  }, [activeIds]);
  useEffect(() => {
    if (!view) return;
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setView(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setView(null);
      summary.current?.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [view]);
  const visible = tracked.length > 0;
  useEffect(() => {
    const line = root.current;
    const button = summary.current;
    const words = text.current;
    const list = line?.parentElement;
    if (!line || !button || !words || !list) return;
    let stopped = false;
    const scroller = line.closest('.conversation-scroll');
    const place = () => {
      list.style.setProperty('--task-line-width', `${Math.ceil(button.offsetWidth)}px`);
      line.style.marginTop = '0px';
      line.style.marginBottom = '0px';
      const thinking = line.previousElementSibling;
      if (!(thinking instanceof HTMLElement) || !thinking.matches('.thinking:not([hidden])'))
        return;
      const target = lastLine(thinking);
      if (!target) return;
      const box = line.getBoundingClientRect();
      const end = thinking.getBoundingClientRect().bottom;
      const shift = Math.round(textBottom(target) - textBottom(words));
      line.style.marginTop = `${shift}px`;
      line.style.marginBottom = `${Math.round(end - (box.bottom + shift))}px`;
    };
    const atEnd = () =>
      !scroller || scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= 2;
    let pinned = atEnd();
    const track = () => {
      pinned = atEnd();
    };
    const align = () => {
      if (stopped) return;
      place();
      if (pinned && scroller && !window.getSelection()?.toString())
        scroller.scrollTop = scroller.scrollHeight;
    };
    align();
    void document.fonts?.ready.then(align);
    const resize = new ResizeObserver(align);
    resize.observe(list);
    resize.observe(button);
    list.addEventListener('toggle', align, true);
    scroller?.addEventListener('scroll', track, { passive: true });
    return () => {
      stopped = true;
      resize.disconnect();
      list.removeEventListener('toggle', align, true);
      scroller?.removeEventListener('scroll', track);
      list.style.removeProperty('--task-line-width');
      line.style.marginTop = '';
      line.style.marginBottom = '';
    };
  }, [visible]);
  const activeCount = active.length;
  const doneCount = done.length;
  const needs = active.filter((task) => task.status === 'needs_you').length;
  const failed = active.filter((task) => task.status === 'failed').length;
  const runningCount = activeCount - needs - failed;
  const singleActive = activeCount === 1 && doneCount === 0;
  const current = view && view !== 'list' ? tracked.find((task) => task.id === view) : undefined;
  const listing = view === 'list' && !singleActive;
  const expanded = Boolean(current || listing);
  const attention =
    needs > 0 ? 'needs_you' : failed > 0 ? 'failed' : activeCount > 0 ? 'running' : 'done';
  useEffect(() => {
    if (view && !expanded) setView(null);
  }, [view, expanded]);
  if (!visible) return null;
  const move = (next: string | null) => {
    setView(next);
    (next ? pop.current : summary.current)?.focus();
  };
  return (
    <div className="task-line" ref={root}>
      <button
        type="button"
        ref={summary}
        className={`task-line-summary${linked ? ' task-line-linked' : ''}`}
        data-attention={attention}
        aria-expanded={expanded}
        onClick={() => {
          if (expanded) setView(null);
          else show(singleActive ? active[0]!.id : 'list');
        }}
      >
        {attention === 'needs_you' ? (
          <span className="task-line-dot" data-status="needs_you" aria-hidden="true" />
        ) : attention === 'failed' ? (
          <CircleAlert size={13} className="task-line-lead-icon" aria-hidden="true" />
        ) : attention === 'running' ? (
          <LoaderCircle size={13} className="task-line-lead-icon spin" aria-hidden="true" />
        ) : (
          <CircleCheck size={13} className="task-line-lead-icon" aria-hidden="true" />
        )}
        <span className="task-line-text" ref={text}>
          {activeCount === 0 ? (
            <span>
              {doneCount} {doneCount === 1 ? 'task' : 'tasks'} done
            </span>
          ) : needs > 0 ? (
            <>
              <span className="task-line-needs">
                {needs === 1 ? '1 task needs you' : `${needs} tasks need you`}
              </span>
              {failed > 0 && (
                <span className="task-line-failed">
                  <span className="task-line-sep" aria-hidden="true">
                    ·
                  </span>
                  {failed} failed
                </span>
              )}
              {runningCount > 0 && (
                <span className="task-line-running">
                  <span className="task-line-sep" aria-hidden="true">
                    ·
                  </span>
                  {runningCount} running
                </span>
              )}
            </>
          ) : failed > 0 ? (
            <>
              <span className="task-line-failed">
                {failed === 1 ? '1 task failed' : `${failed} tasks failed`}
              </span>
              {runningCount > 0 && (
                <span className="task-line-running">
                  <span className="task-line-sep" aria-hidden="true">
                    ·
                  </span>
                  {runningCount} running
                </span>
              )}
            </>
          ) : (
            <span>
              {runningCount} {runningCount === 1 ? 'task' : 'tasks'}
              <span className="task-line-running"> running</span>
            </span>
          )}
        </span>
        <ChevronUp size={14} className="task-line-chevron" aria-hidden="true" />
      </button>
      {expanded && (
        <div
          className="task-line-pop"
          ref={pop}
          tabIndex={-1}
          role="group"
          aria-label={current ? current.title : 'Tasks'}
          style={room ? { maxHeight: room } : undefined}
        >
          {current ? (
            card(current, () => move(null), !singleActive ? () => move('list') : undefined)
          ) : (
            <div className="task-line-list" aria-label="Tasks">
              {active.map((task) => {
                const Icon =
                  task.status === 'needs_you'
                    ? MessageCircle
                    : task.status === 'failed'
                      ? CircleAlert
                      : LoaderCircle;
                const spinning =
                  started(task) || (task.status !== 'needs_you' && task.status !== 'failed');
                return (
                  <button
                    key={task.id}
                    type="button"
                    className="task-line-row"
                    onClick={() => move(task.id)}
                  >
                    <Icon
                      size={14}
                      aria-hidden="true"
                      className={`task-line-row-icon${spinning ? ' spin' : ''}`}
                      data-status={task.status}
                    />
                    <span className="task-line-title">{task.title}</span>
                    <span className="task-line-status" data-status={task.status}>
                      {progress(
                        task,
                        !started(task) && task.status !== 'needs_you' && task.status !== 'failed',
                      )}
                    </span>
                  </button>
                );
              })}
              {doneCount > 0 && (
                <>
                  {activeCount > 0 && (
                    <div className="task-line-section-label">Done · {doneCount}</div>
                  )}
                  {done.map((task) => {
                    const targetId = task.finishMessageId ?? task.messageId;
                    return (
                      <button
                        key={task.id}
                        type="button"
                        className="task-line-row task-line-row-done"
                        onClick={() => {
                          if (!targetId) return;
                          captureAnalytics('task_action', { action: 'show_in_chat' });
                          focusMessage(targetId);
                          setView(null);
                        }}
                      >
                        <CircleCheck
                          size={14}
                          aria-hidden="true"
                          className="task-line-row-icon"
                          data-status="done"
                        />
                        <span className="task-line-title">{task.title}</span>
                        <span className="task-line-jump">
                          <span>Jump</span>
                          <ArrowUpRight size={13} aria-hidden="true" />
                        </span>
                      </button>
                    );
                  })}
                </>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function TaskStackCard({
  task,
  live,
  onReply,
  onClose,
  onBack,
}: {
  task: Task;
  live?: Activity;
  onReply?(): void;
  onClose(): void;
  onBack?(): void;
}) {
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState('');
  const [details, setDetails] = useState(false);
  const steps = task.steps ?? [];
  const index = task.status === 'done' ? steps.length : Math.min(task.stepIndex ?? 0, steps.length);
  const closed = task.status === 'done' || task.status === 'cancelled';
  const handoff = task.browserHandoff ? task.questionMessageId : null;
  const jumpMessage =
    task.status === 'done'
      ? (task.finishMessageId ?? task.messageId)
      : task.status === 'needs_you'
        ? (task.questionMessageId ?? task.messageId)
        : task.status === 'failed'
          ? task.messageId
          : null;
  return (
    <article className="task-stack-panel" data-status={task.status}>
      <header className="task-stack-panel-head">
        {onBack && (
          <button
            type="button"
            className="task-stack-close task-stack-back"
            aria-label="All tasks"
            onClick={onBack}
          >
            <ChevronLeft size={16} aria-hidden="true" />
          </button>
        )}
        <h3>{task.title}</h3>
        <button
          type="button"
          className="task-stack-close"
          aria-label="Close task"
          onClick={onClose}
        >
          <ChevronDown size={16} aria-hidden="true" />
        </button>
      </header>
      {task.status === 'needs_you' && task.question && (
        <div className="task-stack-ask">
          <MessageText text={task.question} />
        </div>
      )}
      {task.status === 'failed' && (
        <div className="task-stack-failed" role="status">
          <CircleAlert size={15} aria-hidden="true" />
          <span>This task failed. Reply to try again, or stop it.</span>
        </div>
      )}
      {task.status === 'done' && task.result && (
        <div className="task-stack-result">
          <MessageText text={task.result} />
        </div>
      )}
      {live && task.status !== 'needs_you' && task.status !== 'failed' && !closed && (
        <p className="task-stack-now">
          <LiveLine item={live} history={false} />
        </p>
      )}
      {steps.length ? (
        <ol className="task-todo" data-status={task.status}>
          {steps.map((step, i) => (
            <li key={i} data-s={i < index ? 'done' : i === index && !closed ? 'current' : 'todo'}>
              <span className="task-todo-box" aria-hidden="true">
                {i < index && <Check size={10} strokeWidth={3} />}
              </span>
              <span>{step}</span>
            </li>
          ))}
        </ol>
      ) : (
        !live &&
        task.status !== 'failed' &&
        !closed &&
        task.now && <p className="task-stack-now">{task.now}</p>
      )}
      {details && task.doneWhen && (
        <div className="task-stack-details" id={`task-details-${task.id}`}>
          <span className="task-stack-details-head">Done when</span>
          <p>{task.doneWhen}</p>
        </div>
      )}
      <footer className="task-stack-panel-foot">
        {steps.length > 0 && (
          <span className="task-todo-count">
            {index} of {steps.length} done
          </span>
        )}
        <span className="task-stack-actions">
          {task.doneWhen && (
            <button
              type="button"
              aria-expanded={details}
              aria-controls={details ? `task-details-${task.id}` : undefined}
              onClick={() => {
                if (!details) captureAnalytics('task_action', { action: 'expand' });
                setDetails(!details);
              }}
            >
              {details ? 'Less' : 'Details'}
            </button>
          )}
          {handoff ? (
            <button
              type="button"
              onClick={() => {
                captureAnalytics('task_action', { action: 'open_browser' });
                focusMessage(handoff);
                onClose();
              }}
            >
              Open browser
            </button>
          ) : (
            <>
              {jumpMessage && (
                <button
                  type="button"
                  onClick={() => {
                    captureAnalytics('task_action', { action: 'show_in_chat' });
                    focusMessage(jumpMessage);
                    onClose();
                  }}
                >
                  Show in chat
                </button>
              )}
              {!closed && onReply && (
                <button
                  type="button"
                  onClick={() => {
                    captureAnalytics('task_action', { action: 'reply' });
                    onReply();
                  }}
                >
                  Reply
                </button>
              )}
            </>
          )}
          {!closed && (
            <button
              type="button"
              disabled={stopping}
              onClick={async () => {
                captureAnalytics('task_action', { action: 'stop' });
                setStopping(true);
                setError('');
                try {
                  await post(`/api/tasks/${task.id}/stop`);
                } catch (cause) {
                  setError(errorMessage(cause));
                } finally {
                  setStopping(false);
                }
              }}
            >
              {stopping ? 'Stopping…' : 'Stop'}
            </button>
          )}
        </span>
      </footer>
      {error && (
        <p className="task-stack-error" role="alert">
          {error}
        </p>
      )}
    </article>
  );
}

export function TaskChip({
  task,
  running,
  answerId,
}: {
  task: Task;
  running: boolean;
  answerId?: string;
}) {
  const inStack =
    started(task) || task.status === 'needs_you' || task.status === 'failed' || running;
  const doneTarget = task.finishMessageId ?? answerId;
  const state =
    task.status === 'needs_you'
      ? 'needs_you'
      : task.status === 'failed'
        ? 'failed'
        : inStack
          ? 'working'
          : task.status === 'done'
            ? 'done'
            : 'idle';
  const kicker =
    task.status === 'needs_you'
      ? 'Needs you'
      : task.status === 'failed'
        ? 'Task failed'
        : inStack
          ? started(task)
            ? 'Task running'
            : 'Finishing'
          : task.status === 'done'
            ? 'Task done'
            : task.status === 'cancelled'
              ? 'Task stopped'
              : 'Task waiting';
  const action = inStack
    ? task.status === 'needs_you'
      ? 'Reply'
      : 'Show'
    : task.status === 'done' && doneTarget
      ? 'See answer'
      : null;
  const link = (taskId: string | null) =>
    window.dispatchEvent(new CustomEvent('nod:hover-task', { detail: { taskId } }));
  const content = (
    <>
      <span className="task-chip-kicker">{kicker}</span>
      <span className="task-chip-title">{task.title}</span>
      {action && (
        <span className="task-chip-action">
          {action}
          <ArrowDown size={14} aria-hidden="true" />
        </span>
      )}
    </>
  );
  if (!action)
    return (
      <div className="task-chip" data-status={state}>
        {content}
      </div>
    );
  return (
    <button
      type="button"
      className="task-chip"
      data-status={state}
      aria-label={inStack ? `${action}: ${task.title}` : `See the answer to ${task.title}`}
      onPointerEnter={() => inStack && link(task.id)}
      onPointerLeave={() => link(null)}
      onFocus={() => inStack && link(task.id)}
      onBlur={() => link(null)}
      onClick={() => {
        link(null);
        if (inStack) {
          window.dispatchEvent(
            new CustomEvent('nod:open-task', { detail: { taskId: task.id }, cancelable: true }),
          );
          return;
        }
        if (doneTarget) focusMessage(doneTarget);
      }}
    >
      {content}
    </button>
  );
}
