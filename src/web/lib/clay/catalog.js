// Everything a person can pick, with its display name, in picker order.
// The renderer looks pieces up by id, so this file is the single list of what exists.

export const CHARACTERS = {
  // Placed by hand at the front of the picker
  blob: 'Blob',
  diamond: 'Diamond',
  pill: 'Pill',
  bolt: 'Lightning bolt',
  star: 'Star',
  ghost: 'Ghost',
  drop: 'Raindrop',
  cube: 'Cube',
  sphere: 'Sphere',
  clover: 'Clover',
  hexagon: 'Hexagon',
  triangle: 'Triangle',
  robot: 'Robot',
  pet: 'Pocket pet',
  rover: 'Rover',
  computer: 'Retro computer',
  'ufo-2': 'UFO',
  helmet: 'Astronaut helmet',
  // Creatures
  owl: 'Owl',
  'penguin-2': 'Penguin',
  hedgehog: 'Hedgehog',
  bear: 'Bear',
  dog: 'Dog',
  duck: 'Rubber duck',
  mushroom: 'Mushroom',
  // Objects
  floppy: 'Floppy disk',
  elephant: 'Elephant',
  octopus: 'Octopus',
  phone: 'Brick phone',
  tv: 'Television',
  monitor: 'Monitor',
  handheld: 'Handheld console',
  top: 'Spinning top',
  unicycle: 'Unicycle bot',
  'floppy-bot': 'Floppy disk',
  cloud: 'Cloud',
  // Two cuts of crystal
  'crystal-kite': 'Crystal: Kite',
  'crystal-scoop-wide': 'Crystal: Scoop',
  // Voxel
  invader: 'Invader',
  'pixel-heart': 'Heart',
  'pixel-skull': 'Skull',
  'pixel-cat': 'Cat',
  'pixel-slime': 'Slime',
  'pixel-rocket': 'Rocket',
  'pixel-cactus': 'Cactus',
  'pixel-potion': 'Potion',
  'pixel-star': 'Star',
};

// The picker shows one style at a time. Robots are the ones with a screen for
// a face. Creatures are the animals. Voxel are the ones built from cubes.
// Discarded holds the ones set aside: it comes last. Every other character is
// a shape.
export const STYLES = { shapes: 'Shapes', robots: 'Robots', creatures: 'Creatures', voxel: 'Voxel', discarded: 'Discarded' };
const IN_STYLE = { robots: ['robot', 'pet', 'phone', 'tv', 'computer', 'helmet', 'monitor', 'rover', 'handheld', 'top', 'unicycle', 'floppy-bot', 'ufo-2'], discarded: ['mushroom', 'floppy', 'crystal-kite', 'crystal-scoop-wide'], creatures: ['bear', 'dog', 'penguin-2', 'owl', 'duck', 'elephant', 'octopus', 'hedgehog'], voxel: ['invader', 'pixel-heart', 'pixel-skull', 'pixel-cat', 'pixel-slime', 'pixel-rocket', 'pixel-cactus', 'pixel-potion', 'pixel-star'] };
export const styleOf = (character) => Object.keys(IN_STYLE).find((style) => IN_STYLE[style].includes(character)) || 'shapes';

export const HEAD = {
  none: 'None',
  cap: 'Cap',
  beanie: 'Beanie',
  headband: 'Headband',
  headphones: 'Headphones',
  pencil: 'Pencil',
};

export const FACE = {
  none: 'None',
  goggles: 'Goggles',
  shades: 'Shades',
  cateye: 'Cat-eye',
};

export const BODY = {
  none: 'None',
  bowtie: 'Bow tie',
};
