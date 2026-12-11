import { useContext } from 'react';
import { ChatBot, focusMessage } from '../lib/bots';
import { ArrowDown } from 'lucide-react';
import type { Task } from '../../shared/contracts';

const started = (task: Task) => task.status === 'queued' || task.status === 'working';

export function TaskChip({
  task,
  running,
  answerId,
}: {
  task: Task;
  running: boolean;
  answerId?: string;
}) {
  const botId = useContext(ChatBot);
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
        if (doneTarget) focusMessage(doneTarget, botId);
      }}
    >
      {content}
    </button>
  );
}
