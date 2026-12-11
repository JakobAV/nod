import type { ClayAvatarConfig } from '../../../shared/clay-avatar';

export type ClayAvatarState =
  | 'idle'
  | 'thinking'
  | 'working'
  | 'asking'
  | 'done'
  | 'stuck'
  | 'sleeping';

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

export interface ClayOptionGroup {
  key: 'character' | 'head' | 'face' | 'body';
  label: string;
  items: Array<{ id: string; label: string }>;
}

export function createAvatar(
  host: HTMLElement,
  config: ClayAvatarConfig & { state?: ClayAvatarState },
  options?: {
    animated?: boolean;
    paused?: boolean;
    ground?: boolean;
    ghost?: boolean;
    bleed?: number;
  },
): ClayAvatarInstance;
export function clayAvailable(): boolean;
export function subscribeClayAvailability(listener: () => void): () => void;
export const OPTIONS: ClayOptionGroup[];
export const STYLES: Record<string, string>;
export function styleOf(character: string): string;
export const STATES: readonly ClayAvatarState[];
