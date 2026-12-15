export const clayCharacters = [
  'drop',
  'ball',
  'ghost',
  'heart',
  'flower',
  'planet',
  'crystal',
  'pencil',
  'fox',
  'cat',
  'dog',
  'owl',
  'frog',
  'penguin',
  'duck',
] as const;

export const clayColors = [
  'pink',
  'tangerine',
  'butter',
  'leaf',
  'mint',
  'sky',
  'iris',
  'ink',
] as const;

export type ClayCharacter = (typeof clayCharacters)[number] | 'nod';
export type ClayColor = (typeof clayColors)[number];

export interface ClayAvatarConfig {
  character: ClayCharacter;
  color: ClayColor;
}

export const defaultNodClayAvatar: ClayAvatarConfig = { character: 'nod', color: 'pink' };
export const defaultBotClayAvatar: ClayAvatarConfig = { character: 'ball', color: 'pink' };

const formerLookalikes: Record<string, ClayCharacter> = {
  sphere: 'ball',
  diamond: 'crystal',
  'crystal-kite': 'crystal',
  'crystal-scoop-wide': 'crystal',
  clover: 'flower',
  bear: 'dog',
  'penguin-2': 'penguin',
  'pixel-heart': 'heart',
  'pixel-cat': 'cat',
};

const formerCharacters = new Set([
  'blob',
  'pill',
  'bolt',
  'star',
  'cube',
  'hexagon',
  'triangle',
  'robot',
  'pet',
  'rover',
  'computer',
  'ufo-2',
  'helmet',
  'mushroom',
  'floppy',
  'elephant',
  'octopus',
  'hedgehog',
  'phone',
  'tv',
  'monitor',
  'handheld',
  'top',
  'unicycle',
  'floppy-bot',
  'cloud',
  'invader',
  'pixel-skull',
  'pixel-slime',
  'pixel-rocket',
  'pixel-cactus',
  'pixel-potion',
  'pixel-star',
]);

function formerCharacter(saved: string, value: string): ClayCharacter | null {
  if (Object.hasOwn(formerLookalikes, saved)) return formerLookalikes[saved]!;
  if (!formerCharacters.has(saved)) return null;
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
  return clayCharacters[(hash >>> 0) % clayCharacters.length]!;
}

const characterSet = new Set<string>(clayCharacters);
const colorSet = new Set<string>(clayColors);
const formerAccessory = /^[hfb]=[a-z]+$/;

export function formatClayAvatar(config: ClayAvatarConfig): string {
  return `clay:${config.character}:${config.color}`;
}

export function parseClayAvatar(value: string): ClayAvatarConfig | null {
  if (!value.startsWith('clay:')) return null;
  const [, saved, color, ...rest] = value.split(':');
  if (!saved || !color || !colorSet.has(color) || rest.length > 3) return null;
  if (!rest.every((part) => formerAccessory.test(part))) return null;
  const character = characterSet.has(saved)
    ? (saved as ClayCharacter)
    : formerCharacter(saved, value);
  if (!character) return null;
  return { character, color: color as ClayColor };
}

export function isClayAvatar(value: string): boolean {
  return parseClayAvatar(value) !== null;
}

export const defaultBotClayPresets: readonly string[] = [
  'owl:mint',
  'fox:tangerine',
  'duck:butter',
  'dog:sky',
  'cat:iris',
  'frog:leaf',
  'ghost:ink',
  'penguin:sky',
  'flower:pink',
].map((preset) => `clay:${preset}`);

export function pickBotClayAvatar(usedAvatars: readonly string[]): string {
  const used = new Set(usedAvatars);
  const free = defaultBotClayPresets.filter((preset) => !used.has(preset));
  const choices = free.length ? free : defaultBotClayPresets;
  return choices[Math.floor(Math.random() * choices.length)]!;
}
