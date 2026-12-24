import type { AppState } from '../../shared/contracts';

export interface ActiveStream {
  turnId: string;
  botId: string | null;
  text: string;
}

interface StreamState {
  threadId: string;
  active: Record<string, ActiveStream>;
  completed: string[];
  clearedAt?: string | null;
}

export type StreamDelta = {
  turnId: string;
  botId?: string | null;
  text: string;
  streamId?: string;
  done?: boolean;
  threadId?: string;
};

export type StreamAction =
  | ({ type: 'delta' } & StreamDelta)
  | { type: 'deltas'; items: StreamDelta[] }
  | {
      type: 'persisted';
      streamIds: string[];
      discardedTurnIds?: string[];
      activeBotIds?: string[];
      clearedAt?: string | null;
      finishedTurnIds?: string[];
      botId?: string;
      threadId?: string;
    }
  | { type: 'thread'; threadId: string };

export const initialStreamState: StreamState = {
  threadId: '',
  active: {},
  completed: [],
};
const completedStreamLimit = 512;

export function persistedStreams(state: AppState): StreamAction {
  return {
    type: 'persisted',
    threadId: state.threadId,
    streamIds: state.messages.flatMap((message) => (message.streamId ? [message.streamId] : [])),
    discardedTurnIds: state.turns
      .filter((turn) => turn.status === 'failed' || turn.status === 'cancelled')
      .map((turn) => turn.id),
    activeBotIds: (state.bots ?? []).map((bot) => bot.id),
    clearedAt: state.chatClearedAt ?? null,
    finishedTurnIds: state.turns
      .filter((turn) => turn.status === 'succeeded')
      .map((turn) => turn.id),
  };
}

export function streamsForChat(
  active: Record<string, ActiveStream>,
  botId: string | null,
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [id, stream] of Object.entries(active)) {
    if ((stream.botId ?? null) === botId) result[id] = stream.text;
  }
  return result;
}

function closeStreams(state: StreamState, ids: string[]): StreamState {
  if (!ids.length) return state;
  const closed = new Set(ids);
  const completed = [...state.completed.filter((id) => !closed.has(id)), ...closed].slice(
    -completedStreamLimit,
  );
  const active = Object.fromEntries(Object.entries(state.active).filter(([id]) => !closed.has(id)));
  return { ...state, active, completed };
}

function applyDelta(state: StreamState, action: StreamDelta): StreamState {
  const threadId = action.threadId ?? state.threadId;
  if (threadId !== state.threadId) {
    if (state.threadId) return state;
    state = { threadId, active: {}, completed: [] };
  }
  const id = action.streamId || `turn:${action.turnId}`;
  if (action.done) return closeStreams(state, [id]);
  if (!action.text || state.completed.includes(id)) return state;
  const current = state.active[id];
  if (current && current.turnId !== action.turnId) return state;
  return {
    ...state,
    active: {
      ...state.active,
      [id]: {
        turnId: action.turnId,
        botId: action.botId !== undefined ? (action.botId ?? null) : (current?.botId ?? null),
        text: (current?.text ?? '') + action.text,
      },
    },
  };
}

export function streamReducer(state: StreamState, action: StreamAction): StreamState {
  if (action.type === 'deltas') {
    let next = state;
    for (const item of action.items) next = applyDelta(next, item);
    return next;
  }
  const threadId = action.threadId ?? state.threadId;
  if (threadId !== state.threadId) {
    if (action.type === 'delta' && state.threadId) return state;
    state = { threadId, active: {}, completed: [] };
  }
  if (action.type === 'thread') return state;
  if (action.type === 'persisted') {
    const discarded = new Set(action.discardedTurnIds ?? []);
    const activeBots = action.activeBotIds ? new Set(action.activeBotIds) : null;
    const onlyBot = action.botId;
    const cleared =
      action.clearedAt !== undefined &&
      state.clearedAt !== undefined &&
      action.clearedAt !== state.clearedAt;
    const finished = new Set(action.finishedTurnIds ?? []);
    if (action.clearedAt !== undefined) state = { ...state, clearedAt: action.clearedAt };
    return closeStreams(state, [
      ...action.streamIds,
      ...Object.entries(state.active)
        .filter(([, stream]) => {
          if (onlyBot !== undefined && stream.botId !== onlyBot) return false;
          return (
            discarded.has(stream.turnId) ||
            (cleared && stream.botId === null && finished.has(stream.turnId)) ||
            (activeBots !== null && stream.botId !== null && !activeBots.has(stream.botId))
          );
        })
        .map(([id]) => id),
    ]);
  }
  return applyDelta(state, action);
}
