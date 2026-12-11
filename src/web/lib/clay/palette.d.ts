import type { ClayAvatarConfig } from '../../../shared/clay-avatar';

export interface ClayColorEntry {
  id: ClayAvatarConfig['color'];
  label: string;
  base: string;
  shade: string;
  line: string;
  onLine: string;
  light: string;
}

export const COLORS: ClayColorEntry[];
export function roles(id: string): ClayColorEntry;
