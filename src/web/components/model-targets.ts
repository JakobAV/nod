import type { Schedule, Task } from '../../shared/contracts';
import type { Bot } from '../../shared/bots';
import {
  canReuseWorkCost,
  repriceUsd,
  routeModel,
  type ModelLane,
  type ModelSelection,
  type ModelsResponse,
  type WorkKind,
  type WorkUsage,
} from '../../shared/models';
import { api, errorMessage } from '../lib/api';
import { pageDataCache } from '../lib/page-data-cache';
import { schedulesPath } from '../lib/schedule-reconciliation';
import type { ModelTarget } from './models';

export const workUsagePath = '/api/usage/work';
export const kindNames: Record<WorkKind, string> = {
  chat: 'chat',
  schedule: 'schedules',
  background: 'Nod’s own work',
};

export function modelOf(data: ModelsResponse, choice: ModelSelection | null | undefined) {
  return data.connections
    .find((item) => item.id === choice?.connectionId)
    ?.models.find((item) => item.id === choice?.modelId);
}

export const unavailableLabel = 'an unavailable model';

export function kept(data: ModelsResponse, choice: ModelSelection | null | undefined) {
  return choice && data.connections.some((item) => item.id === choice.connectionId) ? choice : null;
}

export function sameModelSelection(
  a: ModelSelection | null | undefined,
  b: ModelSelection | null | undefined,
) {
  return (
    a?.connectionId === b?.connectionId && a?.modelId === b?.modelId && a?.effort === b?.effort
  );
}

async function saved<T>(path: string, body: unknown, update: (value: T) => void) {
  try {
    update(await api<T>(path, { method: 'PUT', body: JSON.stringify(body) }));
    void pageDataCache.refresh(workUsagePath, true);
    return true as const;
  } catch (cause) {
    return errorMessage(cause);
  }
}

export function laneTarget(
  data: ModelsResponse,
  lane: ModelLane,
  usage: WorkUsage | undefined,
): ModelTarget {
  const value = data.routes?.[lane] ?? null;
  return {
    title: 'Model for schedules and work Nod starts on its own',
    value: value === 'light' ? value : kept(data, value),
    defaults: [
      { value: null, label: 'The same model', model: data.selection },
      ...(data.light
        ? [{ value: 'light' as const, label: 'The light model', model: data.light }]
        : []),
    ],
    usage,
    save: (route) =>
      saved<ModelsResponse>('/api/models/routes', { lane, route }, (result) =>
        pageDataCache.update('/api/models', () => result),
      ),
  };
}

export function backupTarget(data: ModelsResponse, index: number): ModelTarget {
  const list = data.backups ?? [];
  return {
    title: index < list.length ? `Backup model ${index + 1}` : 'Add a backup model',
    value: list[index] ?? null,
    defaults: index < list.length ? [{ value: null, label: 'No backup', model: null }] : [],
    save: (choice) => {
      const next = [...list];
      if (choice && choice !== 'light') next[index] = choice;
      else next.splice(index, 1);
      return saved<ModelsResponse>('/api/models/backups', { backups: next }, (result) =>
        pageDataCache.update('/api/models', () => result),
      );
    },
  };
}

export function scheduleTarget(
  data: ModelsResponse,
  schedule: Schedule,
  usage: WorkUsage | undefined,
): ModelTarget {
  return {
    title: `Model for ${schedule.title}`,
    value: kept(data, schedule.model),
    defaults: [
      {
        value: null,
        label: 'Same as schedules',
        model: routeModel(data, 'schedule')?.selection ?? null,
      },
    ],
    usage,
    save: (model) =>
      saved<Schedule>(
        `${schedulesPath}/${encodeURIComponent(schedule.id)}/model`,
        { model },
        (result) =>
          pageDataCache.update<Schedule[]>(
            schedulesPath,
            (items) => items?.map((item) => (item.id === result.id ? result : item)) ?? items,
          ),
      ),
  };
}

export function taskTarget(
  data: ModelsResponse,
  task: Task & { work: WorkKind },
  usage: WorkUsage | undefined,
): ModelTarget {
  return {
    title: `Model for ${task.title}`,
    value: kept(data, task.model),
    defaults: [
      {
        value: null,
        label: task.scheduleModel ? 'Same as its schedule' : `Same as ${kindNames[task.work]}`,
        model: routeModel(data, task.work, { schedule: task.scheduleModel })?.selection ?? null,
      },
    ],
    usage,
    save: (model) =>
      saved<Task>(`/api/tasks/${encodeURIComponent(task.id)}/model`, { model }, (result) =>
        pageDataCache.update<Task[]>(
          '/api/tasks',
          (items) => items?.map((item) => (item.id === result.id ? result : item)) ?? items,
        ),
      ),
  };
}

export function botTarget(data: ModelsResponse, bot: Bot): ModelTarget {
  return {
    title: `Model for ${bot.name}`,
    value: kept(data, bot.model),
    defaults: [],
    save: async (model) => {
      if (!model || model === 'light') return 'Choose a model.';
      try {
        await api<Bot>(`/api/bots/${encodeURIComponent(bot.id)}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ model }),
        });
        window.dispatchEvent(new Event('nod:bots-changed'));
        void pageDataCache.refresh(workUsagePath, true);
        return true;
      } catch (cause) {
        return errorMessage(cause);
      }
    },
  };
}

export function estimateModelChoices(
  data: ModelsResponse,
  parts: Array<{ usage: WorkUsage | undefined; model: ModelSelection | null | undefined }>,
) {
  let recorded = 0;
  let projected = 0;
  const unpriced = new Set<string>();
  for (const { usage, model } of parts) {
    const spent = usage ? usage.agentUsd + usage.otherUsd : 0;
    if (!usage || spent <= 0) continue;
    recorded += spent;
    const choice = modelOf(data, model);
    if (choice && canReuseWorkCost(usage, choice.id, choice.pricing)) {
      projected += spent;
      continue;
    }
    const value = choice && repriceUsd(usage, choice.pricing, choice.audio);
    if (value === null || value === undefined) unpriced.add(choice?.name ?? unavailableLabel);
    else projected += value;
  }
  return { recorded, projected, unpriced: [...unpriced] };
}
