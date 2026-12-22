// Dogfight NPC planes (the host's lobby setting: number + level). The host's game flies them:
// Survival hunters (survival.js) that chase the player nearest to them. It sends where they are
// to everyone (players.js shows them like players). Every game draws their shots itself and
// decides whether they hit its own plane (you are only hit by what hits you on your screen).
// The rules (health, kills, messages) are in dogfight.js.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { clamp } from './core.js';
import { state, forward, speedFactor } from './state.js';
import { beep } from './audio.js';
import { ship } from './planes.js';
import { npcs, blockedByBuilding } from './npcs.js';
import { segmentPointDistance, selfTarget } from './weapons.js';
import { ensureHunt, spawnHunter, flyHunter, fireBullet, launchRocket, makeBeam, hurtPlayer, hurtHook,
  updateEnemyShots } from './survival.js';
import { sendFastToGuest } from './net.js';
import { others, npcViews, setNpcViews, packNpcs, receiveNpcBatch, NO_TARGET, NPC_FLAGS } from './players.js';
import { lobby, HOST_ID } from './lobby.js';

const deg = THREE.MathUtils.degToRad;
const UP = new THREE.Vector3(0, 1, 0);
const SKIN_ORDER = ['arrow', 'twin', 'stingray', 'halo']; // NPC k flies SKIN_ORDER[k % 4]
export const npcSkin = (k) => SKIN_ORDER[k % SKIN_ORDER.length];
export const npcName = (k) => npcViews.get(k)?.name ?? 'NPC';

// dogfight.js fills these
export const npcLink = {
  rocket(k, to) {},   // host: NPC k fires a rocket at player `to`: tell everyone
  crashed(k) {},      // host: NPC k flew into something
  hurt(amount, k) {}, // own plane hit by NPC k (amount: already × the level's damage)
};

let level = CONFIG.npcLevels.normal;
const sim = []; // host: the NPC planes it flies (npc objects of npcs.js, with .hunt)
let lastSend = -Infinity;

// the players the host's NPCs chase: the host itself + every other player in the air (also while
// protected after a respawn; they only fire at players that can be hit: alive)
const hostTarget = {
  id: HOST_ID, pos: ship.position, vel: new THREE.Vector3(),
  get there() { return state.mode === 'playing' && state.exploding === 0; },
  get alive() { return this.there && state.invulnerable === 0; },
};
function candidates() {
  const list = hostTarget.there ? [hostTarget] : [];
  for (const p of others.values()) if (p.shown && !p.exploding) list.push(p);
  return list;
}
// everyone's position (NPCs come back far away from all of them)
export function playerPositions() {
  const list = [ship.position];
  for (const p of others.values()) if (p.shown) list.push(p.pos);
  return list;
}

// ============================================================================
// Start / stop (every player; the host also gets its planes ready)
// ============================================================================
export function startNpcs() {
  stopNpcs();
  const count = lobby.match.dogfight ? lobby.npcs.count : 0;
  level = CONFIG.npcLevels[lobby.npcs.level] ?? CONFIG.npcLevels.normal;
  const names = lobby.npcs.names ?? [];
  setNpcViews(Array.from({ length: count }, (_, k) => npcSkin(k)),
    Array.from({ length: count }, (_, k) => CONFIG.npcNames[names[k]] ?? null));
  hurtHook.fn = (amount, k) => npcLink.hurt(amount * level.damage, k);
  if (lobby.role !== 'host') return;
  for (let k = 0; k < count; k++) {
    const npc = npcs.find((n) => n.skin.id === npcSkin(k) && !sim.includes(n)); // (2 of each type)
    const h = ensureHunt(npc);
    Object.assign(h, { k, jump: 0, targetId: -1, target: null, player: null, firing: false, lastHitBy: -1, lastHitAt: 0,
      chase: { pos: null, vel: null, alive: true } });
    h.crashed = () => npcLink.crashed(k);
    spawnHunter(npc, playerPositions());
    npc.root.visible = false; // (everyone, the host too, sees the sent version: players.js)
    sim.push(npc);
  }
}

export function stopNpcs() {
  for (const v of npcViews.values()) if (v.npcBeam) v.npcBeam.removeFromParent();
  setNpcViews([]);
  hurtHook.fn = null;
  for (const npc of sim) {
    npc.hunt.crashed = null;
    npc.alive = false;
    npc.root.visible = false;
  }
  sim.length = 0;
}

// ============================================================================
// Host: fly, pick targets, decide when to fire, send
// ============================================================================
export const simNpc = (k) => sim[k] ?? null;

