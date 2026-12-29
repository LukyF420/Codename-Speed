// Multiplayer: the other players' planes. Every plane sends its state about 30 times per
// second (packSelf); we show the others netDelay ms in the past and fill the gaps between
// the states, so lost or late messages don't cause jumps. lobby.js does the sending.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { scene, clamp, damp } from './core.js';
import { state } from './state.js';
import { openSpawn } from './world.js';
import { SKINS, ship, shipModel } from './planes.js';
import { triggerExplosion } from './effects.js';
import { dropRemoteFire } from './weapons.js';

// one color per place in the lobby (name tags, arrows, player list)
export const PLAYER_COLORS = ['#ffd200', '#3df0ff', '#ff7ae0', '#8dff5a', '#ff8a3d', '#b39bff', '#ffffff', '#ff5a6e'];

// start formation above Times Square: rows of 4, facing north (must fit the 70 m boulevard)
export function playerSpawn(slot) {
  const row = Math.floor(slot / 4);
  const side = [-0.5, 0.5, -1.5, 1.5][slot % 4]; // the first two in the middle
  return {
    pos: openSpawn.pos.clone().add(new THREE.Vector3(side * 14, row * 6, row * 30)),
    dir: openSpawn.dir,
  };
}

// ============================================================================
// One state = 36 bytes: type, player id, flags, jump counter, time, position,
// rotation, speed, bank
// ============================================================================
const TYPE_STATE = 1;
const SIZE = 36;
const BOOSTING = 1;
const BRAKING = 2;
const EXPLODING = 4;
const BLINKING = 8;   // just (re)spawned: protected
const FIRING = 16;    // guns / laser firing (Dogfight)
const STALLED = 32;   // above the ceiling: engine off (no engine glow)

let jumps = 0; // goes up when the own plane is placed somewhere else (respawn): others must not glide there
export const countJump = () => { jumps = (jumps + 1) % 256; };

// now: time of this frame in ms
export function packSelf(now) {
  const d = new DataView(new ArrayBuffer(SIZE));
  d.setUint8(0, TYPE_STATE);
  d.setUint8(2, (state.boosting ? BOOSTING : 0) | (state.braking ? BRAKING : 0) |
    (state.exploding > 0 ? EXPLODING : 0) | (state.invulnerable > 0 ? BLINKING : 0) |
    (state.firing && state.exploding === 0 ? FIRING : 0) | (state.stalled ? STALLED : 0));
  d.setUint8(3, jumps);
  d.setUint32(4, Math.round(now * 10)); // 0.1 ms
  ship.position.toArray().forEach((v, i) => d.setFloat32(8 + i * 4, v));
  ship.quaternion.toArray().forEach((v, i) => d.setInt16(20 + i * 2, Math.round(clamp(v, -1, 1) * 32767)));
  d.setFloat32(28, state.speed);
  d.setFloat32(32, shipModel.rotation.z);
  return d.buffer;
}

// the host stamps the sender's id on a state before passing it on
export function stampState(buffer, id) {
  new DataView(buffer).setUint8(1, id);
}
export const isState = (buffer) => buffer instanceof ArrayBuffer && buffer.byteLength === SIZE &&
  new DataView(buffer).getUint8(0) === TYPE_STATE;

function unpack(d) {
  const f = d.getUint8(2);
  const s = {
    flags: f,
    jump: d.getUint8(3),
    time: d.getUint32(4) / 10,
    pos: new THREE.Vector3(d.getFloat32(8), d.getFloat32(12), d.getFloat32(16)),
    quat: new THREE.Quaternion(d.getInt16(20), d.getInt16(22), d.getInt16(24), d.getInt16(26)),
    speed: d.getFloat32(28),
    bank: d.getFloat32(32),
    vel: new THREE.Vector3(),
  };
  // from another computer: refuse nonsense
  const ok = [...s.pos.toArray(), s.speed, s.bank].every((v) => Math.abs(v) < 10000) && s.quat.lengthSq() > 0;
  if (!ok) return null;
  s.quat.normalize();
  s.vel.set(0, 0, -s.speed).applyQuaternion(s.quat);
  return s;
}

// ============================================================================
// The other players
// ============================================================================
export const others = new Map(); // id -> player (see makePlayer)
// Elimination Race: players who are out disappear (elimination.js fills it)
export const hiddenPlayers = new Set();

function makePlayer(id) {
  const root = new THREE.Group();
  root.visible = false;
  scene.add(root); // (not in the city's group: the Elimination Race flies on its own track)
  return {
    id, name: '', color: '', skin: null, plane: null, flying: false,
    alive: false,    // can be hit: shown, not exploding, not protected (Dogfight targets, see weapons.js)
    firing: false,   // guns / laser firing right now
    root, model: null, engines: [], engineMat: new THREE.MeshBasicMaterial({ color: 0xff8a2a }),
    states: [],      // received, oldest first
    lag: 0,          // our clock minus the sender's clock, including the travel time (ms)
    clock: null,     // the moment (sender's clock) we are showing
    lastSeen: -Infinity,
    shown: false,    // plane is there right now (not away, not in the lobby)
    exploding: false,
    pos: new THREE.Vector3(), vel: new THREE.Vector3(),
    crashVel: new THREE.Vector3(), // last velocity before a crash: the explosion keeps some of it
    spotted: false, markTime: 0, unseenTime: 0, // Dogfight view marker (see updateSpotting in npcs.js)
    isNpc: false,
    target: NO_TARGET, // NPC: id of the player it hunts
    huntsMe: false,    // NPC: it hunts us (set by mpnpcs.js)
  };
}

