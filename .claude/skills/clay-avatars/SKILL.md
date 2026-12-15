---
name: clay-avatars
description: Keep Nod's 3D paper avatars light and crash-free while changing them. Use before and after any change to src/web/lib/clay (shaders, models, colours, finishes, rig motion, renderer) or to where and how big avatars appear in the app. It measures frame cost on the real GPU and on a no-GPU worst case, compares against a base branch, and renders a proof sheet of every character to check by eye.
---

# Clay avatars

The avatars are small 3D characters folded from card and drawn live in WebGL, in one of two finishes: paper (lamp, self-shadow, grain and folds) or flat (one colour per piece). They are still the most expensive thing on screen and the part most likely to crash a weak or unusual GPU. This skill holds the rules learned so far, and a bench to check a change against them.

## How the renderer works

Code lives in `src/web/lib/clay/`. React wraps it in `src/web/components/clay-avatar.tsx` and `bot-avatar.tsx`.

- **One shared WebGL2 context** (`clay.js`) draws every avatar into a hidden canvas, then copies the result into that avatar's own 2D canvas. Many avatars never mean many contexts.
- **Characters are meshes.** `models.js` lists each character's parts as points (helpers in `mesh.js`); `fold()` in `clay.js` builds and uploads each one once, and `foldAhead()` builds the rest in idle time. The Nod character is in `mono-folded.js`. The picker list is `catalog.js`; the saved ids, colours and the map from former ids are in `src/shared/clay-avatar.ts`.
- **Paper draws twice per frame:** a depth pass from the lamp (512 px, or 128 px for canvases under 120 px, where the softer shadow can't be seen), then the model with grain, fold lines and self-shadow. Large avatars (from 110 px) also get wrinkles from a texture made on first use. **Flat** skips the lamp pass and the ground shadow. The finish is one choice per device (`finish.js`).
- **Arrivals build face by face** (`mesh.rise`), only where asked (`arrive`), and changing character in the picker builds the new one the same way.
- **One frame loop for all avatars** (`ticker` in `rig.js`), capped near 30 frames a second by `MIN_FRAME_MS`. It stops when the tab is hidden. An avatar off screen leaves the loop (`IntersectionObserver` in `avatar.js`). A frame whose pose didn't change is skipped (`samePose`).
- **Idle avatars rest** (`paused` in the UI). A resting avatar draws nothing. Every few seconds one resting avatar has a short moment (a blink and a glance), then settles. Only one moves at a time. A hovering mouse wakes an avatar and it follows the pointer. A click pokes it. Working, thinking and asking avatars animate the whole time, because that motion tells people the bot is busy. With reduced motion, nothing moves unless clicked.
- **Failure handling.** If a shader fails to compile, or the context is lost before an avatar ever drew, the renderer marks itself failed. The app then shows the bot's first letter. The failure is remembered for 7 days under `FAILED_KEY` in `avatar.js`; change its suffix when a shader change should try again at once.

## Budgets

Measured 9 December 2026 on an M5 Pro, with Chrome's software renderer as the worst case (a computer with no usable GPU; a weak laptop GPU lands between the two). Keep a change within these, or say why in the PR.

| What                                                | Budget                                      |
| --------------------------------------------------- | ------------------------------------------- |
| One avatar, one frame, Apple silicon, any app size  | ≤ 1 ms                                      |
| Worst case, list avatar (28–38 px)                  | ≤ 7 ms                                      |
| Worst case, panel avatar (136 px)                   | ≤ 55 ms                                     |
| Change against base, any row                        | within +10%; more needs a reason            |
| Crowd of resting idle avatars, any number (3 to 50) | ≤ 15 draws/s on average, ≤ 30 in any second |
| WebGL context lost during the bench                 | never                                       |

## Rules

1. **Pixels are the cost.** In the worst case, frame time grows with the canvas area. Drawing small avatars at 1.5× cost twice as much, for a difference you can only see zoomed in, and was removed. Don't raise the device-pixel cap (2) or the shared canvas size (720 px in `avatar.js`), or add supersampling; the context's own antialiasing smooths the edges. A new, bigger place for an avatar costs in proportion to its area, so prefer a still there.
2. **Keep the models lean.** Every face is drawn twice in paper (lamp pass, then the view), and `foldAhead()` builds every model on the first page. Add parts and rings of points only where they show.
3. **Never put per-character constants in the shader.** A big constant table per character in GLSL once crashed Apple's Metal compiler: the GPU process restarted over and over and avatars never drew. Characters belong in `models.js` as geometry, and anything per draw goes in a uniform.
4. **Check every shader change on a Mac with Metal.** That is where compiler crashes show up. The bench runs Chrome with `--use-angle=metal` on macOS. Signs of trouble in the real app: `CONTEXT_LOST_WEBGL` or `XPC_ERROR_CONNECTION_INTERRUPTED` in the console, or "GPU process exited" in `chrome://gpu`.
5. **Idle means resting.** When you place an avatar in the UI, pass `paused` unless its bot is working. Don't add your own timers or `requestAnimationFrame` loops; use the ticker, and the moment and hover behaviour in `avatar.js`.
6. **Respect reduced motion.** New motion goes through `rig.step(dt, reduced)` and has a still or calm form.

## Check a change

Run the bench from the repository with Chrome installed and Node 22 or later. Compare against the branch you started from:

```sh
node .claude/skills/clay-avatars/scripts/bench.mjs --base origin/feat/bots
```

It copies `src/web/lib/clay` from the base ref and from your working tree into a temporary folder. For each, it opens headless Chrome on the real GPU and on the software renderer. It prints a table: compile time, milliseconds per frame at each app size (28, 38, 60, 84, 136 px), canvas pixels, and any failure. Then it fills a page with 38 px avatars: 3, 10, 25 and 50 idle, 8 idle with 2 working, and 50 idle that don't rest. For each it counts redraws per second over 10 seconds, and multiplies them by the worst-case cost of one draw. A page of idle bots costs the same however many there are, because only one moves at a time. The "not resting" row shows what forgetting `paused` would cost: 9 December, 50 such avatars needed about 8.8 s of drawing per second in the worst case, against 75 ms when resting. It also writes a proof sheet with every character, Nod included, at 38 and 136 px in both finishes, base beside current. Open the path it prints and look at every row.

- `--no-software` skips the slow worst-case run while iterating.
- `--no-crowd` skips the crowd, and `--crowd-secs <n>` measures each crowd for longer.
- `--out <dir>` keeps the results somewhere you choose.
- Numbers move ±5–10% between runs. Rerun before calling a small change a regression.
- Metal caches compiled shaders across runs, so compile time is only cold the first time a shader is seen.
- A `FAILED` line or "context lost" means the change doesn't ship.

Then try it in the app. Open a page with several bots, let it sit for a minute, and check that only one idle avatar moves at a time. Hover over and click an avatar. Turn on reduced motion and check again.

Never commit bench output or proof sheets.

## What's already in place

- **Riqwan** (`perf(clay)` and context-loss commits, 8–9 December): shared context, the 30 fps ticker, the off-screen observer, skipped unchanged frames, device-pixel cap 2, and reacting to a lost context.
- **#2073**: remembered failure and the letter fallback.
- **Paper avatars** (December 2026): the raymarched clay characters and their accessories replaced by folded-paper meshes from the `nod-agent-avatars` design repo, with the paper and flat finishes.
- **Resting avatars**: idle avatars rest with short moments and look at a hovering pointer. Small avatars draw at screen resolution.
