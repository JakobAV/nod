// Avatar palette. Brand pink is exact; the rest are tuned in OKLCH to sit at the
// same lightness/chroma so every agent colour feels like a sibling of the pink.

export const INK = '#191919';
export const PAPER = '#FAFAFA';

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

const tone = (id, label, L, C, H, base) => ({
  id,
  label,
  base: base || oklch(L, C, H),
  shade: oklch(L - 0.1, C + 0.02, H),
  line: INK,
  onLine: PAPER,
  light: PAPER,
});

export const COLORS = [
  tone('pink', 'Pink', 0.78, 0.135, 5, '#FF91AC'),
  tone('tangerine', 'Tangerine', 0.79, 0.14, 55),
  tone('butter', 'Butter', 0.88, 0.14, 96),
  tone('leaf', 'Leaf', 0.81, 0.15, 142),
  tone('mint', 'Mint', 0.82, 0.1, 183),
  tone('sky', 'Sky', 0.79, 0.11, 238),
  tone('iris', 'Iris', 0.75, 0.13, 292),
  // The one colour without a hue: a neutral grey as light as Iris, so it sits
  // level with the rest and takes the same ink details. Its shade stays neutral too.
  { ...tone('ink', 'Charcoal', 0.75, 0, 0), shade: oklch(0.65, 0, 0) },
];

const byId = Object.fromEntries(COLORS.map((c) => [c.id, c]));
export const roles = (id) => byId[id] || COLORS[0];

export function rgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
