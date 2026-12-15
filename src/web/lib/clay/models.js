import { solid, shell, folded, ring, hoop, both, wobble as uneven, move, turn, depthAt, seat, TAU } from './mesh.js';
import { monoFolded } from './mono-folded.js';

export const FLOOR = -0.48;

const stand = (points) => points.map((p) => [p[0], Math.max(p[1], FLOOR), p[2]]);
const wobble = (points, by, seed) => uneven(points, by, seed).map((p, i) => (points[i][1] < FLOOR + 0.02 ? [p[0], FLOOR, p[2]] : p));

const nose = (x, y, z, w, h, deep = 0.05) => solid([[-w, y + h, z], [w, y + h, z], [0, y - h, z + 0.004], [0, y, z - deep], [0, y + h * 0.4, z + 0.016]], { ink: true });

const flush = (head, tip, corner, into = 0.015) => {
  const meet = (ux, uy) => {
    for (let t = 0; t < 0.3; t += 0.002) {
      const x = corner[0] + ux * t, y = corner[1] + uy * t;
      if (depthAt([head], x, y) > -Infinity) return [x + ux * into, y + uy * into, corner[2]];
    }
  };
  const dx = corner[0] - tip[0], dy = corner[1] - tip[1], l = Math.hypot(dx, dy);
  return meet(dx / l, dy / l) ?? meet(-Math.sign(corner[0]), 0) ?? corner;
};

