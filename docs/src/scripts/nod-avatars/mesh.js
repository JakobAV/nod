// Geometry for paper models. A character is a handful of parts, and a part is
// nothing but a set of points: the faces are found for it, the way folded card
// stretches flat between its corners. From those the renderer gets everything
// that makes the model read as paper: which edges are folds and which are glued
// seams, how much light each corner is shut off from, and a patch of grain for
// every face, cut at its own angle.

export const TAU = Math.PI * 2;
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a) => Math.hypot(a[0], a[1], a[2]);
export const unit = (a) => mul(a, 1 / (len(a) || 1));

// A repeatable stream of numbers in 0..1, so a model is folded the same way every time.
export function seeded(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), h | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// The convex hull of a set of points, as triangles wound anticlockwise seen
// from outside. Built one point at a time: a point outside the hull so far
// removes the faces it can see and is joined to the rim they leave.
function hullFaces(pts) {
  const n = pts.length;
  const far = (score) => {
    let best = -1, at = 0;
    for (let i = 0; i < n; i++) {
      const s = score(pts[i]);
      if (s > best) [best, at] = [s, i];
    }
    return at;
  };
  const a = 0;
  const b = far((p) => len(sub(p, pts[a])));
  const ab = unit(sub(pts[b], pts[a]));
  const c = far((p) => len(cross(sub(p, pts[a]), ab)));
  const abc = unit(cross(ab, sub(pts[c], pts[a])));
  const d = far((p) => Math.abs(dot(sub(p, pts[a]), abc)));
  const inside = mul(add(add(pts[a], pts[b]), add(pts[c], pts[d])), 0.25);

  let faces = [];
  const face = (i, j, k) => {
    let nrm = unit(cross(sub(pts[j], pts[i]), sub(pts[k], pts[i])));
    if (dot(nrm, sub(inside, pts[i])) > 0) {
      [j, k] = [k, j];
      nrm = mul(nrm, -1);
    }
    faces.push({ v: [i, j, k], n: nrm, o: dot(nrm, pts[i]), dead: false });
  };
  face(a, b, c);
  face(a, b, d);
  face(a, c, d);
  face(b, c, d);

  for (let p = 0; p < n; p++) {
    if (p === a || p === b || p === c || p === d) continue;
    const seen = faces.filter((f) => !f.dead && dot(f.n, pts[p]) - f.o > 1e-10);
    if (!seen.length) continue;
    const rim = new Map();
    for (const f of seen) {
      f.dead = true;
      for (let e = 0; e < 3; e++) rim.set(f.v[e] + ',' + f.v[(e + 1) % 3], [f.v[e], f.v[(e + 1) % 3]]);
    }
    for (const [u, v] of rim.values()) if (!rim.has(v + ',' + u)) face(u, v, p);
    faces = faces.filter((f) => !f.dead);
  }
  return faces.map((f) => f.v);
}

// Points that lie in one plane have no single hull, so the faces are found on
// a copy nudged by a hair. Which way a flat patch is split never shows.
function nudged(points, rand, by = 2e-5) {
  return points.map((p) => [p[0] + (rand() - 0.5) * by, p[1] + (rand() - 0.5) * by, p[2] + (rand() - 0.5) * by]);
}

// A convex part: the card stretched over the outermost of these points.
export function solid(points, opts = {}) {
  const rand = seeded('solid' + points.length);
  return { v: points.map((p) => [...p]), f: hullFaces(nudged(points, rand)), convex: true, ...opts };
}

// A part with hollows, where every point can still be seen from the centre:
// the faces are those of the points' directions from it, so each keeps its
// neighbours however far in or out it sits.
export function shell(points, centre = [0, 0, 0], opts = {}) {
  const rand = seeded('shell' + points.length);
  const dirs = points.map((p) => unit(sub(p, centre)));
  return { v: points.map((p) => [...p]), f: hullFaces(nudged(dirs, rand, 2e-4)), convex: false, ...opts };
}

// A part folded to a plan: its points and the faces between them, each wound
// anticlockwise seen from outside. For shapes the other two cannot find.
export const folded = (points, faces, opts = {}) => ({ v: points.map((p) => [...p]), f: faces, convex: false, ...opts });

