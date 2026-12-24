// Somo and its surroundings: sky, light, clouds, terrain, towns, trees, boats and birds.
import * as THREE from '../vendor/three.module.min.js';
import { SUN, COLORS, PLACES, smooth, lerp, noise, shoreZ, landHeight } from './common.js';

const color = hex => new THREE.Color(hex);

function randomSource(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Fog colour as the display shows it. Built-in materials mix fog after tone mapping, so custom shaders do the same.
const FOG_DISPLAY = new THREE.Color().setHex(COLORS.fog, THREE.LinearSRGBColorSpace);

const clock = { value: 0 };

// The air is clearer towards Santander, so the city stays readable from Somo.
function clearAir(shader) {
  shader.vertexShader = shader.vertexShader.replace('#include <fog_vertex>', `#include <fog_vertex>
    vec4 airPoint = vec4(position, 1.0);
    #ifdef USE_INSTANCING
      airPoint = instanceMatrix * airPoint;
    #endif
    float east = (modelMatrix * airPoint).x;
    vFogDepth *= 0.58 + 0.42 * smoothstep(-1750.0, -1250.0, east) + 0.34 * (1.0 - smoothstep(-3900.0, -2650.0, east));`);
}

// ---------------------------------------------------------------- ground

// The flat stretch without dunes where the town meets the beach.
const seafront = x => smooth(-70, -25, x) * smooth(165, 120, x);

// landHeight with finer dunes, rougher cliffs, rolling hills and Peña Cabarga. Only the land above the waterline differs.
function ground(x, z) {
  if (inSantander(x, z)) return santanderHeight(x, z);
  let h = landHeight(x, z);
  if (h <= 0.3) return h;
  if (x < -400) h = Math.min(h, 2 + 0.24 * Math.max(0, z - 730 - 130 * Math.sin(x / 260)) + (z < 560 ? 99 : 0));   // the hills behind the bay start gently
  if (x < -1500) return h;
  const d = z - shoreZ(x);
  if (d < 130 && x < 860) {
    const dune = smooth(52, 74, d) * smooth(128, 98, d);
    h += dune * (3.4 * noise(x / 11, z / 8) - 1.2 + 1.6 * smooth(260, 420, x));
    h = lerp(h, 2.4 + 1.6 * smooth(55, 128, d), seafront(x) * smooth(50, 62, d) * 0.58);
  }
  if (x > 800 && d < 160) h += smooth(800, 900, x) * smooth(4, 16, d) * smooth(160, 40, d) * (13 * noise(x / 37, 2) + 4 * noise(x / 9, z / 9) - 5);
  if (d > 700) {
    const inland = smooth(700, 1500, d);
    h += inland * (70 * noise(x / 190 + 7, z / 190) - 30);
    const cx = (x - PLACES.cabarga.x) / 640, cz = (z - PLACES.cabarga.z - 150) / 400;
    h += 250 * Math.exp(-cx * cx - cz * cz) * inland;
  }
  return h;
}

// ---------------------------------------------------------------- mesh building

// Collects coloured, textured triangles in a movable local frame and turns them into one geometry.
class Mesher {
  constructor() {
    this.pos = []; this.nor = []; this.col = []; this.uv = [];
    this.place(0, 0, 0);
  }

  place(x, y, z, yaw = 0, scale = 1) {
    this.ox = x; this.oy = y; this.oz = z;
    this.cos = Math.cos(yaw); this.sin = Math.sin(yaw); this.scale = scale;
    return this;
  }

  vertex(p, nx, ny, nz, c, shade, u, v) {
    const { cos, sin, scale } = this;
    this.pos.push(this.ox + scale * (p[0] * cos + p[2] * sin), this.oy + scale * p[1], this.oz + scale * (p[2] * cos - p[0] * sin));
    this.nor.push(nx * cos + nz * sin, ny, nz * cos - nx * sin);
    this.col.push(c.r * shade, c.g * shade, c.b * shade);
    this.uv.push(u, v);
  }

  // Flat convex polygon, counter-clockwise from outside. `rect` is a texture rectangle for quads, `low` darkens the first two corners.
  face(points, c, rect = PLAIN, low = 1) {
    const [a, b, d] = points;
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz); nx /= len; ny /= len; nz /= len;
    const [u0, v0, u1, v1] = rect;
    const us = points.length === 3 ? [u0, u1, (u0 + u1) / 2] : [u0, u1, u1, u0], vs = [v0, v0, v1, v1];
    for (let i = 1; i < points.length - 1; i++) {
      for (const k of [0, i, i + 1]) this.vertex(points[k], nx, ny, nz, c, k < 2 ? low : 1, us[k % 4], vs[k % 4]);
    }
  }

  // Box without a bottom face.
  box(x0, y0, z0, x1, y1, z1, c, top = c) {
    this.face([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], c);
    this.face([[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], c);
    this.face([[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], c);
    this.face([[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], c);
    this.face([[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], top);
  }

  // Smooth surface of revolution around local (x, z). Rings are [radius, y, colour], bottom to top.
  lathe(x, z, sides, rings, wobble = () => 1) {
    const at = (ring, i) => {
      const a = i / sides * Math.PI * 2, r = ring[0] * wobble(i % sides, ring[1]);
      return [x + Math.cos(a) * r, ring[1], z - Math.sin(a) * r];
    };
    const normals = rings.map((_, k) => {
      const lo = rings[Math.max(0, k - 1)], hi = rings[Math.min(rings.length - 1, k + 1)];
      const nr = hi[1] - lo[1], ny = lo[0] - hi[0], l = Math.hypot(nr, ny) || 1;
      return [nr / l, ny / l];
    });
    for (let k = 0; k < rings.length - 1; k++) for (let i = 0; i < sides; i++) {
      const corner = (ring, j) => {
        const a = j / sides * Math.PI * 2, [nr, ny] = normals[ring];
        this.vertex(at(rings[ring], j), Math.cos(a) * nr, ny, -Math.sin(a) * nr, rings[ring][2], 1, PLAIN[0], PLAIN[1]);
      };
      if (rings[k + 1][0] > 0) { corner(k, i); corner(k + 1, i + 1); corner(k + 1, i); }
      if (rings[k][0] > 0) { corner(k, i); corner(k, i + 1); corner(k + 1, i + 1); }
    }
  }

  // Smooth tube from a to b. Rings are [position along it, half width, half height, colour]; a zero radius closes an end.
  tube(a, b, sides, rings) {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), ax = (b[0] - a[0]) / len, ay = (b[1] - a[1]) / len, az = (b[2] - a[2]) / len;
    const flat = Math.hypot(ax, az), ux = flat < 0.05 ? 0 : az / flat, uz = flat < 0.05 ? 1 : -ax / flat;   // sideways, horizontal
    const vx = ay * uz, vy = az * ux - ax * uz, vz = -ay * ux;                                             // square to both
    const corner = (k, i) => {
      const [t, rx, ry, c] = rings[k], lo = rings[Math.max(0, k - 1)], hi = rings[Math.min(rings.length - 1, k + 1)];
      const angle = i / sides * Math.PI * 2, cos = Math.cos(angle), sin = Math.sin(angle), x = cos * rx, y = sin * ry;
      let nu = cos * (ry || 1), nv = sin * (rx || 1);
      const l = Math.hypot(nu, nv), run = (hi[0] - lo[0]) * len, drop = (lo[1] + lo[2] - hi[1] - hi[2]) / 2, size = Math.hypot(run, drop) || 1;
      nu *= run / l / size; nv *= run / l / size;
      const na = drop / size, s = t * len;
      this.vertex([a[0] + ax * s + ux * x + vx * y, a[1] + ay * s + vy * y, a[2] + az * s + uz * x + vz * y], ux * nu + vx * nv + ax * na, vy * nv + ay * na, uz * nu + vz * nv + az * na, c, 1, PLAIN[0], PLAIN[1]);
    };
    for (let k = 0; k < rings.length - 1; k++) for (let i = 0; i < sides; i++) {
      if (rings[k + 1][1] > 0) { corner(k, i); corner(k + 1, i + 1); corner(k + 1, i); }
      if (rings[k][1] > 0) { corner(k, i); corner(k, i + 1); corner(k + 1, i + 1); }
    }
  }

  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    return g;
  }
}

// ---------------------------------------------------------------- textures

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

function dataTexture(data, w, h, colorSpace) {
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  t.colorSpace = colorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

// Tileable noise: r and g are cloudy noise at two scales, b is round clumps (tree canopy, bushes).
function noiseTexture(rnd) {
  const N = 256, data = new Uint8Array(N * N * 4);
  const lattice = Float32Array.from({ length: 4096 }, rnd);
  const value = (x, y, period, seed) => {
    const i = Math.floor(x), j = Math.floor(y), f = x - i, g = y - j, u = f * f * (3 - 2 * f), v = g * g * (3 - 2 * g);
    const at = (a, b) => lattice[((a % period) * 71 + (b % period) * 337 + seed) & 4095];
    return lerp(lerp(at(i, j), at(i + 1, j), u), lerp(at(i, j + 1), at(i + 1, j + 1), u), v);
  };
  const cells = 20, size = N / cells;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = x / N, v = y / N, k = (y * N + x) * 4;
    const soft = value(u * 5, v * 5, 5, 11) * 0.5 + value(u * 12, v * 12, 12, 53) * 0.3 + value(u * 31, v * 31, 31, 97) * 0.2;
    const fine = value(u * 17, v * 17, 17, 211) * 0.45 + value(u * 41, v * 41, 41, 307) * 0.35 + value(u * 97, v * 97, 97, 401) * 0.2;
    const ci = Math.floor(x / size), cj = Math.floor(y / size);
    let near = 9;
    for (let b = -1; b < 2; b++) for (let a = -1; a < 2; a++) {
      const s = ((ci + a + cells) % cells) * 31 + ((cj + b + cells) % cells) * 977;
      const dx = ci + a + lattice[s & 4095] - x / size, dy = cj + b + lattice[(s + 5) & 4095] - y / size;
      near = Math.min(near, dx * dx + dy * dy);
    }
    data[k] = 255 * smooth(0.2, 0.8, soft);
    data[k + 1] = 255 * smooth(0.2, 0.8, fine);
    data[k + 2] = 255 * Math.max(0, 1 - near * 1.3);
    data[k + 3] = 255;
  }
  return dataTexture(data, N, N, THREE.NoColorSpace);
}

// Tileable patchwork of meadows with dark hedges between them. Alpha holds the hedges, where trees grow.
const FIELD_SIZE = 860;
function fieldPattern(rnd) {
  const N = 512, data = new Uint8Array(N * N * 4), owner = new Uint16Array(N * N), parcels = [];
  const greens = [0x7dab4a, 0x92ba54, 0x6a9e45, 0xa3bd5e, 0x5f913f, 0x86af4e, 0xbcc074, 0x74a549, 0xc9c17c];
  const split = (x0, y0, x1, y1) => {
    const w = x1 - x0, h = y1 - y0;
    if (w * h > 1500 + 4200 * rnd()) {
      const at = 0.34 + 0.32 * rnd();
      if (rnd() < 0.15 ? w < h : w > h) { const m = Math.round(x0 + w * at); split(x0, y0, m, y1); split(m, y0, x1, y1); } else { const m = Math.round(y0 + h * at); split(x0, y0, x1, m); split(x0, m, x1, y1); }
      return;
    }
    const hex = greens[Math.floor(rnd() * greens.length)];
    for (let y = y0; y < y1; y++) owner.fill(parcels.length, y * N + x0, y * N + x1);
    parcels.push({ x0, y0, x1, y1, r: hex >> 16, g: hex >> 8 & 255, b: hex & 255, across: rnd() < 0.5, rows: rnd() < 0.35 ? 0.05 : 0.012, hedge: rnd() < 0.7 ? 0.9 : 0.35 });
  };
  split(0, 0, N, N);
  const turn = Math.PI * 2 / N;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = (x + 24 * Math.sin(y * turn + 0.6) + 9 * Math.sin((3 * y + x) * turn) + N) % N, v = (y + 20 * Math.sin(x * turn + 2) + 8 * Math.sin((2 * x - 2 * y) * turn) + N) % N;
    const p = parcels[owner[Math.floor(v) * N + Math.floor(u)]], k = (y * N + x) * 4;
    const edge = Math.min(u - p.x0, p.x1 - u, v - p.y0, p.y1 - v), line = smooth(2.3, 0.7, edge) * p.hedge;
    const stripe = 1 + p.rows * Math.sin((p.across ? u : v) * 1.4);
    data[k] = lerp(p.r * stripe, 58, line);
    data[k + 1] = lerp(p.g * stripe, 96, line);
    data[k + 2] = lerp(p.b * stripe, 50, line);
    data[k + 3] = 255 * line;
  }
  const isHedge = (x, z) => {
    const u = (0.94 * x - 0.34 * z) / FIELD_SIZE, v = (0.34 * x + 0.94 * z) / FIELD_SIZE;
    return data[(Math.floor((v - Math.floor(v)) * N) * N + Math.floor((u - Math.floor(u)) * N)) * 4 + 3] > 140;
  };
  return { map: dataTexture(data, N, N, THREE.SRGBColorSpace), isHedge };
}

// Facades and roof tiles, 4 x 2 cells. Vertex colours tint them, so walls are painted white.
const cell = (i, inset = 0.012) => {
  const u = (i % 4) / 4, v = i < 4 ? 0.5 : 0;
  return [u + inset, v + inset * 2, u + 0.25 - inset, v + 0.5 - inset * 2];
};
const FRONT = cell(0), SOLANA = cell(1), SIDE = cell(2), FLATS = cell(3), FLATS_B = cell(4), TILES = cell(6);
const PLAIN = [0.87, 0.25, 0.88, 0.26];

function facadeTexture() {
  const c = canvas(1024, 512), g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, 1024, 512);
  const pane = (x, y, w, h, shutter) => {
    g.fillStyle = '#e9e2d6'; g.fillRect(x - 3, y - 3, w + 6, h + 6);
    g.fillStyle = '#6d8b9f'; g.fillRect(x, y, w, h);
    g.fillStyle = '#a8c4d2'; g.fillRect(x, y, w * 0.45, h * 0.5);
    if (shutter) { g.fillStyle = shutter; g.fillRect(x - w * 0.55 - 3, y - 2, w * 0.55, h + 4); g.fillRect(x + w + 3, y - 2, w * 0.55, h + 4); }
  };
  // Ground floor at the bottom of each cell.
  for (const x of [40, 114, 188]) pane(x, 44, 28, 44, '#4f7f5c');
  pane(36, 152, 34, 46, '#4f7f5c'); pane(186, 152, 34, 46, '#4f7f5c');
  g.fillStyle = '#7a4d30'; g.fillRect(108, 146, 40, 106);
  g.save(); g.translate(256, 0);                                       // wooden balcony of a Cantabrian country house
  g.fillStyle = '#d9c3a2'; g.fillRect(14, 34, 228, 82);
  for (const x of [44, 112, 180]) pane(x, 42, 32, 60, null);
  g.fillStyle = '#7d5232'; g.fillRect(10, 112, 236, 8); g.fillRect(10, 80, 236, 5); g.fillRect(10, 28, 236, 6);
  for (let x = 12; x < 246; x += 11) g.fillRect(x, 82, 4, 32);
  for (const x of [10, 124, 240]) g.fillRect(x, 30, 7, 88);
  pane(40, 158, 36, 44, null); pane(180, 158, 36, 44, null); g.fillStyle = '#6b4329'; g.fillRect(106, 150, 44, 102);
  g.restore();
  g.save(); g.translate(512, 0); pane(66, 50, 30, 42, '#8a5a3a'); pane(160, 50, 30, 42, '#8a5a3a'); pane(112, 156, 34, 44, '#8a5a3a'); g.restore();
  g.save(); g.translate(768, 0);                                       // flats with balconies
  g.fillStyle = '#ecd9bd'; g.fillRect(0, 206, 256, 50);
  for (let f = 0; f < 5; f++) for (let b = 0; b < 4; b++) {
    const x = 22 + b * 60, y = 13 + f * 49;
    pane(x, y, 30, 27, null);
    if (b % 3 && f < 4) { g.fillStyle = '#c9b79c'; g.fillRect(x - 11, y + 31, 52, 5); g.fillStyle = '#dff0f2'; g.fillRect(x - 11, y + 19, 52, 12); }
    if ((f * 7 + b * 3) % 5 === 1) { g.fillStyle = '#e8925a'; g.fillRect(x - 4, y - 4, 38, 11); }
  }
  g.restore();
  g.save(); g.translate(0, 256);                                       // flats with awnings and wooden shutters
  g.fillStyle = '#ecd9bd'; g.fillRect(0, 196, 256, 60);
  for (let f = 0; f < 4; f++) for (let b = 0; b < 4; b++) {
    const x = 24 + b * 62, y = 17 + f * 61;
    pane(x, y, 22, 32, f < 3 ? '#8fa77c' : null);
    if (f < 3) { g.fillStyle = '#d9c9b0'; g.fillRect(x - 14, y + 36, 50, 4); }
  }
  g.restore();
  g.save(); g.translate(512, 256);                                     // roof tiles
  for (let y = 0; y < 256; y += 14) for (let x = 0; x < 256; x += 12) {
    const s = 205 + 50 * noise(x * 0.7 + 3, y * 0.9); g.fillStyle = `rgb(${s},${s - 6},${s - 10})`; g.fillRect(x, y, 12, 14);
    g.fillStyle = 'rgba(70,20,10,.24)'; g.fillRect(x, y, 3, 14); g.fillRect(x, y, 12, 2);
  }
  g.restore();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

// ---------------------------------------------------------------- town plan

const inStreetTown = (x, z) => x > -262 && x < 345 && z > 118 && z < 610 && z < 640 + 0.42 * (x + 300) - 78;

const STREETS = [
  [[-600, 772], [-330, 770], [-205, 756], [-152, 728], [-152, 578], [-128, 505], [-62, 438], [30, 400], [120, 384], [222, 356], [380, 330], [560, 300], [760, 290], [1010, 262]],
  [[-222, 198], [-140, 183], [-40, 172], [60, 167], [170, 170], [268, 180], [322, 200]],
  [[-215, 264], [-120, 244], [-20, 232], [80, 226], [176, 232], [306, 252]],
  [[-196, 332], [-110, 306], [0, 292], [96, 290], [205, 300], [318, 318]],
  [[-150, 408], [-96, 376], [-10, 350], [80, 340], [160, 350]],
  [[-160, 184], [-148, 262], [-160, 330], [-128, 505]], [[-78, 176], [-60, 250], [-72, 330], [-62, 438]], [[18, 168], [12, 240], [34, 320], [30, 400]],
  [[112, 168], [124, 250], [106, 330], [120, 384]], [[214, 174], [204, 262], [222, 356]], [[322, 200], [304, 270], [318, 338]],
  [[-62, 438], [-44, 520], [10, 566], [84, 556], [106, 470], [120, 384]], [[222, 356], [196, 440], [184, 520], [84, 556]], [[30, 400], [46, 470], [10, 566]],
  [[560, 300], [586, 214], [610, 116], [742, 104]], [[588, 210], [690, 190], [784, 200]], [[690, 292], [676, 190], [682, 108]], [[772, 288], [784, 200], [742, 104]],
];

// Marks occupied ground on a 4 m grid so that houses, streets and trees keep out of each other's way.
class Occupancy {
  constructor() { this.cells = new Set(); }
  each(x, z, r, visit) {
    for (let j = Math.floor((z - r) / 4); j <= Math.floor((z + r) / 4); j++) for (let i = Math.floor((x - r) / 4); i <= Math.floor((x + r) / 4); i++) {
      if (Math.hypot(i * 4 + 2 - x, j * 4 + 2 - z) < r + 1 && visit(i * 100000 + j)) return true;
    }
    return false;
  }
  mark(x, z, r) { this.each(x, z, r, key => { this.cells.add(key); }); }
  free(x, z, r) { return !this.each(x, z, r, key => this.cells.has(key)); }
}

const walkLine = (line, step, visit) => {
  for (let i = 1; i < line.length; i++) {
    const [ax, az] = line[i - 1], [bx, bz] = line[i], len = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.round(len / step));
    for (let k = 0; k < n; k++) visit(lerp(ax, bx, k / n), lerp(az, bz, k / n), (bx - ax) / len, (bz - az) / len);
  }
};

const WALLS = [0xfffaf0, 0xfff4e0, 0xfbecd2, 0xffffff, 0xf7e6c8, 0xffe9cf].map(hex => color(hex).multiplyScalar(1.22));
const ROOFS = [0xe08c60, 0xd07850, 0xe89f74, 0xc46a48, 0xd9825a, 0xcd8762].map(color);
const CAR_PARK = [-128, 132, 66, 26];
const PITCH = [252, 440, 76, 48];
const BOARDWALK = [[20, 160], [20, 122], [30, 92], [28, 50]];

