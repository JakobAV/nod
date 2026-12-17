// Posed scenes: several avatars placed around the page, each held in a pose
// made in the pose studio (pose.html), and brought to life.
//
//   import { mountScene } from './js/scene.js';
//   const scene = await fetch('hero-scene.json').then((r) => r.json());
//   const live = mountScene(document.querySelector('.hero'), scene);
//   live.destroy();
//
// The host is the box the scene was laid out in (its artboard). Avatars are
// placed in percentages of it, so the scene scales with the box. Guide boxes
// in the scene are for laying out only and are not drawn here: on the page,
// the real elements take their place.
//
// Alive, each avatar keeps its pose and adds to it: it breathes and blinks,
// looks around now and then when idle (as much as `idleGlance` allows, 0 to 1),
// glances towards the pointer when it comes near (as much as its `pointerFollow`
// allows, 0 to 1), and squishes happily when tapped. With reduced motion it
// holds its pose and does none of that. { interactive: false } draws stills.

import { createAvatar } from './avatar.js';
import { Rig, restPose, ticker } from './rig.js';

export const SCENE_VERSION = 1;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const damp = (cur, target, k, dt) => cur + (target - cur) * (1 - Math.exp(-k * dt));

// How far the head turns and tips to go with the eyes: up to 60° aside, and
// further up (to look over at things above) than down.
const turnFor = (eyeX, turn) => clamp(eyeX * turn * 40, -60, 60);
const nodFor = (eyeY, turn) => clamp(eyeY * turn * 1.5, -0.75, 0.5);
// How far the eyes go across the face while following something.
const FOLLOW_REACH = 0.6;

// Where an avatar should look to face a point: its eyes go that way, and its
// head turns after them as much as `turn` (0..1) asks. Both are measured from
// the avatar's centre in units of its size, as the customizer's hero does.
export function aim(from, to, turn = 0.5) {
  const dx = (to.x - from.x) / from.size;
  const dy = (to.y - from.y) / from.size;
  const len = Math.hypot(dx, dy) || 1;
  const reach = Math.min(1, len * 1.4);
  const eyeX = (dx / len) * reach;
  const eyeY = (dy / len) * reach;
  return { eyeX, eyeY, turn: turnFor(eyeX, turn), nod: nodFor(eyeY, turn) };
}

// The pose an avatar holds: its own pose, with its look worked out if it
// looks at a point of the scene.
export function heldPose(avatar, scene) {
  const pose = { ...restPose(), ...avatar.pose };
  // Any of the scene's focus points (older scenes had one, called 'focus').
  const target = scene.foci?.find((f) => f.id === avatar.lookAt) ?? (avatar.lookAt === 'focus' ? scene.focus : null);
  if (target) Object.assign(pose, aim(avatar, target, avatar.turnToward ?? 0.5));
  return pose;
}

export function mountScene(host, scene, { interactive = true, onPoke } = {}) {
  const W = scene.artboard.w, H = scene.artboard.h;
  if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
  const nodes = [];

  const items = scene.avatars.map((a, i) => {
    const node = document.createElement('div');
    node.className = 'scene-avatar';
    node.dataset.avatar = a.id ?? String(i);
    Object.assign(node.style, {
      position: 'absolute',
      left: `${((a.x - a.size / 2) / W) * 100}%`,
      top: `${((a.y - a.size / 2) / H) * 100}%`,
      width: `${(a.size / W) * 100}%`,
      aspectRatio: '1',
      zIndex: String(a.z ?? i + 1),
      clipPath: a.clipPath || '',
      pointerEvents: interactive ? 'auto' : 'none',
      touchAction: 'manipulation',
    });
    host.append(node);
    nodes.push(node);
    const avatar = createAvatar(node, { character: a.character, color: a.color, state: 'idle' }, { animated: false });
    const held = heldPose(a, scene);
    avatar.still(held);
    const life = { a, node, avatar, held };
    if (interactive) {
      node.addEventListener('pointerdown', () => {
        poke(life);
        onPoke?.(a);
      });
    }
    return life;
  });

  if (!interactive) return { destroy: () => { items.forEach((l) => l.avatar.destroy()); nodes.forEach((n) => n.remove()); } };

  // The pointer, in the host's own coordinates, and when it last moved.
  let pointer = null;
  const move = (e) => {
    if (e.pointerType === 'touch') return;
    const r = host.getBoundingClientRect();
    pointer = { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H, at: performance.now() };
  };
  const leave = () => (pointer = null);
  window.addEventListener('pointermove', move, { passive: true });
  document.addEventListener('pointerleave', leave);

  const life = bringToLife(items, { pointer: () => pointer, centre: (l) => l.a });
  ticker.add(life);

  return {
    // Holds one avatar in a new pose, by id.
    setPose(id, pose) {
      const l = items.find((x) => String(x.a.id) === String(id));
      if (l) l.held = { ...restPose(), ...pose };
    },
    destroy() {
      ticker.remove(life);
      window.removeEventListener('pointermove', move);
      document.removeEventListener('pointerleave', leave);
      items.forEach((l) => l.avatar.destroy());
      nodes.forEach((n) => n.remove());
    },
  };
}

