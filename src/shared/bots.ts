import { z } from 'zod';
import { isClayAvatar } from './clay-avatar.ts';
import { isMessageReaction } from './emoji.ts';
import type { ModelSelection } from './models';

export const botEmojis = ['🧾', '🔭', '🍳', '🗓️', '✈️', '🏡', '🎓', '💪', '🧩'] as const;
export const botNames = [
  'Scout',
  'Penny',
  'Atlas',
  'Milo',
  'Juno',
  'Pip',
  'Nova',
  'Theo',
  'Luna',
  'Kit',
  'Ziggy',
  'Bea',
  'Rocco',
  'Mabel',
  'Finn',
  'Olive',
  'Arlo',
  'Wren',
  'Tess',
  'Hugo',
  'Poppy',
  'Clem',
  'Remy',
  'Skye',
] as const;
export const botNameLimit = 24;

export function pickBotName(usedNames: readonly string[]) {
  const used = new Set(usedNames.map((name) => name.trim().toLowerCase()));
  const free = botNames.filter((name) => !used.has(name.toLowerCase()));
  const choices = free.length ? free : botNames;
  return choices[Math.floor(Math.random() * choices.length)]!;
}
export const botJobLimit = 80;
export const botInstructionsLimit = 2000;
export const botGreetingLimit = 600;
const uploaded =
  /^\/api\/artifacts\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

export const botAvatarSchema = z.union([
  z.literal(''),
  z.string().refine(isClayAvatar, 'Choose a valid avatar.'),
  z.string().refine(isMessageReaction, 'Choose one emoji.'),
  z.string().regex(uploaded),
]);
export const avatarUpload = (avatar: string) => uploaded.exec(avatar)?.[1];

export type BotAvatar = z.infer<typeof botAvatarSchema>;
export type BotStatus = 'idle' | 'working' | 'needs_you' | 'failed';

export interface Bot {
  id: string;
  name: string;
  job: string;
  instructions: string;
  avatar: BotAvatar;
  model: ModelSelection;
  createdAt: string;
  status: BotStatus;
  question: string | null;
  lastMessage: { from: 'owner' | 'bot'; text: string; at: string } | null;
  latestReply: { id: string; at: string } | null;
}

export function botName(value: string) {
  const name = value.replace(/\s+/gu, ' ').trim();
  return name && name.length <= botNameLimit ? name : null;
}
