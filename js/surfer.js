// The surfer and his board.
//
// Every soft shape (clothes, skin, hair volume) is described by a signed distance function in the rest pose and turned into a mesh
// once, at start-up. One flat skeleton (the bones are siblings, none is the child of another) deforms all of it. Rest pose: standing at the
// origin, chest towards +Z, his left towards +X, arms 45 degrees down.
import * as THREE from '../vendor/three.module.min.js';
import { smooth, lerp, SUN, landHeight } from './common.js';

const { abs, min, max, sqrt, sin, cos, atan2, PI, exp, ceil } = Math;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const S = Math.SQRT1_2;

// ---------------------------------------------------------------- distance functions

const blend = (a, b, k) => { const h = max(k - abs(a - b), 0) / k; return min(a, b) - h * h * k * 0.25; };
const carve = (a, b, k) => -blend(-a, -b, k);       // smooth intersection; carve(a, -b, k) cuts b out of a
const ball = (x, y, z, r) => sqrt(x * x + y * y + z * z) - r;
const egg = (x, y, z, a, b, c) => {
  const p = x / a, q = y / b, s = z / c, k = sqrt(p * p + q * q + s * s);
  const g = sqrt(p * p / (a * a) + q * q / (b * b) + s * s / (c * c));
  return g > 1e-5 ? k * (k - 1) / g : -min(a, b, c);
};
const rod = (x, y, z, ax, ay, az, bx, by, bz, ra, rb) => {
  const ux = bx - ax, uy = by - ay, uz = bz - az;
  const t = clamp(((x - ax) * ux + (y - ay) * uy + (z - az) * uz) / (ux * ux + uy * uy + uz * uz), 0, 1);
  return ball(x - ax - ux * t, y - ay - uy * t, z - az - uz * t, ra + (rb - ra) * t);
};

// Smooth curve through (x, y) pairs, tabulated.
function curve(...pts) {
  const n = pts.length / 2, X = i => pts[2 * clamp(i, 0, n - 1)], Y = i => pts[2 * clamp(i, 0, n - 1) + 1];
  const slope = i => (Y(i + 1) - Y(i - 1)) / (X(i + 1) - X(i - 1));
  const a = X(0), b = X(n - 1), N = 160, table = new Float32Array(N + 2);
  for (let k = 0; k <= N + 1; k++) {
    const v = min(a + (b - a) * k / N, b);
    let i = 0; while (i < n - 2 && v > X(i + 1)) i++;
    const h = X(i + 1) - X(i), t = (v - X(i)) / h, t2 = t * t, t3 = t2 * t;
    table[k] = (2 * t3 - 3 * t2 + 1) * Y(i) + (t3 - 2 * t2 + t) * h * slope(i) + (3 * t2 - 2 * t3) * Y(i + 1) + (t3 - t2) * h * slope(i + 1);
  }
  return v => { const f = clamp((v - a) / (b - a), 0, 1) * N, i = f | 0; return table[i] + (table[i + 1] - table[i]) * (f - i); };
}

// ---------------------------------------------------------------- skeleton rest pose

const HEAD_X = 0, HEAD_Y = 1.376, HEAD_Z = 0.014;        // head space: origin at chin height, between the ears
const HEAD_SIZE = 1.07;                                  // the head bone and everything on it are enlarged by this
const EYE = { x: 0.0385, y: 0.1460, z: 0.0922, r: 0.0253 };
const SHOULDER_X = 0.166, SHOULDER_Y = 1.234, UPPER = 0.25, FORE = 0.235;
const HIP_X = 0.078, HIP_Y = 0.80, FOOT_X = 0.135, ANKLE_Y = 0.085, KNEE = 0.51;   // KNEE = fraction of the leg above the knee
const BALL_Z = 0.115;
const COLLAR = { y: 1.315, z: 0.004, r: 0.070, up: cos(0.33), forward: sin(0.33) };   // the plane of the neck opening, tipped forward
const fromCollar = (x, y, z) => sqrt((x / 1.05) ** 2 + ((z - COLLAR.z) * COLLAR.up - (y - COLLAR.y) * COLLAR.forward) ** 2);      // distance from the axis of the opening
const aboveCollar = (y, z) => (y - COLLAR.y) * COLLAR.up + (z - COLLAR.z) * COLLAR.forward;

const REST = {
  pelvis: [0, 0.82, 0], spine: [0, 0.95, -0.005], chest: [0, 1.10, -0.01], neck: [0, 1.30, -0.02], head: [0, 1.389, 0.0],
  hair: [0, 1.585, 0.01], hem: [0, 0.90, 0],
};
for (const [n, s] of [['L', 1], ['R', -1]]) {
  const arm = d => [s * (SHOULDER_X + d * S), SHOULDER_Y - d * S, -0.012];
  const leg = t => [s * lerp(HIP_X, FOOT_X, t), lerp(HIP_Y, ANKLE_Y, t), 0];
  const eye = [s * EYE.x, HEAD_Y + EYE.y, HEAD_Z + EYE.z];
  Object.assign(REST, {
    ['shoulder' + n]: arm(0), ['upper' + n]: arm(0), ['elbow' + n]: arm(UPPER), ['fore' + n]: arm(UPPER), ['hand' + n]: arm(UPPER + FORE),
    ['finger' + n]: arm(UPPER + FORE + 0.092), ['tip' + n]: arm(UPPER + FORE + 0.132),
    ['hip' + n]: leg(0), ['thigh' + n]: leg(0), ['knee' + n]: leg(KNEE), ['shin' + n]: leg(KNEE), ['foot' + n]: leg(1),
    ['toe' + n]: [s * FOOT_X, 0.012, BALL_Z],
    ['eye' + n]: eye, ['lid' + n]: eye, ['low' + n]: eye, ['brow' + n]: [s * 0.045, HEAD_Y + 0.174, HEAD_Z + 0.12],
  });
}
const NAMES = Object.keys(REST), BONE = Object.fromEntries(NAMES.map((n, i) => [n, i]));

// ---------------------------------------------------------------- clothes

const torsoW = curve(0.76, 0.150, 0.80, 0.166, 0.84, 0.173, 0.92, 0.160, 1.02, 0.157, 1.12, 0.164, 1.20, 0.160, 1.26, 0.120, 1.31, 0.074, 1.35, 0.064);
const torsoD = curve(0.76, 0.112, 0.80, 0.126, 0.84, 0.133, 0.92, 0.120, 1.02, 0.113, 1.12, 0.114, 1.20, 0.108, 1.26, 0.102, 1.31, 0.090, 1.35, 0.070);
const chestD = curve(0.76, 0.112, 0.80, 0.126, 0.84, 0.133, 0.92, 0.120, 1.02, 0.113, 1.12, 0.114, 1.20, 0.108, 1.26, 0.094, 1.31, 0.070, 1.35, 0.052);
const sleeveR = curve(-0.06, 0.050, 0.02, 0.060, 0.12, 0.061, 0.25, 0.0595, 0.34, 0.056, 0.41, 0.057, 0.445, 0.044, 0.47, 0.034);
const legR = curve(0, 0.078, 0.14, 0.079, 0.32, 0.070, 0.50, 0.061, 0.66, 0.0575, 0.86, 0.053, 1, 0.053);

const armAlong = (s, y) => ((s - SHOULDER_X) - (y - SHOULDER_Y)) * S;

function shirt(x, y, z) {
  const s = abs(x);
  const w = torsoW(y), d = lerp(torsoD(y), chestD(y), smooth(-0.04, 0.04, z)), k = (abs(x / w) ** 2.3 + abs((z + 0.004) / d) ** 2.3) ** (1 / 2.3);
  let torso = carve((k - 1) * d, 0.782 - y, 0.012);
  torso = carve(torso, y - 1.338, 0.035);
  torso = blend(torso, rod(s, y, z, 0.045, 1.259, -0.020, SHOULDER_X - 0.01, SHOULDER_Y, -0.014, 0.043, 0.051), 0.05);
  // sleeve, sagging a little towards the ground, with folds inside the elbow and piled above the cuff
  const a = armAlong(s, y), ca = clamp(a, -0.06, 0.462);
  const ox = s - SHOULDER_X - ca * S, oy = y - SHOULDER_Y + ca * S, oz = z + 0.012;
  const under = (-ox - oy) * S;
  let sleeve = ball(ox, oy, oz, sleeveR(a));
  const elbow = exp(-(((a - 0.25) / 0.075) ** 2)), cuff = exp(-(((a - 0.385) / 0.05) ** 2));
  sleeve -= 0.0050 * elbow * sin(a * 95 + under * 30) * smooth(-0.03, 0.05, oz + under * 0.6);
  sleeve -= 0.0045 * cuff * sin(a * 105 + oz * 34 + 1.0) + 0.006 * cuff * smooth(0, 0.05, under);
  // folds running from the armpit across chest and back, and the fabric gathered over the hem
  const pit = exp(-(((s - 0.145) / 0.05) ** 2) - ((y - 1.10) / 0.10) ** 2);
  torso -= 0.0055 * pit * sin((s * 0.75 + y) * 78);
  const gather = smooth(0.96, 0.84, y) * smooth(0.79, 0.82, y);
  torso -= 0.0050 * gather * sin(x * 40 + z * 16 + y * 46) + 0.0035 * gather * sin(x * 21 - y * 70 + 1.3);
  return blend(torso, sleeve, 0.045);
}

function trousers(x, y, z) {
  const s = abs(x);
  const t = (HIP_Y - y) / (HIP_Y - ANKLE_Y), ct = clamp(t, -0.02, 1), ax = lerp(HIP_X, FOOT_X, ct);
  let leg = ball(s - ax, y - lerp(HIP_Y, ANKLE_Y, ct), z - 0.004 * sin(t * PI) + 0.004, legR(t));
  const knee = exp(-(((t - KNEE) / 0.10) ** 2)), low = smooth(0.70, 0.95, t);
  leg -= 0.0070 * knee * sin(t * 62 + (s - ax) * 26) * smooth(0.02, -0.05, z);
  leg -= 0.0055 * low * sin(t * 54 + z * 30 + (s - ax) * 20);
  leg -= 0.0040 * exp(-(((t - 0.17) / 0.10) ** 2)) * sin((y + s * 0.8) * 85) * smooth(-0.02, 0.06, z);
  leg = max(leg, 0.108 - y);
  let seat = egg(s, y - 0.815, z + 0.008, 0.146, 0.115, 0.108);
  seat = blend(seat, egg(s - 0.062, y - 0.775, z + 0.050, 0.076, 0.078, 0.068), 0.04);
  return blend(seat, leg, 0.035) + 0.015 * smooth(0.765, 0.800, y);      // slimmer where the jumper covers them
}

function sock(x, y, z) {
  const s = abs(x) - FOOT_X;
  let d = rod(s, y, z, 0, 0.20, 0.004, 0, 0.075, -0.004, 0.040, 0.037);
  d = blend(d, egg(s, y - 0.040, z + 0.028, 0.034, 0.040, 0.040), 0.03);
  d = blend(d, rod(s, y, z, 0, 0.058, 0.02, 0.002, 0.030, 0.105, 0.036, 0.027), 0.035);
  d = blend(d, egg(s - 0.002, y - 0.024, z - 0.118, 0.045, 0.024, 0.052), 0.03);
  d = blend(d, egg(s - 0.010, y - 0.022, z - 0.160, 0.031, 0.021, 0.032), 0.02);
  return carve(d, 0.002 - y, 0.012);
}

// Hand space: u along the arm from the wrist, v towards the thumb, w out of the palm.
const FINGERS = [[0.0285, 0.070, 0.0098], [0.0095, 0.080, 0.0102], [-0.0095, 0.074, 0.0098], [-0.0275, 0.056, 0.0088]];
function hand(x, y, z) {
  const s = abs(x), u = armAlong(s, y) - UPPER - FORE, v = z + 0.012;
  const w = -((s - SHOULDER_X) + (y - SHOULDER_Y)) * S;
  let d = egg(u - 0.052, v, w - 0.001, 0.052, 0.041, 0.0175);
  d = blend(d, egg(u - 0.035, v - 0.020, w - 0.008, 0.036, 0.018, 0.015), 0.012);
  d = blend(d, rod(u, v, w, -0.06, 0, 0, 0.02, 0, 0, 0.0255, 0.0235), 0.02);
  for (const [fv, len, r] of FINGERS) {
    const m = 0.086 + len * 0.5, bend = 0.006, end = 0.086 + len;
    let f = rod(u, v, w, 0.075, fv * 0.92, -0.001, m, fv * 1.04, bend, r, r * 0.96);
    f = min(f, rod(u, v, w, m, fv * 1.04, bend, end, fv * 1.02, 0.020, r * 0.96, r * 0.80));
    d = blend(d, f, 0.007);
  }
  let thumb = rod(u, v, w, 0.018, 0.022, 0.008, 0.056, 0.052, 0.014, 0.0135, 0.0115);
  thumb = blend(thumb, rod(u, v, w, 0.056, 0.052, 0.014, 0.088, 0.058, 0.021, 0.0115, 0.0090), 0.004);
  return blend(d, thumb, 0.012);
}

// ---------------------------------------------------------------- head (all in head space)

function face(x, y, z) {
  const s = abs(x);
  let d = egg(s, y - 0.185, z - 0.004, 0.084, 0.098, 0.114);                                         // cranium
  d = blend(d, egg(s, y - 0.120, z - 0.040, 0.0830, 0.092, 0.082), 0.04);                            // face
  d = blend(d, egg(s, y - 0.063, z - 0.050, 0.0675, 0.050, 0.066), 0.045);                           // jaw
  d = blend(d, egg(s, y - 0.034, z - 0.099, 0.030, 0.023, 0.024), 0.04);                             // chin
  d = blend(d, egg(s - 0.041, y - 0.094, z - 0.075, 0.0355, 0.034, 0.037), 0.03);                     // cheeks
  d = blend(d, rod(s, y, z, 0.010, 0.178, 0.109, 0.056, 0.178, 0.088, 0.013, 0.012), 0.03);          // brow
  d = carve(d, -egg(s - EYE.x, y - EYE.y - 0.004, z - 0.128, 0.0300, 0.0175, 0.0205), 0.016);        // eye sockets
  d = blend(d, rod(s, y, z, EYE.x - 0.014, EYE.y - 0.0165, 0.1060, EYE.x + 0.014, EYE.y - 0.0155, 0.0975, 0.0075, 0.0075), 0.012);      // under the eye
  d = blend(d, egg(s, y - 0.071, z - 0.101, 0.036, 0.026, 0.027), 0.03);                             // mouth area
  d = blend(d, rod(s, y, z, 0, 0.160, 0.1185, 0, 0.1110, 0.1530, 0.0072, 0.0106), 0.019);            // nose
  d = blend(d, rod(s, y, z, 0, 0.150, 0.106, 0, 0.111, 0.126, 0.0115, 0.0120), 0.012);
  d = blend(d, ball(s - 0.0105, y - 0.1075, z - 0.1355, 0.0082), 0.014);
  d = blend(d, rod(s, y, z, 0, 0.05, -0.012, 0, -0.125, -0.022, 0.047, 0.049), 0.022);               // neck, widening inside the collar
  if (y > -0.02) return d;
  const wy = y + HEAD_Y, wz = z + HEAD_Z;
  return blend(d, egg(s, aboveCollar(wy, wz) + 0.034, (wz - COLLAR.z) * COLLAR.up - (wy - COLLAR.y) * COLLAR.forward, 0.080, 0.034, 0.075), 0.030);
}

function ear(x, y, z) {
  const s = abs(x) - 0.0875, h = y - 0.099, q = z + 0.001;
  const ty = h * 0.98 - q * 0.19, tz = q * 0.98 + h * 0.19;              // leans back
  const n = s * 0.86 + tz * 0.50, e = tz * 0.86 - s * 0.50;              // stands out from the skull
  let d = blend(egg(n, ty - 0.008, e, 0.0085, 0.0265, 0.0215), egg(n, ty + 0.021, e - 0.004, 0.0075, 0.0150, 0.0125), 0.012);
  return carve(d, -egg(n - 0.0085, ty - 0.004, e - 0.003, 0.0075, 0.0205, 0.0130), 0.004);
}

// Lower edge of the hair by depth: nape, behind the ear, over the ear, sideburn, temple, forehead.
const hairline = curve(-0.140, 0.036, -0.050, 0.036, -0.030, 0.055, -0.018, 0.120, 0.006, 0.136, 0.022, 0.120, 0.036, 0.106, 0.052, 0.120, 0.066, 0.154, 0.090, 0.198, 0.120, 0.238, 0.16, 0.250);
function hairShell(x, y, z) {
  const s = abs(x);
  let d = egg(s, y - 0.188, z + 0.004, 0.1085, 0.101, 0.118);
  d = blend(d, egg(s, y - 0.150, z - 0.004, 0.1045, 0.100, 0.066), 0.03);
  d = blend(d, egg(s, y - 0.240, z - 0.034, 0.078, 0.069, 0.086), 0.035);
  return blend(d, egg(s, y - 0.085, z + 0.044, 0.068, 0.080, 0.044), 0.04);
}
function hairVolume(x, y, z) {
  const s = abs(x), d = hairShell(x, y, z);
  return carve(d, (hairline(z) - y - 0.10 * max(0, 0.05 - s) * (z < 0 ? 1 : 0)) * 0.25, 0.004);      // the hairline is steep: scaled down to stay a distance
}