// A limb that bends and tapers: a ring of n points about each point of a
// path, the card running from ring to ring in a band of triangles, a flat end
// where it grows from and a point at its tip. Each radius is one number, or
// [across, deep] for a ring that is not round. ref is any direction the path
// never runs along: it keeps the rings from twisting against each other.
export function limb(path, radii, tip, n = 5, opts = {}, ref = [0, 0, 1]) {
  const v = [], f = [];
  const last = path.length - 1;
  path.forEach((c, i) => {
    const d = unit(sub(path[Math.min(i + 1, last)], path[Math.max(i - 1, 0)]));
    const side = unit(cross(ref, d)), up = cross(d, side);
    const ra = radii[i][0] ?? radii[i], rb = radii[i][1] ?? radii[i];
    for (let k = 0; k < n; k++) {
      // Each ring is half a step round from the one before, so the band between is triangles.
      const t = ((k + i * 0.5) / n) * TAU;
      v.push(add(c, add(mul(side, ra * Math.cos(t)), mul(up, rb * Math.sin(t)))));
    }
  });
  for (let i = 0; i < last; i++) {
    for (let k = 0; k < n; k++) {
      const a = i * n + k, b = i * n + ((k + 1) % n), c = a + n, d = b + n;
      f.push([a, b, c], [b, d, c]);
    }
  }
  const root = v.push([...path[0]]) - 1, end = v.push([...tip]) - 1;
  for (let k = 0; k < n; k++) f.push([root, (k + 1) % n, k], [end, last * n + k, last * n + ((k + 1) % n)]);
  return folded(v, f, opts);
}

// ── Points ────────────────────────────────────────────

// A ring of n points lying flat at height y: angle 0 faces the viewer, so with
// a phase of 0 one point is dead centre and with 0.5 an edge is.
export function ring(y, rx, rz, n, phase = 0, cx = 0, cz = 0) {
  return Array.from({ length: n }, (_, i) => {
    const a = ((i + phase) / n) * TAU;
    return [cx + rx * Math.sin(a), y, cz + rz * Math.cos(a)];
  });
}

// The same, standing upright at depth z: angle 0 is the top.
export function hoop(z, rx, ry, n, phase = 0, cx = 0, cy = 0) {
  return Array.from({ length: n }, (_, i) => {
    const a = ((i + phase) / n) * TAU;
    return [cx + rx * Math.sin(a), cy + ry * Math.cos(a), z];
  });
}

// Left and right from one side: every point off the centre line gets its twin.
export const both = (points) => points.flatMap((p) => (Math.abs(p[0]) < 1e-6 ? [p] : [p, [-p[0], p[1], p[2]]]));
export const flip = (points) => points.map((p) => [-p[0], p[1], p[2]]);

// Hand-made unevenness. Twins move together, so a face stays a face, and a
// point on the centre line stays on it.
export function wobble(points, by, seed = 'w') {
  return points.map((p) => {
    const r = seeded(seed + Math.round(Math.abs(p[0]) * 1e4) + ',' + Math.round(p[1] * 1e4) + ',' + Math.round(p[2] * 1e4));
    const dx = Math.abs(p[0]) < 1e-6 ? 0 : (r() - 0.5) * 2 * by * Math.sign(p[0]);
    return [p[0] + dx, p[1] + (r() - 0.5) * 2 * by, p[2] + (r() - 0.5) * 2 * by];
  });
}

export const move = (points, by) => points.map((p) => add(p, by));
export const scale = (points, s) => points.map((p) => [p[0] * (s[0] ?? s), p[1] * (s[1] ?? s), p[2] * (s[2] ?? s)]);
// Turns points about an axis ('x', 'y' or 'z') through the origin, in radians.
export function turn(points, axis, angle) {
  const c = Math.cos(angle), s = Math.sin(angle);
  const [i, j] = { x: [1, 2], y: [2, 0], z: [0, 1] }[axis];
  return points.map((p) => {
    const q = [...p];
    q[i] = p[i] * c - p[j] * s;
    q[j] = p[i] * s + p[j] * c;
    return q;
  });
}

// How far forward some parts reach along the line straight through (x, y):
// the z of the front-most face there, or -Infinity where there is nothing.
// An ear is fitted to the outline of its head with this.
export function depthAt(parts, x, y) {
  let front = -Infinity;
  for (const { v, f } of parts) {
    for (const [a, b, c] of f) {
      const [ax, ay, az] = v[a], [bx, by, bz] = v[b], [cx, cy, cz] = v[c];
      const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
      if (Math.abs(d) < 1e-12) continue;
      const u = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / d;
      const w = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / d;
      if (u < 0 || w < 0 || u + w > 1) continue;
      front = Math.max(front, u * az + w * bz + (1 - u - w) * cz);
    }
  }
  return front;
}

// Points pressed out of a convex part onto its surface, the way a tab of card
// is glued down flat on what it is stuck to. Each point inside `base` moves
// along the line we see it along, to whichever side of base is nearer, until
// it is just under its skin; points already outside it stay where they are.
// Moving along our line of sight, a point stays where it was on screen, so a
// corner tucked inside the outline of base stays tucked. A part made from
// what comes back is seated on `base` along its own edges, rather than buried in it.
export function seat(base, points, under = 0.003) {
  const planes = base.f.map(([a, b, c]) => {
    const n = unit(cross(sub(base.v[b], base.v[a]), sub(base.v[c], base.v[a])));
    return [n, dot(n, base.v[a])];
  });
  const inside = (p) => planes.every(([n, o]) => dot(n, p) - o < 0);
  // Towards the viewer, who looks on from a little above.
  const view = [0, Math.sin(0.13), Math.cos(0.13)];
  // How far from p, along d, the surface is: the nearest of the planes it is heading for.
  const reach = (p, d) => {
    let out = Infinity;
    for (const [n, o] of planes) {
      const towards = dot(n, d);
      if (towards > 1e-9) out = Math.min(out, (o - dot(n, p)) / towards);
    }
    return out;
  };
  return points.map((p) => {
    if (!inside(p)) return [...p];
    const front = reach(p, view), back = reach(p, mul(view, -1));
    return front <= back ? add(p, mul(view, front - under)) : add(p, mul(view, under - back));
  });
}

