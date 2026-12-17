// The characters, as points in space. Each is about one unit across and stands
// on the floor; x runs to the viewer's right, y up and z towards the viewer.
// A character gives the points of its parts and where its eyes go:
// [x, y, size, how tall].
//
// A part can say a little more about itself: face (the eyes are stuck on
// here), sway (where it is joined on; only a part marked free still trails
// behind the body about it, see the end of this file), tone
// (a lighter or darker run of the same card), pale (cut from white card
// whatever the colour), ink (cut from what the eyes are cut from, and flat
// like them), card (a folded piece of that same black card) and orange (cut
// from orange card whatever the colour, for a beak). On a black sheet the
// black card is white, as the eyes are, unless the character says black.

import { solid, shell, folded, limb, ring, hoop, both, wobble as uneven, move, turn, depthAt, seat, TAU } from './mesh.js';
import { mono } from './mono.js';
import { monoFolded } from './mono-folded.js';

export const FLOOR = -0.48;

// Nothing dips below the floor: what would is pressed flat against it.
const stand = (points) => points.map((p) => [p[0], Math.max(p[1], FLOOR), p[2]]);
// Hand-made unevenness, except underneath: whatever is at the floor stays flat on it.
const wobble = (points, by, seed) => uneven(points, by, seed).map((p, i) => (points[i][1] < FLOOR + 0.02 ? [p[0], FLOOR, p[2]] : p));

// A small dark piece for a nose or a beak: a flat triangle with a point behind it.
const nose = (x, y, z, w, h, deep = 0.05) => solid([[-w, y + h, z], [w, y + h, z], [0, y - h, z + 0.004], [0, y, z - deep], [0, y + h * 0.4, z + 0.016]], { ink: true });

// An ear's lower outer corner, moved so the ear sits flush on the head: its
// outer edge runs on from the tip, through where the corner was, to where it
// first meets the head seen from in front, and a hair past that, so no notch
// of daylight is left between the two. Where that edge runs alongside the
// head and would take too long to meet it, the corner is drawn straight in
// to the head instead.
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

// Turns a hat or accessory to sit jauntily on the head, then moves it into place.
const perch = (points, [rx, ry, rz], at) => move(turn(turn(turn(points, 'y', ry), 'x', rx), 'z', rz), at);
// A crisp faceted diamond of card: four-sided equator rising to a point top and bottom.
const gem = ([cx, cy, cz], r, h, opts = {}) => solid([...ring(cy, r, r, 4, 0, cx, cz), [cx, cy + h, cz], [cx, cy - h, cz]], opts);
// A faceted paper ball (icosahedron) of outer radius r, centred at `at`.
const orb = (at, r, opts = {}) => {
  const s = r / 1.902, f = 1.618 * s, pts = [];
  for (const a of [-1, 1]) for (const b of [-1, 1]) pts.push([0, a * s, b * f], [a * s, b * f, 0], [a * f, 0, b * s]);
  return solid(move(pts, at), opts);
};
// A hollow ring standing upright in the XY plane, with real paper thickness along Z.
const uprightRing = ([cx, cy, cz], inner, outer, thick, n, opts = {}, phase = 0) => {
  const v = [], f = [];
  for (let k = 0; k < n; k++) {
    const a = ((k + phase) / n) * TAU, c = Math.cos(a), sn = Math.sin(a);
    v.push(
      [cx + outer * c, cy + outer * sn, cz + thick],
      [cx + outer * c, cy + outer * sn, cz - thick],
      [cx + inner * c, cy + inner * sn, cz + thick],
      [cx + inner * c, cy + inner * sn, cz - thick],
    );
    const oi = k * 4, ob = oi + 1, ii = oi + 2, ib = oi + 3;
    const nx = ((k + 1) % n) * 4, noi = nx, nob = nx + 1, nii = nx + 2, nib = nx + 3;
    f.push([ii, oi, noi], [ii, noi, nii], [ib, nob, ob], [ib, nib, nob], [ob, nob, noi], [ob, noi, oi], [ib, nii, nib], [ib, ii, nii]);
  }
  return folded(v, f, opts);
};