const inHead = f => (x, y, z) => f(x - HEAD_X, y - HEAD_Y, z - HEAD_Z);
const faceField = inHead(face), earField = inHead(ear), hairField = inHead(hairVolume);
const everything = (x, y, z) => y > 1.365 ? min(faceField(x, y, z), hairField(x, y, z))
  : min(shirt(x, y, z), y < 0.95 ? trousers(x, y, z) : faceField(x, y, z));

// ---------------------------------------------------------------- skin weights by rest position

const W = new Float32Array(NAMES.length);
const put = (name, w) => { W[BONE[name]] += w; };
function collect() {                                 // the four strongest bones, normalised, as [bone, weight, ...]
  const out = [];
  for (let k = 0; k < 4; k++) {
    let best = 0;
    for (let i = 1; i < W.length; i++) if (W[i] > W[best]) best = i;
    out.push(best, W[best]); W[best] = 0;
  }
  W.fill(0);
  const sum = out[1] + out[3] + out[5] + out[7];
  for (let k = 1; k < 8; k += 2) out[k] /= sum;
  return out;
}
const only = name => { const w = [BONE[name], 1, 0, 0, 0, 0, 0, 0]; return () => w; };

function spineWeights(y, w) {
  const a = smooth(0.84, 0.97, y), b = smooth(0.98, 1.12, y);
  put('pelvis', w * (1 - a)); put('spine', w * a * (1 - b)); put('chest', w * b);
}
function shirtWeights(x, y, z) {
  const s = abs(x), n = x > 0 ? 'L' : 'R', a = armAlong(s, y);
  const perp = ball((s - SHOULDER_X - a * S), (y - SHOULDER_Y + a * S), z + 0.012, 0.055);
  const arm = smooth(-0.045, 0.055, s - 0.150 - perp) * smooth(-0.05, 0.03, a);
  if (arm < 1) {
    // the front of the hem is pushed up by the thighs when he sits or crouches
    const low = smooth(0.90, 0.80, y), lap = 0.62 * low * smooth(-0.01, 0.09, z), hem = low * (1 - lap), left = smooth(-0.05, 0.05, x);
    put('hipL', (1 - arm) * lap * left); put('hipR', (1 - arm) * lap * (1 - left)); put('hem', (1 - arm) * hem);
    spineWeights(y, (1 - arm) * (1 - hem - lap));
  }
  if (arm > 0) {
    const up = smooth(0.0, 0.12, a), e1 = smooth(UPPER - 0.07, UPPER, a), e2 = smooth(UPPER, UPPER + 0.07, a);
    put('shoulder' + n, arm * (1 - up)); put('upper' + n, arm * up * (1 - e1)); put('elbow' + n, arm * e1 * (1 - e2)); put('fore' + n, arm * e2);
  }
  return collect();
}
function legWeights(x, y) {
  const t = (HIP_Y - y) / (HIP_Y - ANKLE_Y), left = smooth(-0.03, 0.03, x);
  const h1 = smooth(0.01, 0.11, t), h2 = smooth(0.06, 0.20, t), k1 = smooth(KNEE - 0.095, KNEE, t), k2 = smooth(KNEE, KNEE + 0.095, t);
  put('pelvis', 1 - h1);
  for (const [n, w] of [['L', left], ['R', 1 - left]]) {
    if (!w) continue;
    put('hip' + n, w * h1 * (1 - h2)); put('thigh' + n, w * h2 * (1 - k1)); put('knee' + n, w * k1 * (1 - k2)); put('shin' + n, w * k2);
  }
  return collect();
}
function sockWeights(x, y, z) {
  const n = x > 0 ? 'L' : 'R', shin = smooth(0.075, 0.125, y), toe = smooth(BALL_Z - 0.018, BALL_Z + 0.018, z) * (1 - shin);
  put('shin' + n, shin); put('toe' + n, toe); put('foot' + n, max(0, 1 - shin - toe));
  return collect();
}
function handWeights(x, y, z) {
  const s = abs(x), n = x > 0 ? 'L' : 'R', u = armAlong(s, y) - UPPER - FORE, thumb = smooth(0.036, 0.044, z + 0.012) * smooth(0.115, 0.095, u);
  const f = smooth(0.080, 0.104, u) * (1 - thumb), t = smooth(0.120, 0.144, u) * (1 - thumb), wrist = smooth(0.0, -0.03, u);
  put('fore' + n, wrist); put('tip' + n, t); put('finger' + n, max(0, f - t)); put('hand' + n, max(0, 1 - f - wrist));
  return collect();
}
function headWeights(x, y, z) {
  const hy = y - HEAD_Y, hz = z - HEAD_Z, h = smooth(-0.080, 0.030, hy + 0.55 * (hz - 0.03)), c = smooth(-0.030, -0.085, hy);
  put('head', h); put('chest', (1 - h) * c); put('neck', (1 - h) * (1 - c));
  return collect();
}

// ---------------------------------------------------------------- mesh building

const gradient = (f, x, y, z, out) => {
  const e = 0.0016, a = f(x + e, y - e, z - e), b = f(x - e, y - e, z + e), c = f(x - e, y + e, z - e), d = f(x + e, y + e, z + e);
  out.set(a - b - c + d, -a - b + c + d, -a + b - c + d).divideScalar(4 * e);
  return out;
};

// How open the surroundings of a surface point are: 1 in the open, lower in creases and under overhangs.
function openness(f, x, y, z, n, strength) {
  let o = 0;
  for (const h of [0.018, 0.045, 0.09]) o += max(0, h - max(0, f(x + n.x * h, y + n.y * h, z + n.z * h))) / h;
  return 1 - strength * o;
}

const g3 = new THREE.Vector3(), v3 = new THREE.Vector3(), w3 = new THREE.Vector3();
const T = new THREE.Vector3(), B = new THREE.Vector3(), N = new THREE.Vector3(), P = new THREE.Vector3(), Q = new THREE.Vector3();

// Moves p onto the level set f = height.
function settle(f, p, height, rounds = 4, reach = 0.03) {
  for (let r = 0; r < rounds; r++) {
    const slope = max(gradient(f, p.x, p.y, p.z, g3).length(), 0.25);
    p.addScaledVector(g3, clamp((height - f(p.x, p.y, p.z)) / slope, -reach, reach) / slope);
  }
  return p;
}

class Mesher {
  constructor() { this.p = []; this.n = []; this.c = []; this.uv = []; this.si = []; this.sw = []; this.index = []; }
  get count() { return this.p.length / 3; }
  vertex(x, y, z, n, color, shade, weights, u = 0, v = 0, warmth = 1) {
    this.p.push(x, y, z); this.n.push(n.x, n.y, n.z); this.c.push(color.r * shade ** warmth, color.g * shade, color.b * shade); this.uv.push(u, v);
    this.si.push(weights[0], weights[2], weights[4], weights[6]); this.sw.push(weights[1], weights[3], weights[5], weights[7]);
  }
  // Surface nets: one vertex per grid cell that the surface crosses, then pulled exactly onto the surface.
  // `fine(axis, position)` shrinks the cells locally, as a factor of `cell`.
  solid(f, lo, hi, cell, { color, weights, field = f, uv, keep, warmth, crease = 0.27, fine = () => 1 }) {
    const [gx, gy, gz] = [0, 1, 2].map(axis => { const g = [lo[axis]]; while (g[g.length - 1] < hi[axis]) g.push(g[g.length - 1] + cell * fine(axis, g[g.length - 1])); return g; });
    const nx = gx.length, ny = gy.length, nz = gz.length;
    const val = new Float32Array(nx * ny * nz), id = new Int32Array(nx * ny * nz).fill(-1), B = 4, reach = cell * 5.2;
    for (let k0 = 0; k0 < nz; k0 += B) for (let j0 = 0; j0 < ny; j0 += B) for (let i0 = 0; i0 < nx; i0 += B) {
      const mid = f(gx[min(i0 + 2, nx - 1)], gy[min(j0 + 2, ny - 1)], gz[min(k0 + 2, nz - 1)]), far = abs(mid) > reach;
      for (let k = k0; k < min(k0 + B, nz); k++) for (let j = j0; j < min(j0 + B, ny); j++) for (let i = i0; i < min(i0 + B, nx); i++)
        val[i + nx * (j + ny * k)] = far ? mid : f(gx[i], gy[j], gz[k]);
    }
    const step = [1, nx, nx * ny], base = this.count, spots = [];
    const tint = typeof color === 'function' ? color : () => color;
    for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
      const o = i + nx * (j + ny * k);
      let sx = 0, sy = 0, sz = 0, m = 0;
      for (let axis = 0; axis < 3; axis++) for (let e = 0; e < 4; e++) {
        const a1 = (axis + 1) % 3, a2 = (axis + 2) % 3, q = [0, 0, 0];
        q[a1] = e & 1; q[a2] = e >> 1;
        const at = o + q[0] * step[0] + q[1] * step[1] + q[2] * step[2], va = val[at], vb = val[at + step[axis]];
        if ((va < 0) === (vb < 0)) continue;
        q[axis] = va / (va - vb); sx += q[0]; sy += q[1]; sz += q[2]; m++;
      }
      if (!m) continue;
      const { x, y, z } = settle(f, P.set(lerp(gx[i], gx[i + 1], sx / m), lerp(gy[j], gy[j + 1], sy / m), lerp(gz[k], gz[k + 1], sz / m)), 0, 2, cell * 0.5);
      gradient(f, x, y, z, g3).normalize();
      id[o] = this.count; spots.push(x, y, z);
      const t = uv ? uv(x, y, z) : null;
      this.vertex(x, y, z, g3, tint(x, y, z, g3), openness(field, x, y, z, g3, crease), weights(x, y, z), t ? t[0] : 0, t ? t[1] : 0, warmth);
    }
    for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
      const o = i + nx * (j + ny * k);
      for (let axis = 0; axis < 3; axis++) {
        if ((val[o] < 0) === (val[o + step[axis]] < 0)) continue;
        const u = step[(axis + 1) % 3], v = step[(axis + 2) % 3];
        this.quad(id[o - u - v], id[o - v], id[o], id[o - u], keep && (q => keep(spots[(q - base) * 3], spots[(q - base) * 3 + 1], spots[(q - base) * 3 + 2])));
      }
    }
  }
  // Triangles always face the way their normals point.
  triangle(a, b, c) {
    const P = this.p, N = this.n;
    v3.set(P[b * 3] - P[a * 3], P[b * 3 + 1] - P[a * 3 + 1], P[b * 3 + 2] - P[a * 3 + 2]);
    w3.set(P[c * 3] - P[a * 3], P[c * 3 + 1] - P[a * 3 + 1], P[c * 3 + 2] - P[a * 3 + 2]);
    v3.cross(w3);
    const d = v3.x * (N[a * 3] + N[b * 3] + N[c * 3]) + v3.y * (N[a * 3 + 1] + N[b * 3 + 1] + N[c * 3 + 1]) + v3.z * (N[a * 3 + 2] + N[b * 3 + 2] + N[c * 3 + 2]);
    if (v3.lengthSq() > 1e-16) d >= 0 ? this.index.push(a, b, c) : this.index.push(a, c, b);
  }
  quad(a, b, c, d, keep) {
    if (keep && !(keep(a) || keep(b) || keep(c) || keep(d))) return;
    const P = this.p, dist = (i, j) => (P[i * 3] - P[j * 3]) ** 2 + (P[i * 3 + 1] - P[j * 3 + 1]) ** 2 + (P[i * 3 + 2] - P[j * 3 + 2]) ** 2;
    if (dist(a, c) < dist(b, d)) { this.triangle(a, b, c); this.triangle(a, c, d); } else { this.triangle(a, b, d); this.triangle(b, c, d); }
  }
  // Parametric patch: point(u, v, out) for u, v in 0..1. `outward(p, out)` tells which side its normals should be on.
  patch(nu, nv, point, outward, color, shade, weights, uv) {
    const base = this.count, p = new THREE.Vector3(), du = new THREE.Vector3(), dv = new THREE.Vector3(), t = new THREE.Vector3(), out = new THREE.Vector3(), e = 0.004;
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
      const u = i / nu, v = j / nv, cu = clamp(u, e, 1 - e), cv = clamp(v, e, 1 - e);
      point(cu + e, cv, du); point(cu - e, cv, t); du.sub(t);
      point(cu, cv + e, dv); point(cu, cv - e, t); dv.sub(t);
      point(u, v, p); du.cross(dv).normalize();
      outward(p, out, u, v); if (du.dot(out) < 0) du.negate();
      const st = uv ? uv(u, v, p) : null;
      this.vertex(p.x, p.y, p.z, du, typeof color === 'function' ? color(u, v, p) : color, shade ? shade(u, v, p, du) : 1, weights(p.x, p.y, p.z, u, v), st ? st[0] : 0, st ? st[1] : 0);
    }
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const a = base + i + j * (nu + 1); this.quad(a, a + 1, a + nu + 2, a + nu + 1);
    }
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(this.si, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(this.sw, 4));
    g.setIndex(this.index);
    return g;
  }
}

// Lambert (cloth, hair) or standard (skin, eyes, board) material with a sky-coloured rim and a soft, tinted transition into the shaded side.
// `touch` holds pairs of points (local position, radius): the surface gets darker around each segment, as a contact shadow.
function soft(Material, options, rim, scatter, scatterTint, touch = null) {
  const m = new Material(options);
  m.color.multiplyScalar(0.80);                      // keeps skin and cream from washing out in the strong beach light
  const tint = new THREE.Color(scatterTint), num = v => v.toFixed(4);
  m.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
      float facing = saturate(dot(normal, normalize(vViewPosition)));
      float skyward = 0.5 + 0.5 * dot(normal, normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz));
      outgoingLight += vec3(0.62, 0.84, 1.0) * ${num(rim)} * pow(1.0 - facing, 3.0) * (0.25 + 0.75 * skyward);
      #if NUM_DIR_LIGHTS > 0
        float sunward = dot(normal, directionalLights[0].direction);
        outgoingLight += diffuseColor.rgb * directionalLights[0].color * vec3(${num(tint.r)}, ${num(tint.g)}, ${num(tint.b)})
          * ${num(scatter)} * (0.6 + 0.4 * smoothstep(-0.7, 0.1, sunward)) * (1.0 - smoothstep(0.0, 0.8, sunward));
      #endif
      #include <opaque_fragment>`);
    if (!touch) return;
    shader.uniforms.touch = { value: touch };
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vSpot;\nvarying float vUpper;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvSpot = position;\nvUpper = smoothstep(-0.2, 0.2, normal.y);');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vSpot;\nvarying float vUpper;\nuniform vec4 touch[10];')
      .replace('#include <map_fragment>', `#include <map_fragment>
        for (int i = 0; i < 5; i++) {
          vec3 p = vSpot - touch[2 * i].xyz, line = touch[2 * i + 1].xyz - touch[2 * i].xyz;
          vec3 away = (p - line * clamp(dot(p, line) / (dot(line, line) + 1e-5), 0.0, 1.0)) / touch[2 * i].w;
          diffuseColor.rgb *= 1.0 - 0.78 * vUpper * exp(-dot(away, away));
        }`);
  };
  m.customProgramCacheKey = () => `soft ${rim} ${scatter} ${scatterTint} ${!!touch}`;
  return m;
}