function planTown(rnd, busy) {
  const buildings = [];
  const pick = list => list[Math.floor(rnd() * list.length)];
  for (const s of STREETS) walkLine(s, 4, (x, z) => busy.mark(x, z, 5));
  for (const [x, z, w, h] of [CAR_PARK, PITCH]) for (let i = 0; i <= w; i += 6) for (let j = 0; j <= h; j += 6) busy.mark(x - w / 2 + i, z - h / 2 + j, 5);
  walkLine(BOARDWALK, 4, (x, z) => busy.mark(x, z, 5));

  const add = (x, z, yaw, L, W, H, kind) => {
    buildings.push({ x, z, yaw, L, W, H, kind, wall: pick(WALLS), roof: pick(ROOFS) });
    const r = W / 2 + 1, reach = Math.max(0, L / 2 - r);
    for (let t = -reach; t <= reach + 0.1; t += 4) busy.mark(x + Math.cos(yaw) * t, z - Math.sin(yaw) * t, r);
  };
  // Seafront flats.
  for (const [x, z, L, H] of [[-76, 146, 34, 15], [-27, 141, 26, 18.5], [62, 139, 36, 16], [106, 143, 28, 19], [158, 140, 38, 15.5], [262, 146, 34, 16], [-192, 160, 30, 14.5], [80, 200, 30, 17], [176, 199, 32, 15], [-104, 210, 28, 15]]) add(x, z, 0.12 * (rnd() - 0.5), L, 13, H, 'flats');
  add(640, 138, 0.1, 32, 13, 14, 'flats');
  add(748, 142, 0, 26, 13, 13, 'flats');
  add(-30, 330, 0.12, 24, 11, 9, 'church');
  add(726, 246, 0.5, 20, 10, 8, 'church');
  for (const s of STREETS) walkLine(s, 7, (x, z, dx, dz) => {
    if (!inStreetTown(x, z) && !(x > 540 && x < 800 && z > 95 && z < 330)) return;
    for (const side of [-1, 1]) {
      const L = 10 + 7 * rnd(), W = 8.5 + 3 * rnd(), back = 8.5 + W / 2 + 4 * rnd();
      const hx = x - dz * side * back, hz = z + dx * side * back;
      if (hz - shoreZ(hx) < 128 || ground(hx - 6, hz) < 3 || rnd() < 0.2 || !busy.free(hx, hz, L / 2 + 1)) continue;
      add(hx, hz, Math.atan2(-dz, dx) + (rnd() < 0.3 ? Math.PI / 2 : 0) + 0.14 * (rnd() - 0.5), L, W, rnd() < 0.7 ? 6.8 : 4.4, 'house');
    }
  });
  // Loredo spreads along the clifftop.
  for (const [x, d, yaw, L] of [[838, 118, 0.5, 14], [872, 96, 0.7, 13], [905, 128, 0.6, 16], [948, 102, 0.8, 13], [1012, 118, 0.6, 15], [1052, 96, 0.4, 12], [1148, 122, 0.3, 15], [1190, 104, 0.2, 13]]) add(x, shoreZ(x) + d, yaw, L, 9.5, 6.4, 'house');
  // Farmhouses, Pedreña across the river and hamlets in the hills.
  for (let i = 0; i < 900 && buildings.length < 520; i++) {
    const pedrena = i < 170, x = pedrena ? -480 + 620 * rnd() : -1100 + 3300 * rnd(), z = pedrena ? 790 + 230 * rnd() : 180 + 1900 * rnd() * rnd();
    const near = noise(x / 90 + 31, z / 90), h = ground(x, z);
    if (h < 3 || h > 95 || (!pedrena && near < 0.62) || inStreetTown(x, z) || (x > 325 && x < 800 && z < 330) || z - shoreZ(x) < 170 || !busy.free(x, z, 12)) continue;
    add(x, z, rnd() * Math.PI, 12 + 6 * rnd(), 9 + 3 * rnd(), rnd() < 0.6 ? 6.6 : 4.6, 'house');
  }
  return buildings;
}

function gableRoof(m, X, Z, H, rise, over, roof) {
  const y = H - over * rise / Z, R = H + rise;
  m.face([[-X - over, y, Z + over], [X + over, y, Z + over], [X + over, R, 0], [-X - over, R, 0]], roof, TILES);
  m.face([[X + over, y, -Z - over], [-X - over, y, -Z - over], [-X - over, R, 0], [X + over, R, 0]], roof, TILES);
}

function hipRoof(m, X, Z, H, rise, over, roof) {
  const a = X + over, b = Z + over, k = Math.max(0, X - Z), R = H + rise;
  m.face([[-a, H, b], [a, H, b], [k, R, 0], [-k, R, 0]], roof, TILES);
  m.face([[a, H, -b], [-a, H, -b], [-k, R, 0], [k, R, 0]], roof, TILES);
  m.face([[a, H, b], [a, H, -b], [k, R, 0]], roof, TILES);
  m.face([[-a, H, -b], [-a, H, b], [-k, R, 0]], roof, TILES);
}

function walls(m, X, Z, y0, y1, c, front, side) {
  m.face([[-X, y0, Z], [X, y0, Z], [X, y1, Z], [-X, y1, Z]], c, front, 0.78);
  m.face([[X, y0, -Z], [-X, y0, -Z], [-X, y1, -Z], [X, y1, -Z]], c, front, 0.78);
  m.face([[X, y0, Z], [X, y0, -Z], [X, y1, -Z], [X, y1, Z]], c, side, 0.78);
  m.face([[-X, y0, -Z], [-X, y0, Z], [-X, y1, Z], [-X, y1, -Z]], c, side, 0.78);
}

const SLATE = color(0x5f7183), STONE = color(0xf1e4c9), BRICK = color(0xb98a6a);

function buildTowns(buildings, rnd) {
  const m = new Mesher();
  for (const b of buildings) {
    const X = b.L / 2, Z = b.W / 2;
    m.place(b.x, ground(b.x, b.z) - 0.4, b.z, b.yaw);
    if (b.kind === 'flats') {
      walls(m, X, Z, 0, b.H, b.wall, b.L > 30 ? FLATS : FLATS_B, FLATS_B);
      hipRoof(m, X, Z, b.H, 3.6, 0.9, b.roof);
      continue;
    }
    const rise = b.W * 0.3;
    walls(m, X, Z, 0, b.H, b.wall, rnd() < 0.4 ? SOLANA : FRONT, SIDE);
    m.face([[X, b.H, Z], [X, b.H, -Z], [X, b.H + rise, 0]], b.wall);
    m.face([[-X, b.H, -Z], [-X, b.H, Z], [-X, b.H + rise, 0]], b.wall);
    gableRoof(m, X, Z, b.H, rise, 0.9, b.roof);
    if (b.kind === 'church') {
      m.box(-X - 5, 0, -2.6, -X + 0.2, 17, 2.6, STONE);
      m.box(-X - 4, 11.5, -2.7, -X - 1, 14.5, 2.7, SLATE);
      m.place(m.ox - Math.cos(b.yaw) * (X + 2.4), m.oy, m.oz + Math.sin(b.yaw) * (X + 2.4), b.yaw);
      hipRoof(m, 2.6, 2.6, 17, 3.6, 0.5, b.roof);
    } else if (rnd() < 0.5) m.box(X * 0.4, b.H + rise * 0.4, -0.9, X * 0.4 + 1.1, b.H + rise + 1.3, 0.2, BRICK);
  }
  return m.geometry();
}

// ---------------------------------------------------------------- painted ground around Somo

const PAINT = { x: -600, z: -60, w: 1680, h: 840 };

// Streets, gardens, car parks and the shadows of houses and trees, seen from above.
function paintGround(buildings, trees, rnd) {
  const c = canvas(2048, 1024), g = c.getContext('2d'), k = 2048 / PAINT.w;
  g.setTransform(k, 0, 0, k, -PAINT.x * k, -PAINT.z * k);
  g.lineJoin = g.lineCap = 'round';
  const stroke = (line, width, style) => {
    g.beginPath(); line.forEach(([x, z], i) => (i ? g.lineTo(x, z) : g.moveTo(x, z)));
    g.lineWidth = width; g.strokeStyle = style; g.stroke();
  };
  const along = (d, from, to, wobble) => Array.from({ length: 160 }, (_, i) => { const x = lerp(from, to, i / 159); return [x, shoreZ(x) + d + wobble * (noise(x / 38, d) - 0.5)]; });

  for (const [d, a] of [[13, 0.16], [19, 0.1], [24, 0.13], [33, 0.06]]) stroke(along(d, -560, 830, 5), 1.1, `rgba(120,84,44,${a})`);
  for (const [a, b] of [[-300, 40], [-240, 60], [330, 45], [420, 62], [480, 48], [700, 50]]) stroke([[a, 150], [a + 8, 115], [a - 6, 88], [a + 4, b]], 3.4, 'rgba(238,214,160,.85)');
  stroke([[330, 150], [400, 190], [470, 170], [560, 205]], 3.5, 'rgba(214,190,140,.8)');

  const lawns = ['#8fbb55', '#7dae4b', '#a2c263', '#d9ccb0', '#cfc2a6', '#86b552'];
  for (const b of buildings) {
    if (b.kind === 'church') continue;
    const s = b.kind === 'flats' ? 7 : 5;
    g.save(); g.translate(b.x, b.z); g.rotate(-b.yaw); g.globalAlpha = 0.9;
    g.fillStyle = b.kind === 'flats' ? '#d6cab2' : lawns[Math.floor(rnd() * 6)]; g.fillRect(-b.L / 2 - s, -b.W / 2 - s, b.L + s * 2, b.W + s * 2);
    if (b.kind === 'house' && rnd() < 0.12) { g.fillStyle = '#55c3d6'; g.fillRect(-4, b.W / 2 + 1, 7, 3.6); }
    g.restore();
  }
  STREETS.forEach((s, i) => stroke(s, i ? 9.5 : 12, '#d9cfbd'));
  STREETS.forEach((s, i) => stroke(s, i ? 6 : 8, '#a39c93'));
  g.setLineDash([4, 5]); stroke(STREETS[0], 0.8, '#f4efe4'); g.setLineDash([]);

  const paints = ['#fff', '#d8dde0', '#c8453a', '#3c6ea8', '#4b4f55', '#e6e1d6', '#e2b23c'];
  const [ax, az, aw, ah] = CAR_PARK;
  g.fillStyle = '#b9b0a2'; g.fillRect(ax - aw / 2, az - ah / 2, aw, ah);
  for (let row = 0; row < 3; row++) for (let i = 0; i < aw / 3.2 - 1; i++) {
    if (rnd() < 0.2) continue;
    const x = ax - aw / 2 + 1 + i * 3.2, z = az - ah / 2 + 2 + row * 8.6;
    g.fillStyle = 'rgba(20,28,50,.35)'; g.fillRect(x + 0.6, z - 1, 2.2, 4.6);
    g.fillStyle = paints[Math.floor(rnd() * 7)]; g.fillRect(x, z, 2.2, 4.6);
    g.fillStyle = 'rgba(40,60,80,.55)'; g.fillRect(x + 0.2, z + 1.1, 1.8, 1);
  }
  const [px, pz, pw, ph] = PITCH;
  g.fillStyle = '#6fb04a'; g.fillRect(px - pw / 2, pz - ph / 2, pw, ph);
  g.strokeStyle = '#eef6e6'; g.lineWidth = 0.9; g.strokeRect(px - pw / 2 + 4, pz - ph / 2 + 4, pw - 8, ph - 8);
  g.beginPath(); g.moveTo(px, pz - ph / 2 + 4); g.lineTo(px, pz + ph / 2 - 4); g.moveTo(px + 8, pz); g.arc(px, pz, 8, 0, 7); g.stroke();

  // One path for every shadow, so overlapping shadows do not add up.
  const sx = -SUN.x / SUN.y, sz = -SUN.z / SUN.y;
  g.beginPath();
  const polygon = pts => {
    let area = 0;
    pts.forEach(([x, z], i) => { const [u, v] = pts[(i + 1) % pts.length]; area += x * v - u * z; });
    if (area < 0) pts.reverse();
    pts.forEach(([x, z], i) => (i ? g.lineTo(x, z) : g.moveTo(x, z))); g.closePath();
  };
  for (const b of buildings) {
    const cos = Math.cos(b.yaw), sin = Math.sin(b.yaw), h = b.H + 1.5;
    const base = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => { const x = i * b.L / 2, z = j * b.W / 2; return [b.x + x * cos + z * sin, b.z + z * cos - x * sin]; });
    const top = base.map(([x, z]) => [x + sx * h, z + sz * h]);
    for (let i = 0; i < 4; i++) polygon([base[i], base[(i + 1) % 4], top[(i + 1) % 4], top[i]]);
    polygon(top);
  }
  for (const t of trees) {
    const h = t.lift * t.s, r = t.r * t.s, x = t.x + sx * h, z = t.z + sz * h;
    g.moveTo(x + r, z); g.ellipse(x, z, r * 1.25, r, Math.atan2(sz, sx), 0, 6.3); g.closePath();
  }
  g.fillStyle = 'rgba(24,34,66,.36)'; g.fill();
  // The texture edge repeats outwards, so it has to stay empty.
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, 2048, 3); g.clearRect(0, 1021, 2048, 3); g.clearRect(0, 0, 3, 1024); g.clearRect(2045, 0, 3, 1024);

  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.premultiplyAlpha = true; t.flipY = false; t.anisotropy = 4;
  return t;
}

// ---------------------------------------------------------------- terrain

const spread = (from, to, stepAt) => { const out = []; for (let v = from; v < to; v += stepAt(v)) out.push(v); out.push(to); return out; };

const TONES = { wet: color(COLORS.wetSand), sand: color(0xf3c688), dune: color(0xe8c284) };

// mask = (sand or paving, rock, meadow, wood); the vertex colour is the tone of the first one.
function paintVertex(x, z, h, ny, out) {
  const d = z - shoreZ(x), n = noise(x / 23, z / 23);
  const beach = x < 900 ? smooth(104, 62, d + 34 * (n - 0.5)) * smooth(860, 790, x) * smooth(-1450, -1350, x) : 0;
  const crest = smooth(64, 80, d) * smooth(0.4, 0.58, noise(x / 19 + 4, z / 13)) * (1 - seafront(x) * 0.5);
  const spit = smooth(-240, -330, x) * smooth(200, 165, d) * smooth(-1450, -1350, x) * (0.3 + 0.35 * n);
  const edge = smooth(2, 0.9, h);
  const sand = Math.max(beach * (1 - 0.8 * crest), spit * (1 - 0.6 * crest), x > 860 && d < 40 ? edge * 0.4 : edge);
  const rock = smooth(0.8, 0.6, ny) * smooth(1, 3, h) * (d < 200 ? 1 : 0.32);
  const hills = smooth(560, 900, d), woods = noise(x / 210 + 50, z / 170 + 9);
  const pines = smooth(325, 350, x) * smooth(565, 540, x) * smooth(108, 125, d) * smooth(310, 280, z);
  const wood = Math.max(hills * smooth(0.52, 0.66, woods + smooth(90, 320, h) * 0.12), pines);
  const meadow = smooth(150, 250, d) * smooth(-230, -200, x + (d > 700 ? 9999 : 0)) * (inStreetTown(x, z) ? 0.25 : 1);
  const { sand: low, dune: high } = TONES, t = smooth(50, 90, d);
  out.color.push(lerp(low.r, high.r, t), lerp(low.g, high.g, t), lerp(low.b, high.b, t));
  out.mask.push(sand, rock, meadow, wood);
}

// Sea floor falls away quickly from the waterline so that it never shows through the water surface.
const sink = h => (h < 0 ? Math.max(-7, h * 4) : h);

function terrainGeometry(positions, index, paint) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  const out = { color: [], mask: [] }, normal = g.attributes.normal.array;
  for (let i = 0; i < positions.length; i += 3) paint(positions[i], positions[i + 2], positions[i + 1], normal[i + 1], out);
  g.setAttribute('color', new THREE.Float32BufferAttribute(out.color, 3));
  g.setAttribute('mask', new THREE.Float32BufferAttribute(out.mask, 4));
  return g;
}

// Grid whose rows follow the shore. Bands far from the beach use every second or fourth column.
function mainland() {
  const xs = spread(-4200, 4600, x => (x < -1560 ? 110 : x < -1150 ? 20 : x < -520 ? 18 : x < 420 ? 9 : x < 1000 ? 10 : x < 1350 ? 13 : x < 2600 ? 46 : 120));
  while ((xs.length - 1) % 4) xs.push(xs[xs.length - 1] + 110);
  const bands = [
    { stride: 2, rows: spread(-460, -30, () => 22) },
    { stride: 1, rows: [-30, -18, -10, -5, -2, 0, 3, 6, 10, 15, 21, 29, 38, 47, ...spread(55, 135, () => 4.6)] },
    { stride: 2, rows: spread(135, 470, () => 23) },
    { stride: 2, rows: spread(470, 1050, () => 34) },
    { stride: 4, rows: spread(1050, 5600, d => 46 + (d - 1050) * 0.05) },
  ];
  const positions = [], raw = [], index = [], shore = [], cols = xs.length;
  const islands = [PLACES.santaMarina, PLACES.mouro];
  const row = (d, coarse) => {
    const ids = [], first = raw.length, w = 1 - smooth(500, 2600, d);
    for (let i = 0; i < cols; i++) {
      const x = xs[i], z = d + shoreZ(Math.max(-1500, x)) * w;
      const h = inSantander(x, z) || (islands.some(p => Math.hypot(x - p.x, z - p.z) < 200) && d < -60) ? -30 : lerp(-6, ground(x, z), smooth(-4200, -3400, x));
      ids.push(first + i); raw.push(h); positions.push(x, sink(h), z);
    }
    // Where a coarser band meets this row, the extra vertices sit on the coarse edge so no gap opens.
    for (let i = 0; i < cols; i++) if (i % coarse) {
      const a = first + i - i % coarse, b = a + coarse, t = (xs[i] - positions[a * 3]) / (positions[b * 3] - positions[a * 3]);
      raw[first + i] = lerp(raw[a], raw[b], t);
      positions[(first + i) * 3 + 1] = lerp(positions[a * 3 + 1], positions[b * 3 + 1], t);
      positions[(first + i) * 3 + 2] = lerp(positions[a * 3 + 2], positions[b * 3 + 2], t);
    }
    return ids;
  };
  let last = null;
  bands.forEach((band, b) => {
    band.rows.forEach((d, j) => {
      if (j === 0 && last) return;
      const edge = j === band.rows.length - 1 && bands[b + 1] ? Math.max(band.stride, bands[b + 1].stride) : band.stride;
      const ids = row(d, edge);
      if (last) for (let i = 0; i + band.stride < cols; i += band.stride) {
        const a = last[i], c = last[i + band.stride], e = ids[i], f = ids[i + band.stride];
        if (Math.max(raw[a], raw[c], raw[e], raw[f]) < -1.2) continue;
        (d > 0 && d < 62 && xs[i] > -1500 && xs[i] < 0 ? shore : index).push(a, e, c, c, e, f);
      }
      last = ids;
    });
  });
  // The beach he walks on is a second mesh over the same vertices, because its material draws the sand close up.
  const land = terrainGeometry(positions, [...index, ...shore], paintVertex), beach = new THREE.BufferGeometry();
  for (const name in land.attributes) beach.setAttribute(name, land.attributes[name]);
  land.setIndex(index); beach.setIndex(shore);
  return { land, beach };
}

// Islands get polar grids with rings packed at the cliff edge.
function buildIslands() {
  const positions = [], index = [];
  const add = (place, rx, rz, sides, rough) => {
    const rings = [0, 0.3, 0.55, 0.7, 0.8, 0.86, 0.9, 0.94, 0.98, 1.02, 1.06, 1.1, 1.18], base = positions.length / 3;
    for (const r of rings) for (let i = 0; i < sides; i++) {
      const a = i / sides * Math.PI * 2, gully = 1 + (r > 0.7 ? rough * (noise(Math.cos(a) * 9 + 40, Math.sin(a) * 9) - 0.5) * smooth(0.7, 0.95, r) : 0);
      const x = place.x + Math.cos(a) * rx * r * gully, z = place.z + Math.sin(a) * rz * r * gully, h = landHeight(x, z);
      positions.push(x, h > 0 ? h + smooth(2, 12, h) * smooth(0.6, 0.95, r) * (6 * noise(x / 13, z / 13) - 3) : Math.max(-6, h * 2), z);
    }
    for (let k = 0; k < rings.length - 1; k++) for (let i = 0; i < sides; i++) {
      const a = base + k * sides + i, b = base + k * sides + (i + 1) % sides, c = a + sides, d = b + sides;
      if (k) index.push(a, b, c);
      index.push(b, d, c);
    }
  };
  add(PLACES.santaMarina, 135, 72, 110, 0.16);
  add(PLACES.mouro, 48, 38, 40, 0.2);
  // Reefs around Santa Marina and below the Loredo cliffs.
  const rnd = randomSource(41);
  for (const [x, z, s] of [[720, -372, 11], [738, -348, 7], [752, -420, 8], [842, -306, 9], [905, -300, 7], [980, -238, 10], [1046, -330, 12], [1060, -262, 8], [930, -122, 6], [962, -160, 7], [1010, -212, 8], [1090, -290, 9]]) {
    const base = positions.length / 3, sides = 9;
    positions.push(x, s * 0.62, z);
    for (const [r, y] of [[0.45, 0.5], [0.85, 0.12], [1.2, -0.4]]) for (let i = 0; i < sides; i++) {
      const a = i / sides * Math.PI * 2, q = r * s * (0.75 + 0.5 * rnd());
      positions.push(x + Math.cos(a) * q * 1.4, y * s * (0.8 + 0.4 * rnd()), z + Math.sin(a) * q);
    }
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      index.push(base, base + 1 + j, base + 1 + i);
      for (let k = 0; k < 2; k++) { const p = base + 1 + k * sides; index.push(p + i, p + j, p + sides + i, p + j, p + sides + j, p + sides + i); }
    }
  }
  return terrainGeometry(positions, index, (x, z, h, ny, out) => {
    const reef = Math.hypot((x - 880) / 135, (z + 390) / 72) > 1.25 && x > 0 ? 1 : 0;
    out.color.push(TONES.sand.r, TONES.sand.g, TONES.sand.b);
    out.mask.push(0, Math.max(reef, smooth(0.9, 0.74, ny), smooth(7, 3, h)), 0.35, 0);
  });
}