function removeModel(p) {
  if (!p.model) return;
  p.root.remove(p.model);
  p.model.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
  p.model = null;
}

function clearStates(p) {
  p.states.length = 0;
  p.clock = null;
  p.lastSeen = -Infinity;
  p.shown = false;
  p.exploding = false;
  p.alive = false;
  p.firing = false;
  p.root.visible = false;
  p.spotted = false;
  p.markTime = 0;
  p.target = NO_TARGET;
  p.huntsMe = false;
  dropRemoteFire(p); // (their laser beam)
  if (p.npcBeam) p.npcBeam.visible = false; // (NPC laser beam, mpnpcs.js)
}

// list: [{ id, name, skin, slot, flying }] without ourselves
export function setOthers(list) {
  for (const [id, p] of others) {
    if (list.some((x) => x.id === id)) continue;
    removeModel(p);
    dropRemoteFire(p);
    p.engineMat.dispose();
    scene.remove(p.root);
    others.delete(id);
  }
  for (const x of list) {
    if (!others.has(x.id)) others.set(x.id, makePlayer(x.id));
    const p = others.get(x.id);
    p.name = x.name;
    p.color = PLAYER_COLORS[x.slot];
    if (p.skin !== x.skin) {
      p.skin = x.skin;
      p.plane = SKINS.find((s) => s.id === x.skin);
      removeModel(p);
      const built = p.plane.build(p.engineMat);
      p.model = built.group;
      p.engines = built.engines;
      p.root.add(p.model);
    }
    if (!x.flying) clearStates(p);
    p.flying = x.flying;
  }
}

export function receiveState(buffer) {
  const d = new DataView(buffer);
  const p = others.get(d.getUint8(1));
  const s = p && p.flying && unpack(d);
  if (s) addState(p, s);
}

function addState(p, s) {
  const last = p.states[p.states.length - 1];
  if (last && s.time <= last.time) return; // overtaken by a newer one
  const now = performance.now();
  const lag = now - s.time;
  // follow the fastest messages; late ones only pull slowly
  if (p.clock === null || Math.abs(lag - p.lag) > 1000) p.lag = lag;
  else p.lag += (lag - p.lag) * (lag < p.lag ? 0.2 : 0.01);
  p.lastSeen = now;
  p.states.push(s);
  if (p.states.length > 60) p.states.shift();
}

// position + speed between two states: a curve that matches position and velocity at both ends
function between(a, b, t, p) {
  const h = (b.time - a.time) / 1000;
  const t2 = t * t;
  const t3 = t2 * t;
  p.pos.copy(a.pos).multiplyScalar(2 * t3 - 3 * t2 + 1)
    .addScaledVector(a.vel, (t3 - 2 * t2 + t) * h)
    .addScaledVector(b.pos, 3 * t2 - 2 * t3)
    .addScaledVector(b.vel, (t3 - t2) * h);
  p.vel.lerpVectors(a.vel, b.vel, t);
  p.root.quaternion.slerpQuaternions(a.quat, b.quat, t);
  p.model.rotation.z = a.bank + (b.bank - a.bank) * t;
}

// now: time of this frame in ms. (Dogfight NPC planes are moved the same way.)
export function updatePlayers(dt, now) {
  for (const p of others.values()) updatePlane(p, dt, now);
  for (const v of npcViews.values()) updatePlane(v, dt, now);
}