function canvas(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.wrapS = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

// Small repeatable random sequence, so the hair is the same on every load.
let seed = 7;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const spread = (a, b) => lerp(a, b, rnd());

const C = hex => new THREE.Color(hex);
// Soft streaks of three widths, light on average.
const paintHair = () => canvas(256, 4, c => {
  c.fillStyle = '#e4e4e4'; c.fillRect(0, 0, 256, 4);
  for (const [n, w, alpha] of [[14, 26, 0.20], [40, 9, 0.20], [90, 3, 0.16]]) for (let i = 0; i < n; i++) {
    const x = spread(0, 256), g = rnd() < 0.5 ? 0 : 255;
    for (const at of [x - 256, x]) {
      const fade = c.createLinearGradient(at, 0, at + w, 0);
      fade.addColorStop(0, `rgba(${g},${g},${g},0)`); fade.addColorStop(0.5, `rgba(${g},${g},${g},${alpha})`); fade.addColorStop(1, `rgba(${g},${g},${g},0)`);
      c.fillStyle = fade; c.fillRect(at, 0, w, 4);
    }
  }
});

const PAINT = {
  shirt: C(0x4d4c53), rib: C(0x414046), seam: C(0x3f3b42), tee: C(0xf4f3ef), trousers: C(0xc3b294), stitch: C(0x9c8b6d), sock: C(0x1d2a40), skin: C(0xefb19b),
  hairDark: C(0x2a1b13), hairLight: C(0x5e4130), brow: C(0x37231a), lash: C(0x1d1210), lip: C(0xdd9285), white: C(0xffffff), mouth: C(0x4b1517), tongue: C(0xb9605c), teeth: C(0xfbf8f1),
};

// ---------------------------------------------------------------- strands: hair tufts, brows, lips, lashes, seams


// Lens-shaped strand along `pts`, lying on a surface with normals `ups`. w and h are half width and half height by position 0..1.
// `arc` is how much of the section exists (PI = only the outer side). `mass` pulls the normals towards those of a ball around it.
function strand(m, pts, ups, w, h, sides, color, shade, weights, arc = 2 * PI, mass = null) {
  const base = m.count, last = pts.length - 1;
  for (let j = 0; j <= last; j++) {
    const s = j / last, p = pts[j], hw = max(w(s), 1e-4), hh = max(h(s), 1e-4);
    T.subVectors(pts[min(j + 1, last)], pts[max(j - 1, 0)]).normalize();
    B.crossVectors(T, ups[j]).normalize(); N.crossVectors(B, T);
    const bones = weights(p.x, p.y, p.z, s), tone = color(s);
    for (let k = 0; k <= sides; k++) {
      const a = k / sides * arc, c = cos(a), d = sin(a);
      Q.set(0, 0, 0).addScaledVector(B, c / hw).addScaledVector(N, d / hh).normalize();
      if (mass) Q.lerp(P.subVectors(p, mass).normalize(), 0.72).normalize();
      m.vertex(p.x + B.x * c * hw + N.x * d * hh, p.y + B.y * c * hw + N.y * d * hh, p.z + B.z * c * hw + N.z * d * hh, Q, tone, shade(s, d), bones, k / sides, s);
    }
  }
  for (let j = 0; j < last; j++) for (let k = 0; k < sides; k++) {
    const a = base + k + j * (sides + 1), b = a + sides + 1; m.index.push(a, b, a + 1, a + 1, b, b + 1);      // the winding of a tube, whatever `mass` does to its normals
  }
}

// Depth of the face at (x, y), looking from the front, in head space.
function faceZ(x, y) {
  let z = 0.21;
  for (let i = 0; i < 40; i++) { const d = face(x, y, z); if (d < 1e-4) break; z -= d * 0.8; }
  return z;
}
const fromHead = (x, y, z, out = new THREE.Vector3()) => out.set(x + HEAD_X, y + HEAD_Y, z + HEAD_Z);

// ---------------------------------------------------------------- hair

const WHORL = fromHead(0.012, 0.280, -0.068), MASS = fromHead(0, 0.150, 0.000);
const shellField = inHead(hairShell);

function hairFlow(p, out) {
  const y = p.y - HEAD_Y, z = p.z - HEAD_Z, top = smooth(0.220, 0.275, y);
  out.subVectors(p, WHORL); out.y = 0; out.normalize();
  out.multiplyScalar(0.55 + top * 0.5);
  out.y -= 1.25 * (1 - top);
  out.z += 0.95 * top + 0.35 * smooth(0.20, 0.10, y) * smooth(-0.03, 0.02, z) + 0.25;
  out.x -= 0.40 * top;
  return out;
}

const hairStreaks = (x, y, z) => [0.5 + atan2(x - WHORL.x, WHORL.z - z) / PI * 1.5, 0.5];           // streaks run away from the whorl; the seam is under the fringe

function buildHair(m) {
  const base = new THREE.Color(), dir = new THREE.Vector3(), flow = new THREE.Vector3(), tone = new THREE.Color();
  m.solid(hairField, [-0.145, HEAD_Y - 0.01, -0.150], [0.145, HEAD_Y + 0.33, 0.175], 0.0135, {
    color: (x, y, z) => base.copy(PAINT.hairDark).lerp(PAINT.hairLight, 0.10 + 0.20 * smooth(0.18, 0.28, y - HEAD_Y)), weights: only('head'), uv: hairStreaks, crease: 0.20,
  });
  // One lock of hair: broad in the middle and pointed at the end. It takes a narrow slice of the streak picture and is lighter where the hair bends forward.
  const lay = (pts, ups, { width, thick, light, sway, sides = 4, arc = PI, point = 1.6 }) => {
    const first = m.count, slice = rnd(), last = pts.length - 1;
    strand(m, pts, ups, s => width * smooth(-0.35, 0.40, s) * (1 - s ** point), s => thick * (1 - s * s) ** 0.6, sides, s => {
      const sheen = exp(-(((pts[Math.round(s * last)].y - HEAD_Y - 0.262) / 0.022) ** 2)) * smooth(0.02, 0.10, pts[Math.round(s * last)].z - HEAD_Z);
      return tone.copy(PAINT.hairDark).lerp(PAINT.hairLight, light * (0.45 + 0.55 * s) + 0.45 * sheen);
    }, (s, d) => 0.88 + 0.12 * s + 0.10 * (d - 0.5), (x, y, z, s) => [BONE.head, 1 - sway * s * s, BONE.hair, sway * s * s, 0, 0, 0, 0], arc, MASS);
    for (let i = first; i < m.count; i++) m.uv[i * 2] = slice + m.uv[i * 2] * width * 9;
  };
  // A lock that starts at (azimuth, elevation) seen from the middle of the head and follows the flow of the hair over the scalp.
  const comb = (az, el, length, lift, turn, look) => {
    dir.set(sin(az) * cos(el), sin(el), cos(az) * cos(el));
    const p = fromHead(0, 0.185, 0).addScaledVector(dir, 0.10); settle(shellField, p, 0);
    const room = p.y - HEAD_Y - max(hairline(p.z - HEAD_Z), hairline(p.z - HEAD_Z + 0.022));                 // height above the edge of the hair
    if (room < 0.012 || p.z - HEAD_Z > lerp(0.020, 0.085, smooth(0.14, 0.25, p.y - HEAD_Y))) return;
    const pts = [], ups = [], steps = 5, reach = min(length, room * 1.2 + 0.010), hang = spread(0.002, 0.012) * (p.z < HEAD_Z - 0.03 ? 1.6 : 1);
    for (let j = 0; j <= steps; j++) {
      const s = j / steps;
      gradient(shellField, p.x, p.y, p.z, g3).normalize();
      ups.push(g3.clone()); pts.push(p.clone().addScaledVector(g3, lift * s * s + look.thick * (smooth(0, 0.35, s) * 1.1 - 1)));
      hairFlow(p, flow).addScaledVector(g3, -flow.dot(g3)).normalize();
      flow.addScaledVector(v3.crossVectors(g3, flow), turn * (1 - 1.6 * s)).normalize();
      if (p.y - HEAD_Y + flow.y * reach / steps < hairline(p.z - HEAD_Z) - hang) flow.multiplyScalar(0.10);
      settle(shellField, p.addScaledVector(flow, reach / steps), 0);
    }
    if (reach > 0.030) lay(pts, ups, look);
  };
  const D = PI / 180;
  // short sides and back: thin strands close to the scalp, which only soften the outline of the volume
  for (const [el, n] of [[-46, 13], [-30, 15], [-10, 15], [10, 14], [28, 13]]) for (let i = 1; i < n; i++)
    comb((i + spread(-0.4, 0.4)) / n * 2 * PI, (el + spread(-9, 9)) * D, spread(0.045, 0.065), spread(0.000, 0.003), spread(-0.2, 0.2), { width: spread(0.0065, 0.0105), thick: 0.0034, light: spread(0.10, 0.28), sway: 0.1, sides: 3 });
  // the longer top: broad locks thrown forward from the whorl
  for (const [el, n] of [[46, 14], [60, 12], [76, 8]]) for (let i = 0; i < n; i++)
    comb((i + spread(0.1, 0.9)) / n * 2 * PI, (el + spread(-8, 8)) * D, spread(0.085, 0.130), spread(0.002, 0.015), spread(-0.6, 0.6), { width: spread(0.013, 0.023), thick: spread(0.0060, 0.0090), light: spread(0.22, 0.50), sway: 0.6 });
  // tousled ends standing up around the crown
  for (let i = 0; i < 22; i++)
    comb(i / 22 * 2 * PI + spread(0, 0.3), spread(54, 88) * D, spread(0.040, 0.060), spread(0.007, 0.020), spread(-0.6, 0.6), { width: spread(0.0085, 0.0125), thick: 0.0080, light: spread(0.3, 0.5), sway: 1, arc: 2 * PI, point: 1.3 });

  // Fringe: rooted on top and falling forward over the forehead, swept to both sides from a loose parting left of the middle.
  const fringe = (rx, tx, ty, rootZ, out, look) => {
    const side = abs(tx) / 0.09, pts = [], ups = [], top = 0.310 - rx * rx * 6;
    const a = settle(shellField, fromHead(rx, top, rootZ), -0.004), b = settle(shellField, fromHead(lerp(rx, tx, 0.10), top, 0.100 - 0.030 * side), 0.010 + out);
    const c = settle(shellField, fromHead(lerp(rx, tx, 0.35), 0.248 - side * side * 0.030, 0.150 - 0.060 * side * side), 0.020 + out);
    const d = fromHead(tx, ty, faceZ(clamp(tx, -0.074, 0.074), clamp(ty, 0.17, 0.21)) + 0.010 + 0.012 * (1 - side) + out);
    const path = new THREE.CubicBezierCurve3(a, b, c, d);
    for (let j = 0; j <= 8; j++) { pts.push(path.getPoint(j / 8)); ups.push(new THREE.Vector3().subVectors(pts[j], MASS).normalize()); }
    lay(pts, ups, { thick: 0.0075, sway: 0.6, sides: 5, arc: 2 * PI, ...look });
  };
  // Clumps from his left to his right, [root x, tip x, tip y, half width]: a broad lock and two thinner ones that meet near its tip.
  for (const [rx, tx, ty, w] of [
    [0.054, 0.089, 0.150, 0.018], [0.036, 0.074, 0.168, 0.021], [0.022, 0.050, 0.182, 0.021], [0.013, 0.017, 0.176, 0.015],
    [0.004, -0.022, 0.186, 0.019], [-0.007, -0.050, 0.174, 0.022], [-0.024, -0.074, 0.164, 0.021], [-0.050, -0.090, 0.149, 0.018],
  ]) {
    const out = spread(0, 0.004), light = spread(0.40, 0.62);
    fringe(rx, tx, ty, spread(0.000, 0.040), out, { width: w, light, point: 2.5 });
    for (const o of [-1, 1]) fringe(rx + o * spread(0.009, 0.014), tx + o * spread(0.004, 0.008), ty + spread(0.002, 0.020), spread(0.010, 0.045), out + spread(0.001, 0.005), { width: spread(0.010, 0.014), light: light + spread(0.05, 0.30) });
  }
  for (const [rx, tx, ty] of [[0.026, 0.062, 0.184], [0.008, -0.004, 0.181], [-0.002, -0.037, 0.170], [-0.016, -0.062, 0.181]])        // loose ends
    fringe(rx, tx, ty, spread(0.010, 0.050), spread(0.006, 0.010), { width: spread(0.006, 0.008), light: spread(0.75, 0.95), point: 1.3 });
}

// ---------------------------------------------------------------- face details

const FACE_W = 0.22, FACE_H = 0.44, FACE_LOW = -0.14;
const faceUV = (x, y, z) => { const hx = x - HEAD_X; return [(z > HEAD_Z - 0.01 ? hx : hx >= 0 ? 0.108 : -0.108) / FACE_W + 0.5, (y - HEAD_Y - FACE_LOW) / FACE_H]; };

const paintFace = () => canvas(512, 1024, (c, w, h) => {
  const px = w / FACE_W, X = x => (x + FACE_W / 2) * px, Y = y => h - (y - FACE_LOW) * px;
  c.fillStyle = '#efb19b'; c.fillRect(0, 0, w, h);
  const spot = (x, y, rx, ry, rgb, alpha) => {
    c.save(); c.translate(X(x), Y(y)); c.scale(rx * px, ry * px);
    const g = c.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, `rgba(${rgb},${alpha})`); g.addColorStop(0.45, `rgba(${rgb},${alpha * 0.6})`); g.addColorStop(1, `rgba(${rgb},0)`);
    c.fillStyle = g; c.beginPath(); c.arc(0, 0, 1, 0, 7); c.fill(); c.restore();
  };
  spot(0, 0.205, 0.07, 0.04, '255,206,176', 0.4);
  for (const s of [-1, 1]) {
    spot(s * 0.052, 0.095, 0.042, 0.034, '232,88,84', 0.37);
    spot(s * EYE.x, 0.160, 0.034, 0.016, '190,108,84', 0.24);
    spot(s * 0.0145, 0.1075, 0.006, 0.008, '196,102,80', 0.30);
    spot(s * 0.0062, 0.1010, 0.0040, 0.0022, '120,50,40', 0.75);
  }
  spot(0, 0.116, 0.015, 0.012, '232,104,92', 0.30);
  spot(0, 0.150, 0.006, 0.030, '255,222,196', 0.45);
  spot(0, 0.0490, 0.018, 0.005, '186,98,78', 0.16);
  spot(0.066, 0.123, 0.0017, 0.0017, '92,44,32', 0.9);          // the beauty mark on his left cheek
});

// Mouth shapes: half width, height of the corners, of the upper lip and of the lower lip relative to the mouth line, and jaw drop.
const MOUTH_Y = 0.0715;
const MOUTHS = [
  { w: 0.0235, corner: 0.0040, top: 0.0012, low: -0.0062, jaw: 0 },
  { w: 0.0305, corner: 0.0080, top: 0.0002, low: -0.0160, jaw: 0.005 },
  { w: 0.0180, corner: -0.0080, top: 0.0055, low: -0.0290, jaw: 0.018 },
];
const jawWeight = (y, z) => smooth(0.070, 0.036, y) * smooth(0.0, 0.05, z) * smooth(-0.06, -0.01, y);

function buildMouth(shape) {
  const m = new Mesher(), head = only('head'), K = 16;
  const arc = (t, k = 2.3) => 1 - abs(t) ** k;
  const upper = t => shape.corner + (shape.top - shape.corner) * arc(t, 2) - 0.0007 * exp(-((t / 0.10) ** 2)), lower = t => shape.corner + (shape.low - shape.corner) * arc(t, 2.7);
  const spot = (t, y, lift, out) => {
    const x = shape.w * t, fy = MOUTH_Y + y, below = smooth(0.004, -0.012, y);
    return out.set(x, fy + HEAD_Y, faceZ(x, fy + shape.jaw * below) + HEAD_Z + lift);
  };
  const front = (p, out) => out.set(p.x * 6, 0, 1);
  m.patch(K, 5, (u, v, o) => spot(u * 2 - 1, lerp(upper(u * 2 - 1), lower(u * 2 - 1), v), 0.0006, o), front, PAINT.mouth, (u, v) => 0.55 + 0.7 * v, head);
  const mid = t => clamp(t, -1, 1) * 0.62;
  m.patch(10, 3, (u, v, o) => { const t = mid(u * 2 - 1); return spot(t, lerp(lerp(upper(t), lower(t), 1 - 0.42 * (1 - (u * 2 - 1) ** 2) ** 0.5), lower(t), v), 0.0011, o); }, front, PAINT.tongue, null, head);
  const bite = min(0.0105, (upper(0) - lower(0)) * 0.50);
  m.patch(24, 3, (u, v, o) => {
    const t = (u * 2 - 1) * 0.93, drop = min(bite, (upper(t) - lower(t)) * 0.80);
    return spot(t, upper(t) - drop * v, 0.0016 + 0.0008 * sin(v * PI), o);
  }, front, PAINT.teeth, (u, v) => (0.72 + 0.28 * smooth(0, 0.5, v)) * (1 - 0.35 * (u * 2 - 1) ** 4), head);
  for (const [line, r, shade] of [[upper, 0.0020, 0.92], [lower, 0.0030, 1.08]]) {
    const pts = [], ups = [];
    for (let j = 0; j <= K; j++) { const t = j / K * 2 - 1; pts.push(spot(t * 1.03, line(clamp(t, -1, 1)) + (line === upper ? r * 0.5 : -r * 0.55) * arc(t), 0.0004, new THREE.Vector3())); ups.push(new THREE.Vector3(pts[j].x * 6, 0, 1).normalize()); }
    const taper = s => 0.0011 + (r - 0.0011) * arc(s * 2 - 1);
    strand(m, pts, ups, taper, s => taper(s) * 0.85, 8, () => PAINT.lip, () => shade, head);
  }
  return m;
}

