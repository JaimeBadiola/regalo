// Getting out through the white water, and choosing the moment to catch a wave. No rendering here.
// z runs north (out to sea) towards negative values, like everywhere else.
import { smooth } from './common.js';

const PADDLE = 5.8, UNDER = 3.6, FOAM_SPEED = 6, FOAM_START = 48;     // m/s and metres
export const DUCK_SECONDS = 1.2, TOSS_SECONDS = 1.4;
const FOAM_GROWTH = [0.6, 0.7, 0.8, 0.95];                        // one entry per wall of foam on the way out

// reach: how far in front of the crest line the foam hits him.
export function createPaddleOut(from, to, reach) {
  const out = {
    z: from, mode: 'paddle', modeTime: 0, met: 0, ducked: 0, done: false,
    foam: null,                 // { z, growth, age, size, hit }
    secondsToFoam: Infinity,
    events: [],                 // [{ type, points }]
  };
  function sendFoam() {
    if (out.met >= FOAM_GROWTH.length || out.z < to + 30) { out.foam = null; return; }
    out.foam = { z: out.z - FOAM_START, growth: 0, age: 0, size: FOAM_GROWTH[out.met], hit: false };
  }
  const setMode = mode => { out.mode = mode; out.modeTime = 0; };
  sendFoam();

  out.duck = () => {
    // On the first wall a dive this early would end just in front of the foam, too late to dive again.
    if (out.met === 0 && out.secondsToFoam > 0.8 && out.secondsToFoam < 1.8) return;
    if (out.mode === 'paddle' && out.modeTime > 0.15) setMode('duck');
  };

  out.step = dt => {
    out.modeTime += dt;
    if (out.mode === 'duck' && out.modeTime >= DUCK_SECONDS) setMode('paddle');
    if (out.mode === 'tossed' && out.modeTime >= TOSS_SECONDS) setMode('paddle');
    const speed = out.mode === 'duck' ? UNDER : out.mode === 'tossed' ? -5 * smooth(1.2, 0.1, out.modeTime) : PADDLE;
    out.z = Math.max(to, out.z - speed * dt);

    const foam = out.foam;
    if (foam) {
      foam.age += dt; foam.z += FOAM_SPEED * dt;
      const gap = out.z - foam.z - reach;
      foam.growth = foam.size * smooth(0, 0.9, foam.age) * smooth(-20, -14, gap);     // dies down behind him before the next one starts
      out.secondsToFoam = foam.hit ? Infinity : gap / (FOAM_SPEED + PADDLE);
      if (!foam.hit && gap <= 0) {
        foam.hit = true; out.met++;
        const t = out.modeTime;
        if (out.mode === 'duck' && t > 0.08 && t < 1.02) {
          out.ducked++;
          const perfect = t > 0.3 && t < 0.75;
          out.events.push({ type: perfect ? 'perfectDuck' : 'duck', points: perfect ? 200 : 100 });
        } else { setMode('tossed'); out.events.push({ type: 'tossed', points: 0 }); }
      }
      if (gap < -20) sendFoam();
    } else out.secondsToFoam = Infinity;
    out.done = out.z <= to && !out.foam && out.mode === 'paddle';
  };
  return out;
}

const SWELL_SPEED = 8.5;
export const SWELL_START = 62;
// The zone gets wider each time a wave goes by without him, and he catches the third one whatever he does.
const ZONES = [[8, 23], [6, 30], [0, SWELL_START - 12]];

// ahead: metres between him and the foot of the coming wave.
export function createLineup() {
  const line = { ahead: SWELL_START, state: 'coming', misses: 0, zone: ZONES[0], events: [] };

  line.paddle = () => {
    if (line.state !== 'coming' || line.ahead > SWELL_START - 12) return;     // a tap left over from the last duck dive does not count
    const [near, far] = line.zone;
    if (line.ahead > far) { line.events.push({ type: 'early', points: 0 }); }
    else if (line.ahead < near) { line.state = 'missed'; line.events.push({ type: 'late', points: 0 }); }
    else {
      const middle = Math.abs(line.ahead - (near + far) / 2) < 3.5;
      line.state = 'caught';
      line.events.push({ type: middle ? 'perfectCatch' : 'catch', points: middle ? 200 : 100 });
    }
  };
  line.step = dt => {
    line.ahead -= SWELL_SPEED * dt;
    if (line.state === 'caught') { line.ahead = Math.max(0, line.ahead); return; }
    if (line.state === 'coming' && line.misses >= ZONES.length - 1 && line.ahead < 12) line.paddle();
    if (line.state === 'coming' && line.ahead <= 0) { line.state = 'missed'; line.events.push({ type: 'gone', points: 0 }); }
    if (line.ahead < -34) {
      line.misses++; line.zone = ZONES[Math.min(line.misses, ZONES.length - 1)];
      line.ahead = SWELL_START; line.state = 'coming';
    }
  };
  return line;
}
