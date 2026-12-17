// Mono, folded the way the other characters are: the same mark (a ring, a
// white face and a dot a third of the ring across), but with ten uneven sides
// in place of a smooth circle, a body as deep as its neighbours', and one of
// those sides flat on the ground. Kept beside the original so the two can be
// compared.
import { solid, hoop, wobble } from './mesh.js';
import { dot, swing } from './mono.js';

// The ground, as in models.js (which imports this file, so it can't be asked).
const FLOOR = -0.48;
const SIDES = 10;
// The mark's 3:2:1: the ring, the face and the dot.
const RING = 0.475, FACE = RING * 2 / 3, DOT = RING / 3;
// High enough that the ring's bottom side lies on the ground.
const CY = FLOOR + RING * Math.cos(Math.PI / SIDES);

const rim = (z, r, phase, n = SIDES) => hoop(z, r, r, n, phase, 0, CY);
// Hand-made unevenness that leaves the side it stands on flat on the ground.
const uneven = (points, seed) => wobble(points, 0.007, seed).map((p, i) => (points[i][1] < FLOOR + 0.001 ? [p[0], FLOOR, p[2]] : p));

// ring, face and ball say which card each is cut from.
const parts = (ring, face, ball = {}) => () => {
  // A thick puck: a small flat back, a shoulder, the band it stands on, and a
  // bevel up to its flat front. Every other ring of points is half a step
  // round, so the card between them folds into triangles.
  const body = solid(uneven([
    ...rim(-0.26, 0.26, 0, 6),
    ...rim(-0.2, 0.42, 0),
    ...rim(-0.1, RING, 0.5),
    ...rim(0.09, RING, 0.5),
    ...rim(0.165, 0.41, 0),
  ], 'mono folded'), ring);
  // The face stands a card's thickness proud of the ring, and is creased once:
  // a flat middle for the eyes, and a shallow slope down to its edge.
  const middle = uneven(rim(0, 0.23, 0, 8), 'mono folded face').map(([x, y]) => [x, y, 0.215]);
  const front = solid([...rim(0.15, FACE + 0.008, 0.5), ...uneven(rim(0.195, FACE, 0.5), 'mono folded edge'), ...middle], { face: true, ...face });
  // The mark's dot, on the upper right shoulder, where it sways as Nod moves.
  const at = [0.334, CY + 0.387, 0.14];
  return [body, front, dot(at, DOT, { ...swing([at[0] * 0.78, at[1] - 0.08, at[2] - 0.05], 0.48), ...ball })];
};

const eye = [0.111, CY - 0.011, 0.045, 1.22];

export const monoFolded = {
  eye,
  // The ring is the mark: it stays black on every colour of sheet, black included.
  black: true,
  parts: parts({ card: true }, { pale: true, tone: 0.137 }),
  // On a dark page a black ring would be lost, so the ring is cut from the
  // coloured sheet and the dot from white, round a black face with white eyes.
  dark: { eye, black: true, parts: parts({}, { card: true }, { pale: true }) },
};
