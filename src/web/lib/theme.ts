import { changeTheme } from './theme-state';
import { analyticsForCurrentSession } from './analytics';
export { applyAccountTheme, initializeTheme, currentTheme, subscribeTheme } from './theme-state';
export function setTheme(theme: 'system' | 'light' | 'dark') {
  return changeTheme(theme, analyticsForCurrentSession());
}
