// Elimination Race in Singleplayer: the bots. They don't fly with physics: each one moves along
// the generated track (trackgen.js) at its plane's speed and weaves a little sideways and up / down
// inside the corridor, so it never crashes and never leaves the track (cheap: 7 bots at 60 FPS).
// They use boost like a player (same energy bar, drain, refill and lockout), in bursts, and have
// their own boost packs (some steer for the next one: packChance of their level).
// elimination.js runs the race and decides who is out. Values: elimBot* in CONFIG.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { scene, clamp, damp } from './core.js';
import { state, speedFactor } from './state.js';
import { frameAt, startPlace, packAt, packS, packsUpTo, packHeightAt, botRoom } from './trackgen.js';
import { SKINS } from './planes.js';
import { PLAYER_COLORS } from './players.js';

const SKIN_ORDER = ['arrow', 'twin', 'stingray', 'halo']; // bot k flies SKIN_ORDER[k % 4]
// start places (slots of the start line, see startPlace): the player in the middle, bots around
export const SOLO_SLOTS = [3, 4, 2, 5, 1, 6, 0, 7];

export const bots = new Map(); // id (1..7) -> bot
let level = CONFIG.elimBotLevels.normal;

const frame = { pos: new THREE.Vector3(), dir: new THREE.Vector3(), right: new THREE.Vector3() };
const UP = new THREE.Vector3(0, 1, 0);
const tmp = new THREE.Vector3();
const euler = new THREE.Euler(0, 0, 0, 'YXZ');

function removeBot(b) {
  b.model.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
  b.engineMat.dispose();
  scene.remove(b.root);
}

// count: 1..7 bots; levelName: easy / normal / hard. Names: random from CONFIG.npcNames, none twice.
export function startBots(count, levelName) {
  stopBots();
  level = CONFIG.elimBotLevels[levelName] ?? CONFIG.elimBotLevels.normal;
  const names = [...CONFIG.npcNames];
  for (let id = 1; id <= count; id++) {
    const plane = SKINS.find((s) => s.id === SKIN_ORDER[(id - 1) % SKIN_ORDER.length]);
    const engineMat = new THREE.MeshBasicMaterial({ color: 0xff8a2a });
    const built = plane.build(engineMat);
    const root = new THREE.Group();
    root.add(built.group);
    scene.add(root);
    const slot = SOLO_SLOTS[id];
    const start = startPlace(slot);
    const name = names.splice(Math.floor(Math.random() * names.length), 1)[0];
    const b = {
      id, slot, name, plane, color: PLAYER_COLORS[slot],
      root, model: built.group, engines: built.engines, engineMat,
      s: CONFIG.track.startS, u: (slot - 3.5) * CONFIG.track.gridGap, v: 0, // along, sideways, above the center line
      uAim: 0, vAim: 0, // where it drifts to, as a share of the free room: -1..1 sideways, 0..1 up
      uVel: 0, vVel: 0, nextWeave: 2 + Math.random() * 2,
      speed: 0, boost: 1, boostLock: 0, boosting: false, wait: 0,
      nextPack: 0, packU: 0, goForPack: false, packs: 0, // the next boost pack ahead: where, and does it steer for it
      yaw: Math.atan2(-start.dir.x, -start.dir.z), bank: 0,
      pos: start.pos.clone(), shown: true, exploding: false, out: false,
    };
    b.uAim = clamp(b.u / botRoom(b.s).u, -1, 1); // (keeps its start lane at first)
    nextPack(b);
    root.position.copy(b.pos);
    root.quaternion.setFromUnitVectors(tmp.set(0, 0, -1), start.dir);
    bots.set(id, b);
  }
}

export function stopBots() {
  for (const b of bots.values()) removeBot(b);
  bots.clear();
}

// out of the race: the plane disappears
export function botOut(id) {
  const b = bots.get(id);
  if (!b) return;
  b.out = true;
  b.shown = false;
  b.root.visible = false;
}

// boost like a player: start at a full enough bar, stop before it runs dry (easy: waits a while)
function decideBoost(b, dt) {
  b.boostLock = Math.max(0, b.boostLock - dt);
  if (b.boosting) {
    if (b.boost <= level.boostStop) b.boosting = false;
  } else if (b.boostLock === 0 && b.boost >= level.boostAt) {
    b.wait += dt;
    if (b.wait >= level.boostWait) { b.boosting = true; b.wait = 0; }
  }
  if (b.boosting) {
    b.boost = Math.max(0, b.boost - CONFIG.boostDrain * dt);
    if (b.boost === 0) { b.boosting = false; b.boostLock = CONFIG.boostLockout; } // ran dry
  } else if (b.boostLock === 0) {
    b.boost = Math.min(1, b.boost + CONFIG.boostRegen * dt);
  }
}

