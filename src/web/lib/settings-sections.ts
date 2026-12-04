import { Bell, Brain, KeyRound, Mic, Monitor, Settings, ShieldCheck } from '../components/icons';

export const settingsSections = [
  { id: 'general', label: 'General', path: '/settings', icon: Settings },
  { id: 'notifications', label: 'Notifications', path: '/settings/notifications', icon: Bell },
  { id: 'models', label: 'Models', path: '/settings/models', icon: KeyRound },
  { id: 'voice', label: 'Voice & audio', path: '/settings/voice', icon: Mic },
  { id: 'memory', label: 'Memory', path: '/settings/memory', icon: Brain },
  {
    id: 'computer',
    label: 'Computer use',
    path: '/settings/computer-use',
    icon: Monitor,
  },
  { id: 'privacy', label: 'Privacy & data', path: '/settings/privacy', icon: ShieldCheck },
] as const;

export function isSettingsPage(path: string) {
  return settingsSections.some((section) => section.path === path);
}
