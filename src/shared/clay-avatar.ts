export const clayCharacters = [
  'blob',
  'diamond',
  'pill',
  'bolt',
  'star',
  'ghost',
  'drop',
  'cube',
  'sphere',
  'clover',
  'hexagon',
  'triangle',
  'robot',
  'pet',
  'rover',
  'computer',
  'ufo-2',
  'helmet',
  'bear',
  'dog',
  'penguin-2',
  'duck',
  'mushroom',
  'floppy',
  'owl',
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
  'crystal-kite',
  'crystal-scoop-wide',
  'invader',
  'pixel-heart',
  'pixel-skull',
  'pixel-cat',
  'pixel-slime',
  'pixel-rocket',
  'pixel-cactus',
  'pixel-potion',
  'pixel-star',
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

export const clayHeadAccessories = [
  'none',
  'cap',
  'beanie',
  'headband',
  'headphones',
  'pencil',
] as const;

export const clayFaceAccessories = ['none', 'goggles', 'shades', 'cateye'] as const;

export const clayBodyAccessories = ['none', 'bowtie'] as const;

export type ClayCharacter = (typeof clayCharacters)[number];
export type ClayColor = (typeof clayColors)[number];
export type ClayHeadAccessory = (typeof clayHeadAccessories)[number];
export type ClayFaceAccessory = (typeof clayFaceAccessories)[number];
export type ClayBodyAccessory = (typeof clayBodyAccessories)[number];

export interface ClayAvatarConfig {
  character: ClayCharacter;
  color: ClayColor;
  head: ClayHeadAccessory;
  face: ClayFaceAccessory;
  body: ClayBodyAccessory;
}

export const defaultNodClayAvatar: ClayAvatarConfig = {
  character: 'blob',
  color: 'pink',
  head: 'cap',
  face: 'none',
  body: 'none',
};

const characterSet = new Set<string>(clayCharacters);
const colorSet = new Set<string>(clayColors);
const headSet = new Set<string>(clayHeadAccessories);
const faceSet = new Set<string>(clayFaceAccessories);
const bodySet = new Set<string>(clayBodyAccessories);

const bareStyles = new Set<string>([
  'robot',
  'pet',
  'phone',
  'tv',
  'computer',
  'helmet',
  'monitor',
  'rover',
  'handheld',
  'top',
  'unicycle',
  'floppy-bot',
  'ufo-2',
  'invader',
  'pixel-heart',
  'pixel-skull',
  'pixel-cat',
  'pixel-slime',
  'pixel-rocket',
  'pixel-cactus',
  'pixel-potion',
  'pixel-star',
]);

const creatures = new Set<string>([
  'bear',
  'dog',
  'penguin-2',
  'owl',
  'duck',
  'elephant',
  'octopus',
  'hedgehog',
]);
const creatureWear = new Set<string>(['pencil', 'goggles', 'shades', 'cateye']);

export function clayCanWear(character: string) {
  return !bareStyles.has(character);
}

export function clayCanWearItem(character: string, item: string) {
  if (!clayCanWear(character)) return false;
  return !creatures.has(character) || creatureWear.has(item);
}

export function clayFitAccessories(config: ClayAvatarConfig): ClayAvatarConfig {
  const fits = (item: string) => item === 'none' || clayCanWearItem(config.character, item);
  return {
    ...config,
    head: fits(config.head) ? config.head : 'none',
    face: fits(config.face) ? config.face : 'none',
    body: fits(config.body) ? config.body : 'none',
  };
}

export function formatClayAvatar(config: ClayAvatarConfig): string {
  const { head, face, body } = clayFitAccessories(config);
  const parts = [`clay:${config.character}:${config.color}`];
  if (head !== 'none') parts.push(`h=${head}`);
  if (face !== 'none') parts.push(`f=${face}`);
  if (body !== 'none') parts.push(`b=${body}`);
  return parts.join(':');
}

export function parseClayAvatar(value: string): ClayAvatarConfig | null {
  if (!value.startsWith('clay:')) return null;
  const parts = value.split(':');
  if (parts.length < 3 || parts.length > 6) return null;
  const [, character, color, ...rest] = parts;
  if (!character || !color || !characterSet.has(character) || !colorSet.has(color)) return null;
  if (!clayCanWear(character) && rest.length > 0) return null;
  let head: ClayHeadAccessory = 'none';
  let face: ClayFaceAccessory = 'none';
  let body: ClayBodyAccessory = 'none';
  const seen = new Set<string>();
  for (const part of rest) {
    const eq = part.indexOf('=');
    if (eq !== 1) return null;
    const slot = part[0]!;
    const item = part.slice(2);
    if (item === 'none' || seen.has(slot)) return null;
    seen.add(slot);
    if (slot === 'h' && headSet.has(item)) head = item as ClayHeadAccessory;
    else if (slot === 'f' && faceSet.has(item)) face = item as ClayFaceAccessory;
    else if (slot === 'b' && bodySet.has(item)) body = item as ClayBodyAccessory;
    else return null;
  }
  return clayFitAccessories({
    character: character as ClayCharacter,
    color: color as ClayColor,
    head,
    face,
    body,
  });
}

export function isClayAvatar(value: string): boolean {
  return parseClayAvatar(value) !== null;
}

export const defaultBotClayPresets: readonly string[] = [
  'bear:mint',
  'owl:sky',
  'robot:tangerine',
  'ghost:iris',
  'hedgehog:leaf',
  'star:butter',
  'dog:tangerine',
  'clover:mint',
  'duck:butter',
].map((preset) => `clay:${preset}`);

export function pickBotClayAvatar(usedAvatars: readonly string[]): string {
  const used = new Set(usedAvatars);
  const free = defaultBotClayPresets.filter((preset) => !used.has(preset));
  const choices = free.length ? free : defaultBotClayPresets;
  return choices[Math.floor(Math.random() * choices.length)]!;
}