export const MODELS = {
  drop: {
    eye: [0.125, -0.185, 0.048, 1.12],
    parts: () => [
      solid(wobble([[0, 0.56, 0], ...ring(0.22, 0.24, 0.22, 5, 0.5), ...ring(-0.06, 0.41, 0.38, 7, 0), ...ring(-0.31, 0.46, 0.42, 7, 0.5), ...ring(-0.48, 0.27, 0.25, 5)], 0.012, 'drop'), { face: true }),
    ],
  },

  ball: {
    eye: [0.148, -0.024, 0.05, 1.12],
    parts: () => {
      const s = 0.282, f = 1.618 * s, pts = [];
      for (const a of [-1, 1]) for (const b of [-1, 1]) pts.push([0, a * s, b * f], [a * s, b * f, 0], [a * f, 0, b * s]);
      return [solid(move(pts, [0, FLOOR + f, 0]), { face: true })];
    },
  },

  ghost: {
    eye: [0.125, -0.02, 0.05, 1.12],
    parts: () => {
      const hem = ring(0, 1, 1, 12).map((p, i) => {
        const lift = p[2] < -0.2 ? 0.14 : 0;
        return i % 2 ? [p[0] * 0.4, -0.3 + lift, p[2] * 0.35] : [p[0] * 0.47, FLOOR + lift, p[2] * 0.41];
      });
      const sheet = shell(wobble([[0, 0.46, 0], ...ring(0.36, 0.25, 0.22, 5, 0.5), ...ring(0.14, 0.42, 0.37, 7, 0), ...ring(-0.17, 0.45, 0.4, 7, 0.5), ...hem], 0.008, 'ghost'), [0, -0.05, 0], { face: true });
      const first = sheet.v.length - hem.length;
      sheet.f = sheet.f.filter((face) => !face.every((i) => i >= first));
      return [sheet];
    },
  },

  heart: {
    eye: [0.133, 0.029, 0.05, 1.12],
    parts: () => [
      shell(
        [
          ...both([[0, 0.241, 0], [0.148, 0.421, 0], [0.339, 0.463, 0], [0.498, 0.347, 0], [0.53, 0.114, 0], [0.424, -0.12, 0], [0.233, -0.321, 0], [0.048, FLOOR, 0]]),
          ...[1, -1].flatMap((s) => [...both([[0.212, 0.241, 0.201 * s], [0.286, 0.018, 0.201 * s]]), [0, -0.215, 0.201 * s], [0, 0.061, 0.228 * s]]),
        ],
        [0, 0.008, 0],
        { face: true },
      ),
    ],
  },

  flower: {
    eye: [0.13, 0.03, 0.048, 1.12],
    parts: () => {
      const mid = 0.005;
      const petals = [[90, 0.3, 0.2], [30, 0.31, 0.21], [-30, 0.3, 0.2], [-90, 0.3, 0.2], [-150, 0.3, 0.2], [150, 0.31, 0.21]].map(([deg, far, r]) => {
        const a = (deg / 360) * TAU;
        return { a, x: far * Math.cos(a), y: mid + far * Math.sin(a), r };
      });
      const notch = (p, q) => {
        const dx = q.x - p.x, dy = q.y - p.y, gap = Math.hypot(dx, dy);
        const along = (p.r * p.r - q.r * q.r + gap * gap) / (2 * gap), out = Math.sqrt(p.r * p.r - along * along);
        const x = p.x + (dx * along) / gap, y = p.y + (dy * along) / gap;
        return [[x - (dy * out) / gap, y + (dx * out) / gap, 0], [x + (dy * out) / gap, y - (dx * out) / gap, 0]].sort((u, v) => Math.hypot(v[0], v[1] - mid) - Math.hypot(u[0], u[1] - mid))[0];
      };
      const rim = petals.flatMap((p, i) => [
        ...(i === 3 ? [-52, -19, 19, 52] : [-40, 0, 40]).map((deg) => [p.x + p.r * Math.cos(p.a + (deg / 360) * TAU), p.y + p.r * Math.sin(p.a + (deg / 360) * TAU), 0]),
        notch(p, petals[(i + 1) % petals.length]),
      ]);
      const table = [1, -1].flatMap((s) => [...petals.map((p) => [p.x * 0.88, mid + (p.y - mid) * 0.88, 0.2 * s]), [0, mid + 0.01, 0.23 * s]]);
      return [shell(wobble(stand([...rim, ...table]), 0.006, 'flower'), [0, mid, 0], { face: true })];
    },
  },

  planet: {
    eye: [0.146, 0.013, 0.05, 1.12],
    lift: 0.07,
    parts: () => {
      const centre = [-0.012, -0.054, 0];
      const n = 12, inner = 0.485, outer = 0.615, thick = 0.014;
      const v = [], f = [];
      for (let k = 0; k < n; k++) {
        const a = (k / n) * TAU, b = ((k + 0.5) / n) * TAU;
        v.push([inner * Math.sin(a), thick, inner * Math.cos(a)], [inner * Math.sin(a), -thick, inner * Math.cos(a)], [outer * Math.sin(b), 0, outer * Math.cos(b)]);
        const top = k * 3, under = top + 1, rim = top + 2, next = ((k + 1) % n) * 3;
        f.push([top, rim, next], [rim, next + 2, next], [under, next + 1, rim], [rim, next + 1, next + 2], [top, next, under], [next, next + 1, under]);
      }
      return [
        solid(wobble([...ring(FLOOR, 0.19, 0.19, 5, 0.5), ...ring(-0.334, 0.347, 0.347, 7, 0), ...ring(-0.054, 0.431, 0.431, 8, 0.5), ...ring(0.214, 0.347, 0.347, 7, 0), [0, 0.371, 0]], 0.01, 'planet'), { face: true }),
        folded(move(turn(turn(v, 'x', 0.38), 'z', 0.2), centre), f, { tone: 0.1, free: true, sway: { pivot: centre, k: 0.6 } }),
      ];
    },
  },

  crystal: {
    eye: [0.12, -0.1, 0.047, 1.12],
    parts: () => {
      const shard = ([x, z], r, h, [leanX, leanZ], phase, opts) =>
        solid([...ring(0, r * 0.9, r * 0.8, 6, phase), ...ring(h * 0.72, r, r * 0.88, 6, phase), [r * 0.16, h, r * 0.08]].map((p) => [x + p[0] + p[1] * leanX, FLOOR + p[1], z + p[2] + p[1] * leanZ]), opts);
      return [
        shard([0, 0], 0.27, 1.08, [-0.03, 0], 0, { face: true }),
        shard([0.27, -0.03], 0.16, 0.72, [0.32, 0], 0.5, { tone: 0.06 }),
        shard([-0.26, 0.02], 0.14, 0.5, [-0.42, 0], 0.5, { tone: -0.06 }),
        shard([0.15, 0.2], 0.1, 0.27, [0.2, 0.3], 0, { tone: 0.1 }),
      ];
    },
  },

  pencil: {
    eye: [0.115, -0.06, 0.047, 1.12],
    black: true,
    parts: () => {
      const hex = (y, r) => ring(y, r, r, 6, 0);
      return [
        solid([...hex(-0.3, 0.26), ...hex(0.24, 0.26)], { face: true }),
        solid([...hex(0.24, 0.26), ...hex(0.5, 0.085)], { pale: true }),
        solid([...hex(0.5, 0.086), [0, 0.68, 0]], { card: true }),
        solid([...hex(-0.4, 0.275), ...hex(-0.3, 0.275)], { tone: -0.14 }),
        solid([...hex(FLOOR, 0.25), ...hex(-0.4, 0.26)], { tone: 0.1 }),
      ];
    },
  },

  fox: {
    eye: [0.17, 0.0, 0.047, 1.12],
    parts: () => {
      const head = solid(
        wobble(
          [
            ...both([[0.2, 0.13, 0.33], [0.27, -0.12, 0.31], [0.07, -0.19, 0.42], [0.5, -0.07, 0.02], [0.41, -0.27, 0.08], [0.13, -0.47, 0.2], [0.25, 0.34, 0.1], [0.37, 0.2, 0.05], [0.31, 0.2, -0.3], [0.35, -0.2, -0.28], [0.2, -0.48, -0.06]]),
            [0, -0.35, 0.5],
            [0, -0.48, 0.3],
            [0, 0.36, 0.16],
            [0, 0.3, -0.32],
            [0, -0.3, -0.36],
          ],
          0.006,
          'fox',
        ),
        { face: true },
      );
      const ear = (s, tip = [0.38 * s, 0.62, 0]) => solid([[0.14 * s, 0.3, 0.1], flush(head, tip, [0.43 * s, 0.2, 0.05]), [0.3 * s, 0.28, -0.13], tip], { sway: { pivot: [0.3 * s, 0.26, 0], k: 0.5 } });
      return [head, nose(0, -0.335, 0.5, 0.045, 0.03), ear(1), ear(-1)];
    },
  },

  cat: {
    eye: [0.17, 0.02, 0.048, 1.12],
    parts: () => {
      const head = solid(wobble([...ring(-0.47, 0.26, 0.22, 6, 0.5), ...ring(-0.25, 0.48, 0.38, 8, 0), ...ring(0.1, 0.47, 0.36, 8, 0.5), ...ring(0.31, 0.3, 0.26, 6, 0), [0, 0.37, 0]], 0.012, 'cat'), { face: true });
      const ear = (s, tip = [0.41 * s, 0.56, 0]) => solid([[0.15 * s, 0.3, 0.09], flush(head, tip, [0.45 * s, 0.17, 0.05]), [0.31 * s, 0.27, -0.13], tip], { sway: { pivot: [0.3 * s, 0.25, 0], k: 0.4 } });
      return [head, solid([...hoop(0.34, 0.12, 0.075, 5, 0.5, 0, -0.2), [0, -0.19, 0.43]]), nose(0, -0.175, 0.432, 0.032, 0.022), ear(1), ear(-1)];
    },
  },

  dog: {
    eye: [0.16, 0.08, 0.048, 1.12],
    parts: () => {
      const head = solid(wobble([...ring(-0.47, 0.27, 0.22, 5, 0.5), ...ring(-0.26, 0.43, 0.36, 7, 0.5), ...ring(0.14, 0.43, 0.37, 7, 0), ...ring(0.36, 0.26, 0.24, 5, 0.5), [0, 0.42, 0]], 0.012, 'dog'), { face: true });
      const ear = (s) => {
        const top = [0.44 * s, 0.3, 0.04], back = [0.5 * s, -0.1, -0.02];
        return solid([flush(head, top, [0.26 * s, 0.38, 0.02]), top, [0.57 * s, -0.08, 0.08], [0.46 * s, -0.17, 0.12], [0.4 * s, 0.05, 0.14], flush(head, top, [0.3 * s, 0.34, -0.1]), back], { sway: { pivot: [0.36 * s, 0.34, 0], k: 1.2 } });
      };
      return [
        head,
        solid([...hoop(0.3, 0.2, 0.15, 6, 0.5, 0, -0.2), ...hoop(0.52, 0.13, 0.1, 6, 0.5, 0, -0.19)]),
        nose(0, -0.13, 0.528, 0.055, 0.036),
        ear(1),
        ear(-1),
      ];
    },
  },

  owl: {
    eye: [0.17, 0.1, 0.06, 1.08],
    parts: () => {
      const head = solid(wobble([...ring(-0.48, 0.25, 0.21, 6, 0.5), ...ring(-0.22, 0.41, 0.34, 8, 0.5), ...ring(0.15, 0.45, 0.35, 8, 0), ...ring(0.37, 0.31, 0.26, 6, 0.5), [0, 0.42, 0]], 0.012, 'owl'));
      const tuft = (s, tip = [0.46 * s, 0.55, 0.02]) => solid([[0.2 * s, 0.37, 0.1], flush(head, tip, [0.42 * s, 0.27, 0.06]), [0.32 * s, 0.33, -0.1], tip], { sway: { pivot: [0.32 * s, 0.3, 0], k: 0.4 } });
      return [
        head,
        ...[1, -1].map((s) => solid([...hoop(0.368, 0.16, 0.16, 7, 0, 0.17 * s, 0.1), ...hoop(0.2, 0.16, 0.16, 7, 0, 0.17 * s, 0.1)], { face: true, pale: true })),
        solid([[-0.045, 0.0, 0.37], [0.045, 0.0, 0.37], [0, -0.12, 0.39], [0, -0.03, 0.45], [0, -0.04, 0.3]], { ink: true }),
        tuft(1),
        tuft(-1),
      ];
    },
  },

  frog: {
    eye: [0.235, 0.2, 0.054, 1.1],
    lift: 0.08,
    parts: () => [
      solid(wobble([...ring(-0.48, 0.31, 0.25, 6, 0.5), ...ring(-0.3, 0.5, 0.4, 8, 0.5), ...ring(-0.04, 0.48, 0.38, 8, 0), ...ring(0.13, 0.3, 0.26, 6, 0.5), [0, 0.17, 0]], 0.012, 'frog')),
      ...[1, -1].map((s) => solid([...hoop(0.27, 0.11, 0.11, 6, 0.5, 0.235 * s, 0.2), ...hoop(0.14, 0.175, 0.175, 6, 0, 0.235 * s, 0.19), ...hoop(-0.02, 0.12, 0.12, 5, 0.5, 0.235 * s, 0.18)])),
      ...[1, -1].map((s) => solid([...hoop(0.29, 0.132, 0.132, 7, 0, 0.235 * s, 0.2), ...hoop(0.18, 0.132, 0.132, 7, 0, 0.235 * s, 0.2)], { face: true, pale: true })),
    ],
  },

  penguin: {
    eye: [0.13, 0.2, 0.047, 1.12],
    parts: () => [
      solid(wobble([...ring(-0.48, 0.3, 0.26, 6, 0.5), ...ring(-0.2, 0.42, 0.36, 7, 0.5), ...ring(0.12, 0.37, 0.33, 7, 0), ...ring(0.36, 0.24, 0.22, 5, 0.5), [0, 0.46, 0]], 0.012, 'penguin'), { face: true }),
      solid([...both([[0.15, 0.03, 0.335], [0.23, -0.2, 0.345], [0.16, -0.45, 0.28]]), [0, 0.08, 0.33], [0, -0.47, 0.27], ...both([[0.15, 0.03, 0.2], [0.23, -0.2, 0.2], [0.16, -0.45, 0.2]])], { pale: true }),
      solid([[-0.05, 0.1, 0.33], [0.05, 0.1, 0.33], [0, 0.04, 0.34], [0, 0.07, 0.45], [0, 0.08, 0.26]], { ink: true }),
      ...[1, -1].map((s) => solid([[0.34 * s, 0.1, 0.04], [0.4 * s, 0.06, -0.08], [0.53 * s, -0.24, 0.02], [0.5 * s, -0.26, -0.06], [0.4 * s, -0.12, 0.06]], { sway: { pivot: [0.38 * s, 0.08, 0], k: 1 } })),
    ],
  },

  duck: {
    eye: [0.12, 0.24, 0.045, 1.1],
    parts: () => {
      const head = solid(wobble([...ring(0.0, 0.2, 0.19, 7, 0.5, 0, 0.06), ...ring(0.14, 0.29, 0.27, 8, 0, 0, 0.06), ...ring(0.32, 0.26, 0.24, 7, 0.5, 0, 0.06), ...ring(0.45, 0.14, 0.13, 5, 0, 0, 0.06), [0, 0.5, 0.06]], 0.01, 'duck head'), { face: true });
      const body = solid(wobble([...ring(-0.48, 0.34, 0.34, 8, 0.5, 0, -0.04), ...ring(-0.33, 0.49, 0.45, 9, 0, 0, -0.06), ...ring(-0.13, 0.43, 0.41, 9, 0.5, 0, -0.08), ...ring(0.0, 0.26, 0.27, 7, 0, 0, -0.1), [0, 0.02, -0.46], [0.08, -0.05, -0.47], [-0.08, -0.05, -0.47]], 0.012, 'duck body'));
      const bill = solid([...both([[0.13, 0.13, 0.27], [0.1, 0.05, 0.27], [0.09, 0.12, 0.43], [0.07, 0.07, 0.44]]), [0, 0.14, 0.45], [0, 0.06, 0.46], [0, 0.1, 0.2]], { orange: true });
      return [head, body, bill];
    },
  },
  nod: monoFolded,
};

for (const spec of Object.values(MODELS)) {
  const made = spec.parts;
  spec.parts = () => {
    const [body, ...rest] = made();
    return [body, ...rest.map((part) => {
      if (!part.sway || part.free) return part;
      const { v, f, convex, sway, ...opts } = part;
      return convex && body.convex ? solid(seat(body, v), opts) : { v, f, convex, ...opts };
    })];
  };
}
