// The rig turns an agent state into a pose, independent of how the avatar is
// drawn.
//
// Nothing is added around the character: each state is a rhythm of the body
// plus a look in the eyes, so it still reads when the avatar is 20px wide.
//
// The body channels are springs, not eased values: a state sets where the body
// wants to be and gives it the odd kick, and the overshoot and settle come for
// free. Beats are slightly irregular on purpose. Two extra channels (swing,
// lift) trail behind the body so ears and flippers can follow through.
//   idle      breathes, blinks, glances around
//   thinking  rocks slowly side to side, one eye up and wandering, the other screwed up
//   working   small uneven dips, eyes down and scanning like reading
//   asking    looks straight at you, wide-eyed, head tilted, and hops
//   done      nods twice with happy eyes
//   stuck     shakes its head, then sinks with both eyes screwed up tight
//   sleeping  eyes closed, slow deep breaths

export const STATES = ['idle', 'thinking', 'working', 'asking', 'done', 'stuck', 'sleeping'];

// Explorations of the thinking state, kept apart from STATES so they can be
// previewed side by side with the original and the losers deleted cleanly.
//   think-ponder  gazes at an upper corner for a long while, then drifts to the other
//   think-sway    a smooth metronome sway, eyes tracing an arc overhead
//   think-orbit   eyes roll in a slow circle and the head follows them round
//   think-scan    eyes reading in jumps: right to left, row by row, then the head turns to flip the page
//   think-focus   head down, narrowed eyes, small nods; then looks up and stretches
export const THINKING_VARIANTS = ['think-ponder', 'think-sway', 'think-orbit', 'think-scan', 'think-focus'];

const TAU = Math.PI * 2;
const damp = (cur, target, k, dt) => cur + (target - cur) * (1 - Math.exp(-k * dt));
const ease = (v) => v * v * (3 - 2 * v);

export const restPose = () => ({
  breath: 0,
  bob: 0, // units off the ground, in a 120-unit box
  shake: 0, // units sideways
  squash: 0, // 0..1 flatter and wider; negative stretches
  tilt: 0, // degrees, clockwise
  turn: 0, // degrees the head turns on its own, right positive
  swing: 0, // degrees that loose parts trail behind the lean
  lift: 0, // units that loose parts trail behind vertical motion
  nod: 0, // 0..1
  eyeX: 0, // -1..1, right positive
  eyeY: 0, // -1..1, down positive
  openL: 1, // each eye separately, so a face can look quizzical
  openR: 1,
  mood: 0, // 1 happy arcs, -1 closed
  moodL: 0, // the same for each eye, when they differ
  moodR: 0,
  scrunchL: 0, // 1 screwed up tight into a chevron, each eye
  scrunchR: 0,
  eyeScale: 1,
  follow: 1, // how much the head turns after the eyes
  reach: 0, // 1: the eyes may travel as far as the white card behind them allows
});

// One hop: crouch, leave the ground, land, settle. Returns [height 0..1, squash].
function hop(t) {
  if (t < 0.12) return [0, ease(t / 0.12) * 0.5];
  if (t < 0.5) {
    const u = (t - 0.12) / 0.38;
    return [4 * u * (1 - u), -0.25 * Math.sin(Math.PI * u)];
  }
  if (t < 0.78) {
    const u = (t - 0.5) / 0.28;
    return [0, 0.45 * Math.sin(Math.PI * u) * (1 - u * 0.4)];
  }
  return [0, 0];
}

class Spring {
  constructor() {
    this.x = 0;
    this.v = 0;
  }
  step(target, freq, zeta, dt) {
    const steps = dt > 0.02 ? 2 : 1;
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      this.v += (freq * freq * (target - this.x) - 2 * zeta * freq * this.v) * h;
      this.x += this.v * h;
    }
    return this.x;
  }
}

export class Rig {
  constructor() {
    const seed = Math.random();
    this.state = 'idle';
    this.t = seed * 10;
    this.st = 0;
    this.breathPhase = seed * TAU;
    this.nextBlink = this.t + 1 + seed * 3;
    this.blinkT = 1;
    this.nextGlance = this.t + 1.5;
    this.glance = [0, 0];
    this.look = null; // optional [x, y] pointer target while idle
    this.pokeT = 9;
    this.sTilt = new Spring();
    this.sTurn = new Spring();
    this.sSquash = new Spring();
    this.sSwing = new Spring();
    this.sLift = new Spring();
    this.side = Math.random() < 0.5 ? -1 : 1; // which way it is leaning
    this.lean = 0;
    this.leanAt = 0;
    this.nextBeat = 0;
    this.spot = [0, -0.6]; // where think-scan is looking
    this.squeezeL = this.squeezeR = this.lid = 1; // how open each eye is, and the blink on top
    this.pose = restPose();
  }

