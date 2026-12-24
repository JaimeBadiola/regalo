// The ocean, the breaking wave, its whitewater, the board's wake and the spray.
import * as THREE from '../vendor/three.module.min.js';
import { SUN, COLORS, landHeight, shoreZ, noise, smooth, lerp } from './common.js';

// ---------------------------------------------------------------------------------------------
// Wave shape. The wave is a fixed shape in its own frame: p = metres ahead of the curl (+x), z measured from the
// crest line (+z towards the beach). It is a set of cross-sections interpolated along p. Every cross-section has the
// same six stretches, and the profile coordinate k counts them:
//   -2..-1 flat water, -1..0 flat water up to the trough, 0..1 rideable face, 1..2 underside of the thrown lip,
//   2..3 top of the lip back to the crest, 3..4 back of the wave.
// ---------------------------------------------------------------------------------------------

const P_MIN = -75, P_MAX = 110, Z_FRONT = 18, Z_BACK = -30;
const SPANS = [3, 5, 9, 5, 5, 9];               // control-point intervals in each stretch
const COLS = SPANS.reduce((a, b) => a + b) + 3; // control points, with one extra at each end
const START = SPANS.map((_, i) => SPANS.slice(0, i).reduce((a, b) => a + b, 0));

// [p, face (trough to lip base), underside (to the lip tip), top (tip to crest)], points are [z, y]
const SECTIONS = [
  [-75, [[3, 0], [1.6, 0], [0.4, 0]], [[0.8, 0], [2, 0]], [[1, 0], [0, 0]]],
  [-48, [[3.4, -0.05], [2.2, -0.05], [1.4, 0]], [[2.8, 0], [5.6, -0.15]], [[5.75, 0.3], [5.1, 0.78], [3, 1], [0, 0.98]]],
  [-28, [[3.4, -0.06], [2.2, -0.06], [1.4, 0.1]], [[2.8, 0.2], [5.7, -0.25]], [[6, 0.4], [5.6, 1.05], [4.6, 1.5], [2.8, 1.7], [0, 1.62]]],
  [-13, [[3.4, -0.08], [2, -0.08], [1.2, 0.3], [1.4, 0.7]], [[2.6, 0.7], [4.4, 0.4], [5.65, -0.28]], [[5.95, 0.4], [5.55, 1.1], [4.5, 1.6], [2.8, 1.8], [0, 1.72]]],
  [-6, [[3.4, -0.4], [1.8, -0.25], [0.7, 0.35], [0.5, 1]], [[1.6, 1.4], [3.4, 0.9], [4.9, -0.3]], [[5.15, 0.35], [4.6, 1.1], [3.0, 1.72], [0, 1.88]]],
  [-2.5, [[3.5, -0.45], [1.9, -0.28], [0.6, 0.3], [0.05, 1.1], [0.2, 1.75]], [[1.2, 2.05], [2.7, 1.55], [3.8, 0.5], [4.1, -0.35]], [[4.4, 0.35], [4.0, 1.25], [2.7, 2.1], [1.3, 2.45], [-0.1, 2.45]]],
  [0, [[3.7, -0.46], [2.1, -0.3], [0.75, 0.22], [-0.02, 1.05], [0.02, 1.85], [0.14, 2.12]], [[0.46, 2.34], [1.2, 2.42], [2.3, 1.95], [3.05, 1.05], [3.42, -0.3]], [[3.68, 0.35], [3.3, 1.35], [2.5, 2.2], [1.35, 2.75], [-0.25, 2.76]]],
  [0.75, [[3.9, -0.45], [2.3, -0.3], [0.9, 0.22], [0.1, 1.05], [0.08, 1.85], [0.18, 2.14]], [[0.46, 2.36], [1.1, 2.46], [2.05, 2.08], [2.95, 0.9]], [[3.02, 1.35], [2.35, 2.25], [1.3, 2.78], [-0.3, 2.8]]],
  [1.55, [[4.05, -0.44], [2.45, -0.29], [1.05, 0.23], [0.25, 1.03], [0.12, 1.82], [0.19, 2.14]], [[0.42, 2.38], [0.95, 2.5], [2.2, 1.95]], [[2.1, 2.28], [1.2, 2.74], [0.5, 2.86], [-0.33, 2.8]]],
  [2.6, [[4.2, -0.43], [2.6, -0.27], [1.22, 0.26], [0.42, 1.05], [0.18, 1.8], [0.21, 2.15]], [[0.38, 2.38], [0.75, 2.52], [1.35, 2.46]], [[1.15, 2.7], [0.5, 2.8], [-0.36, 2.77]]],
  [4.8, [[4.35, -0.41], [2.75, -0.23], [1.42, 0.32], [0.6, 1.1], [0.28, 1.82], [0.25, 2.2]], [[0.29, 2.4], [0.46, 2.53], [0.72, 2.6]], [[0.5, 2.7], [0.1, 2.75], [-0.42, 2.72]]],
  [10, [[4.55, -0.37], [2.95, -0.15], [1.68, 0.4], [0.86, 1.15], [0.45, 1.84], [0.28, 2.3]], [[0.26, 2.44], [0.26, 2.54]], [[0.1, 2.6], [-0.15, 2.63], [-0.5, 2.62]]],
  [18, [[4.8, -0.32], [3.2, -0.07], [1.9, 0.5], [1.03, 1.24], [0.54, 1.88], [0.24, 2.27]], [[0.14, 2.37], [0.03, 2.45]], [[-0.13, 2.5], [-0.34, 2.53], [-0.6, 2.53]]],
  [32, [[5.15, -0.24], [3.5, 0], [2.15, 0.56], [1.1, 1.27], [0.3, 1.82]], [[0.12, 1.92], [-0.06, 2.0]], [[-0.26, 2.06], [-0.48, 2.1], [-0.75, 2.1]]],
  [60, [[5.6, -0.12], [4, 0.05], [2.4, 0.42], [1.1, 0.86], [0, 1.18]], [[-0.2, 1.22], [-0.45, 1.26]], [[-0.65, 1.28], [-0.85, 1.3], [-1.1, 1.3]]],
  [P_MAX, [[5.6, 0], [4, 0], [2.4, 0], [1.1, 0], [0, 0]], [[-0.2, 0], [-0.45, 0]], [[-0.65, 0], [-0.85, 0], [-1.1, 0]]],
];
const KEYS = SECTIONS.map(s => s[0]);
const BACK = [[0, 1], [1, 0.965], [2.5, 0.84], [4.5, 0.65], [7, 0.44], [10, 0.26], [14, 0.11], [19, 0.03], [24, 0]];

// Resamples a smooth curve through pts into n equal steps of arc length and appends them to out (first point excluded).
function resample(pts, n, out) {
  const curve = new THREE.CatmullRomCurve3(pts.map(([z, y]) => new THREE.Vector3(z, y, 0)), false, 'centripetal');
  curve.arcLengthDivisions = 300;
  for (const q of curve.getSpacedPoints(n).slice(1)) out.push([q.x, q.y]);
}

// Control points of each cross-section at three stages of growth: a rounded swell, a steep wall that has not started to
// pitch, and the breaking wave.
const SWELL = new Float32Array(KEYS.length * COLS * 2), WALL = new Float32Array(SWELL.length), FULL = new Float32Array(SWELL.length);
const PITCH = 10;                               // cross-sections closer to the curl than this one throw a lip
const envelope = p => smooth(P_MIN, -15, p) * smooth(P_MAX, 25, p);
SECTIONS.forEach(([p, face, under, top], row) => {
  const trough = face[0], crest = top[top.length - 1], base = face[face.length - 1], tip = under[under.length - 1];
  const full = [[Z_FRONT, 0]], flatEnd = trough[0] + 5.5;
  resample([[Z_FRONT, 0], [(Z_FRONT + flatEnd) / 2, 0], [flatEnd, 0]], SPANS[0], full);
  resample([[flatEnd, 0], [trough[0] + 3.4, trough[1] * 0.3], [trough[0] + 1.6, trough[1] * 0.82], trough], SPANS[1], full);
  resample(face, SPANS[2], full);
  resample([base, ...under], SPANS[3], full);
  resample([tip, ...top], SPANS[4], full);
  resample([...BACK.map(([d, h]) => [crest[0] - d, crest[1] * h]), [Z_BACK, 0]], SPANS[5], full);

  const height = 2.1 * envelope(p), swell = [];
  const stops = [Z_FRONT, 10.5, 5.5, -0.1, -0.5, -1, Z_BACK];
  SPANS.forEach((n, g) => { for (let i = g ? 1 : 0; i <= n; i++) swell.push(lerp(stops[g], stops[g + 1], i / n)); });
  const hump = z => z > -0.5 ? Math.exp(-(((z + 0.5) / 3.6) ** 2)) - 0.13 * Math.exp(-(((z - 7.5) / 2.6) ** 2)) : Math.exp(-(((z + 0.5) / 8) ** 2));

  const write = (net, pts) => {
    const last = pts.length - 1, mirror = (a, b) => [2 * a[0] - b[0], 2 * a[1] - b[1]];
    [mirror(pts[0], pts[1]), ...pts, mirror(pts[last], pts[last - 1])].forEach((q, i) => net.set(q, (row * COLS + i) * 2));
  };
  write(FULL, full);
  write(SWELL, swell.map(z => [z, z === Z_FRONT || z === Z_BACK ? 0 : height * hump(z)]));
});
KEYS.forEach((p, row) => {
  const from = Math.max(row, KEYS.indexOf(PITCH));
  for (let i = 0; i < COLS; i++) {
    WALL[(row * COLS + i) * 2] = FULL[(from * COLS + i) * 2];
    WALL[(row * COLS + i) * 2 + 1] = FULL[(from * COLS + i) * 2 + 1] * (p < PITCH ? envelope(p) : 1);
  }
});

// The spent part of the wave, behind the curl, has its own mix of the stages: there it is white water long before the
// wave reaches the rider's side with its full shape.
const SPENT_FROM = -2.5, SPENT_TO = -8;

// Result of evaluate(): z, y, then their derivatives along the profile and along p.
const E = new Float64Array(6);
const wp = new Float64Array(4), dp = new Float64Array(4), ws = new Float64Array(4), ds = new Float64Array(4);

// Weights (wp) and their derivatives (dp) of the four cross-sections around p; returns the second of them. Cubic Hermite
// with finite-difference tangents (zero at both ends).
function weigh(p) {
  let i = 0;
  while (i < KEYS.length - 2 && p > KEYS[i + 1]) i++;
  const h = KEYS[i + 1] - KEYS[i], t = (p - KEYS[i]) / h, t2 = t * t, t3 = t2 * t;
  const a = i > 0 ? h / (KEYS[i + 1] - KEYS[i - 1]) : 0, b = i < KEYS.length - 2 ? h / (KEYS[i + 2] - KEYS[i]) : 0;
  const h10 = t3 - 2 * t2 + t, h11 = t3 - t2, d10 = 3 * t2 - 4 * t + 1, d11 = 3 * t2 - 2 * t, h01 = 3 * t2 - 2 * t3, d01 = 6 * (t - t2);
  wp[0] = -h10 * a; wp[1] = 1 - h01 - h11 * b; wp[2] = h01 + h10 * a; wp[3] = h11 * b;
  dp[0] = -d10 * a / h; dp[1] = (-d01 - d11 * b) / h; dp[2] = (d01 + d10 * a) / h; dp[3] = d11 * b / h;
  return i;
}

