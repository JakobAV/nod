import type { Schedule, Task } from '../../shared/contracts';
import { routeModel, type WorkUsageResponse } from '../../shared/models';
import type { Bot } from '../../shared/bots';
import { useModels } from '../hooks/use-models';
import { usePageData } from '../hooks/use-page-data';
import { money } from '../lib/money';
import { ModelPicker } from './models';
import {
  botTarget,
  kindNames,
  modelOf,
  scheduleTarget,
  taskTarget,
  workUsagePath,
} from './model-targets';

export function WorkModel({ task }: { task: Task }) {
  const models = useModels();
  const usage = usePageData<WorkUsageResponse>(workUsagePath);
  const data = models.data;
  const kind = task.work;
  if (!data || !kind) return null;
  const current = routeModel(data, kind, { task: task.model, schedule: task.scheduleModel });
  if (!current) return null;
  const chosen = modelOf(data, current.selection);
  const follows =
    current.follows === 'task'
      ? 'its own choice'
      : current.follows === 'schedule'
        ? 'same as its schedule'
        : current.follows === 'light'
          ? `same as ${kindNames[kind]}, the light model`
          : `same as ${kindNames[kind]}`;
  return (
    <div className="work-model">
      <span className="work-model-label">Model</span>
      <span className="work-model-value">
        <strong>{chosen?.name ?? 'Model unavailable'}</strong> · {follows}
      </span>
      <ModelPicker
        manageConnections={false}
        target={taskTarget(data, { ...task, work: kind }, usage.data?.tasks[task.id])}
        label="Change"
        appearance="quiet"
      />
    </div>
  );
}

export function ScheduleCost({ schedule }: { schedule: Schedule }) {
  const models = useModels();
  const usage = usePageData<WorkUsageResponse>(workUsagePath);
  const data = models.data;
  const current = data && routeModel(data, 'schedule', { schedule: schedule.model });
  const name = data && current ? modelOf(data, current.selection)?.name : undefined;
  const spent = usage.data?.schedules[schedule.id];
  const recent = spent ? spent.agentUsd + spent.otherUsd : 0;
  if (schedule.kind !== 'recurring' && recent <= 0) return null;
  return (
    <div className="work-model">
      <span className="work-model-label">Expected cost</span>
      <span className="work-model-value">
        {schedule.monthlyUsd !== null ? (
          <>
            <strong>≈{money(schedule.monthlyUsd)} a month</strong>
            {schedule.runUsd !== null && ` (≈${money(schedule.runUsd)} a run)`}
            {name && ` on ${name}`}
            {recent > 0 && ` · ${money(recent)} in the last 30 days`}
          </>
        ) : schedule.kind === 'recurring' ? (
          <>
            <strong>No estimate yet</strong>
            {recent > 0 && ` · ${money(recent)} in the last 30 days`}
          </>
        ) : (
          <>
            <strong>{money(recent)}</strong> in the last 30 days
          </>
        )}
      </span>
    </div>
  );
}

export function ScheduleModel({ schedule }: { schedule: Schedule }) {
  const models = useModels();
  const usage = usePageData<WorkUsageResponse>(workUsagePath);
  const data = models.data;
  if (!data) return null;
  const current = routeModel(data, 'schedule', { schedule: schedule.model });
  if (!data.connections.some((item) => item.status === 'connected')) return null;
  return (
    <ModelPicker
      manageConnections={false}
      target={scheduleTarget(data, schedule, usage.data?.schedules[schedule.id])}
      label={current && !modelOf(data, current.selection) ? 'Model unavailable' : undefined}
    />
  );
}

export function BotModel({ bot }: { bot: Bot }) {
  const data = useModels().data;
  if (!data) return null;
  return <ModelPicker manageConnections={false} target={botTarget(data, bot)} />;
}

export function NodModelName() {
  const models = useModels();
  const data = models.data;
  return <>{data ? (modelOf(data, data.selection)?.name ?? 'Model unavailable') : '…'}</>;
}
