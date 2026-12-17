// Avatar palette: sheets of coloured paper. Brand pink is exact; the rest are
// tuned in OKLCH to sit at the same lightness and chroma, so every agent colour
// feels like a sibling of the pink. Black and white card close the set.

export const INK = '#1b1b1b';
export const PAPER = '#f6f3ec';

function oklch(L, C, H) {
  const h = (H * Math.PI) / 180;
  const a = C * Math.cos(h);
  const b = C * Math.sin(h);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const lin = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return (
    '#' +
    lin
      .map((v) => {
        v = Math.min(1, Math.max(0, v));
        v = v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
        return Math.round(v * 255)
          .toString(16)
          .padStart(2, '0');
      })
      .join('')
  );
}

// One sheet of paper as light falls across a folded model: deep in a crease,
// turned away, facing the room, and catching the lamp. Shadows keep their
// colour and lean a little cool, as they do on real card.
function sheet(id, label, L, C, H, base, look = {}) {
  const cool = H > 120 && H < 270 ? 6 : -8;
  return {
    id,
    label,
    base: base || oklch(L, C, H),
    ramp: look.ramp || [oklch(L - 0.3, C * 0.92 + 0.012, H + cool * 2), oklch(L - 0.145, C * 1.04 + 0.01, H + cool), base || oklch(L, C, H), oklch(Math.min(L + 0.085, 0.975), C * 0.72, H - cool * 0.5)],
    // What the eyes are cut from.
    ink: look.ink || INK,
  };
}

export const COLORS = [
  sheet('pink', 'Pink', 0.78, 0.135, 5, '#FF91AC'),
  sheet('tangerine', 'Tangerine', 0.79, 0.14, 55),
  sheet('butter', 'Butter', 0.88, 0.14, 96),
  sheet('leaf', 'Leaf', 0.81, 0.15, 142),
  sheet('mint', 'Mint', 0.82, 0.1, 183),
  sheet('sky', 'Sky', 0.79, 0.11, 238),
  sheet('iris', 'Iris', 0.75, 0.13, 292),
  // White card: its shadows go to a cool grey, so the model still reads on a pale page.
  sheet('chalk', 'Chalk', 0.95, 0.012, 90, null, { ramp: [oklch(0.58, 0.024, 262), oklch(0.76, 0.018, 258), oklch(0.925, 0.012, 95), oklch(0.985, 0.006, 95)] }),
  // Black card, with eyes cut from white.
  sheet('ink', 'Charcoal', 0.3, 0.006, 270, null, { ramp: [oklch(0.13, 0.008, 270), oklch(0.2, 0.008, 270), oklch(0.3, 0.008, 265), oklch(0.47, 0.01, 260)], ink: PAPER }),
];

// Orange card, for a beak. It is not a colour an agent can be: deeper and
// redder than the tangerine sheet, so a beak shows even on a tangerine bird.
export const ORANGE = sheet('orange', 'Orange', 0.71, 0.17, 47);

const byId = Object.fromEntries(COLORS.map((c) => [c.id, c]));
export const roles = (id) => byId[id] || COLORS[0];

export function rgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