function buildEyes(m) {                              // eyeball fronts, textured by flat projection
  for (const [n, s] of [['L', 1], ['R', -1]]) {
    const cx = s * EYE.x, cy = HEAD_Y + EYE.y, cz = HEAD_Z + EYE.z;
    m.patch(16, 10, (u, v, o) => { const a = (u - 0.5) * PI * 1.1, b = (v - 0.5) * PI * 0.98; return o.set(cx + EYE.r * sin(a) * cos(b), cy + EYE.r * sin(b), cz + EYE.r * cos(a) * cos(b)); },
      (p, o) => o.set(p.x - cx, p.y - cy, p.z - cz), PAINT.white, null, only('eye' + n), (u, v, p) => [0.5 + (p.x - cx) / EYE.r * 0.5, 0.5 + (p.y - cy) / EYE.r * 0.5]);
  }
}
const paintEye = () => canvas(256, 256, c => {
  c.fillStyle = '#f6f1ec'; c.fillRect(0, 0, 256, 256);
  const disc = (x, y, r, fill) => { c.fillStyle = fill; c.beginPath(); c.arc(x, y, r, 0, 7); c.fill(); };
  const R = 66, iris = c.createRadialGradient(128, 134, 14, 128, 128, R);
  iris.addColorStop(0, '#a5824a'); iris.addColorStop(0.36, '#94915c'); iris.addColorStop(0.70, '#768a68'); iris.addColorStop(0.90, '#4a5a48'); iris.addColorStop(1, '#263026');
  disc(128, 128, R, iris);
  c.lineWidth = 2;
  for (let i = 0; i < 46; i++) { const a = i / 46 * 2 * PI + 0.05 * sin(i * 7); c.strokeStyle = i % 2 ? 'rgba(226,214,140,.30)' : 'rgba(44,60,34,.28)'; c.beginPath(); c.moveTo(128 + 30 * cos(a), 128 + 30 * sin(a)); c.lineTo(128 + 58 * cos(a), 128 + 58 * sin(a)); c.stroke(); }
  disc(128, 128, 30, '#0d0a08');
  const lid = c.createLinearGradient(0, 40, 0, 140); lid.addColorStop(0, 'rgba(60,34,30,.62)'); lid.addColorStop(1, 'rgba(60,34,30,0)');
  c.fillStyle = lid; c.fillRect(0, 0, 256, 140);
  disc(104, 103, 14, '#ffffff'); disc(152, 152, 6.5, 'rgba(255,255,255,.8)');
});

const LID_UP = 0.57, LID_LOW = -0.50;
function buildLids(m) {
  const R = EYE.r * 1.06, skinTone = C(0xfff4f0), plain = () => [0.5, 0.99];                       // part of the skin mesh
  for (const [n, s] of [['L', 1], ['R', -1]]) {
    const cx = s * EYE.x, cy = HEAD_Y + EYE.y, cz = HEAD_Z + EYE.z;
    const at = (t, phi, r, o) => { const a = t * PI, tilt = -0.07 * s, x = r * cos(a), y = r * sin(a) * sin(phi); return o.set(cx + x * cos(tilt) - y * sin(tilt), cy + x * sin(tilt) + y * cos(tilt), cz + r * sin(a) * cos(phi)); };
    const away = (p, o) => o.set(p.x - cx, p.y - cy, p.z - cz);
    m.patch(16, 7, (u, v, o) => at(u, lerp(LID_UP, 2.5, v), R, o), away, skinTone, (u, v) => 1 - 0.10 * smooth(0.1, 0.5, v), only('lid' + n), plain);
    const first = m.count;
    m.patch(16, 5, (u, v, o) => at(u, lerp(LID_LOW, -2.2, v), R, o), away, skinTone, null, only('low' + n), plain);
    for (let i = first; i < m.count; i++) {          // lit like the cheek below, not like the underside of a ball
      N.set(m.n[i * 3], m.n[i * 3 + 1], m.n[i * 3 + 2]).lerp(T.set(0.35 * s, 0.05, 0.93), 0.75).normalize(); m.n[i * 3] = N.x; m.n[i * 3 + 1] = N.y; m.n[i * 3 + 2] = N.z;
    }
    for (const [phi, bone, r, tone] of [[LID_UP, 'lid', 0.00130, PAINT.lash], [LID_LOW, 'low', 0.0006, C(0xffdcd2)]]) {
      const pts = [], ups = [];
      for (let j = 0; j <= 14; j++) { const t = 0.06 + 0.88 * j / 14; pts.push(at(t, phi, R * 1.003, new THREE.Vector3())); ups.push(away(pts[j], new THREE.Vector3()).normalize()); }
      strand(m, pts, ups, q => r * (0.35 + 0.65 * sin(q * PI)), q => r * (0.35 + 0.65 * sin(q * PI)), 5, () => tone, () => 1, only(bone + n));
    }
  }
}

// Part of the skin mesh: the colour fades from skin at the rim to brow in the middle.
function buildBrows(m) {
  const height = curve(0, 0.0050, 0.2, 0.0070, 0.5, 0.0068, 0.8, 0.0048, 1, 0.0016), line = curve(0, 0.1728, 0.3, 0.1752, 0.6, 0.1755, 0.85, 0.1705, 1, 0.1645);
  const hair = new THREE.Color(PAINT.brow.r / PAINT.skin.r, PAINT.brow.g / PAINT.skin.g, PAINT.brow.b / PAINT.skin.b), tone = new THREE.Color();
  for (const [n, s] of [['L', 1], ['R', -1]]) m.patch(14, 6, (u, v, o) => {
    const x = s * lerp(0.0165, 0.0700, u), y = line(u) + (v * 2 - 1) * height(u);
    return fromHead(x, y, faceZ(x, y) - 0.0006 + 0.0026 * (1 - (v * 2 - 1) ** 2) * sin(PI * lerp(0.12, 1, u)) ** 0.5, o);
  }, (p, o) => o.set(p.x, 0, 0.1), (u, v) => tone.copy(PAINT.white).lerp(hair, smooth(1.02, 0.64, abs(v * 2 - 1)) * smooth(0, 0.10, u) * smooth(1.05, 0.88, u)), null, only('brow' + n), (u, v, p) => faceUV(p.x, p.y, p.z));
}

// ---------------------------------------------------------------- body

function buildBody(m) {
  const { shirt: grey, rib, seam, tee, trousers: beige, stitch, sock: navy, skin } = PAINT;
  const jumper = (x, y, z) => {                      // the shirt, sunk under the collar; the hollow is wider over the shoulders
    const d = shirt(x, y, z);
    if (y < 1.22) return d;
    const r = fromCollar(x, y, z);
    return carve(d, aboveCollar(y, z) + 0.030 - 4 * max(0, r - COLLAR.r - 0.006 - 0.008 * (x / r) ** 8), 0.008);
  };
  m.solid(jumper, [-0.62, 0.74, -0.18], [0.62, 1.38, 0.18], 0.0250, {
    fine: (axis, v) => axis === 1 && v > 1.24 ? 0.5 : axis === 0 && abs(v) < 0.12 ? 0.8 : 1,
    field: (x, y, z) => y > 1.22 ? min(jumper(x, y, z), faceField(x, y, z)) : everything(x, y, z), weights: shirtWeights,
    color: grey, keep: (x, y, z) => y < 1.22 || fromCollar(x, y, z) > COLLAR.r - 0.006,
  });
  m.solid(trousers, [-0.24, 0.07, -0.17], [0.24, 0.96, 0.17], 0.0240, { field: everything, weights: legWeights, color: beige, crease: 0.22, keep: (x, y, z) => shirt(x, y, z) > -0.010 });
  m.solid(sock, [-0.21, -0.02, -0.09], [0.21, 0.17, 0.21], 0.0160, { weights: sockWeights, color: navy, keep: (x, y, z) => trousers(x, y, z) > -0.02 });
  const reach = d => SHOULDER_X + d * S;
  for (const s of [1, -1]) {
    const lo = [reach(UPPER + FORE - 0.06), SHOULDER_Y - (UPPER + FORE + 0.20) * S - 0.03, -0.065], hi = [reach(UPPER + FORE + 0.20) + 0.03, SHOULDER_Y - (UPPER + FORE - 0.06) * S, 0.065];
    if (s < 0) [lo[0], hi[0]] = [-hi[0], -lo[0]];
    const pink = skin.clone().lerp(C(0xe88a72), 0.45), tone = new THREE.Color();
    m.solid(hand, lo, hi, 0.0092, { fine: axis => axis === 2 ? 0.60 : 1, weights: handWeights, color: (x, y) => tone.copy(skin).lerp(pink, smooth(0.10, 0.17, armAlong(abs(x), y) - UPPER - FORE) + 0.15), keep: (x, y) => armAlong(abs(x), y) > UPPER + FORE - 0.045 });
  }

  // ribbed bands: hem, cuffs, collar; every other row of vertices is darker
  const tone2 = new THREE.Color(), ribs = nu => u => tone2.copy(rib).multiplyScalar(Math.round(u * nu) % 2 ? 0.62 : 1.12);
  const bulge = v => sin(PI * clamp(v, 0, 1)) ** 0.5;
  const radial = (p, o) => o.set(p.x, 0, p.z);
  m.patch(112, 4, (u, v, o) => {
    const a = u * 2 * PI, c = cos(a), d = sin(a), r = 1 / (abs(c) ** 2.3 + abs(d) ** 2.3) ** (1 / 2.3), k = 0.93 + 0.055 * bulge(v);
    return o.set(0.166 * r * c * k, lerp(0.764, 0.812, v), 0.127 * r * d * k - 0.004);
  }, radial, ribs(112), (u, v) => 0.8 + 0.2 * v, shirtWeights);
  for (const s of [1, -1]) m.patch(48, 4, (u, v, o) => {
    const a = u * 2 * PI, along = lerp(0.434, 0.494, v), r = 0.0315 + 0.0065 * bulge(v), c = cos(a) * r;
    return o.set(s * (reach(along) + c * S), SHOULDER_Y - along * S + c * S, -0.012 + sin(a) * r);
  }, (p, o) => { const a = armAlong(abs(p.x), p.y); return o.set(p.x - s * reach(a), p.y - SHOULDER_Y + a * S, p.z + 0.012); }, ribs(48), null, shirtWeights);
  // Collar: a ribbed band of constant width that starts at the neck opening and lies down on the shirt, and the edge of the white tee inside it.
  // `r` is the distance from the axis of the neck opening and `up` the height above its plane.
  const neckline = (a, r, up, o) => o.set(cos(a) * r * 1.05, COLLAR.y + up * COLLAR.up - sin(a) * r * COLLAR.forward, COLLAR.z + up * COLLAR.forward + sin(a) * r * COLLAR.up);
  const WIDTH = 0.030, AROUND = 88, slopes = [];
  for (let i = 0; i <= AROUND; i++) {                // the angle at which the band touches the shirt
    let steep = -0.6, flat = steep;
    const inside = t => { neckline(i / AROUND * 2 * PI, COLLAR.r + cos(t) * WIDTH, 0.005 - sin(t) * WIDTH, P); return shirt(P.x, P.y, P.z) < 0; };
    while (steep < 1.8 && !inside(steep)) { flat = steep; steep += 0.1; }
    for (let k = 0; k < 6; k++) { const mid = (flat + steep) / 2; if (inside(mid)) steep = mid; else flat = mid; }
    slopes.push(flat);
  }
  for (let k = 0; k < 8; k++) slopes.splice(0, AROUND + 1, ...slopes.map((t, i) => (slopes[(i + AROUND - 1) % AROUND] + 2 * t + slopes[(i + 1) % AROUND]) / 4));       // no kinks over the shoulders
  const onChest = (x, y, z) => shirtWeights(x, min(y, 1.25), z), outOfNeck = (p, o) => o.set(p.x, 0.02, p.z - COLLAR.z);
  m.patch(AROUND, 6, (u, v, o) => {
    const at = clamp(u, 0, 1) * AROUND, i = min(at | 0, AROUND - 1), t = lerp(slopes[i], slopes[i + 1], at - i), a = u * 2 * PI;
    const w = min(v * 1.2, 1), along = (1 - w) * WIDTH, puff = 0.0115 * bulge(w) - 0.0045, fold = max(0, v * 6 - 5);           // the last row folds into the opening
    return neckline(a, COLLAR.r + cos(t) * along + sin(t) * puff - 0.002 * fold, 0.005 - sin(t) * along + cos(t) * puff - 0.016 * fold, o);
  }, (p, o, u, v) => v < 0.7 ? outOfNeck(p, o) : v < 0.9 ? o.set(0, 1, 0) : outOfNeck(p, o).negate(), ribs(AROUND), (u, v) => 1 - 0.6 * smooth(0.6, 0.9, v), onChest);
  m.patch(32, 4, (u, v, o) => neckline(u * 2 * PI, lerp(COLLAR.r - 0.001, COLLAR.r - 0.0095, v) + 0.003 * bulge(v), lerp(-0.012, 0.010, v), o), outOfNeck, tee, null, onChest);

  // seams: thin raised lines laid on the cloth. Each is a list of points, projected on the garment.
  const seamLine = (f, weights, tone, r, ...knots) => {
    const path = new THREE.CatmullRomCurve3(knots.map(k => new THREE.Vector3(...k))), n = ceil(path.getLength() / 0.022), pts = [], ups = [];
    for (let j = 0; j <= n; j++) { const p = settle(f, path.getPoint(j / n), 0.0006); gradient(f, p.x, p.y, p.z, g3).normalize(); pts.push(p); ups.push(g3.clone()); }
    strand(m, pts, ups, () => r, () => r * 0.8, 4, () => tone, () => 1, weights);
  };
  for (const s of [1, -1]) {
    seamLine(jumper, shirtWeights, seam, 0.0014, [s * 0.165, 1.12, 0.070], [s * 0.190, 1.18, 0.065], [s * 0.218, 1.25, 0.045], [s * 0.225, 1.29, -0.012], [s * 0.218, 1.25, -0.065], [s * 0.190, 1.18, -0.085], [s * 0.165, 1.12, -0.090]);
    seamLine(jumper, shirtWeights, seam, 0.0011, [s * 0.212, 1.30, 0.022], [s * 0.15, 1.32, 0.026], [s * 0.095, 1.34, 0.030]);
    seamLine(trousers, legWeights, stitch, 0.0016, [s * 0.165, 0.78, 0], [s * 0.19, 0.60, 0], [s * 0.18, 0.40, 0], [s * 0.19, 0.115, 0]);
    seamLine(trousers, legWeights, stitch, 0.0024, [s * 0.095, 0.79, 0.12], [s * 0.125, 0.745, 0.10], [s * 0.165, 0.70, 0.035]);
    seamLine(trousers, legWeights, stitch, 0.0028, [s * 0.040, 0.742, -0.15], [s * 0.080, 0.736, -0.15], [s * 0.120, 0.742, -0.13]);
    const cuff = [];
    for (let i = 0; i <= 12; i++) cuff.push([s * FOOT_X + 0.08 * cos(i / 12 * 2 * PI), 0.124, 0.08 * sin(i / 12 * 2 * PI)]);
    seamLine(trousers, legWeights, stitch, 0.0014, ...cuff);
  }
  seamLine(trousers, legWeights, stitch, 0.0018, [0, 0.80, 0.12], [0.004, 0.74, 0.12], [0, 0.69, 0.08]);
}

// Badge on the left upper sleeve: a green disc with a yellow ring, sun and wave.
function buildBadge(m) {
  const at = (u, v, o) => {
    const edge = min(1, 9 * min(u, 1 - u, v, 1 - v)), a = lerp(0.092, 0.152, v), z = lerp(0.043, -0.047, u);
    o.set(SHOULDER_X + (a + 0.10) * S, SHOULDER_Y - (a - 0.10) * S, z - 0.012);
    for (let i = 0; i < 12; i++) { const d = shirt(o.x, o.y, o.z); o.x -= d * S * 0.9; o.y -= d * S * 0.9; }
    o.x += 0.0035 * edge * S; o.y += 0.0035 * edge * S;
    return o;
  };
  m.patch(12, 10, at, (p, o) => o.set(1, 1, 0), PAINT.white, null, shirtWeights, (u, v) => [u, 1 - v]);
}
const paintBadge = () => canvas(192, 128, (c, w, h) => {
  c.fillStyle = '#14161a'; c.fillRect(0, 0, w, h);
  c.strokeStyle = '#3a3f46'; c.lineWidth = 3; c.setLineDash([7, 5]); c.strokeRect(8, 8, w - 16, h - 16); c.setLineDash([]);
  const disc = (r, fill) => { c.fillStyle = fill; c.beginPath(); c.arc(w / 2, h / 2, r, 0, 7); c.fill(); };
  disc(47, '#e9c53c'); disc(41, '#1f6b43');
  c.save(); c.beginPath(); c.arc(w / 2, h / 2, 41, 0, 7); c.clip();
  c.fillStyle = '#e9c53c'; c.beginPath(); c.arc(w / 2, h / 2 + 2, 19, 0, 7); c.fill();
  c.fillStyle = '#1f6b43'; c.fillRect(0, h / 2 + 4, w, 60);
  c.strokeStyle = '#e9c53c'; c.lineWidth = 6;
  for (const y of [14, 27]) { c.beginPath(); for (let x = -46; x <= 46; x += 2) c.lineTo(w / 2 + x, h / 2 + y + 4 * sin(x / 7)); c.stroke(); }
  c.restore();
});

// ---------------------------------------------------------------- board

const LENGTH = 1.9;
const halfWidth = curve(0, 0.150, 0.06, 0.176, 0.20, 0.222, 0.42, 0.254, 0.60, 0.250, 0.75, 0.215, 0.87, 0.146, 0.95, 0.070, 1, 0.0);
const thickness = curve(0, 0.004, 0.03, 0.022, 0.15, 0.044, 0.45, 0.062, 0.7, 0.055, 0.9, 0.030, 1, 0.006);
const rocker = t => 0.125 * max(0, (t - 0.55) / 0.45) ** 2.2 + 0.035 * max(0, (0.4 - t) / 0.4) ** 2;
const deckHeight = (x, z) => { const t = clamp(x / LENGTH + 0.5, 0, 1); return rocker(t) + thickness(t) * (0.4 + 0.6 * sqrt(max(0, 1 - min(1, abs(z) / halfWidth(t)) ** 3))); };
const swallow = (t, v) => 0.12 * (1 - abs(v)) * (1 - smooth(0, 0.20, t));