// A tap: a squish that springs back, a blink and a moment of happy eyes.
export function poke(l) {
  l.pokeV = (l.pokeV ?? 0) + 7;
  l.joy = 1;
  l.blinkAt = 0;
}

const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

// What an avatar can do while the pointer is over it: one of the rig's
// states, played from its start and laid over the held pose.
// Each loops while hovered, every `loop` seconds; let go, it plays on to the
// end of the loop it is in, then settles.
export const HOVER_ANIMATIONS = [
  { id: 'none', label: 'Nothing' },
  { id: 'done', label: 'Celebrate', loop: 2.8 },
  { id: 'asking', label: 'Ask', loop: 2.3 },
  { id: 'thinking', label: 'Think', loop: 2.6 },
  { id: 'think-orbit', label: 'Ponder', loop: 2.6 },
  { id: 'working', label: 'Work', loop: 2.6 },
  { id: 'stuck', label: 'Puzzled', loop: 3.8 },
  { id: 'sleeping', label: 'Doze', loop: 3.8 },
];
const loopOf = (id) => HOVER_ANIMATIONS.find((h) => h.id === id)?.loop ?? 2.6;
// Parts of a rig's pose not laid over: the scene keeps its own breathing.
const OWN = new Set(['breath', 'follow', 'reach']);

