export const settingsSections = [
  { id: 'general', label: 'General', path: '/settings' },
  { id: 'notifications', label: 'Notifications', path: '/settings/notifications' },
  { id: 'models', label: 'Models', path: '/settings/models' },
  { id: 'voice', label: 'Voice & audio', path: '/settings/voice' },
  { id: 'memory', label: 'Memory', path: '/settings/memory' },
  { id: 'skills', label: 'Skills', path: '/settings/skills' },
  {
    id: 'computer',
    label: 'Computer use',
    path: '/settings/computer-use',
  },
  { id: 'privacy', label: 'Privacy & data', path: '/settings/privacy' },
  { id: 'usage', label: 'Usage', path: '/usage' },
  { id: 'vault', label: 'Vault', path: '/vault' },
] as const;

export function isSettingsPage(path: string) {
  return settingsSections.some((section) => section.path === path);
}