// boost packs: passing one (inside the pickup cube) fills the bar; steering for the next one, if
// the level's packChance says so (decided once per pack), from packAim m before it
const packPos = new THREE.Vector3();
function nextPack(b) {
  b.packU = packAt(b.nextPack, packPos).u;
  b.goForPack = Math.random() < level.packChance;
}
function checkPacks(b) {
  if (b.s < packS(b.nextPack)) return;
  const half = CONFIG.healthPackHitbox / 2;
  if (b.boost < 1 && Math.abs(b.u - b.packU) < half && Math.abs(b.v - packHeightAt(b.s)) < half) {
    b.boost = 1;
    b.boostLock = 0;
    b.packs++; // (picked up: tests)
  }
  b.nextPack = packsUpTo(b.s) + 1;
  nextPack(b);
}

// the free room a bot keeps to: the narrowest of the points just ahead (a cave or a narrow street
// coming up: it moves in early)
function roomAhead(s) {
  const room = { u: Infinity, v0: -Infinity, v1: Infinity };
  for (const d of CONFIG.elimBotLookAhead) {
    const r = botRoom(s + d);
    room.u = Math.min(room.u, r.u);
    room.v0 = Math.max(room.v0, r.v0);
    room.v1 = Math.min(room.v1, r.v1);
  }
  if (room.v0 > room.v1) room.v0 = room.v1 = (room.v0 + room.v1) / 2;
  return room;
}

// a new place in the free room to drift to, every few seconds (or the next boost pack)
function weave(b, dt) {
  const room = roomAhead(b.s);
  let uTarget, vTarget;
  b.nextWeave -= dt;
  if (b.nextWeave <= 0) {
    b.nextWeave = CONFIG.elimBotWeaveTime * (0.6 + Math.random() * 0.8);
    b.uAim = Math.random() * 2 - 1;
    b.vAim = Math.random();
  }
  if (b.goForPack && packS(b.nextPack) - b.s < CONFIG.elimBotPackAim) {
    uTarget = b.packU;
    vTarget = packHeightAt(packS(b.nextPack));
  } else {
    uTarget = b.uAim * room.u;
    vTarget = room.v0 + b.vAim * (room.v1 - room.v0);
  }
  uTarget = clamp(uTarget, -room.u, room.u);
  vTarget = clamp(vTarget, room.v0, room.v1);
  // spring toward the target, limited sideways speed: smooth curves, no jerks
  const max = CONFIG.elimBotWeaveSpeed;
  b.uVel += (clamp((uTarget - b.u) * 0.5, -max, max) - b.uVel) * damp(1.5, dt);
  b.vVel += (clamp((vTarget - b.v) * 0.5, -max, max) - b.vVel) * damp(1.5, dt);
  b.u += b.uVel * dt;
  b.v += b.vVel * dt;
  // never outside the room where it is right now (nothing can be hit there)
  const here = botRoom(b.s);
  b.u = clamp(b.u, -here.u, here.u);
  b.v = clamp(b.v, here.v0, here.v1);
}

// every frame (elimination.js); racing: false during the countdown (the bots wait on the line)
export function updateBots(dt, racing) {
  const factor = speedFactor() * level.speed;
  for (const b of bots.values()) {
    if (b.out) continue;
    if (racing) {
      decideBoost(b, dt);
      const cruise = b.plane.cruise * factor;
      if (b.boosting) b.speed += (b.plane.boost * factor - b.speed) * damp(CONFIG.boostAccelRate, dt);
      else b.speed += (cruise - b.speed) * damp(b.speed > cruise ? CONFIG.decelRate : CONFIG.accelRate, dt);
      b.s += b.speed * dt;
      checkPacks(b);
      weave(b, dt);
    }
    frameAt(b.s, frame);
    tmp.copy(frame.pos).addScaledVector(frame.right, b.u).addScaledVector(UP, b.v);
    // facing where it moves; bank into turns (like the own plane: yaw rate × bankAmount)
    const moved = tmp.distanceTo(b.pos);
    if (moved > 0.01) {
      const dir = tmp.clone().sub(b.pos).normalize();
      const yaw = Math.atan2(-dir.x, -dir.z);
      let turn = yaw - b.yaw;
      turn = Math.atan2(Math.sin(turn), Math.cos(turn));
      b.yaw = yaw;
      b.bank += (clamp(turn / Math.max(dt, 1e-3), -CONFIG.maxYawRate, CONFIG.maxYawRate) * CONFIG.bankAmount - b.bank) * damp(4, dt);
      euler.set(Math.asin(clamp(dir.y, -1, 1)), yaw, 0);
      b.root.quaternion.setFromEuler(euler);
    }
    b.pos.copy(tmp);
    b.root.position.copy(b.pos);
    b.model.rotation.z = b.bank;
    b.root.visible = true;
    // engine glow, like the own plane
    const size = b.boosting ? 1.6 + Math.random() * 0.4 : 0.9 + Math.random() * 0.15;
    for (const e of b.engines) e.scale.setScalar(size);
    b.engineMat.color.setHex(b.boosting ? 0x6fd3ff : 0xff8a2a);
  }
}
