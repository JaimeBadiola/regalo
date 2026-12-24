// Shared by every module: world scale, geography, light and palette.
// Axes: +x east, +y up, +z south (towards the beach). Units are metres.
import * as THREE from '../vendor/three.module.min.js';

// Unit vector pointing at the sun: afternoon light from the south-west.
export const SUN = new THREE.Vector3(-0.5, 0.56, 0.66).normalize();

export const COLORS = {
  skyTop: 0x2f86d6, skyLow: 0xcfeaf5, sunLight: 0xfff0d2, fog: 0xc4e3ef,
  deep: 0x0b4f78, sea: 0x137f9f, shallow: 0x4fc3b8, foam: 0xf7fcfb,
  sand: 0xf0d9a4, wetSand: 0xc9a872, dune: 0xd9c98a, grass: 0x7faa4c, meadow: 0x5d9443, pine: 0x2f6b3c,
  rock: 0xa58f78, roof: 0xd0673f, wall: 0xfaf3e6,
};

const clamp01 = v => Math.min(1, Math.max(0, v));
export const smooth = (a, b, v) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };
export const lerp = (a, b, t) => a + (b - a) * t;

const hash = (i, j) => { const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453; return s - Math.floor(s); };
export function noise(x, z) {
  const i = Math.floor(x), j = Math.floor(z), f = x - i, g = z - j;
  const u = f * f * (3 - 2 * f), v = g * g * (3 - 2 * g);
  return lerp(lerp(hash(i, j), hash(i + 1, j), u), lerp(hash(i, j + 1), hash(i + 1, j + 1), u), v);
}

// Waterline of the long beach, from the tip of El Puntal (west) to Loredo (east).
export const shoreZ = x => -60 * ((x - 50) / 900) ** 2 - 230 * smooth(840, 1200, x);

export const PLACES = {
  somo: { x: 60, z: 260 }, loredo: { x: 620, z: 170 }, puntal: { x: -850, z: 0 },
  santaMarina: { x: 880, z: -390 }, mouro: { x: -1500, z: -560 }, magdalena: { x: -1800, z: -330 },
  santander: { x: -2250, z: -60 }, cabarga: { x: -700, z: 2100 },
};

const island = (x, z, c, rx, rz, h) => {
  const wobble = 0.16 * (noise(x / 34 + 9, z / 34) - 0.5);
  const r = Math.hypot((x - c.x) / rx, (z - c.z) / rz) + wobble;
  return r > 1.5 ? -30 : lerp(-12, h, smooth(1.12, 0.86, r)) + (r < 0.9 ? 5 * noise(x / 40, z / 40) : 0);
};

// Ground height at (x, z). Negative values are the sea bed, so -landHeight is the water depth.
export function landHeight(x, z) {
  const d = z - shoreZ(x);                       // distance inland from the beach waterline
  let h;
  const mouth = smooth(-1300, -1480, x);         // 1 in the channel between El Puntal and Santander
  if (d < 0) h = lerp(Math.max(-14, d * 0.035), -10, mouth);   // sea bed off the beach
  else {
    const beach = 2.4 * smooth(0, 55, d);
    const dunes = 5.5 * smooth(55, 80, d) * smooth(125, 95, d) * (0.45 + 0.9 * noise(x / 26, z / 20));
    const plain = 4.5 * smooth(70, 180, d);
    const hills = smooth(650, 1700, d) * (60 + 170 * noise(x / 520 + 3, z / 520));
    h = beach + dunes + plain + hills;
    if (x > 780) h += 24 * smooth(780, 980, x) * smooth(0, 14, d);   // headland cliffs past Loredo
    // Everything west of Somo and behind El Puntal is the bay.
    const bank = -270 + 45 * Math.sin(z / 150);
    const spit = 150 * smooth(-1380, -1120, x);
    if (x < bank + 60) {
      const south = 760 + 130 * Math.sin(x / 260);                   // south side of the bay (Pedreña)
      const behindSpit = Math.max(smooth(spit - 25, spit + 15, d), mouth) * smooth(bank + 60, bank, x);
      const bayBed = lerp(lerp(-3.2, -10, mouth), h, smooth(south - 40, south + 60, z));
      h = lerp(h, bayBed, behindSpit);
    }
    // Ría de Cubas, the river that leaves the bay south of Somo.
    const river = Math.abs(z - (640 + 0.42 * (x + 300) + 45 * Math.sin(x / 130)));
    if (x > -420 && x < 900) h = lerp(h, -2.2, smooth(62, 30, river) * smooth(900, 600, x) * smooth(-420, -300, x));
  }
  // Santander, on the far side of the bay mouth, with the Magdalena peninsula.
  const city = smooth(-1880, -2020, x) * smooth(-470, -400, z + 60 * noise(x / 200, 4)) * smooth(330, 250, z);
  const pen = smooth(1.05, 0.85, Math.hypot((x + 1830) / 190, (z + 330) / 95));
  h = Math.max(h, lerp(-9, 12 + 34 * noise(x / 300, z / 260), city), lerp(-9, 20, pen));
  return Math.max(h, island(x, z, PLACES.santaMarina, 135, 72, 34), island(x, z, PLACES.mouro, 48, 38, 20));
}