function terrainMaterial(noiseMap, fields, painted, sandMap) {
  const material = new THREE.MeshLambertMaterial({ vertexColors: true });
  if (sandMap) material.defines = { NEAR_SAND: 1 };
  material.onBeforeCompile = shader => {
    clearAir(shader);
    Object.assign(shader.uniforms, {
      uNoise: { value: noiseMap }, uFields: { value: fields }, uPaint: { value: painted },
      uPaintBox: { value: new THREE.Vector4(PAINT.x, PAINT.z, 1 / PAINT.w, 1 / PAINT.h) }, uSand: { value: sandMap }, uSun: { value: SUN },
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 mask; varying vec4 vMask; varying vec3 vWorld;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMask = mask; vWorld = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D uNoise, uFields, uPaint; uniform vec4 uPaintBox; varying vec4 vMask; varying vec3 vWorld;
        #ifdef NEAR_SAND
          uniform sampler2D uSand; uniform vec3 uSun; vec2 sandSlope; float sandShine;
        #endif`)
      .replace('#include <color_fragment>', `
        vec3 near = texture2D(uNoise, vWorld.xz / 67.0).rgb;
        vec3 broad = texture2D(uNoise, vWorld.zx / 610.0 + 0.3).rgb;
        vec3 meadow = texture2D(uFields, mat2(0.94, 0.34, -0.34, 0.94) * vWorld.xz / ${FIELD_SIZE.toFixed(1)}).rgb;
        vec3 scrub = mix(vec3(0.19, 0.30, 0.09), vec3(0.44, 0.48, 0.20), near.r);
        vec3 land = mix(scrub, meadow, vMask.z) * (0.78 + 0.44 * broad.r);
        vec3 canopy = mix(vec3(0.055, 0.14, 0.06), vec3(0.15, 0.28, 0.10), texture2D(uNoise, vWorld.xz / 190.0).b);
        land = mix(land, canopy, smoothstep(0.36, 0.6, vMask.w + (near.g - 0.5) * 0.45));
        float bare = smoothstep(0.34, 0.6, vMask.x + (near.r - 0.5) * 0.6);
        land = mix(land, vColor * (0.9 + 0.2 * near.g) * (0.94 + 0.12 * broad.g), bare);
        float tide = vWorld.y + (near.g - 0.5) * 0.12 + (broad.g - 0.5) * 0.2, damp = (1.0 - smoothstep(0.14, 0.5, tide)) * bare;
        land *= mix(vec3(1.0), vec3(0.65, 0.61, 0.56), damp);
        float layers = texture2D(uNoise, vec2((vWorld.x + vWorld.z) / 260.0, vWorld.y / 19.0 + near.r * 0.12)).g;
        float gullies = texture2D(uNoise, vec2((vWorld.x - vWorld.z) / 95.0, vWorld.y / 240.0)).g;
        vec3 stone = mix(vec3(0.40, 0.31, 0.23), vec3(0.82, 0.71, 0.55), smoothstep(0.15, 0.85, 0.62 * layers + 0.38 * gullies));
        stone *= mix(0.40, 1.0, smoothstep(0.2, 3.4, vWorld.y + near.g));
        land = mix(land, stone, smoothstep(0.34, 0.6, vMask.y + (near.g - 0.5) * 0.5));
        vec4 paint = texture2D(uPaint, (vWorld.xz - uPaintBox.xy) * uPaintBox.zw);
        diffuseColor.rgb = land * (1.0 - paint.a) + paint.rgb;
        #ifdef NEAR_SAND
          float detail = (1.0 - smoothstep(20.0, 130.0, length(vWorld - cameraPosition))) * bare, dry = 1.0 - damp;
          mat2 wind = mat2(0.86, 0.51, -0.51, 0.86);
          vec4 fine = texture2D(uSand, wind * vWorld.xz / 1.55) - 0.5, coarse = texture2D(uSand, vWorld.zx / 5.3) - 0.5;
          float blown = smoothstep(0.38, 0.62, texture2D(uNoise, vWorld.zx / 29.0).r) * dry;
          sandSlope = (fine.rg * wind * 1.5 * blown + coarse.ab * (0.35 + 0.75 * dry) * (1.0 - 0.6 * blown) + fine.ba * wind * 0.4 * dry * (1.0 - blown)) * detail;
          float grain = texture2D(uNoise, vWorld.xz / 0.47).g * 0.55 + texture2D(uNoise, vWorld.zx / 0.19).g * 0.45;
          diffuseColor.rgb *= 1.0 + (grain - 0.5) * 0.34 * detail * (0.45 + 0.55 * dry);
          // Thin scalloped lines of dried foam where the last waves stopped.
          float reach = vWorld.y + 0.075 * (texture2D(uNoise, vWorld.xz / vec2(17.0, 240.0)).r - 0.5) + 0.01 * near.g, soft = fwidth(reach) + 0.0014;
          vec3 stops = abs(vec3(reach) - vec3(0.07, 0.135, 0.23));
          vec3 residue = (1.0 - smoothstep(vec3(0.0), vec3(soft), stops)) * smoothstep(vec3(0.35), vec3(0.65), vec3(near.r, broad.g, 1.0 - near.r));
          vec3 washed = smoothstep(vec3(0.0), vec3(0.035), vec3(0.07, 0.135, 0.23) - reach);
          diffuseColor.rgb *= 1.0 - 0.05 * (washed.x + washed.y + washed.z) * detail;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.80, 0.74, 0.62), min(residue.x + residue.y + residue.z, 1.0) * detail * 0.0014 / soft * smoothstep(0.3, 0.75, grain) * 0.75);
          sandShine = (1.0 - smoothstep(0.02, 0.3, tide)) * bare * (1.0 - smoothstep(-110.0, -15.0, vWorld.x));
        #endif`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        #ifdef NEAR_SAND
          normal = normalize(normal - (viewMatrix * vec4(sandSlope.x, 0.0, sandSlope.y, 0.0)).xyz);
        #endif`)
      .replace('#include <opaque_fragment>', `
        #ifdef NEAR_SAND
          vec3 toEye = normalize(cameraPosition - vWorld), film = normalize(vec3(-0.2 * sandSlope.x, 1.0, -0.2 * sandSlope.y));
          vec3 bounce = reflect(-toEye, film);
          float graze = pow(1.0 - max(dot(toEye, film), 0.0), 4.0);
          outgoingLight = mix(outgoingLight, mix(vec3(0.68, 0.78, 0.69), vec3(0.22, 0.46, 0.64), sqrt(max(bounce.y, 0.0))), sandShine * (0.04 + 0.62 * graze));
          outgoingLight += vec3(1.0, 0.86, 0.62) * sandShine * 0.9 * pow(max(dot(bounce, uSun), 0.0), 70.0);
        #endif
        #include <opaque_fragment>`);
  };
  return material;
}

// ---------------------------------------------------------------- plants

const PINE = { lift: 9, r: 3.6 }, ROUND = { lift: 4, r: 2.6 };

function plantTrees(rnd, busy, isHedge) {
  const pines = [], round = [], clumps = [];
  const plant = (list, shape, x, z, s, gap) => {
    const y = ground(x, z);
    if (y < 1.6 || !busy.free(x, z, gap)) return;
    busy.mark(x, z, gap);
    list.push({ x, z, s, y, yaw: rnd() * 6.3, tint: rnd(), ...shape });
  };
  const scatter = (tries, x0, x1, d0, d1, visit) => { for (let i = 0; i < tries; i++) { const x = lerp(x0, x1, rnd()), z = shoreZ(x) + lerp(d0, d1, rnd()); visit(x, z); } };
  scatter(520, 322, 566, 108, 330, (x, z) => { if (noise(x / 40, z / 40) > 0.22) plant(pines, PINE, x, z, 1 + 0.5 * rnd(), 2.4); });
  scatter(80, 200, 330, 112, 162, (x, z) => plant(pines, PINE, x, z, 0.9 + 0.45 * rnd(), 2.4));
  scatter(60, -262, -165, 112, 180, (x, z) => plant(pines, PINE, x, z, 0.85 + 0.45 * rnd(), 2.4));
  scatter(48, 566, 800, 104, 330, (x, z) => plant(pines, PINE, x, z, 0.9 + 0.4 * rnd(), 2.4));
  scatter(46, 820, 1240, 84, 190, (x, z) => plant(pines, PINE, x, z, 0.75 + 0.45 * rnd(), 3));
  scatter(26, -90, 200, 118, 134, (x, z) => plant(pines, PINE, x, z, 0.7 + 0.3 * rnd(), 2.4));
  scatter(28, -640, -262, 108, 142, (x, z) => plant(pines, PINE, x, z, 0.6 + 0.3 * rnd(), 2.4));
  for (let i = 0; i < 120; i++) {
    const a = rnd() * 6.3, r = Math.sqrt(rnd()) * 0.84, x = -1830 + Math.cos(a) * 190 * r, z = -330 + Math.sin(a) * 95 * r;
    if (Math.hypot(x - PALACE.x - 8, (z - PALACE.z) * 0.8) > 52) plant(pines, PINE, x, z, 1 + 0.45 * rnd(), 2.4);
  }
  scatter(560, -250, 340, 135, 560, (x, z) => { if (inStreetTown(x, z)) plant(round, ROUND, x, z, 0.8 + 0.7 * rnd(), 2); });
  scatter(4200, -230, 1700, 170, 800, (x, z) => { if (round.length < 440 && isHedge(x, z)) plant(round, ROUND, x, z, 1 + 0.8 * rnd(), 1.5); });
  // Wide clumps stand for the hedgerows and woods on the hills.
  for (let i = 0; i < 16000 && clumps.length < 260; i++) {
    const x = -2300 + 4400 * rnd(), z = 790 + 1700 * rnd() * (0.3 + 0.7 * rnd()), h = ground(x, z);
    const wood = noise(x / 210 + 50, z / 170 + 9) + smooth(90, 320, h) * 0.12 > 0.6;
    if (h > 5 && (wood ? rnd() < 0.4 : isHedge(x, z)) && busy.free(x, z, 5)) clumps.push({ x, z, s: (wood ? 1.1 : 0.7) + 0.6 * rnd(), y: h - 2.5, yaw: rnd() * 6.3, tint: rnd() });
  }
  // Parks and avenues of Santander.
  for (const [x, z, r] of GARDENS) for (let i = 0; i < r / 6; i++) {
    const a = rnd() * 6.3, far = r * (0.45 + 0.5 * rnd()), tx = x + Math.cos(a) * far, tz = z + Math.sin(a) * far;
    if (santanderHeight(tx, tz) > 2.5 && tx < -1912) clumps.push({ x: tx, z: tz, s: 0.8 + 0.4 * rnd(), y: santanderHeight(tx, tz) - 1, yaw: rnd() * 6.3, tint: 0.4 + 0.6 * rnd() });
  }
  return { pines, round, clumps };
}

function instanced(geometry, material, items, tintLow, tintHigh) {
  const mesh = new THREE.InstancedMesh(geometry, material, items.length);
  const o = new THREE.Object3D(), c = new THREE.Color();
  items.forEach((t, i) => {
    o.position.set(t.x, t.y, t.z); o.rotation.y = t.yaw; o.scale.setScalar(t.s); o.updateMatrix();
    mesh.setMatrixAt(i, o.matrix);
    mesh.setColorAt(i, c.lerpColors(tintLow, tintHigh, t.tint));
  });
  return mesh;
}

function pineGeometry() {
  const m = new Mesher(), bark = color(0x9a7358), dark = color(0x57804c), mid = color(0x5c9150), light = color(0x8cb062);
  m.lathe(0, 0, 3, [[0.36, -1, bark], [0.22, 7.6, bark]]);
  m.lathe(0.2, 0, 6, [[0.8, 6.5, dark], [3.6, 7.5, dark], [3.2, 9.4, mid], [0, 11.2, light]], (i, y) => 0.8 + 0.42 * noise(i * 2.7 + 5, y * 0.8));
  return m.geometry();
}

function roundTreeGeometry() {
  const m = new Mesher(), dark = color(0x4c7a40), mid = color(0x74a34e), light = color(0xa9c96a);
  m.lathe(0, 0, 6, [[1.2, 0.3, dark], [2.8, 2.6, dark], [2.3, 5, mid], [0, 6.6, light]], (i, y) => 0.85 + 0.3 * noise(i * 3.1, y));
  return m.geometry();
}

function clumpGeometry() {
  const m = new Mesher(), dark = color(0x3a6844), mid = color(0x55874c), light = color(0x82a85c);
  m.lathe(0, 0, 6, [[6.4, 0, dark], [5.4, 6.4, mid], [0, 10.4, light]], (i, y) => 0.75 + 0.5 * noise(i * 1.9 + 8, y));
  return m.geometry();
}

function marramGeometry() {
  const m = new Mesher(), root = color(0x7f9450), tip = color(0xc4cf86);
  for (let i = 0; i < 5; i++) {
    const a = i * 1.26, x = Math.cos(a), z = Math.sin(a), w = 0.3, tall = 0.7 + 0.35 * (i % 2);
    for (const s of [-1, 1]) m.vertex([x * 0.2 - z * w * s, -0.2, z * 0.2 + x * w * s], 0, 1, 0, root, 1, 0, 0);
    m.vertex([x * 0.8, tall, z * 0.8], 0, 1, 0, tip, 1, 0, 0);
  }
  return m.geometry();
}

function marramPlaces(rnd) {
  const out = [];
  for (let i = 0; i < 12000 && out.length < 1100; i++) {
    const x = lerp(-620, 800, rnd()), d = 63 + 60 * rnd(), z = shoreZ(x) + d;
    if (noise(x / 19 + 4, z / 13) < 0.47 || (seafront(x) > 0.3 && d > 104)) continue;
    out.push({ x, z, y: ground(x, z), s: 0.7 + 0.8 * rnd(), yaw: rnd() * 6.3, tint: rnd() });
  }
  return out;
}

// ---------------------------------------------------------------- things people built

const WOOD = color(0xb98f5e), DARK_WOOD = color(0x8a6641), WHITE = color(0xfdfaf2), RED = color(0xd5382f), GREEN = color(0x2f8f5b), GLASS = color(0x36566b);
const BRIGHT = [0xf26b3a, 0x20b2aa, 0xffc93c, 0xe8443a, 0x3a86d1, 0xf58fb0, 0xffffff, 0x7ccf6b].map(color);
const SKIN = color(0xd9a47c);

const onBeach = (x, d) => [x, ground(x, shoreZ(x) + d), shoreZ(x) + d];

function boardwalk(m) {
  const deck = (line, railSide) => {
    let last = null;
    walkLine([...line, line[line.length - 1]], 5.5, (x, z, dx, dz) => {
      const p = { x, y: ground(x, z) + 0.7, z, dx, dz };
      if (last && Math.hypot(last.x - x, last.z - z) > 0.5) {
        const mx = (last.x + x) / 2, mz = (last.z + z) / 2, len = Math.hypot(last.x - x, last.z - z) / 2 + 0.1, rise = (p.y - last.y) / 2, y = (p.y + last.y) / 2;
        m.place(mx, y, mz, Math.atan2(-last.dz, last.dx));
        const slab = (z0, z1, y0, y1, c) => {
          const a = -rise, b = rise;
          m.face([[-len, y1 + a, z1], [len, y1 + b, z1], [len, y1 + b, z0], [-len, y1 + a, z0]], c);
          m.face([[-len, y0 + a, z1], [len, y0 + b, z1], [len, y1 + b, z1], [-len, y1 + a, z1]], c);
          m.face([[len, y0 + b, z0], [-len, y0 + a, z0], [-len, y1 + a, z0], [len, y1 + b, z0]], c);
        };
        slab(-1.4, 1.4, -0.35, 0, WOOD);
        for (const s of railSide) {
          slab(s * 1.35 - 0.07, s * 1.35 + 0.07, 1.0, 1.16, WOOD);
          m.box(-0.09, -1.6, s * 1.35 - 0.09, 0.09, 1.05, s * 1.35 + 0.09, DARK_WOOD);
        }
      }
      last = p;
    });
  };
  deck(BOARDWALK, [-1, 1]);
  deck([[-74, 118], [20, 112], [120, 113], [206, 116]], [-1, 1]);
}

function lifeguardTower(m, x, d) {
  const [px, y, z] = onBeach(x, d);
  m.place(px, y, z, 0.12, 1.25);
  for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) m.box(i * 1.1 - 0.1, -0.5, j * 1.1 - 0.1, i * 1.1 + 0.1, 2.4, j * 1.1 + 0.1, WHITE);
  m.box(-1.7, 2.3, -1.9, 1.7, 2.5, 1.7, WOOD);
  m.box(-1.2, 2.5, -0.7, 1.2, 4.3, 1.5, WHITE, RED);
  m.box(-0.8, 3.2, -0.74, 0.8, 4, -0.6, GLASS);
  m.box(-1.22, 2.5, -0.76, 1.22, 2.95, 1.52, RED);
  m.box(-1.6, 4.3, -1.7, 1.6, 4.5, 1.8, RED);
  m.box(-1.75, 3.2, -1.9, 1.75, 3.3, -1.8, WHITE);
  m.box(1.5, 2.5, -1.8, 1.6, 7, -1.7, WHITE);
}

function surfSchool(m, x, d, roof) {
  const [px, y, z] = onBeach(x, d);
  m.place(px, y, z, 0.05);
  m.box(-4, -0.6, -2.2, 4, 3, 2.2, WOOD);
  m.box(-2.6, 1, -2.3, 2.6, 2.4, -2.1, GLASS);
  m.box(-3, 0.8, -3, 3, 1, -2.1, WHITE);
  m.box(-4.6, 3, -3.4, 4.6, 3.35, 2.7, roof);
  // Boards standing in a rack beside the hut.
  for (let i = 0; i < 11; i++) {
    const bx = 5.6 + i * 0.95, c = BRIGHT[(i * 5 + 2) % 8], h = 2.5 + 0.5 * ((i * 7) % 3) / 2, stripe = BRIGHT[(i * 3 + 1) % 8];
    m.face([[bx - 0.2, -0.1, -0.6], [bx + 0.2, -0.1, -0.6], [bx + 0.36, h * 0.45, -0.3], [bx + 0.22, h * 0.86, -0.05], [bx, h, 0.05], [bx - 0.22, h * 0.86, -0.05], [bx - 0.36, h * 0.45, -0.3]].reverse(), c);
    m.face([[bx + 0.05, 0, -0.65], [bx - 0.05, 0, -0.65], [bx - 0.05, h * 0.9, -0.1], [bx + 0.05, h * 0.9, -0.1]], stripe);
  }
  m.box(5, 0.9, -0.1, 16, 1.05, 0.05, DARK_WOOD);
}

function person(m, x, d, yaw, shirt, shorts, board) {
  const [px, y, z] = onBeach(x, d);
  m.place(px, y, z, yaw, 1.12);
  for (const s of [-0.11, 0.11]) m.lathe(s * 0.9, s * 1.2, 4, [[0.07, 0, SKIN], [0.1, 0.85, shorts]]);
  m.lathe(0, 0, 5, [[0.17, 0.72, shorts], [0.17, 0.95, shirt], [0.23, 1.36, shirt], [0.07, 1.46, SKIN]]);
  m.lathe(0, 0, 5, [[0.07, 1.46, SKIN], [0.13, 1.6, SKIN], [0.12, 1.7, DARK_WOOD], [0, 1.78, DARK_WOOD]]);
  for (const s of [-1, 1]) m.box(-0.06, 0.8, s * 0.27 - 0.05, 0.06, 1.36, s * 0.27 + 0.05, SKIN);
  if (board) m.box(-1.05, 0.78, 0.33, 1.05, 1.28, 0.42, board);
}

function parasol(m, x, d, c) {
  const [px, y, z] = onBeach(x, d);
  m.place(px, y, z, x);
  m.lathe(0, 0, 3, [[0.05, 0, WHITE], [0.05, 2.1, WHITE]]);
  m.lathe(0, 0, 8, [[1.55, 1.85, c], [0.9, 2.25, WHITE], [0, 2.45, c]]);
  m.box(1.2, 0.03, -0.9, 2.1, 0.08, 0.9, BRIGHT[Math.abs(Math.floor(x)) % 8]);
}

function bridge(m) {
  const deck = color(0xe2dacb), pier = color(0xbdb4a4);
  for (let z = 580; z < 748; z += 14) {
    m.place(-152, 0, z);
    m.box(-5.5, 6.6, 0, 5.5, 8, 14, deck, color(0xa39c93));
    m.box(-5.7, 8, 0, -5.2, 9, 14, deck); m.box(5.2, 8, 0, 5.7, 9, 14, deck);
    m.box(-3.8, -4, 6, 3.8, 6.6, 8, pier);
  }
}

function jetty(m, x0, x1, z, y) {
  m.place(0, 0, 0);
  m.box(Math.min(x0, x1), y - 0.4, z - 1.6, Math.max(x0, x1), y, z + 1.6, WOOD);
  for (let x = Math.min(x0, x1); x < Math.max(x0, x1); x += 7) for (const s of [-1.6, 1.4]) m.box(x, -4, z + s, x + 0.3, y + 0.9, z + s + 0.3, DARK_WOOD);
}

// Hull with a pointed bow towards +x.
function hull(m, L, W, y0, y1, c, deck, keep = 0.72) {
  const top = [[-L / 2, -W / 2], [L * 0.2, -W / 2], [L / 2, 0], [L * 0.2, W / 2], [-L / 2, W / 2]];
  for (let i = 0; i < 5; i++) {
    const [ax, az] = top[(i + 1) % 5], [bx, bz] = top[i];
    m.face([[ax * keep, y0, az * keep], [bx * keep, y0, bz * keep], [bx, y1, bz], [ax, y1, az]], c);
  }
  m.face(top.map(([x, z]) => [x, y1, z]).reverse(), deck);
}

function mooredBoats(m, rnd) {
  const hulls = [WHITE, WHITE, color(0x2f6fb0), RED, GREEN, color(0xf2c14b), color(0x7fc4d8)];
  const moor = (x, z, big) => {
    if (landHeight(x, z) > -1.6) return;
    const L = big ? 10 : 6 + 3 * rnd(), c = hulls[Math.floor(rnd() * 7)];
    m.place(x, 0, z, 0.5 + 0.35 * (rnd() - 0.5), 1.25);
    hull(m, L, L * 0.34, -0.5, 0.95, c, color(0xe9d8b8));
    m.box(-L * 0.18, 0.95, -L * 0.1, L * 0.14, 1.9, L * 0.1, WHITE);
    if (big) { m.box(0.2, 0.9, -0.08, 0.36, 13, 0.08, WHITE); m.box(-3.8, 2.1, -0.16, 0.2, 2.5, 0.16, color(0x2f6fb0)); }
  };
  for (let i = 0; i < 34; i++) moor(-300 - 250 * rnd(), 240 + 400 * rnd(), rnd() < 0.4);
  for (let i = 0; i < 16; i++) moor(-620 - 380 * rnd(), 150 + 90 * rnd(), rnd() < 0.55);
  // A regatta of small sails, all heeling the same way.
  const cloths = [WHITE, WHITE, color(0xfff0cf), BRIGHT[0], WHITE, BRIGHT[1], WHITE, BRIGHT[2]];
  [[-1010, 168], [-1085, 236], [-1180, 120], [-1240, 262], [-1330, 40], [-1420, 190], [-1490, 60], [-1560, 240], [-1600, -60], [-1690, 130], [-1450, -170], [-1330, -260]].forEach(([x, z], i) => {
    const yaw = 0.9 + 0.5 * (rnd() - 0.5), c = cloths[i % 8];
    m.place(x, 0, z, yaw, 1.7);
    hull(m, 7, 2.2, -0.4, 0.7, WHITE, WHITE);
    const mast = [0.5, 9.4, 1.5], main = [[0.4, 1.3, 0.1], [-3.2, 1.3, -0.7], mast], jib = [[3.3, 0.8, 0], [0.7, 1.2, 0.5], [0.6, 8, 1.3]];
    for (const sail of [main, jib]) for (const side of [sail, [...sail].reverse()]) for (const p of side) m.vertex(p, 0, 0.8, 0.6, c, 1, 0, 0);
  });
  for (let i = 0; i < 16; i++) moor(-1884 + 44 * rnd(), -100 + 90 * rnd(), true);
}

function lighthouse(m, x, z, s) {
  const lamp = color(0xffe7a0);
  m.place(x, ground(x, z) - 1, z, 0.3, s);
  m.box(-5, 0, -3.5, 5, 5, 3.5, WHITE, ROOFS[0]);
  m.lathe(0, 0, 10, [[2.4, 0, WHITE], [1.7, 12, WHITE], [2.5, 12.6, WHITE], [2.5, 13.4, WHITE], [1.3, 13.5, lamp], [1.3, 15.6, lamp], [1.7, 15.7, SLATE], [0, 17.4, SLATE]]);
}

function buildProps(rnd) {
  const m = new Mesher();
  boardwalk(m);
  lifeguardTower(m, 64, 33); lifeguardTower(m, 545, 34);
  surfSchool(m, -10, 56, BRIGHT[1]); surfSchool(m, 118, 58, BRIGHT[0]); surfSchool(m, 505, 56, BRIGHT[2]); surfSchool(m, 684, 56, BRIGHT[4]);
  for (const [x, d, c] of [[36, 40, 0], [46, 45, 2], [58, 38, 4], [98, 42, 3], [108, 37, 1], [140, 44, 5], [160, 40, 2], [-52, 42, 3], [-70, 37, 1], [210, 43, 0], [470, 40, 1], [580, 41, 0], [596, 37, 4], [640, 42, 2]]) parasol(m, x, d, BRIGHT[c]);
  const crowd = [[-6, 14], [-4.4, 15], [27, 22], [52, 11], [53.6, 10.4], [66, 27], [88, 16], [104, 31], [112, 12], [126, 20], [127.5, 21], [-28, 30], [-41, 19], [-60, 12], [152, 15], [176, 24], [190, 12], [16, 48], [240, 14], [241.6, 14.6], [300, 18], [-110, 14], [-180, 16], [395, 15], [492, 20], [520, 13], [521.6, 13.8], [560, 24], [612, 14], [650, 18]];
  crowd.forEach(([x, d], i) => person(m, x, d, i % 3 ? rnd() * 6.3 : 1.5, BRIGHT[(i * 3 + 1) % 8], BRIGHT[(i * 5) % 8], i % 4 === 0 ? BRIGHT[(i + 2) % 8] : null));
  bridge(m);
  jetty(m, -300, -226, 316, 1.7);
  jetty(m, -693, -690, 128, 1.6);
  m.place(-712, 0, 134); m.box(-1.5, -4, -26, 1.5, 1.6, 8, WOOD);
  mooredBoats(m, rnd);
  lighthouse(m, PLACES.mouro.x, PLACES.mouro.z, 1.5);
  // The needle on top of Peña Cabarga.
  const cx = PLACES.cabarga.x, cz = PLACES.cabarga.z + 150, concrete = color(0xe9e4da);
  m.place(cx, ground(cx, cz) - 4, cz);
  m.lathe(0, 0, 8, [[7, 0, concrete], [3.4, 40, concrete], [8, 46, concrete], [8, 54, SLATE], [2, 60, concrete], [0.8, 92, RED]]);
  return m.geometry();
}

// Tall feather banners of the surf schools. uv.x is the distance from the pole, which drives the waving.
function buildFlags() {
  const m = new Mesher();
  const feather = (x, d, c, h = 6.2) => {
    const [px, y, z] = onBeach(x, d);
    m.place(px, y, z, 0.25);
    m.box(-0.05, 0, -0.05, 0.05, h, 0.05, WHITE);
    for (let i = 0; i < 5; i++) {
      const y0 = h * (0.24 + i * 0.152), y1 = y0 + h * 0.152, w0 = 1.25 - 0.06 * i * i * 0.6, w1 = 1.25 - 0.06 * (i + 1) * (i + 1) * 0.6, tone = i === 2 ? WHITE : c;
      const p = [[0, y0, 0, 0], [w0, y0, 0, 1], [w1, y1, 0, 1], [0, y1, 0, 0]];
      for (const k of [0, 1, 2, 0, 2, 3]) m.vertex(p[k], 0, 0.6, -0.8, tone, 1, p[k][3], 0);
    }
  };
  [[-22, 45], [-15, 43], [12, 44], [19, 46], [106, 47], [112, 45], [132, 47], [139, 49], [495, 46], [501, 45], [520, 47], [668, 44], [675, 45], [700, 46]].forEach(([x, d], i) => feather(x, d, BRIGHT[[1, 0, 2, 4, 0, 3, 2, 1, 2, 1, 0, 3, 2, 4][i]]));
  feather(38, 27, GREEN, 4.6); feather(66.5, 29, GREEN, 6.4); feather(547, 30, BRIGHT[2], 6.4);
  return m.geometry();
}

function buildFerry() {
  const m = new Mesher();
  hull(m, 24, 6.6, -0.6, 0.5, GREEN, GREEN, 0.8);
  m.place(0, 1, 0); hull(m, 24.4, 6.8, -0.5, 1.1, WHITE, WHITE, 0.98);
  m.place(0, 1.65, 0); hull(m, 24.9, 7, 0, 0.45, RED, color(0xd9cdb6), 1);
  m.place(0, 2.1, 0);
  m.box(-10, 0, -2.7, 6.2, 2.4, 2.7, WHITE);
  m.box(-9.4, 0.8, -2.76, 5.6, 1.8, 2.76, GLASS);
  m.box(-10.6, 2.4, -3, 6.8, 2.65, 3, RED);
  m.box(2.4, 2.65, -1.8, 6, 4.6, 1.8, WHITE, GREEN);
  m.box(2.9, 3.3, -1.85, 6.06, 4.2, 1.85, GLASS);
  for (const x of [-10, -6.4, -2.8, 0.8]) for (const z of [-2.7, 2.6]) m.box(x, 2.65, z, x + 0.12, 5, z + 0.12, WHITE);
  m.box(-10.6, 5, -3, 1.4, 5.2, 3, GREEN, WHITE);
  m.box(-10.4, 2.65, -2.8, 0.8, 3.3, -2.7, GREEN); m.box(-10.4, 2.65, 2.7, 0.8, 3.3, 2.8, GREEN);
  m.box(0.4, 5, -0.1, 0.6, 8, 0.1, WHITE);
  return m.geometry();
}

// ---------------------------------------------------------------- Santander

// Coastline, clockwise on the map: the bay front from the Magdalena to the port, then the open sea from the west back
// to the beaches of El Sardinero. Each point is [x, z, how much of a beach, how much of a cliff]; the rest is quay.
const COAST = [
  [-1922, -268, 1, 0], [-1893, -218, 1, 0], [-1889, -140, 1, 0], [-1897, -108, 0, 0], [-1902, 60, 0, 0], [-1908, 318, 0, 0],
  [-2046, 330, 0, 0], [-2050, 398, 0, 0], [-1984, 404, 0, 0], [-1990, 520, 0, 0], [-2140, 540, 0, 0], [-2230, 640, 0, 0], [-2440, 705, 0.5, 0], [-2620, 880, 0.5, 0],
  [-5300, 880, 0, 0], [-5300, -620, 0, 1], [-4700, -700, 0, 1], [-4150, -600, 0, 1], [-3700, -720, 0, 1], [-3250, -690, 0, 1], [-2980, -770, 0, 1], [-2760, -880, 0, 1],
  [-2620, -935, 0, 1], [-2490, -925, 0, 1], [-2425, -880, 0, 1], [-2398, -815, 0, 1], [-2330, -790, 0, 1], [-2262, -768, 0, 1], [-2268, -742, 0.4, 0.6],
  [-2292, -728, 1, 0], [-2262, -680, 1, 0], [-2212, -632, 1, 0], [-2170, -624, 0, 0.8], [-2148, -606, 0, 0.8], [-2162, -588, 0, 0.8],
  [-2196, -580, 1, 0], [-2168, -540, 1, 0], [-2112, -498, 1, 0], [-2070, -496, 0, 1], [-2010, -470, 0, 1], [-1930, -430, 0, 1],
];

// Distance to that coastline (positive inland) with the kind of its nearest stretch.
const nearCoast = { d: 0, beach: 0, cliff: 0 };
function coast(x, z) {
  let best = Infinity, inside = false;
  for (let i = 0; i < COAST.length; i++) {
    const a = COAST[i], b = COAST[(i + 1) % COAST.length], ex = b[0] - a[0], ez = b[1] - a[1];
    const t = Math.min(1, Math.max(0, ((x - a[0]) * ex + (z - a[1]) * ez) / (ex * ex + ez * ez))), dx = x - a[0] - t * ex, dz = z - a[1] - t * ez, d = dx * dx + dz * dz;
    if (d < best) { best = d; nearCoast.beach = lerp(a[2], b[2], t); nearCoast.cliff = lerp(a[3], b[3], t); }
    if (a[1] > z !== b[1] > z && x < a[0] + (z - a[1]) / ez * ex) inside = !inside;
  }
  nearCoast.d = inside ? Math.sqrt(best) : -Math.sqrt(best);
  return nearCoast;
}

// Hills as [x, z, height, width]. The first five are the long ridge that the city climbs.
const HILLS = [
  [-2300, -330, 34, 190], [-2430, -190, 58, 230], [-2540, -30, 72, 260], [-2600, 150, 70, 260], [-2720, 330, 48, 260],
  [-3150, 440, 90, 190], [-3550, 60, 30, 420], [-4000, -250, 55, 460], [-4300, 420, 130, 520], [-4900, -100, 120, 560],
];
const magdalena = (x, z) => Math.hypot((x + 1830) / 190, (z + 330) / 95);
const PALACE = { x: -1846, z: -300 };

function santanderHeight(x, z) {
  const { d, beach, cliff } = coast(x, z);
  let h = d < 0 ? Math.max(-9, d * 0.6) : lerp(lerp(3.6 * smooth(0, 2, d), 6.5 * smooth(-4, 95, d), beach), 36 * smooth(-2, 30, d) * (0.7 + 0.5 * noise(x / 70, z / 70)), cliff);
  if (d > 0) {
    let hills = 0;
    for (const [hx, hz, top, wide] of HILLS) hills += top * Math.exp(-((x - hx) ** 2 + (z - hz) ** 2) / (wide * wide));
    h += (hills + smooth(-2950, -3600, x) * 40 * noise(x / 210 + 4, z / 190)) * smooth(10, 330, d);
  }
  const m = magdalena(x, z);
  if (m < 1.3) {
    const bay = smooth(-20, 60, z + 330), knoll = 11 * smooth(95, 25, Math.hypot(x - PALACE.x, (z - PALACE.z) * 1.4));
    h = Math.max(h, lerp(-9, 19 + 5 * noise(x / 40, z / 40) + knoll, smooth(1.06, lerp(0.87, 0.72, bay), m + 0.07 * (noise(x / 23, z / 23) - 0.6))));
  }
  return h;
}
const inSantander = (x, z) => x < -1600 && z < 700;

// Where streets run: x of the first street for a given z, 14 m inland of the quays and behind the beaches.
const FIRST_STREET = [[-930, -2720], [-850, -2620], [-770, -2440], [-725, -2392], [-632, -2312], [-606, -2232], [-585, -2300], [-500, -2214], [-430, -2060], [-330, -2045], [-260, -1992], [-140, -1985], [-100, -1926], [300, -1934], [335, -2068], [400, -2074], [540, -2170], [640, -2262], [705, -2460], [880, -2650]];
function table(points, v) {
  let i = 1;
  while (i < points.length - 1 && v > points[i][0]) i++;
  const [a, p] = points[i - 1], [b, q] = points[i];
  return lerp(p, q, Math.min(1, Math.max(0, (v - a) / (b - a))));
}
// Street number `o` metres up the hill: the first street moved inland, smoother the farther it is from the water.
function street(o, z) {
  const blur = 12 + o * 0.32;
  let x = 0;
  for (let i = -2; i <= 2; i++) x += table(FIRST_STREET, z + i * blur) / 5;
  return x - o + 0.05 * o * (noise(z / 130, o / 90) - 0.5) + 14 * (noise(z / 95, o / 40 + 7) - 0.5) * smooth(0, 60, o);
}

// Ground that the rows of houses leave free: [x, z, radius].
const GARDENS = [
  [-1965, 178, 42], [-1935, 178, 36], [-2030, 172, 26], [-1950, 262, 44], [-2085, -292, 48], [-2290, -545, 44], [-2300, 60, 26], [-2190, -90, 34], [-2130, -640, 60],
  [-2040, 440, 62], [-2010, 490, 58], [-2360, 260, 30], [-2470, -330, 40], [-2180, -430, 36], [-2090, 60, 16],
];

function santanderTerrain() {
  const positions = [], index = [], kinds = [];
  // A grid for the land itself, kept a little below the shore strip where the two overlap.
  const xs = [...spread(-5300, -2900, () => 160), ...spread(-2900, -2460, () => 44).slice(1), ...spread(-2460, -1884, () => 27).slice(1)];
  const zs = [...spread(-960, -420, () => 26), ...spread(-420, 330, () => 34).slice(1), ...spread(330, 940, () => 40).slice(1)];
  const raw = [];
  for (const z of zs) for (const x of xs) {
    const h = santanderHeight(x, z), low = h - 2.4 * smooth(80, 45, coast(x, z).d);
    raw.push(coast(x, z).d - 14); positions.push(x, raw[raw.length - 1] < 0 ? -5 : low, z);
  }
  for (let j = 0; j < zs.length - 1; j++) for (let i = 0; i < xs.length - 1; i++) {
    const a = j * xs.length + i, b = a + 1, c = a + xs.length, d = c + 1;
    if (Math.max(raw[a], raw[b], raw[c], raw[d]) > 0) index.push(a, c, b, b, c, d);
  }
  // The shore strip follows the coastline, with a wall at the water where there is a quay.
  let last = -1;
  const across = [-6, 0, 2.2, 14, 32, 58, 92];
  const inland = (a, b) => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]); return [(b[1] - a[1]) / l, (a[0] - b[0]) / l]; };
  COAST.forEach((p, i) => {
    const q = COAST[i + 1];
    if (!q || (p[0] < -4000 && q[0] < -4000)) { last = -1; return; }
    const ex = q[0] - p[0], ez = q[1] - p[1], n = Math.max(1, Math.round(Math.hypot(ex, ez) / (p[0] < -2800 ? 120 : 26)));
    const own = inland(p, q), start = i ? inland(COAST[i - 1], p) : own, end = COAST[i + 2] ? inland(q, COAST[i + 2]) : own;
    for (let k = last < 0 ? 0 : 1; k <= n; k++) {
      const t = k / n, side = t < 0.5 ? start : end, w = 0.5 * Math.abs(2 * t - 1) ** 3;
      const nx = lerp(own[0], side[0], w), nz = lerp(own[1], side[1], w), l = Math.max(0.6, Math.hypot(nx, nz)), base = positions.length / 3;
      across.forEach((s, r) => {
        const x = p[0] + ex * t + nx / l * s, z = p[1] + ez * t + nz / l * s, near = coast(x, z), quay = 1 - Math.min(1, near.beach + near.cliff);
        positions.push(x, r === 0 ? -5 : r === 1 ? 2.6 * quay : santanderHeight(x, z), z);
        if (last >= 0 && r) { const b = base + r, a = last + r; index.push(a - 1, b - 1, a, a, b - 1, b); }
      });
      last = base;
    }
  });
  // The Magdalena peninsula, with rings packed at its rocky edge.
  const rings = [0, 0.24, 0.42, 0.56, 0.66, 0.74, 0.81, 0.87, 0.93, 0.98, 1.04, 1.1], sides = 72, centre = positions.length / 3;
  for (const r of rings) for (let i = 0; i < sides; i++) {
    const a = i / sides * Math.PI * 2, x = -1830 + Math.cos(a) * 190 * r, z = -330 + Math.sin(a) * 95 * r;
    positions.push(x, santanderHeight(x, z), z);
  }
  for (let k = 0; k < rings.length - 1; k++) for (let i = 0; i < sides; i++) {
    const a = centre + k * sides + i, b = centre + k * sides + (i + 1) % sides;
    index.push(b, b + sides, a + sides);
    if (k) index.push(a, b, a + sides);
  }
  return terrainGeometry(positions, index, paintSantander);
}

