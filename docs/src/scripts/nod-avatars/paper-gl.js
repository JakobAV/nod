import { roles, rgb, PAPER, ORANGE } from './palette.js';
import { build, seeded } from './mesh.js';
import { MODELS, FLOOR } from './models.js';

export const MAX = 960;
export const LAMP = 384;
export const FRAME = [0, 0.02, 0.74];
export const FRAME_GROUND = [0, -0.02, 0.80];
export const BLACK = Float32Array.from(roles('ink').ramp.flatMap(rgb));

export const STYLE = {
  light: { side: -0.5, height: 0.72, lamp: 0.62, room: 0.16, sky: 0.17, fill: 0.09, shadows: 0.78, creases: 0.58 },
  paper: { contrast: 1, saturation: 1, variation: 0.1, drift: 0.07, grain: 1, grainSize: 1 },
  folds: { foldLines: 0.11, seams: 0.3, valleys: 0.1, edgeLift: 0.035, lineWidth: 1 },
  eyes: { size: 1, spacing: 1, height: 0, shadow: 0.2 },
  ground: { shadow: 1, width: 1 },
  camera: { tilt: 7.45, perspective: 0.14, zoom: 1 },
  wrinkles: { amount: 0.25, size: 1.6, crumple: 0.02, crimp: 0.3, crimpReach: 0.05, fromSize: 110 },
};

const VERT = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec3 aCentre;
layout(location=3) in vec3 aEdge;
layout(location=4) in vec3 aHeight;
layout(location=5) in vec4 aSway;
layout(location=6) in vec4 aFace;
layout(location=7) in vec3 aSheet;

uniform mat3 uRot, uCam;
uniform vec2 uOffset, uScale, uSway;
uniform vec3 uView;
uniform float uGrow, uFloor, uPivot;
uniform int uPass;
uniform vec3 uLamp;
uniform vec4 uLight;
uniform float uNear;

out vec3 vObj, vBary, vEdge, vHeight, vShade;
out vec4 vFace;
out vec3 vSheet;
out vec2 vLight;
out vec3 vPos, vNorm;

const vec3 FILL = normalize(vec3(0.62, 0.10, 0.60));
vec3 lamp(vec3 p){
  vec3 lx = normalize(cross(vec3(0.0, 1.0, 0.0), uLamp));
  vec3 ly = cross(uLamp, lx);
  return vec3(dot(p, lx) / 0.98, dot(p, ly) / 0.98, -dot(p, uLamp) / 1.6);
}

void main(){
  float g = clamp(uGrow * 1.7 - aFace.y * 0.7, 0.0, 1.0);
  g = g * g * (3.0 - 2.0 * g);
  vec3 local = aPos - aCentre;
  float spin = (1.0 - g) * (aFace.x - 0.5) * 4.0;
  vec3 turned = (local * cos(spin) + cross(aNormal, local) * sin(spin)) * g;
  vec3 p = aPos + (turned - local) + aNormal * (1.0 - g) * 0.26;
  vec3 n = aNormal;

  if(aSway.w > 0.0){
    float a = uSway.x * aSway.w;
    float c = cos(a), s = sin(a);
    vec3 q = p - aSway.xyz;
    q.xy = mat2(c, s, -s, c) * q.xy;
    q.y *= 1.0 + uSway.y * aSway.w;
    p = q + aSway.xyz;
    n.xy = mat2(c, s, -s, c) * n.xy;
  }

  p.y = uFloor + (p.y - uFloor) * uScale.y;
  p.xz *= uScale.x;

  vec3 pivot = vec3(0.0, uPivot, 0.0);
  p = uRot * (p - pivot) + pivot;
  p.xy += uOffset;
  p = uCam * p;
  n = normalize(uCam * (uRot * n));

  if(uPass == 1){
    gl_Position = vec4(lamp(p), 1.0);
    return;
  }
  vShade = lamp(p + n * 0.016) * 0.5 + 0.5;

  vPos = p;
  vNorm = n;
  float key = max(dot(n, uLamp), 0.0);
  float sky = 0.5 + 0.5 * n.y;
  float fill = max(dot(n, FILL), 0.0);
  vLight = vec2(uLight.x * key, uLight.y + uLight.z * sky + uLight.w * fill);

  vObj = aPos;
  int corner = gl_VertexID % 3;
  vBary = vec3(corner == 0, corner == 1, corner == 2);
  vEdge = aEdge;
  vHeight = aHeight;
  vFace = vec4(aFace.xy, aFace.z * step(0.02, aNormal.z), aFace.w);
  vSheet = aSheet;

  float w = 1.0 - p.z * uNear;
  gl_Position = vec4((p.xy - uView.xy) / uView.z, -p.z * 0.5 * w, w);
}`;

const FRAG = `#version 300 es
precision highp float;
in vec3 vObj, vBary, vEdge, vHeight, vShade;
in vec4 vFace;
in vec3 vSheet;
in vec2 vLight;
in vec3 vPos, vNorm;