function buildBoard(m) {
  const fixed = () => [0, 1, 0, 0, 0, 0, 0, 0];
  const place = side => (u, v, o) => {
    const t = 1 - (1 - v) ** 1.25, q = sin((u - 0.5) * PI), w = halfWidth(t), k = side > 0 ? 0.4 + 0.6 * sqrt(max(0, 1 - abs(q) ** 3)) : 0.4 - 0.4 * sqrt(max(0, 1 - abs(q) ** 4));
    return o.set((t - 0.5) * LENGTH + swallow(t, q), rocker(t) + thickness(t) * k, q * w);
  };
  for (const side of [1, -1]) m.patch(18, 34, place(side), (p, o, u) => o.set(0, side, 2.5 * (u - 0.5) ** 3 * 8), PAINT.white, null, fixed,
    (u, v, p) => [(side > 0 ? 0.25 : 0.75) + p.z / 0.56 * 0.5, p.x / LENGTH + 0.5]);
  // three fins; their colour comes from a swatch in a corner of the board picture
  for (const [x, z, size, cant] of [[-0.74, 0, 0.105, 0], [-0.56, 0.155, 0.115, 0.16], [-0.56, -0.155, 0.115, -0.16]]) for (const side of [1, -1])
    m.patch(8, 6, (u, v, o) => {
      const chord = size * (1 - 0.72 * v ** 1.6), px = -size * 0.62 * v ** 1.3 + chord * (0.5 - u), foil = 0.0055 * sin(PI * u ** 0.7) * (1 - 0.6 * v) * side;
      return o.set(x + px, rocker(clamp((x + px) / LENGTH + 0.5, 0, 1)) + 0.012 - size * 1.12 * v, z + foil + v * size * cant);
    }, (p, o) => o.set(0, 0, side), PAINT.white, null, fixed, () => [0.02, 0.985]);
}

const paintBoard = () => canvas(1024, 1024, (c, w, h) => {
  const cream = '#fbf0d9', coral = '#ee5a45', teal = '#22a9ad', sun = '#f7b844';
  const X = (z, mid) => (mid + z / 0.56 * 0.5) * w, Y = x => h - (x / LENGTH + 0.5) * h;
  // a line that follows the outline: `k` of the half width, from tail to nose
  const outline = (mid, k, inset, from, to) => {
    c.beginPath();
    for (let i = 0; i <= 60; i++) { const t = lerp(from, to, i / 60); c.lineTo(X(max(0, halfWidth(t) * k - inset), mid), Y((t - 0.5) * LENGTH)); }
    for (let i = 60; i >= 0; i--) { const t = lerp(from, to, i / 60); c.lineTo(X(-max(0, halfWidth(t) * k - inset), mid), Y((t - 0.5) * LENGTH)); }
    c.closePath();
  };
  const band = (mid, x, thick, color, bow) => { c.strokeStyle = color; c.lineWidth = thick / LENGTH * h; c.beginPath(); c.moveTo(X(-0.28, mid), Y(x)); c.quadraticCurveTo(X(0, mid), Y(x + bow), X(0.28, mid), Y(x)); c.stroke(); };
  c.fillStyle = cream; c.fillRect(0, 0, w, h);
  // deck: coral rails, a turquoise pinline, a banded nose and the traction pad
  c.save(); c.beginPath(); c.rect(0, 0, w / 2, h); c.clip();
  c.fillStyle = coral; c.fillRect(0, 0, w / 2, h);
  c.fillStyle = teal; outline(0.25, 1, 0.034, 0, 1); c.fill();
  c.fillStyle = cream; outline(0.25, 1, 0.052, 0, 1); c.fill();
  c.save(); outline(0.25, 1, 0.052, 0, 1); c.clip();
  band(0.25, 0.60, 0.075, coral, 0.16); band(0.25, 0.51, 0.040, teal, 0.16); band(0.25, 0.445, 0.020, sun, 0.16);
  c.restore();
  c.fillStyle = 'rgba(150,104,58,.55)'; c.fillRect(X(0, 0.25) - 2, 0, 4, h);
  for (let i = 0; i < 1500; i++) { const x = spread(-0.5, 0.40), z = spread(-0.17, 0.17); c.fillStyle = `rgba(255,255,255,${spread(0.25, 0.6)})`; c.beginPath(); c.arc(X(z, 0.25), Y(x), spread(1.5, 4), 0, 7); c.fill(); }
  c.fillStyle = '#33363d';
  c.strokeStyle = c.fillStyle; c.lineWidth = 24; c.lineJoin = 'round';                                     // the stroke rounds the corners
  for (const s of [-1, 0, 1]) {
    const pad = [X(s * 0.088, 0.25) - 0.039 / 0.56 * w / 2 + 12, Y(-0.50) + 12, 0.078 / 0.56 * w / 2 - 24, 0.29 / LENGTH * h - 24];
    c.fillRect(...pad); c.strokeRect(...pad);
  }
  c.fillStyle = 'rgba(255,255,255,.10)'; for (let x = -0.78; x < -0.50; x += 0.018) c.fillRect(X(-0.13, 0.25), Y(x), 0.26 / 0.56 * w / 2, 3);
  c.restore();
  // bottom: turquoise with a rising sun of coral and cream stripes
  c.save(); c.beginPath(); c.rect(w / 2, 0, w / 2, h); c.clip();
  c.fillStyle = teal; c.fillRect(w / 2, 0, w / 2, h);
  c.fillStyle = cream; outline(0.75, 1, 0.022, 0, 1); c.fill();
  c.fillStyle = teal; outline(0.75, 1, 0.034, 0, 1); c.fill();
  c.save(); outline(0.75, 1, 0.034, 0, 1); c.clip();
  band(0.75, 0.24, 0.17, coral, 0.20); band(0.75, 0.10, 0.075, cream, 0.20); band(0.75, 0.02, 0.055, coral, 0.20); band(0.75, -0.05, 0.035, sun, 0.20);
  c.restore(); c.restore();
  c.fillStyle = coral; c.fillRect(0, 0, 40, 30);
});

// ---------------------------------------------------------------- shadow on the sand

// Two soft outlines side by side: standing next to the upright board, and running with it. His feet are at the middle of the lower edge;
// the picture covers SHADOW_W metres across and SHADOW_H metres of height, stretched on the ground by the low sun.
const SHADOW_W = 2.4, SHADOW_H = 2.3, STRETCH = Math.hypot(SUN.x, SUN.z) / SUN.y;
const paintShadow = () => canvas(512, 256, (c, w, h) => {
  const X = x => (x / SHADOW_W + 0.5) * w / 2, Y = y => h - (y + 0.15) / SHADOW_H * h, k = h / SHADOW_H;
  const line = (r, ...pts) => { c.lineWidth = 2 * r * k; c.beginPath(); pts.forEach(([x, y], i) => i ? c.lineTo(X(x), Y(y)) : c.moveTo(X(x), Y(y))); c.stroke(); };
  const oval = (x, y, a, b) => { c.beginPath(); c.ellipse(X(x), Y(y), a * k, b * k, 0, 0, 7); c.fill(); };
  c.fillStyle = '#000'; c.fillRect(0, 0, w, h);
  c.lineCap = c.lineJoin = 'round'; c.fillStyle = c.strokeStyle = '#fff';
  c.shadowColor = '#fff'; c.shadowBlur = 0.09 * k; c.shadowOffsetX = 2 * w; c.translate(-2 * w, 0);            // only the soft shadow of each shape lands on the picture
  line(0.06, [-0.09, 0], [-0.07, 0.8]); line(0.06, [0.09, 0], [0.07, 0.8]); line(0.13, [0, 0.85], [0, 1.15]); line(0.05, [0, 1.2], [0, 1.45]); line(0.055, [0.15, 1.2], [0.24, 0.75]); oval(0, 1.58, 0.12, 0.16); oval(-0.27, 1.18, 0.20, 0.95); oval(-0.02, 0.02, 0.20, 0.08); oval(-0.27, 0.27, 0.14, 0.08);
  c.translate(w / 2, 0);
  line(0.06, [0.18, 0.05], [0.12, 0.4], [0, 0.75]); line(0.06, [-0.16, 0.2], [0.02, 0.45], [0, 0.75]); line(0.13, [0, 0.8], [0.06, 1.1]); line(0.05, [0.06, 1.1], [0.09, 1.4]); oval(0.09, 1.50, 0.12, 0.16); oval(0, 0.88, 0.52, 0.22);
});

// ---------------------------------------------------------------- pose: one flat array of numbers per pose

// Offsets into a pose. Angles are radians in YXZ order, positions are metres in group space unless stated otherwise.
const BOARD = 0, PELVIS = 6, BEND = 12, HEAD = 15, HAND = [18, 33], FOOT = [48, 58], MOOD = 68, GRIP = [75, 79], WHOLE = 83, SIZE = 89;
// hand: 0 place in chest space, 3 place in group space, 6 blend between them, 7 palm direction, 10 wrist flex, 11 finger curl, 12 elbow direction (chest space)
// foot: 0 ball of the foot, 3 rotation, 6 toe bend, 7 knee direction
// mood: 0 grin, 1 open mouth, 2 squint, 3 brows up, 4 brows worried, 5 gaze sideways, 6 gaze up
// grip: 0 how firmly the hand holds the board, 1 place of the wrist in board space
// whole: 0 position and 3 rotation of him and the board together; everything else is relative to this
const ANGLES = [3, 4, 5, 9, 10, 11, 12, 13, 14, 15, 16, 17, 51, 52, 53, 61, 62, 63, 86, 87, 88];

const L = 0, R = 1;
const euler = new THREE.Euler(0, 0, 0, 'YXZ'), qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), qc = new THREE.Quaternion();
const va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3(), vd = new THREE.Vector3(), ve = new THREE.Vector3();

let pose;                                            // the array that the writers below fill in
const set3 = (i, a, b, c) => { pose[i] = a; pose[i + 1] = b; pose[i + 2] = c; };
// Every pose starts with boardAt, which also takes `whole` back to the origin.
const boardAt = (x, y, z, rx, ry, rz) => { set3(BOARD, x, y, z); set3(BOARD + 3, rx, ry, rz); wholeAt(0, 0, 0, 0, 0, 0); };
const wholeAt = (x, y, z, rx, ry, rz) => { set3(WHOLE, x, y, z); set3(WHOLE + 3, rx, ry, rz); };
const pelvisAt = (x, y, z, rx, ry, rz) => { set3(PELVIS, x, y, z); set3(PELVIS + 3, rx, ry, rz); };
const bend = (forward, turn, side) => set3(BEND, forward, turn, side);
const headTo = (pitch, yaw, roll) => set3(HEAD, pitch, yaw, roll);
const handInChest = (i, x, y, z) => { set3(HAND[i], x, y, z); pose[HAND[i] + 6] = 0; pose[GRIP[i]] = 0; };
const handInWorld = (i, x, y, z, w) => { set3(HAND[i] + 3, x, y, z); pose[HAND[i] + 6] = w; pose[GRIP[i]] = 0; };
const handOnBoard = (i, x, y, z, w) => { set3(GRIP[i] + 1, x, y, z); pose[GRIP[i]] = w; };
const palm = (i, x, y, z, flex, curl) => { set3(HAND[i] + 7, x, y, z); pose[HAND[i] + 10] = flex; pose[HAND[i] + 11] = curl; };
const elbow = (i, x, y, z) => set3(HAND[i] + 12, x, y, z);
const footAt = (i, x, y, z, rx, ry, rz, toe) => { set3(FOOT[i], x, y, z); set3(FOOT[i] + 3, rx, ry, rz); pose[FOOT[i] + 6] = toe; };
const kneeTo = (i, x, y, z) => set3(FOOT[i] + 7, x, y, z);
const mood = (grin, open, squint, brows, worry) => { pose[MOOD] = grin; pose[MOOD + 1] = open; pose[MOOD + 2] = squint; pose[MOOD + 3] = brows; pose[MOOD + 4] = worry; };
// Foot on the deck, at board coordinates (x, z), following the board that this pose has already placed.
function footOnDeck(i, x, z, yaw, lift) {
  euler.set(pose[3], pose[4], pose[5]); qa.setFromEuler(euler);
  va.set(x, deckHeight(x, z) + 0.002, z).applyQuaternion(qa);
  euler.set(lift, yaw, 0); qb.setFromEuler(euler).premultiply(qa); euler.setFromQuaternion(qb);
  footAt(i, pose[0] + va.x, pose[1] + va.y, pose[2] + va.z, euler.x, euler.y, euler.z, lift);
}

// Shared per-frame inputs of the poses.
// pace: speed over the ground in m/s, depth: how far the group origin is under sea level; both are read from the place of the group.
const now = { t: 0, carve: 0, crouch: 0, speed: 0, spin: 0, look: 0, clock: 0, pace: 0, depth: 0 };

function poseSit() {
  const { t, clock, look } = now, bob = sin(clock * 1.5), sway = sin(clock * 0.9 + 1);
  const hello = smooth(0.45, 0.95, t) * smooth(3.45, 2.95, t), rock = sin(t * 10.5);
  boardAt(0, -0.030 + 0.012 * bob, 0, 0.035 * sway, 0, 0.045 + 0.018 * sin(clock * 1.5 + 0.8));
  pelvisAt(-0.14, 0.168 + 0.012 * bob, 0, -0.10 + 0.012 * bob, PI / 2, 0.02 * sway);
  bend(0.20 + 0.015 * sin(clock * 1.9), 0.05 * hello, 0.05 * sway - 0.06 * hello);
  headTo(0.02 + 0.03 * sin(clock * 0.7), PI / 2 + 0.10 * sin(clock * 0.45) * (1 - hello) - 0.5 * look, 0.10 * hello + 0.03 * sway);
  handInChest(L, 0.13, -0.24, 0.20); handInWorld(L, 0.155, 0.150 + 0.01 * bob, -0.135, 1); palm(L, 0, -1, 0.1, 0.30, 0.35); elbow(L, 0.8, -0.3, -0.7);
  handInChest(R, -0.365 - 0.060 * rock, 0.350, 0.12); handInWorld(R, 0.150, 0.150 + 0.01 * bob, 0.125, 1 - hello);
  palm(R, hello, -1 + hello, 0, 0.30 * (1 - hello) - 0.10 * hello, 0.35 - 0.32 * hello); elbow(R, -0.9, -0.55 - 0.3 * hello, -0.7 * (1 - hello));
  footAt(L, 0.27, -0.285, -0.33 + 0.02 * sway, 0.45, 1.75, 0, 0); footAt(R, 0.25, -0.285, 0.33 + 0.02 * sway, 0.45, 1.39, 0, 0);
  kneeTo(L, 0.75, 0.55, -0.35); kneeTo(R, 0.75, 0.55, 0.35);
  mood(0.25 + 0.75 * hello, 0, 0.1 + 0.3 * hello, 0.1 + 0.5 * hello, 0);
}

function posePaddle() {
  const { t, look } = now, beat = t * 5.2;
  boardAt(0, 0.008 * sin(beat * 2), 0, 0.05 * sin(beat), 0, 0.025 + 0.012 * sin(beat * 2));
  pelvisAt(-0.30, 0.185, 0, PI / 2 - 0.06, PI / 2, 0.05 * sin(beat));
  bend(-0.52, 0, 0.09 * sin(beat));
  headTo(-0.05, PI / 2 - 0.4 * look, 0.05 * sin(beat));
  for (let i = 0; i < 2; i++) {
    const s = i === L ? -1 : 1, a = beat + (i === L ? 0 : PI), high = max(0, sin(a));
    handInWorld(i, 0.28 + 0.36 * cos(a), sin(a) > 0 ? 0.03 + 0.26 * sin(a) : 0.03 + 0.28 * sin(a), s * (0.29 + 0.13 * high), 1);
    palm(i, -0.5, -0.8, 0, 0.15 + 0.35 * high, 0.12); elbow(i, i === L ? 0.7 : -0.7, 0.2, -0.75);
    footAt(i, -1.16, 0.125 + 0.04 * sin(beat + i * PI), s * 0.075, 2.75, PI / 2, 0, 0); kneeTo(i, 0.1, -0.2, s);
  }
  mood(0.35, 0, 0.3, 0, 0);
}

function posePush() {                                // hands on the rails, hips rising, feet about to land
  boardAt(0, 0, 0, 0, 0, 0.02);
  pelvisAt(-0.24, 0.44, 0, 1.15, 1.35, 0); bend(0.10, 0, 0); headTo(-0.05, PI / 2, 0);
  for (let i = 0; i < 2; i++) { const s = i === L ? -1 : 1; handInWorld(i, 0.22, 0.10, s * 0.19, 1); palm(i, 0, -1, 0, -0.9, 0.05); elbow(i, i === L ? 0.5 : -0.5, 0.2, -0.8); }
  footOnDeck(L, -0.30, -0.04, 1.4, 0.7); footOnDeck(R, -0.62, 0.05, 1.4, 0.8);
  kneeTo(L, 0.8, -0.5, -0.2); kneeTo(R, 0.8, -0.5, 0.2);
  mood(0.2, 0.15, 0.4, 0, 0);
}