// Point of the wave at (p, k). head and spent are the shares [swell, wall, full] in front of the curl and behind it.
function evaluate(p, k, head, spent) {
  p = Math.min(P_MAX, Math.max(P_MIN, p));
  const m = Math.min(1, Math.max(0, (p - SPENT_FROM) / (SPENT_TO - SPENT_FROM))), mix = m * m * (3 - 2 * m), dMix = 6 * m * (1 - m) / (SPENT_TO - SPENT_FROM);
  const swell = lerp(head[0], spent[0], mix), wall = lerp(head[1], spent[1], mix), full = lerp(head[2], spent[2], mix);
  const dSwell = (spent[0] - head[0]) * dMix, dWall = (spent[1] - head[1]) * dMix, dFull = (spent[2] - head[2]) * dMix;
  const i = weigh(p);
  // Uniform cubic B-spline along the profile.
  const g = Math.min(5, Math.max(0, Math.floor(k) + 2)), s = START[g] + (k + 2 - g) * SPANS[g];
  const j = Math.min(COLS - 4, Math.max(0, Math.floor(s))), f = s - j, f2 = f * f, f3 = f2 * f;
  ws[0] = (1 - f) ** 3 / 6; ws[1] = (3 * f3 - 6 * f2 + 4) / 6; ws[2] = (-3 * f3 + 3 * f2 + 3 * f + 1) / 6; ws[3] = f3 / 6;
  ds[0] = -((1 - f) ** 2) / 2; ds[1] = (3 * f2 - 4 * f) / 2; ds[2] = (-3 * f2 + 2 * f + 1) / 2; ds[3] = f2 / 2;
  E.fill(0);
  for (let r = 0; r < 4; r++) {
    const row = i + r - 1;
    if (row < 0 || row >= KEYS.length) continue;
    for (let c = 0; c < 4; c++) {
      const n = (row * COLS + j + c) * 2;
      const z = swell * SWELL[n] + wall * WALL[n] + full * FULL[n], y = swell * SWELL[n + 1] + wall * WALL[n + 1] + full * FULL[n + 1];
      E[0] += wp[r] * ws[c] * z; E[1] += wp[r] * ws[c] * y;
      E[2] += wp[r] * ds[c] * z; E[3] += wp[r] * ds[c] * y;
      E[4] += ws[c] * (dp[r] * z + wp[r] * (dSwell * SWELL[n] + dWall * WALL[n] + dFull * FULL[n]));
      E[5] += ws[c] * (dp[r] * y + wp[r] * (dSwell * SWELL[n + 1] + dWall * WALL[n + 1] + dFull * FULL[n + 1]));
    }
  }
}

// Cross-section at one p for height(): control points, and z at the knots between them.
const cutZ = new Float64Array(COLS), cutY = new Float64Array(COLS), knotZ = new Float64Array(COLS - 2), KNOTS = COLS - 2;
function cut(p, head, spent) {
  const i = weigh(p), m = smooth(SPENT_FROM, SPENT_TO, p);
  const swell = lerp(head[0], spent[0], m), wall = lerp(head[1], spent[1], m), full = lerp(head[2], spent[2], m);
  for (let c = 0; c < COLS; c++) {
    let z = 0, y = 0;
    for (let r = 0; r < 4; r++) {
      const row = i + r - 1, n = (row * COLS + c) * 2;
      if (row < 0 || row >= KEYS.length) continue;
      z += wp[r] * (swell * SWELL[n] + wall * WALL[n] + full * FULL[n]);
      y += wp[r] * (swell * SWELL[n + 1] + wall * WALL[n + 1] + full * FULL[n + 1]);
    }
    cutZ[c] = z; cutY[c] = y;
  }
  for (let j = 0; j < KNOTS; j++) knotZ[j] = (cutZ[j] + 4 * cutZ[j + 1] + cutZ[j + 2]) / 6;
}
const spline = (c, j, f) => ((1 - f) ** 3 * c[j] + (3 * f ** 3 - 6 * f * f + 4) * c[j + 1] + (-3 * f ** 3 + 3 * f * f + 3 * f + 1) * c[j + 2] + f ** 3 * c[j + 3]) / 6;
const slope = (c, j, f) => (-((1 - f) ** 2) * c[j] + (3 * f * f - 4 * f) * c[j + 1] + (-3 * f * f + 2 * f + 1) * c[j + 2] + f * f * c[j + 3]) / 2;

// Place (knot + fraction) on the cut between knots j and j + 1 where it has the given z.
function solve(j, z) {
  let f = Math.min(1, Math.max(0, (z - knotZ[j]) / (knotZ[j + 1] - knotZ[j] || -1)));
  for (let i = 0; i < 4; i++) f = Math.min(1, Math.max(0, f - (spline(cutZ, j, f) - z) / Math.min(-1e-3, slope(cutZ, j, f))));
  return j + f;
}
// The sheet that starts at the back of the wave ends at its nose, the front of the lip; the other one starts out in the
// flat water in front and runs into the wave. A wave without an overhang is all one sheet.
function backSheet(z, nose) {
  let j = KNOTS - 2;
  while (j > nose && knotZ[j] < z) j--;
  return solve(j, z);
}
function frontSheet(z) {
  let j = 0;
  while (j < KNOTS - 2 && knotZ[j + 1] > z) j++;
  return solve(j, z);
}

const STAGES = [['Swell', [1, 0, 0]], ['Wall', [0, 1, 0]], ['Full', [0, 0, 1]]];

// Grid over the wave with the columns at ps and the rows at ks. coordinate(p, j) is the third vertex coordinate; it is
// called after the point of the full shape has been evaluated into E.
function waveGrid(ps, ks, coordinate) {
  const NK = ks.length, count = ps.length * NK;
  const position = new Float32Array(count * 3), index = [];
  // Position and tangents (z, y pairs along the profile and along p) of the three stages
  const stages = STAGES.map(([name, share]) => ({ name, share, pos: new Float32Array(count * 2), tan: new Float32Array(count * 4) }));
  ps.forEach((p, i) => ks.forEach((k, j) => {
    const n = i * NK + j;
    for (const { share, pos, tan } of stages) {          // the last one, Full, stays in E
      evaluate(p, k, share, share);
      pos.set([E[0], E[1]], n * 2);
      tan.set([E[2], E[3], E[4], E[5]], n * 4);
    }
    position.set([p, k, coordinate(p, j)], n * 3);
    if (i && j) index.push(n - NK - 1, n - 1, n - NK, n - 1, n, n - NK);
  }));
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(position, 3));
  for (const { name, pos, tan } of stages) {
    geo.setAttribute('aPos' + name, new THREE.BufferAttribute(pos, 2));
    geo.setAttribute('aTan' + name, new THREE.BufferAttribute(tan, 4));
  }
  geo.setIndex(index);
  return geo;
}

// n columns from p0 to p1, dense around mid
function columns(p0, p1, n, mid, tight) {
  const v0 = Math.asinh((p0 - mid) / tight), v1 = Math.asinh((p1 - mid) / tight);
  return Array.from({ length: n }, (_, i) => i === 0 ? p0 : i === n - 1 ? p1 : mid + tight * Math.sinh(lerp(v0, v1, i / (n - 1))));
}

function waveGeometry() {
  const per = [1, 1, 2, 2, 2, 1], ks = [-2];
  SPANS.forEach((n, g) => { for (let i = 1; i <= n * per[g]; i++) ks.push(g - 2 + i / (n * per[g])); });
  let flow, crestFlow, crestZ, pz, py;
  return waveGrid(columns(P_MIN, P_MAX, 156, 2, 3.6), ks, (p, j) => {
    if (j === 0) { flow = Z_FRONT; pz = Z_FRONT; py = 0; }
    flow -= Math.hypot(E[0] - pz, E[1] - py);
    pz = E[0]; py = E[1];
    if (ks[j] === 3) { crestFlow = flow; crestZ = pz; }
    // Texture coordinate across the wave: arc length up to the crest, then eased back to plain z at the back edge.
    return ks[j] > 3 ? lerp(Z_BACK, crestFlow, (pz - Z_BACK) / (crestZ - Z_BACK)) : flow;
  });
}

// The tumbling foam that covers the front and the top of the spent wave. Third coordinate: metres along the profile from
// the foot; the first rows (negative) are a thin sheet of foam running ahead of it on the water.
function rollerGeometry() {
  const apron = [-2.4, -1.6, -0.9, -0.35], ks = apron.map(() => 2);
  for (let i = 0; i <= 32; i++) ks.push(2 + i / 32);
  for (let i = 1; i <= 7; i++) ks.push(3 + 0.035 * i);
  let s, pz, py;
  return waveGrid(columns(-64, SPENT_FROM, 270, -15, 11), ks, (p, j) => {
    if (j < apron.length) return apron[j];
    s = j === apron.length ? 0 : s + Math.hypot(E[0] - pz, E[1] - py);
    pz = E[0]; py = E[1];
    return s;
  });
}

function swashGeometry() {
  const rows = [-14, -10, -6, -2, 0.5, 3, 6, 8, 10, 13], position = [], uv = [], index = [];
  columns(-1230, 780, 170, -236, 40).forEach((x, i) => rows.forEach((d, j) => {
    const z = shoreZ(x) + d, n = position.length / 3;
    position.push(x, Math.max(0, landHeight(x, z)) + 0.02, z); uv.push(d, 0);
    if (i && j) index.push(n - rows.length - 1, n - 1, n - rows.length, n - 1, n, n - rows.length);
  }));
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(index);
  return geo;
}

// ---------------------------------------------------------------------------------------------
// Textures
// ---------------------------------------------------------------------------------------------

// Tiling 256 px texture. RG: slope of small ripples, B: foam lace (cell walls), A: soft cloudy noise.
function noiseTexture() {
  const N = 256, data = new Uint8Array(N * N * 4);
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const waves = [];
  while (waves.length < 22) {
    const kx = Math.round((rnd() - 0.5) * 18), ky = Math.round((rnd() - 0.5) * 18), k = Math.hypot(kx, ky);
    if (k > 2 && k < 9.5) waves.push([kx, ky, rnd() * 6.283, 0.5 / Math.pow(k, 0.55) / k]);
  }
  const cells = (n) => {
    const pts = Array.from({ length: n * n }, () => [rnd(), rnd()]);
    return (x, y) => {                                   // distance between the two nearest cell points
      const cx = Math.floor(x * n), cy = Math.floor(y * n);
      let a = 9, b = 9;
      for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) {
        const q = pts[((cy + j + n) % n) * n + (cx + i + n) % n], d = Math.hypot(cx + i + q[0] - x * n, cy + j + q[1] - y * n);
        if (d < a) { b = a; a = d; } else if (d < b) b = d;
      }
      return b - a;
    };
  };
  const big = cells(9), small = cells(21);
  const grid = (n) => {
    const v = Array.from({ length: n * n }, rnd);
    return (x, y) => {
      const i = Math.floor(x * n), j = Math.floor(y * n), f = smooth(0, 1, x * n - i), g = smooth(0, 1, y * n - j);
      const at = (a, b) => v[(b % n) * n + a % n];
      return lerp(lerp(at(i, j), at(i + 1, j), f), lerp(at(i, j + 1), at(i + 1, j + 1), f), g);
    };
  };
  const octaves = [grid(4), grid(9), grid(19), grid(41)];
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = i / N, y = j / N;
    let sx = 0, sy = 0;
    for (const [kx, ky, ph, amp] of waves) { const c = amp * Math.cos(6.28318 * (kx * x + ky * y) + ph); sx += c * kx; sy += c * ky; }
    const cloud = octaves[0](x, y) * 0.4 + octaves[1](x, y) * 0.3 + octaves[2](x, y) * 0.18 + octaves[3](x, y) * 0.12;
    const wx = (x + 0.05 * Math.sin(6.28318 * (y * 2 + octaves[0](x, y))) + 1) % 1, wy = (y + 0.05 * Math.sin(6.28318 * (x * 2 + octaves[1](x, y))) + 1) % 1;
    const lace = Math.max(1 - 1.9 * big(wx, wy), 0.86 - 1.7 * small(wx, wy)) * 0.8 + 0.2 * octaves[2](x, y);
    data.set([128 + 74 * sx, 128 + 74 * sy, 255 * Math.min(1, Math.max(0, lace)), 255 * smooth(0.12, 0.88, cloud)], (j * N + i) * 4);
  }
  const tex = new THREE.DataTexture(data, N, N);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

