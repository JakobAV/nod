import type { ClayAvatarConfig } from '../../../shared/clay-avatar';

export interface ClayColorEntry {
  id: ClayAvatarConfig['color'];
  label: string;
  base: string;
  ramp: string[];
  ink: string;
}

export const COLORS: ClayColorEntry[];
export function roles(id: string): ClayColorEntry;