const GOLD = color(0xf3cd86), PAVING = color(0xd9ccb4), QUAY = color(0xcfc4b0);
function paintSantander(x, z, h, ny, out) {
  const { d, beach, cliff } = coast(x, z), m = magdalena(x, z), n = noise(x / 23, z / 23);
  const cove = m < 1.25 && z > -318 ? smooth(9, 4, h) * smooth(-1700, -1760, x) : 0;                     // small beaches on the bay side of the Magdalena
  const sand = Math.max(cove, m < 1.02 ? 0 : beach * smooth(100, 80, d + 14 * n));
  const garden = GARDENS.some(([gx, gz, r]) => Math.hypot(x - gx, z - gz) < r) ? 1 : 0;
  const town = m < 1.02 ? 0 : smooth(-3000, -2850, x) * smooth(-860, -790, z) * (1 - cliff * smooth(70, 30, d)) * (1 - 0.9 * garden) * (0.42 + 0.4 * noise(x / 60, z / 60));
  const tone = sand > 0.4 ? GOLD : d < 26 ? QUAY : PAVING;
  const rock = m < 1.2 && !cove ? smooth(0.9, 0.7, ny) + smooth(9, 4, h) : cliff * Math.max(smooth(0.86, 0.68, ny), smooth(13, 6, h));
  out.color.push(tone.r, tone.g, tone.b);
  out.mask.push(Math.max(sand, d < 24 && !beach && !cliff ? 1 : 0, town), Math.min(1, rock), 0.55, m < 1 ? 0.62 * smooth(0.95, 0.75, m) * (1 - cove) : 0.5 * smooth(-2850, -3100, x) * noise(x / 130, z / 130));
}