// Heaped foam: domes of many sizes piled on each other. Tiling 256 px texture with RG: slope, B: height, A: 1 on the
// bulges and 0 in the folds. The second, 64 px texture holds only the height, for the shape of the mesh.
const LUMPS = 64;
function foamTextures() {
  const N = 256, h = new Float32Array(N * N), wrap = v => v & (N - 1);
  let seed = 11;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pile = (count, radius, height) => {
    for (let c = 0; c < count; c++) {
      const x = rnd() * N, y = rnd() * N, r = radius * (0.55 + 0.9 * rnd()), stretch = 0.75 + 0.5 * rnd(), base = h[wrap(y | 0) * N + wrap(x | 0)] * 0.8, top = height * (0.6 + 0.6 * rnd());
      for (let j = Math.floor(y - r); j <= y + r; j++) for (let i = Math.floor(x - r); i <= x + r; i++) {
        const d = (((i - x) / stretch) ** 2 + ((j - y) * stretch) ** 2) / (r * r), n = wrap(j) * N + wrap(i);
        if (d < 1) h[n] = Math.max(h[n], base + top * Math.sqrt(1 - d));
      }
    }
  };
  pile(46, 34, 1); pile(150, 17, 0.45); pile(700, 7, 0.2); pile(2600, 3, 0.08);
  const blur = (from, r) => {                            // box blur along rows, turned by 90 degrees; twice makes a square
    const out = new Float32Array(N * N);
    for (let j = 0; j < N; j++) {
      let sum = 0;
      for (let i = -r; i <= r; i++) sum += from[j * N + wrap(i)];
      for (let i = 0; i < N; i++) { out[i * N + j] = sum / (2 * r + 1); sum += from[j * N + wrap(i + r + 1)] - from[j * N + wrap(i - r)]; }
    }
    return out;
  };
  h.set(blur(blur(h, 1), 1));
  const wide = blur(blur(h, 9), 9), top = h.reduce((a, b) => Math.max(a, b)), data = new Uint8Array(N * N * 4), byte = v => 255 * Math.min(1, Math.max(0, v));
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const n = j * N + i, dx = h[j * N + wrap(i + 1)] - h[j * N + wrap(i - 1)], dy = h[wrap(j + 1) * N + i] - h[wrap(j - 1) * N + i];
    data.set([byte(0.5 + dx * 1.6), byte(0.5 + dy * 1.6), byte(h[n] / top), byte(0.5 + 1.5 * (h[n] - wide[n]))], n * 4);
  }
  const tex = new THREE.DataTexture(data, N, N);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;

  const cell = N / LUMPS, soft = new Uint8Array(LUMPS * LUMPS);
  let low = Infinity, high = 0;
  const smoothed = blur(blur(h, 3), 3);
  for (const v of smoothed) { low = Math.min(low, v); high = Math.max(high, v); }
  for (let j = 0; j < LUMPS; j++) for (let i = 0; i < LUMPS; i++) soft[j * LUMPS + i] = byte((smoothed[j * cell * N + i * cell] - low) / (high - low));
  const lumps = new THREE.DataTexture(soft, LUMPS, LUMPS, THREE.RedFormat);
  lumps.wrapS = lumps.wrapT = THREE.RepeatWrapping;
  lumps.minFilter = lumps.magFilter = THREE.LinearFilter;
  lumps.needsUpdate = true;
  return { map: tex, lumps, heights: soft };
}

// Map of the whole area. R: sea-bed height including sandbars, G: how close an exposed coast is.
const MAP = { x: -4200, z: -1800, w: 6800, h: 3400 };
function depthTexture() {
  const W = 512, H = 256, bed = new Float32Array(W * H), data = new Uint16Array(W * H * 4);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const x = MAP.x + (i + 0.5) * MAP.w / W, z = MAP.z + (j + 0.5) * MAP.h / H, d = z - shoreZ(x);
    let h = landHeight(x, z);
    if (d < 0 && d > -170 && x > -1250) {                // sandbar off the beach, cut by rip channels
      const bar = (d + 74 - 34 * noise(x / 170, 3)) / 17;
      h += 1.5 * Math.exp(-bar * bar) * smooth(0.3, 0.6, noise(x / 95, 8)) * smooth(840, 700, x);
    } else if (d > 0 && h < 0 && h > -4) {               // banks in the bay and the river
      h += 2.8 * smooth(0.46, 0.72, 0.65 * noise(x / 170 + 5, z / 80) + 0.35 * noise(x / 60, z / 34)) * smooth(0, -2.2, h);
    }
    bed[j * W + i] = Math.max(-14, Math.min(4, h));
  }
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    let land = 0;
    for (let b = -2; b < 3; b++) for (let a = -2; a < 3; a++) land += bed[Math.min(H - 1, Math.max(0, j + b)) * W + Math.min(W - 1, Math.max(0, i + a))] > 0 ? 1 : 0;
    const x = MAP.x + (i + 0.5) * MAP.w / W, z = MAP.z + (j + 0.5) * MAP.h / H, open = smooth(60, -20, z - shoreZ(x)) * smooth(400, 0, z);
    const n = (j * W + i) * 4;
    data[n] = THREE.DataUtils.toHalfFloat(bed[j * W + i]);
    data[n + 1] = THREE.DataUtils.toHalfFloat(land / 25 * open);
  }
  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

// ---------------------------------------------------------------------------------------------
// Shaders
// ---------------------------------------------------------------------------------------------

// Like smoothstep, but also defined when the edges run from high to low.
const rampChunk = /* glsl */`
float ramp(float a, float b, float x) { float t = clamp((x - a) / (b - a), 0., 1.); return t * t * (3. - 2. * t); }
`;

// Foam left on the sea by the white water: one texel per metre of z from LEFT_Z on. R: amount, G: x of the curl.
const LEFT_Z = -230, LEFT_N = 256;

// Light on heaps of foam: higher than the sun and less from the front, so that they show their shadow side to somebody
// who looks at them from the beach.
const foamLightChunk = /* glsl */`
const vec3 FOAM_LIGHT = vec3(-.52, .82, .24);
vec3 foamColor(float light) {
  return mix(mix(vec3(.06, .29, .38), vec3(.42, .74, .8), ramp(0., .5, light)), vec3(1.42, 1.35, 1.2), ramp(.35, 1., light));
}
`;

// How much of the picture the water has covered while the camera goes under, in direction d from the camera. It rises from
// the bottom, reaches the horizon at uDive = .5, and is never below the horizon once the camera is under the surface.
// Needs uNoise and uTime.
const divingChunk = /* glsl */`
uniform float uDive, uSunk;     // uSunk: metres of water above the camera, negative while it is still out
float covered(vec3 d) {
  float wobble = texture2D(uNoise, vec2(d.x * .25 + uTime * .1, uTime * .06)).a * 2. - 1.;
  float edge = max((uDive - .5) * 2.4, step(0., uSunk) - 1.) + .07 + wobble * .07;
  return ramp(edge + .07, edge - .07, asin(d.y));
}
`;

const waterChunk = /* glsl */`
precision highp float;
${rampChunk}
#include <common>
#include <fog_pars_fragment>
uniform float uTime;
uniform sampler2D uNoise, uDepth, uLeft;
uniform float uAnyLeft, uAtSea;
uniform vec3 uSun, uSunLight, uSkyTop, uSkyLow, uDeep, uSea, uShallow, uSand, uFoam;

vec3 sky(vec3 r) {
  vec3 up = mix(uSkyLow * vec3(.8, .95, 1.02), uSkyTop, pow(clamp(r.y, 0., 1.), .5));
  return mix(uSea * .8, up, ramp(-.25, .08, r.y));
}

// amount 0 = no foam, 1 = solid white, lace in between
float lace(float pattern, float amount) { return ramp(1.02 - amount, 1.3 - amount, pattern + amount * .28); }

float beachZ(float x) { float a = (x - 50.) / 900.; return -60. * a * a - 230. * ramp(840., 1200., x); }

struct Water { vec3 normal, body; float foam, tone; };   // tone darkens the hollows of the foam

// Open water at world xz. q is the texture coordinate (equal to xz on flat water), n and up span the surface.
Water openWater(vec2 xz, vec2 q, vec3 n, vec3 up, float dist, float calm) {
  Water w;
  vec4 far = texture2D(uNoise, xz * .0011 + uTime * vec2(.0004, .0008));
  vec2 land = texture2D(uDepth, (xz - vec2(${MAP.x}., ${MAP.z}.)) / vec2(${MAP.w}., ${MAP.h}.)).rg;
  float depth = max(-land.r + ((far.a - .5) * 1.2 + (.45 - far.b) * 1.5) * ramp(-.1, -1.2, land.r), 0.);
  float offshore = beachZ(xz.x) - xz.y;                       // metres from the beach waterline out to sea
  float open = ramp(-20., 120., offshore);

  vec4 a = texture2D(uNoise, q * .19 + uTime * vec2(.011, .034));
  vec4 b = texture2D(uNoise, mat2(.82, .57, -.57, .82) * q * .047 + uTime * vec2(-.007, .015));
  vec2 slope = (a.rg - .5) * .27 * ramp(420., 40., dist) + (b.rg - .5) * .26 * ramp(800., 90., dist);
  slope *= calm * (.55 + .9 * far.a) * mix(.55, 1., open);
  float near = ramp(45., 4., dist) * calm;
  slope += (texture2D(uNoise, q * .83 + uTime * vec2(-.05, .06)).rg - .5) * .34 * near;

  // Swell lines coming in from the open sea
  float ph = (xz.y + .1 * xz.x) * .092 - uTime * .8 + far.a * 3.;
  float ph2 = (xz.y - .16 * xz.x) * .057 - uTime * .55 - far.a * 4.;
  float vis = open * calm * ramp(1.6, .4, fwidth(xz.y) * .092);
  float swell = (pow(.501 + .499 * cos(ph), 3.) + pow(.501 + .499 * cos(ph2), 4.) - .55) * vis * (.3 + 1.1 * far.a);
  slope.y += swell * .09;

  w.normal = normalize(n - vec3(slope.x, 0., 0.) + up * slope.y);
  vec3 c = mix(uShallow, uSea, ramp(.8, 5.2, depth));
  c = mix(c, uDeep, ramp(4., 13., depth));
  c = mix(mix(uSand, uShallow * 1.25, ramp(0., .5, depth) * .6), c, ramp(.1, 1.5, depth));
  // Close up, soft bright lines of light move under the surface.
  float light = (mix(a.b, b.b, .5) - .45) * .5 * near + dot(slope, vec2(-.6, -.8)) * 1.1;
  w.body = c * (1. + swell * .34 + light) * (.88 + .26 * far.a);

  // Rows of small breakers rolling up the beach. Each row keeps its own broken and unbroken stretches.
  float beach = ramp(-1230., -1120., xz.x) * ramp(1500., 1150., xz.x);
  float row = offshore / 27. + uTime * .115 + (far.a - .5) * 1.1 + .35 * sin(xz.x * .011) + (b.a - .5) * .06;
  float id = floor(row), f = row - id, aa = max(fwidth(offshore) / 27., .012);
  float seg = textureLod(uNoise, vec2(xz.x * .0021 + id * .37, id * .217 + uTime * .002), 0.).a;
  float zone = ramp(125., 70., offshore + 60. * (.5 - seg)) * ramp(-1., 1., offshore);
  float power = ramp(.36, .62, seg + .28 * ramp(70., 10., offshore)) * zone * beach;
  float front = ramp(0., aa * 1.5, f) * ramp(.05 + .05 * power + aa, .02, f);
  float trail = ramp(0., aa * 1.5, f) * ramp(.85, .06, f);
  w.tone = .8 + .35 * mix(b.b, a.b, .5);
  float crisp = max(ramp(18., 65., dist), 1. - uAtSea);        // next to somebody in the water the rows are only lace
  w.foam = max(front * ramp(.1, .5, power) * (.72 + .5 * b.b) * crisp, lace(mix(mix(b.b, .5, .7 * ramp(250., 900., dist)), mix(a.b, .5, ramp(50., 250., dist)), .4), trail * power * mix(.12, .6, crisp)));
  float coast = land.g * (.75 + .35 * sin(uTime * .6 + far.a * 20.));
  w.foam = max(w.foam, lace(b.a * .5 + a.b * .5, ramp(.04, .5, coast) * .95) * (1. - beach));
  // Foam that the white water has left behind, fixed to the sea
  if (uAnyLeft > .5) {
    vec4 left = texture2D(uLeft, vec2((xz.y + (b.a - .5) * 7. - (${LEFT_Z}.)) / ${LEFT_N}., .5));
    float past = xz.x - (left.g * 1024. - 512.);
    float amount = left.r * ramp(-3., -9., past + 5. * (b.a - .5)) * ramp(-70., -45., past);
    float web = texture2D(uNoise, xz * .37 + (a.rg - .5) * .1).b * .42 + a.b * .33 + b.b * .25;
    w.foam = max(w.foam, lace(web, amount) * (.55 + .45 * ramp(.1, .6, amount)));
  }
  w.foam = clamp(w.foam, 0., 1.);
  return w;
}

vec3 shade(Water w, vec3 v, vec3 foamNormal, float gloss, float sparkle) {
  float facing = clamp(dot(w.normal, v), 0., 1.);
  float fresnel = .02 + .5 * pow(1. - facing, 4.);
  vec3 r = reflect(-v, w.normal);
  vec3 c = w.body * (.7 + .42 * max(dot(w.normal, uSun), 0.));
  c = mix(c, sky(r), fresnel * gloss);
  float glint = max(dot(r, uSun), 0.);
  c += uSunLight * (pow(glint, 420.) * 3. * sparkle + pow(glint, 40.) * .14 * gloss * (.4 + .6 * sparkle));
  float light = clamp(dot(foamNormal, uSun) * .5 + .5, 0., 1.);
  vec3 foam = mix(vec3(.27, .5, .62), uSunLight * 1.6, ramp(.2, 1., light)) * uFoam * w.tone;
  return mix(c, foam, w.foam);
}
`;