// ── From parts to triangles ───────────────────────────

const FLAT = 0, FOLD = 1, SEAM = 2, VALLEY = 3;

// Rays for measuring how shut in a point is: an even spread over the half
// sphere above a surface, more of them near straight up.
const RAYS = Array.from({ length: 20 }, (_, i) => {
  const u = (i + 0.5) / 20;
  const r = Math.sqrt(u), a = i * 2.399963;
  return [r * Math.cos(a), r * Math.sin(a), Math.sqrt(1 - u)];
});
const REACH = 0.55;

// How far along a ray the nearest of a run of triangles is, if nearer than
// `near`. The triangles are nine plain numbers each (a corner and its two
// edges), and nothing is made along the way: this runs a million times a model.
function cast(tri, from, to, ox, oy, oz, dx, dy, dz, near) {
  for (let i = from * 9, end = to * 9; i < end; i += 9) {
    const e1x = tri[i + 3], e1y = tri[i + 4], e1z = tri[i + 5];
    const e2x = tri[i + 6], e2y = tri[i + 7], e2z = tri[i + 8];
    const hx = dy * e2z - dz * e2y, hy = dz * e2x - dx * e2z, hz = dx * e2y - dy * e2x;
    const det = e1x * hx + e1y * hy + e1z * hz;
    if (det > -1e-9 && det < 1e-9) continue;
    const inv = 1 / det;
    const sx = ox - tri[i], sy = oy - tri[i + 1], sz = oz - tri[i + 2];
    const u = (sx * hx + sy * hy + sz * hz) * inv;
    if (u < 0 || u > 1) continue;
    const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
    const v = (dx * qx + dy * qy + dz * qz) * inv;
    if (v < 0 || u + v > 1) continue;
    const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
    if (t > 1e-4 && t < near) near = t;
  }
  return near;
}

