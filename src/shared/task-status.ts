import type { Task, TaskCancelReason, TaskStatus } from './contracts.ts';

export const taskLabels: Record<TaskStatus, string> = {
  queued: 'Queued',
  failed: 'Failed',
  working: 'Working',
  needs_you: 'Needs you',
  waiting: 'Waiting',
  scheduled: 'Checking back',
  done: 'Done',
  cancelled: 'Stopped',
};

export const taskCancelReasons: Record<TaskCancelReason, string> = {
  owner_stopped: 'You stopped this task.',
  owner_stopped_all: 'You stopped all work in chat.',
  owner_stopped_bot: "You stopped this bot's work.",
  question_dismissed: 'You dismissed its question.',
  nod_stopped: 'Nod stopped this task from chat.',
  nod_stopped_all: 'Nod stopped it with the other open work in its chat.',
  nod_closed: 'Nod closed this task without finishing it.',
  chat_cleared: 'The chat was cleared.',
  bot_removed: 'Its bot was removed.',
  schedule_changed: 'Its schedule was changed, paused or deleted, or started a new run.',
};

export function taskHeadline(task: Task) {
  if (task.status === 'done') return task.result || 'Finished without a result.';
  if (task.status === 'cancelled')
    return task.result || (task.cancelReason ? taskCancelReasons[task.cancelReason] : task.now);
  if (task.status === 'needs_you') return task.question ?? 'Reply to continue this task.';
  if (task.status === 'failed') return 'This task failed. Reply to continue, or stop the task.';
  return task.now;
}