// Fronts and roofs of the city, 4 x 2 cells like the other facades. Seen from two kilometres away, so the windows are pale.
const BLOCK = cell(0), GALLERIES = cell(1), STATELY = cell(2), OFFICE = cell(3), HOMES = cell(4), CITY_TILES = cell(6);
function cityTexture() {
  const c = canvas(1024, 512), g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, 1024, 512);
  const part = (i, draw) => { g.save(); g.translate((i % 4) * 256, Math.floor(i / 4) * 256); draw(); g.restore(); };
  const windows = (cols, rows, w, h, tint, sill) => {
    for (let f = 0; f < rows; f++) for (let b = 0; b < cols; b++) {
      const x = (b + 0.5) * 256 / cols - w / 2, y = (f + 0.5) * 256 / rows - h / 2;
      g.fillStyle = tint[(f * 5 + b * 3) % tint.length]; g.fillRect(x, y, w, h);
      if (sill) { g.fillStyle = sill; g.fillRect(x - 5, y + h, w + 10, 5); }
    }
  };
  part(0, () => { windows(6, 6, 20, 24, ['#a9b4bb', '#8f9ea9', '#b9bfc0', '#a3b0b8', '#cdb79a'], '#e3d6c2'); });
  part(1, () => {                                                       // glazed galleries of Paseo de Pereda: white frames over sea-green glass
    for (const x of [14, 100, 186]) {
      g.fillStyle = '#8fb3ba'; g.fillRect(x, 26, 56, 178);
      g.fillStyle = '#b9d4d6'; g.fillRect(x, 26, 24, 178);
      g.fillStyle = '#fff'; for (let i = 0; i <= 4; i++) g.fillRect(x + i * 13.2, 26, 4, 178);
      for (let f = 0; f <= 4; f++) g.fillRect(x - 3, 22 + f * 44, 62, 11);
    }
    for (const x of [76, 162]) for (let f = 0; f < 4; f++) { g.fillStyle = '#93a3ad'; g.fillRect(x + 3, 36 + f * 44, 13, 27); }
    g.fillStyle = '#d6c6ab'; g.fillRect(0, 214, 256, 42);
    for (let i = 0; i < 6; i++) { g.fillStyle = '#6f7f88'; g.fillRect(10 + i * 42, 222, 26, 34); }
  });
  part(2, () => { windows(7, 4, 17, 40, ['#7d8f9c', '#6f8391', '#8b9aa3'], '#e2d3b6'); g.fillStyle = '#e6d8bd'; for (let f = 1; f < 4; f++) g.fillRect(0, f * 64 - 3, 256, 5); });
  part(3, () => { for (let f = 0; f < 9; f++) { g.fillStyle = f % 3 ? '#9fb0b9' : '#8ea2ae'; g.fillRect(6, 8 + f * 28, 244, 14); } g.fillStyle = '#fff'; for (let b = 1; b < 7; b++) g.fillRect(b * 36, 0, 7, 256); });
  part(4, () => { windows(5, 5, 24, 22, ['#a7b3ba', '#98a7b0', '#bcc3c4'], '#e9ded0'); g.fillStyle = 'rgba(214,150,104,.55)'; for (const [b, f] of [[0, 1], [3, 0], [2, 2], [4, 3], [1, 4]]) g.fillRect(b * 51 + 8, f * 51 + 8, 36, 8); });
  part(6, () => {
    for (let y = 0; y < 256; y += 16) { const s = 226 + 29 * noise(y * 0.9, 4); g.fillStyle = `rgb(${s},${s - 4},${s - 8})`; g.fillRect(0, y, 256, 16); g.fillStyle = 'rgba(90,40,20,.16)'; g.fillRect(0, y, 256, 4); }
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

const LIME = [0xfffdf6, 0xfff8ea, 0xfff4de, 0xffffff, 0xffeed0, 0xfff0e0, 0xfffaf0, 0xfde8c4].map(color);
const CLAY = [0xe9a27c, 0xdf906a, 0xf0b493].map(color);
const TOWN_TOP = [0xf1e7d8, 0xe9e0d2, 0xf6efe2].map(color), MANSARD = color(0x7d8d9d), PALACE_STONE = color(0xfff0d0);

function buildSantander(rnd) {
  const m = new Mesher(), pick = list => list[Math.floor(rnd() * list.length)];
  const east = Math.PI / 2;                                            // this yaw turns a front (local +z) towards the bay
  const at = (x, z, yaw, scale = 1, lift = 0) => m.place(x, santanderHeight(x, z) - 1 + lift, z, yaw, scale);

  // Houses along the streets. Nobody ever sees the city from the west, so they have no back.
  const house = (X, Z, H, rise, wall, roof, front) => {
    m.face([[-X, 0, Z], [X, 0, Z], [X, H, Z], [-X, H, Z]], wall, front, 0.74);
    m.face([[X, 0, Z], [X, 0, -Z], [X, H, -Z], [X, H, Z]], wall, HOMES, 0.74);
    m.face([[-X, 0, -Z], [-X, 0, Z], [-X, H, Z], [-X, H, -Z]], wall, HOMES, 0.74);
    if (!rise) return m.face([[-X, H, Z], [X, H, Z], [X, H, -Z], [-X, H, -Z]], roof);
    const k = Math.max(0, X - Z), R = H + rise;
    m.face([[-X - 0.8, H, Z + 0.8], [X + 0.8, H, Z + 0.8], [k, R, 0], [-k, R, 0]], roof, CITY_TILES);
    m.face([[X + 0.8, H, Z + 0.8], [X + 0.8, H, -Z], [k, R, 0]], roof, CITY_TILES);
    m.face([[-X - 0.8, H, -Z], [-X - 0.8, H, Z + 0.8], [-k, R, 0]], roof, CITY_TILES);
  };
  const slab = (x0, y0, z0, x1, y1, z1, wall, front, top = wall) => {  // box with windows on its long sides
    m.face([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], wall, front, 0.85);
    m.face([[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], wall, front, 0.85);
    m.face([[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], wall);
    m.face([[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], wall);
    m.face([[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], top);
  };
  const turret = (x, z, r, h, cap, wall, roof) => m.lathe(x, z, 8, [[r, 0, wall], [r, h, wall], [r * 1.25, h + 0.1, roof], [r * 0.6, h + cap * 0.6, roof], [0, h + cap, roof]]);

  for (let o = 0; o < 1180; o += 29 + o * 0.024) {
    let z = -900 + 25 * rnd(), run = 0;
    while (z < 690) {
      const L = 15 + 15 * rnd(), lean = (street(o, z + 16) - street(o, z)) / 16, along = Math.hypot(1, lean), zc = z + L / 2 / along, x = street(o, zc);
      z += L / along + 0.8;
      if ((run += L) > 78) { run = 0; z += 11; }
      const { d, beach, cliff } = coast(x, zc), centre = smooth(-170, -60, zc) * smooth(345, 290, zc);
      if (d < 12 + 84 * beach + 40 * cliff || x < -3000 || magdalena(x, zc) < 1.16 || (zc < -735 && x > -2640) || (o === 0 && zc > -66 && zc < 150) || GARDENS.some(([gx, gz, r]) => Math.hypot(x - gx, zc - gz) < r + 9)) continue;
      if (rnd() < 0.05 + 0.75 * smooth(520, 1150, o) + 0.25 * smooth(-430, -500, zc)) continue;
      const tower = rnd() < 0.018 ? 20 : 0, H = lerp(12, 20, centre) + 6 * rnd() + tower + (zc > 330 ? 5 : 0), hip = !tower && rnd() < 0.54;
      at(x, zc, Math.atan2(1, -lean), 1, -2);
      house(L / 2, 6.4 + 1.6 * rnd(), H + 2, hip ? 3.4 + rnd() : 0, pick(LIME), hip ? pick(CLAY) : pick(TOWN_TOP), centre > 0.5 && o < 130 && rnd() < 0.6 ? GALLERIES : pick([BLOCK, BLOCK, HOMES, OFFICE]));
    }
  }

  // Paseo de Pereda, the bay front, and the bank with the great arch.
  for (let z = -62, i = 0; z < 88; i++) {
    const L = 16 + 6 * rnd(), H = 23 + 4 * ((i * 5) % 3) / 2;
    at(-1938, z + L / 2, east);
    house(L / 2, 9, H, i % 3 === 1 ? 5.5 : 3.6, LIME[[0, 3, 1, 6][i % 4]], i % 3 === 1 ? MANSARD : CLAY[i % 3], GALLERIES);
    if (i % 3 === 0) { m.place(-1930, m.oy, z + 2.6, 0); turret(0, 0, 2.6, H + 1, 7, LIME[3], MANSARD); }
    z += L + 0.6;
  }
  at(-1940, 119, east);
  for (const s of [-1, 1]) { m.ox = -1940; m.oz = 119 - s * 19; house(10, 9.5, 27, 0, PALACE_STONE, TOWN_TOP[2], STATELY); }
  m.oz = 119;
  slab(-9, 21, -9, 9, 31, 9, PALACE_STONE, PLAIN);
  m.box(-6, 31, -5, 6, 35, 7, PALACE_STONE);
  m.face([[-9, 0, -6], [9, 0, -6], [9, 21, -6], [-9, 21, -6]], color(0x9fb0c0));
  for (let i = 0; i < 6; i++) {
    const a = Math.PI * (1 - i / 6), b = Math.PI * (1 - (i + 1) / 6), p = [Math.cos(a) * 7, 12 + Math.sin(a) * 7], q = [Math.cos(b) * 7, 12 + Math.sin(b) * 7];
    m.face([[p[0], p[1], 9.4], [q[0], q[1], 9.4], [q[0], 21, 9.4], [p[0], 21, 9.4]], PALACE_STONE);
  }

  // Centro Botin: two pale pebbles on stilts, reaching out over the water.
  const pearl = color(0xf3f6f6), glass = color(0x86a9b8);
  for (const [z, long] of [[161, 30], [197, 25]]) {
    m.place(-1901, 0, z);
    for (const x of [-16, 0, 14]) for (const s of [-8, 8]) m.box(x - 0.6, -3, s - 0.6, x + 0.6, 12, s + 0.6, WHITE);
    m.tube([-long, 19, 0], [long, 19, 0], 14, [[0, 0, 0, pearl], [0.01, 11, 7, pearl], [0.1, 15, 10, pearl], [0.3, 16.5, 11.5, pearl], [0.75, 16.5, 11.5, pearl], [0.94, 15, 10, pearl], [0.99, 12, 7.6, pearl], [0.992, 11.4, 7, glass], [1, 0, 0, glass]]);
  }

  // The cathedral and two more churches.
  at(-2030, 172, east, 1.25);
  walls(m, 17, 7, 0, 14, PALACE_STONE, STATELY, STATELY); hipRoof(m, 17, 7, 14, 4, 0.6, CLAY[1]);
  for (const [x, z, s] of [[-2009, 158, 1.35], [-2300, 60, 1.3], [-2190, -92, 1.15]]) {
    at(x, z, east, s);
    m.box(-4.4, 0, -4.4, 4.4, 30, 4.4, PALACE_STONE);
    m.box(-5, 25, -5, 5, 26.5, 5, STONE);
    m.lathe(0, 0, 8, [[3.4, 30, PALACE_STONE], [3.4, 36, PALACE_STONE], [4.2, 36.1, MANSARD], [2.4, 39.5, MANSARD], [0.4, 42, MANSARD], [0, 47, MANSARD]]);
  }

  // Ferry terminal with the ferry to England alongside.
  at(-1946, 262, east); slab(-34, 0, -9, 34, 11, 9, LIME[3], OFFICE, TOWN_TOP[2]);
  m.place(-1882, 0, 268, east);
  const navy = color(0x2a5e9e), hot = color(0xe8563a);
  hull(m, 152, 25, -2, 4.5, navy, navy, 0.94); hull(m, 156, 27, 4.5, 15, WHITE, TOWN_TOP[2], 0.95);
  slab(-66, 15, -11, 40, 24, 11, WHITE, OFFICE); slab(-60, 24, -10, 34, 31, 10, WHITE, OFFICE, TOWN_TOP[2]); slab(16, 31, -10.5, 30, 36, 10.5, WHITE, OFFICE);
  m.tube([-34, 31, 0], [-38, 45, 0], 8, [[0, 5, 7, navy], [0.62, 4.4, 6, navy], [0.63, 4.4, 6, hot], [0.8, 4.2, 5.6, hot], [0.81, 4.2, 5.6, navy], [1, 4, 5.2, navy], [1, 0, 0, SLATE]]);
  m.box(20, 36, -0.5, 21, 47, 0.5, WHITE);

  // The port: two cranes, a silo and stacked containers.
  for (const [x, z, c, turn] of [[-2002, 436, color(0x3f87c9), 0.5], [-2004, 492, color(0xf0653f), 0.15]]) {
    m.place(x, 3, z, turn, 1.15);
    for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) m.tube([i * 7, 0, j * 7], [i * 3, 17, j * 3], 4, [[0, 1.1, 1.1, c], [1, 0.9, 0.9, c]]);
    m.box(-5, 17, -4, 5, 24, 4, c, WHITE); m.tube([0, 24, 0], [-2, 42, 0], 4, [[0, 2.2, 2.2, c], [1, 1.1, 1.1, c]]);
    m.tube([3, 22, 0], [35, 50, 0], 4, [[0, 1.6, 1.6, c], [1, 0.6, 0.6, c]]); m.tube([-2, 42, 0], [35, 50, 0], 3, [[0, 0.35, 0.35, WHITE], [1, 0.35, 0.35, WHITE]]);
    m.box(-11, 21, -3, -5, 26, 3, SLATE); m.tube([35, 50, 0], [35, 16, 0], 3, [[0, 0.3, 0.3, SLATE], [1, 0.3, 0.3, SLATE]]);
  }
  for (let i = 0; i < 22; i++) { m.place(-2030 - 9 * (i % 6), 3.4 + 4 * (i > 12), 455 + 15 * (Math.floor(i / 6) % 3), 0.03); m.box(-3.6, 0, -6, 3.6, 4, 6, BRIGHT[(i * 5 + 2) % 8]); }
  for (const z of [470, 486, 502]) { m.place(-2100, 3, z); m.lathe(0, 0, 9, [[7.4, 0, LIME[1]], [7.4, 30, LIME[1]], [0, 34, LIME[0]]]); }

  // Hotel Real on the slope above the Magdalena.
  at(-2085, -292, east - 0.25, 1.2);
  walls(m, 27, 8, 0, 21, LIME[3], STATELY, STATELY); hipRoof(m, 27, 8, 21, 6, 0.8, MANSARD);
  for (const s of [-1, 0, 1]) { slab(s * 21 - 5, 0, 7, s * 21 + 5, 24, 11, LIME[3], STATELY); m.lathe(s * 21, 9, 8, [[5.4, 24, MANSARD], [3.6, 29, MANSARD], [0, 33, MANSARD]]); }

  // Gran Casino behind the first beach of El Sardinero.
  at(-2288, -548, east + 0.35, 1.35);
  m.box(-34, -2, -10, 34, 4, 17, LIME[1], TOWN_TOP[2]);
  walls(m, 25, 8, 4, 18, WHITE, STATELY, STATELY); m.face([[-25, 18, 8], [25, 18, 8], [25, 18, -8], [-25, 18, -8]], TOWN_TOP[2]);
  slab(-8, 4, 8, 8, 21, 11, WHITE, GALLERIES); m.face([[-9, 21, 11.6], [9, 21, 11.6], [0, 26, 11.6]], WHITE);
  for (const s of [-1, 1]) { slab(s * 19 - 4.5, 4, 5, s * 19 + 4.5, 24, 12, WHITE, STATELY); m.lathe(s * 19, 8.5, 8, [[5, 24, CLAY[0]], [4, 27, CLAY[0]], [1.4, 30, CLAY[0]], [1.2, 33, WHITE], [0, 36, CLAY[1]]]); }

  // The royal palace of the Magdalena: pale stone, steep slate, two towers.
  const slate = color(0x66788c);
  at(PALACE.x, PALACE.z, 1.25, 2);
  m.box(-31, -3, -9, 31, 1.4, 13, STONE, color(0xd9cfae));
  walls(m, 25, 6, 1, 13, PALACE_STONE, STATELY, STATELY); hipRoof(m, 25, 6, 13, 8, 0.5, slate);
  walls(m, 6, 8.5, 1, 15, PALACE_STONE, STATELY, STATELY); hipRoof(m, 6, 8.5, 15, 9, 0.4, slate);
  for (const x of [-15, 14]) { slab(x - 3.6, 1, 0, x + 3.6, 13, 8, PALACE_STONE, STATELY); m.face([[x - 4, 13, 8.7], [x + 4, 13, 8.7], [x, 19.5, 8.7]], PALACE_STONE); m.face([[x + 4, 13, 8.7], [x + 4, 13, 0], [x, 19.5, 0], [x, 19.5, 8.7]], slate); m.face([[x - 4, 13, 0], [x - 4, 13, 8.7], [x, 19.5, 8.7], [x, 19.5, 0]], slate); }
  for (const [x, z, r, h, cap] of [[-23, 5, 4.4, 20, 9], [8, 8.5, 3.7, 23, 10]]) {
    slab(x - r, 0, z - r, x + r, h, z + r, PALACE_STONE, STATELY);
    m.box(x - r - 0.5, h - 1.2, z - r - 0.5, x + r + 0.5, h, z + r + 0.5, STONE);
    for (const [ax, az, bx, bz] of [[-1, 1, 1, 1], [1, 1, 1, -1], [1, -1, -1, -1], [-1, -1, -1, 1]]) m.face([[x + ax * (r + 0.5), h, z + az * (r + 0.5)], [x + bx * (r + 0.5), h, z + bz * (r + 0.5)], [x + bx * 0.7, h + cap, z + bz * 0.7], [x + ax * 0.7, h + cap, z + az * 0.7]], slate, CITY_TILES);
    m.box(x - 0.25, h + cap, z - 0.25, x + 0.25, h + cap + 4, z + 0.25, slate);
  }
  for (const x of [-19, -6, 1, 11, 20]) m.box(x - 0.9, 17, -1.2, x + 0.9, 23.5, 0.8, PALACE_STONE, CLAY[1]);

  lighthouse(m, -2480, -848, 2.7);

  // The sun stands behind the city, so its light is painted on: shaded fronts stay bright, southern walls and roofs glow.
  const g = m.geometry(), n = g.attributes.normal.array, c = g.attributes.color.array;
  for (let i = 0; i < n.length; i += 3) {
    const lit = Math.max(0, n[i] * SUN.x + n[i + 1] * SUN.y + n[i + 2] * SUN.z);
    c[i] *= 1.06 + 0.62 * lit; c[i + 1] *= 1.03 + 0.5 * lit; c[i + 2] *= 1.02 + 0.3 * lit;
  }
  return g;
}

// Foam lines and pale shallows off the beaches of Santander, as patches for the water film.
const SANTANDER_SHALLOWS = [
  { x: -1868, z: -175, rx: 40, rz: 95, yaw: 0, y: 0.14, c: color(0x7fd6c4), alpha: 0.8 }, { x: -1812, z: -238, rx: 95, rz: 34, yaw: 0, y: 0.15, c: color(0x7fd6c4), alpha: 0.8 },
  { x: -2112, z: -560, rx: 74, rz: 110, yaw: -0.62, y: 0.14, c: color(0x7fd6c4), alpha: 0.85 }, { x: -2212, z: -705, rx: 74, rz: 110, yaw: -0.65, y: 0.15, c: color(0x7fd6c4), alpha: 0.85 },
];

// ---------------------------------------------------------------- the beach where the game starts

// He runs from (-236, 10) into the sea with the camera behind him, so nothing stands near this line.
const RUN_X = -236;
// Seaweed and shells lie along the highest line the last tide reached.
const tideLine = x => shoreZ(x) + 13 + 5 * (noise(x / 38, 13) - 0.5) + 0.5 * Math.sin(x * 0.9);

// Tileable slopes of the sand surface: r and g wind ripples, b and a soft hollows left by many feet.
function sandTexture(rnd) {
  const N = 256, data = new Uint8Array(N * N * 4), lattice = Float32Array.from({ length: 4096 }, rnd);
  const value = (x, y, period, seed) => {
    const i = Math.floor(x), j = Math.floor(y), u = smooth(0, 1, x - i), v = smooth(0, 1, y - j);
    const at = (a, b) => lattice[((a % period) * 71 + (b % period) * 337 + seed) & 4095];
    return lerp(lerp(at(i, j), at(i + 1, j), u), lerp(at(i, j + 1), at(i + 1, j + 1), u), v);
  };
  const ripple = new Float32Array(N * N), hollow = new Float32Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = x / N, v = y / N, k = y * N + x, bend = value(u * 4, v * 4, 4, 17), detail = value(u * 11, v * 11, 11, 90);
    const phase = Math.PI * 2 * (13 * v + 1.9 * bend + 0.35 * detail), strength = 0.35 + 0.65 * value(u * 6, v * 6, 6, 300);
    ripple[k] = strength * Math.sin(phase + 0.55 * Math.sin(phase));
    hollow[k] = value(u * 9, v * 9, 9, 500) + 0.5 * value(u * 21, v * 21, 21, 900) + 0.22 * value(u * 60, v * 60, 60, 1300);
  }
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const k = y * N + x, right = y * N + (x + 1) % N, down = ((y + 1) % N) * N + x;
    data[k * 4] = 127.5 + 180 * (ripple[right] - ripple[k]); data[k * 4 + 1] = 127.5 + 180 * (ripple[down] - ripple[k]);
    data[k * 4 + 2] = 127.5 + 520 * (hollow[right] - hollow[k]); data[k * 4 + 3] = 127.5 + 520 * (hollow[down] - hollow[k]);
  }
  const t = dataTexture(data, N, N, THREE.NoColorSpace);
  t.anisotropy = 8;
  return t;
}

// Marks on the sand, 4 x 2 cells: foot, soft shadow, two tangles of seaweed, shells, scuffed sand, paw.
const FOOT = 0, SHADOW = 1, WEED = 2, WEED_B = 3, SHELLS = 4, SCUFF = 5, PAW = 6;
function marksTexture(rnd) {
  const c = canvas(1024, 512), g = c.getContext('2d');
  const part = (i, draw) => { g.save(); g.translate((i % 4) * 256 + 128, Math.floor(i / 4) * 256 + 128); draw(); g.restore(); };
  const oval = (x, y, rx, ry, turn = 0) => { g.beginPath(); g.ellipse(x, y, rx, ry, turn, 0, 6.3); g.fill(); };
  const print = ovals => {                                             // a hollow: lit rim on the far side, shade inside
    for (const [style, dx, dy, grow] of [['rgba(255,238,200,.34)', -7, 8, 5], ['rgba(112,78,42,.6)', 0, 0, 0], ['rgba(158,118,70,.6)', -5, 6, -7]]) {
      g.beginPath(); g.fillStyle = style;
      for (const [x, y, rx, ry] of ovals) { g.moveTo(x + dx + rx + grow, y + dy); g.ellipse(x + dx, y + dy, rx + grow, ry + grow, 0, 0, 6.3); }
      g.fill();
    }
  };
  part(FOOT, () => print([[4, 66, 32, 38], [1, 34, 25, 30], [-5, 2, 26, 34], [-3, -32, 36, 34], [2, -48, 42, 30], [-30, -93, 14, 18], [-3, -98, 11, 14], [17, -92, 10, 13], [33, -80, 9, 12], [45, -65, 8, 10]]));
  part(PAW, () => print([[0, 34, 44, 36], [-50, -20, 17, 23], [-19, -50, 18, 24], [19, -50, 18, 24], [50, -20, 17, 23]]));
  part(SHADOW, () => {
    const soft = g.createRadialGradient(0, 0, 20, 0, 0, 124);
    soft.addColorStop(0, 'rgba(66,52,58,.78)'); soft.addColorStop(0.45, 'rgba(72,56,58,.56)'); soft.addColorStop(1, 'rgba(90,70,60,0)');
    g.fillStyle = soft; g.fillRect(-128, -128, 256, 256);
  });
  for (const i of [WEED, WEED_B]) part(i, () => {
    g.lineCap = 'round';
    for (let n = 0; n < 130; n++) {
      const a = rnd() * 6.3, r = 92 * Math.sqrt(rnd()), x = Math.cos(a) * r, y = Math.sin(a) * r * 0.62, turn = rnd() * 6.3, len = 12 + 30 * rnd();
      g.strokeStyle = ['rgba(62,40,24,.9)', 'rgba(96,58,30,.85)', 'rgba(70,66,30,.85)', 'rgba(38,28,20,.9)', 'rgba(128,84,44,.7)'][Math.floor(rnd() * 5)];
      g.lineWidth = 2 + 4 * rnd(); g.beginPath(); g.moveTo(x, y);
      g.quadraticCurveTo(x + Math.cos(turn) * len * 0.6 + 14 * (rnd() - 0.5), y + Math.sin(turn) * len * 0.5 + 14 * (rnd() - 0.5), x + Math.cos(turn) * len, y + Math.sin(turn) * len * 0.7); g.stroke();
    }
  });
  part(SHELLS, () => {
    for (let n = 0; n < 46; n++) {
      const a = rnd() * 6.3, r = 112 * Math.sqrt(rnd()), x = Math.cos(a) * r, y = Math.sin(a) * r, s = 2.5 + 5.5 * rnd() ** 2;
      g.fillStyle = 'rgba(90,64,40,.4)'; oval(x + 1.5, y - 1.5, s, s * 0.8);
      g.fillStyle = ['#fdf6ea', '#f3d9c6', '#e9b9a0', '#6b5a4c', '#cfc3b2', '#fff'][Math.floor(rnd() * 6)]; oval(x, y, s, s * 0.75, a);
    }
  });
  part(SCUFF, () => {
    for (let n = 0; n < 60; n++) {
      const a = rnd() * 6.3, r = 84 * Math.sqrt(rnd()), s = 14 + 18 * rnd(), x = Math.cos(a) * r, y = Math.sin(a) * r;
      for (const [tone, dx, dy] of [['255,238,204', -5, 6], ['120,84,46', 2, -2]]) {
        const soft = g.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, s);
        soft.addColorStop(0, `rgba(${tone},.4)`); soft.addColorStop(0.55, `rgba(${tone},.24)`); soft.addColorStop(1, `rgba(${tone},0)`);
        g.fillStyle = soft; g.fillRect(x + dx - s, y + dy - s, s * 2, s * 2);
      }
    }
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

// Flat marks laid on the slope of the beach. `half` sizes run along and across the heading.
class Marks {
  constructor() { this.pos = []; this.uv = []; this.col = []; this.index = []; }
  add(kind, x, z, halfLong, halfWide, heading, alpha = 1, mirrored = false) {
    const base = this.pos.length / 3, cos = Math.cos(heading), sin = Math.sin(heading), u = (kind % 4) / 4, v = kind < 4 ? 0.5 : 0;
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {          // a runs along the heading, b to its left
      const px = x + a * halfLong * cos + b * halfWide * sin, pz = z + a * halfLong * sin - b * halfWide * cos;
      this.pos.push(px, landHeight(px, pz) + 0.012, pz);
      this.uv.push(u + 0.125 - 0.122 * b * (mirrored ? -1 : 1), v + 0.25 + 0.244 * a); this.col.push(1, 1, 1, alpha);
    }
    this.index.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  // Shadow thrown on the sand by something `tall` standing at (x, z).
  shadow(x, z, wide, tall, alpha = 0.8) {
    const reach = tall * Math.hypot(SUN.x, SUN.z) / SUN.y, heading = Math.atan2(-SUN.z, -SUN.x);
    this.add(SHADOW, x + Math.cos(heading) * reach / 2, z + Math.sin(heading) * reach / 2, reach / 2 + wide, wide * 1.15, heading, alpha);
    this.add(SHADOW, x, z, wide * 1.2, wide * 1.2, 0, alpha * 0.7);
  }
  walk(line, kind = FOOT, stride = 0.68, apart = 0.1, size = 0.145) {
    let side = 1;                                                      // 1 right foot, -1 left foot
    walkLine(line, stride, (x, z, dx, dz) => {
      side = -side;
      const px = x - dz * apart * side, pz = z + dx * apart * side, h = landHeight(px, pz);
      if (h < 0.1 || Math.abs(px - RUN_X) < 1.1) return;
      this.add(kind, px, pz, size, size * 0.98, Math.atan2(dz, dx) + 0.1 * side, smooth(0.1, 0.3, h) * (0.65 + 0.35 * noise(px * 3, pz * 3)), side < 0);
    });
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 4));
    g.setIndex(this.index);
    return g;
  }
}

// Poses: feet, knees, hips, neck, head, elbows and hands, for a person 1.7 m tall who faces +x. Left is -z.
const POSES = {
  stand: { hips: [0, 0.9, 0], neck: [0, 1.42, 0], head: [0.03, 1.58, 0], knees: [[0.03, 0.48, -0.1], [0.05, 0.48, 0.13]], feet: [[-0.03, 0.05, -0.12], [0.05, 0.05, 0.17]], elbows: [[-0.06, 1.13, -0.28], [0.02, 1.14, 0.36]], hands: [[0.06, 0.9, -0.27], [0.1, 0.99, 0.17]] },
  point: { hips: [0, 0.9, 0], neck: [0.02, 1.42, 0], head: [0.06, 1.58, 0], knees: [[0.05, 0.48, -0.1], [0, 0.48, 0.12]], feet: [[0.06, 0.05, -0.14], [-0.08, 0.05, 0.15]], elbows: [[0.22, 1.38, -0.36], [0, 1.14, 0.36]], hands: [[0.48, 1.52, -0.46], [0.08, 0.98, 0.18]] },
  walk: { hips: [0, 0.89, 0], neck: [0.05, 1.41, 0], head: [0.1, 1.57, 0], knees: [[0.19, 0.5, -0.09], [-0.03, 0.46, 0.09]], feet: [[0.32, 0.06, -0.08], [-0.34, 0.12, 0.08]], elbows: [[-0.17, 1.14, -0.25], [0.16, 1.14, 0.25]], hands: [[-0.12, 0.9, -0.24], [0.36, 1.0, 0.2]] },
  carry: { hips: [0, 0.89, 0], neck: [0.04, 1.41, -0.03], head: [0.09, 1.57, -0.03], knees: [[0.17, 0.5, -0.09], [-0.03, 0.46, 0.09]], feet: [[0.28, 0.06, -0.08], [-0.3, 0.11, 0.08]], elbows: [[-0.17, 1.14, -0.25], [0.0, 1.12, 0.3]], hands: [[-0.1, 0.9, -0.24], [0.08, 0.86, 0.36]] },
  sit: { hips: [0, 0.12, 0], neck: [-0.16, 0.6, 0], head: [-0.13, 0.77, 0], knees: [[0.34, 0.44, -0.13], [0.36, 0.42, 0.14]], feet: [[0.62, 0.06, -0.12], [0.66, 0.06, 0.15]], elbows: [[0.05, 0.42, -0.26], [0.06, 0.42, 0.26]], hands: [[0.33, 0.36, -0.12], [0.34, 0.34, 0.1]] },
  lean: { hips: [0, 0.12, 0], neck: [-0.3, 0.54, 0], head: [-0.29, 0.71, 0], knees: [[0.4, 0.34, -0.12], [0.44, 0.14, 0.14]], feet: [[0.74, 0.06, -0.12], [0.86, 0.07, 0.17]], elbows: [[-0.42, 0.28, -0.24], [-0.42, 0.28, 0.24]], hands: [[-0.5, 0.04, -0.27], [-0.5, 0.04, 0.27]] },
  prone: { hips: [-0.1, 0.2, 0], neck: [0.4, 0.36, 0], head: [0.54, 0.46, 0], knees: [[-0.52, 0.17, -0.1], [-0.52, 0.17, 0.1]], feet: [[-0.92, 0.17, -0.1], [-0.92, 0.17, 0.1]], elbows: [[0.42, 0.24, -0.3], [0.22, 0.24, 0.31]], hands: [[0.72, 0.1, -0.33], [0.05, 0.1, 0.35]] },
  surf: { hips: [-0.06, 0.62, 0.02], neck: [0.1, 1.05, 0], head: [0.17, 1.2, 0], knees: [[0.24, 0.45, -0.08], [-0.24, 0.42, 0.1]], feet: [[0.34, 0.12, 0], [-0.38, 0.12, 0.02]], elbows: [[0.3, 1.0, -0.26], [-0.12, 0.98, 0.3]], hands: [[0.56, 1.0, -0.34], [-0.34, 1.05, 0.42]] },
};
const TAN = color(0xd29a72), HAIR = [0x4a3324, 0x2f2620, 0xb98848, 0x6b4527].map(color), NAVY = color(0x27394f);

function figure(m, x, z, yaw, pose, { size = 1, skin = TAN, hair = HAIR[0], top, legs, sleeves = skin }) {
  m.place(x, landHeight(x, z), z, yaw, size);
  const p = POSES[pose], long = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const limb = (a, b, ra, rb, c, end = c) => { const l = long(a, b); m.tube(a, b, 5, [[-0.7 * ra / l, 0, 0, c], [0, ra, ra, c], [1, rb, rb, end], [1 + 0.8 * rb / l, 0, 0, end]]); };
  const trunk = long(p.hips, p.neck);
  m.tube(p.hips, p.neck, 7, [[-0.2, 0, 0, legs], [-0.12, 0.13, 0.1, legs], [0.12, 0.155, 0.11, legs], [0.2, 0.15, 0.105, top], [0.6, 0.18, 0.12, top], [0.86, 0.19, 0.1, top], [1, 0.06, 0.06, skin], [1 + 0.1 / trunk, 0.05, 0.05, skin]]);
  const [hx, hy, hz] = p.head;
  m.tube([hx, hy - 0.13, hz], [hx, hy + 0.13, hz], 7, [[0, 0, 0, skin], [0.18, 0.07, 0.075, skin], [0.5, 0.088, 0.1, skin], [0.62, 0.098, 0.112, hair], [0.86, 0.08, 0.09, hair], [1.03, 0, 0, hair]]);
  m.tube([hx - 0.07, hy - 0.1, hz], [hx - 0.045, hy + 0.09, hz], 6, [[0, 0, 0, hair], [0.2, 0.07, 0.05, hair], [0.8, 0.09, 0.07, hair], [1.1, 0, 0, hair]]);
  for (const i of [0, 1]) {
    const s = i ? 1 : -1, away = Math.atan2(p.neck[0] - p.hips[0], p.neck[1] - p.hips[1]);
    const shoulder = [p.neck[0] - 0.07 * Math.sin(away), p.neck[1] - 0.07 * Math.cos(away), p.neck[2] + s * 0.17], hip = [p.hips[0], p.hips[1], p.hips[2] + s * 0.085];
    limb(hip, p.knees[i], 0.088, 0.058, legs, legs); limb(p.knees[i], p.feet[i], 0.056, 0.036, legs === NAVY ? NAVY : skin, skin);
    const f = p.feet[i]; m.tube([f[0] - 0.05, f[1] - 0.01, f[2]], [f[0] + 0.16, f[1] - 0.025, f[2] + s * 0.03], 5, [[0, 0, 0, skin], [0.4, 0.045, 0.03, skin], [1, 0, 0, skin]]);
    limb(shoulder, p.elbows[i], 0.052, 0.04, sleeves); limb(p.elbows[i], p.hands[i], 0.039, 0.034, sleeves, skin);
  }
}

// Foam board: `at` maps (metres along from the tail, across, up from the deck) to the local frame.
function foamBoard(m, L, W, c, stripe, at) {
  const outline = [[0, 0.3], [0.1, 0.38], [0.34, 0.5], [0.62, 0.49], [0.82, 0.37], [0.93, 0.21], [1, 0.05]], thick = 0.075;
  for (let i = 0; i < outline.length - 1; i++) {
    const [t0, w0] = outline[i], [t1, w1] = outline[i + 1], a = t0 * L, b = t1 * L, p = w0 * W, q = w1 * W, lift = t => 0.13 * smooth(0.55, 1, t) ** 2, ya = lift(t0), yb = lift(t1);
    m.face([at(a, -p, ya), at(a, p, ya), at(b, q, yb), at(b, -q, yb)].reverse(), c);
    m.face([at(a, -p, ya - thick), at(a, p, ya - thick), at(b, q, yb - thick), at(b, -q, yb - thick)], WHITE);
    for (const s of [-1, 1]) {
      const rail = [at(a, s * p, ya - thick), at(b, s * q, yb - thick), at(b, s * q, yb), at(a, s * p, ya)];
      m.face(s < 0 ? rail : rail.reverse(), stripe);
    }
    if (i < 5) m.face([at(a, -0.05, ya + 0.004), at(a, 0.05, ya + 0.004), at(b, 0.05, yb + 0.004), at(b, -0.05, yb + 0.004)].reverse(), stripe);
  }
}
const planted = lean => (along, across, up) => [-across, along - 0.35, up + lean * along];

// His things: a striped towel with a rucksack, sandals and a hat on it.
function campsite(m, marks) {
  const x0 = -244.6, z0 = 9.55, cream = color(0xfff3dc), coral = color(0xff6b4a), teal = color(0x1fa7a8), straw = color(0xe9c987), pack = color(0xf2b632), deep = color(0x1f5f86);
  marks.add(SHADOW, x0 + 1.05, z0 - 0.06, 1.2, 0.68, 0, 0.55);
  const drape = (u, v) => { const x = x0 + 2 * u + 0.05 * Math.sin(v * 5), z = z0 - 0.5 + v + 0.06 * Math.sin(u * 7); return [x, landHeight(x, z) + 0.03 + 0.018 * noise(u * 7, v * 5) + 0.05 * smooth(0.93, 1, u) * v, z]; };
  m.place(0, 0, 0);
  const bands = [teal, cream, coral, cream, cream, cream, cream, cream, cream, coral, cream, teal];
  bands.forEach((c, i) => { for (let j = 0; j < 4; j++) { const u = i / 12, v = j / 4; m.face([drape(u, v + 0.25), drape(u + 1 / 12, v + 0.25), drape(u + 1 / 12, v), drape(u, v)], c); } });
  const bag = [-242.05, 10.0];
  marks.shadow(bag[0], bag[1], 0.24, 0.5, 0.85);
  m.place(bag[0], landHeight(...bag) - 0.01, bag[1], -0.35);
  m.tube([0.03, 0, 0], [-0.07, 0.55, 0], 12, [[0, 0, 0, deep], [0.02, 0.15, 0.1, deep], [0.13, 0.18, 0.125, deep], [0.135, 0.182, 0.127, pack], [0.6, 0.175, 0.125, pack], [0.82, 0.15, 0.11, pack], [0.95, 0.09, 0.07, pack], [1, 0, 0, pack]]);
  m.tube([0.135, 0.07, 0], [0.09, 0.32, 0], 10, [[0, 0, 0, deep], [0.06, 0.1, 0.045, deep], [0.3, 0.125, 0.062, deep], [0.72, 0.12, 0.06, deep], [0.94, 0.09, 0.04, deep], [1, 0, 0, deep]]);
  m.tube([-0.03, 0.56, -0.19], [-0.03, 0.56, 0.19], 8, [[0, 0, 0, cream], [0.02, 0.055, 0.055, coral], [0.98, 0.055, 0.055, coral], [1, 0, 0, cream]]);
  for (const s of [-1, 1]) m.tube([0.115, 0.4, s * 0.085], [0.02, 0.585, s * 0.1], 4, [[0, 0.014, 0.008, deep], [1, 0.014, 0.008, deep]]);
  m.place(-243.3, landHeight(-243.3, 9.4) + 0.045, 9.4, 0.3);       // hat
  m.lathe(0, 0, 12, [[0.2, 0, straw], [0.21, 0.015, straw], [0.105, 0.03, straw], [0.1, 0.035, coral], [0.098, 0.06, coral], [0.095, 0.062, straw], [0.075, 0.115, straw], [0, 0.125, straw]]);
  for (const [x, z, yaw] of [[-241.55, 9.35, 0.5], [-241.4, 9.16, 0.2]]) {   // sandals
    m.place(x, landHeight(x, z) + 0.012, z, yaw);
    m.tube([-0.13, 0, 0], [0.13, 0, 0], 8, [[0, 0, 0, teal], [0.08, 0.034, 0.013, teal], [0.7, 0.048, 0.013, teal], [0.92, 0.036, 0.013, teal], [1, 0, 0, teal]]);
    m.tube([-0.01, 0.01, -0.04], [0.07, 0.035, 0], 4, [[0, 0.01, 0.008, cream], [1, 0.008, 0.008, cream]]); m.tube([-0.01, 0.01, 0.04], [0.07, 0.035, 0], 4, [[0, 0.01, 0.008, cream], [1, 0.008, 0.008, cream]]);
  }
}

// A surf lesson: boards planted in the sand, pupils on their boards and the teacher showing them the sea.
function surfLesson(m, marks) {
  const lycra = [color(0xff8a2b), color(0x18b5b0)];
  [[-254.2, 9.15, 0, 2.5], [-255.0, 9.3, 4, 2.75], [-255.8, 9.2, 2, 2.4], [-256.6, 9.35, 1, 2.65], [-257.4, 9.2, 5, 2.5]].forEach(([x, z, c, L], i) => {
    m.place(x, landHeight(x, z), z, 0.95 + 0.14 * (i % 3 - 1));
    foamBoard(m, L, 0.58, BRIGHT[c], i % 2 ? WHITE : BRIGHT[(c + 2) % 8], planted(-0.06 + 0.05 * (i % 2)));
    marks.shadow(x, z, 0.24, L - 0.35, 0.6);
  });
  [[-262.2, 4.2, 'prone', 0], [-264.4, 6.3, 'surf', 1], [-266.2, 3.6, 'prone', 0], [-268.6, 5.9, 'surf', 1], [-270.2, 3.2, 'prone', 0]].forEach(([x, z, pose, team], i) => {
    const yaw = Math.PI / 2 + 0.12 * (i % 3 - 1);                       // noses towards the sea
    m.place(x, landHeight(x, z), z, yaw);
    foamBoard(m, 2.4, 0.6, BRIGHT[[4, 2, 0, 1, 7][i]], WHITE, (along, across, up) => [along - 1.2, 0.1 + up, across]);
    marks.shadow(x, z, 0.4, pose === 'surf' ? 1.1 : 0.3, 0.7); marks.add(SHADOW, x, z, 1.3, 0.5, yaw - Math.PI, 0.7);
    figure(m, x, z, yaw, pose, { size: 0.9 + 0.04 * (i % 3), hair: HAIR[i % 4], top: lycra[team], legs: NAVY, sleeves: NAVY });
  });
  figure(m, -259.2, 6.9, -2.75, 'point', { hair: HAIR[2], top: color(0xfff2d8), legs: color(0xe8443a) });
  marks.shadow(-259.2, 6.9, 0.26, 1.7);
  figure(m, -258.6, 8.4, -2.9, 'carry', { size: 0.94, hair: HAIR[3], top: lycra[1], legs: NAVY, sleeves: NAVY });
  m.place(-258.6, landHeight(-258.6, 8.4), 8.4, -2.9);
  foamBoard(m, 2.3, 0.56, BRIGHT[2], WHITE, (along, across, up) => [along - 1.1, 0.98 - across, 0.47 + up]);
  marks.shadow(-258.6, 8.4, 0.34, 1.6);
}

// A child's sandcastle at the edge of the wet sand, with a bucket.
function sandcastle(m, marks) {
  const x = -246.4, z = 3.3, damp = color(0xc79f66), light = color(0xd8b47a);
  marks.add(SCUFF, x, z, 0.9, 0.9, 0.4, 0.9); marks.shadow(x, z, 0.42, 0.45, 0.75);
  m.place(x, landHeight(x, z) - 0.03, z, 0.5);
  m.lathe(0, 0, 10, [[0.5, 0, damp], [0.42, 0.14, damp], [0.38, 0.17, light], [0, 0.18, light]]);
  for (const [tx, tz, r, h] of [[0, 0, 0.13, 0.5], [0.26, 0.16, 0.09, 0.34], [-0.24, 0.2, 0.09, 0.36], [0.2, -0.24, 0.09, 0.32], [-0.22, -0.2, 0.09, 0.35]]) {
    m.lathe(tx, tz, 8, [[r * 1.15, 0.1, damp], [r, h, damp], [r * 1.12, h + 0.01, light], [r * 1.05, h + 0.05, light], [0, h + 0.05, light]]);
  }
  m.box(-0.006, 0.5, -0.006, 0.006, 0.82, 0.006, WHITE);
  for (const s of [-1, 1]) { const pennant = [[0.006, 0.8, 0], [0.006, 0.66, 0], [0.2, 0.73, 0]]; m.face(s > 0 ? pennant : pennant.reverse(), RED); }
  m.place(x + 0.95, landHeight(x + 0.95, z + 0.2), z + 0.2);
  m.lathe(0, 0, 10, [[0, 0, RED], [0.09, 0, RED], [0.13, 0.22, RED], [0.14, 0.23, WHITE], [0.12, 0.23, WHITE], [0, 0.1, damp]]);
  marks.shadow(x + 0.95, z + 0.2, 0.13, 0.22, 0.8);
}

function strandLine(m, marks, rnd) {
  const weeds = [0x5a3b22, 0x6f4a28, 0x4a4622, 0x3a2a1c, 0x80552c].map(color), shells = [0xfffaf0, 0xf6dccb, 0xe8b9a2, 0xfdf3e2].map(color);
  for (let x = -330; x < -178; x += 0.15 + 0.75 * rnd()) {
    const z = tideLine(x) + 1.5 * (rnd() - 0.5), off = Math.abs(x - RUN_X), near = off < 22;
    if (off < 1.6 || noise(x / 5, 3.5) < 0.42) continue;           // drifts of weed with bare sand between them
    const s = 0.16 + 0.5 * rnd() ** 3;
    marks.add(rnd() < 0.5 ? WEED : WEED_B, x, z, s, s * (0.8 + 0.4 * rnd()), rnd() * 6.3, 0.95);
    if (rnd() < 0.2) marks.add(SHELLS, x + rnd() - 0.5, z + rnd() - 0.8, 0.45, 0.45, rnd() * 6.3, 0.9);
    if (!near || rnd() < 0.7) continue;
    for (let i = 0; i < 2; i++) {                                       // strands that stand up from the sand
      const a = rnd() * 6.3, l = 0.1 + 0.2 * rnd(), c = weeds[Math.floor(rnd() * 5)], sx = x + s * 0.5 * (rnd() - 0.5), sz = z + s * 0.4 * (rnd() - 0.5);
      m.place(sx, landHeight(sx, sz), sz, a);
      m.tube([-l, 0.004, 0], [l, 0.03 + 0.05 * rnd(), 0.05], 4, [[0, 0, 0, c], [0.3, 0.03, 0.016, c], [0.7, 0.034, 0.018, c], [1, 0, 0, c]]);
    }
  }
  for (let i = 0; i < 26; i++) {
    const x = RUN_X + (i % 2 ? -1 : 1) * (1.6 + 9 * rnd()), z = lerp(-4.5, 6, rnd());
    marks.add(SHELLS, x, z, 0.45, 0.45, rnd() * 6.3, 0.8);
  }
  for (let i = 0; i < 70; i++) {
    const x = RUN_X + (rnd() < 0.5 ? -1 : 1) * (1.5 + 14 * rnd() ** 1.4), z = tideLine(x) + 3.4 * (rnd() - 0.55), s = 0.016 + 0.024 * rnd(), c = shells[Math.floor(rnd() * 4)];
    m.place(x, landHeight(x, z), z, rnd() * 6.3, 1);
    m.tube([0, s * 0.2, -s], [0, s * 0.35, s], 6, [[0, 0, 0, c], [0.4, s, s * 0.55, c], [1, 0, 0, c]]);
  }
}

function buildBeach(rnd) {
  const m = new Mesher(), marks = new Marks();
  campsite(m, marks); surfLesson(m, marks); sandcastle(m, marks); strandLine(m, marks, rnd);

  // People by themselves: [x, z, turn, pose, look].
  const folk = [
    [-257.5, -1.6, Math.PI + 0.15, 'walk', { hair: HAIR[1], top: color(0xf6f1e6), legs: color(0x3c7fb5) }], [-257.2, -0.7, Math.PI + 0.05, 'walk', { size: 0.93, hair: HAIR[3], top: color(0xf2708a), legs: color(0xf2708a) }],
    [-247.6, 4.0, 0.7, 'sit', { size: 0.62, hair: HAIR[2], top: BRIGHT[1], legs: BRIGHT[2] }],
    [-276.5, 15.6, -2.9, 'lean', { hair: HAIR[0], top: TAN, legs: BRIGHT[4] }], [-276.2, 16.9, -2.8, 'sit', { size: 0.95, hair: HAIR[2], top: BRIGHT[0], legs: TAN }],
    [-283, 1.5, Math.PI / 2 + 0.3, 'carry', { hair: HAIR[1], top: NAVY, legs: NAVY, sleeves: NAVY }], [-292, 3.5, 0.2, 'stand', { hair: HAIR[3], top: BRIGHT[7], legs: BRIGHT[4] }], [-293.2, 4.2, 0.1, 'stand', { size: 0.92, hair: HAIR[0], top: BRIGHT[5], legs: WHITE }],
    [-222, 33, 2.4, 'lean', { hair: HAIR[1], top: BRIGHT[2], legs: BRIGHT[1] }], [-221.4, 31.8, 2.5, 'sit', { size: 0.94, hair: HAIR[2], top: BRIGHT[3], legs: TAN }],
  ];
  for (const [x, z, yaw, pose, look] of folk) {
    figure(m, x, z, yaw, pose, look);
    marks.shadow(x, z, 0.28 * (look.size || 1), (pose === 'sit' || pose === 'lean' ? 0.8 : 1.7) * (look.size || 1));
  }
  m.place(-283, landHeight(-283, 1.5), 1.5, Math.PI / 2 + 0.3);
  foamBoard(m, 1.95, 0.5, WHITE, BRIGHT[0], (along, across, up) => [along - 0.95, 0.98 - across, 0.45 + up]);
  for (const [x, z, a, b] of [[-276.4, 16.2, 3, 2], [-222, 32.4, 1, 0], [-286, 21, 0, 4]]) {
    parasol(m, x - 0.6, z + 0.9 - shoreZ(x - 0.6), BRIGHT[a]); marks.shadow(x - 0.6, z + 0.9, 1.3, 2, 0.6);
    m.place(x, landHeight(x, z) + 0.02, z, 0.2); m.box(-1, 0, -0.95, 1, 0.03, 0.95, BRIGHT[b]);
  }

  // Footprints: strollers along the wet edge, the surf class, his friends' way down from the dunes, and a dog.
  const along = (from, to, d, sway) => Array.from({ length: 24 }, (_, i) => { const x = lerp(from, to, i / 23); return [x, shoreZ(x) + d + sway * Math.sin(x * 0.21 + d)]; });
  marks.walk(along(-190, -257, 5.6, 0.5)); marks.walk(along(-190, -256.5, 6.5, 0.4), FOOT, 0.62, 0.09, 0.13); marks.walk(along(-300, -205, 10.4, 1)); marks.walk(along(-262, -196, 19.5, 1.6));
  marks.walk(along(-184, -262, 7.6, 1.1), PAW, 0.3, 0.1, 0.05);
  marks.walk([[-226, 44], [-231, 30], [-234, 21], [-238.6, 14.2], [-240.4, 11]]); marks.walk([[-240.6, 8.4], [-239.4, 5], [-240.6, 1.5], [-241.5, -3.5]]); marks.walk([[-241.2, 10.8], [-248, 9.6], [-253, 7.7], [-258, 7.4]]);
  marks.walk([[-262, 8.4], [-263, 2], [-262.4, -4]]); marks.walk([[-268, 9], [-267, 2], [-268, -5]]); marks.walk([[-250, 34], [-253, 20], [-259, 9.5]]);
  for (let i = 0; i < 46; i++) { const x = -252 - 21 * rnd(), z = 2.5 + 8 * rnd(); marks.add(SCUFF, x, z, 0.6 + 0.4 * rnd(), 0.6 + 0.3 * rnd(), rnd() * 6.3, 0.55); }
  for (const [x, z] of [[-240.2, 10.9], [-242.3, 8.3], [-239.9, 8.7], [-244.4, 8.9], [-245, 5]]) marks.add(SCUFF, x, z, 0.7, 0.6, rnd() * 6.3, 0.7);
  return { things: m.geometry(), marks: marks.geometry() };
}

// ---------------------------------------------------------------- bay

// Flat translucent patches: r, g, b, a per vertex, fading to nothing at the rim.
function patchGeometry(patches) {
  const pos = [], col = [], index = [], sides = 28;
  for (const { x, z, rx, rz, yaw, c, alpha, y } of patches) {
    const base = pos.length / 3, cos = Math.cos(yaw), sin = Math.sin(yaw);
    pos.push(x, y, z); col.push(c.r, c.g, c.b, alpha);
    for (const [r, a] of [[0.55, alpha * 0.9], [1, 0]]) for (let i = 0; i < sides; i++) {
      const t = i / sides * Math.PI * 2, w = r * (0.7 + 0.6 * noise(Math.cos(t) * 1.7 + x, Math.sin(t) * 1.7 + z)), px = Math.cos(t) * rx * w, pz = Math.sin(t) * rz * w;
      pos.push(x + px * cos + pz * sin, y, z + pz * cos - px * sin); col.push(c.r, c.g, c.b, a);
    }
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides, a = base + 1 + i, b = base + 1 + j;
      index.push(base, b, a, a, b, a + sides, b, b + sides, a + sides);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
  g.setIndex(index);
  return g;
}

const SANDBARS = [
  { x: -560, z: 330, rx: 120, rz: 26, yaw: 0.25 }, { x: -430, z: 470, rx: 95, rz: 30, yaw: -0.35 }, { x: -760, z: 420, rx: 150, rz: 34, yaw: 0.1 },
  { x: -930, z: 300, rx: 110, rz: 22, yaw: 0.3 }, { x: -640, z: 590, rx: 130, rz: 30, yaw: -0.15 }, { x: -400, z: 640, rx: 70, rz: 20, yaw: -0.5 }, { x: -960, z: 560, rx: 120, rz: 30, yaw: 0.2 },
];

function buildSandbars() {
  const pos = [], index = [], sides = 30;
  for (const { x, z, rx, rz, yaw } of SANDBARS) {
    const base = pos.length / 3, cos = Math.cos(yaw), sin = Math.sin(yaw);
    pos.push(x, 0.75, z);
    for (const [r, y] of [[0.3, 0.6], [0.5, 0.25], [0.62, -1.2]]) for (let i = 0; i < sides; i++) {
      const t = i / sides * Math.PI * 2, w = r * (0.7 + 0.6 * noise(Math.cos(t) * 1.7 + x, Math.sin(t) * 1.7 + z)), px = Math.cos(t) * rx * w, pz = Math.sin(t) * rz * w;
      pos.push(x + px * cos + pz * sin, y, z + pz * cos - px * sin);
    }
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      index.push(base, base + 1 + j, base + 1 + i);
      for (let k = 0; k < 2; k++) { const p = base + 1 + k * sides; index.push(p + i, p + j, p + sides + i, p + j, p + sides + j, p + sides + i); }
    }
  }
  return terrainGeometry(pos, index, (x, z, h, ny, out) => {
    const c = h > 0.5 ? TONES.sand : TONES.wet;
    out.color.push(c.r, c.g, c.b); out.mask.push(1, 0, 0, 0);
  });
}

// ---------------------------------------------------------------- distance

// Mountain ridges beyond the fog. Their haze is part of the vertex colours, which are display colours.
function buildMountains() {
  const pos = [], col = [], index = [];
  const haze = color(COLORS.fog), c = new THREE.Color();
  const ridge = (a, f, seed) => { let s = 0, amp = 0.5; for (let o = 0; o < 4; o++) { s += amp * (1 - Math.abs(2 * noise(a * f + seed, seed * 3.1 + o) - 1)); amp *= 0.5; f *= 2.1; } return s; };
  const layer = ({ radius, depth, from, to, count, rows, height, dark, lit, snow, sharp, seed, strength }) => {
    const base = pos.length / 3, tops = [];
    for (let i = 0; i <= count; i++) {
      const a = lerp(from, to, i / count), top = height(a) * lerp(0.62, ridge(a, 9, seed), sharp) * (1 + 0.14 * sharp * (noise(i, seed) - 0.5));
      tops.push(Math.min(top, 380 + top * 0.45));                      // keeps the highest peaks from turning into needles
    }
    for (let j = 0; j <= rows; j++) for (let i = 0; i <= count; i++) {
      const a = lerp(from, to, i / count), t = j / rows;
      const spur = ridge(a + 0.012 * j, 26, seed + 7) - 0.5;
      const y = tops[i] * Math.min(1, Math.pow(t, 0.85) + (j < rows ? spur * 0.34 * Math.sin(t * Math.PI) : 0)), r = radius - depth * (1 - t);
      pos.push(-300 + Math.cos(a) * r, y - 30 * (1 - t), Math.sin(a) * r);
      const slope = ridge(a + 0.012 * j + 0.008, 26, seed + 7) - ridge(a + 0.012 * j - 0.008, 26, seed + 7);
      const light = smooth(-0.16, 0.16, -slope * 0.8 + (tops[Math.min(count, i + 1)] - tops[Math.max(0, i - 1)]) * -0.0006);
      c.lerpColors(dark, lit, light);
      if (snow) { const s = smooth(snow, snow + 90, y + 150 * (ridge(a, 60, 5) - 0.5)); c.lerp(light > 0.5 ? SNOW_LIT : SNOW_SHADE, s); }
      c.lerp(haze, 1 - smooth(-60, 60 + tops[i] * 0.4, y) * strength * smooth(10, 90, tops[i]));
      col.push(c.r, c.g, c.b);
    }
    for (let j = 0; j < rows; j++) for (let i = 0; i < count; i++) {
      const p = base + j * (count + 1) + i, q = p + count + 1;
      index.push(p, p + 1, q, p + 1, q + 1, q);
    }
  };
  const SNOW_LIT = color(0xfbfaf5), SNOW_SHADE = color(0xc3d8ea);
  layer({ radius: 6500, depth: 900, from: 0.35, to: 3.1, count: 300, rows: 6, seed: 3, snow: 690, sharp: 1, strength: 0.86, dark: color(0x7fa3c4), lit: color(0xa9c1d3),
    height: a => 1050 * smooth(0.3, 1.0, a) * smooth(3.15, 2.5, a) * (0.62 + 0.55 * noise(a * 3.3, 8)) });
  layer({ radius: 5500, depth: 600, from: -0.24, to: 3.3, count: 200, rows: 4, seed: 11, snow: 0, sharp: 0.3, strength: 0.6, dark: color(0x8fb6c8), lit: color(0xa9c9cc),
    height: a => 430 * smooth(-0.24, -0.08, a) * (0.62 + 0.5 * noise(a * 4.6 + 2, 3)) * smooth(3.3, 3.05, a) });
  layer({ radius: 4700, depth: 400, from: -0.33, to: 0.32, count: 70, rows: 4, seed: 23, snow: 0, sharp: 0.3, strength: 0.62, dark: color(0x6d9aa9), lit: color(0x8fb5a8),
    height: a => 250 * smooth(-0.335, -0.27, a) * smooth(0.32, 0.15, a) * (0.55 + 0.6 * noise(a * 13, 6)) });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(index);
  return g;
}

// ---------------------------------------------------------------- sky

function buildSky(noiseMap) {
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { uSun: { value: SUN }, uTop: { value: color(COLORS.skyTop) }, uLow: { value: color(COLORS.skyLow) }, uFog: { value: FOG_DISPLAY }, uNoise: { value: noiseMap }, uTime: clock },
    vertexShader: `varying vec3 vDir;
      void main() { vDir = position; vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }`,
    fragmentShader: `precision highp float;
      varying vec3 vDir; uniform vec3 uSun, uTop, uLow, uFog; uniform sampler2D uNoise; uniform float uTime;
      #include <common>
      void main() {
        vec3 dir = normalize(vDir);
        float up = max(dir.y, 0.0), sun = max(dot(dir, uSun), 0.0);
        vec3 sky = mix(uLow * vec3(0.92, 1.05, 1.15), uTop * vec3(0.9, 1.12, 1.3), pow(smoothstep(0.0, 0.62, up), 0.55));
        vec2 high = dir.xz / (up + 0.22);
        float wisps = texture2D(uNoise, vec2(high.x * 0.07 + high.y * 0.05, high.y * 0.24) + uTime * 0.0004).r * (0.45 * texture2D(uNoise, high * 0.31).g + 0.65 * texture2D(uNoise, high.yx * vec2(1.1, 0.5)).g);
        sky = mix(sky, vec3(1.1, 1.3, 1.42), smoothstep(0.28, 0.85, wisps) * 0.36 * smoothstep(0.06, 0.3, up) * smoothstep(0.85, 0.4, up));
        sky = mix(sky, vec3(0.8, 1.06, 1.12), 0.5 * pow(sun, 4.0));
        sky = mix(sky, vec3(1.7, 1.42, 0.92), 0.75 * pow(sun, 16.0));
        sky += vec3(1.0, 0.74, 0.42) * 0.9 * pow(sun, 60.0) + vec3(1.0, 0.92, 0.75) * 14.0 * smoothstep(0.99935, 0.9998, sun);
        gl_FragColor = vec4(sky, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb = mix(gl_FragColor.rgb, uFog, exp(-up * 13.0));
        gl_FragColor.rgb += (rand(gl_FragCoord.xy) - 0.5) / 255.0;
      }`,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(100, 20, 12), material);
  dome.frustumCulled = false;
  dome.renderOrder = 5;
  return dome;
}

const CLOUD_CELLS = 6;

// Six cumulus clouds, 512 x 256 each. Lobes are painted from the top down, each with a crisp lit upper edge
// that dissolves into the lobes in front of it. The light comes from the upper right.
function cloudTexture(rnd) {
  const W = 512, H = 256, FLOOR = 46, data = new Uint8Array(W * 2 * H * 3 * 4);
  const light = new Float32Array(W * H), alpha = new Float32Array(W * H), grain = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) grain[y * W + x] = 0.55 * noise(x / 23, y / 23) + 0.3 * noise(x / 10, y / 10) + 0.15 * noise(x / 4.5, y / 4.5) - 0.5;
  for (let n = 0; n < CLOUD_CELLS; n++) {
    alpha.fill(0);
    for (let y = 0; y < H; y++) light.fill(0.2 + 0.55 * smooth(FLOOR, FLOOR + 130, y), y * W, y * W + W);
    const wide = 165 + 50 * rnd(), side = rnd() < 0.5 ? -1 : 1;
    const towers = [[0, 1.02, 0.34], [side * (0.1 + 0.15 * rnd()), 0.46, 0.85 + 0.15 * rnd()], [-side * (0.42 + 0.12 * rnd()), 0.4, 0.5 + 0.2 * rnd()], [side * (0.62 + 0.08 * rnd()), 0.3, 0.42 + 0.2 * rnd()]];
    const top = t => 158 * Math.max(...towers.map(([c, w, h]) => h * Math.sqrt(Math.max(0, 1 - ((t - c) / w) ** 2))));
    const lobes = [];
    for (let i = 0; i < 150; i++) {
      const t = 2 * rnd() - 1, room = top(t), v = i < 60 ? 1 : rnd(), r = Math.min(room * 0.75 + 6, (i < 60 ? 11 + 20 * rnd() : 18 + 32 * rnd()) * (0.6 + 0.5 * room / 158));
      const y = FLOOR + Math.max(r * 0.3, v * room - r * 0.8);
      lobes.push({ x: 256 + t * wide, y, r, order: y + 30 * rnd() });
    }
    lobes.sort((a, b) => b.order - a.order);
    for (const l of lobes) {
      const reach = l.r * 1.12;
      for (let y = Math.max(0, Math.floor(l.y - reach)); y <= Math.min(H - 1, l.y + reach); y++) for (let x = Math.max(0, Math.floor(l.x - reach)); x <= Math.min(W - 1, l.x + reach); x++) {
        const k = y * W + x, nx = (x - l.x) / l.r, ny = (y - l.y) / l.r, q = 1 - nx * nx - ny * ny + 0.62 * grain[k];
        if (q <= 0) continue;
        const edge = smooth(0, 0.3, q), lit = 0.2 + 0.52 * smooth(FLOOR - 10, FLOOR + 135, y) + 0.3 * (0.8 * ny + 0.5 * nx) + 0.12 * grain[k];
        alpha[k] += (1 - alpha[k]) * edge;
        light[k] += (lit - light[k]) * edge * smooth(-0.55, 0.45, 0.85 * ny + 0.4 * nx);
      }
    }
    const ox = (n % 2) * W, oy = Math.floor(n / 2) * H;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const k = y * W + x, s = Math.min(1, Math.max(0, light[k] * 1.12)), o = ((oy + y) * W * 2 + ox + x) * 4;
      data[o] = lerp(136, 255, s); data[o + 1] = lerp(163, 250, s); data[o + 2] = lerp(203, 238, s);
      data[o + 3] = 255 * alpha[k] * smooth(FLOOR - 22, FLOOR + 30, y + 40 * grain[k]);
    }
  }
  const t = dataTexture(data, W * 2, H * 3, THREE.SRGBColorSpace);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

// Camera-facing cloud cards. `items`: centre x, y, z, width, atlas cell, mirrored, haze 0..1.
function buildClouds(items, map, fadeNear) {
  const centre = [], corner = [], uv = [], haze = [], index = [];
  items.forEach(({ x, y, z, w, n, flip, h }, i) => {
    const u = (n % 2) / 2, v = Math.floor(n / 2) / 3;
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      centre.push(x, y, z); corner.push(a * w / 2, b * w / 4); haze.push(h);
      uv.push(u + 0.5 * (0.5 + 0.496 * a * (flip ? -1 : 1)), v + (0.5 + 0.496 * b) / 3);
    }
    index.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(centre, 3));
  g.setAttribute('corner', new THREE.Float32BufferAttribute(corner, 2));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('haze', new THREE.Float32BufferAttribute(haze, 1));
  g.setIndex(index);
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide,
    uniforms: { uMap: { value: map }, uFog: { value: FOG_DISPLAY }, uFade: { value: fadeNear } },
    vertexShader: `attribute vec2 corner; attribute float haze; varying vec2 vUv; varying float vHaze, vFade; uniform float uFade;
      void main() {
        vec3 c = (modelMatrix * vec4(position, 1.0)).xyz, to = c - cameraPosition, ahead = normalize(to);
        vec3 right = normalize(cross(ahead, vec3(0.0, 1.0, 0.0))), up = cross(right, ahead);
        vUv = uv; vHaze = haze; vFade = smoothstep(uFade * 0.25, uFade, length(to));
        gl_Position = projectionMatrix * viewMatrix * vec4(c + right * corner.x + up * corner.y, 1.0);
      }`,
    fragmentShader: `precision highp float;
      varying vec2 vUv; varying float vHaze, vFade; uniform sampler2D uMap; uniform vec3 uFog;
      void main() {
        vec4 t = texture2D(uMap, vUv);
        gl_FragColor = vec4(t.rgb * vec3(1.5, 1.44, 1.36), t.a * vFade);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb = mix(gl_FragColor.rgb, uFog, vHaze);
      }`,
  });
  const mesh = new THREE.Mesh(g, material);
  mesh.frustumCulled = false;
  return mesh;
}