export const MODELS = {
  // ── Shapes ──────────────────────────────────────────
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
      // A ragged hem: every other point hangs to the floor. Round the back it
      // is cut shorter, so the gaps in front show daylight and not the lining.
      const hem = ring(0, 1, 1, 12).map((p, i) => {
        const lift = p[2] < -0.2 ? 0.14 : 0;
        return i % 2 ? [p[0] * 0.4, -0.3 + lift, p[2] * 0.35] : [p[0] * 0.47, FLOOR + lift, p[2] * 0.41];
      });
      const sheet = shell(wobble([[0, 0.46, 0], ...ring(0.36, 0.25, 0.22, 5, 0.5), ...ring(0.14, 0.42, 0.37, 7, 0), ...ring(-0.17, 0.45, 0.4, 7, 0.5), ...hem], 0.008, 'ghost'), [0, -0.05, 0], { face: true });
      // It is a sheet thrown over nothing: open underneath, and between the points of the hem.
      const first = sheet.v.length - hem.length;
      sheet.f = sheet.f.filter((face) => !face.every((i) => i >= first));
      return [sheet];
    },
  },

  heart: {
    eye: [0.133, 0.029, 0.05, 1.12],
    parts: () => [
      // Cut like a stone: a sharp rim all the way round, and a table front
      // and back that rises to a low peak between the eyes.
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
      // Six round petals about the middle, one straight up and one straight
      // down: [which way it points, how far out its centre sits, how big it is].
      const mid = 0.005;
      const petals = [[90, 0.3, 0.2], [30, 0.31, 0.21], [-30, 0.3, 0.2], [-90, 0.3, 0.2], [-150, 0.3, 0.2], [150, 0.31, 0.21]].map(([deg, far, r]) => {
        const a = (deg / 360) * TAU;
        return { a, x: far * Math.cos(a), y: mid + far * Math.sin(a), r };
      });
      // Where two neighbouring petals cross, on the outside: the notch between them.
      const notch = (p, q) => {
        const dx = q.x - p.x, dy = q.y - p.y, gap = Math.hypot(dx, dy);
        const along = (p.r * p.r - q.r * q.r + gap * gap) / (2 * gap), out = Math.sqrt(p.r * p.r - along * along);
        const x = p.x + (dx * along) / gap, y = p.y + (dy * along) / gap;
        return [[x - (dy * out) / gap, y + (dx * out) / gap, 0], [x + (dy * out) / gap, y - (dx * out) / gap, 0]].sort((u, v) => Math.hypot(v[0], v[1] - mid) - Math.hypot(u[0], u[1] - mid))[0];
      };
      // The rim: each petal's round edge in a few straight cuts, then the
      // notch before the next. The one underneath is cut flat where it meets
      // the floor.
      const rim = petals.flatMap((p, i) => [
        ...(i === 3 ? [-52, -19, 19, 52] : [-40, 0, 40]).map((deg) => [p.x + p.r * Math.cos(p.a + (deg / 360) * TAU), p.y + p.r * Math.sin(p.a + (deg / 360) * TAU), 0]),
        notch(p, petals[(i + 1) % petals.length]),
      ]);
      // Front and back alike: every petal rises to a point of its own, and
      // the six of them carry a table with a low peak between the eyes.
      const table = [1, -1].flatMap((s) => [...petals.map((p) => [p.x * 0.88, mid + (p.y - mid) * 0.88, 0.2 * s]), [0, mid + 0.01, 0.23 * s]]);
      return [shell(wobble(stand([...rim, ...table]), 0.006, 'flower'), [0, mid, 0], { face: true })];
    },
  },

  planet: {
    eye: [0.146, 0.013, 0.05, 1.12],
    // Its ring makes it wide and low, so it is shown a little higher in a plain frame.
    lift: 0.07,
    parts: () => {
      // The ring sits a hair left of the globe: tipped as it is, the near
      // side looks larger, and this squares the whole up in its frame.
      const centre = [-0.012, -0.054, 0];
      // The ring: a flat band of lighter card, thick at its inner edge and
      // sharp at its outer one, tipped towards us and a little to one side.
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
      // A shard: six flat sides, widening a little from the floor to its
      // shoulder and cut from there to an off-centre point. It leans without
      // lifting off the floor.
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
    // The lead is black whatever the pencil's colour, even a black one.
    black: true,
    parts: () => {
      // Six-sided, one edge towards us, standing on its rubber.
      const hex = (y, r) => ring(y, r, r, 6, 0);
      return [
        solid([...hex(-0.3, 0.26), ...hex(0.24, 0.26)], { face: true }),
        // Sharpened: the wood is white card, the lead black.
        solid([...hex(0.24, 0.26), ...hex(0.5, 0.085)], { pale: true }),
        solid([...hex(0.5, 0.086), [0, 0.68, 0]], { card: true }),
        // The metal band, and the rubber.
        solid([...hex(-0.4, 0.275), ...hex(-0.3, 0.275)], { tone: -0.14 }),
        solid([...hex(FLOOR, 0.25), ...hex(-0.4, 0.26)], { tone: 0.1 }),
      ];
    },
  },

  // ── Creatures ───────────────────────────────────────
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
      // A floppy ear, its top edge run on in to meet the head, front and back.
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
        // The two pale discs its eyes sit in.
        ...[1, -1].map((s) => solid([...hoop(0.368, 0.16, 0.16, 7, 0, 0.17 * s, 0.1), ...hoop(0.2, 0.16, 0.16, 7, 0, 0.17 * s, 0.1)], { face: true, pale: true })),
        solid([[-0.045, 0.0, 0.37], [0.045, 0.0, 0.37], [0, -0.12, 0.39], [0, -0.03, 0.45], [0, -0.04, 0.3]], { ink: true }),
        tuft(1),
        tuft(-1),
      ];
    },
  },

  frog: {
    eye: [0.235, 0.2, 0.054, 1.1],
    // Wide and low, so it is shown a little higher in a plain frame.
    lift: 0.08,
    parts: () => [
      solid(wobble([...ring(-0.48, 0.31, 0.25, 6, 0.5), ...ring(-0.3, 0.5, 0.4, 8, 0.5), ...ring(-0.04, 0.48, 0.38, 8, 0), ...ring(0.13, 0.3, 0.26, 6, 0.5), [0, 0.17, 0]], 0.012, 'frog')),
      ...[1, -1].map((s) => solid([...hoop(0.27, 0.11, 0.11, 6, 0.5, 0.235 * s, 0.2), ...hoop(0.14, 0.175, 0.175, 6, 0, 0.235 * s, 0.19), ...hoop(-0.02, 0.12, 0.12, 5, 0.5, 0.235 * s, 0.18)])),
      // A pale disc on the front of each bump, for the eye to sit in.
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

  // Kia's rubber duck: a round head on a plump body that rises to a tail
  // behind, and a flat bill cut from orange card, whatever colour the rest is.
  duck: {
    eye: [0.12, 0.24, 0.045, 1.1],
    parts: () => {
      const head = solid(wobble([...ring(0.0, 0.2, 0.19, 7, 0.5, 0, 0.06), ...ring(0.14, 0.29, 0.27, 8, 0, 0, 0.06), ...ring(0.32, 0.26, 0.24, 7, 0.5, 0, 0.06), ...ring(0.45, 0.14, 0.13, 5, 0, 0, 0.06), [0, 0.5, 0.06]], 0.01, 'duck head'), { face: true });
      const body = solid(wobble([...ring(-0.48, 0.34, 0.34, 8, 0.5, 0, -0.04), ...ring(-0.33, 0.49, 0.45, 9, 0, 0, -0.06), ...ring(-0.13, 0.43, 0.41, 9, 0.5, 0, -0.08), ...ring(0.0, 0.26, 0.27, 7, 0, 0, -0.1), [0, 0.02, -0.46], [0.08, -0.05, -0.47], [-0.08, -0.05, -0.47]], 0.012, 'duck body'));
      const bill = solid([...both([[0.13, 0.13, 0.27], [0.1, 0.05, 0.27], [0.09, 0.12, 0.43], [0.07, 0.07, 0.44]]), [0, 0.14, 0.45], [0, 0.06, 0.46], [0, 0.1, 0.2]], { orange: true });
      return [head, body, bill];
    },
  },

  // ── Nod ideas ───────────────────────────────────────
  'nod-mono': { ...mono },
  'nod-mono-folded': monoFolded,

  'nod-paperhat': {
    eye: [0.135, -0.07, 0.049, 1.12],
    parts: () => {
      const body = solid(
        wobble(
          [...ring(FLOOR, 0.25, 0.22, 6, 0.5), ...ring(-0.28, 0.42, 0.36, 8, 0), ...ring(-0.02, 0.43, 0.36, 8, 0.5), ...ring(0.18, 0.3, 0.26, 6, 0), [0, 0.26, 0]],
          0.008,
          'nod-paperhat',
        ),
        { face: true },
      );
      const tilt = [0.08, 0, -0.14], at = [0.03, 0.21, 0];
      // A classic folded newspaper admiral hat: white peak, shaded turned-up cuff and an orange star pin.
      const peak = solid(
        perch(
          [...both([[0.38, 0.02, 0], [0.21, 0.18, 0.1], [0.21, 0.18, -0.1]]), [0, 0.0, 0.19], [0, 0.0, -0.19], [0, 0.37, 0]],
          tilt,
          at,
        ),
        { pale: true },
      );
      const cuff = solid(
        perch(
          [
            ...both([[0.45, -0.01, 0], [0.43, 0.08, 0], [0.24, -0.02, 0.2], [0.24, -0.02, -0.2], [0.22, 0.1, 0.19], [0.22, 0.1, -0.19]]),
            [0, -0.02, 0.23],
            [0, 0.11, 0.22],
            [0, -0.02, -0.23],
            [0, 0.11, -0.22],
          ],
          tilt,
          at,
        ),
        { pale: true, tone: -0.09 },
      );
      const pin = solid(
        perch(
          [[0, 0.115, 0.232], [0.062, 0.055, 0.232], [0, -0.005, 0.232], [-0.062, 0.055, 0.232], [0, 0.055, 0.265], [0, 0.055, 0.19]],
          tilt,
          at,
        ),
        { orange: true },
      );
      return [body, peak, cuff, pin];
    },
  },

  'nod-maestro': {
    eye: [0.125, -0.04, 0.048, 1.12],
    parts: () => {
      const body = solid(
        wobble(
          [...ring(FLOOR, 0.31, 0.27, 7, 0.5), ...ring(-0.3, 0.39, 0.34, 8, 0), ...ring(-0.04, 0.38, 0.33, 8, 0.5), ...ring(0.14, 0.28, 0.25, 7, 0), [0, 0.21, 0]],
          0.008,
          'nod-maestro',
        ),
        { face: true },
      );
      const bz = depthAt([body], 0, -0.35);
      // Origami bow tie tucked under the chin: two fanned wings and a crisp knot.
      const wing = (s) =>
        solid(
          [[0.025 * s, -0.32, bz + 0.02], [0.025 * s, -0.38, bz + 0.02], [0.165 * s, -0.285, bz + 0.025], [0.165 * s, -0.415, bz + 0.025], [0.13 * s, -0.35, bz - 0.04], [0.09 * s, -0.35, bz + 0.045]],
          { orange: true },
        );
      const knot = solid([...hoop(bz + 0.05, 0.042, 0.042, 4, 0.5, 0, -0.35), ...hoop(bz - 0.01, 0.036, 0.036, 4, 0.5, 0, -0.35)], { orange: true, tone: -0.08 });
      // Flared top hat with a white hatband.
      const tilt = [0.07, 0, 0.09], at = [-0.02, 0.17, 0];
      const brim = solid(perch([...ring(-0.015, 0.42, 0.39, 8, 0.5), ...ring(0.022, 0.41, 0.38, 8, 0.5)], tilt, at), { card: true });
      const band = solid(perch([...ring(0.02, 0.268, 0.255, 8, 0.5), ...ring(0.11, 0.266, 0.253, 8, 0.5)], tilt, at), { pale: true });
      const crown = solid(perch([...ring(0.105, 0.256, 0.244, 8, 0.5), ...ring(0.425, 0.3, 0.285, 8, 0.5), [0, 0.445, 0]], tilt, at), { card: true });
      return [body, wing(1), wing(-1), knot, brim, band, crown];
    },
  },

  'nod-bellhop': {
    eye: [0.135, -0.02, 0.049, 1.12],
    parts: () => {
      const body = solid(
        wobble(
          [...ring(FLOOR, 0.29, 0.25, 7, 0.5), ...ring(-0.28, 0.41, 0.36, 8, 0), ...ring(0.02, 0.41, 0.36, 8, 0.5), ...ring(0.2, 0.31, 0.27, 7, 0), [0, 0.28, 0]],
          0.008,
          'nod-bellhop',
        ),
        { face: true },
      );
      const cz = depthAt([body], 0, -0.38);
      // Two crisp folded white collar lapels meeting in a neat V, with an orange button below.
      const lapel = (s) =>
        solid(
          [[0.015 * s, -0.37, cz + 0.02], [0.22 * s, -0.29, cz - 0.02], [0.24 * s, -0.44, cz - 0.03], [0.06 * s, -0.46, cz + 0.01], [0.13 * s, -0.36, cz - 0.09], [0.12 * s, -0.39, cz + 0.035]],
          { pale: true },
        );
      const btn = solid([...hoop(cz + 0.03, 0.035, 0.035, 5, 0, 0, -0.43), ...hoop(cz - 0.02, 0.03, 0.03, 5, 0, 0, -0.43)], { orange: true });
      // Jaunty tilted pillbox concierge cap.
      const tilt = [0.1, 0, -0.27], at = [0.11, 0.25, 0.01];
      const trim = solid(perch([...ring(-0.02, 0.228, 0.218, 8, 0.5), ...ring(0.06, 0.226, 0.216, 8, 0.5)], tilt, at), { orange: true });
      const cap = solid(perch([...ring(0.055, 0.222, 0.212, 8, 0.5), ...ring(0.235, 0.24, 0.228, 8, 0.5), [0, 0.258, 0]], tilt, at), { card: true });
      const top = solid(perch([...ring(0.252, 0.048, 0.048, 5, 0), [0, 0.288, 0], [0, 0.235, 0]], tilt, at), { orange: true });
      return [body, lapel(1), lapel(-1), btn, trim, cap, top];
    },
  },

  'nod-crown': {
    eye: [0.145, -0.06, 0.05, 1.12],
    parts: () => {
      // A wide, friendly cushion-pebble body (phase 0.5 puts flat faces squarely in front).
      const body = solid(
        wobble(
          [...ring(FLOOR, 0.3, 0.25, 8, 0.5), ...ring(-0.26, 0.46, 0.38, 8, 0.5), ...ring(0.06, 0.45, 0.37, 8, 0.5), ...ring(0.24, 0.3, 0.25, 8, 0.5), [0, 0.31, 0]],
          0.008,
          'nod-crown',
        ),
        { face: true },
      );
      // Hollow 5-point folded paper crown with real card thickness, tilted playfully to one side.
      const pts = 5, n = pts * 2, v = [], f = [];
      for (let k = 0; k < n; k++) {
        const a = (k / n) * TAU;
        const peak = k % 2 === 0;
        const rb = 0.215, rt = peak ? 0.275 : 0.238, thick = 0.028;
        const yt = peak ? 0.25 : 0.105, yb = -0.015;
        const sx = Math.sin(a), cz = Math.cos(a);
        v.push(
          [rb * sx, yb, rb * cz],
          [rt * sx, yt, rt * cz],
          [(rb - thick) * sx, yb, (rb - thick) * cz],
          [(rt - thick) * sx, yt, (rt - thick) * cz],
        );
        const ob = k * 4, ot = ob + 1, ib = ob + 2, it = ob + 3;
        const next = ((k + 1) % n) * 4, nob = next, not = next + 1, nib = next + 2, nit = next + 3;
        f.push(
          [ob, nob, not], [ob, not, ot],
          [ib, nit, nib], [ib, it, nit],
          [ot, not, nit], [ot, nit, it],
          [ob, nib, nob], [ob, ib, nib],
        );
      }
      const crown = folded(perch(v, [0.12, 0.14, -0.14], [0.04, 0.27, 0.02]), f, { orange: true });
      return [body, crown];
    },
  },

  'nod-beret': {
    eye: [0.13, -0.05, 0.049, 1.12],
    parts: () => {
      const body = solid(
        wobble(
          [...ring(FLOOR, 0.23, 0.21, 6, 0.5), ...ring(-0.26, 0.38, 0.34, 8, 0), ...ring(0.02, 0.39, 0.34, 8, 0.5), ...ring(0.2, 0.28, 0.25, 6, 0), [0, 0.27, 0]],
          0.008,
          'nod-beret',
        ),
        { face: true },
      );
      // Folded white neckerchief round the base with a jaunty triangular tail to the left.
      const scarf = solid([...ring(-0.46, 0.27, 0.24, 7, 0.5), ...ring(-0.35, 0.36, 0.32, 7, 0.5)], { pale: true });
      const tail = solid([[-0.22, -0.35, 0.22], [-0.26, -0.45, 0.22], [-0.41, -0.46, 0.18], [-0.36, -0.38, 0.26], [-0.28, -0.41, 0.1]], { pale: true, tone: -0.05 });
      // Wide draped French beret and its little top stem nib.
      const tilt = [0.08, 0, -0.22], at = [0.06, 0.24, 0];
      const beret = solid(
        perch(
          [...ring(-0.03, 0.285, 0.265, 8, 0.5), ...ring(0.055, 0.45, 0.4, 9, 0, 0.04, 0), ...ring(0.155, 0.34, 0.3, 8, 0.5, 0.02, 0), [0.01, 0.2, 0]],
          tilt,
          at,
        ),
        { card: true },
      );
      const nib = solid(
        perch(
          [...ring(0.185, 0.034, 0.034, 5, 0, 0.01, 0), ...ring(0.265, 0.022, 0.022, 5, 0.5, 0.04, -0.01), [0.048, 0.282, -0.01]],
          tilt,
          at,
        ),
        { card: true, tone: 0.08 },
      );
      return [body, scarf, tail, beret, nib];
    },
  },

  'nod-wizard': {
    eye: [0.13, -0.11, 0.049, 1.12],
    parts: () => {
      const body = solid(
        wobble(
          [...ring(FLOOR, 0.31, 0.27, 7, 0.5), ...ring(-0.28, 0.42, 0.36, 8, 0), ...ring(-0.04, 0.39, 0.34, 8, 0.5), ...ring(0.12, 0.29, 0.25, 7, 0), [0, 0.18, 0]],
          0.008,
          'nod-wizard',
        ),
        { face: true },
      );
      const tilt = [0.05, 0, -0.05], at = [0, 0.12, 0];
      // Wide brim tilted gently back in front so the eyes stay clear of shadow.
      const brim = solid(
        perch(
          [
            ...ring(-0.015, 0.51, 0.45, 9, 0).map((p) => [p[0], p[1] + (p[2] > 0 ? p[2] * 0.07 : 0), p[2]]),
            ...ring(0.022, 0.49, 0.43, 9, 0).map((p) => [p[0], p[1] + (p[2] > 0 ? p[2] * 0.07 : 0), p[2]]),
          ],
          tilt,
          at,
        ),
        { card: true },
      );
      const band = solid(perch([...ring(0.015, 0.28, 0.258, 8, 0.5), ...ring(0.105, 0.258, 0.238, 8, 0.5)], tilt, at), { orange: true });
      const conePts = [[0, 0.085, 0], [-0.02, 0.24, -0.01], [0.06, 0.39, -0.02]];
      const cone = limb(perch(conePts, tilt, at), [0.262, 0.182, 0.102], perch([[0.25, 0.47, 0.02]], tilt, at)[0], 7, { card: true });
      return [body, brim, band, cone];
    },
  },

  'nod-acorn': {
    eye: [0.135, -0.1, 0.049, 1.12],
    parts: () => {
      // Tapered acorn nut standing flat on its rounded tip.
      const body = solid(
        wobble(
          [...ring(FLOOR, 0.17, 0.16, 6, 0.5), ...ring(-0.34, 0.34, 0.31, 8, 0), ...ring(-0.08, 0.41, 0.37, 8, 0.5), ...ring(0.14, 0.38, 0.34, 8, 0), [0, 0.22, 0]],
          0.008,
          'nod-acorn',
        ),
        { face: true },
      );
      const tilt = [0.05, 0, -0.06], at = [0, 0.15, 0];
      // Chunky darker-card beret cap overhanging the nut.
      const cap = solid(
        perch(
          [...ring(-0.03, 0.45, 0.41, 9, 0.5), ...ring(0.11, 0.43, 0.39, 9, 0), ...ring(0.24, 0.27, 0.24, 7, 0.5), [0, 0.295, 0]],
          tilt,
          at,
        ),
        { tone: -0.18 },
      );
      const stem = limb(perch([[0, 0.26, 0], [0.02, 0.36, -0.01], [0.07, 0.44, -0.015]], tilt, at), [0.058, 0.046, 0.036], perch([[0.13, 0.47, -0.02]], tilt, at)[0], 5, { card: true });
      // A small folded white paper leaf sprouting off the stem's base.
      const leaf = solid(
        perch(
          [[-0.02, 0.29, 0.01], [-0.14, 0.37, 0.05], [-0.26, 0.35, 0.03], [-0.15, 0.29, -0.02], [-0.13, 0.33, 0.08]],
          tilt,
          at,
        ),
        { pale: true },
      );
      return [body, cap, stem, leaf];
    },
  },

  'nod-cap': {
    eye: [0.135, -0.09, 0.049, 1.12],
    parts: () => {
      const body = solid(
        wobble(
          [...ring(FLOOR, 0.26, 0.23, 6, 0.5), ...ring(-0.27, 0.42, 0.37, 8, 0), ...ring(0.01, 0.42, 0.37, 8, 0.5), ...ring(0.2, 0.31, 0.27, 6, 0), [0, 0.28, 0]],
          0.008,
          'nod-cap',
        ),
        { face: true },
      );
      // Cocked slightly to one side and tilted back so the curved visor reads crisply and keeps the face open.
      const tilt = [-0.16, -0.22, -0.05], at = [0, 0.175, 0];
      const crown = solid(
        perch(
          [...ring(-0.01, 0.385, 0.365, 8, 0.5), ...ring(0.13, 0.375, 0.355, 8, 0.5), ...ring(0.25, 0.24, 0.23, 8, 0.5), [0, 0.295, 0]],
          tilt,
          at,
        ),
        { card: true },
      );
      const visor = solid(
        perch(
          [
            ...both([[0.32, 0.0, 0.2], [0.27, 0.01, 0.4], [0.15, 0.005, 0.54], [0.31, -0.028, 0.2], [0.26, -0.022, 0.4], [0.14, -0.022, 0.54]]),
            [0, 0.036, 0.36],
            [0, 0.024, 0.58],
            [0, 0.002, 0.36],
            [0, -0.006, 0.575],
          ],
          tilt,
          at,
        ),
        { card: true, tone: -0.07 },
      );
      const patch = solid(
        perch(
          [...both([[0.085, 0.17, 0.358], [0.085, 0.08, 0.372]]), [0, 0.205, 0.342], [0, 0.065, 0.378], [0, 0.13, 0.315], [0, 0.13, 0.382]],
          tilt,
          at,
        ),
        { pale: true },
      );
      const button = solid(perch([...ring(0.29, 0.044, 0.044, 5, 0), [0, 0.322, 0], [0, 0.275, 0]], tilt, at), { orange: true });
      return [body, crown, visor, patch, button];
    },
  },

  'nod-bot': {
    eye: [0.135, -0.03, 0.052, 1.12],
    parts: () => {
      // Chamfered box-head paper bot standing on a neat pedestal, with a white
      // face screen (so its eyes stick on as black dots), side dials and a swaying antenna.
      const rect = (y, w, d, c) => both([[w - c, y, d], [w, y, d - c], [w, y, -(d - c)], [w - c, y, -d]]);
      const base = solid([...ring(FLOOR, 0.27, 0.22, 6, 0.5), ...ring(-0.37, 0.24, 0.2, 6, 0.5)], { tone: -0.14 });
      const head = solid([...rect(-0.39, 0.35, 0.24, 0.06), ...rect(-0.31, 0.42, 0.29, 0.08), ...rect(0.25, 0.42, 0.29, 0.08), ...rect(0.33, 0.35, 0.24, 0.06)]);
      const screen = solid(
        [
          ...both([[0.27, 0.18, 0.315], [0.31, 0.14, 0.315], [0.31, -0.2, 0.315], [0.27, -0.24, 0.315]]),
          ...both([[0.29, 0.19, 0.23], [0.33, 0.15, 0.23], [0.33, -0.21, 0.23], [0.29, -0.25, 0.23]]),
        ],
        { face: true, pale: true },
      );
      const dial = (s) =>
        solid(
          [
            ...hoop(0, 0.09, 0.09, 6, 0, 0, -0.02).map(([x, y]) => [0.47 * s, y, x]),
            ...hoop(0, 0.11, 0.11, 6, 0, 0, -0.02).map(([x, y]) => [0.39 * s, y, x]),
          ],
          { tone: -0.14 },
        );
      const sway = { free: true, sway: { pivot: [0, 0.33, 0], k: 1.1 } };
      const stalk = solid([...ring(0.31, 0.038, 0.038, 5, 0), ...ring(0.5, 0.022, 0.022, 5, 0.5)], { card: true, ...sway });
      const beacon = gem([0, 0.56, 0], 0.088, 0.095, { orange: true, ...sway });
      return [base, head, screen, dial(1), dial(-1), stalk, beacon];
    },
  },

  'nod-hub': {
    eye: [0.13, 0.05, 0.049, 1.12],
    parts: () => {
      // An architectural orchestrator totem: flared base, white collar, plump
      // faceted head, and three orbiting paper diamonds swaying together overhead.
      const base = solid([...ring(FLOOR, 0.33, 0.29, 8, 0.5), ...ring(-0.36, 0.3, 0.26, 8, 0.5), ...ring(-0.24, 0.22, 0.2, 8, 0.5)], { tone: -0.12 });
      const collar = solid([...ring(-0.27, 0.31, 0.27, 8, 0), ...ring(-0.18, 0.26, 0.23, 8, 0)], { pale: true });
      const head = solid(
        wobble(
          [...ring(-0.21, 0.25, 0.22, 7, 0.5), ...ring(-0.08, 0.38, 0.34, 8, 0), ...ring(0.14, 0.37, 0.33, 8, 0.5), ...ring(0.29, 0.24, 0.22, 7, 0), [0, 0.35, 0]],
          0.008,
          'nod-hub',
        ),
        { face: true },
      );
      const orbit = { free: true, sway: { pivot: [0, 0.14, 0], k: 0.95 } };
      return [
        base,
        collar,
        head,
        gem([0, 0.54, 0.04], 0.088, 0.112, { orange: true, ...orbit }),
        gem([-0.27, 0.45, -0.02], 0.072, 0.09, { pale: true, ...orbit }),
        gem([0.27, 0.45, -0.02], 0.072, 0.09, { pale: true, ...orbit }),
      ];
    },
  },

  'nod-beanie': {
    eye: [0.135, -0.08, 0.049, 1.12],
    parts: () => {
      const body = solid(
        wobble(
          [...ring(FLOOR, 0.25, 0.22, 6, 0.5), ...ring(-0.27, 0.42, 0.36, 8, 0), ...ring(-0.02, 0.42, 0.36, 8, 0.5), ...ring(0.18, 0.31, 0.27, 6, 0), [0, 0.25, 0]],
          0.008,
          'nod-beanie',
        ),
        { face: true },
      );
      const tilt = [-0.11, 0, -0.12], at = [0.02, 0.15, -0.01];
      // Chunky folded cuff, slouchy dome and a bouncy swaying faceted pom-pom.
      const cuff = solid(
        perch(
          [...ring(-0.02, 0.405, 0.37, 9, 0.5), ...ring(0.05, 0.425, 0.39, 9, 0.5), ...ring(0.12, 0.39, 0.36, 9, 0.5)],
          tilt,
          at,
        ),
        { card: true, tone: 0.08 },
      );
      const dome = solid(
        perch(
          [...ring(0.1, 0.37, 0.34, 9, 0), ...ring(0.22, 0.3, 0.28, 8, 0.5, 0.01, -0.02), ...ring(0.3, 0.17, 0.16, 7, 0, 0.02, -0.04), [0.025, 0.335, -0.045]],
          tilt,
          at,
        ),
        { card: true },
      );
      const s = 0.062, f = 1.618 * s, pomPts = [];
      for (const a of [-1, 1]) for (const b of [-1, 1]) pomPts.push([0, a * s, b * f], [a * s, b * f, 0], [a * f, 0, b * s]);
      const pomAt = perch([[0.03, 0.41, -0.052]], tilt, at)[0];
      const pom = solid(move(pomPts, pomAt), { orange: true, free: true, sway: { pivot: perch([[0.025, 0.33, -0.045]], tilt, at)[0], k: 1.2 } });
      return [body, cuff, dome, pom];
    },
  },

  'nod-aviator': {
    eye: [0.135, -0.08, 0.049, 1.12],
    parts: () => {
      const body = solid(
        wobble(
          [...ring(FLOOR, 0.27, 0.24, 6, 0.5), ...ring(-0.27, 0.41, 0.36, 8, 0), ...ring(0.0, 0.41, 0.36, 8, 0.5), ...ring(0.2, 0.32, 0.28, 6, 0), [0, 0.28, 0]],
          0.008,
          'nod-aviator',
        ),
        { face: true },
      );
      // Snug folded aviator skullcap with angled side earflaps.
      const cap = solid(
        [...ring(0.11, 0.39, 0.35, 8, 0.5), ...ring(0.26, 0.35, 0.32, 8, 0), ...ring(0.38, 0.22, 0.2, 6, 0.5), [0, 0.43, 0]],
        { card: true },
      );
      const flap = (s) =>
        solid(
          [
            [0.37 * s, 0.14, 0.09], [0.37 * s, 0.14, -0.11],
            [0.45 * s, 0.02, 0.1], [0.44 * s, 0.02, -0.1],
            [0.48 * s, -0.22, 0.08], [0.46 * s, -0.22, -0.06],
            [0.36 * s, -0.18, 0.02], [0.34 * s, 0.04, 0.0],
          ],
          { card: true, tone: -0.05 },
        );
      // Twin goggles pushed up on the brow: orange rims, white lenses and a bridge strap.
      const goggle = (s) => {
        const gAt = [0.145 * s, 0.24, 0.32];
        const gTilt = [-0.28, 0.3 * s, 0];
        const rim = solid(perch([...hoop(0.032, 0.115, 0.095, 7, 0), ...hoop(-0.04, 0.105, 0.088, 7, 0)], gTilt, gAt), { orange: true });
        const lens = solid(perch([...hoop(0.044, 0.08, 0.064, 7, 0), ...hoop(-0.005, 0.075, 0.06, 7, 0)], gTilt, gAt), { pale: true });
        return [rim, lens];
      };
      const bridge = solid(
        [...both([[0.06, 0.265, 0.35], [0.06, 0.225, 0.365], [0.06, 0.26, 0.28], [0.06, 0.22, 0.29]])],
        { orange: true, tone: -0.08 },
      );
      return [body, cap, flap(1), flap(-1), ...goggle(1), ...goggle(-1), bridge];
    },
  },

  'nod-studio': {
    eye: [0.135, -0.04, 0.049, 1.12],
    parts: () => {
      const body = solid(
        wobble(
          [...ring(FLOOR, 0.28, 0.24, 8, 0.5), ...ring(-0.26, 0.41, 0.36, 8, 0.5), ...ring(0.06, 0.41, 0.36, 8, 0.5), ...ring(0.26, 0.29, 0.26, 8, 0.5), [0, 0.33, 0]],
          0.008,
          'nod-studio',
        ),
        { face: true },
      );
      // Folded headband arch running cleanly from earcup to earcup.
      const band = limb(
        [[-0.41, 0.02, 0], [-0.42, 0.2, 0], [-0.31, 0.38, 0], [-0.14, 0.47, 0], [0, 0.495, 0], [0.14, 0.47, 0], [0.31, 0.38, 0], [0.42, 0.2, 0]],
        [[0.036, 0.068], [0.036, 0.072], [0.036, 0.078], [0.038, 0.082], [0.04, 0.084], [0.038, 0.082], [0.036, 0.078], [0.036, 0.072]],
        [0.41, 0.02, 0],
        4,
        { card: true },
      );
      // Chunky over-ear cups on each side with warm orange accent caps.
      const cup = (s) => [
        solid(
          [
            ...hoop(0, 0.145, 0.175, 7, 0, 0, -0.02).map(([x, y]) => [0.38 * s, y, x]),
            ...hoop(0, 0.135, 0.165, 7, 0, 0, -0.02).map(([x, y]) => [0.495 * s, y, x]),
          ],
          { card: true, tone: -0.04 },
        ),
        solid(
          [
            ...hoop(0, 0.095, 0.12, 7, 0, 0, -0.02).map(([x, y]) => [0.475 * s, y, x]),
            ...hoop(0, 0.078, 0.1, 7, 0, 0, -0.02).map(([x, y]) => [0.535 * s, y, x]),
          ],
          { orange: true },
        ),
      ];
      return [body, band, ...cup(1), ...cup(-1)];
    },
  },

  'nod-chef': {
    eye: [0.13, -0.05, 0.049, 1.12],
    parts: () => {
      const body = solid(
        wobble(
          [...ring(FLOOR, 0.29, 0.25, 7, 0.5), ...ring(-0.28, 0.41, 0.36, 8, 0), ...ring(-0.01, 0.4, 0.35, 8, 0.5), ...ring(0.17, 0.3, 0.26, 7, 0), [0, 0.23, 0]],
          0.008,
          'nod-chef',
        ),
        { face: true },
      );
      const nz = depthAt([body], 0, -0.37);
      // Crisp orange chef neckerchief knot tucked under the chin.
      const tie = solid(
        [...both([[0.095, -0.34, nz + 0.01], [0.06, -0.45, nz + 0.025]]), [0, -0.32, nz + 0.04], [0, -0.46, nz + 0.04], [0, -0.39, nz - 0.05]],
        { orange: true },
      );
      // Tall puffed white pleated chef's toque.
      const tilt = [0.08, 0, -0.1], at = [0.02, 0.18, 0];
      const band = solid(perch([...ring(-0.02, 0.285, 0.265, 8, 0.5), ...ring(0.11, 0.29, 0.27, 8, 0.5)], tilt, at), { pale: true, tone: -0.09 });
      const puff = solid(
        perch(
          [
            ...ring(0.09, 0.29, 0.27, 9, 0),
            ...ring(0.21, 0.42, 0.37, 9, 0.5),
            ...ring(0.34, 0.4, 0.35, 9, 0),
            ...ring(0.43, 0.26, 0.23, 7, 0.5),
            [0, 0.47, 0],
          ],
          tilt,
          at,
        ),
        { pale: true },
      );
      return [body, tie, band, puff];
    },
  },

  'nod-scholar': {
    eye: [0.125, -0.05, 0.048, 1.12],
    parts: () => {
      const body = solid(
        wobble(
          [...ring(FLOOR, 0.3, 0.26, 7, 0.5), ...ring(-0.28, 0.39, 0.34, 8, 0), ...ring(-0.02, 0.38, 0.33, 8, 0.5), ...ring(0.16, 0.29, 0.26, 7, 0), [0, 0.23, 0]],
          0.008,
          'nod-scholar',
        ),
        { face: true },
      );
      // Crisp folded white collar round the base.
      const collar = solid([...ring(-0.47, 0.32, 0.28, 7, 0.5), ...ring(-0.37, 0.36, 0.32, 7, 0.5)], { pale: true });
      // Mortarboard graduation cap with a diamond-oriented flat square board and swaying tassel.
      const tilt = [0.09, 0, -0.08], at = [0.01, 0.21, 0];
      const cap = solid(perch([...ring(-0.02, 0.285, 0.265, 8, 0.5), ...ring(0.15, 0.27, 0.25, 8, 0.5)], tilt, at), { card: true });
      const board = solid(perch([...ring(0.145, 0.46, 0.42, 4, 0), ...ring(0.18, 0.46, 0.42, 4, 0)], tilt, at), { card: true, tone: 0.06 });
      const btn = solid(perch([...ring(0.178, 0.05, 0.05, 4, 0), [0, 0.215, 0], [0, 0.165, 0]], tilt, at), { orange: true });
      const corner = perch([[0.43, 0.16, 0]], tilt, at)[0];
      const sway = { free: true, sway: { pivot: corner, k: 1.3 } };
      const cord = solid(
        [
          ...ring(corner[1] + 0.01, 0.022, 0.022, 4, 0, corner[0], corner[2]),
          ...ring(corner[1] - 0.15, 0.02, 0.02, 4, 0.5, corner[0] + 0.02, corner[2] + 0.01),
        ],
        { orange: true, ...sway },
      );
      const tassel = solid(
        [
          ...ring(corner[1] - 0.14, 0.026, 0.026, 5, 0, corner[0] + 0.02, corner[2] + 0.01),
          ...ring(corner[1] - 0.26, 0.058, 0.054, 5, 0.5, corner[0] + 0.025, corner[2] + 0.015),
          [corner[0] + 0.025, corner[1] - 0.29, corner[2] + 0.015],
        ],
        { orange: true, tone: -0.06, ...sway },
      );
      return [body, collar, cap, board, btn, cord, tassel];
    },
  },

  'nod-windup': {
    eye: [0.135, -0.07, 0.049, 1.12],
    parts: () => {
      // Two little dark folded feet under a plump toy-drum body.
      const foot = (s) =>
        solid(
          [...ring(FLOOR, 0.11, 0.13, 5, 0.5, 0.15 * s, 0.04), ...ring(-0.37, 0.095, 0.11, 5, 0.5, 0.14 * s, 0.02)],
          { card: true },
        );
      const body = solid(
        wobble(
          [...ring(-0.4, 0.3, 0.26, 8, 0.5), ...ring(-0.24, 0.42, 0.36, 8, 0), ...ring(0.06, 0.42, 0.36, 8, 0.5), ...ring(0.24, 0.29, 0.25, 8, 0), [0, 0.3, 0]],
          0.008,
          'nod-windup',
        ),
        { face: true },
      );
      // Classic brass twin-loop wind-up key on top, gently swaying as Nod moves.
      const sway = { free: true, sway: { pivot: [0, 0.29, 0], k: 0.9 } };
      const shaft = solid([...ring(0.27, 0.052, 0.048, 6, 0.5), ...ring(0.47, 0.046, 0.042, 6, 0.5)], { orange: true, ...sway });
      const loop = (s) => {
        const n = 6, inner = 0.06, outer = 0.128, thick = 0.024, cx = 0.142 * s, cy = 0.495;
        const v = [], f = [];
        for (let k = 0; k < n; k++) {
          const a = (k / n) * TAU, c = Math.cos(a), sn = Math.sin(a);
          v.push(
            [cx + outer * c, cy + outer * sn, thick],
            [cx + outer * c, cy + outer * sn, -thick],
            [cx + inner * c, cy + inner * sn, thick],
            [cx + inner * c, cy + inner * sn, -thick],
          );
          const oi = k * 4, ob = oi + 1, ii = oi + 2, ib = oi + 3;
          const nx = ((k + 1) % n) * 4, noi = nx, nob = nx + 1, nii = nx + 2, nib = nx + 3;
          f.push(
            [ii, oi, noi], [ii, noi, nii],
            [ib, nob, ob], [ib, nib, nob],
            [ob, nob, noi], [ob, noi, oi],
            [ib, nii, nib], [ib, ii, nii],
          );
        }
        return folded(v, f, { orange: true, ...sway });
      };
      return [foot(1), foot(-1), body, shaft, loop(1), loop(-1)];
    },
  },

  'nod-bell': {
    eye: [0.14, -0.11, 0.05, 1.12],
    parts: () => {
      // Classic concierge desk bell: dark flared base ring, wide dome and orange push-button plunger.
      const base = solid([...ring(FLOOR, 0.47, 0.41, 10, 0.5), ...ring(-0.38, 0.45, 0.39, 10, 0.5)], { card: true });
      const dome = solid(
        wobble(
          [
            ...ring(-0.4, 0.44, 0.38, 10, 0.5),
            ...ring(-0.22, 0.43, 0.37, 10, 0),
            ...ring(0.0, 0.38, 0.33, 9, 0.5),
            ...ring(0.18, 0.25, 0.22, 8, 0),
            [0, 0.27, 0],
          ],
          0.007,
          'nod-bell',
        ),
        { face: true },
      );
      const collar = solid([...ring(0.24, 0.105, 0.1, 7, 0.5), ...ring(0.31, 0.088, 0.084, 7, 0.5)], { card: true });
      const stem = solid([...ring(0.3, 0.048, 0.046, 6, 0), ...ring(0.39, 0.048, 0.046, 6, 0)], { orange: true, tone: -0.08 });
      const button = solid([...ring(0.38, 0.155, 0.145, 8, 0.5), ...ring(0.445, 0.15, 0.14, 8, 0.5), [0, 0.465, 0]], { orange: true });
      return [base, dome, collar, stem, button];
    },
  },

  'nod-sprout': {
    eye: [0.135, -0.05, 0.049, 1.12],
    parts: () => {
      const base = solid([...ring(FLOOR, 0.27, 0.24, 7, 0.5), ...ring(-0.34, 0.34, 0.3, 7, 0.5)], { tone: -0.14 });
      const body = solid(
        wobble(
          [...ring(-0.36, 0.35, 0.31, 7, 0.5), ...ring(-0.18, 0.42, 0.37, 8, 0), ...ring(0.08, 0.4, 0.35, 8, 0.5), ...ring(0.24, 0.26, 0.23, 6, 0), [0, 0.29, 0]],
          0.008,
          'nod-sprout',
        ),
        { face: true },
      );
      const sway = { free: true, sway: { pivot: [0, 0.27, 0], k: 1.0 } };
      const stem = limb([[0, 0.25, 0], [-0.01, 0.34, 0], [0.01, 0.42, 0]], [0.038, 0.032, 0.026], [0.02, 0.46, 0], 5, { card: true, ...sway });
      // Two crisp creased origami leaves arching out in opposite directions.
      const leafR = solid(
        [[0.01, 0.41, 0], [0.15, 0.52, 0.07], [0.34, 0.57, 0.03], [0.18, 0.41, -0.05], [0.16, 0.48, -0.01]],
        { orange: true, ...sway },
      );
      const leafL = solid(
        [[0, 0.39, 0], [-0.12, 0.49, 0.05], [-0.28, 0.51, -0.01], [-0.14, 0.39, -0.05], [-0.13, 0.45, 0.0]],
        { pale: true, ...sway },
      );
      return [base, body, stem, leafR, leafL];
    },
  },

  'nod-beacon': {
    eye: [0.12, 0.08, 0.05, 1.1],
    parts: () => {
      // Tapered lighthouse tower, dark gallery ring, bright white lantern room
      // with a wide flat front window (for overhanging sticker eyes), and an orange dome + spire.
      const tower = solid(
        [...ring(FLOOR, 0.38, 0.34, 8, 0.5), ...ring(-0.28, 0.35, 0.31, 8, 0.5), ...ring(-0.1, 0.31, 0.27, 8, 0.5)],
        {},
      );
      const gallery = solid([...ring(-0.11, 0.365, 0.325, 8, 0.5), ...ring(-0.045, 0.365, 0.325, 8, 0.5)], { card: true });
      const oct = (y) => both([[0.21, y, 0.27], [0.3, y, 0.14], [0.3, y, -0.14], [0.21, y, -0.26]]);
      const lantern = solid([...oct(-0.05), ...oct(0.24)], { face: true, pale: true });
      const roof = solid(
        [...ring(0.235, 0.345, 0.31, 8, 0.5), ...ring(0.32, 0.27, 0.24, 8, 0.5), ...ring(0.41, 0.14, 0.13, 8, 0.5), [0, 0.45, 0]],
        { orange: true },
      );
      const spire = solid([...ring(0.43, 0.055, 0.055, 5, 0), [0, 0.61, 0]], { orange: true, tone: -0.08 });
      return [tower, gallery, lantern, roof, spire];
    },
  },

  'nod-halo': {
    eye: [0.13, -0.02, 0.049, 1.12],
    parts: () => {
      const body = solid(
        wobble(
          [...ring(FLOOR, 0.27, 0.24, 7, 0.5), ...ring(-0.27, 0.39, 0.34, 8, 0), ...ring(0.02, 0.38, 0.33, 8, 0.5), ...ring(0.22, 0.26, 0.23, 7, 0), [0, 0.29, 0]],
          0.008,
          'nod-halo',
        ),
        { face: true },
      );
      // Twin crisp folded white origami wings tucked neatly at the sides.
      const wing = (s) =>
        solid(
          [
            [0.33 * s, 0.01, -0.03], [0.35 * s, -0.22, -0.05],
            [0.54 * s, 0.11, -0.11], [0.51 * s, -0.14, -0.1],
            [0.44 * s, -0.28, -0.08], [0.43 * s, -0.04, 0.02],
          ],
          { pale: true },
        );
      // Floating tilted folded paper halo hovering overhead and swaying gently.
      const n = 10, inner = 0.2, outer = 0.295, thick = 0.024;
      const v = [], f = [];
      for (let k = 0; k < n; k++) {
        const a = (k / n) * TAU, b = ((k + 0.5) / n) * TAU;
        v.push([inner * Math.sin(a), thick, inner * Math.cos(a)], [inner * Math.sin(a), -thick, inner * Math.cos(a)], [outer * Math.sin(b), 0, outer * Math.cos(b)]);
        const top = k * 3, under = top + 1, rim = top + 2, next = ((k + 1) % n) * 3;
        f.push([top, rim, next], [rim, next + 2, next], [under, next + 1, rim], [rim, next + 1, next + 2], [top, next, under], [next, next + 1, under]);
      }
      const halo = folded(perch(v, [0.28, 0, -0.1], [0, 0.49, 0.02]), f, { orange: true, free: true, sway: { pivot: [0, 0.25, 0], k: 0.9 } });
      return [body, wing(1), wing(-1), halo];
    },
  },

  'nod-sleuth': {
    eye: [0.135, -0.06, 0.048, 1.12],
    parts: () => {
      const body = solid(
        wobble(
          [...ring(FLOOR, 0.28, 0.24, 7, 0.5), ...ring(-0.27, 0.4, 0.35, 8, 0), ...ring(0.0, 0.4, 0.35, 8, 0.5), ...ring(0.18, 0.3, 0.26, 7, 0), [0, 0.25, 0]],
          0.008,
          'nod-sleuth',
        ),
        { face: true },
      );
      // Crisp upturned white trench-coat collar around the base.
      const collar = solid([...ring(-0.47, 0.31, 0.27, 8, 0.5), ...ring(-0.33, 0.41, 0.36, 8, 0.5)], { pale: true });
      // Double-billed deerstalker hat tilted gently back so the face stays open.
      const tilt = [-0.14, -0.18, -0.04], at = [0, 0.16, 0];
      const crown = solid(perch([...ring(-0.01, 0.37, 0.36, 8, 0.5), ...ring(0.14, 0.35, 0.34, 8, 0.5), ...ring(0.26, 0.22, 0.21, 8, 0.5), [0, 0.3, 0]], tilt, at), { card: true });
      const bill = (dir) =>
        solid(
          perch(
            [
              ...both([[0.27, 0.01, 0.22 * dir], [0.18, 0.0, 0.47 * dir], [0.26, -0.025, 0.22 * dir], [0.17, -0.025, 0.47 * dir]]),
              [0, 0.026, 0.34 * dir],
              [0, 0.012, 0.52 * dir],
              [0, -0.006, 0.34 * dir],
              [0, -0.015, 0.515 * dir],
            ],
            tilt,
            at,
          ),
          { card: true, tone: -0.06 },
        );
      const earTie = (s) =>
        solid(
          perch(
            [[0.34 * s, 0.02, 0.08], [0.34 * s, 0.02, -0.08], [0.41 * s, 0.13, 0.06], [0.41 * s, 0.13, -0.06], [0.22 * s, 0.26, 0.03], [0.22 * s, 0.26, -0.03]],
            tilt,
            at,
          ),
          { card: true, tone: 0.07 },
        );
      const topBtn = solid(perch([...ring(0.295, 0.045, 0.045, 5, 0), [0, 0.33, 0], [0, 0.28, 0]], tilt, at), { orange: true });
      // Hollow brass monocle hovering cleanly round the right eye.
      const mz = depthAt([body], 0.135, -0.06) + 0.024;
      const monocle = uprightRing([0.135, -0.06, mz], 0.09, 0.118, 0.014, 8, { orange: true }, 0.5);
      return [body, collar, crown, bill(1), bill(-1), earTie(1), earTie(-1), topBtn, monocle];
    },
  },

  'nod-jester': {
    eye: [0.135, -0.06, 0.049, 1.12],
    parts: () => {
      const body = solid(
        wobble(
          [...ring(FLOOR, 0.26, 0.23, 6, 0.5), ...ring(-0.27, 0.41, 0.36, 8, 0), ...ring(0.0, 0.4, 0.35, 8, 0.5), ...ring(0.19, 0.29, 0.25, 6, 0), [0, 0.26, 0]],
          0.008,
          'nod-jester',
        ),
        { face: true },
      );
      // Crisp ruffled white collar round the base.
      const ruff = solid([...ring(-0.47, 0.32, 0.28, 9, 0.5), ...ring(-0.37, 0.41, 0.36, 9, 0), ...ring(-0.32, 0.34, 0.3, 9, 0.5)], { pale: true });
      const band = solid([...ring(0.15, 0.34, 0.3, 8, 0.5), ...ring(0.24, 0.29, 0.26, 8, 0.5)], { card: true });
      // Twin drooping curved jester horns with swaying orange jingle bells at the tips.
      const horn = (s) => {
        const tip = [0.47 * s, 0.28, 0.02];
        const curve = limb(
          [[0.06 * s, 0.21, 0], [0.17 * s, 0.38, 0], [0.33 * s, 0.44, 0.01], [0.44 * s, 0.36, 0.02]],
          [0.145, 0.115, 0.08, 0.048],
          tip,
          6,
          { card: true, tone: s > 0 ? 0 : 0.06 },
        );
        const bell = gem([0.49 * s, 0.24, 0.02], 0.068, 0.072, { orange: true, free: true, sway: { pivot: tip, k: 1.3 } });
        return [curve, bell];
      };
      return [body, ruff, band, ...horn(1), ...horn(-1)];
    },
  },

  'nod-knight': {
    eye: [0.13, -0.07, 0.049, 1.12],
    parts: () => {
      const body = solid(
        wobble(
          [...ring(FLOOR, 0.3, 0.26, 8, 0.5), ...ring(-0.26, 0.4, 0.35, 8, 0.5), ...ring(0.04, 0.39, 0.34, 8, 0.5), ...ring(0.22, 0.3, 0.26, 8, 0.5), [0, 0.28, 0]],
          0.008,
          'nod-knight',
        ),
        { face: true },
      );
      // Faceted dark helmet cap + proud raised white visor plate + sweeping orange crest plume.
      const helm = solid(
        [...ring(0.12, 0.41, 0.37, 8, 0.5), ...ring(0.28, 0.36, 0.33, 8, 0.5), ...ring(0.4, 0.22, 0.21, 8, 0.5), [0, 0.44, 0]],
        { card: true },
      );
      const visor = solid(
        [
          ...both([[0.36, 0.12, 0.22], [0.22, 0.13, 0.41], [0.32, 0.27, 0.2], [0.19, 0.29, 0.35]]),
          [0, 0.145, 0.45],
          [0, 0.31, 0.38],
          [0, 0.21, 0.24],
        ],
        { pale: true },
      );
      const plume = limb(
        [[0, 0.41, 0.14], [0, 0.56, 0.05], [0, 0.61, -0.12], [0, 0.53, -0.3]],
        [[0.052, 0.075], [0.062, 0.09], [0.058, 0.085], [0.042, 0.06]],
        [0, 0.38, -0.4],
        5,
        { orange: true },
        [1, 0, 0],
      );
      return [body, helm, visor, plume];
    },
  },

  'nod-astro': {
    eye: [0.13, 0.03, 0.052, 1.12],
    parts: () => {
      // Rounded faceted space-suit helmet with dark neck ring, wide white visor (sticker eyes), and orange comm pods.
      const collar = solid([...ring(FLOOR, 0.34, 0.3, 8, 0.5), ...ring(-0.36, 0.35, 0.31, 8, 0.5)], { card: true });
      const helmet = solid(
        wobble(
          [
            ...ring(-0.38, 0.35, 0.32, 8, 0.5),
            ...ring(-0.2, 0.45, 0.41, 10, 0),
            ...ring(0.1, 0.45, 0.41, 10, 0.5),
            ...ring(0.32, 0.34, 0.31, 8, 0),
            [0, 0.44, 0],
          ],
          0.006,
          'nod-astro',
        ),
        {},
      );
      const visor = solid(
        [
          ...both([[0.23, 0.22, 0.405], [0.29, 0.15, 0.405], [0.29, -0.1, 0.405], [0.23, -0.17, 0.405]]),
          ...both([[0.26, 0.23, 0.3], [0.32, 0.16, 0.3], [0.32, -0.11, 0.3], [0.26, -0.18, 0.3]]),
        ],
        { face: true, pale: true },
      );
      const pod = (s) =>
        solid(
          [
            ...hoop(0, 0.115, 0.125, 6, 0, 0, 0.02).map(([x, y]) => [0.42 * s, y, x]),
            ...hoop(0, 0.095, 0.105, 6, 0, 0, 0.02).map(([x, y]) => [0.5 * s, y, x]),
          ],
          { orange: true },
        );
      const aerial = solid([...ring(0.1, 0.024, 0.024, 4, 0, 0.47, -0.03), ...ring(0.42, 0.015, 0.015, 4, 0.5, 0.49, -0.03)], { pale: true });
      return [collar, helmet, visor, pod(1), pod(-1), aerial];
    },
  },

  'nod-toadstool': {
    eye: [0.11, -0.18, 0.048, 1.12],
    parts: () => {
      // Plump white mushroom stalk with a flat front face for overhanging black sticker eyes.
      const stalkOct = (y, w, d) => both([[w * 0.72, y, d], [w, y, d * 0.45], [w, y, -d * 0.45], [w * 0.72, y, -d]]);
      const stalk = solid([...stalkOct(FLOOR, 0.27, 0.24), ...stalkOct(-0.28, 0.31, 0.27), ...stalkOct(-0.04, 0.29, 0.26), ...stalkOct(0.14, 0.24, 0.22)], { face: true, pale: true });
      // Wide faceted mushroom cap in the agent's color, tilted gently back so the face stays bright.
      const tilt = [-0.15, 0, -0.06], at = [0, 0.12, -0.02];
      const cap = solid(
        perch(
          [
            ...ring(-0.02, 0.53, 0.46, 10, 0.5),
            ...ring(0.12, 0.52, 0.45, 10, 0),
            ...ring(0.28, 0.38, 0.34, 8, 0.5),
            ...ring(0.38, 0.19, 0.17, 6, 0),
            [0, 0.42, 0],
          ],
          tilt,
          at,
        ),
        {},
      );
      // Three crisp white paper spots stuck proudly on the cap (no face flag so eyes stay on the stalk).
      const spot = (pos, rot, r) => solid(perch([...hoop(0.022, r, r, 6, 0), ...hoop(-0.035, r * 0.9, r * 0.9, 6, 0)], rot, pos), { pale: true });
      const spot1 = spot(perch([[-0.22, 0.25, 0.3]], tilt, at)[0], [-0.55, -0.5, 0], 0.092);
      const spot2 = spot(perch([[0.24, 0.22, 0.29]], tilt, at)[0], [-0.55, 0.52, 0], 0.084);
      const spot3 = spot(perch([[0.02, 0.38, 0.13]], tilt, at)[0], [-1.15, 0, 0], 0.078);
      return [stalk, cap, spot1, spot2, spot3];
    },
  },

  'nod-lantern': {
    eye: [0.135, -0.04, 0.049, 1.12],
    parts: () => {
      // Accordion-ribbed paper lantern between dark wood rims with a top wire arch handle.
      const botRim = solid([...ring(FLOOR, 0.29, 0.26, 8, 0.5), ...ring(-0.39, 0.29, 0.26, 8, 0.5)], { card: true });
      const lowTier = solid([...ring(-0.4, 0.28, 0.25, 8, 0.5), ...ring(-0.29, 0.41, 0.36, 8, 0.5), ...ring(-0.19, 0.37, 0.33, 8, 0.5)], { tone: -0.09 });
      const midTier = solid([...ring(-0.21, 0.38, 0.34, 8, 0.5), ...ring(-0.04, 0.45, 0.4, 8, 0.5), ...ring(0.14, 0.38, 0.34, 8, 0.5)], { face: true });
      const hiTier = solid([...ring(0.12, 0.37, 0.33, 8, 0.5), ...ring(0.22, 0.41, 0.36, 8, 0.5), ...ring(0.31, 0.28, 0.25, 8, 0.5)], { tone: -0.09 });
      const topRim = solid([...ring(0.29, 0.29, 0.26, 8, 0.5), ...ring(0.37, 0.29, 0.26, 8, 0.5)], { card: true });
      const handle = limb(
        [[-0.22, 0.35, 0], [-0.21, 0.48, 0], [-0.1, 0.55, 0], [0, 0.57, 0], [0.1, 0.55, 0], [0.21, 0.48, 0]],
        [0.022, 0.022, 0.022, 0.022, 0.022, 0.022],
        [0.22, 0.35, 0],
        4,
        { card: true },
      );
      const bead = gem([0, 0.585, 0], 0.048, 0.052, { orange: true });
      return [botRim, lowTier, midTier, hiTier, topRim, handle, bead];
    },
  },

  'nod-compass': {
    eye: [0.135, -0.06, 0.049, 1.12],
    parts: () => {
      // Pocket-compass medallion: crisp dark bezel ring, flat-faced dial body, 12-o'clock north pointer and top ring.
      const dial = solid([...hoop(0.18, 0.38, 0.38, 10, 0.5, 0, -0.06), ...hoop(-0.18, 0.38, 0.38, 10, 0.5, 0, -0.06)], { face: true });
      const bezel = uprightRing([0, -0.06, 0], 0.36, 0.44, 0.145, 10, { card: true }, 0.5);
      // Flatten the lowest bezel edge cleanly onto the floor.
      bezel.v = stand(bezel.v);
      const north = solid([[0, 0.39, 0.165], [0.065, 0.28, 0.165], [-0.065, 0.28, 0.165], [0, 0.32, 0.215], [0, 0.32, 0.11]], { orange: true });
      const stem = solid([...ring(0.35, 0.075, 0.075, 6, 0), ...ring(0.45, 0.068, 0.068, 6, 0)], { card: true });
      const loop = uprightRing([0, 0.535, 0], 0.056, 0.105, 0.022, 8, { orange: true, free: true, sway: { pivot: [0, 0.44, 0], k: 1.0 } });
      return [dial, bezel, north, stem, loop];
    },
  },

  'nod-bucket': {
    eye: [0.135, -0.09, 0.049, 1.12],
    parts: () => {
      const body = solid(
        wobble(
          [...ring(FLOOR, 0.26, 0.23, 6, 0.5), ...ring(-0.27, 0.41, 0.36, 8, 0), ...ring(-0.01, 0.41, 0.36, 8, 0.5), ...ring(0.18, 0.3, 0.26, 6, 0), [0, 0.25, 0]],
          0.008,
          'nod-bucket',
        ),
        { face: true },
      );
      // Laid-back white canvas bucket hat cocked back so the eyes stay brightly lit.
      const tilt = [-0.2, 0, -0.1], at = [0.02, 0.19, -0.02];
      const brim = solid(
        perch(
          [...ring(-0.06, 0.49, 0.44, 9, 0.5), ...ring(-0.025, 0.48, 0.43, 9, 0.5), ...ring(0.05, 0.35, 0.32, 9, 0.5)],
          tilt,
          at,
        ),
        { pale: true, tone: -0.07 },
      );
      const ribbon = solid(perch([...ring(0.04, 0.355, 0.325, 9, 0.5), ...ring(0.115, 0.34, 0.31, 9, 0.5)], tilt, at), { orange: true });
      const crown = solid(perch([...ring(0.105, 0.335, 0.305, 9, 0.5), ...ring(0.28, 0.28, 0.255, 9, 0.5), [0, 0.305, 0]], tilt, at), { pale: true });
      return [body, brim, ribbon, crown];
    },
  },

  'nod-builder': {
    eye: [0.135, -0.09, 0.049, 1.12],
    parts: () => {
      const body = solid(
        wobble(
          [...ring(FLOOR, 0.28, 0.24, 7, 0.5), ...ring(-0.27, 0.41, 0.36, 8, 0), ...ring(-0.01, 0.41, 0.36, 8, 0.5), ...ring(0.18, 0.3, 0.26, 7, 0), [0, 0.25, 0]],
          0.008,
          'nod-builder',
        ),
        { face: true },
      );
      // Bright orange ribbed safety hard hat with a center ridge crest, front bill and white emblem.
      const tilt = [-0.14, 0, -0.05], at = [0.01, 0.17, 0];
      const shell = solid(
        perch(
          [...ring(-0.01, 0.405, 0.385, 9, 0.5), ...ring(0.12, 0.39, 0.37, 9, 0.5), ...ring(0.25, 0.29, 0.275, 8, 0.5), ...ring(0.32, 0.15, 0.14, 6, 0), [0, 0.345, 0]],
          tilt,
          at,
        ),
        { orange: true },
      );
      const brim = solid(
        perch(
          [...ring(-0.02, 0.44, 0.41, 9, 0.5), ...ring(0.015, 0.435, 0.405, 9, 0.5), [0, 0.01, 0.52], [0, -0.02, 0.52], [0.22, 0.005, 0.46], [-0.22, 0.005, 0.46]],
          tilt,
          at,
        ),
        { orange: true, tone: -0.07 },
      );
      const ridge = solid(
        perch(
          [
            ...both([[0.055, 0.16, 0.36], [0.055, 0.34, 0.2], [0.055, 0.385, 0], [0.055, 0.33, -0.22], [0.055, 0.14, -0.36]]),
            [0, 0.395, 0.08],
            [0, 0.39, -0.1],
            [0, 0.22, 0],
          ],
          tilt,
          at,
        ),
        { orange: true, tone: 0.08 },
      );
      const badge = solid(
        perch([...both([[0.075, 0.19, 0.38], [0.075, 0.09, 0.4]]), [0, 0.22, 0.37], [0, 0.07, 0.405], [0, 0.14, 0.33], [0, 0.14, 0.415]], tilt, at),
        { pale: true },
      );
      return [body, shell, brim, ridge, badge];
    },
  },

  'nod-teapot': {
    eye: [0.125, -0.09, 0.048, 1.12],
    parts: () => {
      // Cozy teapot host: plump body, curved folded spout, dark ear handle, darker lid and orange knob.
      const body = solid(
        wobble(
          [...ring(FLOOR, 0.29, 0.26, 8, 0.5), ...ring(-0.29, 0.43, 0.38, 9, 0), ...ring(-0.02, 0.42, 0.37, 9, 0.5), ...ring(0.18, 0.31, 0.28, 8, 0), [0, 0.24, 0]],
          0.008,
          'nod-teapot',
        ),
        { face: true },
      );
      const lid = solid([...ring(0.18, 0.31, 0.28, 8, 0.5), ...ring(0.28, 0.24, 0.22, 8, 0.5), [0, 0.33, 0]], { tone: -0.15 });
      const knob = solid([...ring(0.31, 0.045, 0.045, 6, 0), ...ring(0.38, 0.085, 0.085, 6, 0.5), [0, 0.43, 0]], { orange: true });
      const spout = limb(
        [[0.34, -0.22, 0.02], [0.45, -0.14, 0.03], [0.51, 0.0, 0.04], [0.56, 0.11, 0.04]],
        [0.09, 0.072, 0.056, 0.048],
        [0.6, 0.16, 0.04],
        6,
        { tone: 0.07 },
      );
      const handle = limb(
        [[-0.34, 0.11, 0], [-0.49, 0.09, 0], [-0.56, -0.04, 0], [-0.51, -0.18, 0]],
        [0.042, 0.04, 0.04, 0.04],
        [-0.35, -0.24, 0],
        5,
        { card: true },
      );
      return [body, lid, knob, spout, handle];
    },
  },

  'nod-operator': {
    eye: [0.135, -0.02, 0.049, 1.12],
    parts: () => {
      const body = solid(
        wobble(
          [...ring(FLOOR, 0.27, 0.24, 7, 0.5), ...ring(-0.27, 0.41, 0.36, 8, 0), ...ring(0.02, 0.41, 0.36, 8, 0.5), ...ring(0.22, 0.3, 0.26, 7, 0), [0, 0.29, 0]],
          0.008,
          'nod-operator',
        ),
        { face: true },
      );
      const cz = depthAt([body], 0, -0.37);
      // Crisp folded white switchboard collar lapels.
      const lapel = (s) =>
        solid(
          [[0.02 * s, -0.36, cz + 0.02], [0.22 * s, -0.29, cz - 0.02], [0.24 * s, -0.44, cz - 0.03], [0.06 * s, -0.46, cz + 0.01], [0.13 * s, -0.36, cz - 0.09], [0.12 * s, -0.39, cz + 0.035]],
          { pale: true },
        );
      // Asymmetric single-ear headset: chunky left earcup, sleek arch, small right temple pad.
      const band = limb(
        [[-0.41, 0.02, 0], [-0.42, 0.2, 0], [-0.3, 0.37, 0], [-0.12, 0.445, 0], [0.04, 0.455, 0], [0.22, 0.41, 0], [0.38, 0.26, 0]],
        [[0.028, 0.052], [0.028, 0.054], [0.028, 0.058], [0.03, 0.06], [0.03, 0.06], [0.028, 0.056], [0.026, 0.05]],
        [0.41, 0.1, 0],
        4,
        { card: true },
      );
      const cup = solid(
        [
          ...hoop(0, 0.13, 0.155, 7, 0, 0, -0.02).map(([x, y]) => [-0.38, y, x]),
          ...hoop(0, 0.12, 0.145, 7, 0, 0, -0.02).map(([x, y]) => [-0.485, y, x]),
        ],
        { card: true, tone: -0.04 },
      );
      const cupTrim = solid(
        [
          ...hoop(0, 0.08, 0.1, 7, 0, 0, -0.02).map(([x, y]) => [-0.47, y, x]),
          ...hoop(0, 0.065, 0.082, 7, 0, 0, -0.02).map(([x, y]) => [-0.515, y, x]),
        ],
        { pale: true },
      );
      const pad = solid(
        [
          ...hoop(0, 0.075, 0.09, 6, 0, 0, 0.1).map(([x, y]) => [0.37, y, x]),
          ...hoop(0, 0.065, 0.08, 6, 0, 0, 0.1).map(([x, y]) => [0.44, y, x]),
        ],
        { card: true, tone: 0.06 },
      );
      // Bold folded boom mic arm sweeping forward to an orange foam windscreen near the lower cheek.
      const boom = limb(
        [[-0.45, -0.06, 0.05], [-0.43, -0.16, 0.24], [-0.28, -0.22, 0.37]],
        [0.026, 0.024, 0.022],
        [-0.14, -0.235, 0.42],
        4,
        { card: true },
        [0, 1, 0],
      );
      const micTip = solid(
        [...hoop(0.455, 0.052, 0.044, 6, 0, -0.12, -0.235), ...hoop(0.39, 0.048, 0.04, 6, 0.5, -0.15, -0.235)],
        { orange: true },
      );
      return [body, lapel(1), lapel(-1), band, cup, cupTrim, pad, boom, micTip];
    },
  },

  'nod-atc': {
    eye: [0.135, -0.04, 0.049, 1.12],
    parts: () => {
      const body = solid(
        wobble(
          [...ring(FLOOR, 0.28, 0.24, 7, 0.5), ...ring(-0.26, 0.41, 0.36, 8, 0), ...ring(0.02, 0.41, 0.36, 8, 0.5), ...ring(0.22, 0.3, 0.26, 7, 0), [0, 0.29, 0]],
          0.008,
          'nod-atc',
        ),
        { face: true },
      );
      // Open-top folded white control-tower visor tilted back so the eyes stay wide open and lit.
      const vTilt = [-0.2, 0, -0.04], vAt = [0, 0.17, 0];
      const vBand = solid(perch([...ring(-0.02, 0.385, 0.355, 8, 0.5), ...ring(0.075, 0.375, 0.345, 8, 0.5)], vTilt, vAt), { pale: true });
      const vBrim = solid(
        perch(
          [
            ...both([[0.32, -0.01, 0.18], [0.26, 0.005, 0.4], [0.14, 0.005, 0.54], [0.31, -0.036, 0.18], [0.25, -0.025, 0.4], [0.13, -0.022, 0.54]]),
            [0, 0.032, 0.35],
            [0, 0.022, 0.58],
            [0, -0.002, 0.35],
            [0, -0.008, 0.575],
          ],
          vTilt,
          vAt,
        ),
        { pale: true, tone: -0.07 },
      );
      // Heavy double-ear aviation headset with a right-side boom mic and orange foam windscreen.
      const band = limb(
        [[-0.41, 0.02, -0.02], [-0.42, 0.21, -0.02], [-0.31, 0.39, -0.02], [-0.14, 0.475, -0.02], [0, 0.495, -0.02], [0.14, 0.475, -0.02], [0.31, 0.39, -0.02], [0.42, 0.21, -0.02]],
        [[0.034, 0.062], [0.034, 0.066], [0.034, 0.072], [0.036, 0.076], [0.038, 0.078], [0.036, 0.076], [0.034, 0.072], [0.034, 0.066]],
        [0.41, 0.02, -0.02],
        4,
        { card: true },
      );
      const cup = (s) => [
        solid(
          [
            ...hoop(0, 0.14, 0.17, 7, 0, 0, -0.02).map(([x, y]) => [0.38 * s, y, x - 0.02]),
            ...hoop(0, 0.13, 0.16, 7, 0, 0, -0.02).map(([x, y]) => [0.495 * s, y, x - 0.02]),
          ],
          { card: true, tone: -0.04 },
        ),
        solid(
          [
            ...hoop(0, 0.085, 0.105, 7, 0, 0, -0.02).map(([x, y]) => [0.48 * s, y, x - 0.02]),
            ...hoop(0, 0.07, 0.088, 7, 0, 0, -0.02).map(([x, y]) => [0.53 * s, y, x - 0.02]),
          ],
          { card: true, tone: 0.1 },
        ),
      ];
      const boom = limb(
        [[0.46, -0.08, 0.04], [0.44, -0.18, 0.24], [0.28, -0.24, 0.38]],
        [0.026, 0.024, 0.022],
        [0.14, -0.25, 0.42],
        4,
        { card: true },
        [0, 1, 0],
      );
      const micTip = solid(
        [...hoop(0.455, 0.054, 0.045, 6, 0, 0.12, -0.25), ...hoop(0.39, 0.05, 0.04, 6, 0.5, 0.15, -0.25)],
        { orange: true },
      );
      return [body, vBand, vBrim, band, ...cup(1), ...cup(-1), boom, micTip];
    },
  },

  'nod-marshal': {
    eye: [0.13, -0.03, 0.049, 1.12],
    parts: () => {
      const body = solid(
        wobble(
          [...ring(FLOOR, 0.28, 0.24, 8, 0.5), ...ring(-0.26, 0.39, 0.34, 8, 0.5), ...ring(0.05, 0.39, 0.34, 8, 0.5), ...ring(0.24, 0.28, 0.25, 8, 0.5), [0, 0.31, 0]],
          0.008,
          'nod-marshal',
        ),
        { face: true },
      );
      // High-vis orange vest base with a crisp white reflective stripe.
      const vest = solid([...ring(FLOOR, 0.31, 0.27, 8, 0.5), ...ring(-0.34, 0.4, 0.35, 8, 0.5)], { orange: true });
      const stripe = solid([...ring(-0.42, 0.365, 0.32, 8, 0.5), ...ring(-0.37, 0.395, 0.348, 8, 0.5)], { pale: true });
      // Heavy aviation safety ear defenders.
      const band = limb(
        [[-0.39, 0.04, 0], [-0.4, 0.21, 0], [-0.29, 0.37, 0], [-0.13, 0.45, 0], [0, 0.47, 0], [0.13, 0.45, 0], [0.29, 0.37, 0], [0.4, 0.21, 0]],
        [[0.032, 0.058], [0.032, 0.062], [0.032, 0.066], [0.034, 0.07], [0.036, 0.072], [0.034, 0.07], [0.032, 0.066], [0.032, 0.062]],
        [0.39, 0.04, 0],
        4,
        { card: true },
      );
      const ear = (s) => [
        solid(
          [
            ...hoop(0, 0.13, 0.155, 7, 0, 0, 0.02).map(([x, y]) => [0.36 * s, y, x]),
            ...hoop(0, 0.125, 0.15, 7, 0, 0, 0.02).map(([x, y]) => [0.455 * s, y, x]),
          ],
          { card: true },
        ),
        solid(
          [
            ...hoop(0, 0.1, 0.125, 7, 0, 0, 0.02).map(([x, y]) => [0.44 * s, y, x]),
            ...hoop(0, 0.08, 0.1, 7, 0, 0, 0.02).map(([x, y]) => [0.495 * s, y, x]),
          ],
          { orange: true },
        ),
      ];
      // Twin bright orange runway marshalling wands held up at the sides, swaying as Nod moves.
      const wand = (s) => {
        const wTilt = [0.06, 0, -0.26 * s], wAt = [0.51 * s, -0.16, 0.1];
        const sway = { free: true, sway: { pivot: wAt, k: 1.15 } };
        const grip = solid(perch([...ring(-0.08, 0.038, 0.038, 6, 0), ...ring(0.06, 0.042, 0.042, 6, 0)], wTilt, wAt), { card: true, ...sway });
        const glow = solid(perch([...ring(0.05, 0.048, 0.048, 6, 0.5), ...ring(0.36, 0.038, 0.038, 6, 0.5), [0, 0.39, 0]], wTilt, wAt), { orange: true, ...sway });
        return [grip, glow];
      };
      return [body, vest, stripe, band, ...ear(1), ...ear(-1), ...wand(1), ...wand(-1)];
    },
  },

  'nod-tower': {
    eye: [0.125, 0.08, 0.052, 1.1],
    parts: () => {
      // Architectural ATC control tower: tapered shaft, dark catwalk, flared white panoramic glass cab (sticker eyes) and swaying radar dish.
      const shaft = solid([...ring(FLOOR, 0.35, 0.31, 8, 0.5), ...ring(-0.28, 0.3, 0.27, 8, 0.5), ...ring(-0.09, 0.27, 0.24, 8, 0.5)], {});
      const deck = solid([...ring(-0.11, 0.34, 0.3, 8, 0.5), ...ring(-0.05, 0.34, 0.3, 8, 0.5)], { card: true });
      // Flared outward like a real panoramic ATC cab, with a wide flat front glass face.
      const cabOct = (y, w, d) => both([[w * 0.72, y, d], [w, y, d * 0.44], [w, y, -d * 0.44], [w * 0.72, y, -d]]);
      const cab = solid([...cabOct(-0.055, 0.31, 0.26), ...cabOct(0.24, 0.38, 0.31)], { face: true, pale: true });
      const roof = solid([...ring(0.23, 0.42, 0.36, 8, 0.5), ...ring(0.295, 0.4, 0.34, 8, 0.5), [0, 0.315, 0]], { card: true });
      // Tilted swaying rooftop radar dish with a white feed horn.
      const sway = { free: true, sway: { pivot: [0, 0.29, 0], k: 1.0 } };
      const mast = solid([...ring(0.28, 0.042, 0.042, 5, 0), ...ring(0.42, 0.032, 0.032, 5, 0)], { card: true, ...sway });
      const rTilt = [-0.55, 0.32, -0.16], rAt = [0.03, 0.47, 0.01];
      const dish = solid(
        perch(
          [...hoop(0.03, 0.165, 0.165, 8, 0), ...hoop(-0.025, 0.11, 0.11, 8, 0.5), [0, 0, -0.055]],
          rTilt,
          rAt,
        ),
        { orange: true, ...sway },
      );
      const horn = solid(
        perch([...hoop(0.01, 0.035, 0.035, 5, 0), ...hoop(0.11, 0.018, 0.018, 5, 0.5), [0, 0, 0.135]], rTilt, rAt),
        { pale: true, ...sway },
      );
      return [shaft, deck, cab, roof, mast, dish, horn];
    },
  },

  'nod-director': {
    eye: [0.13, -0.01, 0.049, 1.12],
    parts: () => {
      const body = solid(
        wobble(
          [...ring(FLOOR, 0.29, 0.25, 7, 0.5), ...ring(-0.27, 0.39, 0.34, 8, 0), ...ring(0.03, 0.39, 0.34, 8, 0.5), ...ring(0.23, 0.29, 0.25, 7, 0), [0, 0.3, 0]],
          0.008,
          'nod-director',
        ),
        { face: true },
      );
      const cz = depthAt([body], 0, -0.37);
      // Crisp white flight-director shirt collar and neat dark folded necktie.
      const collar = solid([...ring(-0.46, 0.32, 0.28, 7, 0.5), ...ring(-0.35, 0.37, 0.32, 7, 0.5)], { pale: true });
      const tie = solid(
        [...both([[0.045, -0.33, cz + 0.025], [0.06, -0.43, cz + 0.02]]), [0, -0.31, cz + 0.045], [0, -0.475, cz + 0.02], [0, -0.39, cz - 0.04]],
        { card: true },
      );
      // Retro mission-control comms headset with twin earpieces, status light and boom mic.
      const band = limb(
        [[-0.39, 0.04, 0], [-0.4, 0.22, 0], [-0.29, 0.38, 0], [-0.13, 0.46, 0], [0, 0.48, 0], [0.13, 0.46, 0], [0.29, 0.38, 0], [0.4, 0.22, 0]],
        [[0.028, 0.056], [0.028, 0.058], [0.03, 0.062], [0.032, 0.066], [0.034, 0.068], [0.032, 0.066], [0.03, 0.062], [0.028, 0.058]],
        [0.39, 0.04, 0],
        4,
        { card: true },
      );
      const ear = (s) =>
        solid(
          [
            ...hoop(0, 0.115, 0.145, 7, 0, 0, 0.01).map(([x, y]) => [0.36 * s, y, x]),
            ...hoop(0, 0.105, 0.13, 7, 0, 0, 0.01).map(([x, y]) => [0.465 * s, y, x]),
          ],
          { card: true, tone: -0.04 },
        );
      const statusDot = gem([0.485, 0.07, 0.06], 0.038, 0.042, { orange: true });
      const boom = limb(
        [[-0.44, -0.04, 0.05], [-0.42, -0.15, 0.24], [-0.27, -0.21, 0.37]],
        [0.025, 0.023, 0.021],
        [-0.14, -0.225, 0.41],
        4,
        { card: true },
        [0, 1, 0],
      );
      const micTip = solid(
        [...hoop(0.445, 0.05, 0.042, 6, 0, -0.12, -0.225), ...hoop(0.38, 0.046, 0.038, 6, 0.5, -0.15, -0.225)],
        { orange: true },
      );
      return [body, collar, tie, band, ear(1), ear(-1), statusDot, boom, micTip];
    },
  },

  'nod-logo-mark': {
    eye: [0.11, -0.055, 0.048, 1.12],
    black: true,
    parts: () => {
      // Direct 3D folded-paper translation of the Nod logo: bold black ring,
      // slightly recessed white face disc (for overhanging sticker eyes), and pink orb at 1:30.
      const frame = uprightRing([0, -0.055, 0], 0.295, 0.44, 0.145, 12, { card: true }, 0.5);
      frame.v = stand(frame.v);
      const face = solid([...hoop(0.115, 0.31, 0.31, 12, 0.5, 0, -0.055), ...hoop(-0.115, 0.31, 0.31, 12, 0.5, 0, -0.055)], { face: true, pale: true });
      const dot = orb([0.3, 0.235, 0.04], 0.165);
      return [face, frame, dot];
    },
  },

  'nod-logo-orbit': {
    eye: [0.11, -0.07, 0.048, 1.12],
    black: true,
    parts: () => {
      // Same bold black ring + recessed white face, with the pink dot floating
      // just off the 1:30 rim and swaying on springs as Nod moves.
      const frame = uprightRing([0, -0.07, 0], 0.29, 0.425, 0.14, 12, { card: true }, 0.5);
      frame.v = stand(frame.v);
      const face = solid([...hoop(0.115, 0.305, 0.305, 12, 0.5, 0, -0.07), ...hoop(-0.115, 0.305, 0.305, 12, 0.5, 0, -0.07)], { face: true, pale: true });
      const dot = orb([0.37, 0.295, 0.03], 0.145, { free: true, sway: { pivot: [0.27, 0.195, 0], k: 1.2 } });
      return [face, frame, dot];
    },
  },

  'nod-logo-hood': {
    eye: [0.115, -0.06, 0.05, 1.12],
    black: true,
    parts: () => {
      // Cozy plush 3D character derived from the logo: a plump dark circular hood
      // framing a warm recessed white face, with a swaying oversized pink side pom-pom at 1:30.
      const hood = solid(
        wobble(
          [
            ...ring(FLOOR, 0.28, 0.24, 7, 0.5),
            ...ring(-0.28, 0.44, 0.38, 10, 0),
            ...ring(0.02, 0.44, 0.38, 10, 0.5),
            ...ring(0.26, 0.32, 0.28, 8, 0),
            [0, 0.38, 0],
          ],
          0.008,
          'nod-logo-hood',
        ),
        { card: true },
      );
      const face = solid(
        [
          ...hoop(0.375, 0.275, 0.265, 10, 0.5, 0, -0.06),
          ...hoop(0.24, 0.305, 0.295, 10, 0.5, 0, -0.06),
        ],
        { face: true, pale: true },
      );
      const sway = { free: true, sway: { pivot: [0.25, 0.21, 0], k: 0.95 } };
      const tie = solid(perch([...ring(-0.02, 0.095, 0.095, 6, 0), ...ring(0.05, 0.08, 0.08, 6, 0)], [0, 0, -0.78], [0.26, 0.22, 0.02]), { tone: -0.12, ...sway });
      const pom = orb([0.33, 0.29, 0.04], 0.175, sway);
      return [hood, face, tie, pom];
    },
  },

  'nod-logo-dispatch': {
    eye: [0.105, -0.055, 0.048, 1.12],
    black: true,
    parts: () => {
      // Nod logo meets ATC/dispatch: black ring + recessed white face, with the
      // pink 1:30 orb acting as a comms transceiver node with a curved boom mic.
      const frame = uprightRing([0, -0.065, 0], 0.29, 0.43, 0.145, 12, { card: true }, 0.5);
      frame.v = stand(frame.v);
      const face = solid([...hoop(0.115, 0.305, 0.305, 12, 0.5, 0, -0.065), ...hoop(-0.115, 0.305, 0.305, 12, 0.5, 0, -0.065)], { face: true, pale: true });
      const node = orb([0.3, 0.225, 0.04], 0.158);
      const cap = solid(
        perch([...hoop(0.03, 0.08, 0.08, 7, 0), ...hoop(-0.02, 0.075, 0.075, 7, 0)], [-0.45, 0.55, 0], [0.39, 0.295, 0.12]),
        { pale: true },
      );
      const boom = limb(
        [[0.36, 0.125, 0.1], [0.4, -0.095, 0.21], [0.27, -0.225, 0.29]],
        [0.025, 0.023, 0.021],
        [0.14, -0.245, 0.3],
        4,
        { card: true },
        [0, 1, 0],
      );
      const micTip = solid([...hoop(0.325, 0.05, 0.042, 6, 0, 0.11, -0.245), ...hoop(0.27, 0.046, 0.038, 6, 0.5, 0.14, -0.245)], {});
      return [face, frame, node, cap, boom, micTip];
    },
  },

  'nod-logo-warm': {
    eye: [0.115, -0.055, 0.049, 1.12],
    black: true,
    parts: () => {
      // Warm pink-first take on the logo: plump colored center face framed by a
      // bold dark outer ring and topped at 1:30 with a crisp white paper orb.
      const face = solid(
        [
          ...hoop(0.18, 0.31, 0.31, 12, 0.5, 0, -0.055),
          ...hoop(0.225, 0.22, 0.22, 8, 0.5, 0, -0.055),
          ...hoop(-0.18, 0.31, 0.31, 12, 0.5, 0, -0.055),
          ...hoop(-0.225, 0.22, 0.22, 8, 0.5, 0, -0.055),
        ],
        { face: true },
      );
      const frame = uprightRing([0, -0.055, 0], 0.295, 0.44, 0.145, 12, { card: true }, 0.5);
      frame.v = stand(frame.v);
      const dot = orb([0.3, 0.235, 0.04], 0.16, { pale: true });
      return [face, frame, dot];
    },
  },

  'nod-logo-perch': {
    eye: [0.088, 0.19, 0.042, 1.12],
    black: true,
    parts: () => {
      // Real hollow open black ring shifted bottom-left so the plump pink head
      // sits at its 1:30 rim while staying centered on x = 0 for symmetric eyes.
      const ringPart = uprightRing([-0.14, -0.128, -0.03], 0.225, 0.365, 0.11, 12, { card: true }, 0.5);
      ringPart.v = stand(ringPart.v);
      const head = solid(
        wobble(
          [
            ...ring(-0.06, 0.16, 0.15, 6, 0.5, 0, 0.05),
            ...ring(0.07, 0.265, 0.24, 8, 0, 0, 0.05),
            ...ring(0.25, 0.26, 0.235, 8, 0.5, 0, 0.05),
            ...ring(0.38, 0.16, 0.15, 6, 0, 0, 0.05),
            [0, 0.43, 0.05],
          ],
          0.006,
          'nod-logo-perch',
        ),
        { face: true },
      );
      return [ringPart, head];
    },
  },

  'nod-logo-crown': {
    eye: [0.135, -0.06, 0.049, 1.12],
    black: true,
    parts: () => {
      // Friendly warm rounded Nod body crowned by a tilted floating miniature
      // black-ring + pink-dot logo hovering overhead as a swaying brand halo.
      const body = solid(
        wobble(
          [...ring(FLOOR, 0.26, 0.23, 6, 0.5), ...ring(-0.27, 0.42, 0.36, 8, 0), ...ring(0.01, 0.42, 0.36, 8, 0.5), ...ring(0.21, 0.3, 0.26, 6, 0), [0, 0.28, 0]],
          0.008,
          'nod-logo-crown',
        ),
        { face: true },
      );
      const sway = { free: true, sway: { pivot: [0, 0.24, 0], k: 0.95 } };
      const hTilt = [0.42, 0, -0.14], hAt = [0, 0.46, 0.02];
      const n = 10, inner = 0.17, outer = 0.265, thick = 0.03;
      const v = [], f = [];
      for (let k = 0; k < n; k++) {
        const a = (k / n) * TAU, b = ((k + 0.5) / n) * TAU;
        v.push([inner * Math.sin(a), thick, inner * Math.cos(a)], [inner * Math.sin(a), -thick, inner * Math.cos(a)], [outer * Math.sin(b), 0, outer * Math.cos(b)]);
        const top = k * 3, under = top + 1, rim = top + 2, next = ((k + 1) % n) * 3;
        f.push([top, rim, next], [rim, next + 2, next], [under, next + 1, rim], [rim, next + 1, next + 2], [top, next, under], [next, next + 1, under]);
      }
      const miniRing = folded(perch(v, hTilt, hAt), f, { card: true, ...sway });
      // Back-right (-z) tilts upward under rx = +0.42, placing the dot at 1:30 on the ring.
      const dotAt = perch([[0.18, 0.03, -0.17]], hTilt, hAt)[0];
      const miniDot = orb(dotAt, 0.095, sway);
      return [body, miniRing, miniDot];
    },
  },
};

// Ears, tufts and flippers are glued on, not pushed in: whatever of one would
// be buried in the body (the first part) is pressed out onto its surface, so
// the piece sits on the body along its own edges, as a glued tab of card
// would, and nothing cuts through the body at odd angles. Once glued, they no
// longer swing: the whole character moves as one piece of card. Only what
// floats free of the body (the planet's ring) still trails behind.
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