// Works a model's parts into one flat list of triangles for the renderer.
// floor is the height it stands on, which shuts light out from below.
export function build(parts, seed, floor) {
  const rand = seeded(seed);
  const all = [];
  const spheres = [];
  const spans = [];
  const nets = [];

  parts.forEach((part, pi) => {
    const { v, f } = part;
    const faces = f.map(([a, b, c]) => {
      const n = unit(cross(sub(v[b], v[a]), sub(v[c], v[a])));
      return { part: pi, idx: [a, b, c], p: [v[a], v[b], v[c]], n, c: mul(add(add(v[a], v[b]), v[c]), 1 / 3), edge: [FLAT, FLAT, FLAT] };
    });

    // An edge is shared by two faces, and how sharply they meet says whether
    // it shows at all. An edge with one face is where the card was cut: its
    // thickness catches the light, as a fold does.
    const edges = new Map();
    faces.forEach((face, fi) => {
      for (let e = 0; e < 3; e++) {
        const u = face.idx[(e + 1) % 3], w = face.idx[(e + 2) % 3];
        const key = u < w ? u + ',' + w : w + ',' + u;
        if (!edges.has(key)) edges.set(key, []);
        edges.get(key).push([fi, e]); // slot e is the corner opposite this edge
      }
    });
    for (const pair of edges.values()) if (pair.length === 1) faces[pair[0][0]].edge[pair[0][1]] = FOLD;
    const pairs = [...edges.values()].filter((pair) => pair.length === 2).map((pair) => {
      const [f1, e1] = pair[0], [f2, e2] = pair[1];
      const bend = Math.acos(Math.max(-1, Math.min(1, dot(faces[f1].n, faces[f2].n))));
      const out = dot(faces[f1].n, sub(faces[f2].p[e2], faces[f1].p[0]));
      return { f1, e1, f2, e2, bend, valley: out > 1e-6, weight: bend < 0.09 ? -1 : rand() };
    });

    // A paper model is cut from flat sheets. Faces that stay joined across an
    // edge were folded there; the rest were glued. Joining faces at random
    // until all hang together gives one sheet's worth of folds, and every
    // edge left over is a seam. That sheet has to be one that could really be
    // cut out: laid flat, no part of it may lie over another. The first draw
    // is kept if it can; if not, others are tried until one lies flat.
    const joins = (weights) => {
      const sheet = faces.map((_, i) => i);
      const root = (i) => (sheet[i] === i ? i : (sheet[i] = root(sheet[i])));
      const order = pairs.map((_, i) => i).sort((x, y) => weights[x] - weights[y]);
      const tree = new Set();
      for (const i of order) {
        const r1 = root(pairs[i].f1), r2 = root(pairs[i].f2);
        if (r1 !== r2) {
          sheet[r1] = r2;
          tree.add(i);
        }
      }
      return tree;
    };
    let tree = joins(pairs.map((pair) => pair.weight));
    let net = unfold(faces, pairs, tree);
    const kept = !net.overlaps;
    for (let tries = 1; net.overlaps && tries < 400; tries++) {
      const again = seeded(seed + ' net ' + pi + ' ' + tries);
      const next = joins(pairs.map((pair) => (pair.weight < 0 ? -1 : again())));
      const flat = unfold(faces, pairs, next);
      if (!flat.overlaps) [tree, net] = [next, flat];
    }
    // Some shapes (a ring, a star of long points) will not come from one
    // sheet. They are cut from as few as will each lie flat, as a paper
    // modeller would: folds are made one at a time in the first draw's order,
    // and one that would make its sheet lie over itself is glued instead.
    if (net.overlaps) {
      const order = pairs.map((_, i) => i).sort((x, y) => pairs[x].weight - pairs[y].weight);
      const sheet = faces.map((_, i) => i);
      const root = (i) => (sheet[i] === i ? i : (sheet[i] = root(sheet[i])));
      tree = new Set();
      for (const i of order) {
        const r1 = root(pairs[i].f1), r2 = root(pairs[i].f2);
        if (r1 === r2) continue;
        tree.add(i);
        if (unfold(faces, pairs, tree).overlaps) tree.delete(i);
        else sheet[r1] = r2;
      }
      net = unfold(faces, pairs, tree);
    }
    // Triangles that lie in one plane are one face of the model: they share a look.
    const plane = faces.map((_, i) => i);
    const top = (i) => (plane[i] === i ? i : (plane[i] = top(plane[i])));
    pairs.forEach((pair, i) => {
      const kind = pair.bend < 0.09 ? FLAT : pair.valley ? VALLEY : tree.has(i) ? FOLD : SEAM;
      if (kind === FLAT) plane[top(pair.f1)] = top(pair.f2);
      faces[pair.f1].edge[pair.e1] = kind;
      faces[pair.f2].edge[pair.e2] = kind;
    });
    nets.push({ ...net, kept, ink: part.ink === true, first: all.length });
    const looks = new Map();
    faces.forEach((face, i) => {
      const key = top(i);
      if (!looks.has(key)) {
        // The grain of each face runs its own way, as offcuts do.
        const n = faces[key].n;
        const t = unit(cross(n, Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
        const ga = rand() * TAU;
        looks.set(key, { tone: rand(), spin: rand(), t, b: cross(n, t), gc: Math.cos(ga), gs: Math.sin(ga), gu: rand(), gv: rand() });
      }
      face.look = looks.get(key);
    });

    let centre = [0, 0, 0];
    v.forEach((p) => (centre = add(centre, p)));
    centre = mul(centre, 1 / v.length);
    spheres.push({ centre, r: Math.max(...v.map((p) => len(sub(p, centre)))) });
    spans.push([all.length, all.length + faces.length]);
    all.push(...faces);
  });
  const tri = new Float64Array(all.length * 9);
  all.forEach(({ p: [a, b, c] }, i) => tri.set([a[0], a[1], a[2], b[0] - a[0], b[1] - a[1], b[2] - a[2], c[0] - a[0], c[1] - a[1], c[2] - a[2]], i * 9));

  // How much of the sky each corner sees: other parts and the floor shut some
  // of it out. A convex part can never be in its own way.
  const shade = (from, n, own) => {
    const t = unit(cross(n, Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
    const b = cross(n, t);
    let shut = 0;
    const within = [];
    for (let pi = 0; pi < parts.length; pi++) {
      if (pi === own && parts[pi].convex) continue;
      if (len(sub(from, spheres[pi].centre)) <= spheres[pi].r + REACH) within.push(spans[pi]);
    }
    for (const ray of RAYS) {
      const dx = t[0] * ray[0] + b[0] * ray[1] + n[0] * ray[2];
      const dy = t[1] * ray[0] + b[1] * ray[1] + n[1] * ray[2];
      const dz = t[2] * ray[0] + b[2] * ray[1] + n[2] * ray[2];
      let near = dy < -1e-4 ? (floor - from[1]) / dy : Infinity;
      for (const [first, end] of within) near = cast(tri, first, end, from[0], from[1], from[2], dx, dy, dz, near);
      if (near < REACH) shut += (1 - near / REACH) ** 1.5;
    }
    return 1 - shut / RAYS.length;
  };

  // 26 numbers a corner: position, normal, the face's centre, the three edge
  // kinds, the height above each edge, how a loose part swings (pivot and
  // amount), then tone, spin, whether the eyes are printed here, light, where
  // it falls on its sheet of grain, and the part's own tone (5 more for a
  // piece cut from white card, 12 more for one cut from the card the eyes
  // are cut from, 16 more for one cut from orange card, and a flat 9 for the
  // eyes' own ink).
  const STRIDE = 26;
  const data = new Float32Array(all.length * 3 * STRIDE);
  all.forEach((face, fi) => {
    const part = parts[face.part];
    const [p0, p1, p2] = face.p;
    const area = len(cross(sub(p1, p0), sub(p2, p0)));
    const heights = [area / len(sub(p2, p1)), area / len(sub(p0, p2)), area / len(sub(p1, p0))];
    const { tone, spin, t, b, gc, gs, gu, gv } = face.look;
    const sway = part.sway ? [...part.sway.pivot, part.sway.k ?? 1] : [0, 0, 0, 0];
    for (let k = 0; k < 3; k++) {
      const p = face.p[k];
      const from = add(add(p, mul(sub(face.c, p), 0.14)), mul(face.n, 2e-3));
      const light = Math.max(0.3, shade(from, face.n, face.part));
      const x = dot(p, t), y = dot(p, b);
      data.set(
        [...p, ...face.n, ...face.c, ...face.edge, ...heights, ...sway, tone, spin, part.face ? 1 : 0, light, x * gc - y * gs + gu, x * gs + y * gc + gv, part.ink ? 9 : (part.orange ? 16 : part.card ? 12 : part.pale ? 5 : 0) + (part.tone || 0)],
        (fi * 3 + k) * STRIDE,
      );
    }
  });

  // The footprint, for the shadow on the ground.
  const pts = parts.flatMap((part) => part.v);
  const low = Math.min(...pts.map((p) => p[1]));
  const high = Math.max(...pts.map((p) => p[1]));
  const base = pts.filter((p) => p[1] < low + (high - low) * 0.45);
  const xs = base.map((p) => p[0]);
  return {
    data, stride: STRIDE, count: all.length * 3, faces: all.length, low, high,
    shadow: [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.max(...xs) - Math.min(...xs)) / 2],
    // How many of its pieces could not be laid out flat without overlapping.
    overlapping: nets.filter((net) => net.overlaps).length,
    // How many had to be cut differently from the first draw, and how many from two sheets.
    refolded: nets.filter((net) => !net.kept).length,
    split: nets.filter((net) => net.roots.length > 1).length,
    fold: folding(all, nets, STRIDE),
    rise: rising(all, STRIDE),
  };
}

// Building a model face by face: each face pops in about its own middle, in
// the order a hand would build it. The body first, then each piece stuck on
// it; within a piece, row by row from the floor up, and round each row
// clockwise from the front, as seen from above. Returns a function that,
// given how far along it is (0 none, 1 whole), writes every corner's
// position into a copy of the model's data.
function rising(all, stride) {
  const ROW = 0.09;
  const byPart = new Map();
  all.forEach((face, i) => {
    if (!byPart.has(face.part)) byPart.set(face.part, []);
    byPart.get(face.part).push(i);
  });
  const order = [];
  for (const own of byPart.values()) {
    let mid = [0, 0, 0];
    own.forEach((i) => (mid = add(mid, all[i].c)));
    mid = mul(mid, 1 / own.length);
    const low = Math.min(...own.map((i) => all[i].c[1]));
    const row = (i) => Math.round((all[i].c[1] - low) / ROW);
    // Clockwise from the front, seen from above: x to the right and z towards us.
    const round = (i) => (Math.atan2(all[i].c[0] - mid[0], all[i].c[2] - mid[2]) + TAU) % TAU;
    order.push(...own.sort((a, b) => row(a) - row(b) || round(a) - round(b)));
  }
  const rank = new Array(all.length);
  order.forEach((f, r) => (rank[f] = r));
  // A few faces are on their way at once, so it runs on rather than ticks.
  const n = all.length, at = Math.max(4, n * 0.07);
  // Overshoots its size a touch and snaps back: a pop, not a fade.
  const pop = (s) => (s <= 0 ? 0 : s >= 1 ? 1 : 1 + 2.4 * (s - 1) ** 3 + 1.4 * (s - 1) ** 2);
  return (t, data) => {
    all.forEach((face, f) => {
      const k = pop((t * (n + at) - rank[f]) / at);
      for (let j = 0; j < 3; j++) data.set(add(face.c, mul(sub(face.p[j], face.c), k)), (f * 3 + j) * stride);
    });
    return data;
  };
}

// ── Nets ──────────────────────────────────────────────

// Turning by angle a about the line through o along u, as a rotation and a shift.
function hinge(o, u, a) {
  const c = Math.cos(a), s = Math.sin(a), k = 1 - c;
  const [x, y, z] = u;
  const r = [c + x * x * k, x * y * k - z * s, x * z * k + y * s, y * x * k + z * s, c + y * y * k, y * z * k - x * s, z * x * k - y * s, z * y * k + x * s, c + z * z * k];
  return { r, d: sub(o, apply(r, o)) };
}
const apply = (r, p) => [r[0] * p[0] + r[1] * p[1] + r[2] * p[2], r[3] * p[0] + r[4] * p[1] + r[5] * p[2], r[6] * p[0] + r[7] * p[1] + r[8] * p[2]];
const place = (m, p) => add(apply(m.r, p), m.d);
// m after n: n is done first.
const then = (m, n) => ({
  r: [0, 1, 2].flatMap((i) => [0, 1, 2].map((j) => m.r[i * 3] * n.r[j] + m.r[i * 3 + 1] * n.r[3 + j] + m.r[i * 3 + 2] * n.r[6 + j])),
  d: place(m, n.d),
});
const STILL = { r: [1, 0, 0, 0, 1, 0, 0, 0, 1], d: [0, 0, 0] };

// A piece's sheet laid out flat. Of the faces joined by folds, the one at the
// middle of the sheet stays put and every other hangs off the one it is
// joined to, turned about the fold between them until the two lie in one
// plane. Returns how to fold it back up, and whether, laid flat, any part of
// the sheet lies over another.
function unfold(faces, pairs, tree) {
  const near = faces.map(() => []);
  for (const i of tree) {
    const { f1, e1, f2 } = pairs[i];
    // The fold runs between the two corners of f1 other than corner e1.
    const a = faces[f1].p[(e1 + 1) % 3], b = faces[f1].p[(e1 + 2) % 3];
    near[f1].push([f2, a, b]);
    near[f2].push([f1, a, b]);
  }
  const reach = (from) => {
    const depth = faces.map(() => -1), up = faces.map(() => -1), queue = [from];
    depth[from] = 0;
    for (let q = 0; q < queue.length; q++) for (const [g] of near[queue[q]]) if (depth[g] < 0) {
      depth[g] = depth[queue[q]] + 1;
      up[g] = queue[q];
      queue.push(g);
    }
    return { depth, up, queue };
  };
  // The middle of the sheet: halfway along its longest run of folds.
  const far = (r) => r.queue[r.queue.length - 1];
  const end = reach(far(reach(0)));
  let mid = far(end);
  for (let k = Math.floor(end.depth[mid] / 2); k > 0; k--) mid = end.up[mid];
  // A sheet in several pieces (if one ever is) is laid out from each piece's own middle.
  const order = [], parent = faces.map(() => -1), depth = faces.map(() => 0), turn = faces.map(() => null);
  const seen = new Set();
  for (const start of [mid, ...faces.keys()]) {
    if (seen.has(start)) continue;
    const r = reach(start);
    for (const f of r.queue) {
      if (seen.has(f)) continue;
      seen.add(f);
      order.push(f);
      depth[f] = r.depth[f];
      if (f === start) continue;
      const p = r.up[f];
      parent[f] = p;
      const [, a, b] = near[f].find(([g]) => g === p);
      const u = unit(sub(b, a));
      // How far to turn f about the fold to lie in its parent's plane.
      const n = faces[f].n, m = faces[p].n;
      turn[f] = { o: a, u, a: Math.atan2(dot(cross(n, m), u), dot(n, m)) };
    }
  }
  // Laid flat: each face carried by every turn between it and its root.
  const flat = faces.map(() => null), sheet = faces.map(() => 0);
  for (const f of order) {
    flat[f] = parent[f] < 0 ? STILL : then(flat[parent[f]], hinge(turn[f].o, turn[f].u, turn[f].a));
    sheet[f] = parent[f] < 0 ? f : sheet[parent[f]];
  }
  const pts = faces.map((face, f) => face.p.map((p) => place(flat[f], p)));
  let overlaps = false;
  const roots = order.filter((f) => parent[f] < 0).map((root) => {
    const own = [...faces.keys()].filter((f) => sheet[f] === root);
    // Seen face on, in the plane of its root.
    const n = faces[root].n;
    const t = unit(cross(n, Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0])), b = cross(n, t);
    const tri = own.map((f) => {
      const q = pts[f].map((p) => [dot(p, t), dot(p, b)]);
      const c = [(q[0][0] + q[1][0] + q[2][0]) / 3, (q[0][1] + q[1][1] + q[2][1]) / 3];
      // A hair smaller, so faces that only touch along an edge or at a corner do not count as lying over each other.
      return q.map(([x, y]) => [c[0] + (x - c[0]) * 0.995, c[1] + (y - c[1]) * 0.995]);
    });
    overlaps ||= overlapping(tri);
    const corners = own.flatMap((f) => pts[f]);
    const centre = mul(corners.reduce(add, [0, 0, 0]), 1 / corners.length);
    const mid = mul(own.map((f) => faces[f].c).reduce(add, [0, 0, 0]), 1 / own.length);
    return { face: root, centre, mid, wide: Math.max(...corners.map((p) => len(sub(p, centre)))) };
  });
  return { order, parent, depth, turn, roots, sheet, overlaps };
}

// Whether any two of these flat triangles overlap: two do unless a line
// along one of their sides has all of one on one side and all of the other on the other.
function overlapping(tri) {
  const box = tri.map((q) => [Math.min(q[0][0], q[1][0], q[2][0]), Math.max(q[0][0], q[1][0], q[2][0]), Math.min(q[0][1], q[1][1], q[2][1]), Math.max(q[0][1], q[1][1], q[2][1])]);
  const apart = (p, q) => {
    for (const s of [p, q]) for (let e = 0; e < 3; e++) {
      const [ax, ay] = s[e], [bx, by] = s[(e + 1) % 3];
      const nx = ay - by, ny = bx - ax;
      let p0 = Infinity, p1 = -Infinity, q0 = Infinity, q1 = -Infinity;
      for (const [x, y] of p) {
        const d = nx * x + ny * y;
        p0 = Math.min(p0, d);
        p1 = Math.max(p1, d);
      }
      for (const [x, y] of q) {
        const d = nx * x + ny * y;
        q0 = Math.min(q0, d);
        q1 = Math.max(q1, d);
      }
      if (p1 <= q0 || q1 <= p0) return true;
    }
    return false;
  };
  for (let i = 0; i < tri.length; i++) for (let j = i + 1; j < tri.length; j++) {
    const a = box[i], b = box[j];
    if (a[1] <= b[0] || b[1] <= a[0] || a[3] <= b[2] || b[3] <= a[2]) continue;
    if (!apart(tri[i], tri[j])) return true;
  }
  return false;
}

// Folding a model up from its nets. Returns a function that, given how far
// along it is (0 flat, 1 folded), writes every corner's position, normal
// and face centre into a copy of the model's data.
function folding(all, nets, stride) {
  const within = (v) => Math.max(0, Math.min(1, v));
  // Quick off the mark and gentle to settle, so it answers at once.
  const out = (v) => 1 - (1 - within(v)) ** 3;
  // It is never seen quite flat: the card is already a third of the way
  // folded when it appears, which skips the sheet at its most tangled.
  const HEAD = 0.35;
  const folded = (v) => HEAD + (1 - HEAD) * out(v);
  const pieces = nets.map((net, i) => {
    const sheets = new Map(net.roots.map(({ face, centre, mid, wide }) => {
      const n = all[net.first + face].n;
      const axis = cross(n, [0, 0, 1]);
      return [face, { centre, mid, spin: Math.atan2(len(axis), n[2]), u: len(axis) > 1e-6 ? unit(axis) : [1, 0, 0], small: Math.min(1, 0.62 / wide) }];
    }));
    const nFaces = net.order.length;
    const sheetOf = new Array(nFaces);
    for (let f = 0; f < nFaces; f++) sheetOf[f] = sheets.get(net.sheet[f]);
    return {
      net,
      middle: mul(net.order.map((f) => all[net.first + f].c).reduce(add, [0, 0, 0]), 1 / nFaces),
      most: Math.max(1, ...net.depth),
      start: i === 0 ? 0 : 0.06 + (0.14 * (i - 1)) / Math.max(1, nets.length - 2),
      sheetOf,
      nowR: new Float64Array(nFaces * 9),
      nowD: new Float64Array(nFaces * 3),
    };
  });
  return (t, data) => {
    for (let pi = 0; pi < pieces.length; pi++) {
      const { net, middle, most, start, sheetOf, nowR, nowD } = pieces[pi];
      const order = net.order;
      if (net.ink) {
        const k = out((t - 0.8) / 0.12);
        const mx = middle[0], my = middle[1], mz = middle[2];
        for (let oi = 0; oi < order.length; oi++) {
          const fi = net.first + order[oi];
          const fp = all[fi].p;
          for (let j = 0; j < 3; j++) {
            const p = fp[j];
            const o = (fi * 3 + j) * stride;
            data[o] = mx + (p[0] - mx) * k;
            data[o + 1] = my + (p[1] - my) * k;
            data[o + 2] = mz + (p[2] - mz) * k;
          }
        }
        continue;
      }
      const s = within((t - start) / (1 - start));
      const e = folded(s);
      const pop = out(s / 0.18);
      const invE = 1 - e;
      for (let oi = 0; oi < order.length; oi++) {
        const f = order[oi];
        const fi = net.first + f;
        const face = all[fi];
        const { centre, mid, spin, u, small } = sheetOf[f];
        const size = (small + (1 - small) * e) * pop;
        const rOff = f * 9;
        const dOff = f * 3;
        const par = net.parent[f];
        let r0, r1, r2, r3, r4, r5, r6, r7, r8, dx, dy, dz;
        if (par < 0) {
          const a = spin * invE;
          const c = Math.cos(a), sn = Math.sin(a), k = 1 - c;
          const ux = u[0], uy = u[1], uz = u[2];
          r0 = c + ux * ux * k; r1 = ux * uy * k - uz * sn; r2 = ux * uz * k + uy * sn;
          r3 = uy * ux * k + uz * sn; r4 = c + uy * uy * k; r5 = uy * uz * k - ux * sn;
          r6 = uz * ux * k - uy * sn; r7 = uz * uy * k + ux * sn; r8 = c + uz * uz * k;
          const cx = centre[0], cy = centre[1], cz = centre[2];
          dx = (mid[0] - (r0 * cx + r1 * cy + r2 * cz)) * invE;
          dy = (mid[1] - (r3 * cx + r4 * cy + r5 * cz)) * invE;
          dz = (mid[2] - (r6 * cx + r7 * cy + r8 * cz)) * invE;
        } else {
          const lag = (0.12 * (net.depth[f] - 1)) / most;
          const kf = folded((s - lag) / 0.88);
          const tr = net.turn[f];
          const a = tr.a * (1 - kf);
          const c = Math.cos(a), sn = Math.sin(a), k = 1 - c;
          const ux = tr.u[0], uy = tr.u[1], uz = tr.u[2];
          const h0 = c + ux * ux * k, h1 = ux * uy * k - uz * sn, h2 = ux * uz * k + uy * sn;
          const h3 = uy * ux * k + uz * sn, h4 = c + uy * uy * k, h5 = uy * uz * k - ux * sn;
          const h6 = uz * ux * k - uy * sn, h7 = uz * uy * k + ux * sn, h8 = c + uz * uz * k;
          const ox = tr.o[0], oy = tr.o[1], oz = tr.o[2];
          const hd0 = ox - (h0 * ox + h1 * oy + h2 * oz);
          const hd1 = oy - (h3 * ox + h4 * oy + h5 * oz);
          const hd2 = oz - (h6 * ox + h7 * oy + h8 * oz);
          const pr = par * 9, pd = par * 3;
          const m0 = nowR[pr], m1 = nowR[pr + 1], m2 = nowR[pr + 2];
          const m3 = nowR[pr + 3], m4 = nowR[pr + 4], m5 = nowR[pr + 5];
          const m6 = nowR[pr + 6], m7 = nowR[pr + 7], m8 = nowR[pr + 8];
          r0 = m0 * h0 + m1 * h3 + m2 * h6; r1 = m0 * h1 + m1 * h4 + m2 * h7; r2 = m0 * h2 + m1 * h5 + m2 * h8;
          r3 = m3 * h0 + m4 * h3 + m5 * h6; r4 = m3 * h1 + m4 * h4 + m5 * h7; r5 = m3 * h2 + m4 * h5 + m5 * h8;
          r6 = m6 * h0 + m7 * h3 + m8 * h6; r7 = m6 * h1 + m7 * h4 + m8 * h7; r8 = m6 * h2 + m7 * h5 + m8 * h8;
          dx = m0 * hd0 + m1 * hd1 + m2 * hd2 + nowD[pd];
          dy = m3 * hd0 + m4 * hd1 + m5 * hd2 + nowD[pd + 1];
          dz = m6 * hd0 + m7 * hd1 + m8 * hd2 + nowD[pd + 2];
        }
        nowR[rOff] = r0; nowR[rOff + 1] = r1; nowR[rOff + 2] = r2;
        nowR[rOff + 3] = r3; nowR[rOff + 4] = r4; nowR[rOff + 5] = r5;
        nowR[rOff + 6] = r6; nowR[rOff + 7] = r7; nowR[rOff + 8] = r8;
        nowD[dOff] = dx; nowD[dOff + 1] = dy; nowD[dOff + 2] = dz;
        const fn = face.n;
        const nx = r0 * fn[0] + r1 * fn[1] + r2 * fn[2];
        const ny = r3 * fn[0] + r4 * fn[1] + r5 * fn[2];
        const nz = r6 * fn[0] + r7 * fn[1] + r8 * fn[2];
        const fc = face.c;
        const mx = mid[0], my = mid[1], mz = mid[2];
        const cx = mx + (r0 * fc[0] + r1 * fc[1] + r2 * fc[2] + dx - mx) * size;
        const cy = my + (r3 * fc[0] + r4 * fc[1] + r5 * fc[2] + dy - my) * size;
        const cz = mz + (r6 * fc[0] + r7 * fc[1] + r8 * fc[2] + dz - mz) * size;
        const fp = face.p;
        for (let k = 0; k < 3; k++) {
          const p = fp[k];
          const o = (fi * 3 + k) * stride;
          data[o] = mx + (r0 * p[0] + r1 * p[1] + r2 * p[2] + dx - mx) * size;
          data[o + 1] = my + (r3 * p[0] + r4 * p[1] + r5 * p[2] + dy - my) * size;
          data[o + 2] = mz + (r6 * p[0] + r7 * p[1] + r8 * p[2] + dz - mz) * size;
          data[o + 3] = nx;
          data[o + 4] = ny;
          data[o + 5] = nz;
          data[o + 6] = cx;
          data[o + 7] = cy;
          data[o + 8] = cz;
        }
      }
    }
    return data;
  };
}
