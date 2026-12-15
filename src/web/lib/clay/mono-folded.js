import { solid, hoop, wobble, move } from './mesh.js';

const swing = (pivot, k = 0.75) => ({ free: true, sway: { pivot, k } });

function dot(at, r, paper = {}) {
  return solid(move([
    ...hoop(0, r, r, 10),
    ...hoop(r * 0.78, r * 0.68, r * 0.68, 5, 0.25),
    ...hoop(-r * 0.78, r * 0.68, r * 0.68, 5, 0.75),
    [0, 0, r], [0, 0, -r],
  ], at), { tone: 0.06, ...paper });
}

const FLOOR = -0.48;
const SIDES = 10;
const RING = 0.475, FACE = RING * 2 / 3, DOT = RING / 3;
const CY = FLOOR + RING * Math.cos(Math.PI / SIDES);

const rim = (z, r, phase, n = SIDES) => hoop(z, r, r, n, phase, 0, CY);
const uneven = (points, seed) => wobble(points, 0.007, seed).map((p, i) => (points[i][1] < FLOOR + 0.001 ? [p[0], FLOOR, p[2]] : p));

const parts = (ring, face, ball = {}) => () => {
  const body = solid(uneven([
    ...rim(-0.26, 0.26, 0, 6),
    ...rim(-0.2, 0.42, 0),
    ...rim(-0.1, RING, 0.5),
    ...rim(0.09, RING, 0.5),
    ...rim(0.165, 0.41, 0),
  ], 'mono folded'), ring);
  const middle = uneven(rim(0, 0.23, 0, 8), 'mono folded face').map(([x, y]) => [x, y, 0.215]);
  const front = solid([...rim(0.15, FACE + 0.008, 0.5), ...uneven(rim(0.195, FACE, 0.5), 'mono folded edge'), ...middle], { face: true, ...face });
  const at = [0.334, CY + 0.387, 0.14];
  return [body, front, dot(at, DOT, { ...swing([at[0] * 0.78, at[1] - 0.08, at[2] - 0.05], 0.48), ...ball })];
};

const eye = [0.111, CY - 0.011, 0.045, 1.22];

export const monoFolded = {
  eye,
  black: true,
  parts: parts({ card: true }, { pale: true, tone: 0.137 }),
  dark: { eye, black: true, parts: parts({}, { card: true }, { pale: true }) },
};