// host: NPC k is down (shot, crashed, rammed); back after npcRespawn
export function npcDown(k) {
  const npc = sim[k];
  if (!npc || !npc.alive) return;
  npc.alive = false;
  npc.respawnIn = CONFIG.npcRespawn;
  npc.hunt.firing = false;
}

// the nearest player; switch only if another one is clearly closer (npcSwitchMargin)
function chooseTarget(npc) {
  const h = npc.hunt;
  let best = null;
  let bestD = Infinity;
  let cur = null;
  let curD = Infinity;
  for (const c of candidates()) {
    const d = c.pos.distanceTo(npc.pos);
    if (c.id === h.targetId) { cur = c; curD = d; }
    if (d < bestD) { best = c; bestD = d; }
  }
  const pick = cur && bestD >= curD * (1 - CONFIG.npcSwitchMargin) ? cur : best;
  h.player = pick;
  h.targetId = pick ? pick.id : -1;
  // what flyHunter chases (it only chases an `alive` target)
  h.target = pick ? Object.assign(h.chase, { pos: pick.pos, vel: pick.vel }) : null;
}

const toT = new THREE.Vector3();
function decideWeapons(npc, dt) {
  const h = npc.hunt;
  const w = npc.skin.weapon;
  const T = h.player;
  h.firing = false;
  const ready = !!T && T.alive && state.mode === 'playing' && !state.matchOver && h.breakOff === 0;
  let dist = Infinity;
  let angle = Math.PI;
  if (T) {
    dist = toT.subVectors(T.pos, npc.pos).length();
    angle = h.dir.angleTo(toT);
  }
  if (w === 'gun' || w === 'twin') { // bursts, then a pause
    if (h.pause > 0) { h.pause -= dt; return; }
    if (ready && dist <= CONFIG.hunterGunRange && angle <= deg(CONFIG.hunterGunCone) && !blockedByBuilding(npc.pos, T.pos)) {
      h.firing = true;
      h.burst += dt;
      if (h.burst >= CONFIG.hunterBurst) { h.burst = 0; h.pause = CONFIG.hunterBurstPause; }
    }
  } else if (w === 'rocket') {
    h.rocketCd = Math.max(0, h.rocketCd - dt);
    if (ready && h.rocketCd === 0 && dist <= CONFIG.hunterRocketRange && angle <= deg(CONFIG.hunterRocketCone) &&
        !blockedByBuilding(npc.pos, T.pos)) {
      h.rocketCd = CONFIG.hunterRocketInterval * level.rocketEvery;
      npcLink.rocket(h.k, h.targetId);
    }
  } else if (w === 'laser') { // on / off cycles
    h.laserT -= dt;
    if (h.laserT <= 0) {
      h.laserOn = !h.laserOn;
      h.laserT = h.laserOn ? CONFIG.hunterLaserOn : CONFIG.hunterLaserOff;
    }
    h.firing = ready && h.laserOn && dist <= CONFIG.hunterLaserRange + 100 && angle <= deg(CONFIG.hunterLaserCone);
  }
}

function hostUpdate(dt, now) {
  hostTarget.vel.copy(forward).multiplyScalar(state.speed);
  const flying = state.mode === 'playing';
  for (const npc of sim) {
    const h = npc.hunt;
    if (!npc.alive) {
      h.firing = false;
      if (!flying) continue;
      npc.respawnIn -= dt;
      if (npc.respawnIn <= 0) {
        spawnHunter(npc, playerPositions());
        npc.root.visible = false;
        h.jump++;
        h.targetId = -1;
        h.lastHitBy = -1;
      }
      continue;
    }
    if (flying) {
      chooseTarget(npc);
      h.speed = npc.skin.cruise * speedFactor() * level.speed;
      h.turn = CONFIG.hunterTurnRate * level.turn;
      flyHunter(npc, dt); // (may crash: npcLink.crashed)
      npc.root.visible = false;
    }
    if (npc.alive) decideWeapons(npc, dt);
  }
  // send where they are (like the own plane, netRate per second), to everyone and to ourselves
  if (now - lastSend < 1000 / CONFIG.netRate - 4) return;
  lastSend = now;
  const buffer = packNpcs(sim.map((npc) => ({
    pos: npc.pos, quat: npc.root.quaternion, speed: npc.vel.length(), bank: npc.bank, jump: npc.hunt.jump,
    flags: (npc.alive ? 0 : NPC_FLAGS.EXPLODING) | (npc.alive && npc.hunt.firing ? NPC_FLAGS.FIRING : 0),
    target: npc.alive && npc.hunt.targetId >= 0 ? npc.hunt.targetId : NO_TARGET,
  })), now);
  receiveNpcBatch(buffer);
  for (const p of lobby.players) if (p.flying && p.id !== HOST_ID) sendFastToGuest(p.id, buffer);
}

