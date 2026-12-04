interface StreamState {
  threadId: string;
  active: Record<string, { turnId: string; text: string }>;
  completed: string[];
}

export type StreamDelta = {
  turnId: string;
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
      threadId?: string;
    }
  | { type: 'thread'; threadId: string };

export const initialStreamState: StreamState = {
  threadId: '',
  active: {},
  completed: [],
};
const completedStreamLimit = 512;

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
      [id]: { turnId: action.turnId, text: (current?.text ?? '') + action.text },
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
    return closeStreams(state, [
      ...action.streamIds,
      ...Object.entries(state.active)
        .filter(([, stream]) => discarded.has(stream.turnId))
        .map(([id]) => id),
    ]);
  }
  return applyDelta(state, action);
}
