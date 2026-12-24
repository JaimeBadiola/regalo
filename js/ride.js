// Ride physics, in the wave's own frame. No rendering here.
//   p: metres ahead of the curl.  u: height on the face, 0 trough to 1 lip.
//   heading: 0 runs along the wave, positive climbs the face (radians).
import { smooth, lerp } from './common.js';

export const CURL_SPEED = 7.6;
export const RIDE_SECONDS = 60;

const MAX_HEADING = 1.15;
const CLIMB = 0.78;          // share of the board speed that turns into movement up the face
const DRIVE = 0.38;          // how much of a steep turn is paid for in ground lost to the curl
const MIN_AIR_SPEED = 4.6;   // slower than this at the lip and he does not come round in time

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const damp = (a, b, k, dt) => lerp(b, a, Math.exp(-k * dt));

export function createRide(faceLength) {
  const ride = {
    p: 0, u: 0, heading: 0, speed: 0, carve: 0, score: 0, timeLeft: 0, falls: 0,
    curlSpeed: CURL_SPEED,   // m/s along +x; rises now and then when the wave closes in on him
    air: null,               // { k, seconds, height, p0, p1, u1, speed, clean } while flying
    wantsAir: 0,             // seconds left of the climb towards the lip that a swipe up asked for
    events: [],              // [{ type, points }] for this step; main.js empties it
  };
  let pocketTime = 0, snap = 0, lipArmed = true, airCooldown = 0;

  ride.start = points => {
    ride.score = points; ride.timeLeft = RIDE_SECONDS; ride.falls = 0;
    ride.remount(9, 0.55);
  };
  ride.remount = (p, u) => {
    ride.p = p; ride.u = u; ride.heading = -0.5; ride.speed = 8; ride.carve = 0;
    ride.air = null; ride.wantsAir = 0;
    pocketTime = 0; snap = 0; lipArmed = true; airCooldown = 0.4;
  };
  ride.askAir = () => { if (!ride.air && airCooldown <= 0) ride.wantsAir = 2.6; };

  const emit = (type, points = 0) => { ride.score += points; ride.events.push({ type, points }); };
  const fall = type => { ride.falls++; emit(type); };

  function launch() {
    const v = ride.speed;
    ride.wantsAir = 0;
    ride.air = {
      k: 0, seconds: 0.95 + 0.05 * (v - 6), height: clamp(1.1 + 0.32 * (v - 5.5), 0.9, 2.6),
      p0: ride.p, p1: Math.max(3.5, ride.p - 0.6), u1: 0.34, speed: v, clean: v >= MIN_AIR_SPEED,
    };
    emit('launch');
  }

  function fly(dt) {
    const a = ride.air;
    a.k += dt / a.seconds;
    ride.p = lerp(a.p0, a.p1, Math.min(1, a.k));
    if (a.k < 1) return;
    ride.air = null;
    ride.u = a.u1; ride.heading = -0.35;
    if (!a.clean) return fall('shortAir');
    ride.speed = a.speed + 1.6;
    airCooldown = 1.2; lipArmed = true;
    emit('air', Math.round((350 + 60 * (a.speed - 5)) / 10) * 10);
  }

  // steer: -1 heads down towards the beach, 1 climbs the face, 0 leaves him to find his own line.
  ride.step = (dt, steer) => {
    ride.timeLeft = Math.max(0, ride.timeLeft - dt);
    snap -= dt; airCooldown -= dt;
    const ridden = RIDE_SECONDS - ride.timeLeft, section = ridden < 13 ? 0 : ridden % 13;    // the first seconds are calm, to learn
    ride.curlSpeed = CURL_SPEED + 2.7 * smooth(6, 7, section) * smooth(10.5, 9.5, section);
    if (ride.air) return fly(dt);

    let target;
    if (snap > 0) target = -1;
    else if (ride.wantsAir > 0) { ride.wantsAir -= dt; target = MAX_HEADING; }
    else if (Math.abs(steer) > 0.05) target = steer * MAX_HEADING;
    else target = clamp((0.42 - ride.u) * 1.3, -0.5, 0.5);
    if (ride.u < -0.3) target = Math.max(target, 0);     // out in the flat he can only run along or come back

    const before = ride.heading;
    ride.heading = damp(ride.heading, target, 4.2, dt);
    ride.carve = damp(ride.carve, clamp((before - ride.heading) / (dt * 2.6), -1, 1), 9, dt);

    // The wave pushes hardest next to the curl and hardly at all out on the shoulder or in the flat.
    const power = lerp(11.2, 5.4, smooth(0, 17, ride.p)) - 1.6 * smooth(0, -0.8, ride.u);
    ride.speed += (-Math.sin(ride.heading) * 4.4 * smooth(-0.7, 0.1, ride.u) - (ride.speed - power) * 0.6) * dt;
    ride.speed = clamp(ride.speed, 4, 14);

    ride.p = Math.min(40, ride.p + (ride.speed * lerp(1, Math.cos(ride.heading), DRIVE) - ride.curlSpeed) * dt);
    ride.u = Math.max(-0.85, ride.u + ride.speed * Math.sin(ride.heading) * CLIMB / faceLength(ride.p) * dt);

    if (ride.u >= 0.97) {
      if (ride.wantsAir > 0) return launch();
      ride.u = 0.97;
      if (lipArmed) emit('lip', Math.round((60 + 14 * ride.speed) / 10) * 10);
      lipArmed = false;                                  // counts again once he has come down the face
      snap = 0.4;
      ride.heading = Math.min(ride.heading, -0.45);
    }
    if (ride.u < 0.45) lipArmed = true;

    if (ride.p < 4 && ride.u > 0 && ride.u < 0.9) {
      pocketTime += dt;
      if (pocketTime > 0.8) { emit('pocket', 100); pocketTime = 0; }
    } else pocketTime = 0;

    if (ride.p < 1.7) fall('caught');            // any closer and the lip lands on him
  };
  return ride;
}