function poseRide() {
  const { carve: k, crouch: c, speed, look, clock } = now, up = max(0, -k), down = max(0, k), hum = speed * 0.006;
  const bob = 0.008 * sin(clock * 2.6) + hum * sin(clock * 17), roll = 0.24 * k, lean = 0.42 * k;
  boardAt(0, 0, 0, roll, 0, 0.02 + 0.02 * sin(clock * 2.1) * speed);
  const height = lerp(0.705, 0.480, c) + bob - 0.045 * abs(k), px = lerp(-0.035, -0.03, c), pz = lerp(-0.035, -0.02, c);
  pelvisAt(px, height * cos(lean), pz + height * sin(lean), lerp(0.16, 0.36, c) + 0.25 * k, lerp(0.42, 0.82, c) + 0.10 * k, -lerp(0.13, 0.20, c));
  bend(lerp(0.34, 0.44, c) - 0.10 * k + 0.015 * sin(clock * 2.0), lerp(0.14, 0.16, c) - 0.22 * k, -lerp(0.20, 0.12, c) - 0.16 * k);
  headTo(lerp(0.02, -0.04, c) - 0.05 * k, 1.42 - 0.5 * look - 0.12 * k, -0.02 + 0.10 * k);
  const life = 0.012 * sin(clock * 2.6 + 0.7), life2 = 0.012 * sin(clock * 2.2 + 2.0);
  handInChest(L, 0.175 + 0.28 * up + 0.22 * down, 0.070 + life + 0.10 * up + 0.13 * down, 0.405 - 0.12 * up - 0.12 * down);
  handInChest(R, -0.060 - 0.27 * up - 0.32 * down, 0.020 + life2 + 0.16 * up - 0.25 * down, 0.375 - 0.06 * up - 0.22 * down);
  palm(L, 0, -1, 0.15, 0.38 - 0.30 * up, 0.42 - 0.25 * up); palm(R, 0, -1, 0.15, 0.28 - 0.22 * (up + down), 0.36 - 0.28 * (up + down));
  elbow(L, 0.70, -0.85, -0.15); elbow(R, -0.85, -0.65 + 0.5 * down, -0.35 - 0.5 * down);
  footOnDeck(L, 0.33, 0.045, 1.05, 0); footOnDeck(R, -0.29, 0.030, 0.98, lerp(0.45, 0.95, c));
  kneeTo(L, 0.92, 0.10, 0.38 + 0.3 * k); kneeTo(R, 0.88, -0.35, 0.42 + 0.3 * k);
  mood(0.30 + 0.45 * abs(k) * speed + 0.15 * speed, 0, 0.15 + 0.15 * c, 0.05, 0);
}

function poseTuck() {                                // in the air: knees up, back hand on the rail between the feet, front arm high
  boardAt(0, 0.05, 0.02, -0.30, 0, 0.20);
  pelvisAt(-0.10, 0.50, -0.13, 0.52, 0.52, -0.05); bend(0.72, 0.10, -0.10); headTo(-0.08, 1.12, 0.12);
  handInChest(L, 0.44, 0.36, 0.02); pose[HAND[L] + 6] = 0; palm(L, 0.1, -1, 0.35, 0.05, 0.12); elbow(L, 0.6, -0.6, -0.6);
  handInWorld(R, 0.02, 0.165, 0.275, 1); palm(R, 0, 0.1, -1, 0.55, 1.05); elbow(R, -0.8, 0.1, 0.1);
  footOnDeck(L, 0.31, 0.02, 0.85, 0); footOnDeck(R, -0.29, 0.02, 0.60, 0.10);
  kneeTo(L, 0.75, 0.35, 0.45); kneeTo(R, -0.35, 0.35, 0.75);
  mood(1, 0.12, 0.30, 0.55, 0);
}
function poseOpen() {                                // arms spread, legs reaching for the landing
  poseRide();
  pose[PELVIS + 1] = 0.60;
  handInChest(L, 0.50, 0.14, 0.18); handInChest(R, -0.50, 0.17, 0.06); palm(L, 0, -1, 0, 0.1, 0.05); palm(R, 0, -1, 0, 0.1, 0.05);
  elbow(L, 0.2, -0.8, -0.6); elbow(R, -0.2, -0.8, -0.6);
  mood(1, 0, 0.2, 0.45, 0);
}

function poseCelebrate() {
  const { t, clock, look } = now, beat = t * 6.6, hop = abs(sin(beat)), pump = sin(beat * 2);
  boardAt(0, 0, 0, 0.03 * sin(clock * 1.7), 0, 0.02);
  pelvisAt(-0.01, 0.660 + 0.035 * hop, -0.02, 0.05, 1.05, 0.05 * sin(beat));
  bend(-0.06, 0.30, 0.07 * sin(beat)); headTo(-0.10, 1.00 - 0.5 * look, 0.10 * sin(beat));
  handInChest(L, 0.325 + 0.02 * pump, 0.520 + 0.035 * pump, 0.09); handInChest(R, -0.325 + 0.02 * pump, 0.520 - 0.035 * pump, 0.09);
  palm(L, 1, 0.1, 0.1, 0.05, 1.15); palm(R, 1, 0.1, 0.1, 0.05, 1.15); elbow(L, 0.9, -0.1, -0.35); elbow(R, -0.9, -0.1, -0.35);
  footOnDeck(L, 0.31, 0.05, 1.05, 0); footOnDeck(R, -0.27, 0.03, 0.95, 0.22);
  kneeTo(L, 0.85, 0.1, 0.45); kneeTo(R, 0.75, -0.1, 0.60);
  mood(1, 0.22 * hop, 0.35, 0.6, 0);
}

function poseWobble() {                              // arms windmilling, weight going over the heels
  const { t } = now, a = t * 17, tip = smooth(0.1, 0.6, t);
  boardAt(0, 0, 0, -0.10 * tip + 0.10 * sin(t * 13), 0, 0.10 * tip);
  pelvisAt(-0.02 - 0.03 * sin(t * 11), 0.70, -0.03 - 0.16 * tip, 0.05 - 0.45 * tip, 0.55, 0.12 * sin(t * 12));
  bend(0.25 + 0.25 * sin(t * 12 + 1), 0.2, 0.15 * sin(t * 12)); headTo(-0.05 - 0.2 * tip, 1.15, 0.15 * sin(t * 12));
  for (let i = 0; i < 2; i++) {
    const s = i === L ? 1 : -1, b = a + (i === L ? 0 : PI);
    handInChest(i, s * 0.36, 0.15 + 0.40 * sin(b), 0.36 * cos(b)); palm(i, 0, -1, 0, 0, 0); elbow(i, s * 0.8, -0.3, -0.5);
  }
  footOnDeck(L, 0.33, 0.045, 1.05, -0.25 * tip); footOnDeck(R, -0.29, 0.03, 0.98, 0.1);
  kneeTo(L, 0.8, 0.2, 0.5); kneeTo(R, 0.6, 0, 0.7);
  mood(0, 1, 0, 1, 1);
}
function poseFlop() {                                // bottom first into the water, socks in the air
  const u = clamp((now.t - 0.5) / 1.1, 0, 1), y = 0.70 + 0.95 * u - 2.75 * u * u, z = -0.19 - 0.62 * u, tilt = -0.45 - 1.05 * smooth(0, 0.7, u);
  boardAt(0.55 * u, 0.62 * sin(min(1, u * 1.25) * PI) - 0.02, 0.62 * u, 5.4 * smooth(0, 0.85, u) * 1.163, 0.7 * u, 0.55 * sin(u * PI));
  pelvisAt(-0.03 - 0.25 * u, y, z, tilt, 0.55, 0.15 * u); bend(0.55, 0, 0); headTo(tilt * 0.5, 0.95, 0.1);
  handInChest(L, 0.40, 0.36 + 0.05 * sin(now.t * 19), 0.16); handInChest(R, -0.40, 0.36 - 0.05 * sin(now.t * 19), 0.16);
  palm(L, 0, 0, 1, 0, 0); palm(R, 0, 0, 1, 0, 0); elbow(L, 0.8, -0.3, -0.4); elbow(R, -0.8, -0.3, -0.4);
  const kick = 0.10 * sin(now.t * 15), rise = smooth(0, 0.55, u);
  footAt(L, 0.22 + 0.12 * u, y + lerp(-0.62, 0.46 + kick, rise), z + lerp(0.22, 0.50, rise), -1.1 * rise, 0.75, 0, 0);
  footAt(R, -0.26 - 0.05 * u, y + lerp(-0.62, 0.40 - kick, rise), z + lerp(0.22, 0.52, rise), -1.1 * rise, 0.45, 0, 0);
  kneeTo(L, 0.5, 0.5, 0.6); kneeTo(R, 0.1, 0.5, 0.8);
  mood(0, 1, 0, 1, 1);
}

// ---- on the beach: the group origin is on the ground, the board is on his left

function poseStand() {
  const { t, clock, look } = now;
  const hello = smooth(0.35, 0.80, t) * smooth(3.55, 2.95, t), rock = sin((t - 0.5) * 10), sway = sin(clock * 0.9), breath = sin(clock * 1.9);
  const wait = t % 8, sea = smooth(5.0, 5.5, wait) * smooth(7.2, 6.7, wait);         // now and then he looks at the waves
  euler.set(0.055 + 0.006 * sway, PI + 0.12, PI / 2 - 0.09); va.set(0.95, 0, 0).applyQuaternion(qa.setFromEuler(euler));
  boardAt(0.02 + va.x, -0.020 + va.y, -0.415 + va.z, euler.x, euler.y, euler.z);
  pelvisAt(-0.010, 0.796 - 0.004 * hello, -0.050 + 0.012 * sway, 0.0, PI / 2 - 0.10, 0.12 + 0.02 * sway);
  bend(0.03 + 0.012 * breath, 0.02 - 0.06 * hello, -0.17 - 0.03 * sway + 0.05 * hello);
  headTo(-0.03 * hello - 0.04 * sea, PI / 2 - 0.5 * look * (1 - sea) + 0.75 * sea, 0.06 + 0.08 * hello + 0.02 * sway);
  handInChest(L, 0.40, -0.10, 0.10); handOnBoard(L, 0.005, 0.082, 0.185, 1); palm(L, -1, 0.1, 0.25, 0.15, 0.62); elbow(L, 0.65, -0.95, 0.10);
  handInChest(R, lerp(-0.225, -0.385 - 0.085 * rock, hello), lerp(-0.335, 0.345, hello), lerp(0.050, 0.13, hello));
  palm(R, 0.7 + 0.3 * hello, -0.05 * (1 - hello), 0.7 * (hello - 1), 0.05 - 0.15 * hello, 0.32 - 0.29 * hello); elbow(R, -0.8, -0.45 - 0.4 * hello, -0.7 * (1 - hello));
  footAt(L, 0.085, 0, -0.110, 0, PI / 2 + 0.14, 0, 0); footAt(R, 0.205, 0, 0.190, 0, PI / 2 - 0.50, 0, 0);
  kneeTo(L, 1, 0, -0.05); kneeTo(R, 1, 0, 0.35);
  mood(0.62 + 0.38 * hello, 0, 0.12 + 0.28 * hello, 0.15 + 0.5 * hello, 0);
}

// One running stride: place of the ball of the foot ahead of the hip and above the ground, and the pitch of the foot (heel up), by phase.
// From 0 to PLANT the foot is on the ground. The forward place is for a speed of FAST metres per second.
const STRIDE = 0.56, PLANT = 0.24, FAST = 6, SWEEP = FAST * STRIDE * PLANT;
const strideX = curve(PLANT, 0.34 - SWEEP, 0.33, -0.56, 0.44, -0.40, 0.57, -0.04, 0.70, 0.32, 0.83, 0.53, 0.93, 0.49, 1, 0.34);
const strideY = curve(PLANT, 0, 0.33, 0.17, 0.44, 0.36, 0.57, 0.36, 0.70, 0.34, 0.83, 0.21, 0.93, 0.07, 1, 0);
const stridePitch = curve(PLANT, 0.95, 0.33, 1.45, 0.44, 1.75, 0.57, 1.15, 0.70, 0.35, 0.83, -0.12, 0.93, -0.12, 1, 0);

function poseRun() {
  const phase = now.t / STRIDE, pace = min(now.pace / FAST, 1.2), wade = smooth(0, 0.35, now.depth), a = phase * 2 * PI;
  const swing = sin(a + 0.55), bounce = cos(2 * (a - PLANT * PI));                 // swing: 1 when the left leg is ahead; bounce: 1 when a foot carries him
  boardAt(0.07, 0.905 - 0.022 * bounce, -0.255, PI / 2 - 0.05, PI / 2 - 0.10 + 0.03 * swing, PI / 2 + 0.05 + 0.02 * sin(2 * a));
  pelvisAt(0, 0.700 - 0.030 * bounce, 0, 0.22, PI / 2 - 0.14 * swing, 0.05 * sin(a));
  bend(0.14 + 0.03 * bounce, 0.26 * swing, 0.03);
  headTo(0.05 + 0.03 * bounce, PI / 2 - 0.4 * now.look, 0.02 * swing);
  handInChest(L, 0.20, -0.45, 0.02); handOnBoard(L, 0.02, -0.035, 0.215, 1); palm(L, 0, 0.2, 1, 0.05, 1.2); elbow(L, 0.8, -0.3, -0.6);
  handInChest(R, -0.225 + 0.06 * max(0, swing), -0.13 + 0.20 * max(0, swing) + 0.05 * max(0, -swing), 0.10 + 0.27 * swing); palm(R, 0, 0, -1, 0.1, 1.15); elbow(R, -0.45, -0.4, -1);
  for (let i = 0; i < 2; i++) {
    const s = i === L ? -1 : 1, f = phase + (i === L ? 0 : 0.5), k = f - Math.floor(f), down = k < PLANT;
    const lift = down ? 0 : strideY(k) * (0.55 + 0.45 * min(pace, 1)) + 0.13 * wade * sin(PI * (k - PLANT) / (1 - PLANT)), heel = down ? 0.95 * smooth(0.45, 1, k / PLANT) : stridePitch(k);
    footAt(i, (down ? 0.34 - SWEEP * k / PLANT : strideX(k)) * pace, lift, s * 0.075, heel, PI / 2 - s * 0.06, 0, down ? heel : max(0, heel) * smooth(0.40, PLANT, k));
    kneeTo(i, 1, 0.45, s * 0.12);
  }
  mood(0.85, 0.15, 0.2, 0.35, 0);
}

function poseThrow() {                               // pushing off, the board held flat in front of him
  const level = now.depth;
  boardAt(0.94, level + 0.30, 0, 0, 0, 0.02);
  pelvisAt(0.06, 0.70, 0, 0.55, PI / 2 - 0.10, 0); bend(0.42, 0.08, 0); headTo(0.10, PI / 2, 0);
  for (let i = 0; i < 2; i++) { const s = i === L ? -1 : 1; handInWorld(i, 0.70, level + 0.36, s * 0.22, 1); handOnBoard(i, -0.24, 0.070, s * 0.21, 1); palm(i, 0, -0.6, -s * 0.8, -0.3, 0.8); elbow(i, -s * 0.8, 0.2, -0.6); }
  footAt(L, -0.16, 0.18, -0.085, 1.0, PI / 2, 0, 0); footAt(R, -0.40, 0, 0.075, 0.95, PI / 2, 0, 0.95);
  kneeTo(L, 1, -0.4, -0.1); kneeTo(R, 1, -0.2, 0.1);
  mood(0.6, 0.6, 0.1, 0.7, 0);
}
function poseLeap() {                                // flat in the air over the board, legs trailing
  const level = now.depth;
  boardAt(0.34, level, 0, 0, 0, 0.03);
  pelvisAt(-0.18, level + 0.62, 0, 1.56, PI / 2, 0); bend(-0.12, 0, 0); headTo(0.02, PI / 2, 0);
  for (let i = 0; i < 2; i++) { const s = i === L ? -1 : 1; handInWorld(i, 0.38, level + 0.07, s * 0.22, 1); handOnBoard(i, 0.06, 0.070, s * 0.21, 1); palm(i, 0, -0.6, -s * 0.8, -0.5, 0.7); elbow(i, -s * 0.8, 0.2, -0.6); }
  footAt(L, -0.92, level + 0.52, -0.14, 2.7, PI / 2, 0, 0); footAt(R, -0.86, level + 0.84, 0.13, 2.3, PI / 2, 0, 0);
  kneeTo(L, 0.1, -1, -0.2); kneeTo(R, 0.1, -1, 0.2);
  mood(0.8, 0.5, 0.2, 0.6, 0);
}
function poseLie() {                                 // the moment at which paddling starts
  const t = now.t;
  now.t = 0; posePaddle(); now.t = t;
}

// ---- under the white water; the poses are relative to the board, `whole` takes both down

