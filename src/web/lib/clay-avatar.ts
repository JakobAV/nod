import { useSyncExternalStore } from 'react';
import type { BotStatus } from '../../shared/bots';
import {
  clayAvailable,
  finish,
  onFinish,
  subscribeClayAvailability,
  type ClayAvatarState,
} from './clay/avatar.js';

export {
  createAvatar,
  clayAvailable,
  subscribeClayAvailability,
  CHARACTER_OPTIONS as clayCharacterOptions,
  STATES as clayStates,
  FINISHES as clayFinishes,
  setFinish as setClayFinish,
} from './clay/avatar.js';
export { COLORS as clayColors, roles as clayRoles } from './clay/palette.js';
export type { ClayAvatarInstance, ClayAvatarState, ClayFinish } from './clay/avatar.js';
export type { ClayColorEntry } from './clay/palette.js';

export function useClayAvailable(): boolean {
  return useSyncExternalStore(subscribeClayAvailability, clayAvailable);
}

export function useClayFinish() {
  return useSyncExternalStore(onFinish, finish);
}

export function clayStateOf(status?: BotStatus): ClayAvatarState {
  if (status === 'working') return 'working';
  if (status === 'needs_you') return 'asking';
  if (status === 'failed') return 'stuck';
  return 'idle';
}