// ============================================================================
// Everyone: the NPCs' shots (drawn here; only hits on the own plane count)
// ============================================================================
const muzzle = new THREE.Vector3();
const dir = new THREE.Vector3();
const aim = new THREE.Vector3();
const myVel = new THREE.Vector3();
const beamEnd = new THREE.Vector3();
const muzzleOf = (v, m, out) => out.copy(m).applyQuaternion(v.root.quaternion).add(v.pos);
const noseOf = (v, out) => out.set(0, 0, -1).applyQuaternion(v.root.quaternion);
const loudness = (v) => clamp(1 - v.pos.distanceTo(ship.position) / 900, 0.05, 1);

function showNpcFire(dt) {
  myVel.copy(forward).multiplyScalar(state.speed);
  for (const v of npcViews.values()) {
    const w = v.plane.weapon;
    const on = v.shown && !v.exploding && v.firing;
    const atMe = v.target === lobby.me;
    v.huntsMe = atMe && v.shown && !v.exploding; // (red edge arrows, hud.js)
    if (w === 'gun' || w === 'twin') {
      v.gunCd = Math.max(0, (v.gunCd ?? 0) - dt);
      if (!on || v.gunCd > 0) continue;
      v.gunCd = CONFIG.hunterGunInterval;
      const spread = Math.tan(deg(CONFIG.hunterGunSpread * level.spread));
      for (const m of v.plane.muzzles) {
        muzzleOf(v, m, muzzle);
        // at you: aimed with a lead, like in Survival; at someone else: straight ahead
        if (atMe) aim.copy(ship.position).addScaledVector(myVel, muzzle.distanceTo(ship.position) / CONFIG.hunterBulletSpeed);
        else aim.copy(muzzle).addScaledVector(noseOf(v, dir), 300);
        dir.subVectors(aim, muzzle).normalize();
        dir.x += (Math.random() - 0.5) * 2 * spread;
        dir.y += (Math.random() - 0.5) * 2 * spread;
        dir.z += (Math.random() - 0.5) * 2 * spread;
        fireBullet(muzzle, dir.normalize(), v.vel, v.id);
      }
      beep(240 + Math.random() * 40, 0.035, 'square', 0.025 * loudness(v), 'guns');
    } else if (w === 'laser') {
      if (on && !v.npcBeam) v.npcBeam = makeBeam();
      if (!v.npcBeam) continue;
      v.npcBeam.visible = on;
      if (!on) continue;
      muzzleOf(v, v.plane.muzzles[0], muzzle);
      noseOf(v, dir);
      v.npcBeam.position.copy(muzzle);
      v.npcBeam.quaternion.setFromUnitVectors(UP, dir);
      v.npcBeam.children.forEach((c) => { c.scale.y = CONFIG.hunterLaserRange; });
      // does it hit you? (your own game decides)
      beamEnd.copy(muzzle).addScaledVector(dir, CONFIG.hunterLaserRange);
      if (muzzle.distanceTo(ship.position) <= CONFIG.hunterLaserRange &&
          segmentPointDistance(muzzle, beamEnd, ship.position) < CONFIG.playerHitRadius + 1 &&
          !blockedByBuilding(v.pos, ship.position)) {
        hurtPlayer(CONFIG.hunterLaserDps * dt, true, v.id);
      }
    }
  }
  updateEnemyShots(dt);
}

// NPC k fired a rocket at player `to` (message from the host)
export function npcRocket(k, to) {
  const v = npcViews.get(k);
  if (!v || !v.shown || v.exploding || v.plane.weapon !== 'rocket') return;
  v.muzzleIndex = (v.muzzleIndex ?? 0) + 1;
  muzzleOf(v, v.plane.muzzles[v.muzzleIndex % v.plane.muzzles.length], muzzle);
  const target = to === lobby.me ? selfTarget : others.get(to) ?? null;
  launchRocket(muzzle, noseOf(v, dir), target, k);
  beep(300, 0.3, 'sawtooth', 0.08 * loudness(v), 'guns');
}

// per frame in a Dogfight. now: time of this frame in ms
export function updateMatchNpcs(dt, now) {
  if (lobby.role === 'host' && sim.length) hostUpdate(dt, now);
  showNpcFire(dt);
}