function skyClouds(rnd) {
  const items = [], sunAzimuth = Math.atan2(SUN.z, SUN.x);
  const put = (azimuth, elevation, width, n, h) => {
    const r = 7600, side = Math.sin(sunAzimuth - azimuth);
    items.push({ x: Math.cos(azimuth) * Math.cos(elevation) * r, y: Math.sin(elevation) * r, z: Math.sin(azimuth) * Math.cos(elevation) * r, w: width * r, n, flip: side < 0, h });
  };
  for (let i = 0; i < 15; i++) put(i / 15 * Math.PI * 2 + 0.15 * rnd(), 0.05 + 0.03 * rnd(), 0.26 + 0.16 * rnd(), i % 6, 0.42);
  for (let i = 0; i < 8; i++) put(i / 8 * Math.PI * 2 + 0.6 + 0.3 * rnd(), 0.15 + 0.06 * rnd(), 0.42 + 0.2 * rnd(), (i * 5 + 1) % 6, 0.14);
  // Composed for the ride, which looks east.
  put(-0.16, 0.2, 0.52, 2, 0.06); put(0.2, 0.33, 0.34, 4, 0); put(-0.3, 0.46, 0.26, 1, 0);
  for (let i = 0; i < 6; i++) put(0.8 + i * 0.86 + 0.2 * rnd(), 0.36 + 0.2 * rnd(), 0.32 + 0.16 * rnd(), (i + 3) % 6, 0);
  return items;
}