// Keeps posed avatars alive, each from its own held pose: it breathes and
// blinks, looks around now and then when nothing is going on, glances
// gently towards the pointer when it comes near (as much as `pointerFollow`
// allows, less the further away it is), and squishes when poked. With
// reduced motion it holds its pose.
//
//   lives:   [{ a, avatar, held, hidden? }]  a: the avatar's scene entry
//   pointer: () => { x, y, at } or null, in the same units as centre()
//   centre:  (life) => { x, y, size }, where the avatar is now
//
// Returns a ticker client: ticker.add() it.
export function bringToLife(lives, { pointer, centre, calm = 0 }) {
  const still = 1 - calm;
  const rare = 1 + calm * 2;
  for (const l of lives) {
    Object.assign(l, { hoverK: 0, hovering: false, playing: null, playT: 0, playEnd: Infinity, rig: null, look: [0, 0], lookK: 0, glance: null, glanceK: 0, glanceAt: (1.5 + Math.random() * 4) * rare, poke: 0, pokeV: l.pokeV ?? 0, joy: l.joy ?? 0, blinkAt: 1 + Math.random() * 3, blink: 1, phase: Math.random() * 6.28 });
  }
  let t = 0;
  return {
    tick(dt, reduced) {
      t += dt;
      const p = pointer();
      const engaged = p && performance.now() - p.at < 3500;
      for (const l of lives) {
        if (l.hidden || l.inView === false) continue;
        if (l.started === false) continue;
        if (l.arriving && l.wait > 0) {
          l.wait -= dt;
          if (l.wait > 0) continue;
        }
        const { a, held } = l;
        const pose = { ...held };
        if (!reduced) {
          const turnK = a.turnToward ?? 0.5;
          // Following the pointer: fully near the avatar, fading out a few sizes away.
          let want = null, reach = 0;
          if (engaged && (a.pointerFollow ?? 0.6) > 0) {
            const c = centre(l);
            const d = Math.hypot(p.x - c.x, p.y - c.y) / c.size;
            reach = (a.pointerFollow ?? 0.6) * still * (1 - smooth(2.5, 7, d));
            if (reach > 0.01) want = aim(c, p, turnK);
          }
          l.lookK = damp(l.lookK, want ? reach : 0, 2.5, dt);
          if (want) l.look = [damp(l.look[0], want.eyeX, 5, dt), damp(l.look[1], want.eyeY, 5, dt)];

          // Looking around when nothing else holds its attention.
          const idle = (a.idleGlance ?? 0.5) * still;
          if (idle > 0 && l.lookK < 0.15) {
            if ((l.glanceAt -= dt) <= 0) {
              if (l.glance) {
                l.glance = null;
                l.glanceAt = (2.5 + Math.random() * 4.5) * rare;
              } else {
                const side = Math.random() < 0.5 ? -1 : 1;
                l.glance = { eyeX: side * (0.35 + Math.random() * 0.5) * idle * 1.4, eyeY: (Math.random() * 0.7 - 0.4) * idle * 1.4, tilt: side * Math.random() * 5 * idle };
                l.glanceAt = 0.8 + Math.random() * 1.4;
                // A blink often comes with a change of where it looks.
                if (Math.random() < 0.5) l.blinkAt = Math.min(l.blinkAt, 0.05);
              }
            }
          } else if (l.glance) {
            l.glance = null;
            l.glanceAt = 2 + Math.random() * 3;
          }
          l.glanceK = damp(l.glanceK, l.glance ? 1 : 0, 6, dt);
          if (l.glance) l.lastGlance = l.glance;
          const g = l.lastGlance;
          if (g && l.glanceK > 0.001) {
            const k = l.glanceK;
            pose.eyeX += (clamp(g.eyeX, -1, 1) - held.eyeX) * k;
            pose.eyeY += (clamp(g.eyeY, -1, 1) - held.eyeY) * k;
            pose.turn += clamp(g.eyeX * turnK * 22, -30, 30) * k;
            pose.nod += nodFor(g.eyeY, turnK) * 0.6 * k;
            pose.tilt += g.tilt * k;
          }

          const k = l.lookK;
          if (k > 0.001) {
            pose.eyeX += (l.look[0] - pose.eyeX) * k;
            pose.eyeY += (l.look[1] - pose.eyeY) * k;
            pose.turn += (turnFor(l.look[0], turnK) - pose.turn) * k;
            // Up and down too: the head tips back to look up at the pointer.
            // (more fully than it turns aside, as a small tip barely shows).
            pose.nod += (nodFor(l.look[1], turnK) - pose.nod) * Math.min(1, k * 1.6);
            pose.reach += (Math.max(held.reach ?? 0, FOLLOW_REACH) - pose.reach) * k;
          }

          // Hovered: the avatar's hover animation, looping while the pointer is
          // over it, and played to the end of its loop once it has gone.
          const anim = a.hover && a.hover !== 'none' ? a.hover : null;
          const c = centre(l);
          const over = Boolean(anim && p) && Math.hypot(p.x - c.x, p.y - c.y) < c.size * 0.36;
          if (over) {
            if (l.playing !== anim) {
              if (!l.rig) {
                l.rig = new Rig();
                l.rig.steady(true);
              }
              l.rig.setState(anim);
              l.playing = anim;
              l.playT = 0;
            }
            l.playEnd = Infinity;
          } else if (l.playing && l.playEnd === Infinity) {
            const len = loopOf(l.playing);
            l.playEnd = Math.max(len, Math.ceil(l.playT / len - 1e-6) * len);
          }
          if (l.playing) {
            l.playT += dt;
            if (l.playT >= l.playEnd) {
              l.playing = null;
              l.playEnd = Infinity;
            }
          }
          l.hoverK = damp(l.hoverK, l.playing ? 1 : 0, l.playing ? 8 : 4, dt);
          if (l.rig && l.hoverK > 0.002) {
            // The rig keeps its own time within the loop.
            if (l.playing) l.rig.st = l.playT % loopOf(l.playing);
            const moved = l.rig.step(dt);
            const rest = restPose();
            const k2 = l.hoverK;
            for (const key in moved) if (!OWN.has(key) && typeof moved[key] === 'number') pose[key] = (pose[key] ?? rest[key]) + (moved[key] - rest[key]) * k2;
            pose.openL = clamp(pose.openL, 0, 1.3);
            pose.openR = clamp(pose.openR, 0, 1.3);
            pose.moodL = clamp(pose.moodL ?? 0, -1, 1);
            pose.moodR = clamp(pose.moodR ?? 0, -1, 1);
          }

          // Breathing, and a blink now and then that keeps each eye's own opening.
          pose.breath = Math.sin(t * 1.65 + l.phase) * still;
          if ((l.blinkAt -= dt) <= 0) {
            l.blink = 0;
            l.blinkAt = 2.2 + Math.random() * 3.8;
          }
          l.blink = Math.min(1, l.blink + dt / 0.17);
          const lid = l.blink < 1 ? 1 - Math.sin(Math.PI * l.blink) : 1;
          pose.openL *= lid;
          pose.openR *= lid;

          l.pokeV += (-225 * l.poke - 2 * 0.42 * 15 * l.pokeV) * dt;
          l.poke += l.pokeV * dt;
          pose.squash += l.poke * 0.6;
          l.joy = Math.max(0, l.joy - dt / 1.1);
          if (l.joy > 0) {
            const j = Math.min(1, l.joy * 2.5);
            pose.moodL = (pose.moodL ?? held.mood) + (1 - (pose.moodL ?? held.mood)) * j;
            pose.moodR = (pose.moodR ?? held.mood) + (1 - (pose.moodR ?? held.mood)) * j;
          }
        }
        const step = l.arriving ? dt : 0;
        l.avatar.still(pose, step);
        if (l.arriving && l.avatar.arrived()) l.arriving = false;
      }
    },
  };
}