const endChunk = /* glsl */`
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
`;

const oceanVertex = /* glsl */`
#include <fog_pars_vertex>
varying vec3 vWorld;
void main() {
  vWorld = (modelMatrix * vec4(position, 1.)).xyz;
  vec4 mvPosition = viewMatrix * vec4(vWorld, 1.);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const oceanFragment = /* glsl */`
${waterChunk}
${divingChunk}
uniform vec4 uHole;     // x min, x max, z min, z max of the wave mesh
varying vec3 vWorld;
void main() {
  if (vWorld.x > uHole.x && vWorld.x < uHole.y && vWorld.z > uHole.z && vWorld.z < uHole.w) discard;
  vec3 v = cameraPosition - vWorld;
  float dist = length(v);
  if (uDive > 0. && covered(-v / dist) > .5) discard;
  Water w = openWater(vWorld.xz, vWorld.xz, vec3(0., 1., 0.), vec3(0., 0., -1.), dist, 1.);
  gl_FragColor = vec4(shade(w, v / dist, vec3(0., 1., 0.), 1., 1.), 1.);
  ${endChunk}
}`;

// Shape of the wave at a vertex of a waveGrid, the same as evaluate().
const shapeChunk = /* glsl */`
#include <fog_pars_vertex>
${rampChunk}
attribute vec2 aPosSwell, aPosWall, aPosFull;
attribute vec4 aTanSwell, aTanWall, aTanFull;
uniform vec2 uWave;      // curl x, crest z
uniform vec4 uGrow;      // height, then the shares of the breaking shape, of the swell and of the wall in front of the curl
uniform vec3 uSpent;     // the same shares behind the curl
uniform float uTime;
struct Shape { vec2 zy; vec3 up, normal; float full; };
Shape shape(float p) {
  float t = clamp((p - (${SPENT_FROM.toFixed(1)})) / ${(SPENT_TO - SPENT_FROM).toFixed(1)}, 0., 1.);
  vec3 m = mix(uGrow.yzw, uSpent, t * t * (3. - 2. * t)), dm = (uSpent - uGrow.yzw) * 6. * t * (1. - t) / ${(SPENT_TO - SPENT_FROM).toFixed(1)};
  vec4 tan = aTanFull * m.x + aTanSwell * m.y + aTanWall * m.z;
  tan.zw += aPosFull * dm.x + aPosSwell * dm.y + aPosWall * dm.z;
  tan *= vec4(1., uGrow.x, 1., uGrow.x);
  Shape w;
  w.zy = (aPosFull * m.x + aPosSwell * m.y + aPosWall * m.z) * vec2(1., uGrow.x);
  w.up = normalize(vec3(0., tan.y, tan.x));
  w.normal = normalize(cross(vec3(1., tan.w, tan.z), w.up));
  w.full = m.x;
  return w;
}
`;

const waveVertex = /* glsl */`
${shapeChunk}
uniform sampler2D uNoise;
varying vec3 vWorld, vNormalW, vUp;
varying vec3 vCoord;     // p, k, flow
varying float vLump, vFull;
void main() {
  float p = position.x, k = position.y;
  Shape w = shape(p);
  vUp = w.up;
  vNormalW = w.normal;
  vFull = w.full;
  vCoord = vec3(p, k, mix(w.zy.x, position.z, w.full));
  vWorld = vec3(uWave.x + p, w.zy.y, uWave.y + w.zy.x);
  // The whitewater churns, the rideable water in front of the curl stays still.
  float churn = ramp(-.6, -4., p) * ramp(-9., -6., p) * ramp(1.7, 2.3, k) * ramp(3.7, 3., k) * w.full;
  float lump = textureLod(uNoise, vec2(vWorld.x * .1, k * .3 + uTime * .16), 4.).a + .7 * textureLod(uNoise, vec2(vWorld.x * .23, k * .7 - uTime * .21), 4.).a;
  vLump = lump;
  vWorld += vNormalW * churn * (lump - .8) * .9;
  // Further back it stays below the tumbling foam.
  float under = ramp(-6., -9., p) * ramp(-63., -58., p) * ramp(.8, 1.4, k) * ramp(3.12, 2.97, k) * w.full;
  vWorld -= vec3(0., .4, 1.3 * ramp(3., 2.3, k)) * under;
  vec4 mvPosition = viewMatrix * vec4(vWorld, 1.);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

// Thin sheets of water that run up the sand and slide back, on a ribbon along the beach. They keep time with the rows of
// small breakers in openWater.
const swashVertex = /* glsl */`
#include <fog_pars_vertex>
varying vec3 vWorld;
varying float vInland;   // metres from the waterline up the beach
void main() {
  vInland = uv.x;
  vWorld = position;
  vec4 mvPosition = viewMatrix * vec4(position, 1.);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const swashFragment = /* glsl */`
${waterChunk}
varying vec3 vWorld;
varying float vInland;
// How far up the beach the water stands, f = 0..1 through one wave
float run(float f) { return ramp(0., .3, f) * ramp(1., .26, f); }
void main() {
  float x = vWorld.x, d = vInland, aa = fwidth(d);
  float far = texture2D(uNoise, vWorld.xz * .0011 + uTime * vec2(.0004, .0008)).a;
  float row = uTime * .115 + (far - .5) * 1.1 + .35 * sin(x * .011), f = fract(row), f2 = fract(row + .52);
  float r1 = textureLod(uNoise, vec2(x * .006 + floor(row) * .37, floor(row) * .217), 0.).a, r2 = textureLod(uNoise, vec2(x * .009 + floor(row + .52) * .41, floor(row + .52) * .31 + .5), 0.).a;
  float fingers = (textureLod(uNoise, vec2(x * .035, floor(row) * .3), 0.).a - .5) * 1.5 + (textureLod(uNoise, vec2(x * .13, floor(row) * .3), 0.).a - .5) * .7;
  float up = run(f) * (3. + 4.2 * r1), up2 = run(f2) * (1.6 + 2.6 * r2);
  float edge = 2.2 + max(up, up2) + .35 * min(up, up2) + fingers * ramp(0., 2., up + up2), inside = edge - d;

  vec3 v = normalize(cameraPosition - vWorld);
  vec2 q = vec2(x, d - .75 * edge);                              // foam slides up and down with the water
  vec4 fine = texture2D(uNoise, q * .43), wide = texture2D(uNoise, q * .13 + .3), light = texture2D(uNoise, q * vec2(.3, .22) + uTime * vec2(.02, .03));
  vec3 n = normalize(vec3((light.r - .5) * .16, 1., (light.g - .5) * .16));
  float mirror = .03 + .75 * pow(1. - clamp(dot(n, v), 0., 1.), 4.);
  float deep = ramp(0., 9., inside);
  vec3 c = mix(uSand * vec3(.62, .6, .56), mix(uSand, uShallow * 1.2, .62), deep) * (.92 + .3 * light.b);
  c = mix(c, sky(reflect(-v, n)), mirror);

  float push = max(ramp(.34, .05, f) * step(up2, up), ramp(.34, .05, f2) * step(up, up2));  // 1 while the sheet runs up
  float line = ramp(-aa, .06 + aa, inside) * ramp(.3 + .5 * push + 2. * aa, .1, inside + (fine.b - .4) * .5);
  float web = fine.b * .55 + wide.b * .45;
  float foam = max(line * (.75 + .25 * push), lace(web, ramp(0., .3, inside) * ramp(7., .2, inside) * (.3 + .35 * push)) * .9);
  c = mix(c, uFoam * vec3(1.25, 1.22, 1.14) * (.8 + .25 * fine.a), foam);

  float water = ramp(-.05 - aa, .1 + aa, inside) * mix(.5, 1., ramp(0., 1.6, inside));
  float wet = ramp(-3.4, -.2, inside) * .3;                          // the sand it has just left still shines
  c = mix(mix(uSand * .34, sky(reflect(-v, vec3(0., 1., 0.))), mirror), c, max(water, foam));
  float a = max(max(water, wet), foam) * ramp(-14., -6., d) * ramp(-1230., -1190., x) * ramp(780., 730., x);
  gl_FragColor = vec4(c, a);
  ${endChunk}
}`;

const waveFragment = /* glsl */`
${waterChunk}
uniform vec2 uWave;
uniform vec4 uGrow;
uniform float uClimb, uBore;
#ifdef DIVING
${divingChunk}
#endif
varying vec3 vWorld, vNormalW, vUp, vCoord;
varying float vLump, vFull;
void main() {
  vec3 v = cameraPosition - vWorld;
  float dist = length(v);
  v /= dist;
  #ifdef DIVING
  if (covered(-v) > .5) discard;
  #endif
  float p = vCoord.x, k = vCoord.y, climb = -vCoord.z;
  vec3 n = normalize(vNormalW), up = normalize(vUp);
  float broken = vFull;
  float ends = ramp(110., 60., p) * ramp(-75., -50., p);
  float wall = ramp(-.35, .3, k) * ramp(3.5, 2.8, k) * ends;   // face and lip
  vec2 q = vec2(vWorld.x, uWave.y + vCoord.z);
  Water w = openWater(vWorld.xz, q, n, up, dist, 1. - .62 * wall);

  // Water drawn up the face: streaks fixed to the sea in x, climbing, leaning back as they rise
  vec2 s = vec2(vWorld.x + climb * .5, climb);
  float s1 = texture2D(uNoise, s * vec2(.21, .034) - vec2(0., uClimb * .13)).a;
  vec4 s2 = texture2D(uNoise, s * vec2(.55, .075) - vec2(.3, uClimb * .3));
  float streak = ((s1 - .5) * .9 + (s2.a - .5) * .7) * (1. - .65 * ramp(0., .5, uGrow.z));   // a swell is smoother than a wall
  w.normal = normalize(w.normal + vec3(1., 0., 0.) * streak * .22 * wall);

  float high = clamp(vWorld.y / 2.7, 0., 1.);
  vec3 foot = mix(uDeep, uSea, .45) * .72, glow = vec3(.075, .56, .44);
  vec3 body = mix(foot, uSea * 1.08, ramp(0., .4, high));
  body = mix(body, glow, ramp(.3, .95, high));
  body += vec3(.05, .2, .15) * ramp(.72, 1., high) * ramp(1.9, .9, k);
  body *= 1. + streak * .75;
  w.body = mix(w.body, body, wall * ramp(.15, .85, uGrow.x));

  // Inside of the tube, away from the light
  float tube = ramp(2.5, -1.5, p) * ramp(0., .4, k) * ramp(2., 1.4, k) * broken;
  w.body *= 1. - .6 * tube;

  // Foam, from the falling lip back to the spent whitewater
  float tail = ramp(-74., -30., p);
  float mound = ramp(0., -2.2, p - mix(1., -5., ramp(2.3, 3.7, k))) * ramp(1.6, 2., k) * ramp(4., 2.9, k)
    * mix(.62, 1.3, ramp(-26., -5., p)) * ramp(-74., -20., p);
  float fresh = ramp(-55., -20., p);
  float edge = fresh * ramp(6.5, .8, p) * ramp(1.55 - .3 * ramp(3., 0., p), 1.95, k) * ramp(2.75 + .5 * ramp(2.5, 0., p), 2.05, k);
  float feather = fresh * ramp(30., 3., p) * ramp(1.2, 2., k) * ramp(3.35, 2.6, k);
  float back = ramp(4., -2., p) * ramp(2.9, 3.05, k) * ramp(3.9, 3.1, k) * tail;
  float splash = ramp(0., -1.6, p - mix(1.4, -6., ramp(-.1, -.9, k))) * ramp(-1., -.3, k) * ramp(.45, .1, k) * ramp(-9., -5., p);
  float drawn = ramp(7., -1., p) * ramp(-.7, 0., k) * ramp(1.4, .7, k) * ramp(-9., -5., p);
  // What white water running to the beach leaves behind it is in uLeft.
  float leaves = 1. - uBore * ramp(2.95, 3.1, k) * ramp(-4., -9., p);
  mound *= leaves; back *= leaves;
  vec4 fine = texture2D(uNoise, q * .33);
  vec4 wide = texture2D(uNoise, q * vec2(.09, .12) + .4);
  float web = wide.b * .42 + fine.b * .28 + fine.a * .3;
  float foam = max(lace(web, mound), lace(mix(web, s2.a, .55), edge * mix(.5, 1.08, max(ramp(.8, .1, abs(k - 1.95)), ramp(1.2, -.6, p)))));
  foam = max(foam, lace(s2.a * .6 + fine.b * .4, feather * .5));
  foam = max(foam, lace(web, max(back * .55, splash * 1.05)));
  foam = max(foam, lace(mix(web, s2.b, ramp(0., .4, k) * .75) * .75 + s1 * .25, drawn * .36) * .6);
  w.tone = mix(1., .3 + .7 * vLump, ramp(0., -3., p) * ramp(1.7, 2.3, k)) * (.66 + .6 * mix(web, s2.a, .7 * ramp(1., 1.6, k) * ramp(-3., 0., p)));
  w.foam = max(w.foam * (1. - wall), clamp(foam, 0., 1.) * broken);

  vec2 lumps = (texture2D(uNoise, q * .11 + uTime * vec2(.02, .05)).rg - .5) * 2.6 + (fine.rg - .5) * 2.;
  vec3 bump = n * .8 + vec3(-lumps.x, 0., 0.) + up * lumps.y;
  gl_FragColor = vec4(shade(w, v, normalize(bump), 1. - max(.35 * wall, .7 * tube), 1. - wall), 1.);
  ${endChunk}
}`;

// Shifts the foam along the front by a different amount at every x, so that the heaps do not repeat in a row.
const laneChunk = /* glsl */`
float lane(float x) { return 1.7 * sin(x * .17) + .8 * sin(x * .41 + 2.); }
`;

// The foam front of the spent wave, seen from the beach: heaps of foam that tumble down the front.
const rollerVertex = /* glsl */`
${shapeChunk}
uniform vec2 uRoll;      // metres that two layers of foam have rolled down the front
uniform sampler2D uLumps;
${laneChunk}
varying vec3 vWorld, vNormalW, vUp;
varying vec4 vFoam;      // metres along the profile, k, height of the lumps, how far the foam has built up
float lumps(float x, float s) {
  s += lane(x);
  return (textureLod(uLumps, vec2(x * .16, (s + uRoll.x) * .13), 0.).r - .5) * .95 + (textureLod(uLumps, vec2(x * .41 + .3, (s + uRoll.y) * .33), 0.).r - .5) * .4;
}
void main() {
  float p = position.x, k = position.y, s = position.z;
  Shape w = shape(p);
  float x = uWave.x + p, build = ramp(-3., -9., p) * ramp(-64., -50., p) * w.full, front = ramp(3.2, 2.7, k);
  vec3 c = vec3(x, w.zy.y, uWave.y + w.zy.x);
  c.z += (.32 * sin(x * .37 + uTime * .9) + .22 * sin(x * .83 - uTime * 1.3) + .13 * sin(x * 1.9 + uTime * 1.7)) * front * build - min(s, 0.) + .9 * (textureLod(uLumps, vec2(x * .29, uTime * .11), 0.).r - .45) * ramp(1.6, 0., s) * build;
  float lump = lumps(x, s), high = build * front * ramp(-.2, .9, s);
  vec2 slope = vec2(lumps(x + .25, s) - lump, lumps(x, s + .25) - lump) / .25 * high;
  vec3 outward = normalize(mix(vec3(0., 1., 0.), w.normal, ramp(-.1, .7, s)));
  vNormalW = normalize(outward - vec3(slope.x, 0., 0.) - w.up * slope.y);
  vUp = w.up;
  c.y = max(c.y, 0.);
  c += outward * (lump * high + (.03 + .12 * front) * build - .3 * (1. - build));
  c.y = max(c.y, .04) - .3 * (1. - ramp(0., .3, build));
  vWorld = c;
  vFoam = vec4(s, k, lump, build);
  vec4 mvPosition = viewMatrix * vec4(c, 1.);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const rollerFragment = /* glsl */`
precision highp float;
${rampChunk}
#include <common>
#include <fog_pars_fragment>
uniform sampler2D uNoise, uFoamMap;
uniform vec2 uRoll;
uniform vec3 uFoam;
uniform float uTime;
varying vec3 vWorld, vNormalW, vUp;
varying vec4 vFoam;
${foamLightChunk}
${divingChunk}
${laneChunk}
void main() {
  float s = vFoam.x, x = vWorld.x, behind = ramp(2.7, 3.05, vFoam.y);
  vec2 roll = vec2(x, s + lane(x) + uRoll.x), fast = vec2(x, s + lane(x + 9.) + uRoll.y);
  vec4 big = mix(texture2D(uFoamMap, roll * vec2(.27, .2)), texture2D(uFoamMap, vWorld.xz * .27), behind);
  vec4 small = mix(texture2D(uFoamMap, fast * vec2(.71, .5) + .4), texture2D(uFoamMap, vWorld.xz * .71), behind);
  vec4 torn = mix(texture2D(uNoise, fast * vec2(.36, .17)), texture2D(uNoise, vWorld.xz * .37), behind);
  vec4 froth = texture2D(uNoise, mix(roll * vec2(1.1, .8), vWorld.xz * 1.1, step(.5, behind)));
  float body = big.b * .5 + small.b * .25 + torn.a * .25;

  // The sheet of foam ahead of the foot and the back break up into lace.
  float amount = min(ramp(-2.6, .5, s + (torn.a - .5) * 1.6), ramp(3.22, 3., vFoam.y)) * ramp(0., .5, vFoam.w);
  float alpha = ramp(1. - amount, 1.2 - amount, mix(froth.b, body, .45) + amount * .3);
  if (uDive > 0.) alpha *= 1. - covered(normalize(vWorld - cameraPosition));
  if (alpha < .02) discard;

  vec2 slope = ((big.rg - .5) * 1.7 + (small.rg - .5) * 1.1) * mix(1., .35, behind) + (froth.rg - .5) * .5;
  vec3 n = normalize(normalize(vNormalW) - vec3(slope.x, 0., 0.) - normalize(vUp) * slope.y);
  float open = ramp(.1, .75, mix(big.a, small.a, .35) * .75 + .25 * torn.a + vFoam.z * 1.1);
  float light = clamp(.1 + .8 * dot(n, FOAM_LIGHT) + .45 * (froth.b - .4), 0., 1.) * mix(.35, 1.1, open);
  vec3 c = foamColor(light);
  // Green water shows where the foam is thin.
  float thin = ramp(.52, .36, body + .3 * (froth.b - .4) + .25 * vFoam.z) * ramp(.1, .7, s) * (1. - behind);
  c = mix(c, vec3(.04, .44, .42) * (.7 + .8 * light), thin * .9);
  gl_FragColor = vec4(c * uFoam, alpha);
  ${endChunk}
}`;

// Bursts of foam and drops thrown up from the top of the spent wave and from its foot
const burstVertex = /* glsl */`
#include <fog_pars_vertex>
${rampChunk}
attribute vec4 aSeed;
uniform vec2 uWave;
uniform vec4 uGrow;
uniform vec3 uSpent;
uniform float uTime;
varying vec2 vUv, vSpin;
varying float vAlpha, vAge;
varying vec3 vWorld;
void main() {
  float life = .65 + .5 * aSeed.z, turn = uTime / life + aSeed.y, t = fract(turn), age = t * life;
  vec3 dice = fract(sin(floor(turn) * vec3(12.9, 78.2, 37.7) + aSeed.xzw * 91.7) * 4375.5);
  float p = -15. + (dice.x - .5) * abs(dice.x - .5) * 150., foot = step(.62, aSeed.w);
  float tall = mix(1.8, 1.05, ramp(-20., -48., p)) * uGrow.x;
  vec3 from = mix(vec3(p, tall * (.75 + .3 * dice.y), 5.2 - 3.4 * dice.y), vec3(p, .05, 6.2), foot);
  vec3 speed = mix(vec3((dice.z - .5) * 1.6, 1.4 + 2.8 * aSeed.x, 1.8 * dice.y - .4), vec3((dice.z - .5) * 2.2, .8 + 1.8 * aSeed.x, .6 + 1.6 * dice.y), foot);
  vec3 c = from + speed * age - vec3(0., 4.6 * age * age, 0.);
  float size = (.28 + .5 * dice.z * dice.z) * mix(.7, 1.35, t) * mix(1., .75, foot);
  vAge = t;
  vUv = uv * 2. - 1.;
  vSpin = dice.xy * 7. + t * .05;
  vec4 mvPosition = viewMatrix * vec4(uWave.x + c.x, c.y, uWave.y + c.z, 1.);
  vAlpha = ramp(0., .12, t) * ramp(1., .5, t) * ramp(.8, 1., uSpent.x) * ramp(-7., -10., p) * ramp(-54., -44., p) * ramp(.5, 1.6, -mvPosition.z);
  vWorld = vec3(uWave.x + c.x, c.y + vUv.y * size, uWave.y + c.z);
  mvPosition.xy += vUv * size * step(.004, vAlpha);
  gl_Position = projectionMatrix * mvPosition;
  // Depth of a point a little closer to the camera, so that the foam does not cut the sprites in a straight line.
  vec4 closer = projectionMatrix * (mvPosition + vec4(0., 0., .45, 0.));
  gl_Position.z = closer.z / closer.w * gl_Position.w;
  #include <fog_vertex>
}`;

const burstFragment = /* glsl */`
precision highp float;
${rampChunk}
#include <common>
#include <fog_pars_fragment>
uniform sampler2D uNoise, uFoamMap;
uniform vec3 uFoam;
uniform float uTime;
varying vec2 vUv, vSpin;
varying float vAlpha, vAge;
varying vec3 vWorld;
${foamLightChunk}
${divingChunk}
void main() {
  float r = length(vUv);
  vec4 heap = texture2D(uFoamMap, vUv * .2 + vSpin), torn = texture2D(uNoise, vUv * .42 + vSpin.yx);
  float body = heap.b * .75 + torn.a * .7 - r * .7 - vAge * .5;     // falls apart into drops
  float a = ramp(.16, .36, body) * ramp(1., .75, r) * ramp(-.02, .16, vWorld.y) * vAlpha;
  if (uDive > 0.) a *= 1. - covered(normalize(vWorld - cameraPosition));
  if (a < .01) discard;
  vec3 n = normalize(vec3(vUv * .8 - (heap.rg - .5) * 2.2, .8));
  gl_FragColor = vec4(foamColor(.62 + .45 * dot(n, FOAM_LIGHT)) * uFoam, a);
  ${endChunk}
}`;

// Soft round puffs that live in the wave's frame: aKind 0 = rolling whitewater, 1 = splash where the lip lands,
// 2 = spray blown back off the lip.
const puffVertex = /* glsl */`
#include <fog_pars_vertex>
${rampChunk}
attribute vec4 aSeed;
attribute float aKind;
uniform vec2 uWave, uSpeed;
uniform vec4 uGrow;
uniform float uTime;
varying vec2 vUv, vSpin;
varying float vAlpha, vHard;
void main() {
  vec3 c; vec2 stretch = vec2(1.); float size, t;
  if (aKind < .5) {
    float p = .4 - mod(uWave.x - aSeed.x * 12., 12.);
    float h = 2.45 * exp(p / 27.), rim = 3.7 + 2.2 * (1. - exp(p / 6.));
    t = fract(aSeed.y + uTime * (.35 + .3 * aSeed.z));
    float a = (t * 1.15 - .1) * 1.5708;
    c = vec3(p, h * cos(a) * .9 + .3 * abs(sin(uTime * 3. + aSeed.w * 40.)) * h * .4, .6 + (rim - .6) * sin(a));
    size = (.35 + .55 * aSeed.w) * (.4 + .36 * h);
    vAlpha = ramp(0., .15, t) * ramp(1., .8, t) * ramp(-11.5, -7., p) * ramp(.5, .9, t - p * .13);
    vHard = 1.;
  } else if (aKind < 1.5) {
    float life = .7 + .5 * aSeed.z;
    t = fract(aSeed.y + uTime / life);
    float s = t * life;
    c = vec3(.7 - 2. * aSeed.x - uSpeed.x * s * .75, .1 + (2.5 + 3.4 * aSeed.w) * s - 4.6 * s * s, 3.5 + .5 * aSeed.z + (.4 + 2.2 * aSeed.x - uSpeed.y * .75) * s);
    size = mix(.18, .75, t) * (.6 + .7 * aSeed.z);
    vAlpha = ramp(0., .1, t) * (1. - t) * .8;
    vHard = .35;
  } else {
    float life = .6 + .7 * aSeed.z;
    t = fract(aSeed.y + uTime / life);
    float s = t * life, p = 24. * aSeed.x * sqrt(aSeed.x) - .5;
    c = vec3(p - uSpeed.x * s * .8, 2.74 - .012 * p + (.6 + 1.1 * aSeed.w) * s - 1.8 * s * s, .3 + 1.2 * ramp(5., 1., p) - (2. + 3.5 * aSeed.w + uSpeed.y * .8) * s);
    size = mix(.1, .36, t) * (.6 + .8 * aSeed.w);
    vAlpha = ramp(0., .1, t) * (1. - t) * .5 * ramp(24., 8., p);
    vHard = 0.;
    stretch = vec2(2., .7);
  }
  vUv = uv * 2. - 1.;
  vSpin = vec2(aSeed.w, aSeed.z) * 3. + uTime * .05;
  vec4 mvPosition = viewMatrix * vec4(uWave.x + c.x, c.y, uWave.y + c.z, 1.);
  vAlpha *= ramp(.75, 1., uGrow.y) * ramp(2., 6., -mvPosition.z);
  mvPosition.xy += vUv * stretch * size * step(.004, vAlpha);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const puffFragment = /* glsl */`
precision highp float;
${rampChunk}
#include <common>
#include <fog_pars_fragment>
uniform sampler2D uNoise;
uniform vec3 uSunView, uSunLight, uFoam;
varying vec2 vUv, vSpin;
varying float vAlpha, vHard;
void main() {
  float r = length(vUv);
  vec4 t = texture2D(uNoise, vUv * mix(.09, .16, vHard) + vSpin);
  float edge = 1. - r - (t.a - .45) * .75 * r;
  float a = mix(ramp(.25, .8, t.a * .7 + t.b * .45 - r * .75 + .25), ramp(.02, .3, edge), vHard) * ramp(1., .65, r) * vAlpha;
  if (a < .01) discard;
  vec3 n = normalize(vec3(vUv + (t.rg - .5) * .9, sqrt(max(0., 1. - r * r)) + .25));
  float light = clamp(dot(n, uSunView) * .5 + .5, 0., 1.);
  vec3 c = mix(vec3(.32, .56, .68), uSunLight * 1.6, mix(.75, ramp(.2, 1., light), vHard)) * uFoam * mix(1., .75 + .45 * t.a, vHard);
  gl_FragColor = vec4(c, min(a, 1.));
  ${endChunk}
}`;

const sprayVertex = /* glsl */`
#include <fog_pars_vertex>
${rampChunk}
attribute vec4 aStart, aVel;    // position + birth time, velocity + life
attribute float aSize;
uniform float uTime;
varying vec2 vUv;
varying float vAlpha, vAge, vId;
void main() {
  float s = uTime - aStart.w, t = s / aVel.w;
  bool alive = t >= 0. && t < 1.;
  float drag = (1. - exp(-1.3 * s)) / 1.3;
  vec3 c = aStart.xyz + aVel.xyz * drag - vec3(0., 4.4 * s * s, 0.);
  vec4 mvPosition = viewMatrix * vec4(c, 1.);
  // Drops stretch along the direction they move on screen.
  vec2 dir = (viewMatrix * vec4(aVel.xyz * exp(-1.3 * s) - vec3(0., 8.8 * s, 0.), 0.)).xy;
  float len = length(dir);
  dir = len > .01 ? dir / len : vec2(0., 1.);
  vUv = uv * 2. - 1.;
  vAge = t;
  vId = float(gl_InstanceID) * .377;
  float size = aSize * (.6 + 1.5 * t);
  vAlpha = alive ? ramp(1., .35, t) * ramp(.4, 1.4, -mvPosition.z) : 0.;
  mvPosition.xy += (dir * vUv.y * size * (1. + min(len * .1, 1.1)) + vec2(dir.y, -dir.x) * vUv.x * size) * step(.004, vAlpha);
  gl_Position = projectionMatrix * mvPosition;
  // Depth of a point a little closer to the camera, so that the water does not cut the sprites in a straight line.
  vec4 closer = projectionMatrix * (mvPosition + vec4(0., 0., .5, 0.));
  gl_Position.z = closer.z / closer.w * gl_Position.w;
  #include <fog_vertex>
}`;

const sprayFragment = /* glsl */`
precision highp float;
${rampChunk}
#include <common>
#include <fog_pars_fragment>
uniform sampler2D uNoise;
uniform vec3 uSunLight, uFoam;
varying vec2 vUv;
varying float vAlpha, vAge, vId;
void main() {
  // Each sprite is a splash that breaks up into drops as it ages.
  float r = length(vUv);
  float body = texture2D(uNoise, vUv * .14 + vec2(vId, vId * 1.7)).a * .55 + texture2D(uNoise, vUv * .3 + vec2(vId * 2.3, vId)).a * .95 - r * .7 - vAge * .55;
  float a = ramp(.1, .62, body) * ramp(1., .35, r) * vAlpha;
  if (a < .01) discard;
  gl_FragColor = vec4(mix(vec3(.55, .8, .88), uSunLight * 1.5, ramp(.2, .75, body)) * uFoam, a);
  ${endChunk}
}`;

// Two spheres around the camera: the far one is the sea seen from inside, the near one a thin veil over the surfer.
const underVertex = /* glsl */`
varying vec3 vDir;
varying float vNear;
void main() {
  vDir = position;
  vNear = step(length(position), 2.);
  gl_Position = projectionMatrix * viewMatrix * vec4(cameraPosition + position, 1.);
}`;

const underFragment = /* glsl */`
precision highp float;
${rampChunk}
#include <common>
uniform sampler2D uNoise, uFoamMap;
uniform vec2 uWave;
uniform vec4 uGrow;
uniform float uTime;
${divingChunk}
varying vec3 vDir;
varying float vNear;
const vec3 LIGHT = vec3(-.12, .9, -.42), ACROSS = vec3(.99, .13, 0.), DOWN = vec3(-.06, -.42, -.9);

// White water above the camera at world xz: amount of foam, 0..1
float cloud(vec2 q, float low) {
  float d = q.y - uWave.y, wide = texture2D(uNoise, q * .11 + uTime * .02).a;
  float reach = ramp(9., 4.5, d + 4. * (wide - .5)) * ramp(-17., -4., d);
  return ramp(low, low + .4, reach * (.55 + .6 * wide) + reach * (texture2D(uFoamMap, q * .24 + vec2(uTime * .07, -uTime * .12)).b - .45) * .7);
}

void main() {
  vec3 d = normalize(vDir);
  float cover = covered(d);
  if (cover < .005) discard;

  // Shafts of light fan out from a point above and ahead.
  float turn = atan(dot(d, ACROSS), dot(d, DOWN));
  float shafts = textureLod(uNoise, vec2(turn * .42 + uTime * .011, uTime * .017), 0.).a * textureLod(uNoise, vec2(turn * 1.1 - uTime * .019, .5 + uTime * .013), 0.).a;
  shafts = ramp(.2, .7, shafts) * ramp(-.6, .8, dot(d, LIGHT));

  // The surface seen from below: rays towards the horizon run far through the water before they reach it.
  float depth = clamp(uSunk, .3, 1.5), clear = exp(-depth / max(d.y, .001) * .24) * ramp(0., .15, d.y);
  vec2 hit = cameraPosition.xz + d.xz * min(depth / max(d.y, .001), 9.);
  float overhead = cloud(cameraPosition.xz, .2);
  vec3 c = mix(vec3(.001, .02, .08), vec3(.004, .16, .31), ramp(-.75, -.02, d.y));
  c = mix(c, vec3(.02, .4, .5), ramp(-.25, .45, d.y));
  vec4 ripple = texture2D(uNoise, hit * .16 + uTime * vec2(.02, .05));
  float bright = texture2D(uNoise, hit * .42 + (ripple.rg - .5) * .5 - uTime * .03).b * .65 + ripple.b * .35;
  c = mix(c, mix(vec3(.02, .4, .48), vec3(.6, 1.15, 1.08), ramp(.38, .85, bright)), clear * .9);

  // The front of the white water comes on as a cloud that hangs down into the sea.
  float gap = uWave.y + 5. - cameraPosition.z;
  for (int i = 0; i < 2; i++) {
    float run = (gap - 1.6 * float(1 - i)) / min(d.z, -.02);
    vec2 q = vec2(cameraPosition.x + d.x * run, cameraPosition.y + d.y * run);
    float hang = (.55 + 1.5 * texture2D(uNoise, vec2(q.x * .07 + float(i) * .3, uTime * .05)).a) * uGrow.x;
    vec4 heap = texture2D(uFoamMap, q * .3 + vec2(float(i) * .4, -uTime * .17)), small = texture2D(uFoamMap, q * .8 + vec2(.3, -uTime * .31));
    float a = ramp(-hang - .25, -hang + .35, q.y + (heap.b - .5) * 1.1 + (small.b - .5) * .35) * ramp(13., 5., run) * ramp(.2, 1.6, run) * ramp(.3, -.05, q.y);
    float lit = clamp(.55 + (heap.r - .5) * 1.4 - (heap.g - .5) * 2. - (small.g - .5) * 1. + .6 * (heap.a - .5) + .28 * q.y, 0., 1.);
    c = mix(c, mix(mix(vec3(.03, .3, .42), vec3(.95, 1.2, 1.18), lit), c, .55 * ramp(2., 12., run)), a);
  }

  // Once it is overhead, the foam hangs below the surface in three layers.
  for (int i = 0; i < 3; i++) {
    float share = 1. - .3 * float(i), run = min(depth * share / max(d.y, .001), 8.);
    vec2 q = cameraPosition.xz + d.xz * run;
    float a = cloud(q + float(i) * 3.7, .12 + .17 * float(i)) * exp(-run * .13) * ramp(.02, .2, d.y);
    vec4 heap = texture2D(uFoamMap, q * .33 + float(i) * .4 + vec2(uTime * .05, -uTime * .16));
    float lit = clamp(.52 + (heap.r - .5) * 1.6 - (heap.g - .5) * 2.2 - .12 * float(i) + .8 * (heap.a - .5), 0., 1.);
    c = mix(c, mix(vec3(.03, .33, .45), vec3(.95, 1.2, 1.18), lit), a * .9);
  }
  c += vec3(.06, .22, .24) * shafts * (1. - .5 * overhead);
  c = mix(c, vec3(.1, .5, .58), overhead * .2 * ramp(-.9, .3, d.y));      // close to the camera it is a haze of fine bubbles

  float line = cover * (1. - cover) * 4.;                       // foam along the edge while the water covers the picture
  vec3 white = mix(vec3(.3, .78, .84), vec3(1., 1.15, 1.12), texture2D(uNoise, d.xy * vec2(.9, 1.4) + uTime * .2).a);
  float alpha = cover;
  if (vNear > .5) {
    c = vec3(.01, .3, .4) + vec3(.2, .5, .5) * shafts;
    alpha = cover * (.15 + .1 * shafts + .12 * overhead);
    c = mix(c, white, line);
    alpha = max(alpha, line * .95);
  } else c = mix(c, white, line);
  gl_FragColor = vec4(c, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

// Streams of bubbles that rise through a box of water around the camera
const bubbleVertex = /* glsl */`
${rampChunk}
attribute vec4 aSeed;
uniform float uTime, uDive;
varying vec2 vUv;
varying float vAlpha;
void main() {
  float stream = floor(aSeed.x * 12.), t = fract(aSeed.y + uTime * (.25 + .25 * aSeed.z)), loose = step(.75, aSeed.w);
  vec3 dice = fract(sin(stream * vec3(12.9, 78.2, 37.7) + 4.1) * 4375.5), box = vec3(5., 2.6, 5.);
  // Each stream stands still in the sea; the box wraps round with the camera.
  vec2 home = mix(dice.xy, aSeed.zx, loose) * box.xz;
  float wide = fract(aSeed.w * 13.);
  vec3 c;
  c.xz = home - cameraPosition.xz + .07 * sin(vec2(uTime * 2.6, uTime * 2.1) + stream * 3. + t * 7.) + .05 * sin(uTime * vec2(5.1, 4.3) + aSeed.y * 40.) + (aSeed.zy - .5) * (.1 + .45 * t);
  c.xz = mod(c.xz, box.xz) - box.xz * .5;
  c.y = t * box.y - 1.8;
  float size = .005 + .02 * wide * wide * wide * wide + .006 * t * wide;
  vUv = uv * 2. - 1.;
  vec4 mvPosition = viewMatrix * vec4(cameraPosition + c, 1.);
  vAlpha = ramp(0., .1, t) * ramp(1., .85, t) * ramp(2.5, 1.9, max(abs(c.x), abs(c.z))) * ramp(.6, 1.1, -mvPosition.z) * ramp(.5, 1., uDive);
  mvPosition.xy += vUv * size * step(.004, vAlpha);
  gl_Position = projectionMatrix * mvPosition;
}`;

const bubbleFragment = /* glsl */`
precision highp float;
${rampChunk}
#include <common>
varying vec2 vUv;
varying float vAlpha;
void main() {
  float r = length(vUv);
  float a = (ramp(.35, .85, r) * ramp(1., .88, r) * (.5 + .45 * vUv.y) + ramp(.4, .1, length(vUv - vec2(-.3, .4))) + .22 * step(r, .95)) * vAlpha;
  if (a < .01) discard;
  gl_FragColor = vec4(vec3(.7, 1.15, 1.15), min(a, 1.));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const wakeVertex = /* glsl */`
#include <fog_pars_vertex>
attribute vec3 aInfo;     // age 0..1, strength, side -1..1
varying vec3 vInfo, vWorld;
void main() {
  vInfo = aInfo;
  vWorld = position;
  vec4 mvPosition = viewMatrix * vec4(position, 1.);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const wakeFragment = /* glsl */`
precision highp float;
${rampChunk}
#include <common>
#include <fog_pars_fragment>
uniform sampler2D uNoise;
uniform vec3 uSunLight, uFoam;
varying vec3 vInfo, vWorld;
void main() {
  float age = vInfo.x, side = abs(vInfo.z);
  vec2 q = vec2(vWorld.x, vWorld.y * 1.2 - vWorld.z * .6);
  vec4 t = texture2D(uNoise, q * .36), fine = texture2D(uNoise, q * .95);
  float web = t.b * .32 + fine.b * .28 + fine.a * .4;
  float rim = ramp(.3, .75, side) * ramp(1., .8, side), core = ramp(.95, .2, side);
  float amount = (mix(core * 1.1, rim * .85 + core * .3, ramp(.02, .3, age))) * ramp(.85, 0., age) * vInfo.y * .85;
  float milk = core * ramp(.9, 0., age) * .3 * vInfo.y;
  float a = max(ramp(.95 - amount * .9, 1.2 - amount * .9, web + amount * .25), milk);
  if (a < .01) discard;
  gl_FragColor = vec4(mix(vec3(.3, .62, .66), uSunLight * (.9 + .6 * web), ramp(.2, .8, a)) * uFoam, a);
  ${endChunk}
}`;

// ---------------------------------------------------------------------------------------------

export function createWater(scene) {
  const color = hex => ({ value: new THREE.Color(hex) });
  const foam = foamTextures();
  const left = new Uint8Array(LEFT_N * 4), leftAmount = new Float32Array(LEFT_N), leftTexture = new THREE.DataTexture(left, LEFT_N, 1);
  leftTexture.minFilter = leftTexture.magFilter = THREE.LinearFilter;
  leftTexture.needsUpdate = true;
  const shared = {
    uFoamMap: { value: foam.map }, uLumps: { value: foam.lumps }, uLeft: { value: leftTexture }, uAnyLeft: { value: 0 }, uAtSea: { value: 0 }, uDive: { value: 0 }, uSunk: { value: 0 }, uBore: { value: 0 },
    uRoll: { value: new THREE.Vector2() }, uClimb: { value: 0 }, uSpent: { value: new THREE.Vector3() },
    uTime: { value: 0 }, uSpeed: { value: new THREE.Vector2() }, uNoise: { value: noiseTexture() }, uDepth: { value: depthTexture() },
    uSun: { value: SUN }, uSunView: { value: new THREE.Vector3() }, uSunLight: color(COLORS.sunLight),
    uSkyTop: color(COLORS.skyTop), uSkyLow: color(COLORS.skyLow), uDeep: color(COLORS.deep), uSea: color(COLORS.sea),
    uShallow: color(COLORS.shallow), uSand: color(COLORS.sand), uFoam: color(COLORS.foam),
    uWave: { value: new THREE.Vector2() }, uGrow: { value: new THREE.Vector4() }, uHole: { value: new THREE.Vector4() },
  };
  const material = (vertexShader, fragmentShader, options) => new THREE.ShaderMaterial({
    vertexShader, fragmentShader, fog: true, uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), ...shared }, ...options,
  });
  const add = (geometry, mat, renderOrder) => {
    const mesh = new THREE.Mesh(geometry, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = renderOrder;
    scene.add(mesh);
    return mesh;
  };
  const instancedQuads = count => {
    const quad = new THREE.PlaneGeometry(1, 1), geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', quad.attributes.position);
    geo.setAttribute('uv', quad.attributes.uv);
    geo.setIndex(quad.index);
    geo.instanceCount = count;
    return geo;
  };
  const soft = { transparent: true, depthWrite: false };

  const oceanGeo = new THREE.PlaneGeometry(28000, 28000, 12, 12);
  oceanGeo.rotateX(-Math.PI / 2);
  const ocean = add(oceanGeo, material(oceanVertex, oceanFragment), 1);

  add(swashGeometry(), material(swashVertex, swashFragment, { ...soft, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -20 }), 2);

  const wave = add(waveGeometry(), material(waveVertex, waveFragment), 0);
  // Takes the place of the wave while the camera goes under: a second material, because discarding slows down the shader.
  const waveDiving = add(wave.geometry, material(waveVertex, waveFragment, { defines: { DIVING: 1 } }), 0);

  const roller = add(rollerGeometry(), material(rollerVertex, rollerFragment, { transparent: true }), 2);
  roller.frustumCulled = true;
  roller.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 32);

  const BURSTS = 220, burstGeo = instancedQuads(BURSTS);
  burstGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(Float32Array.from({ length: BURSTS * 4 }, Math.random), 4));
  burstGeo.boundingSphere = roller.geometry.boundingSphere;
  const bursts = add(burstGeo, material(burstVertex, burstFragment, soft), 4);
  bursts.frustumCulled = true;

  // Whitewater next to the curl, splash and lip spray
  const kinds = [48, 60, 130], total = kinds.reduce((a, b) => a + b);
  const puffGeo = instancedQuads(total), kind = new Float32Array(total), seeds = new Float32Array(total * 4);
  for (let i = 0; i < total; i++) kind[i] = i < kinds[0] ? 0 : i < kinds[0] + kinds[1] ? 1 : 2;
  for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
  puffGeo.setAttribute('aKind', new THREE.InstancedBufferAttribute(kind, 1));
  puffGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
  const puffs = add(puffGeo, material(puffVertex, puffFragment, soft), 3);

  // Spray pool
  const DROPS = 250, sprayGeo = instancedQuads(DROPS);
  const start = new THREE.InstancedBufferAttribute(new Float32Array(DROPS * 4).fill(-100), 4);
  const vel = new THREE.InstancedBufferAttribute(new Float32Array(DROPS * 4).fill(1), 4);
  const dropSize = new THREE.InstancedBufferAttribute(new Float32Array(DROPS), 1);
  sprayGeo.setAttribute('aStart', start);
  sprayGeo.setAttribute('aVel', vel);
  sprayGeo.setAttribute('aSize', dropSize);
  const drops = add(sprayGeo, material(sprayVertex, sprayFragment, soft), 4);
  let nextDrop = 0;

  // Wake ribbon: a ring of trail points, newest at `head`
  const TRAIL = 72, ACROSS = 5, WAKE_LIFE = 2.1;
  const trail = Array.from({ length: TRAIL }, () => ({ x: 0, u: 0, born: -100, strength: 0 }));
  const wakeGeo = new THREE.BufferGeometry();
  const wakePos = new THREE.BufferAttribute(new Float32Array(TRAIL * ACROSS * 3), 3), wakeInfo = new THREE.BufferAttribute(new Float32Array(TRAIL * ACROSS * 3), 3);
  const wakeIndex = [];
  for (let i = 1; i < TRAIL; i++) for (let j = 1; j < ACROSS; j++) {
    const n = i * ACROSS + j;
    wakeIndex.push(n - ACROSS - 1, n - 1, n - ACROSS, n - 1, n, n - ACROSS);
  }
  wakeGeo.setAttribute('position', wakePos);
  wakeGeo.setAttribute('aInfo', wakeInfo);
  wakeGeo.setIndex(wakeIndex);
  const wakeMesh = add(wakeGeo, material(wakeVertex, wakeFragment, { ...soft, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -6 }), 2);
  let head = 0, connected = false;

  // The heaps of tumbling foam, the same as lumps() in the shader
  function heap(u, v) {
    const x = u * LUMPS - 0.5, y = v * LUMPS - 0.5, i = Math.floor(x), j = Math.floor(y), f = x - i, w = LUMPS - 1, h = foam.heights;
    const a = (j & w) * LUMPS, b = ((j + 1) & w) * LUMPS, c = i & w, d = (i + 1) & w;
    return lerp(lerp(h[a + c], h[a + d], f), lerp(h[b + c], h[b + d], f), y - j) / 255 - 0.5;
  }
  function lumps(x, s) {
    const lane = s + 1.7 * Math.sin(x * 0.17) + 0.8 * Math.sin(x * 0.41 + 2), roll = shared.uRoll.value;
    return heap(x * 0.16, (lane + roll.x) * 0.13) * 0.95 + heap(x * 0.41 + 0.3, (lane + roll.y) * 0.33) * 0.4;
  }

  // Under water: a sphere with the sea seen from inside, a small one with the veil in front of the surfer, and bubbles
  const outer = new THREE.SphereGeometry(7, 32, 20), inner = new THREE.SphereGeometry(0.5, 16, 10), count = outer.attributes.position.count;
  const underGeo = new THREE.BufferGeometry();
  underGeo.setAttribute('position', new THREE.Float32BufferAttribute([...outer.attributes.position.array, ...inner.attributes.position.array], 3));
  underGeo.setIndex([...outer.index.array, ...Array.from(inner.index.array, i => i + count)]);
  const under = add(underGeo, material(underVertex, underFragment, { ...soft, side: THREE.BackSide }), 30);   // after the clouds of world.js
  const BUBBLES = 320, bubbleGeo = instancedQuads(BUBBLES);
  bubbleGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(Float32Array.from({ length: BUBBLES * 4 }, Math.random), 4));
  const bubbles = add(bubbleGeo, material(bubbleVertex, bubbleFragment, soft), 31);

  const ahead = [1, 0, 0], spent = [1, 0, 0];             // shares of swell, wall and full shape in front of the curl and behind it
  let curlX = 0, crestZ = 0, rise = 0, now = 0, lastX = 0, lastZ = 0;

  function showParts() {
    const dive = shared.uDive.value, above = dive < 1;            // under water nothing of the surface is left in the picture
    ocean.visible = drops.visible = above;
    wave.visible = dive === 0 && rise > 0;
    waveDiving.visible = dive > 0 && rise > 0;
    roller.material.depthWrite = dive === 0;                      // so that the sphere of water draws over it
    roller.visible = bursts.visible = above && spent[2] > 0;
    puffs.visible = above && ahead[2] > 0.75;
    under.visible = bubbles.visible = dive > 0;
  }

  function setWave(x, z, growth) {
    curlX = x; crestZ = z;
    rise = growth * (1.6 - 0.6 * growth);
    const full = smooth(0.62, 1, growth), wall = (1 - full) * smooth(0.2, 0.75, growth), foamy = smooth(0.4, 0.55, growth);
    ahead[0] = 1 - full - wall; ahead[1] = wall; ahead[2] = full;
    spent[0] = 1 - foamy; spent[2] = foamy;
    shared.uWave.value.set(x, z);
    shared.uGrow.value.set(rise, full, ahead[0], wall);
    shared.uSpent.value.set(foamy, 1 - foamy, 0);
    showParts();
    roller.geometry.boundingSphere.center.set(x - 34, 1, z + 3);
    // The hole is a little smaller than the wave mesh, whose rim is flat water, so the two overlap.
    if (growth > 0) shared.uHole.value.set(x + P_MIN + 0.4, x + P_MAX - 0.4, z + Z_BACK + 0.4, z + Z_FRONT - 0.4);
    else shared.uHole.value.set(0, 0, 0, 0);
  }

  function surface(p, u, out) {
    evaluate(p, u, ahead, spent);
    out.pos.set(curlX + p, E[1] * rise, crestZ + E[0]);
    out.up.set(0, E[3] * rise, E[2]).normalize();
    out.along.set(1, E[5] * rise, E[4]);
    out.normal.crossVectors(out.along, out.up).normalize();
    out.along.crossVectors(out.up, out.normal);
    return out;
  }

  function faceLength(p) {
    let length = 0, z = 0, y = 0;
    for (let i = 0; i <= 16; i++) {
      evaluate(p, i / 16, ahead, spent);
      if (i) length += Math.hypot(E[0] - z, E[1] * rise - y);
      z = E[0]; y = E[1] * rise;
    }
    return length;
  }

  // Height of the sea at world (x, z). Under the thrown lip it is the top of the lip, which drops to the water below over
  // the last half metre so that the height has no step.
  function height(x, z) {
    const p = x - curlX, d = z - crestZ;
    if (rise === 0 || p <= P_MIN || p >= P_MAX || d <= Z_BACK || d >= Z_FRONT) return 0;
    cut(p, ahead, spent);
    let nose = KNOTS - 1;
    while (nose > 0 && knotZ[nose - 1] > knotZ[nose]) nose--;
    const whole = nose === 0, tip = knotZ[nose];
    let y = 0;
    if (d < tip || whole) {
      const at = backSheet(d, nose), j = Math.min(KNOTS - 2, Math.floor(at));
      y = spline(cutY, j, at - j) * rise;
      const build = smooth(-3, -9, p) * smooth(-64, -50, p) * spent[2];
      if (build > 0) y = Math.max(y, foamHeight(x, d, nose, build));
    }
    if (whole) return y;
    let inner = nose;
    while (inner > 0 && knotZ[inner - 1] < knotZ[inner]) inner--;
    const edge = Math.min(0.5, 0.4 * (tip - knotZ[inner])), drop = d < tip ? smooth(tip - edge, tip, d) : 1;
    if (drop === 0) return y;
    const at = frontSheet(d), j = Math.min(KNOTS - 2, Math.floor(at));
    return lerp(y, spline(cutY, j, at - j) * rise, drop);
  }

  // Top of the tumbling foam, which rollerVertex moves out along the normal of the wave: looks for the point of the wave
  // that ends up at d.
  function foamHeight(x, d, nose, build) {
    const from = START[4], crest = START[5], t = shared.uTime.value;
    const sway = 0.32 * Math.sin(x * 0.37 + t * 0.9) + 0.22 * Math.sin(x * 0.83 - t * 1.3) + 0.13 * Math.sin(x * 1.9 + t * 1.7);
    let place = d, y = 0;
    for (let i = 0; i < 4; i++) {
      const at = backSheet(Math.min(place, knotZ[nose]), nose), j = Math.min(KNOTS - 2, Math.floor(at)), f = at - j, k = at < crest ? 2 + (at - from) / (crest - from) : 3 + (at - crest) / SPANS[5];
      let s = 0;
      for (let n = from; n < at; n++) s += Math.hypot(slope(cutZ, n, 0.5), slope(cutY, n, 0.5)) * Math.min(1, at - n);
      const front = smooth(3.2, 2.7, k), dz = slope(cutZ, j, f), dy = slope(cutY, j, f) * rise, length = Math.hypot(dz, dy) || 1;
      const out = lumps(x, s) * build * front * smooth(-0.2, 0.9, s) + (0.03 + 0.12 * front) * build - 0.3 * (1 - build);
      y = spline(cutY, j, f) * rise - out * dz / length;
      place += 0.8 * (d - (spline(cutZ, j, f) + sway * front * build + out * dy / length));
    }
    return y;
  }

  function addTrailPoint(x, u, born, strength) {
    head = (head + 1) % TRAIL;
    const point = trail[head];
    point.x = x; point.u = u; point.born = born; point.strength = strength;
  }

  function wake(p, u, strength) {
    const x = curlX + p, power = strength ** 0.4;        // even a light trail has to read as foam
    if (!connected) {                                    // an invisible jump from the end of the last trail to here
      const end = trail[head];
      addTrailPoint(end.x, end.u, end.born, 0);
      addTrailPoint(x, u, now, 0);
      addTrailPoint(x, u, now, power);
      connected = true;
      return;
    }
    // The newest point follows the board until it is far enough from the one before it.
    const last = trail[head], before = trail[(head + TRAIL - 1) % TRAIL];
    if (Math.hypot(last.x - before.x, (last.u - before.u) * 5) > 0.28) addTrailPoint(x, u, now, power);
    else { last.x = x; last.u = u; last.born = now; last.strength = power; }
  }

  const breakWake = () => { connected = false; };

  const at = { pos: new THREE.Vector3(), normal: new THREE.Vector3(), up: new THREE.Vector3(), along: new THREE.Vector3() };
  function updateWake() {
    let any = false;
    for (let i = 0; i < TRAIL; i++) {
      const point = trail[(head + TRAIL - i) % TRAIL], age = (now - point.born) / WAKE_LIFE, p = point.x - curlX;
      const live = age < 1 && p > -3 && p < P_MAX;
      any = any || live;
      const older = trail[(head + 2 * TRAIL - i - 1) % TRAIL], newer = trail[(head + TRAIL - Math.max(0, i - 1)) % TRAIL];
      // Unit direction of the trail in metres on the face, to lay the ribbon's width across it
      let dx = newer.x - older.x, du = (newer.u - older.u) * 5;
      const len = Math.hypot(dx, du) || 1;
      dx /= len; du /= len;
      const half = 0.14 + 0.5 * Math.sqrt(Math.max(0, Math.min(1, age)));
      const strength = live ? point.strength * smooth(-2, 1.5, p) : 0;
      for (let j = 0; j < ACROSS; j++) {
        const side = (j / (ACROSS - 1)) * 2 - 1, n = i * ACROSS + j;
        if (live) {
          surface(p - du * side * half, Math.min(1.05, Math.max(-1.5, point.u + 0.1 * age + dx * side * half / 5)), at);
          at.pos.addScaledVector(at.normal, 0.03);
        }
        wakePos.setXYZ(n, at.pos.x, at.pos.y, at.pos.z);
        wakeInfo.setXYZ(n, Math.min(1, Math.max(0, age)), strength, side);
      }
    }
    wakeMesh.visible = any;
    wakePos.needsUpdate = wakeInfo.needsUpdate = true;
  }

  const jitter = size => (Math.random() - 0.5) * size;
  function spray(pos, dir, amount) {
    const count = Math.floor(amount * 22 + Math.random()), spread = 0.55 * dir.length();
    for (let i = 0; i < count; i++) {
      const n = nextDrop, power = 0.45 + 0.75 * Math.random();
      nextDrop = (nextDrop + 1) % DROPS;
      start.setXYZW(n, pos.x + jitter(0.35), pos.y + jitter(0.1), pos.z + jitter(0.35), now - Math.random() * 0.03);
      vel.setXYZW(n, dir.x * power + jitter(spread), dir.y * power + jitter(spread), dir.z * power + jitter(spread), Math.min(0.8, 0.1 + Math.max(0, dir.y) * power * 0.14));   // gone when they are back at the water
      dropSize.setX(n, 0.05 + 0.15 * Math.random() ** 2);
    }
    if (count) start.needsUpdate = vel.needsUpdate = dropSize.needsUpdate = true;
  }

  // White water that runs towards the beach covers the sea behind its front with foam.
  function leaveFoam(vz) {
    const strength = spent[2] * smooth(2, 4, vz), front = crestZ + 2.5 - LEFT_Z;
    if (strength === 0) return;
    for (let i = Math.max(0, Math.floor(front - vz * 0.06) - 1); i < Math.min(LEFT_N, front + 1); i++) {
      const amount = strength * Math.min(1, Math.max(0, front - i));
      if (amount > leftAmount[i]) { leftAmount[i] = amount; left[i * 4 + 1] = Math.round((curlX + 512) / 4); }
    }
  }
  function fadeFoam(dt) {
    let any = 0;
    for (let i = 0; i < LEFT_N; i++) {
      const amount = leftAmount[i];
      if (amount > 0) leftAmount[i] = Math.max(0, amount - dt * (0.05 + 0.75 * smooth(0.45, 0.9, amount)));
      any = Math.max(any, amount);
      left[i * 4] = 255 * leftAmount[i];
    }
    shared.uAnyLeft.value = any > 0 ? 1 : 0;
    if (any > 0) leftTexture.needsUpdate = true;
  }

  function update(time, dt, camera) {
    now = time;
    shared.uTime.value = time;
    const vx = (curlX - lastX) / dt, vz = (crestZ - lastZ) / dt, speed = shared.uSpeed.value;
    if (dt > 0 && Math.abs(vx) < 20 && Math.abs(vz) < 20) {              // faster than that is a jump to another place
      speed.x += (vx - speed.x) * Math.min(1, dt * 4);
      speed.y += (vz - speed.y) * Math.min(1, dt * 4);
      leaveFoam(vz);
    }
    lastX = curlX; lastZ = crestZ;
    fadeFoam(dt);
    shared.uBore.value = smooth(1.5, 4, speed.y);
    const eye = camera.position;
    // White water that rolls over the camera covers the picture too, whatever underwater() asked for: from inside, the wave
    // is transparent.
    const rolling = shared.uBore.value > 0 && eye.x < curlX - 3;
    let dive = asked;
    if (asked > 0 || rolling) {
      const sunk = height(eye.x, eye.z) - eye.y;
      shared.uSunk.value = sunk;
      if (rolling) dive = Math.max(asked, smooth(-0.3, 0.25, sunk));
    }
    if (dive !== shared.uDive.value) { shared.uDive.value = dive; showParts(); }
    shared.uAtSea.value = smooth(0, 30, shoreZ(eye.x) - eye.z) * smooth(60, 15, eye.y);
    // Water climbs the face at least as fast as the wave runs into it.
    shared.uClimb.value += dt * Math.max(1, speed.y / 3.9);
    const roll = shared.uRoll.value, fall = dt * (1.5 + 0.3 * Math.abs(speed.y));
    roll.x += fall; roll.y += fall * 1.45;
    shared.uSunView.value.copy(SUN).transformDirection(camera.matrixWorldInverse);
    updateWake();
  }

  // k = 0..1: how far the camera has gone under, 0.5 when it is level with the surface. Takes effect in update().
  let asked = 0;
  function underwater(k) { asked = k; }

  setWave(0, -150, 0);
  return { setWave, surface, height, faceLength, wake, breakWake, spray, underwater, update };
}