uniform sampler2D uGrain;
uniform sampler2D uLie;
uniform vec3 uLamp;
uniform vec4 uLight;
uniform highp sampler2DShadow uShade;
uniform vec3 uRamp[4];
uniform vec3 uPale[4];
uniform vec3 uCard[4];
uniform vec3 uOrange[4];
uniform vec3 uInk;
uniform vec4 uEye;
uniform vec2 uReach;
uniform vec4 uEyeAt;
uniform vec2 uMood;
uniform vec2 uScrunch;
uniform float uEyeScale, uSeen;
uniform float uFlat;
uniform float uFade;
uniform float uSticker;
uniform float uPrint;
uniform vec4 uTone;
uniform vec4 uPaper;
uniform vec4 uFolds;
uniform vec2 uDrawn;
uniform vec4 uWrinkle;
uniform float uCrimp;
out vec4 outColor;

const vec3 FILL = normalize(vec3(0.62, 0.10, 0.60));

vec3 ramp(vec3 r[4], float t){
  vec3 c = mix(r[0], r[1], clamp(t / 0.33, 0.0, 1.0));
  c = mix(c, r[2], clamp((t - 0.33) / 0.31, 0.0, 1.0));
  return mix(c, r[3], clamp((t - 0.64) / 0.36, 0.0, 1.0));
}

float line(float d, float w, float f){
  return clamp((d + w) / f + 0.5, 0.0, 1.0) - clamp((d - w) / f + 0.5, 0.0, 1.0);
}

float oneEye(vec2 q, bool left){
  float side = left ? -1.0 : 1.0;
  vec2 e = vec2(q.x * side, q.y) - uEyeAt.xy;
  e -= vec2(uEye.x * uReach.x * side, uEye.y * uReach.y);
  float R = uEyeAt.z * uEyeScale;
  float mood = left ? uMood.x : uMood.y;
  float sc = left ? uScrunch.x : uScrunch.y;
  float am = abs(mood);
  float shut = max(am, sc);
  float open = left ? uEye.z : uEye.w;
  float tall = uEyeAt.w * max(open * (1.0 - shut), 0.08);
  float ball = (length(e / vec2(1.0, tall)) - R) * min(tall, 1.0);
  float squint = smoothstep(0.95, 0.75, open * (1.0 - shut));
  if(squint > 0.0){
    vec2 half_ = vec2(R, R * tall);
    float round_ = min(half_.x, half_.y);
    vec2 d = abs(e) - half_ + round_;
    float bar = length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - round_;
    ball = mix(ball, bar, squint);
  }
  if(shut <= 0.35) return ball;
  float line;
  if(sc > am){
    vec2 c = vec2(e.x, abs(e.y));
    vec2 a = vec2(-0.62 * R, 0.0), b = vec2(0.66 * R, 0.7 * R);
    vec2 pa = c - a, ba = b - a;
    float along = dot(pa, ba) / length(ba);
    line = length(pa - ba * clamp(along / length(ba), 0.0, 1.0)) - R * 0.3 * smoothstep(0.35, 1.0, sc);
    line = max(line, along - length(ba));
  } else {
    vec2 t = vec2(e.x, e.y * sign(mood) + R * 0.45);
    line = abs(length(t) - R * 1.05) - R * 0.36 * smoothstep(0.35, 1.0, am);
    line = max(line, -t.y + R * 0.3);
  }
  return shut > 0.7 ? line : min(ball, line);
}

float eye(vec2 q){
  return min(oneEye(q, true), oneEye(q, false));
}

