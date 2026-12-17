// Nod's default avatar and the paper shapes shared with the logo studies.
import { solid, folded, hoop, move, TAU } from './mesh.js';

export const charcoal = { card: true };
export const swing = (pivot, k = 0.75) => ({ free: true, sway: { pivot, k } });

export function dot(at, r, paper = {}) {
  return solid(move([
    ...hoop(0, r, r, 10),
    ...hoop(r * 0.78, r * 0.68, r * 0.68, 5, 0.25),
    ...hoop(-r * 0.78, r * 0.68, r * 0.68, 5, 0.75),
    [0, 0, r], [0, 0, -r],
  ], at), { tone: 0.06, ...paper });
}

// An upright O made from a strip folded around a hollow centre. The front
// bevel and the wall of the opening are both visible when the face turns.
export function loop(y, radius, opening, offset = 0, eyes = false) {
  const profile = [
    [radius * 0.93, -0.105, y], [radius, 0.055, y],
    [radius - 0.037, 0.128, y], [opening, 0.128, y + offset],
    [opening, -0.105, y + offset],
  ];
  const v = [], f = [];
  const count = 16, stride = profile.length;
  for (let i = 0; i < count; i++) {
    const a = TAU * (i + 0.5) / count;
    for (const [r, z, cy] of profile) v.push([r * Math.cos(a), cy + r * Math.sin(a), z]);
    for (let j = 0; j < stride; j++) {
      const next = (j + 1) % stride;
      const here = i * stride, there = (i + 1) % count * stride;
      f.push([here + j, there + j, here + next], [here + next, there + j, there + next]);
    }
  }
  return folded(v, f, { ...charcoal, face: eyes });
}

// The mark's dot is a third of the outer diameter. Keep it on the upper
// right shoulder even when the shape below changes.
export const signal = (x, y, z, r = 0.15) => dot([x, y, z], r, swing([x * 0.78, y - 0.08, z - 0.05], 0.48));

// Both Monos use the mark's 3:2:1 proportions and the same eye placement.
export const mono = {
  eye: [0.111, -0.032, 0.045, 1.22],
  parts: () => [
    loop(-0.021, 0.465, 0.31),
    solid([...hoop(0.124, 0.314, 0.314, 16, 0.5, 0, -0.021),
      ...hoop(-0.087, 0.314, 0.314, 16, 0.5, 0, -0.021)], { pale: true, face: true, tone: 0.137 }),
    signal(0.334, 0.366, 0.173, 0.155),
  ],
};
