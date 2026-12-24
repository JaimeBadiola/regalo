import * as THREE from '../vendor/three.module.min.js';
import { COLORS, PLACES, landHeight, smooth, lerp } from './common.js';
import { createWorld } from './world.js';
import { createWater } from './water.js';
import { createSurfer } from './surfer.js';
import { createRide, CURL_SPEED, RIDE_SECONDS } from './ride.js';
import { createPaddleOut, createLineup, SWELL_START } from './paddle.js';
import { createSound } from './sound.js';

const $ = id => document.getElementById(id);
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const damp = (a, b, k, dt) => lerp(b, a, Math.exp(-k * dt));
const touch = matchMedia('(pointer: coarse)').matches;
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

const BEACH = V(-236, 0, 10);           // where he stands with his board; y is set from the ground
const LINEUP_Z = -138;                 // past the break, where he waits for a wave
const WATER_Z = -13;                   // deep enough to jump on the board
const FOAM_REACH = 4;                  // how far in front of its crest line the white water hits him
const WAVE_DRIFT = 0.55;               // how fast the ridden wave approaches the beach, m/s
const DIVE = 8, HELLO = 3.4, LAUNCH = 0.8, LIFT = 1.85, FALL = 1.7, POPUP = 0.7, OUTRO = 4.2;

const canvas = $('view');
let renderer, scene, camera, world, water, surfer, ripples, ride;
const sound = createSound();

let phase = 'invite', phaseTime = 0, time = 0, slow = 1;
let growth = 0, points = 0;            // points: earned before the ride starts
let paddleOut, lineup, liftTime = 0, distance = 26;     // distance: metres between him and the curl while he waits
const curl = V(BEACH.x - 26, 0, LINEUP_Z - 80);
// at: where he is on the ground or on flat water.  heading: 0 east, PI/2 north, out to sea.
const FACING_CAMERA = -0.22;
const him = { pos: V(), at: V(), mode: 'stand', modeTime: 0, heading: FACING_CAMERA, roll: 0 };
const state = { mode: 'stand', t: 0, carve: 0, crouch: 0, speed: 0, spin: 0, look: 0 };
const spot = { pos: V(), normal: V(), up: V(), along: V() };
const spot2 = { pos: V(), normal: V(), up: V(), along: V() };
const aim = V(), eye = V(), target = V(), tmp = V(), tmp2 = V();
const X = V(), Y = V(), Z = V(), basis = new THREE.Matrix4(), UP = V(0, 1, 0);

function setPhase(next) { phase = next; phaseTime = 0; }
function setMode(mode) { if (him.mode !== mode) { him.mode = mode; him.modeTime = 0; } }

// ---------- input ----------
// x: centre of the steering.  startX, y, since: where and when the current swipe began.
const input = { steer: 0, left: false, right: false, id: null, x: 0, startX: 0, y: 0, since: 0, swiped: false, steered: 0 };