void main(){
  bool plain = uFlat > 0.5;
  bool orange = vSheet.z > 14.0;
  bool card = !orange && vSheet.z > 10.5;
  bool ink = !orange && !card && vSheet.z > 7.0;
  bool pale = !orange && !card && !ink && vSheet.z > 3.0;
  float own = ink ? 0.0 : orange ? vSheet.z - 16.0 : card ? vSheet.z - 12.0 : pale ? vSheet.z - 5.0 : vSheet.z;

  float t = 0.64 + own, light = 0.4545, tooth = 0.0;

  if(!plain){
    vec2 at = vSheet.xy / uPaper.w;
    vec3 g1 = texture(uGrain, at).rgb;
    vec3 g2 = texture(uGrain, at * 2.63 + 0.37).rgb;
    tooth = (g1.r - 0.5) * 0.6 + (g2.r - 0.5) * 0.4;
    float mottle = g1.b - 0.5;

    float lit = 0.0;
    for(int i = 0; i < 2; i++) for(int j = 0; j < 2; j++)
      lit += texture(uShade, vec3(vShade.xy + (vec2(float(i), float(j)) - 0.5) * (2.2 / 384.0), vShade.z - 0.004));

    vec2 from = vLight;
    float waver = 0.0;
    if(uWrinkle.y + uWrinkle.z + uWrinkle.w > 0.0){
      vec2 on = vSheet.xy / uWrinkle.x;
      vec4 broad = texture(uLie, on) * 2.0 - 1.0;
      vec4 fine = texture(uLie, on * 2.3 + 0.31) * 2.0 - 1.0;
      vec3 n = normalize(vNorm);
      vec3 px = dFdx(vPos), py = dFdy(vPos);
      vec3 r1 = cross(py, n), r2 = cross(n, px);
      float det = dot(px, r1);
      vec2 sx = dFdx(vSheet.xy), sy = dFdy(vSheet.xy);
      float span = sx.x * sy.y - sx.y * sy.x;
      float per = abs(span) > 1e-12 ? 1.0 / span : 0.0;
      vec3 above = vBary * vHeight;
      vec3 ax = dFdx(above), ay = dFdy(above);
      vec2 pleats = vec2(0.0);
      for(int i = 0; i < 3; i++){
        vec2 beside = vec2(ay[i] * sx.x - ax[i] * sy.x, ay[i] * sx.y - ax[i] * sy.y) * per;
        float along = dot(on, beside);
        float pinch = step(0.5, vEdge[i]) * exp(-above[i] / uCrimp);
        float rise = texture(uLie, vec2(along * 1.4 + float(i) * 0.37, above[i] * 1.2 + 0.11)).b * 2.0 - 1.0;
        pleats += beside * rise * pinch;
        waver += rise * pinch * uWrinkle.w;
      }
      vec2 slope = broad.rg * uWrinkle.y + fine.ba * uWrinkle.z + pleats * uWrinkle.w;
      if(abs(det) > 0.0){
        n = normalize(abs(det) * n - sign(det) * (slope.x * (sx.x * r1 + sy.x * r2) + slope.y * (sx.y * r1 + sy.y * r2)));
        from = vec2(uLight.x * max(dot(n, uLamp), 0.0), uLight.y + uLight.z * (0.5 + 0.5 * n.y) + uLight.w * max(dot(n, FILL), 0.0));
      }
    }
    light = from.x * mix(1.0 - uTone.x, 1.0, lit * 0.25) + from.y;

    t = light + (vFace.x - 0.5) * uPaper.x + own;
    float turn = vFace.y * 6.2832;
    t += dot(vObj, vec3(cos(turn), sin(turn), cos(turn * 1.7))) * uPaper.y;
    t += vObj.y * 0.05;
    t *= mix(1.0 - uTone.y, 1.0, vFace.w);

    vec3 d = vBary * vHeight + waver * 0.006;
    vec3 f = max(fwidth(d), vec3(1e-5));
    float seam = 0.0, fold = 0.0, valley = 0.0, lip = 0.0;
    for(int i = 0; i < 3; i++){
      float kind = vEdge[i];
      if(kind > 2.5){
        valley = max(valley, 1.0 - smoothstep(0.0, 0.07, d[i]));
        seam = max(seam, line(d[i], 0.0030 * uDrawn.x, f[i]));
      } else if(kind > 1.5){
        float w = 0.0034 * uDrawn.x * (0.55 + 0.9 * g1.b);
        seam = max(seam, line(d[i], w, f[i]));
        lip = max(lip, line(d[i] - 0.012, 0.006, f[i] * 1.5));
      } else if(kind > 0.5){
        fold = max(fold, line(d[i], 0.0032 * uDrawn.x, f[i]));
      }
    }
    t -= valley * uFolds.z;
    t += lip * uFolds.w;
    t += fold * uFolds.x;
    t -= seam * uFolds.y;

    t += (tooth * mix(0.15, 0.085, clamp(light, 0.0, 1.0)) + mottle * 0.055 + (g2.g - 0.5) * 0.05) * uPaper.z;
    if(!gl_FrontFacing) t *= 0.72;
    t = 0.64 + (t - 0.64) * uTone.z;
  }

  vec3 col = ink ? uInk * (plain ? 1.0 : 0.62 + 0.62 * t) : orange ? ramp(uOrange, t) : card ? ramp(uCard, t) : pale ? ramp(uPale, t) : ramp(uRamp, t);
  col = mix(vec3(dot(col, vec3(0.2126, 0.7152, 0.0722))), col, uTone.w);

  if(uSticker > 0.5){
    float de = eye(vObj.xy);
    float aa = max(fwidth(de), 1e-5);
    float a = (1.0 - smoothstep(-aa, aa, de)) * uSeen;
    float under = eye(vObj.xy + vec2(-0.007, 0.010));
    float sh = uDrawn.y * (1.0 - smoothstep(-aa, aa * 1.5 + 0.006, under)) * uSeen * (1.0 - uFlat);
    float alpha = a + (1.0 - a) * sh;
    if(alpha < 0.002) discard;
    vec3 dot_ = (pale ? vec3(0.106) : uInk) * (0.90 + 0.22 * light) + tooth * 0.05;
    outColor = vec4(dot_ * a, alpha) * uFade;
    return;
  }

  if(vFace.z > 0.5 && uPrint > 0.5){
    float de = eye(vObj.xy);
    float aa = max(fwidth(de), 1e-5);
    float under = eye(vObj.xy + vec2(-0.007, 0.010));
    col *= 1.0 - uDrawn.y * (1.0 - smoothstep(-aa, aa * 1.5 + 0.006, under)) * uSeen * (1.0 - uFlat);
    vec3 eyeInk = pale ? vec3(0.106) : uInk;
    if(card) eyeInk = uCard[2].r < 0.5 ? uPale[3] : vec3(0.106);
    vec3 dot_ = eyeInk * (0.90 + 0.22 * light) + tooth * 0.05;
    col = mix(col, dot_, (1.0 - smoothstep(-aa, aa, de)) * uSeen);
  }
  outColor = vec4(col * uFade, uFade);
}`;

const SHADOW_VERT = `#version 300 es
void main(){
  vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  gl_Position = vec4(p, 0.0, 1.0);
}`;

const SHADOW_FRAG = `#version 300 es
precision highp float;
uniform vec2 uRes;
uniform vec3 uView;
uniform vec4 uShadow;
uniform float uSpill;
out vec4 outColor;
void main(){
  vec2 at = gl_FragCoord.xy / uRes * 2.0 - 1.0;
  vec2 p = at * uView.z + uView.xy;
  vec2 d = p - uShadow.xy;
  vec2 a = d / vec2(uShadow.z * 0.92, uShadow.z * 0.16);
  vec2 b = (d - vec2(uShadow.z * uSpill, -0.012)) / vec2(uShadow.z * 1.25, uShadow.z * 0.26);
  float s = (exp(-dot(a, a) * 1.5) * 0.30 + exp(-dot(b, b) * 1.3) * 0.16) * uShadow.w;
  s *= 1.0 - smoothstep(0.62, 0.98, abs(at.x));
  outColor = vec4(vec3(0.05, 0.05, 0.09) * s, s);
}`;

const REST = { breath: 0, bob: 0, shake: 0, squash: 0, tilt: 0, turn: 0, swing: 0, lift: 0, nod: 0, eyeX: 0, eyeY: 0, openL: 1, openR: 1, mood: 0, moodL: 0, moodR: 0, scrunchL: 0, scrunchR: 0, eyeScale: 1, follow: 1, reach: 0 };
const within = (v) => Math.max(0, Math.min(1, v));

function clouds(rand, cells) {
  const grid = Float32Array.from({ length: cells * cells }, () => rand());
  const g = (x, y) => grid[((y + cells) % cells) * cells + ((x + cells) % cells)];
  return (u, v) => {
    const fx = u * cells, fy = v * cells;
    const ix = Math.floor(fx), iy = Math.floor(fy);
    let ux = fx - ix, uy = fy - iy;
    ux = ux * ux * (3 - 2 * ux);
    uy = uy * uy * (3 - 2 * uy);
    return (g(ix, iy) * (1 - ux) + g(ix + 1, iy) * ux) * (1 - uy) + (g(ix, iy + 1) * (1 - ux) + g(ix + 1, iy + 1) * ux) * uy;
  };
}

function reachOf([x, y, size, tall], parts) {
  const discs = parts.filter((part) => part.face && part.pale).map((part) => {
    const c = part.v.reduce((a, p) => [a[0] + p[0] / part.v.length, a[1] + p[1] / part.v.length], [0, 0]);
    return { c, r: Math.max(...part.v.map((p) => Math.hypot(p[0] - c[0], p[1] - c[1]))) * 0.88 };
  });
  const disc = discs.sort((a, b) => Math.hypot(a.c[0] - x, a.c[1] - y) - Math.hypot(b.c[0] - x, b.c[1] - y))[0];
  if (!disc || Math.hypot(disc.c[0] - x, disc.c[1] - y) > disc.r) return [0.045, 0.036];
  const room = disc.r - Math.hypot(disc.c[0] - x, disc.c[1] - y);
  return [Math.max(0.03, (room - size * 1.1) * 0.9), Math.max(0.026, (room - size * tall * 1.1) * 0.9)];
}

function planesOf(parts) {
  const out = [];
  for (const { v, f } of parts) {
    for (const [a, b, c] of f) {
      const u = [v[b][0] - v[a][0], v[b][1] - v[a][1], v[b][2] - v[a][2]];
      const w = [v[c][0] - v[a][0], v[c][1] - v[a][1], v[c][2] - v[a][2]];
      const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
      const l = Math.hypot(...n);
      if (l > 1e-6) out.push({ n: n.map((x) => x / l), o: v[a] });
    }
  }
  return out;
}

export function createRenderer(gl, glCanvas) {
  let prog = null, shadowProg = null;
  let uni = {}, shadowUni = {};
  let lampView = null, lampDepth = null;
  let lie = null;
  const folded = new Map();

  function program(vert, frag) {
    const compile = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    };
    const p = gl.createProgram();
    gl.attachShader(p, compile(gl.VERTEX_SHADER, vert));
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, frag));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const at = {};
    for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) {
      const name = gl.getActiveUniform(p, i).name.replace('[0]', '');
      at[name] = gl.getUniformLocation(p, name);
    }
    return [p, at];
  }

  function grain() {
    const S = 256;
    const rand = seeded('grain');
    const noise = Float32Array.from({ length: S * S }, () => rand());
    const at = (a, x, y) => a[((y + S) % S) * S + ((x + S) % S)];
    const fibre = new Float32Array(S * S);
    for (let i = 0; i < 1500; i++) {
      let x = rand() * S, y = rand() * S;
      const a = rand() * Math.PI * 2, bend = (rand() - 0.5) * 0.25, ink = (rand() - 0.5) * 2;
      let dx = Math.cos(a), dy = Math.sin(a);
      for (let s = 0, n = 5 + rand() * 22; s < n; s++) {
        fibre[(((y | 0) + S) % S) * S + (((x | 0) + S) % S)] += ink;
        [dx, dy] = [dx * Math.cos(bend) - dy * Math.sin(bend), dx * Math.sin(bend) + dy * Math.cos(bend)];
        x += dx;
        y += dy;
      }
    }
    const cloud = (cells) => {
      const n = clouds(rand, cells);
      return (x, y) => n(x / S, y / S);
    };
    const slow = cloud(6), mid = cloud(17);
    const px = new Uint8Array(S * S * 4);
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const tooth = at(noise, x, y) * 0.62 + (at(noise, x + 1, y) + at(noise, x - 1, y) + at(noise, x, y + 1) + at(noise, x, y - 1)) * 0.095;
        const strand = 0.5 + Math.max(-0.5, Math.min(0.5, at(fibre, x, y) * 0.32));
        const i = (y * S + x) * 4;
        px[i] = Math.round(Math.max(0, Math.min(1, 0.5 + (tooth - 0.5) * 1.25 + (strand - 0.5) * 0.5)) * 255);
        px[i + 1] = Math.round(strand * 255);
        px[i + 2] = Math.round((slow(x, y) * 0.62 + mid(x, y) * 0.38) * 255);
        px[i + 3] = 255;
      }
    }
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, S, S, 0, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return tex;
  }

  function wrinkles() {
    if (lie) return;
    const S = 512;
    const rand = seeded('wrinkles');
    const at = (x, y) => ((y + S) % S) * S + ((x + S) % S);
    const bow = new Float32Array(S * S), crease = new Float32Array(S * S), crumple = new Float32Array(S * S);
    const slow = clouds(rand, 2), mid = clouds(rand, 5), tight = clouds(rand, 21), tighter = clouds(rand, 46);
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const u = x / S, v = y / S;
        bow[y * S + x] = slow(u, v) / 2 + mid(u, v) / 9;
        crumple[y * S + x] = (1 - Math.abs(2 * tight(u, v) - 1)) / 21 + (1 - Math.abs(2 * tighter(u, v) - 1)) / 80;
      }
    }
    for (let k = 0; k < 46; k++) {
      const cx = Math.floor(rand() * S), cy = Math.floor(rand() * S);
      const a = rand() * Math.PI, half = 0.07 + rand() * 0.2, wide = 0.025 + rand() * 0.06, up = (rand() < 0.5 ? -1 : 1) * (0.5 + rand() * 0.5);
      const dx = Math.cos(a), dy = Math.sin(a);
      const reach = Math.ceil((half + wide) * S);
      for (let j = -reach; j <= reach; j++) {
        for (let i = -reach; i <= reach; i++) {
          const across = Math.abs((-i * dy + j * dx) / S) / wide;
          const along = Math.abs((i * dx + j * dy) / S) / half;
          if (across >= 1 || along >= 1) continue;
          crease[at(cx + i, cy + j)] += up * wide * (1 - across) ** 2 * (1 - along * along) ** 2;
        }
      }
    }
    const slopes = (h) => {
      const gx = new Float32Array(S * S), gy = new Float32Array(S * S);
      let sum = 0;
      for (let y = 0; y < S; y++) {
        for (let x = 0; x < S; x++) {
          const i = y * S + x;
          gx[i] = h[at(x + 1, y)] - h[at(x - 1, y)];
          gy[i] = h[at(x, y + 1)] - h[at(x, y - 1)];
          sum += gx[i] * gx[i] + gy[i] * gy[i];
        }
      }
      const even = 1 / Math.sqrt(sum / (S * S) || 1);
      return [gx.map((g) => g * even), gy.map((g) => g * even)];
    };
    const [bx, by] = slopes(bow), [kx, ky] = slopes(crease), [fx, fy] = slopes(crumple);
    const byte = (g) => Math.round(Math.max(0, Math.min(1, 0.5 + g / 8)) * 255);
    const px = new Uint8Array(S * S * 4);
    for (let i = 0; i < S * S; i++) {
      px[i * 4] = byte(bx[i] * 0.45 + kx[i] * 0.9);
      px[i * 4 + 1] = byte(by[i] * 0.45 + ky[i] * 0.9);
      px[i * 4 + 2] = byte(fx[i]);
      px[i * 4 + 3] = byte(fy[i]);
    }
    gl.activeTexture(gl.TEXTURE2);
    lie = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, lie);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, S, S, 0, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.activeTexture(gl.TEXTURE0);
  }

  function upload(mesh, data, usage) {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, usage);
    const bytes = mesh.stride * 4;
    let offset = 0;
    [3, 3, 3, 3, 3, 4, 4, 3].forEach((n, slot) => {
      gl.enableVertexAttribArray(slot);
      gl.vertexAttribPointer(slot, n, gl.FLOAT, false, bytes, offset);
      offset += n * 4;
    });
    return { vao, buffer };
  }

  function stickersOf([, , size], parts, stride, openFace) {
    const whites = parts.filter((part) => part.face && part.pale);
    if (!whites.length) return null;
    const data = [];
    for (const { v, f } of whites) {
      const planes = f.map(([a, b, c]) => {
        const u = [v[b][0] - v[a][0], v[b][1] - v[a][1], v[b][2] - v[a][2]];
        const w = [v[c][0] - v[a][0], v[c][1] - v[a][1], v[c][2] - v[a][2]];
        const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
        const l = Math.hypot(...n);
        return { n: n.map((x) => x / l), o: v[a] };
      });
      const front = planes.sort((a, b) => b.n[2] - a.n[2])[0];
      if (!front || front.n[2] < 0.2) continue;
      const c = v.reduce((a, p) => [a[0] + p[0] / v.length, a[1] + p[1] / v.length, a[2] + p[2] / v.length], [0, 0, 0]);
      const r = Math.max(...v.map((p) => Math.hypot(p[0] - c[0], p[1] - c[1]))) + size * 3;
      const lift = openFace ? 0 : 0.008;
      const on = (x, y) => [x, y, front.o[2] - (front.n[0] * (x - front.o[0]) + front.n[1] * (y - front.o[1])) / front.n[2] + lift];
      const q = [on(c[0] - r, c[1] - r), on(c[0] + r, c[1] - r), on(c[0] + r, c[1] + r), on(c[0] - r, c[1] + r)];
      for (const [a, b, d] of [[0, 1, 2], [0, 2, 3]]) {
        for (const p of [q[a], q[b], q[d]]) {
          data.push(...p, ...front.n, ...c, 0, 0, 0, 1, 1, 1, 0, 0, 0, 0, 0, 0, 1, 1, p[0], p[1], openFace ? 0 : 5);
        }
      }
    }
    if (!data.length) return null;
    const { vao } = upload({ stride }, new Float32Array(data), gl.STATIC_DRAW);
    return { vao, count: data.length / stride };
  }

  function fold(id, spec) {
    if (folded.has(spec)) return folded.get(spec);
    const made = spec.parts();
    const mesh = build(spec.openFace ? made.filter((part) => !part.face) : made, id, FLOOR);
    const { vao } = upload(mesh, mesh.data, gl.STATIC_DRAW);
    const model = {
      vao,
      mesh,
      count: mesh.count,
      eye: spec.eye,
      reach: reachOf(spec.eye, made),
      shadow: mesh.shadow,
      faces: mesh.faces,
      black: spec.black === true,
      lift: spec.lift ?? 0,
      stickers: stickersOf(spec.eye, made, mesh.stride, spec.openFace),
      eyePlanes: planesOf(made.filter((part) => part.face)),
    };
    folded.set(spec, model);
    return model;
  }

  function unfolded(model, t, how) {
    if (!model.moving) {
      const data = model.mesh.data.slice();
      model.moving = { data, ...upload(model.mesh, data, gl.DYNAMIC_DRAW) };
    }
    const { data, buffer, vao } = model.moving;
    if (how === 'build') model.mesh.rise(t, data);
    else model.mesh.fold(t, data);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
    return vao;
  }

  [prog, uni] = program(VERT, FRAG);
  [shadowProg, shadowUni] = program(SHADOW_VERT, SHADOW_FRAG);
  grain();
  gl.activeTexture(gl.TEXTURE1);
  lampDepth = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, lampDepth);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, LAMP, LAMP);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
  lampView = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, lampView);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, lampDepth, 0);
  gl.drawBuffers([gl.NONE]);
  gl.readBuffer(gl.NONE);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.activeTexture(gl.TEXTURE0);
  gl.useProgram(prog);
  gl.uniform1i(uni.uGrain, 0);
  gl.uniform1i(uni.uShade, 1);
  gl.uniform1i(uni.uLie, 2);
  gl.uniform3fv(uni.uPale, roles('chalk').ramp.flatMap(rgb));
  gl.uniform3fv(uni.uOrange, ORANGE.ramp.flatMap(rgb));
  gl.enable(gl.DEPTH_TEST);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  function draw(ctx, px, layers, sheet, pose, opts, eyes = 1, size = 0, style = STYLE, flat = false) {
    if (!ctx) return;
    const p = pose || REST;
    const { light, paper, folds, eyes: eye, ground, camera, wrinkles: wrinkle } = style;
    const large = flat ? 0 : within((size - wrinkle.fromSize) / Math.max(1, wrinkle.fromSize));
    const shows = large * large * (3 - 2 * large);
    if (shows > 0) wrinkles();
    const frame = opts.ground ? FRAME_GROUND : FRAME;
    const view = [frame[0], frame[1], frame[2] / Math.max(0.1, camera.zoom)];
    const unit = (frame[2] * 2) / 120;
    const isBitmap = typeof ctx.transferFromImageBitmap === 'function';
    if (isBitmap) px = glCanvas.width;
    gl.viewport(0, 0, px, px);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    if (opts.ground && !flat) {
      const lead = layers[layers.length - 1];
      const model = lead.model;
      const up = Math.max(0.35, 1 - p.bob / 14);
      gl.useProgram(shadowProg);
      gl.disable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.uniform2f(shadowUni.uRes, px, px);
      gl.uniform3fv(shadowUni.uView, view);
      gl.uniform4f(
        shadowUni.uShadow,
        model.shadow[0] + p.shake * unit,
        FLOOR - 0.035,
        Math.max(0.2, model.shadow[1]) * (0.8 + 0.2 * up) * (1 + 0.08 * p.squash) * ground.width,
        up * lead.grow * ground.shadow,
      );
      gl.uniform1f(shadowUni.uSpill, -0.32 * light.side);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.disable(gl.BLEND);
      gl.enable(gl.DEPTH_TEST);
    }

    gl.useProgram(prog);
    gl.uniform1f(uni.uFlat, flat ? 1 : 0);
    gl.uniform3fv(uni.uView, view);
    const tilt = (camera.tilt * Math.PI) / 180;
    gl.uniformMatrix3fv(uni.uCam, false, [1, 0, 0, 0, Math.cos(tilt), Math.sin(tilt), 0, -Math.sin(tilt), Math.cos(tilt)]);
    gl.uniform1f(uni.uNear, camera.perspective);
    const far = Math.hypot(light.side, light.height, 0.52);
    gl.uniform3f(uni.uLamp, light.side / far, light.height / far, 0.52 / far);
    gl.uniform4f(uni.uLight, light.lamp, light.room, light.sky, light.fill);
    gl.uniform4f(uni.uTone, light.shadows, light.creases, paper.contrast, paper.saturation);
    gl.uniform4f(uni.uPaper, paper.variation, paper.drift, paper.grain, Math.max(0.05, paper.grainSize));
    gl.uniform4f(uni.uFolds, folds.foldLines, folds.seams, folds.valleys, folds.edgeLift);
    gl.uniform2f(uni.uDrawn, folds.lineWidth, eye.shadow);
    gl.uniform4f(uni.uWrinkle, Math.max(0.05, wrinkle.size), wrinkle.amount * shows, wrinkle.crumple * shows, wrinkle.crimp * shows);
    gl.uniform1f(uni.uCrimp, Math.max(0.002, wrinkle.crimpReach));
    gl.uniform3fv(uni.uRamp, sheet.subarray(0, 12));
    gl.uniform3fv(uni.uInk, sheet.subarray(12, 15));

    const follow = p.follow ?? 1;
    const pitch = p.nod * 0.4 + p.eyeY * 0.16 * follow;
    const yaw = p.eyeX * 0.32 * follow + ((p.turn ?? 0) * Math.PI) / 180;
    const roll = (-p.tilt * Math.PI) / 180;
    const cx = Math.cos(pitch), sx = Math.sin(pitch);
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const cz = Math.cos(roll), sz = Math.sin(roll);
    const rot = [
      cz * cy - sz * sx * sy, sz * cy + cz * sx * sy, -cx * sy,
      -sz * cx, cz * cx, sx,
      cz * sy + sz * sx * cy, sz * sy - cz * sx * cy, cx * cy,
    ];
    gl.uniformMatrix3fv(uni.uRot, false, rot);
    const facing = (n) => rot[2] * n[0] + rot[5] * n[1] + rot[8] * n[2];
    const sq = p.squash;
    gl.uniform2f(uni.uOffset, p.shake * unit, p.bob * unit - p.nod * 0.012);
    gl.uniform2f(uni.uScale, (1 - 0.007 * p.breath) * (1 + 0.08 * sq), (1 + 0.014 * p.breath) * (1 - 0.1 * sq));
    gl.uniform4f(uni.uEye, p.eyeX, -p.eyeY, p.openL, p.openR);
    gl.uniform2f(uni.uMood, p.moodL ?? p.mood, p.moodR ?? p.mood);
    gl.uniform2f(uni.uScrunch, p.scrunchL ?? 0, p.scrunchR ?? 0);
    gl.uniform1f(uni.uEyeScale, p.eyeScale * eyes * eye.size);
    const RAD = Math.PI / 180;
    gl.uniform2f(uni.uSway, p.swing * RAD, Math.max(-0.3, Math.min(0.3, 1.1 * p.lift * RAD)));
    gl.uniform1f(uni.uFloor, FLOOR);
    gl.uniform1f(uni.uPivot, -0.22);
    const vaos = layers.map(({ model, fold: f, how }) => (f !== undefined && f < 1 ? unfolded(model, f, how) : model.vao));

    for (const pass of flat ? [0] : [1, 0]) {
      gl.uniform1i(uni.uPass, pass);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, pass ? null : lampDepth);
      gl.activeTexture(gl.TEXTURE0);
      if (pass) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, lampView);
        gl.viewport(0, 0, LAMP, LAMP);
        gl.clear(gl.DEPTH_BUFFER_BIT);
      } else {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, px, px);
      }
      for (const [i, { model, grow, seen = 1, fade = 1 }] of layers.entries()) {
        if (grow <= 0 || fade <= 0) continue;
        if (pass && fade < 1) continue;
        if (fade < 1) gl.enable(gl.BLEND);
        gl.uniform1f(uni.uFade, fade);
        gl.uniform3f(uni.uView, view[0], view[1] - (opts.ground ? 0 : model.lift), view[2]);
        gl.bindVertexArray(vaos[i]);
        gl.uniform4f(uni.uEyeAt, model.eye[0] * eye.spacing, model.eye[1] + eye.height, model.eye[2], model.eye[3]);
        const k = p.reach ?? 0;
        gl.uniform2f(uni.uReach, 0.03 + (model.reach[0] - 0.03) * k, 0.026 + (model.reach[1] - 0.026) * k);
        gl.uniform1f(uni.uGrow, grow);
        gl.uniform1f(uni.uSeen, Math.max(0, grow * 3 - 2) * seen);
        gl.uniform3fv(uni.uCard, model.black ? BLACK : sheet.subarray(15, 27));
        gl.uniform1f(uni.uPrint, model.stickers ? 0 : 1);
        gl.drawArrays(gl.TRIANGLES, 0, model.count);
        gl.disable(gl.BLEND);
        if (!pass && model.stickers && seen > 0 && grow * 3 - 2 > 0) {
          gl.uniform1f(uni.uSticker, 1);
          gl.enable(gl.BLEND);
          gl.depthMask(false);
          const front = Math.max(...(model.eyePlanes || []).map((pl) => facing(pl.n)), -1) > 0.2;
          if (front) gl.disable(gl.DEPTH_TEST);
          gl.bindVertexArray(model.stickers.vao);
          gl.drawArrays(gl.TRIANGLES, 0, model.stickers.count);
          if (front) gl.enable(gl.DEPTH_TEST);
          gl.depthMask(true);
          gl.disable(gl.BLEND);
          gl.uniform1f(uni.uSticker, 0);
        }
      }
    }

    if (isBitmap) {
      ctx.transferFromImageBitmap(glCanvas.transferToImageBitmap());
    } else {
      if (ctx.canvas.width !== px || ctx.canvas.height !== px) {
        ctx.canvas.width = ctx.canvas.height = px;
      } else {
        ctx.clearRect(0, 0, px, px);
      }
      ctx.drawImage(glCanvas, 0, glCanvas.height - px, px, px, 0, 0, px, px);
    }
  }

  function modelFor(id, dark, models = MODELS) {
    const key = Object.hasOwn(models, id) ? id : Object.keys(models)[0];
    return fold(key, (dark && models[key].dark) || models[key]);
  }

  function hasModel(id, dark, models = MODELS) {
    const key = Object.hasOwn(models, id) ? id : Object.keys(models)[0];
    return folded.has((dark && models[key].dark) || models[key]);
  }

  return {
    draw,
    fold,
    modelFor,
    hasModel,
    clearModels() {
      folded.clear();
    },
  };
}
