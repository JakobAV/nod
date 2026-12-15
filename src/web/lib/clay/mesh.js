export const TAU = Math.PI * 2;
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a) => Math.hypot(a[0], a[1], a[2]);
export const unit = (a) => mul(a, 1 / (len(a) || 1));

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

function nudged(points, rand, by = 2e-5) {
  return points.map((p) => [p[0] + (rand() - 0.5) * by, p[1] + (rand() - 0.5) * by, p[2] + (rand() - 0.5) * by]);
}

export function solid(points, opts = {}) {
  const rand = seeded('solid' + points.length);
  return { v: points.map((p) => [...p]), f: hullFaces(nudged(points, rand)), convex: true, ...opts };
}

export function shell(points, centre = [0, 0, 0], opts = {}) {
  const rand = seeded('shell' + points.length);
  const dirs = points.map((p) => unit(sub(p, centre)));
  return { v: points.map((p) => [...p]), f: hullFaces(nudged(dirs, rand, 2e-4)), convex: false, ...opts };
}

export const folded = (points, faces, opts = {}) => ({ v: points.map((p) => [...p]), f: faces, convex: false, ...opts });

export function limb(path, radii, tip, n = 5, opts = {}, ref = [0, 0, 1]) {
  const v = [], f = [];
  const last = path.length - 1;
  path.forEach((c, i) => {
    const d = unit(sub(path[Math.min(i + 1, last)], path[Math.max(i - 1, 0)]));
    const side = unit(cross(ref, d)), up = cross(d, side);
    const ra = radii[i][0] ?? radii[i], rb = radii[i][1] ?? radii[i];
    for (let k = 0; k < n; k++) {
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

export function ring(y, rx, rz, n, phase = 0, cx = 0, cz = 0) {
  return Array.from({ length: n }, (_, i) => {
    const a = ((i + phase) / n) * TAU;
    return [cx + rx * Math.sin(a), y, cz + rz * Math.cos(a)];
  });
}

export function hoop(z, rx, ry, n, phase = 0, cx = 0, cy = 0) {
  return Array.from({ length: n }, (_, i) => {
    const a = ((i + phase) / n) * TAU;
    return [cx + rx * Math.sin(a), cy + ry * Math.cos(a), z];
  });
}

export const both = (points) => points.flatMap((p) => (Math.abs(p[0]) < 1e-6 ? [p] : [p, [-p[0], p[1], p[2]]]));
export const flip = (points) => points.map((p) => [-p[0], p[1], p[2]]);

export function wobble(points, by, seed = 'w') {
  return points.map((p) => {
    const r = seeded(seed + Math.round(Math.abs(p[0]) * 1e4) + ',' + Math.round(p[1] * 1e4) + ',' + Math.round(p[2] * 1e4));
    const dx = Math.abs(p[0]) < 1e-6 ? 0 : (r() - 0.5) * 2 * by * Math.sign(p[0]);
    return [p[0] + dx, p[1] + (r() - 0.5) * 2 * by, p[2] + (r() - 0.5) * 2 * by];
  });
}

export const move = (points, by) => points.map((p) => add(p, by));
export const scale = (points, s) => points.map((p) => [p[0] * (s[0] ?? s), p[1] * (s[1] ?? s), p[2] * (s[2] ?? s)]);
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

export function seat(base, points, under = 0.003) {
  const planes = base.f.map(([a, b, c]) => {
    const n = unit(cross(sub(base.v[b], base.v[a]), sub(base.v[c], base.v[a])));
    return [n, dot(n, base.v[a])];
  });
  const inside = (p) => planes.every(([n, o]) => dot(n, p) - o < 0);
  const view = [0, Math.sin(0.13), Math.cos(0.13)];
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

const FLAT = 0, FOLD = 1, SEAM = 2, VALLEY = 3;

const RAYS = Array.from({ length: 20 }, (_, i) => {
  const u = (i + 0.5) / 20;
  const r = Math.sqrt(u), a = i * 2.399963;
  return [r * Math.cos(a), r * Math.sin(a), Math.sqrt(1 - u)];
});
const REACH = 0.55;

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

    const edges = new Map();
    faces.forEach((face, fi) => {
      for (let e = 0; e < 3; e++) {
        const u = face.idx[(e + 1) % 3], w = face.idx[(e + 2) % 3];
        const key = u < w ? u + ',' + w : w + ',' + u;
        if (!edges.has(key)) edges.set(key, []);
        edges.get(key).push([fi, e]);
      }
    });
    for (const pair of edges.values()) if (pair.length === 1) faces[pair[0][0]].edge[pair[0][1]] = FOLD;
    const pairs = [...edges.values()].filter((pair) => pair.length === 2).map((pair) => {
      const [f1, e1] = pair[0], [f2, e2] = pair[1];
      const bend = Math.acos(Math.max(-1, Math.min(1, dot(faces[f1].n, faces[f2].n))));
      const out = dot(faces[f1].n, sub(faces[f2].p[e2], faces[f1].p[0]));
      return { f1, e1, f2, e2, bend, valley: out > 1e-6, weight: bend < 0.09 ? -1 : rand() };
    });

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

  const pts = parts.flatMap((part) => part.v);
  const low = Math.min(...pts.map((p) => p[1]));
  const high = Math.max(...pts.map((p) => p[1]));
  const base = pts.filter((p) => p[1] < low + (high - low) * 0.45);
  const xs = base.map((p) => p[0]);
  return {
    data, stride: STRIDE, count: all.length * 3, faces: all.length, low, high,
    shadow: [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.max(...xs) - Math.min(...xs)) / 2],
    overlapping: nets.filter((net) => net.overlaps).length,
    refolded: nets.filter((net) => !net.kept).length,
    split: nets.filter((net) => net.roots.length > 1).length,
    fold: folding(all, nets, STRIDE),
    rise: rising(all, STRIDE),
  };
}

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
    const round = (i) => (Math.atan2(all[i].c[0] - mid[0], all[i].c[2] - mid[2]) + TAU) % TAU;
    order.push(...own.sort((a, b) => row(a) - row(b) || round(a) - round(b)));
  }
  const rank = new Array(all.length);
  order.forEach((f, r) => (rank[f] = r));
  const n = all.length, at = Math.max(4, n * 0.07);
  const pop = (s) => (s <= 0 ? 0 : s >= 1 ? 1 : 1 + 2.4 * (s - 1) ** 3 + 1.4 * (s - 1) ** 2);
  return (t, data) => {
    all.forEach((face, f) => {
      const k = pop((t * (n + at) - rank[f]) / at);
      for (let j = 0; j < 3; j++) data.set(add(face.c, mul(sub(face.p[j], face.c), k)), (f * 3 + j) * stride);
    });
    return data;
  };
}

function hinge(o, u, a) {
  const c = Math.cos(a), s = Math.sin(a), k = 1 - c;
  const [x, y, z] = u;
  const r = [c + x * x * k, x * y * k - z * s, x * z * k + y * s, y * x * k + z * s, c + y * y * k, y * z * k - x * s, z * x * k - y * s, z * y * k + x * s, c + z * z * k];
  return { r, d: sub(o, apply(r, o)) };
}
const apply = (r, p) => [r[0] * p[0] + r[1] * p[1] + r[2] * p[2], r[3] * p[0] + r[4] * p[1] + r[5] * p[2], r[6] * p[0] + r[7] * p[1] + r[8] * p[2]];
const place = (m, p) => add(apply(m.r, p), m.d);
const then = (m, n) => ({
  r: [0, 1, 2].flatMap((i) => [0, 1, 2].map((j) => m.r[i * 3] * n.r[j] + m.r[i * 3 + 1] * n.r[3 + j] + m.r[i * 3 + 2] * n.r[6 + j])),
  d: place(m, n.d),
});
const STILL = { r: [1, 0, 0, 0, 1, 0, 0, 0, 1], d: [0, 0, 0] };

function unfold(faces, pairs, tree) {
  const near = faces.map(() => []);
  for (const i of tree) {
    const { f1, e1, f2 } = pairs[i];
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
  const far = (r) => r.queue[r.queue.length - 1];
  const end = reach(far(reach(0)));
  let mid = far(end);
  for (let k = Math.floor(end.depth[mid] / 2); k > 0; k--) mid = end.up[mid];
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
      const n = faces[f].n, m = faces[p].n;
      turn[f] = { o: a, u, a: Math.atan2(dot(cross(n, m), u), dot(n, m)) };
    }
  }
  const flat = faces.map(() => null), sheet = faces.map(() => 0);
  for (const f of order) {
    flat[f] = parent[f] < 0 ? STILL : then(flat[parent[f]], hinge(turn[f].o, turn[f].u, turn[f].a));
    sheet[f] = parent[f] < 0 ? f : sheet[parent[f]];
  }
  const pts = faces.map((face, f) => face.p.map((p) => place(flat[f], p)));
  let overlaps = false;
  const roots = order.filter((f) => parent[f] < 0).map((root) => {
    const own = [...faces.keys()].filter((f) => sheet[f] === root);
    const n = faces[root].n;
    const t = unit(cross(n, Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0])), b = cross(n, t);
    const tri = own.map((f) => {
      const q = pts[f].map((p) => [dot(p, t), dot(p, b)]);
      const c = [(q[0][0] + q[1][0] + q[2][0]) / 3, (q[0][1] + q[1][1] + q[2][1]) / 3];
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

function folding(all, nets, stride) {
  const within = (v) => Math.max(0, Math.min(1, v));
  const out = (v) => 1 - (1 - within(v)) ** 3;
  const HEAD = 0.35;
  const folded = (v) => HEAD + (1 - HEAD) * out(v);
  const pieces = nets.map((net, i) => ({
    net,
    middle: mul(net.order.map((f) => all[net.first + f].c).reduce(add, [0, 0, 0]), 1 / net.order.length),
    most: Math.max(1, ...net.depth),
    start: i === 0 ? 0 : 0.06 + (0.14 * (i - 1)) / Math.max(1, nets.length - 2),
    sheets: new Map(net.roots.map(({ face, centre, mid, wide }) => {
      const n = all[net.first + face].n;
      const axis = cross(n, [0, 0, 1]);
      return [face, { centre, mid, spin: Math.atan2(len(axis), n[2]), u: len(axis) > 1e-6 ? unit(axis) : [1, 0, 0], small: Math.min(1, 0.62 / wide) }];
    })),
  }));
  return (t, data) => {
    for (const { net, middle, most, start, sheets } of pieces) {
      if (net.ink) {
        const k = out((t - 0.8) / 0.12);
        for (const f of net.order) {
          const fi = net.first + f, face = all[fi];
          for (let j = 0; j < 3; j++) data.set(add(middle, mul(sub(face.p[j], middle), k)), (fi * 3 + j) * stride);
        }
        continue;
      }
      const s = within((t - start) / (1 - start));
      const e = folded(s);
      const pop = out(s / 0.18);
      const now = new Array(net.order.length);
      for (const f of net.order) {
        const face = all[net.first + f];
        const { centre, mid, spin, u, small } = sheets.get(net.sheet[f]);
        const size = (small + (1 - small) * e) * pop;
        const at = (p) => add(mid, mul(sub(p, mid), size));
        let m;
        if (net.parent[f] < 0) {
          const turn = hinge([0, 0, 0], u, spin * (1 - e));
          m = { r: turn.r, d: mul(sub(mid, apply(turn.r, centre)), 1 - e) };
        } else {
          const lag = (0.12 * (net.depth[f] - 1)) / most;
          const k = folded((s - lag) / 0.88);
          const { o, u: axis, a } = net.turn[f];
          m = then(now[net.parent[f]], hinge(o, axis, a * (1 - k)));
        }
        now[f] = m;
        const fi = net.first + f;
        const nrm = apply(m.r, face.n), c = at(place(m, face.c));
        for (let k = 0; k < 3; k++) {
          const o = (fi * 3 + k) * stride;
          data.set(at(place(m, face.p[k])), o);
          data.set(nrm, o + 3);
          data.set(c, o + 6);
        }
      }
    }
    return data;
  };
}