function posePress() {                               // arms straight, a foot on the tail, the other leg in the air
  boardAt(0, 0, 0, 0, 0, 0);
  pelvisAt(-0.36, 0.50, 0, 1.30, PI / 2, 0); bend(-0.10, 0, 0); headTo(0.20, PI / 2, 0);
  for (let i = 0; i < 2; i++) { const s = i === L ? -1 : 1; handInWorld(i, 0.20, 0.10, s * 0.215, 1); palm(i, 0, -0.8, -s * 0.6, -0.8, 0.7); elbow(i, -s * 0.5, 0.2, -0.8); }
  footOnDeck(R, -0.62, 0.05, 1.5, 0.95); kneeTo(R, 0.7, 0.05, 0.75);
  footAt(L, -1.02, 0.80, -0.09, 2.25, PI / 2, 0, 0); kneeTo(L, 0.3, -1, -0.1);
  mood(0.1, 0, 0.6, 0, 0);
}
function poseGlide() {                               // flat and long, chest on the deck, holding the rails
  const kick = 0.05 * sin(now.t * 11);
  boardAt(0, 0, 0, 0, 0, 0);
  pelvisAt(-0.32, 0.185 + 0.2 * kick, 0, PI / 2 - 0.02, PI / 2, 0); bend(-0.20, 0, 0); headTo(0.55, PI / 2, 0);
  for (let i = 0; i < 2; i++) {
    const s = i === L ? -1 : 1;
    handInWorld(i, 0.27, 0.10, s * 0.215, 1); palm(i, 0, -0.7, -s * 0.7, -0.4, 0.8); elbow(i, -s * 0.9, 0.3, -0.5);
    footAt(i, -1.17, 0.155 + kick, s * 0.055, 2.95, PI / 2, 0, 0); kneeTo(i, 0.1, -0.2, s);
  }
  mood(0.1, 0, 1, 0, 0);
}
const duckDepth = curve(0, 0, 0.05, 0.00, 0.13, -0.16, 0.29, -0.93, 0.60, -1.04, 0.90, -1.04, 1.07, -0.16, 1.14, 0.05, 1.20, 0);
const duckPitch = curve(0, 0, 0.12, -0.52, 0.30, -0.24, 0.60, 0, 0.88, 0.16, 1.03, 0.48, 1.20, 0);

function poseFlail() {                               // arms and legs everywhere
  const a = now.t * 15;
  boardAt(0.12 * sin(a * 0.4), -0.16, 0, 0.35 * sin(a * 0.5), 0.35 * sin(a * 0.45 + 1), 0.35 * sin(a * 0.4 + 2));
  pelvisAt(-0.26, 0.42, 0, 1.25 + 0.35 * sin(a * 0.55), PI / 2, 0.3 * sin(a * 0.5)); bend(-0.15 + 0.4 * sin(a * 0.6), 0.3 * sin(a * 0.5), 0); headTo(-0.1, PI / 2, 0.4 * sin(a * 0.7));
  for (let i = 0; i < 2; i++) {
    const s = i === L ? 1 : -1, b = a + (i === L ? 0 : 2.2);
    handInChest(i, s * 0.36, 0.22 + 0.32 * sin(b), 0.32 * cos(b)); palm(i, 0, -1, 0, 0, 0); elbow(i, s * 0.8, -0.3, -0.5);
    footAt(i, -0.80 + 0.14 * cos(b), 0.45 + 0.32 * sin(b), -s * (0.24 + 0.08 * cos(b)), 2.2, PI / 2, 0, 0); kneeTo(i, 0.4, -0.9, -s * 0.5);
  }
  mood(0, 1, 0, 1, 1);
}
function poseShake() {                               // propped on his arms, shaking the water off
  const t = now.t, shake = sin((t - 0.86) * 32) * smooth(0.86, 0.94, t) * smooth(1.36, 1.22, t);
  boardAt(0, 0, 0, 0.06 * sin(t * 16), 0, 0.02);
  pelvisAt(-0.30, 0.185, 0, PI / 2 - 0.10, PI / 2, 0); bend(-0.72, 0, 0); headTo(0.12, PI / 2 + 0.55 * shake, 0.16 * shake);
  for (let i = 0; i < 2; i++) { const s = i === L ? -1 : 1; handInWorld(i, 0.24, 0.10, s * 0.215, 1); palm(i, 0, -0.8, -s * 0.6, -0.7, 0.7); elbow(i, -s * 0.7, 0.2, -0.7); footAt(i, -1.18, 0.125, s * 0.085, 2.75, PI / 2, 0, 0); kneeTo(i, 0.1, -0.2, s); }
  mood(0.55, 0, 1, 0.1, 0.2);
}

// ---------------------------------------------------------------- skeleton solver

const basisM = new THREE.Matrix4(), bx = new THREE.Vector3(), by = new THREE.Vector3(), bz = new THREE.Vector3();
// Rotation whose X axis is d and whose Z axis is as close to n as possible.
function basis(q, d, n) {
  bx.copy(d).normalize(); by.crossVectors(n, bx).normalize(); bz.crossVectors(bx, by);
  return q.setFromRotationMatrix(basisM.makeBasis(bx, by, bz));
}
const restV = name => new THREE.Vector3(...REST[name]);
const RIG = [1, -1].map((s, i) => {
  const n = i ? 'R' : 'L', armDir = new THREE.Vector3(s * S, -S, 0), palmDir = new THREE.Vector3(-s * S, -S, 0);
  const hip = restV('hip' + n), ankle = restV('foot' + n), legDir = ankle.clone().sub(hip), legLength = legDir.length(); legDir.normalize();
  const inverse = (d, z) => basis(new THREE.Quaternion(), d, z).invert();
  return {
    n, arm: { names: ['shoulder', 'upper', 'elbow', 'fore'].map(b => BONE[b + n]), a: UPPER, b: FORE, inverse: inverse(armDir, new THREE.Vector3().crossVectors(armDir, new THREE.Vector3(0, 0, -1))) },
    leg: { names: ['hip', 'thigh', 'knee', 'shin'].map(b => BONE[b + n]), a: legLength * KNEE, b: legLength * (1 - KNEE), inverse: inverse(legDir, new THREE.Vector3().crossVectors(legDir, new THREE.Vector3(0, 0, 1))) },
    hand: BONE['hand' + n], finger: BONE['finger' + n], tip: BONE['tip' + n], foot: BONE['foot' + n], toe: BONE['toe' + n],
    handInverse: inverse(armDir, palmDir), handAxis: new THREE.Vector3().crossVectors(armDir, palmDir),
    shoulder: restV('shoulder' + n).sub(restV('chest')), hip: hip.sub(restV('pelvis')),
    toFinger: restV('finger' + n).sub(restV('hand' + n)), toTip: restV('tip' + n).sub(restV('finger' + n)),
    toAnkle: ankle.clone().sub(new THREE.Vector3(s * FOOT_X, 0, BALL_Z)), toToe: restV('toe' + n).sub(ankle),
  };
});
const offset = (a, b) => restV(b).sub(restV(a));
const TO = { spine: offset('pelvis', 'spine'), chest: offset('spine', 'chest'), neck: offset('chest', 'neck'), head: offset('neck', 'head'), hair: offset('head', 'hair'), hem: offset('pelvis', 'hem') };
const FEATURES = ['eyeL', 'eyeR', 'lidL', 'lidR', 'lowL', 'lowR', 'browL', 'browR'].map(n => ({ n, i: BONE[n], at: offset('head', n), side: n.endsWith('L') ? 1 : -1 }));
const X_AXIS = new THREE.Vector3(1, 0, 0), Y_AXIS = new THREE.Vector3(0, 1, 0);

// Two-bone limb from `root` to `target`, bending towards `pole`. The first bone and the joint each get a helper bone that takes
// half of the rotation, which keeps shoulders, hips, elbows and knees full when they bend.
const dir = new THREE.Vector3(), out = new THREE.Vector3(), hinge = new THREE.Vector3(), joint = new THREE.Vector3(), seg = new THREE.Vector3();
function limb(bones, l, parentQ, root, target, pole) {
  dir.subVectors(target, root);
  const len = clamp(dir.length(), abs(l.a - l.b) + 0.03, (l.a + l.b) * 0.998); dir.normalize();
  out.copy(pole).addScaledVector(dir, -pole.dot(dir)).normalize();
  const c = (l.a * l.a + len * len - l.b * l.b) / (2 * l.a * len), s = sqrt(max(0, 1 - c * c));
  joint.copy(root).addScaledVector(dir, c * l.a).addScaledVector(out, s * l.a);
  hinge.crossVectors(dir, out);
  const half = l.names[0], first = l.names[1], mid = l.names[2], second = l.names[3];
  basis(bones[first].quaternion, seg.subVectors(joint, root), hinge).multiply(l.inverse);
  target.copy(root).addScaledVector(dir, len);
  basis(bones[second].quaternion, seg.subVectors(target, joint), hinge).multiply(l.inverse);
  bones[half].position.copy(root); bones[first].position.copy(root); bones[mid].position.copy(joint); bones[second].position.copy(joint);
  bones[half].quaternion.copy(parentQ).slerp(bones[first].quaternion, 0.5);
  bones[mid].quaternion.copy(bones[first].quaternion).slerp(bones[second].quaternion, 0.5);
}

function solve(p, bones, board, lag, blink, clock) {
  const pelvis = bones[BONE.pelvis], spine = bones[BONE.spine], chest = bones[BONE.chest], neck = bones[BONE.neck], head = bones[BONE.head], hair = bones[BONE.hair], hem = bones[BONE.hem];
  pelvis.position.fromArray(p, PELVIS); pelvis.quaternion.setFromEuler(euler.set(p[9], p[10], p[11]));
  spine.position.copy(TO.spine).applyQuaternion(pelvis.quaternion).add(pelvis.position);
  spine.quaternion.setFromEuler(euler.set(p[12] * 0.5, p[13] * 0.5, p[14] * 0.5)).premultiply(pelvis.quaternion);
  chest.position.copy(TO.chest).applyQuaternion(spine.quaternion).add(spine.position);
  chest.quaternion.setFromEuler(euler.set(p[12], p[13], p[14])).premultiply(pelvis.quaternion);
  chest.scale.setScalar(1 + 0.008 * sin(clock * 2.0));
  neck.position.copy(TO.neck).applyQuaternion(chest.quaternion).add(chest.position);
  head.quaternion.setFromEuler(euler.set(p[HEAD], p[HEAD + 1], p[HEAD + 2]));
  neck.quaternion.copy(chest.quaternion).slerp(head.quaternion, 0.33);
  head.position.copy(TO.head).applyQuaternion(neck.quaternion).add(neck.position);
  head.scale.setScalar(HEAD_SIZE); hair.scale.setScalar(HEAD_SIZE);
  hair.position.copy(TO.hair).multiplyScalar(HEAD_SIZE); hair.position.y += lag.hairY.at; hair.position.applyQuaternion(head.quaternion).add(head.position);
  hair.quaternion.setFromEuler(euler.set(lag.hairZ.at, 0, -lag.hairX.at)).multiply(head.quaternion);
  hem.position.copy(TO.hem); hem.position.y += lag.hemY.at; hem.position.applyQuaternion(pelvis.quaternion).add(pelvis.position);
  hem.quaternion.setFromEuler(euler.set(lag.hemZ.at, 0, -lag.hemX.at)).multiply(pelvis.quaternion);

  const gx = p[MOOD + 5], gy = p[MOOD + 6], squint = p[MOOD + 2], raise = p[MOOD + 3], worry = p[MOOD + 4], wide = p[MOOD + 1];
  for (const f of FEATURES) {
    const bone = bones[f.i];
    bone.position.copy(f.at); bone.quaternion.copy(head.quaternion);
    if (f.n[0] === 'e') bone.quaternion.multiply(qa.setFromEuler(euler.set(-gy, gx, 0)));
    else if (f.n[0] === 'b') { bone.position.y += 0.0065 * raise + 0.002 * worry; bone.position.z += 0.001 * raise; bone.quaternion.multiply(qa.setFromEuler(euler.set(0, 0, f.side * (-0.05 * raise - 0.22 * worry)))); }
    else bone.quaternion.multiply(qa.setFromAxisAngle(X_AXIS, f.n[1] === 'i' ? lerp(-0.16 * max(raise, wide) + 0.14 * squint, 0.80, blink) : -0.30 * squint - 0.12 * blink));
    bone.scale.setScalar(HEAD_SIZE); bone.position.multiplyScalar(HEAD_SIZE).applyQuaternion(head.quaternion).add(head.position);
  }

  for (let i = 0; i < 2; i++) {
    const r = RIG[i], h = HAND[i], f = FOOT[i];
    // arm
    vb.fromArray(p, h).applyQuaternion(chest.quaternion).add(chest.position); vc.fromArray(p, h + 3); vb.lerp(vc, p[h + 6]);
    vb.lerp(vc.fromArray(p, GRIP[i] + 1).applyQuaternion(board.quaternion).add(board.position), p[GRIP[i]]);
    va.copy(r.shoulder).applyQuaternion(chest.quaternion).add(chest.position);
    vd.subVectors(vb, va).normalize().applyQuaternion(qa.copy(chest.quaternion).invert());
    va.add(ve.set(vd.x * -0.012, 0.050 * smooth(-0.1, 1, vd.y), 0.022 * max(0, vd.z)).applyQuaternion(chest.quaternion));
    limb(bones, r.arm, chest.quaternion, va, vb, vc.fromArray(p, h + 12).applyQuaternion(chest.quaternion));
    const wrist = bones[r.hand], finger = bones[r.finger], tip = bones[r.tip];
    wrist.position.copy(vb);
    basis(wrist.quaternion, seg, vc.fromArray(p, h + 7)).multiply(r.handInverse).multiply(qa.setFromAxisAngle(r.handAxis, p[h + 10]));
    finger.position.copy(r.toFinger).applyQuaternion(wrist.quaternion).add(vb);
    finger.quaternion.copy(wrist.quaternion).multiply(qa.setFromAxisAngle(r.handAxis, p[h + 11] * 1.15));
    tip.position.copy(r.toTip).applyQuaternion(finger.quaternion).add(finger.position);
    tip.quaternion.copy(finger.quaternion).multiply(qa.setFromAxisAngle(r.handAxis, p[h + 11] * 1.25));
    // leg
    const foot = bones[r.foot], toe = bones[r.toe];
    foot.quaternion.setFromEuler(euler.set(p[f + 3], p[f + 4], p[f + 5]));
    vb.copy(r.toAnkle).applyQuaternion(foot.quaternion); vb.x += p[f]; vb.y += p[f + 1]; vb.z += p[f + 2];
    va.copy(r.hip).applyQuaternion(pelvis.quaternion).add(pelvis.position);
    limb(bones, r.leg, pelvis.quaternion, va, vb, vc.fromArray(p, f + 7));
    foot.position.copy(vb);
    toe.position.copy(r.toToe).applyQuaternion(foot.quaternion).add(vb);
    toe.quaternion.copy(foot.quaternion).multiply(qa.setFromAxisAngle(X_AXIS, -p[f + 6]));
  }
}

// ---------------------------------------------------------------- the surfer