// Low clouds in the world itself: the camera drops past them on its way down.
const DRIFTING = [
  [-560, 560, 420, 460, 0], [260, 520, -1080, 520, 3], [900, 640, 700, 640, 1], [-260, 470, -790, 320, 5], [1500, 600, -1150, 700, 2], [-1500, 620, 500, 600, 4], [700, 460, 1500, 620, 0], [-300, 640, 1300, 560, 2],
].map(([x, y, z, w, n]) => ({ x, y, z, w, n, flip: false, h: 0 }));

// ---------------------------------------------------------------- gulls

function buildGulls() {
  const m = new Mesher(), white = color(0xffffff), grey = color(0xb9c4cc), tip = color(0x3c4650), beak = color(0xf0a830), flap = [];
  const tri = (pts, c) => { for (const [x, y, z, f] of pts) { m.vertex([x, y, z], 0, 0.8, 0.6 * Math.sign(z), c, 1, 0, 0); flap.push(f); } };
  for (const s of [-1, 1]) {
    tri([[0.42, 0, 0, 0], [-0.45, 0.02, 0, 0], [0, -0.13, 0.13 * s, 0]], white);
    tri([[0.42, 0, 0, 0], [-0.45, 0.02, 0, 0], [0, 0.12, 0.02 * s, 0]], white);
    tri([[-0.4, 0.02, 0, 0], [-0.68, 0.02, 0, 0], [-0.66, 0.02, 0.13 * s, 0]], white);
    tri([[0.17, 0.05, 0.06 * s, 0], [-0.17, 0.05, 0.06 * s, 0], [0.16, 0.05, 0.62 * s, 0.5]], grey);
    tri([[-0.17, 0.05, 0.06 * s, 0], [-0.1, 0.05, 0.6 * s, 0.5], [0.16, 0.05, 0.62 * s, 0.5]], white);
    tri([[0.16, 0.05, 0.62 * s, 0.5], [-0.1, 0.05, 0.6 * s, 0.5], [-0.08, 0.05, 1.1 * s, 1]], grey);
    tri([[-0.05, 0.05, 1 * s, 0.9], [0.04, 0.05, 0.96 * s, 0.86], [-0.16, 0.05, 1.28 * s, 1.15]], tip);
  }
  tri([[0.42, 0.03, 0.03, 0], [0.42, -0.03, -0.03, 0], [0.56, -0.01, 0.001, 0]], beak);
  const g = m.geometry();
  g.setAttribute('flap', new THREE.Float32BufferAttribute(flap, 1));
  const material = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, emissive: 0x8899a5, emissiveIntensity: 0.35 });
  material.onBeforeCompile = shader => {
    shader.uniforms.uTime = clock;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float flap; uniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float bird = float(gl_InstanceID), glide = smoothstep(-0.2, 0.5, sin(uTime * 0.55 + bird * 1.9));
        float beat = sin(uTime * (7.0 + mod(bird, 3.0)) + bird * 2.1);
        transformed.y += flap * flap * 0.4 * mix(0.25, beat, glide) + flap * 0.12;
        transformed.z *= 1.0 - 0.14 * flap * abs(beat) * glide;`);
  };
  const mesh = new THREE.InstancedMesh(g, material, GULLS.length);
  mesh.frustumCulled = false;
  return mesh;
}

// Orbits: centre, radius, direction (1 or -1) and starting angle.
const GULLS = [
  { x: 70, y: 13, z: -196, r: 46, dir: 1, phase: 0 }, { x: 95, y: 17, z: -205, r: 38, dir: 1, phase: 0.5 },
  { x: 40, y: 11, z: -128, r: 30, dir: -1, phase: 2 }, { x: 190, y: 15, z: -188, r: 52, dir: 1, phase: 1.2 },
  { x: 215, y: 21, z: -196, r: 40, dir: 1, phase: 1.7 }, { x: 20, y: 19, z: 46, r: 40, dir: 1, phase: 3 },
  { x: 48, y: 23, z: 60, r: 46, dir: -1, phase: 4.2 }, { x: 110, y: 17, z: 38, r: 34, dir: 1, phase: 5 },
  { x: -110, y: 16, z: -30, r: 48, dir: 1, phase: 2.6 }, { x: 330, y: 24, z: -90, r: 70, dir: 1, phase: 0.3 },
  { x: 345, y: 28, z: -100, r: 62, dir: 1, phase: 0.7 }, { x: 560, y: 22, z: 10, r: 50, dir: 1, phase: 1 },
];

// ---------------------------------------------------------------- the plane with the banner

const BANNER = { long: 35, high: 3.9, gap: 8.6 };                     // metres; gap = from the middle of the plane to the banner
const PASS = { seconds: 14, ahead: 86, height: 26 };

function bannerTexture() {
  const c = canvas(1536, 172), g = c.getContext('2d'), text = '¡VAMOS, ALEJANDRO!';
  g.fillStyle = '#fff4d9'; g.fillRect(0, 0, 1536, 172);
  g.fillStyle = '#ff5a3c'; g.fillRect(0, 0, 1536, 13); g.fillRect(0, 159, 1536, 13); g.fillRect(0, 0, 20, 172);
  g.font = '900 146px "Arial Black", "Avenir Next", "Helvetica Neue", Roboto, Arial, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'alphabetic'; g.fillStyle = '#0b3f66';
  g.translate(784, 129); g.scale(1444 / g.measureText(text).width, 1); g.fillText(text, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

// Nose towards +x. The banner hangs behind it on two lines.
function planeGeometry() {
  const m = new Mesher(), yellow = color(0xffc21f), white = color(0xffffff), coral = color(0xff5a3c), dark = color(0x33424e), wire = color(0x5a6670);
  m.tube([-3.9, 0.3, 0], [2.7, 0, 0], 10, [[0, 0, 0, coral], [0.01, 0.05, 0.12, coral], [0.12, 0.17, 0.27, coral], [0.125, 0.17, 0.27, yellow], [0.4, 0.4, 0.52, yellow], [0.62, 0.48, 0.64, yellow], [0.84, 0.45, 0.56, yellow], [0.845, 0.45, 0.56, white], [0.97, 0.36, 0.42, white], [1, 0.2, 0.22, white], [1.03, 0, 0, coral]]);
  m.tube([-1.1, 0.5, 0], [1.5, 0.42, 0], 8, [[0, 0, 0, GLASS], [0.2, 0.28, 0.3, GLASS], [0.5, 0.42, 0.5, GLASS], [0.8, 0.38, 0.36, GLASS], [1, 0, 0, GLASS]]);
  const wing = (x, y, half, chord, thick, c, tip) => m.tube([x, y, -half], [x, y, half], 8, [[0, 0, 0, tip], [0.012, chord * 0.6, thick * 0.6, tip], [0.13, chord * 0.93, thick * 0.9, tip], [0.132, chord * 0.93, thick * 0.9, c], [0.5, chord, thick, c], [0.868, chord * 0.93, thick * 0.9, c], [0.87, chord * 0.93, thick * 0.9, tip], [0.988, chord * 0.6, thick * 0.6, tip], [1, 0, 0, tip]]);
  wing(0.35, 1.02, 5.3, 0.82, 0.12, yellow, white); wing(-3.5, 0.42, 1.75, 0.46, 0.06, yellow, white);
  m.tube([-3.45, 0.35, 0], [-3.85, 1.75, 0], 6, [[0, 0.06, 0.62, yellow], [0.55, 0.05, 0.46, yellow], [0.56, 0.05, 0.46, white], [0.95, 0.04, 0.26, white], [1, 0, 0, white]]);
  for (const s of [-1, 1]) {
    m.tube([0.35, -0.35, s * 0.4], [0.35, 1.0, s * 2.7], 4, [[0, 0.05, 0.09, white], [1, 0.05, 0.09, white]]);
    m.tube([0.95, -0.4, s * 0.25], [1.05, -1.12, s * 0.9], 4, [[0, 0.06, 0.08, white], [1, 0.05, 0.06, white]]);
    m.tube([1.05, -1.15, s * 0.82], [1.05, -1.15, s * 1.0], 10, [[0, 0, 0, dark], [0.05, 0.3, 0.3, dark], [0.95, 0.3, 0.3, dark], [1, 0, 0, dark]]);
    m.tube([-3.9, 0.3, 0], [-BANNER.gap, s * BANNER.high / 2, 0], 3, [[0, 0.035, 0.035, wire], [1, 0.035, 0.035, wire]]);
  }
  m.tube([-BANNER.gap, -BANNER.high / 2, 0], [-BANNER.gap, BANNER.high / 2, 0], 5, [[0, 0.09, 0.09, wire], [1, 0.09, 0.09, wire]]);
  return m.geometry();
}

function propellerGeometry() {
  const pos = [0, 0, 0], col = [1, 1, 1, 0.1], index = [], n = 24;     // a faint disc with two darker blades
  for (let i = 0; i < n; i++) {
    const a = i / n * Math.PI * 2, blade = i % 12 === 0 ? 1 : 0;
    pos.push(0, Math.cos(a) * 1.05, Math.sin(a) * 1.05); col.push(blade ? 0.12 : 0.95, blade ? 0.14 : 0.97, blade ? 0.17 : 1, blade ? 0.85 : 0.16);
    index.push(0, 1 + i, 1 + (i + 1) % n);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
  g.setIndex(index);
  return g;
}

function buildPlane(plain) {
  const plane = new THREE.Group(), body = new THREE.Mesh(planeGeometry(), plain);
  const propeller = new THREE.Mesh(propellerGeometry(), new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
  propeller.position.x = 2.95;
  const cloth = new THREE.PlaneGeometry(BANNER.long, BANNER.high, 60, 1).translate(-BANNER.gap - BANNER.long / 2, 0, 0);
  // The text starts next to the plane, so that it reads from left to right on both sides.
  const banner = new THREE.Mesh(cloth, new THREE.ShaderMaterial({
    side: THREE.DoubleSide, uniforms: { uMap: { value: bannerTexture() }, uTime: clock },
    vertexShader: `varying vec2 vUv; varying float vFold; uniform float uTime;
      void main() {
        float back = 1.0 - uv.x, loose = 0.25 + 0.75 * smoothstep(0.0, 0.7, back), a = position.x * 0.62 + uTime * 5.2, b = position.x * 0.27 + uTime * 3.1;
        vec3 p = position;
        p.z += smoothstep(0.0, 0.08, back) * loose * (0.42 * sin(a) + 0.5 * sin(b));
        p.y += 0.22 * back * sin(position.x * 0.2 + uTime * 1.9) - 0.5 * back * back;
        vFold = loose * (0.26 * cos(a) + 0.135 * cos(b));
        vUv = vec2(uv.x, uv.y);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: `precision highp float;
      varying vec2 vUv; varying float vFold; uniform sampler2D uMap;
      void main() {
        gl_FragColor = vec4(texture2D(uMap, vec2(gl_FrontFacing ? vUv.x : 1.0 - vUv.x, vUv.y)).rgb * (0.96 - 0.5 * vFold * (gl_FrontFacing ? 1.0 : -1.0)), 1.0);
        #include <colorspace_fragment>
      }`,
  }));
  plane.add(body, propeller, banner);
  for (const part of plane.children) part.frustumCulled = false;
  return { plane, propeller };
}