function updatePlane(p, dt, now) {
  { // (one plane)
    const away = performance.now() - p.lastSeen > CONFIG.netAwayTime * 1000;
    p.shown = p.flying && !away && p.states.length > 0 && !hiddenPlayers.has(p.id);
    if (!p.shown) {
      p.root.visible = false;
      p.alive = false;
      p.firing = false;
      p.clock = null; // start fresh when the player is back
      if (away) p.states.length = 0;
      return;
    }

    // our playback clock runs at normal speed and is only nudged toward where it should be
    const want = now - p.lag - CONFIG.netDelay;
    if (p.clock === null || Math.abs(want - p.clock) > 500) p.clock = want;
    else p.clock += dt * 1000 + (want - p.clock - dt * 1000) * damp(2, dt);

    // the two states around the clock: a <= clock < b
    const list = p.states;
    while (list.length > 1 && list[1].time <= p.clock) list.shift();
    const a = list[0];
    const b = list[1];
    const near = b && b.jump === a.jump && b.time - a.time < 500;
    if (near && p.clock >= a.time) {
      between(a, b, (p.clock - a.time) / (b.time - a.time), p);
    } else {
      // nothing newer yet (or a jump comes next): fly straight on for a moment
      const ahead = clamp(p.clock - a.time, 0, CONFIG.netExtrapolate) / 1000;
      p.pos.copy(a.pos).addScaledVector(a.vel, b && b.jump !== a.jump ? 0 : ahead);
      p.vel.copy(a.vel);
      p.root.quaternion.copy(a.quat);
      p.model.rotation.z = a.bank;
    }
    p.root.position.copy(p.pos);

    const exploding = (a.flags & EXPLODING) !== 0;
    if (exploding && !p.exploding) triggerExplosion(p.pos, p.crashVel);
    if (!exploding) p.crashVel.copy(a.vel);
    p.exploding = exploding;
    p.alive = !exploding && !(a.flags & BLINKING);
    p.firing = (a.flags & FIRING) !== 0;
    p.target = a.target ?? NO_TARGET;
    // gone while exploding, blinking right after a respawn (like the own plane)
    p.root.visible = !exploding && (!(a.flags & BLINKING) || Math.floor(now / 83) % 2 === 0);

    // engine glow, like the own plane (see updateEffects)
    const boosting = a.flags & BOOSTING;
    const braking = a.flags & BRAKING;
    const size = a.flags & STALLED ? 0.001 : boosting ? 1.6 + Math.random() * 0.4 : braking ? 0.55 + Math.random() * 0.1 : 0.9 + Math.random() * 0.15;
    for (const e of p.engines) e.scale.setScalar(size);
    p.engineMat.color.setHex(boosting ? 0x6fd3ff : braking ? 0xa8461a : 0xff8a2a);
  }
}

// flight over (or a new one starts): forget all positions
export function resetPlayers() {
  hiddenPlayers.clear();
  for (const p of others.values()) clearStates(p);
  for (const v of npcViews.values()) clearStates(v);
}

// ============================================================================
// Dogfight NPC planes, as everyone sees them (the host flies them: mpnpcs.js). The host sends
// all of them in one message: type, then per NPC 40 bytes = the 36 of a plane state (id = NPC
// number) + the id of the player it hunts (NO_TARGET: nobody).
// ============================================================================
export const NO_TARGET = 255;
const TYPE_NPCS = 2;
const NPC_SIZE = 40;
export const NPC_FLAGS = { EXPLODING, FIRING };
export const npcViews = new Map(); // NPC number -> plane (like a player, isNpc = true)

// skins: plane id per NPC number ([] = none)
// names: per NPC (null: "NPC <plane>")
export function setNpcViews(skins, names = []) {
  for (const v of npcViews.values()) {
    clearStates(v);
    removeModel(v);
    v.engineMat.dispose();
    scene.remove(v.root);
  }
  npcViews.clear();
  skins.forEach((skin, k) => {
    const v = makePlayer(k);
    v.isNpc = true;
    v.flying = true;
    v.skin = skin;
    v.plane = SKINS.find((s) => s.id === skin);
    v.name = names[k] ?? `NPC ${v.plane.name}`;
    v.color = '#ff3355';
    const built = v.plane.build(v.engineMat);
    v.model = built.group;
    v.engines = built.engines;
    v.root.add(v.model);
    npcViews.set(k, v);
  });
}

// list: [{ pos, quat, speed, bank, flags, jump, target }] in NPC number order; now: ms
export function packNpcs(list, now) {
  const buffer = new ArrayBuffer(1 + list.length * NPC_SIZE);
  new DataView(buffer).setUint8(0, TYPE_NPCS);
  list.forEach((n, k) => {
    const d = new DataView(buffer, 1 + k * NPC_SIZE, NPC_SIZE);
    d.setUint8(1, k);
    d.setUint8(2, n.flags);
    d.setUint8(3, n.jump % 256);
    d.setUint32(4, Math.round(now * 10));
    n.pos.toArray().forEach((v, i) => d.setFloat32(8 + i * 4, v));
    n.quat.toArray().forEach((v, i) => d.setInt16(20 + i * 2, Math.round(clamp(v, -1, 1) * 32767)));
    d.setFloat32(28, n.speed);
    d.setFloat32(32, n.bank);
    d.setUint8(36, n.target);
  });
  return buffer;
}

export const isNpcBatch = (buffer) => buffer instanceof ArrayBuffer && buffer.byteLength > 1 &&
  (buffer.byteLength - 1) % NPC_SIZE === 0 && buffer.byteLength <= 1 + 8 * NPC_SIZE &&
  new DataView(buffer).getUint8(0) === TYPE_NPCS;

export function receiveNpcBatch(buffer) {
  for (let k = 0; k < (buffer.byteLength - 1) / NPC_SIZE; k++) {
    const d = new DataView(buffer, 1 + k * NPC_SIZE, NPC_SIZE);
    const v = npcViews.get(d.getUint8(1));
    const s = v && unpack(d);
    if (!s) continue;
    s.target = d.getUint8(36);
    addState(v, s);
  }
}
