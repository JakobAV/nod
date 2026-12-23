import type { AccountTheme, AccountUser, ToolOutputRetentionDays } from '../../shared/account';

export type AccountTab =
  | 'General'
  | 'Notifications'
  | 'Models'
  | 'Voice & audio'
  | 'Memory'
  | 'Skills'
  | 'Computer use'
  | 'Privacy & data'
  | 'Usage'
  | 'Vault';
export interface AccountControls {
  user: AccountUser;
  analyticsId?: string;
  theme: AccountTheme;
  usageData: boolean;
  traces?: boolean;
  teamBotsNotified: boolean;
  teamBotsDismissed: boolean;
  botsIntroSeen: boolean;
  toolOutputRetentionDays?: ToolOutputRetentionDays;
  saving: boolean;
  onSettings(tab: AccountTab, trigger?: HTMLElement): void;
  onTheme(theme: AccountTheme): Promise<void>;
  onUsageData(usageData: boolean): Promise<void>;
  onTraces(traces: boolean): Promise<void>;
  onTeamBotsNotify(): Promise<void>;
  onTeamBotsDismiss(): Promise<void>;
  onBotsIntroSeen(): Promise<void>;
  onToolOutputRetention?(days: ToolOutputRetentionDays): Promise<void>;
}
