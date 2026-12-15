import type { ClayAvatarConfig } from '../../../shared/clay-avatar';

export type ClayAvatarState =
  | 'idle'
  | 'thinking'
  | 'working'
  | 'asking'
  | 'done'
  | 'stuck'
  | 'sleeping';

export type ClayFinish = 'paper' | 'flat';

export interface ClayAvatarInstance {
  set(
    patch: Partial<ClayAvatarConfig> & { state?: ClayAvatarState },
    options?: { instant?: boolean },
  ): void;
  play(): void;
  pause(): void;
  replay(): void;
  poke(): void;
  look(target: [number, number] | null): void;
  destroy(): void;
}

export function createAvatar(
  host: HTMLElement,
  config: ClayAvatarConfig & { state?: ClayAvatarState },
  options?: {
    animated?: boolean;
    paused?: boolean;
    ground?: boolean;
    arrive?: boolean;
    bleed?: number;
  },
): ClayAvatarInstance;
export function clayAvailable(): boolean;
export function subscribeClayAvailability(listener: () => void): () => void;
export const CHARACTER_OPTIONS: Array<{ id: string; label: string }>;
export const NOD_CHARACTER: string;
export const STATES: readonly ClayAvatarState[];
export const FINISHES: Array<{ id: ClayFinish; label: string }>;
export function finish(): ClayFinish;
export function setFinish(next: ClayFinish): void;
export function onFinish(listener: (next: ClayFinish) => void): () => void;