export function createSurfer() {
  const group = new THREE.Group(), whole = new THREE.Group(), bones = NAMES.map(n => { const b = new THREE.Bone(); b.position.fromArray(REST[n]); whole.add(b); return b; });
  group.add(whole);
  const skeleton = new THREE.Skeleton(bones, NAMES.map(n => new THREE.Matrix4().makeTranslation(-REST[n][0], -REST[n][1], -REST[n][2])));
  const skinned = (mesher, material, tweak) => {
    const g = mesher.geometry(); if (tweak) tweak(g);
    const mesh = new THREE.SkinnedMesh(g, material);
    mesh.bind(skeleton, new THREE.Matrix4()); mesh.frustumCulled = false; group.add(mesh);
    return mesh;
  };
  const make = build => { const m = new Mesher(); build(m); return m; };

  skinned(make(buildBody), soft(THREE.MeshLambertMaterial, { vertexColors: true, side: THREE.DoubleSide }, 0.13, 0.12, 0xffd9c0));
  const skinMat = soft(THREE.MeshStandardMaterial, { vertexColors: true, map: paintFace(), roughness: 0.62 }, 0.10, 0.15, 0xffc2a8);
  const headMesh = skinned(make(m => {
    m.solid(faceField, [-0.11, HEAD_Y - 0.135, -0.13], [0.11, HEAD_Y + 0.29, 0.20], 0.0099, {
      fine: (axis, v) => axis === 0 ? lerp(0.52, 1, smooth(0.036, 0.075, abs(v))) : axis === 1 ? (v > HEAD_Y + 0.035 && v < HEAD_Y + 0.165 ? 0.58 : 1.1) : lerp(1.15, 0.6, smooth(0.05, 0.10, v)), crease: 0.19,
      field: everything, weights: headWeights, color: PAINT.white, warmth: 0.62, uv: faceUV, keep: (x, y, z) => hairField(x, y, z) > -0.012 && (y > 1.335 || (fromCollar(x, y, z) < COLLAR.r - 0.004 && aboveCollar(y, z) > -0.04)),
    });
    const pink = C(0xffeae3);
    for (const s of [1, -1]) m.solid(earField, [s > 0 ? 0.066 : -0.125, HEAD_Y + 0.045, -0.03], [s > 0 ? 0.125 : -0.066, HEAD_Y + 0.148, 0.055], 0.0050, { field: (x, y, z) => min(earField(x, y, z), faceField(x, y, z)), weights: only('head'), color: pink, warmth: 0.62, uv: () => [0.5, 0.99] });
    buildBrows(m); buildLids(m);
  }), skinMat, g => {
    const p = g.attributes.position, chin = shape => new THREE.Float32BufferAttribute(Float32Array.from({ length: p.count * 3 }, (_, i) => {
      const j = i / 3 | 0, y = p.getY(j) - HEAD_Y, z = p.getZ(j) - HEAD_Z, w = jawWeight(y, z) * shape.jaw, x = p.getX(j);
      const cheek = 0.0045 * shape.corner / 0.0082 * exp(-(((abs(x) - 0.047) / 0.020) ** 2) - ((y - 0.096) / 0.022) ** 2) * smooth(0.02, 0.06, z) * (shape.corner > 0 ? 1 : 0);
      return i % 3 === 1 ? -w + cheek * 0.8 : i % 3 === 2 ? -w * 0.25 + cheek : 0;
    }), 3);
    g.morphAttributes.position = [chin(MOUTHS[1]), chin(MOUTHS[2])]; g.morphTargetsRelative = true;
  });
  const mouths = MOUTHS.map(buildMouth);
  const mouthMesh = skinned(mouths[0], soft(THREE.MeshStandardMaterial, { vertexColors: true, roughness: 0.45, side: THREE.DoubleSide }, 0.05, 0.12, 0xff8f70), g => {
    g.morphAttributes.position = [1, 2].map(k => new THREE.Float32BufferAttribute(Float32Array.from(mouths[k].p, (v, i) => v - mouths[0].p[i]), 3)); g.morphTargetsRelative = true;
  });
  skinned(make(buildEyes), soft(THREE.MeshStandardMaterial, { map: paintEye(), roughness: 0.16 }, 0.0, 0.10, 0xffe8d8));
  skinned(make(buildHair), soft(THREE.MeshLambertMaterial, { vertexColors: true, map: paintHair() }, 0.07, 0.30, 0xffe2cc));
  skinned(make(buildBadge), soft(THREE.MeshLambertMaterial, { map: paintBadge() }, 0.10, 0.05, 0xffffff));

  const touch = [['footL', 0.075], ['toeL', 0], ['footR', 0.075], ['toeR', 0], ['pelvis', 0.20], ['chest', 0], ['kneeL', 0.10], ['hipL', 0], ['kneeR', 0.10], ['hipR', 0]].map(([n, r]) => ({ bone: bones[BONE[n]], spot: new THREE.Vector4(0, 9, 0, r) }));
  const board = new THREE.Mesh(make(buildBoard).geometry(), soft(THREE.MeshStandardMaterial, { map: paintBoard(), roughness: 0.32 }, 0.12, 0.08, 0xffd9c0, touch.map(t => t.spot)));
  board.geometry.deleteAttribute('skinIndex'); board.geometry.deleteAttribute('skinWeight'); board.frustumCulled = false;
  whole.add(board);

  // Leash: a sagging tube from the tail to the back ankle.
  const ROWS = 18, SIDES = 5, leashGeometry = new THREE.BufferGeometry(), leashP = new Float32Array((ROWS + 1) * SIDES * 3), leashN = new Float32Array(leashP.length), leashI = [];
  for (let j = 0; j < ROWS; j++) for (let k = 0; k < SIDES; k++) { const a = j * SIDES + k, b = j * SIDES + (k + 1) % SIDES; leashI.push(a, b, a + SIDES, b, b + SIDES, a + SIDES); }
  leashGeometry.setAttribute('position', new THREE.BufferAttribute(leashP, 3)); leashGeometry.setAttribute('normal', new THREE.BufferAttribute(leashN, 3)); leashGeometry.setIndex(leashI);
  const leash = new THREE.Mesh(leashGeometry, soft(THREE.MeshLambertMaterial, { color: 0x2b2f38 }, 0.15, 0.05, 0xffffff)); leash.frustumCulled = false; whole.add(leash);
  const p0 = new THREE.Vector3(), p1 = new THREE.Vector3(), p2 = new THREE.Vector3(), p3 = new THREE.Vector3(), at = new THREE.Vector3(), prev = new THREE.Vector3();
  function hangLeash() {
    const ankle = bones[BONE.shinR];
    p0.set(-0.80, deckHeight(-0.80, 0), 0).applyQuaternion(board.quaternion).add(board.position);
    p3.set(-0.012, -0.33, -0.045).applyQuaternion(ankle.quaternion).add(ankle.position);
    const slack = clamp(0.75 - p0.distanceTo(p3), 0, 0.4);
    p1.lerpVectors(p0, p3, 0.3); p1.z -= slack * 0.9; p2.lerpVectors(p0, p3, 0.75); p2.z -= slack * 0.7; p2.x -= slack * 0.3;
    if (pose[BOARD + 1] > -0.02 && abs(pose[BOARD + 3]) < 0.4) { p1.y = max(p0.y + 0.006, 0.05); p2.y = lerp(p1.y, p3.y, 0.35); }
    const land = pose[GRIP[L]], trail = 0.05 * now.pace;           // carried: it falls to the sand in a loop, or trails behind when he runs
    if (land > 0) { p1.lerp(va.set(p0.x - 1.6 * trail + 0.14, lerp(-0.12, 0.90, trail), p0.z + 0.10), land); p2.lerp(va.set(p3.x - 2.0 * trail + 0.16, lerp(-0.10, 0.50, trail), p3.z - 0.10), land); }
    prev.copy(p0);
    for (let j = 0; j <= ROWS; j++) {
      const s = j / ROWS, q = 1 - s;
      at.set(0, 0, 0).addScaledVector(p0, q * q * q).addScaledVector(p1, 3 * q * q * s).addScaledVector(p2, 3 * q * s * s).addScaledVector(p3, s * s * s);
      if (land > 0) at.y = max(at.y, 0.008);
      T.subVectors(at, prev); if (T.lengthSq() < 1e-9) T.set(1, 0, 0); T.normalize(); prev.copy(at);
      B.crossVectors(T, Y_AXIS).normalize(); N.crossVectors(B, T);
      for (let k = 0; k < SIDES; k++) {
        const a = k / SIDES * 2 * PI, i = (j * SIDES + k) * 3; Q.set(0, 0, 0).addScaledVector(B, cos(a)).addScaledVector(N, sin(a));
        leashN[i] = Q.x; leashN[i + 1] = Q.y; leashN[i + 2] = Q.z;
        leashP[i] = at.x + Q.x * 0.0055; leashP[i + 1] = at.y + Q.y * 0.0055; leashP[i + 2] = at.z + Q.z * 0.0055;
      }
    }
    leashGeometry.attributes.position.needsUpdate = true; leashGeometry.attributes.normal.needsUpdate = true;
  }

  // Shadow: a strip on the ground that points away from the sun and follows the slope.
  const ALONG = 8, shade = new THREE.Mesh(new THREE.PlaneGeometry(1, 1, 2, ALONG), new THREE.MeshBasicMaterial({ color: 0x4a3526, alphaMap: paintShadow(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  shade.frustumCulled = false; shade.material.alphaMap.repeat.x = 0.5; group.add(shade);
  const reach = Math.hypot(SUN.x, SUN.z), away = { x: -SUN.x / reach, z: -SUN.z / reach };
  function castShadow(strength) {
    shade.visible = strength > 0.01;
    if (!shade.visible) return;
    shade.material.opacity = (mode === 'stand' ? 0.46 : 0.36) * strength; shade.material.alphaMap.offset.x = mode === 'stand' ? 0 : 0.5;
    shade.quaternion.copy(group.quaternion).invert();
    const spots = shade.geometry.attributes.position, sheet = shade.geometry.attributes.uv;
    for (let i = 0; i < spots.count; i++) {
      const across = (sheet.getX(i) - 0.5) * SHADOW_W, far = (sheet.getY(i) * SHADOW_H - 0.15) * STRETCH, x = away.x * far - away.z * across, z = away.z * far + away.x * across;
      spots.setXYZ(i, x, landHeight(group.position.x + x, group.position.z + z) - group.position.y + 0.012, z);
    }
    spots.needsUpdate = true;
  }

  // `target` is what the current mode wants; `rest` is the difference at the moment the mode changed, which fades away.
  const target = new Float32Array(SIZE), other = new Float32Array(SIZE), rest = new Float32Array(SIZE), current = new Float32Array(SIZE);
  const between = (from, to, k) => {
    pose = target; to();
    if (k >= 1) return;
    pose = other; from(); pose = target;
    for (let i = 0; i < SIZE; i++) target[i] = lerp(other[i], target[i], k);
  };
  const MODES = {
    sit: poseSit, paddle: posePaddle, ride: poseRide, celebrate: poseCelebrate, stand: poseStand, run: poseRun,
    popup() {
      const t = now.t;
      if (t < 0.28) between(posePaddle, posePush, smooth(0, 0.26, t));
      else { between(posePush, poseRide, smooth(0.26, 0.62, t)); for (let i = 0; i < 2; i++) target[FOOT[i] + 1] += 0.10 * sin(PI * smooth(0.26, 0.58, t)); target[PELVIS + 1] -= 0.10 * sin(PI * smooth(0.35, 0.75, t)); }
    },
    air() {
      const { t, spin } = now, open = max(smooth(4.3, 5.7, abs(spin)), smooth(1.10, 1.40, t));
      if (open > 0) between(poseTuck, poseOpen, open);
      else { between(poseRide, poseTuck, smooth(0.06, 0.34, t)); target[PELVIS + 1] -= 0.10 * sin(PI * smooth(0, 0.22, t)); }
    },
    fall() { between(poseWobble, poseFlop, smooth(0.45, 0.70, now.t)); },
    launch() {
      const t = now.t;
      if (t < 0.46) between(poseThrow, poseLeap, smooth(0.20, 0.44, t));
      else { between(poseLeap, poseLie, smooth(0.46, 0.76, t)); target[BOARD + 1] -= 0.05 * sin(PI * smooth(0.50, 0.80, t)); target[PELVIS + 1] -= 0.05 * sin(PI * smooth(0.50, 0.80, t)); }
    },
    duck() {
      const t = now.t;
      if (t < 0.12) { pose = target; posePress(); }
      else if (t < 0.80) between(posePress, poseGlide, smooth(0.13, 0.30, t));
      else between(poseGlide, poseLie, smooth(0.92, 1.18, t));
      pose = target; wholeAt(0, duckDepth(t), 0, 0, 0, duckPitch(t));
    },
    tossed() {
      const t = now.t;
      if (t < 0.72) { pose = target; poseFlail(); }
      else if (t < 1.10) between(poseFlail, poseShake, smooth(0.72, 0.90, t));
      else between(poseShake, poseLie, smooth(1.18, 1.38, t));
      pose = target;
      const roll = 2 * PI * smooth(0.10, 0.86, t), axis = 0.30, hop = 0.16 * sin(PI * smooth(0, 0.82, t)) + 0.05 * sin(PI * smooth(0.82, 1.1, t));      // axis: height of the line that he rolls around
      wholeAt(-smooth(0, 0.55, t) * smooth(1.35, 0.75, t), hop + axis * (1 - cos(roll)), -axis * sin(roll), roll, 0, 0.75 * sin(PI * smooth(0, 0.55, t)));
    },
  };
  const FADE = { sit: 0.9, paddle: 0.7, popup: 0.3, ride: 0.45, air: 0.3, fall: 0.3, celebrate: 0.55, stand: 0.5, run: 0.35, launch: 0.26, duck: 0.14, tossed: 0.16 };      // seconds to blend into each mode

  let mode = null, since = 0, started = false, aside = false;
  const lag = { hairX: { at: 0, v: 0 }, hairZ: { at: 0, v: 0 }, hemX: { at: 0, v: 0 }, hemZ: { at: 0, v: 0 }, hairY: { at: 0, v: 0 }, hemY: { at: 0, v: 0 } };
  const lastHead = new THREE.Vector3(), lastHip = new THREE.Vector3(), step = new THREE.Vector3(), lastPlace = new THREE.Vector3();
  const spring = (s, wanted, dt, stiff, damp) => { s.v += ((wanted - s.at) * stiff - s.v * damp) * dt; s.at = clamp(s.at + s.v * dt, -0.5, 0.5); };

  function update(dt, state) {
    if (dt > 0) { now.pace += (min(Math.hypot(group.position.x - lastPlace.x, group.position.z - lastPlace.z) / dt, 9) - now.pace) * (1 - exp(-14 * dt)); lastPlace.copy(group.position); }
    now.depth = clamp(-group.position.y, 0, 0.6);
    dt = min(dt, 0.05);
    const ease = started ? 1 - exp(-7 * dt) : 1;
    now.clock += dt; now.t = state.t; now.spin = state.spin;
    now.carve += (state.carve - now.carve) * ease; now.crouch += (state.crouch - now.crouch) * ease;
    now.speed += (state.speed - now.speed) * ease; now.look += (state.look - now.look) * ease;
    pose = target; MODES[state.mode]();
    if (state.mode !== mode) {
      if (started) {
        for (let i = 0; i < SIZE; i++) rest[i] = current[i] - target[i];
        for (const i of ANGLES) rest[i] -= 2 * PI * Math.round(rest[i] / (2 * PI));
      }
      aside = started && (state.mode === 'sit' || (mode === 'sit' && state.mode === 'paddle'));
      mode = state.mode; since = 0;
    }
    since += dt;
    const keep = 1 - smooth(0, FADE[mode], since), glance = sin(now.clock * 0.61) * sin(now.clock * 1.7);
    for (let i = 0; i < SIZE; i++) current[i] = target[i] + rest[i] * keep;
    if (aside) for (const f of FOOT) {               // sitting down or lying down again: the feet go round the rails, not through the board
      const u = since / FADE[mode], first = 1 - smooth(0, 0.50, u), last = 1 - smooth(0.42, 1, u);
      current[f + 1] = target[f + 1] + rest[f + 1] * (mode === 'sit' ? last : first); current[f + 2] = target[f + 2] + rest[f + 2] * (mode === 'sit' ? first : last);
    }
    const greets = mode === 'stand';                  // looks into the camera, which is a little lower than his eyes
    current[MOOD + 5] = greets ? 0.03 * glance : 0.22 * now.look + 0.10 * glance; current[MOOD + 6] = greets ? -0.05 : 0.03 * sin(now.clock * 0.9);
    const w = now.clock % 3.3, w2 = now.clock % 7.9, blink = max(smooth(0, 0.06, w) * smooth(0.17, 0.09, w), smooth(0, 0.06, w2) * smooth(0.17, 0.09, w2));
    whole.position.fromArray(current, WHOLE); whole.quaternion.setFromEuler(euler.set(current[WHOLE + 3], current[WHOLE + 4], current[WHOLE + 5]));
    board.position.fromArray(current, BOARD); board.quaternion.setFromEuler(euler.set(current[3], current[4], current[5]));
    solve(current, bones, board, lag, blink, now.clock);
    pose = current;
    headMesh.morphTargetInfluences[0] = mouthMesh.morphTargetInfluences[0] = current[MOOD] * (1 - 0.8 * current[MOOD + 1]);
    headMesh.morphTargetInfluences[1] = mouthMesh.morphTargetInfluences[1] = current[MOOD + 1];
    qa.copy(board.quaternion).invert();
    for (const { bone, spot } of touch) { va.subVectors(bone.position, board.position).applyQuaternion(qa); spot.x = va.x; spot.y = va.y; spot.z = va.z; }
    hangLeash();
    castShadow(current[GRIP[L]] * smooth(0, 0.10, group.position.y));

    // Loose parts trail behind the movement of the body and flutter with speed.
    const headNow = p0.copy(bones[BONE.head].position).applyQuaternion(whole.quaternion).add(whole.position), hipNow = p1.copy(bones[BONE.pelvis].position).applyQuaternion(whole.quaternion).add(whole.position);
    if (!started) { lastHead.copy(headNow); lastHip.copy(hipNow); }
    const flutter = 0.05 * now.speed * sin(now.clock * 13) + 0.03 * now.speed * sin(now.clock * 21);
    if (dt > 0) {
      step.subVectors(headNow, lastHead).divideScalar(dt); lastHead.copy(headNow);
      spring(lag.hairX, clamp(-step.x * 0.22 - step.y * 0.10, -0.4, 0.4) - flutter - 0.3 * smooth(-0.15, -0.6, whole.position.y), dt, 260, 14); spring(lag.hairZ, clamp(-step.z * 0.22, -0.4, 0.4) - 0.10 * now.speed + flutter, dt, 260, 14);
      spring(lag.hairY, clamp(-step.y * 0.025, -0.014, 0.014), dt, 420, 14);
      step.subVectors(hipNow, lastHip).divideScalar(dt); lastHip.copy(hipNow);
      spring(lag.hemX, clamp(-step.x * 0.12, -0.2, 0.2) - 0.03 * now.speed + flutter * 0.35, dt, 200, 13); spring(lag.hemZ, clamp(-step.z * 0.12, -0.2, 0.2), dt, 200, 13); spring(lag.hemY, clamp(-step.y * 0.035, -0.02, 0.02), dt, 420, 14);
    }
    started = true;
  }
  update(0, { mode: 'sit', t: 0, carve: 0, crouch: 0, speed: 0, spin: 0, look: 0 });
  return { group, update };
}