function startSwipe(e) { input.startX = e.clientX; input.y = e.clientY; input.since = e.timeStamp; input.swiped = false; }
function tap() { if (phase === 'out') paddleOut.duck(); else if (phase === 'wait') lineup.paddle(); }
function grab(e) { input.id = e.pointerId; input.x = e.clientX; input.steer = 0; startSwipe(e); }
canvas.addEventListener('pointerdown', e => { tap(); grab(e); canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener('pointermove', e => {
  if (input.id === null && e.buttons) grab(e);                  // a finger still resting takes over when the other one lifts
  if (e.pointerId !== input.id) return;
  const reach = 58, dx = e.clientX - input.x, dy = e.clientY - input.y;
  if (dy < -46 && -dy > 1.2 * Math.abs(e.clientX - input.startX) && !input.swiped) { input.swiped = true; askAir(); }
  if (dy > 0 || e.timeStamp - input.since > 400) startSwipe(e);  // only quick upward moves count, not a thumb drifting while it steers
  input.x += dx - clamp(dx, -reach, reach);                     // the centre follows a thumb that goes too far
  input.steer = -clamp((e.clientX - input.x) / reach, -1, 1);
});
const release = e => { if (e.pointerId === input.id) { input.id = null; input.steer = 0; } };
canvas.addEventListener('pointerup', release);
canvas.addEventListener('pointercancel', release);
document.addEventListener('gesturestart', e => e.preventDefault());

addEventListener('keydown', e => {
  if (e.key === 'ArrowLeft') input.left = true;
  else if (e.key === 'ArrowRight') input.right = true;
  else if (e.key === ' ' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
    if (!$('mute').classList.contains('on')) return;          // on the invitation the space bar presses the button
    e.preventDefault();
    if (!e.repeat) { tap(); if (e.key !== 'ArrowDown') askAir(); }
  }
});
addEventListener('keyup', e => {
  if (e.key === 'ArrowLeft') input.left = false;
  if (e.key === 'ArrowRight') input.right = false;
});
addEventListener('blur', () => { input.left = input.right = false; });
function askAir() { if (phase === 'ride') ride.askAir(); }

// ---------- text on screen ----------
const toast = $('toast'), hint = $('hint');
function say(text, detail) {
  toast.textContent = text;
  if (detail) { const s = document.createElement('small'); s.textContent = detail; toast.append(s); }
  toast.style.animationDuration = detail && detail[0] !== '+' ? '3s' : '';       // advice takes longer to read than a score
  toast.classList.remove('show'); void toast.offsetWidth; toast.classList.add('show');
}
const hints = { ducks: 0, turnDone: false, airDone: false, time: 0 };
function currentHint() {
  if (phase === 'out' && hints.ducks < 2 && paddleOut.mode === 'paddle' && paddleOut.foam && !paddleOut.foam.hit) {
    return paddleOut.secondsToFoam < 0.62 ? ['tap', '¡Ahora!']
      : ['tap', touch ? 'Toca justo antes de la espuma para hacer el pato' : 'Espacio justo antes de la espuma para hacer el pato'];
  }
  if (phase === 'wait' && lineup.state === 'coming') return ['', touch ? 'Toca cuando la ola entre en la zona' : 'Espacio cuando la ola entre en la zona'];
  if (phase !== 'ride') return null;
  if (!hints.turnDone) return ['sides', touch ? 'Desliza a la izquierda para subir la ola y a la derecha para bajar' : 'Flechas ← → para subir y bajar la ola'];
  if (!hints.airDone && hints.time > 2.5) return ['up', touch ? 'Desliza hacia arriba para saltar' : 'Barra espaciadora para saltar'];
  return null;
}
function updateHints(dt) {
  if (phase === 'ride') hints.time += dt;
  if (!hints.turnDone && ((input.steered > 1.2 && hints.time > 4) || hints.time > 9)) { hints.turnDone = true; hints.time = 0; }
  if (hints.turnDone && hints.time > 12) hints.airDone = true;
  const now = currentHint();
  if (now) { hint.dataset.kind = touch ? now[0] : ''; hint.lastElementChild.textContent = now[1]; }
  hint.classList.toggle('on', !!now);
}
// The track that shows the swell coming towards him and the zone where he has to start paddling.
const timing = $('timing'), zone = timing.querySelector('b'), swell = timing.querySelector('i');
function updateTiming() {
  const on = phase === 'wait' && lineup.state === 'coming';
  timing.classList.toggle('on', on);
  if (!on) return;
  const [near, far] = lineup.zone;
  zone.style.left = `${100 - 100 * far / SWELL_START}%`;
  zone.style.width = `${100 * (far - near) / SWELL_START}%`;
  swell.style.left = `${clamp(100 - 100 * lineup.ahead / SWELL_START, 0, 100)}%`;
  timing.classList.toggle('now', lineup.ahead < far && lineup.ahead > near);
}
const RANKS = [[5000, 'Leyenda de Somo'], [2000, 'Local de Somo'], [0, 'Aprendiz con mucho estilo']];     // from this score on
const number = n => n.toLocaleString('es-ES', { useGrouping: 'always' });

const labels = [
  ['Santander', PLACES.santander], ['La Magdalena', PLACES.magdalena], ['El Puntal', PLACES.puntal], ['Somo', PLACES.somo],
].map(([name, place]) => {
  const el = document.createElement('span');
  el.className = 'place'; el.textContent = name; $('places').append(el);
  return { el, at: V(place.x, Math.max(0, landHeight(place.x, place.z)) + 14, place.z) };
});
function updateLabels(opacity) {
  for (const { el, at } of labels) {
    tmp.copy(at).project(camera);
    const inside = tmp.z < 1 && Math.abs(tmp.x) < 0.86 && Math.abs(tmp.y) < 0.9;
    el.style.opacity = inside ? opacity : 0;
    if (inside && opacity > 0) {
      el.style.transform = `translate(${(tmp.x + 1) / 2 * innerWidth}px, ${(1 - tmp.y) / 2 * innerHeight}px) translate(-50%, -100%)`;
    }
  }
}

// ---------- placing the surfer ----------
// Stands him on a surface frame. heading turns inside the surface: 0 along the wave, positive towards `up`.
function stand(frame, heading, upright, lift = 0.05) {
  X.copy(frame.along).multiplyScalar(Math.cos(heading)).addScaledVector(frame.up, Math.sin(heading));
  Y.copy(frame.normal).lerp(UP, upright);
  Y.addScaledVector(X, -Y.dot(X)).normalize();
  Z.crossVectors(X, Y);
  basis.makeBasis(X, Y, Z);
  surfer.group.quaternion.setFromRotationMatrix(basis);
  surfer.group.rotateX(him.roll);
  him.pos.copy(frame.pos);
  surfer.group.position.copy(frame.pos).addScaledVector(Y, lift);
}
function standOnWave(p, u, heading) { stand(water.surface(p, u, spot) || spot, heading, 0.42 * smooth(-0.1, 0.4, u)); }
function standOnSand() {
  spot.pos.copy(him.at); spot.normal.copy(UP); spot.along.set(1, 0, 0); spot.up.set(0, 0, -1);
  stand(spot, him.heading, 0, 0);
}
// Floats him on the sea at him.at, tilted with the surface. under: 0..1, how far the waves stop carrying him because he has dived.
function float(under) {
  const { x, z } = him.at, reach = 0.7, ease = 1 - under;
  const slopeX = clamp((water.height(x + reach, z) - water.height(x - reach, z)) / (2 * reach), -0.6, 0.6) * ease;
  const slopeZ = clamp((water.height(x, z + reach) - water.height(x, z - reach)) / (2 * reach), -0.6, 0.6) * ease;
  spot.pos.set(x, water.height(x, z) * ease, z);
  spot.normal.set(-slopeX, 1, -slopeZ).normalize();
  spot.along.set(1, slopeX, 0).normalize();
  spot.up.crossVectors(spot.normal, spot.along);
  stand(spot, him.heading, 0);
}

// Ripples where his legs enter the water while he sits waiting.
function createRipples() {
  const rings = new THREE.Group();
  for (const side of [-1, 1]) for (const [radius, width, opacity] of [[0.075, 0.02, 0.5], [0.13, 0.012, 0.25]]) {
    const ring = new THREE.RingGeometry(radius, radius + width, 40).rotateX(-Math.PI / 2).translate(-0.27, 0, 0.33 * side);
    rings.add(new THREE.Mesh(ring, new THREE.MeshBasicMaterial({ color: COLORS.foam, transparent: true, opacity, depthWrite: false })));
  }
  return rings;
}

function placeInAir() {
  const a = ride.air, k = Math.min(1, a.k);
  water.surface(ride.p, 1, spot); water.surface(ride.p, a.u1, spot2);
  const settle = smooth(0.1, 0.95, k);
  spot.pos.lerp(spot2.pos, settle);
  spot.pos.y += a.height * 4 * k * (1 - k);
  spot.pos.z += 0.7 * Math.sin(Math.PI * k);
  spot.normal.lerp(UP, smooth(0, 0.35, k) * smooth(1, 0.7, k)).lerp(spot2.normal, smooth(0.7, 1, k)).normalize();
  spot.along.set(1, 0, 0);
  spot.up.crossVectors(spot.normal, spot.along).normalize();
  state.spin = smooth(0.04, 0.92, k) * Math.PI * 2;
  stand(spot, lerp(1, -0.35, settle) - state.spin, 0.3);
}

// ---------- phases ----------
const showScreen = id => { for (const s of ['invite', 'result']) $(s).classList.toggle('on', s === id); };

function dive() {
  sound.start();
  showScreen(null);
  $('mute').classList.add('on');
  if (calm) return cut(() => { setPhase('hello'); him.modeTime = 0; cameraCut = true; });
  setPhase('dive');
}
// Finishes the change to a new pose at once, while the screen is white.
function settle(mode) {
  state.mode = mode; state.t = 0;
  for (let i = 0; i < 15; i++) surfer.update(0.05, state);
}
function again() {
  sound.start();
  showScreen(null);
  cut(() => {
    settle('sit');
    points = 0;
    startWaiting();
    cameraCut = true;
  });
}
function cut(then) { $('fade').classList.add('on'); setTimeout(() => { then(); $('fade').classList.remove('on'); }, 380); }

function runIn(dt) {
  him.heading = damp(him.heading, Math.PI / 2, 7, dt);
  him.at.z -= 6.2 * smooth(0.25, 0.8, phaseTime) * dt;
  if (him.at.z > WATER_Z) {
    setMode('run');
    him.at.y = Math.max(landHeight(him.at.x, him.at.z), -0.42);
    standOnSand();
    if (him.at.z < -5 && Math.random() < 30 * dt) water.spray(him.pos, tmp2.set(Math.random() * 3 - 1.5, 2.6, -2.5), 0.12);
    return;
  }
  if (him.mode === 'run') { sound.splash(0.8); splash(0.7); }
  setMode('launch');
  him.at.y = lerp(-0.42, 0, smooth(0, 0.6, him.modeTime));
  standOnSand();
  if (him.modeTime >= LAUNCH) {
    paddleOut = createPaddleOut(him.at.z, LINEUP_Z, FOAM_REACH);
    setPhase('out'); $('hud').classList.add('on');
  }
}
function splash(amount) {
  tmp.copy(him.pos); tmp.y += 0.2;
  for (let i = -1; i <= 1; i++) water.spray(tmp, tmp2.set(i * 2.2, 4, 1.2), amount / 2);
}

const diveDepth = t => smooth(0.12, 0.34, t) * smooth(1.16, 0.92, t);
function paddleThroughFoam(dt) {
  paddleOut.step(dt);
  const { foam } = paddleOut;
  him.at.z = paddleOut.z;
  setMode(paddleOut.mode);
  if (him.mode !== 'paddle') him.modeTime = paddleOut.modeTime;
  growth = foam ? foam.growth : 0;
  curl.set(him.at.x + 16, 0, foam ? foam.z : LINEUP_Z - 80);
  water.setWave(curl.x, curl.z, growth);
  float(him.mode === 'duck' ? diveDepth(him.modeTime) : 0);
  for (const e of paddleOut.events) { points += e.points; react(e); }
  paddleOut.events.length = 0;
  if (paddleOut.done) startWaiting();
}

function startWaiting() {
  lineup = createLineup();
  him.at.set(BEACH.x, 0, LINEUP_Z); him.heading = -1.42 * Math.PI; him.roll = 0;
  growth = 0; distance = 26; liftTime = 0;
  setMode('sit'); him.modeTime = 4;                  // past the wave of the hand that opens this pose
  setPhase('wait'); $('hud').classList.add('on');
}
function waitForWave(dt) {
  lineup.step(dt);
  for (const e of lineup.events) { points += e.points; react(e); }
  lineup.events.length = 0;
  const caught = lineup.state === 'caught';
  growth = caught ? damp(growth, 1, 1.5, dt) : 0.55 * smooth(SWELL_START, 16, lineup.ahead);
  if (caught) distance = damp(distance, 9, 1.7, dt);
  curl.x = him.at.x - distance;
  water.setWave(curl.x, 0, growth);
  curl.z = him.at.z - lineup.ahead - water.surface(distance, -1, spot).pos.z;
  water.setWave(curl.x, curl.z, growth);
  if (!caught) return float(0);

  him.heading = damp(him.heading, liftTime > 1.1 ? -0.5 : -0.38 * Math.PI, 3.2, dt);
  if (lineup.ahead > 0) { setMode('paddle'); him.at.z += 1.1 * dt; return float(0); }
  // The wave lifts him and he pops up as the wall stands up under him.
  liftTime += dt;
  him.at.x += CURL_SPEED * smooth(0.5, LIFT, liftTime) * dt;
  him.at.z += 1.1 * dt;
  setMode(liftTime > LIFT - POPUP ? 'popup' : 'paddle');
  const u = lerp(-1, 0.55, smooth(0, LIFT - 0.15, liftTime));
  curl.x = him.at.x - distance;
  water.setWave(curl.x, 0, growth);
  curl.z = him.at.z - water.surface(distance, u, spot).pos.z;
  water.setWave(curl.x, curl.z, growth);
  standOnWave(distance, u, him.heading);
  if (liftTime >= LIFT) startRide();
}
function startRide() {
  ride.start(points); ride.p = distance; ride.heading = him.heading;
  setPhase('ride'); setMode('ride');
}

function moveWave(dt, speed) {
  const drift = WAVE_DRIFT * speed / ride.curlSpeed * dt;
  curl.x += speed * dt; curl.z += drift;
  camera.position.x += speed * dt; camera.position.z += drift;   // the camera travels with the wave
  aim.x += speed * dt; aim.z += drift;
  water.setWave(curl.x, curl.z, growth);
}

function rideWave(dt) {
  const steer = (input.left ? 1 : 0) - (input.right ? 1 : 0) || input.steer;
  if (Math.abs(steer) > 0.3) input.steered += dt;
  growth = damp(growth, 1, 2, dt);
  moveWave(dt, ride.curlSpeed);
  ride.step(dt, steer);
  const ridden = RIDE_SECONDS - ride.timeLeft;
  if ((ridden > 14 && ridden - dt <= 14) || (ridden > 38 && ridden - dt <= 38)) world.flyBy();
  if (ride.air) { setMode('air'); placeInAir(); him.roll = damp(him.roll, 0, 6, dt); water.breakWake(); }
  else {
    setMode('ride');
    him.heading = ride.heading;
    him.roll = damp(him.roll, ride.carve * 0.42, 8, dt);
    standOnWave(ride.p, ride.u, ride.heading);
    leaveMarks(dt);
  }
  state.carve = ride.carve;
  state.speed = smooth(4, 12, ride.speed);
  state.crouch = clamp(0.25 + 0.5 * Math.abs(ride.carve) + (ride.wantsAir > 0 ? 0.6 : 0) + 0.45 * smooth(5, 2, ride.p), 0, 1);

  for (const e of ride.events) react(e);
  ride.events.length = 0;
  if (phase === 'ride' && ride.timeLeft <= 0 && !ride.air) { setPhase('outro'); water.breakWake(); $('hud').classList.remove('on'); }
}

function leaveMarks(dt) {
  const back = 0.75, u = ride.u - back * Math.sin(ride.heading) / water.faceLength(ride.p);
  water.wake(ride.p - back * Math.cos(ride.heading), clamp(u, -1, 1), clamp(0.35 + 0.8 * Math.abs(ride.carve), 0, 1));
  const cutting = Math.abs(ride.carve);
  if (cutting > 0.22 || Math.random() < 15 * dt) {
    tmp.copy(him.pos).addScaledVector(X, -0.7);
    tmp2.copy(X).multiplyScalar(-1.6).addScaledVector(Z, -Math.sign(ride.carve) * (0.6 + 3.2 * cutting)).addScaledVector(UP, 1.2 + 3.2 * cutting);
    tmp2.x += ride.curlSpeed * 0.8;
    water.spray(tmp, tmp2, (3 + 13 * cutting) * dt);
  }
}

function react({ type, points }) {
  if (type === 'duck' || type === 'perfectDuck') { hints.ducks++; say(type === 'duck' ? '¡Buen pato!' : '¡Pato perfecto!', '+' + points); sound.splash(0.7); }
  if (type === 'tossed') { say('¡Revolcón!', 'Haz el pato justo antes de la espuma'); splash(1); sound.splash(1); }
  if (type === 'early') say('¡Demasiado pronto!', 'Espera a que la ola entre en la zona');
  if (type === 'late') say('¡Tarde!', 'Empieza a remar un poco antes');
  if (type === 'gone') say('¡Se te escapó!', 'Ya viene otra');
  if (type === 'catch' || type === 'perfectCatch') { say(type === 'catch' ? '¡Rema, rema!' : '¡Momento perfecto!', '+' + points); sound.cheer(); }
  if (type === 'lip') { say('¡Golpe al labio!', '+' + points); burst(0.9); sound.splash(0.5); }
  if (type === 'pocket') { say('¡Pegado al tubo!', '+' + points); }
  if (type === 'launch') { burst(0.8); sound.splash(0.45); hints.airDone = true; }
  if (type === 'air') { say('¡Aéreo 360!', '+' + points); burst(0.7); sound.splash(0.7); sound.cheer(); }
  if (type === 'caught') { say('¡Te pilló la espuma!', 'Baja por la ola para escapar'); wipeOut(); }
  if (type === 'shortAir') { say('¡Casi!', 'Salta más cerca de la espuma, desde media ola'); wipeOut(); }
}
function burst(amount) {
  tmp.copy(him.pos).addScaledVector(X, -0.9);
  for (let i = -1; i <= 1; i++) { tmp2.set(ride.curlSpeed - 2.5 + i * 1.6, 4.2, 1.4 - i); water.spray(tmp, tmp2, amount / 2); }
}
function wipeOut() {
  water.breakWake(); setPhase('down'); setMode('fall'); sound.splash(1);
}

function goDown(dt) {
  moveWave(dt, ride.curlSpeed);
  const t = phaseTime;
  if (t < FALL) {
    ride.p = Math.max(1.5, ride.p - 0.8 * dt);
    ride.u = damp(ride.u, 0, 2.5, dt);
    him.roll = damp(him.roll, 0, 4, dt);
    standOnWave(ride.p, ride.u, him.heading);
    if (t > 0.65 && t - dt <= 0.65) { burst(1); sound.splash(0.8); }
    if (t > 1.1 && t - dt <= 1.1) $('fade').classList.add('on');
  } else {
    if (him.mode === 'fall') { ride.remount(11, 0.5); him.heading = -0.7; cameraCut = true; $('fade').classList.remove('on'); settle('popup'); }
    setMode('popup');
    him.heading = damp(him.heading, -0.5, 4, dt);
    standOnWave(ride.p, ride.u, him.heading);
    if (t > FALL + POPUP) { ride.heading = him.heading; setPhase('ride'); }
  }
}

function finish(dt) {
  // The wave runs out of push and he glides into flat water.
  const t = phaseTime, glide = smooth(3.4, 0.4, t);
  growth = smooth(3, 0.4, t);
  moveWave(dt, ride.curlSpeed * glide);
  ride.p = Math.min(24, ride.p + 3 * glide * dt);
  ride.u = damp(ride.u, -0.9, 1.6, dt);
  him.heading = damp(him.heading, -0.35, 2, dt);
  him.roll = damp(him.roll, 0, 4, dt);
  state.carve = damp(state.carve, 0, 4, dt); state.crouch = damp(state.crouch, 0, 3, dt); state.speed = glide;
  standOnWave(ride.p, ride.u, him.heading);
  if (t > 1.1) setMode('celebrate');
  if (phase === 'outro' && t > OUTRO) {
    const score = number(ride.score);
    $('final').textContent = score;
    $('rank').textContent = RANKS.find(([from]) => ride.score >= from)[1];
    $('accept').href = 'https://wa.me/?text=' + encodeURIComponent(`¡Acepto la invitación! He hecho ${score} puntos surfeando en Somo. ¿Cuándo vamos?`);
    showScreen('result'); sound.cheer();
    phase = 'result';                  // phaseTime runs on, so the wave stays down
  }
}

// ---------- camera ----------
let cameraCut = true;
const wide = V(-1300, 0, -60);
let divePath;                          // from above Somo, along the beach, down to him
function planDive() {
  divePath = new THREE.CatmullRomCurve3([
    V(500, 520, 60), V(260, 300, 90), V(30, 120, 70), V(-130, 36, 40), V(-205, 8, 20), V(BEACH.x + 2.7, BEACH.y + 1.4, BEACH.z + 0.8),
  ], false, 'catmullrom');
}

function moveCamera(dt) {
  const portrait = camera.aspect < 0.9;
  let fov = portrait ? 62 : 46, follow = 5, look = 9;      // how fast the camera moves and turns after him
  if (phase === 'invite') {
    const s = Math.sin(time * 0.12);
    eye.set(500 + 40 * s, 520, 60 - 50 * Math.cos(time * 0.1)); target.copy(wide);
    follow = Infinity;
  } else if (phase === 'dive') {
    const k = clamp(phaseTime / DIVE, 0, 1);
    divePath.getPoint(k * k * (3 - 2 * k) * 0.9 + k * 0.1, eye);
    tmp.copy(BEACH); tmp.y += 1.15; tmp.sub(eye);
    const near = tmp.length();
    tmp2.copy(wide).sub(eye).normalize().lerp(tmp.normalize(), smooth(0.2, 0.62, k));      // turns from the city to him
    target.copy(eye).addScaledVector(tmp2, near);
    follow = Infinity;
  } else if (phase === 'hello') {
    eye.set(BEACH.x + 2.7 - 0.1 * phaseTime, BEACH.y + 1.4, BEACH.z + 0.8); target.copy(BEACH); target.y += 1.15;
  } else if (phase === 'run') {
    eye.set(him.pos.x + 0.6, him.at.y + 2, him.pos.z + 4.6); target.set(him.pos.x, him.at.y + 0.9, him.pos.z - 2);
    follow = 3.6 * smooth(-0.2, 0.5, phaseTime); look = 2 + 10 * smooth(0, 0.9, phaseTime);
  } else if (phase === 'out') {
    const depth = him.mode === 'duck' ? diveDepth(him.modeTime) : 0;
    eye.set(him.pos.x + 0.7, 1.9, him.pos.z + lerp(4.8, 3.4, depth));
    eye.y = lerp(Math.max(1.9, water.height(eye.x, eye.z) + 0.8), -0.65, depth);      // goes under with him
    target.set(him.pos.x, lerp(0.75, -0.55, depth), him.pos.z - lerp(5, 1.5, depth));
    follow = him.mode === 'duck' ? 14 : 6; look = 10;
    if (him.mode === 'tossed') { eye.y = him.pos.y + 1.6; eye.z += 2.2; target.y = him.pos.y + 0.7; target.z += 4; follow = 9; }   // stays back to see the whole tumble
  } else if (phase === 'wait' && liftTime === 0) {
    eye.set(him.pos.x - 3, 2, him.pos.z + 4.4);
    eye.y = Math.max(2, water.height(eye.x, eye.z) + 0.9);
    target.set(him.pos.x + 0.95, 0.7 + 0.6 * him.pos.y, him.pos.z - 1.9);
    follow = 3; look = 6;
  } else if (phase === 'outro' || phase === 'result') {
    const turn = 0.55 + 0.35 * Math.sin(phaseTime * 0.25);
    eye.copy(him.pos).add(tmp.set(3.6 * Math.cos(turn), 1.25, 3.9 * Math.sin(turn) + 1.2));
    target.copy(him.pos); target.y = him.pos.y + (phase === 'result' ? -0.05 - (portrait ? 0.4 * smooth(0.47, 0.58, camera.aspect) : 0) : 0.85);
    follow = 1.9 * (phase === 'outro' ? smooth(0, 0.9, phaseTime) : 1); look = 14;
  } else if (ride.air) {
    eye.copy(him.pos).add(tmp.set(-1.4, 0, 5)); eye.y = Math.max(1.4, him.pos.y - 0.5);
    target.copy(him.pos); target.y += 0.8;
    fov -= 4;
  } else {
    const near = smooth(6.5, 3.2, phase === 'ride' || phase === 'down' ? ride.p : distance);    // close to the curl it swings round to the beach side so the lip does not hide him
    eye.set(him.pos.x + lerp(-5.4, 1.3, near), 1.7 + 0.5 * him.pos.y, him.pos.z + lerp(3, 5.4, near));
    target.set(him.pos.x + lerp(1.7, -0.8, near), 0.8 + 0.6 * him.pos.y, him.pos.z - 0.3);
    look = 14;
    if (phase === 'wait') { follow = 3.4; look = 6; }
    fov += 5 * state.speed;
  }
  const jump = cameraCut || follow === Infinity;
  cameraCut = false;
  camera.position.lerp(eye, jump ? 1 : 1 - Math.exp(-follow * dt));
  aim.lerp(target, jump ? 1 : 1 - Math.exp(-look * dt));
  if (phase === 'outro') {               // swings round him, not through him
    tmp.copy(camera.position).sub(him.pos).setY(0);
    const gap = tmp.length();
    if (gap < 3.7) camera.position.addScaledVector(tmp, 3.7 / gap - 1);
  }
  camera.lookAt(aim);
  camera.near = clamp(camera.position.y * 0.02, 0.15, 5);
  camera.fov = damp(camera.fov, fov, 5, dt);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
}

// ---------- loop ----------
// Time slows down for the jump, and before the first wall of foam to teach the duck dive.
function pace() {
  if (phase === 'ride' && ride.air) return 0.5;
  if (phase === 'out' && paddleOut.met === 0 && paddleOut.mode === 'paddle' && paddleOut.secondsToFoam < 0.62 && paddleOut.secondsToFoam > 0.32) return 0.07;
  return 1;
}
function tick(realDt) {
  slow = damp(slow, pace(), 9, realDt);
  const dt = realDt * slow;
  time += dt; phaseTime += dt; him.modeTime += dt;

  if (phase === 'invite' || phase === 'dive' || phase === 'hello') standOnSand();
  if (phase === 'dive' && phaseTime >= DIVE) { setPhase('hello'); him.modeTime = 0; }
  else if (phase === 'hello' && phaseTime >= HELLO) setPhase('run');
  else if (phase === 'run') runIn(dt);
  else if (phase === 'out') paddleThroughFoam(dt);
  else if (phase === 'wait') waitForWave(dt);
  else if (phase === 'ride') rideWave(dt);
  else if (phase === 'down') goDown(dt);
  else if (phase === 'outro' || phase === 'result') finish(dt);

  ripples.visible = him.mode === 'sit';
  if (ripples.visible) ripples.position.set(him.pos.x, him.pos.y + 0.015, him.pos.z);
  state.mode = him.mode; state.t = him.modeTime;
  state.look = phase === 'dive' || phase === 'hello' ? 0.2 : 0;       // into the camera
  surfer.update(dt, state);
  moveCamera(dt);
  world.update(time, dt, camera);
  water.underwater(phase === 'out' ? smooth(0.3, -0.25, camera.position.y - water.height(camera.position.x, camera.position.z)) : 0);
  water.update(time, dt, camera);

  if (phase === 'out' || phase === 'wait') $('score').textContent = number(points);
  if (phase === 'ride' || phase === 'down') {
    $('score').textContent = number(ride.score);
    $('clock').firstElementChild.style.transform = `scaleX(${ride.timeLeft / RIDE_SECONDS})`;
  }
  $('clock').style.opacity = phase === 'ride' || phase === 'down' ? 1 : 0;
  updateHints(dt);
  updateTiming();
  updateLabels(phase === 'dive' ? smooth(0.07, 0.14, phaseTime / DIVE) * smooth(0.5, 0.38, phaseTime / DIVE) : 0);
  const sea = { invite: 0, dive: 0.4 * phaseTime / DIVE, hello: 0.35, run: 0.4, out: 0.4 + 0.5 * smooth(2, 0, paddleOut?.secondsToFoam), wait: 0.35 + 0.4 * growth }[phase];
  sound.update(time, sea ?? 0.35 + 0.5 * growth, phase === 'ride' && !ride.air ? Math.abs(ride.carve) : 0);
  sound.muffle(camera.position.y < -0.05);
  renderer.render(scene, camera);
}

// Drops the resolution in steps if the phone cannot keep up. Below 1.5 it takes frames slower than 40 ms,
// so a phone that caps itself at 30 fps to save battery keeps a sharp picture.
let pixelRatio = Math.min(devicePixelRatio, 2), slowFrames = 0;
function adapt(ms) {
  slowFrames = clamp(slowFrames + (ms > (pixelRatio > 1.5 ? 21 : 40) ? 1 : -0.5), 0, 45);
  if (slowFrames < 45 || pixelRatio <= 1) return;
  pixelRatio = Math.max(1, pixelRatio - 0.25); slowFrames = 0;
  renderer.setPixelRatio(pixelRatio);
}
function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}

const nextFrame = () => new Promise(done => requestAnimationFrame(() => setTimeout(done)));

async function init() {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(pixelRatio);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;
  scene = new THREE.Scene();
  scene.fog = new THREE.Fog(COLORS.fog, 500, 5200);
  camera = new THREE.PerspectiveCamera(62, 1, 1, 9000);
  resize();
  addEventListener('resize', resize);
  await nextFrame();
  world = createWorld(scene); await nextFrame();
  water = createWater(scene); await nextFrame();
  surfer = createSurfer(); ripples = createRipples(); scene.add(surfer.group, ripples);
  ride = createRide(water.faceLength);
  BEACH.y = landHeight(BEACH.x, BEACH.z); him.at.copy(BEACH);
  planDive();
  await renderer.compileAsync(scene, camera);
  // Draws everything once unseen, so nothing has to be prepared in the middle of the game.
  water.setWave(curl.x, curl.z, 1); water.wake(9, 0.5, 1);
  tick(0.016);
  water.underwater(1); water.update(time, 0.001, camera); renderer.render(scene, camera);
  water.breakWake(); water.setWave(curl.x, curl.z, 0);
  tick(0.016);
  await nextFrame();
  canvas.classList.add('ready');
  $('go').textContent = 'Al agua'; $('go').disabled = false;

  let last = performance.now();
  renderer.setAnimationLoop(now => {
    const ms = now - last; last = now;
    if (ms < 250) adapt(ms);
    tick(clamp(ms / 1000, 0.001, 0.05));
  });
}

$('go').onclick = dive;
$('again').onclick = again;
$('mute').onclick = () => $('mute').classList.toggle('muted', sound.toggleMute());
document.addEventListener('visibilitychange', () => sound.setActive(!document.hidden));

// If the phone cannot draw 3D, the invitation is still there to read.
init().catch(error => { console.error(error); $('go').hidden = true; });

export const game = { ride: () => ride, out: () => paddleOut, line: () => lineup, camera: () => camera, renderer: () => renderer, phase: () => phase, him, input, tick };