// Moves the plane across the view of the camera, from right to left. The pass travels with the camera, and turns
// slowly after it, so it stays in the picture while the surfer rides.
function createFlyBy(plain) {
  const { plane, propeller } = buildPlane(plain), ahead = new THREE.Vector3(), look = new THREE.Vector3();
  const length = BANNER.gap + BANNER.long, margin = 9;
  let flying = false, t = 0, shown = false;
  plane.position.y = -400;                                             // drawn once out of sight, so that nothing is prepared during the ride
  propeller.onAfterRender = () => { shown = true; };
  return {
    plane,
    start() { if (!flying) { flying = true; t = -1; } },
    update(time, dt, camera) {
      if (!flying) { plane.visible = !shown; return; }
      camera.getWorldDirection(look).setY(0).normalize();
      if (t < 0) { t = 0; ahead.copy(look); } else { t += dt; ahead.lerp(look, 1 - Math.exp(-0.6 * dt)).normalize(); }
      const half = PASS.ahead * camera.aspect * Math.tan(camera.fov * Math.PI / 360) + margin;
      // Lateral position of the plane, right positive: fast at both edges, slow while the banner is in the middle.
      const u = 2 * t / PASS.seconds - 1, side = -length / 2 - (half + length / 2) * (0.56 * u + 0.44 * u ** 3);
      const x = PASS.ahead * ahead.x - side * ahead.z, z = PASS.ahead * ahead.z + side * ahead.x;
      plane.position.set(camera.position.x + x, PASS.height + 0.7 * Math.sin(time * 0.7), camera.position.z + z);
      plane.rotation.set(0.05 * Math.sin(time * 0.9), Math.atan2(ahead.x, ahead.z), 0.025 * Math.sin(time * 0.7 + 1.2), 'YXZ');
      propeller.rotation.x = time * 31;
      plane.visible = true;
      if (u > 1) {
        const tail = side + length, off = Math.atan2(tail, PASS.ahead) - Math.atan2(ahead.x * look.z - ahead.z * look.x, ahead.dot(look));
        if (Math.abs(off) > Math.atan(half / PASS.ahead)) flying = false;
      }
    },
  };
}

// ---------------------------------------------------------------- world

export function createWorld(scene) {
  const rnd = randomSource(20);
  scene.add(new THREE.HemisphereLight(0xcfe6ff, 0xe3d3ac, 2.0));
  const sun = new THREE.DirectionalLight(COLORS.sunLight, 3.7);
  sun.position.copy(SUN).multiplyScalar(1000);
  scene.add(sun);

  const noiseMap = noiseTexture(randomSource(5));
  const busy = new Occupancy();
  const buildings = planTown(rnd, busy);
  const fields = fieldPattern(randomSource(9));
  const trees = plantTrees(rnd, busy, fields.isHedge);

  const add = (geometry, material) => { const mesh = new THREE.Mesh(geometry, material); scene.add(mesh); return mesh; };
  const painted = paintGround(buildings, [...trees.pines, ...trees.round], rnd), land = terrainMaterial(noiseMap, fields.map, painted);
  const coastal = mainland();
  add(coastal.land, land);
  add(coastal.beach, terrainMaterial(noiseMap, fields.map, painted, sandTexture(randomSource(3))));
  add(buildIslands(), land);
  add(buildSandbars(), land);
  add(santanderTerrain(), land);

  const facades = new THREE.MeshLambertMaterial({ map: facadeTexture(), vertexColors: true });
  add(buildTowns(buildings, rnd), facades);
  const city = new THREE.MeshBasicMaterial({ map: cityTexture(), vertexColors: true });
  city.onBeforeCompile = clearAir;
  add(buildSantander(randomSource(31)), city);

  const plain = new THREE.MeshLambertMaterial({ vertexColors: true });
  plain.onBeforeCompile = clearAir;
  add(buildProps(rnd), plain);
  const shore = buildBeach(randomSource(12));
  add(shore.things, plain);
  add(shore.marks, new THREE.MeshBasicMaterial({ map: marksTexture(randomSource(8)), vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 })).renderOrder = 1;
  const plants = new THREE.MeshLambertMaterial({ vertexColors: true }), blades = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  plants.onBeforeCompile = clearAir;
  const low = color(0xd8e4cc), high = color(0xfff6d8);
  scene.add(instanced(pineGeometry(), plants, trees.pines, low, high), instanced(roundTreeGeometry(), plants, trees.round, low, high));
  scene.add(instanced(clumpGeometry(), plants, trees.clumps, low, high), instanced(marramGeometry(), blades, marramPlaces(rnd), low, high));

  const waving = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  waving.onBeforeCompile = shader => {
    shader.uniforms.uTime = clock;
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        transformed.z += uv.x * 0.3 * sin(uTime * 4.0 + position.y * 1.3 + position.x);
        transformed.x -= uv.x * 0.12 * (1.0 + sin(uTime * 2.7 + position.x));`);
  };
  add(buildFlags(), waving);

  add(buildMountains(), new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, toneMapped: false }));

  const film = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 });
  add(patchGeometry([...SANTANDER_SHALLOWS, ...SANDBARS.map(s => ({ ...s, rx: s.rx * 1.5, rz: s.rz * 1.9, y: 0.12, c: color(0xa5e0c4), alpha: 0.7 }))]), film).renderOrder = 1;

  const ferry = add(buildFerry(), plain);
  const wake = add(patchGeometry([{ x: -26, z: 0, rx: 24, rz: 3.4, yaw: 0, y: 0.15, c: color(0xffffff), alpha: 0.75 }, { x: -60, z: 0, rx: 46, rz: 6, yaw: 0, y: 0.13, c: color(0xeafaf6), alpha: 0.35 }]), film);
  wake.renderOrder = 2;
  ferry.add(wake);
  ferry.scale.setScalar(1.35);
  const course = new THREE.Vector3(), ferryRoute = new THREE.CatmullRomCurve3([[-330, 292], [-520, 262], [-900, 172], [-1300, 128], [-1650, 60], [-1868, -20]].map(([x, z]) => new THREE.Vector3(x, 0, z)));

  const sky = buildSky(noiseMap), cloudMap = cloudTexture(randomSource(77));
  const farClouds = buildClouds(skyClouds(randomSource(13)), cloudMap, 1), lowClouds = buildClouds(DRIFTING, cloudMap, 420);
  farClouds.renderOrder = -5;                                          // before water spray, which does not write depth
  lowClouds.renderOrder = 20;
  scene.add(sky, farClouds, lowClouds);

  const gulls = buildGulls(), bird = new THREE.Object3D();
  bird.scale.setScalar(1.5);
  bird.rotation.order = 'YXZ';
  scene.add(gulls);

  const pass = createFlyBy(plain);
  scene.add(pass.plane);

  return {
    // The yellow plane crosses the sky in front of the camera once, towing its banner. Takes about 14 seconds.
    flyBy: pass.start,

    update(time, dt, camera) {
      clock.value = time;
      sky.position.copy(camera.position);
      farClouds.position.copy(camera.position);
      farClouds.rotation.y = -0.07 * Math.sin(time * 0.01);
      lowClouds.position.x = 220 * Math.sin(time * 0.01);

      const run = (time * 0.0045 + 0.42) % 2, back = run > 1, leg = back ? 2 - run : run;
      ferryRoute.getPoint(leg, ferry.position); ferryRoute.getTangent(leg, course);
      ferry.position.y = 0.12 * Math.sin(time * 1.1);
      ferry.rotation.y = Math.atan2(-course.z, course.x) + (back ? Math.PI : 0);

      for (let i = 0; i < GULLS.length; i++) {
        const { x, y, z, r, dir, phase } = GULLS[i], a = phase + dir * time * 9 / r;
        bird.position.set(x + Math.cos(a) * r, y + 2 * Math.sin(time * 0.5 + phase * 3), z + Math.sin(a) * r * 0.7);
        bird.rotation.set(0.35 * dir, -a - Math.PI / 2 * dir, 0);
        bird.updateMatrix();
        gulls.setMatrixAt(i, bird.matrix);
      }
      gulls.instanceMatrix.needsUpdate = true;
      pass.update(time, dt, camera);
    },
  };
}