  setState(state) {
    this.state = state;
    this.st = 0;
    this.nextBeat = 0;
    this.lean = 0;
  }

  // Holds the eyes forward, so a pose can settle with nothing wandering; or
  // lets them roam again.
  steady(on) {
    this.nextGlance = on ? Infinity : this.t + 1.5;
    if (on) this.glance = [0, 0];
  }

  // A tap on the avatar: it squishes, blinks and looks pleased for a moment.
  poke() {
    this.sSquash.v += 7;
    this.pokeT = 0;
    this.blinkT = 0;
  }

  step(dt, reduced = false) {
    const p = this.pose;
    this.t += dt;
    this.st += dt;
    this.pokeT += dt;
    const { t, st, state } = this;

    let tilt = 0, bob = 0, shake = 0, squash = 0, nod = 0;
    let ex = 0, ey = 0, openL = 1, openR = 1, mood = 0, es = 1;
    // An eye that does its own thing: a mood of its own, or screwed up tight.
    let moodL = null, moodR = null, scrunchL = 0, scrunchR = 0;
    let follow = 1, reach = 0;
    let breathRate = 1, breathAmp = 1, eyeK = 10;
    let tiltF = 8.5, tiltZ = 0.5; // how fast and how bouncy the lean is
    let turn = 0, turnF = 8, turnZ = 1; // the head turning by itself, not after the eyes

    let blink = 1;
    if (t > this.nextBlink) {
      this.blinkT = 0;
      this.nextBlink = t + 2.2 + Math.random() * 3.8;
    }
    this.blinkT += dt;
    if (this.blinkT < 0.17 && !reduced) blink = 1 - Math.sin((Math.PI * this.blinkT) / 0.17);

    if (t > this.nextGlance) {
      this.glance = Math.random() < 0.4 ? [0, 0] : [(Math.random() * 2 - 1) * 0.7, (Math.random() * 2 - 1) * 0.3];
      this.nextGlance = t + 1.2 + Math.random() * 2.8;
    }

    switch (state) {
      case 'thinking': {
        // Looks one way, then leans after its eyes; holds; looks the other way.
        // One eye stays screwed up while the other looks up: the "hmm" face.
        ey = -0.72;
        scrunchL = 1;
        es = 1.04;
        if (reduced) {
          ex = 0.55;
          tilt = 5;
        } else {
          if (t >= this.nextBeat) {
            this.side = -this.side;
            this.nextBeat = t + 1.15 + Math.random() * 0.9;
            this.leanAt = t + 0.17;
          }
          if (t >= this.leanAt) this.lean = this.side * 6.5;
          ex = this.side * 0.82;
          tilt = this.lean;
          eyeK = 16;
        }
        break;
      }
      case 'think-ponder': {
        // Stares into an upper corner and stays there. Every few seconds the
        // eyes glide across to the other corner and the head follows, late and
        // without any bounce. The eye on the far side is screwed up.
        ey = -0.7;
        es = 1.03;
        if (reduced) {
          ex = 0.5;
          tilt = 4;
        } else {
          if (t >= this.nextBeat) {
            this.side = -this.side;
            this.nextBeat = t + 2.6 + Math.random() * 1.8;
            this.leanAt = t + 0.32;
          }
          if (t >= this.leanAt) this.lean = this.side * 4.5;
          ex = this.side * 0.6 + Math.sin(t * 0.9) * 0.05;
          ey += Math.sin(t * 1.3) * 0.05;
          tilt = this.lean;
          eyeK = 5;
          tiltF = 4.2;
          tiltZ = 0.85;
        }
        scrunchL = this.side > 0 ? 1 : 0;
        scrunchR = this.side > 0 ? 0 : 1;
        break;
      }
      case 'think-sway': {
        // A slow metronome. The eyes lead the body and pass over the top of
        // their arc as the head crosses the middle.
        ey = -0.6;
        openL = openR = 0.9;
        if (reduced) {
          tilt = 3;
          ex = 0.3;
        } else {
          const ph = (st * TAU) / 3.2;
          const lead = Math.sin(ph + 0.55);
          tilt = Math.sin(ph) * 5;
          ex = lead * 0.62;
          ey = -0.42 - 0.3 * (1 - lead * lead);
          squash = 0.05 * Math.sin(ph) ** 2;
          eyeK = 12;
          tiltF = 12;
          tiltZ = 1;
        }
        break;
      }
      case 'think-orbit': {
        // The eyes roll round a slow circle, mostly in the upper half, and the
        // head turns after them: turning something over in its mind.
        es = 1.05;
        openL = openR = 0.92;
        if (reduced) {
          ex = 0.4;
          ey = -0.6;
        } else {
          const ph = (st * TAU) / 2.6;
          ex = Math.sin(ph) * 0.62;
          ey = -0.3 - Math.cos(ph) * 0.42;
          tilt = Math.sin(ph - 0.7) * 2.6;
          eyeK = 14;
          tiltF = 10;
          tiltZ = 1;
        }
        break;
      }
      case 'think-scan': {
        // Reads its own thoughts: the eyes do the reading, the head stays still. Each
        // row is read from right to left in quick jumps with short holds, as
        // eyes read, then they hop back to the right a row lower, from the top
        // row down. At the end of the last row they hold, with a slow blink,
        // while the page turns; then they glide up to the top right and start again.
        // They range as far as the white card behind them allows.
        follow = 0;
        reach = 1;
        if (reduced) {
          ex = -0.4;
          ey = -0.6;
        } else {
          const ROWS = 3, JUMPS = 4, HOLD = 0.15, BACK = 0.12, UP = 0.32, TURN = 0.7;
          const READ = JUMPS * HOLD;
          const y = (r) => -0.85 + (1.7 * r) / (ROWS - 1);
          // Where each hold falls along a row: evenly spread, give or take, the ends at the edges.
          const at = (r, i) => (i === 0 ? 1 : i === JUMPS - 1 ? -1 : 1 - (2 * i) / (JUMPS - 1) + Math.sin(r * 12.9 + i * 78.2) * 0.09);
          let c = st % (ROWS * READ + (ROWS - 1) * BACK + UP + TURN);
          let placed = false;
          for (let r = 0; r < ROWS && !placed; r++) {
            if (c < READ) {
              [ex, ey] = [at(r, Math.floor(c / HOLD)), y(r)];
              eyeK = 48;
              placed = true;
            } else if ((c -= READ) < BACK && r < ROWS - 1) {
              [ex, ey] = [1, y(r + 1)];
              eyeK = 34;
              placed = true;
            } else if (r < ROWS - 1) c -= BACK;
          }
          if (!placed && c < TURN) {
            // Held at the bottom left while the page turns.
            // The head turns towards the page's edge, its right (our left), to take hold of it.
            [ex, ey] = [-1, y(ROWS - 1)];
            const v = (c - 0.22) / 0.2;
            if (v > 0 && v < 1) blink = 1 - Math.sin(Math.PI * v);
            turn = -14;
            turnF = 6;
          } else if (!placed) {
            // Then it flicks back to face front as the page flips over, and the
            // eyes go up to the top right, where the next page starts.
            [ex, ey] = [1, y(0)];
            eyeK = 9;
            turnF = 17;
            turnZ = 0.6;
          }
        }
        break;
      }
      case 'think-focus': {
        // Head down and narrowed eyes, with small "mm-hm" nods. Then it looks
        // up and stretches a little, as if something is nearly there, and goes
        // back to it on the other side.
        const cycle = 4.8;
        const c = st % cycle;
        const dir = Math.floor(st / cycle) % 2 ? -1 : 1;
        if (reduced || c < 3.1) {
          ex = -0.28 * dir;
          ey = 0.5;
          openL = openR = 0.52;
          tilt = 3 * dir;
          squash = 0.12;
          if (!reduced && c > 0.5 && c < 2.9) nod = 0.3 * Math.sin((Math.PI * (c - 0.5)) / 1.2) ** 2;
          eyeK = 8;
        } else {
          ex = 0.4 * dir;
          ey = -0.74;
          es = 1.1;
          tilt = -3.5 * dir;
          squash = -0.14;
          eyeK = 14;
        }
        tiltF = 6;
        tiltZ = 0.7;
        break;
      }
      case 'working': {
        // Head down, busy. The eyes read a line left to right and snap back,
        // while the body takes small uneven dips, like someone typing.
        ey = 0.8;
        openL = openR = 0.74;
        if (!reduced) {
          const line = (st / 1.3) % 1;
          ex = line < 0.86 ? -0.7 + 1.4 * (line / 0.86) : 0.7 - 1.4 * ((line - 0.86) / 0.14);
          tilt = ex * 1.8;
          eyeK = 26;
          if (t >= this.nextBeat) {
            this.nextBeat = t + 0.19 + Math.random() * 0.36;
            this.sSquash.v += 3 + Math.random() * 3;
          }
        }
        break;
      }
      case 'asking': {
        // Looks right at you and hops, the way a dock icon asks for attention.
        tilt = -5;
        es = 1.2;
        ey = -0.12;
        blink = Math.max(blink, 0.6);
        if (!reduced) {
          const [h, sq] = hop(st % 2.3);
          bob = h * 8;
          squash = sq;
          tilt = -5 + h * 3;
        }
        break;
      }
      case 'done': {
        // Nods twice, holds a smile, relaxes, then nods again so the demo keeps reading.
        const c = st % 4.2;
        if (!reduced && c < 0.84) nod = Math.sin((Math.PI * c) / 0.42) ** 2 * (c < 0.42 ? 1 : 0.7);
        mood = c < 2.6 ? 1 : 0;
        ey = nod * 0.5;
        break;
      }
      case 'stuck': {
        // A quick "no", then it sinks and looks around for help.
        const c = st % 3.8;
        scrunchL = scrunchR = 1;
        ey = 0.4;
        squash = 0.26;
        tilt = 4;
        blink = 1;
        if (!reduced) {
          if (c < 0.6) shake = Math.sin((c / 0.6) * TAU * 3) * 2.6 * (1 - c / 0.6);
          ex = Math.sin((st * TAU) / 3.8) * 0.55;
        }
        break;
      }
      case 'sleeping':
        mood = -1;
        tilt = -4;
        squash = 0.14;
        breathRate = 0.5;
        breathAmp = 2.2;
        break;
      default:
        [ex, ey] = this.look || this.glance;
        tilt = ex * 2.5; // the head follows the eyes a little
    }

    if (this.pokeT < 0.7 && state !== 'sleeping') {
      mood = 1;
      moodL = moodR = null;
      scrunchL = scrunchR = 0;
    }

    // Body springs. With reduced motion they are critically damped: no bounce.
    const z = reduced ? 1 : 0;
    p.tilt = this.sTilt.step(tilt, tiltF, z || tiltZ, dt);
    p.turn = this.sTurn.step(turn, turnF, z || turnZ, dt);
    p.squash = this.sSquash.step(squash, 15, z || 0.42, dt);
    p.bob = damp(p.bob, bob, 30, dt);
    p.shake = damp(p.shake, shake, 40, dt);
    // Loose parts chase the body with very little damping, so they overshoot.
    const leanNow = p.tilt + p.shake * 1.5;
    const heightNow = p.bob - p.squash * 6;
    p.swing = reduced ? 0 : this.sSwing.step(leanNow, 11, 0.2, dt) - leanNow;
    p.lift = reduced ? 0 : this.sLift.step(heightNow, 12, 0.28, dt) - heightNow;

    this.breathPhase += ((dt * TAU) / 3.8) * breathRate;

    p.nod = damp(p.nod, nod, 30, dt);
    p.eyeX = damp(p.eyeX, ex, eyeK, dt);
    p.eyeY = damp(p.eyeY, ey, eyeK, dt);
    // A blink is quick, but narrowing the eyes is a slow squeeze, as if focusing,
    // so it never reads as half a blink. They relax open again a little quicker.
    this.squeezeL = damp(this.squeezeL, openL, openL < this.squeezeL ? 5.5 : 10, dt);
    this.squeezeR = damp(this.squeezeR, openR, openR < this.squeezeR ? 5.5 : 10, dt);
    this.lid = damp(this.lid, blink, 45, dt);
    p.openL = this.squeezeL * this.lid;
    p.openR = this.squeezeR * this.lid;
    p.mood = damp(p.mood, mood, 14, dt);
    p.moodL = damp(p.moodL, moodL ?? mood, 14, dt);
    p.moodR = damp(p.moodR, moodR ?? mood, 14, dt);
    p.scrunchL = damp(p.scrunchL, scrunchL, 14, dt);
    p.scrunchR = damp(p.scrunchR, scrunchR, 14, dt);
    p.eyeScale = damp(p.eyeScale, es, 12, dt);
    p.follow = damp(p.follow, follow, 8, dt);
    p.reach = damp(p.reach, reach, 8, dt);
    p.breath = reduced ? 0 : Math.sin(this.breathPhase) * breathAmp;
    return p;
  }
}

// Shared frame loop. Hidden tabs stop requestAnimationFrame on their own.
const live = new Set();
const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
let last = performance.now();

function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  for (const item of live) item.tick(dt, motionQuery.matches);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

export const ticker = {
  add: (item) => live.add(item),
  remove: (item) => live.delete(item),
  get reduced() {
    return motionQuery.matches;
  },
};
