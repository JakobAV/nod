// Public entry point. One call, one avatar:
//
//   const avatar = createAvatar(element, {
//     character: 'ball',
//     color: 'pink',
//     state: 'idle',          // see STATES
//   });
//   avatar.set({ state: 'thinking' });
//   avatar.set(otherAgent, { instant: true }); // swap to a different agent at once, with no change-over
//   avatar.poke();
//   avatar.destroy();
//
//   avatar.pause(); // settle into the still pose of its state and hold it
//   avatar.play();
//
// Options: { animated: false } draws one still frame, { paused: true } starts
// an animated avatar at rest, { ground: true } adds the shadow it throws on the
// ground, { arrive: true } has it come together from scraps of paper as it appears.
//
// Avatars are drawn with WebGL. Without it nothing is drawn: paperAvailable() says which.
//
// setFinish('flat') draws every avatar on the page without light, folds or
// grain, as flat shapes; setFinish('paper') brings the folded card back.

import { Rig, STATES, THINKING_VARIANTS, restPose, ticker } from './rig.js';
import { CHARACTERS } from './catalog.js';
import { createPaper, paperAvailable, finish, setFinish, onFinish, motion, setMotion, onMotion } from './paper.js';

export { STATES, THINKING_VARIANTS, paperAvailable, finish, setFinish, onFinish, motion, setMotion, onMotion };

// The two finishes an avatar can be drawn in. setFinish(id) changes every avatar on the page.
export const FINISHES = [
  { id: 'paper', label: 'Paper' },
  { id: 'flat', label: 'Flat' },
];

// The ways an avatar can come and go. setMotion(id) changes it for every avatar on the page.
export const MOTIONS = [
  { id: 'scraps', label: 'Scraps' },
  { id: 'net', label: 'Net' },
  { id: 'build', label: 'Build' },
];

const labels = (obj) => Object.entries(obj).map(([id, label]) => ({ id, label }));

// What people can change, besides the colour.
export const OPTIONS = [
  { key: 'character', label: 'Character', items: labels(CHARACTERS) },
];

// How long a paused avatar keeps drawing while it comes to rest, in seconds.
const SETTLE = 0.9;

// Stands in for the renderer when WebGL is unavailable.
const BLANK = { update() {}, render() {}, destroy() {} };

export function createAvatar(host, config, opts = {}) {
  const animated = opts.animated !== false;
  let cfg = { ...config };
  const rig = new Rig();
  rig.setState(cfg.state || 'idle');

  const renderer = paperAvailable() ? createPaper(host, cfg, { ...opts, animated, arrive: opts.arrive && !ticker.reduced }) : BLANK;

  // A paused avatar does not stop dead. It keeps drawing for a moment with
  // the motion taken out, so it comes to rest in the still pose of its state.
  let playing = animated;
  let settling = 0;
  const settle = () => {
    settling = SETTLE;
    ticker.add(api);
  };

  const api = {
    set(patch, { instant = false } = {}) {
      const prev = cfg;
      cfg = { ...cfg, ...patch };
      if (Object.keys(patch).some((k) => k !== 'state' && patch[k] !== prev[k])) renderer.update(cfg, instant);
      if ('state' in patch && cfg.state !== rig.state) rig.setState(cfg.state);
      if (!animated) renderer.render(restPose(), 0);
      else if (!playing) settle();
    },
    play() {
      if (playing || !animated) return;
      playing = true;
      rig.steady(false);
      ticker.add(api);
    },
    pause() {
      if (!playing) return;
      playing = false;
      rig.steady(true);
      settle();
    },
    replay() {
      rig.setState(rig.state);
    },
    // Draws one given pose; used to lay motion out as a filmstrip.
    still(pose, dt = 0) {
      renderer.render(pose, dt);
    },
    setSize(css) {
      renderer.setSize?.(css);
    },
    setPaused(next) {
      if (!animated) return;
      if (next) ticker.remove(api);
      else if (playing) ticker.add(api);
    },
    arrived: () => renderer.arrived?.() ?? true,
    land() {
      renderer.land?.();
    },
    poke() {
      rig.poke();
    },
    look(v) {
      rig.look = v;
    },
    tick(dt, reduced) {
      if (!playing && (settling -= dt) <= 0) ticker.remove(api);
      renderer.render(rig.step(dt, reduced || !playing), dt);
    },
    destroy() {
      ticker.remove(api);
      renderer.destroy();
    },
  };

  if (!animated) renderer.render(restPose(), 0);
  else if (opts.paused) api.pause();
  else ticker.add(api);
  return api;
}
