// Survival mode: the NPC planes hunt the player. Hunter flight + obstacle avoidance,
// hunter weapons (guns, rockets, laser), the player's health and the speed levels.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { scene, clamp, damp, sparkTex, paint, openGroup } from './core.js';
import { state, forward, fillBoost, speedFactor } from './state.js';
import { beep } from './audio.js';
import { buildings, cityGrid, worldHalf, wallDistance, healthPackSpots, boostPackSpots } from './world.js';
import { ship, plane } from './planes.js';
import { triggerExplosion } from './effects.js';
import { npcs, destroyNpc, blockedByBuilding } from './npcs.js';
import { segmentPointDistance, selfTarget } from './weapons.js';

const deg = THREE.MathUtils.degToRad;
const UP = new THREE.Vector3(0, 1, 0);

// ============================================================================
// Obstacles: a coarse height map for looking ahead + an exact check for crashes
// ============================================================================
const CELL = 20; // m
const GRID = Math.ceil(CONFIG.worldSize / CELL);
const heightGrid = new Float32Array(GRID * GRID); // tallest building near each cell (padded)
{
  const pad = 15;
  const cell = (v) => clamp(Math.floor((v + worldHalf) / CELL), 0, GRID - 1);
  for (const b of buildings) {
    for (let j = cell(b.z - b.ez - pad); j <= cell(b.z + b.ez + pad); j++) {   // bounding box
      for (let i = cell(b.x - b.ex - pad); i <= cell(b.x + b.ex + pad); i++) {
        const k = j * GRID + i;
        if (b.height > heightGrid[k]) heightGrid[k] = b.height;
      }
    }
  }
}
function heightAt(x, z) {
  const i = Math.floor((x + worldHalf) / CELL);
  const j = Math.floor((z + worldHalf) / CELL);
  if (i < 0 || j < 0 || i >= GRID || j >= GRID) return 0;
  return heightGrid[j * GRID + i];
}

// is p inside the ground or a building?
function solidAt(p) {
  return p.y < 1 || cityGrid.pointHits(p.x, p.y, p.z);
}

const playerAlive = () => state.mode === 'playing' && state.exploding === 0;

// ============================================================================
// Speed levels: hunters get CONFIG.survivalSpeedStep faster every minute
// ============================================================================
export const survivalLevel = () => 1 + Math.floor(state.time / 60);
const hunterSpeed = (npc) =>
  npc.skin.cruise * speedFactor() * CONFIG.hunterSpeedFactor * (1 + CONFIG.survivalSpeedStep * (survivalLevel() - 1));

// ============================================================================
// Player health
// ============================================================================
// Dogfight: hits by NPC planes are not taken here but reported to the host (mpnpcs.js sets fn)
export const hurtHook = { fn: null };

// owner: number of the NPC that fired (Dogfight), -1 = unknown
function damagePlayer(amount, quiet = false, owner = -1) {
  if (!playerAlive() || state.invulnerable > 0) return;
  if (hurtHook.fn) { hurtHook.fn(amount, owner); return; }
  state.health = Math.max(0, state.health - amount);
  state.hurt = Math.min(1, Math.max(state.hurt, 0.45) + amount * 0.02);
  state.shake = Math.max(state.shake, 0.5);
  if (!quiet) beep(90, 0.12, 'sawtooth', 0.12);
}
export const hurtPlayer = damagePlayer; // (Dogfight NPC lasers, mpnpcs.js)

// ============================================================================
// Health packs — the only way to heal: one in each corner, slightly above the ground.
// Spinning green ring with a plus; picked up by flying into an invisible cube around it.
// ============================================================================
// Pack = spinning ring with a symbol + glow, built 8 m wide and scaled by healthPackScale.
const packRingGeo = new THREE.TorusGeometry(4, 0.45, 10, 40); // stands upright
function packModel(color, symbol) {
  const mat = new THREE.MeshBasicMaterial({ color, fog: false });
  const group = new THREE.Group();
  group.add(new THREE.Mesh(packRingGeo, mat));
  for (const m of symbol(mat)) group.add(m);
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: sparkTex, color, transparent: true, opacity: 0.55,
    blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
  }));
  glow.scale.setScalar(22);
  group.add(glow);
  group.scale.setScalar(CONFIG.healthPackScale);
  return group;
}
function makePack(spot, color, symbol) {
  const group = packModel(color, symbol);
  group.position.copy(spot);
  group.visible = false;
  openGroup.add(group);
  // on: in use in this flight (multiplayer extra boost packs only with enough players)
  return { pos: spot, group, active: false, respawnIn: 0, on: true };
}

function resetPackList(list, show) {
  for (const p of list) {
    p.active = show;
    p.respawnIn = 0;
    p.group.visible = show && p.on;
  }
}

// counts down used packs, spins active ones; true = this active pack is touched by the player
function packTouched(p, dt) {
  if (!p.active) {
    p.respawnIn -= dt;
    if (p.respawnIn <= 0) { p.active = true; p.group.visible = true; }
    return false;
  }
  p.group.rotation.y += dt * 1.8; // spin
  if (!playerAlive()) return false;
  const half = CONFIG.healthPackHitbox / 2;
  const s = ship.position;
  return Math.abs(s.x - p.pos.x) < half && Math.abs(s.y - p.pos.y) < half && Math.abs(s.z - p.pos.z) < half;
}

function usePack(p, respawn) {
  p.active = false;
  p.group.visible = false;
  p.respawnIn = respawn;
}

// Health packs (Survival only): green ring with a plus
const packBarGeo = new THREE.BoxGeometry(4.6, 1.3, 0.5);
export const healthPacks = healthPackSpots.map((spot) => makePack(spot, 0x3dff6e, (mat) => [
  new THREE.Mesh(packBarGeo, mat),                            // plus: horizontal bar
  new THREE.Mesh(packBarGeo, mat).rotateZ(Math.PI / 2),       // plus: vertical bar
]));

function resetPacks(show) {
  resetPackList(healthPacks, show);
}
export const showHealthPacks = resetPacks; // (Dogfight)

export const fullHealth = () => (state.dogfight ? CONFIG.dogfightHealth : CONFIG.survivalHealth);

// Dogfight: packs are shared. taken(kind, index) tells the others about an own pickup;
// setPack shows one the others took (back: s until it returns, 0 = there).
export const packHook = { taken: null };
export function setPack(kind, index, back) {
  const p = (kind === 'health' ? healthPacks : boostPacks)[index];
  if (!p) return;
  p.active = back <= 0;
  p.group.visible = p.active && p.on;
  p.respawnIn = back;
}

export function updateHealthPacks(dt) {
  healthPacks.forEach((p, i) => {
    if (!packTouched(p, dt) || state.health >= fullHealth()) return; // full health: leave it there
    state.health = fullHealth();
    state.heal = 1;
    state.pickups++;
    usePack(p, CONFIG.healthPackRespawn);
    if (packHook.taken) packHook.taken('health', i);
    [523, 659, 784, 1047].forEach((f, k) => setTimeout(() => beep(f, 0.15, 'triangle', 0.14), k * 70));
  });
}

// ============================================================================
// Boost packs (Open World + Survival): blue ring with a flame, fill the boost bar
// and end the empty-bar lockout. In the narrow streets (spots: world.js).
// ============================================================================
function flameShape(w, h) { // flame outline, base at y = -h/2, tip at +h/2
  const s = new THREE.Shape();
  const b = -h / 2;
  s.moveTo(0, b);
  s.bezierCurveTo(w * 0.62, b, w * 0.6, b + h * 0.42, w * 0.3, b + h * 0.62);
  s.bezierCurveTo(w * 0.12, b + h * 0.76, w * 0.12, b + h * 0.88, 0.04 * w, b + h);
  s.bezierCurveTo(-w * 0.28, b + h * 0.8, -w * 0.62, b + h * 0.55, -w * 0.55, b + h * 0.3);
  s.bezierCurveTo(-w * 0.5, b + h * 0.05, -w * 0.3, b, 0, b);
  return s;
}
const flameGeo = new THREE.ExtrudeGeometry(flameShape(4.4, 6), { depth: 0.5, bevelEnabled: false }).translate(0, 0, -0.25);
const flameCoreGeo = new THREE.ShapeGeometry(flameShape(2.2, 3.2)).translate(0, -1.3, 0);
const flameCoreMat = new THREE.MeshBasicMaterial({ color: 0xbfe8ff, fog: false, side: THREE.DoubleSide });
const boostSymbol = (mat) => [
  new THREE.Mesh(flameGeo, mat),
  new THREE.Mesh(flameCoreGeo, flameCoreMat).translateZ(0.3),  // light inner flame, front ...
  new THREE.Mesh(flameCoreGeo, flameCoreMat).translateZ(-0.3), // ... and back
];
export const boostPacks = boostPackSpots.map((spot) => makePack(spot, 0x2f8cff, boostSymbol));
// (Elimination Race: the packs along the track, elimination.js. Dispose its first child's material.)
export const boostPackModel = () => packModel(0x2f8cff, boostSymbol);
export const boostPackSound = () => [392, 523, 784, 1175].forEach((f, k) => setTimeout(() => beep(f, 0.12, 'sawtooth', 0.08), k * 50));

export function resetBoostPacks(show) {
  resetPackList(boostPacks, show);
  state.boostFlash = 0;
}

// how many boost packs are in use: the first boostPackCount, plus the multiplayer extras
// (2 per CONFIG.boostPackExtra player count reached)
let packsInUse = boostPacks.length;
export function setBoostPackCount(n) {
  if (n === packsInUse) return;
  packsInUse = n;
  boostPacks.forEach((p, i) => {
    p.on = i < n;
    p.group.visible = p.active && p.on;
  });
}

// per frame in Open World and Survival
export function updateBoostPacks(dt) {
  state.boostFlash = Math.max(0, state.boostFlash - dt * 1.5);
  boostPacks.forEach((p, i) => {
    if (!p.on || !packTouched(p, dt) || state.boost >= 1) return; // full bar: leave it there
    fillBoost();
    usePack(p, CONFIG.boostPackRespawn);
    if (packHook.taken) packHook.taken('boost', i);
    boostPackSound();
  });
}

// ============================================================================
// Enemy bullets — pooled tracer lines, like the player's
// ============================================================================
const MAX_BULLETS = 200;
const TRACER_LEN = 10;
const bullets = Array.from({ length: MAX_BULLETS }, () => ({
  active: false, life: 0, pos: new THREE.Vector3(), prev: new THREE.Vector3(), vel: new THREE.Vector3(), owner: -1,
}));
const bulletPositions = new Float32Array(MAX_BULLETS * 6);
const bulletGeo = new THREE.BufferGeometry();
bulletGeo.setAttribute('position', new THREE.BufferAttribute(bulletPositions, 3));
bulletGeo.setDrawRange(0, 0);
const bulletLines = new THREE.LineSegments(bulletGeo, new THREE.LineBasicMaterial({
  color: 0xff5a36, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
}));
bulletLines.frustumCulled = false;
scene.add(bulletLines);

// owner: the firing NPC's number (Dogfight), -1 in Survival
export function fireBullet(origin, dir, baseVel, owner = -1) {
  const b = bullets.find((x) => !x.active);
  if (!b) return;
  b.active = true;
  b.owner = owner;
  b.pos.copy(origin);
  b.prev.copy(origin);
  b.vel.copy(dir).multiplyScalar(CONFIG.hunterBulletSpeed).add(baseVel);
  b.life = (CONFIG.hunterGunRange * 1.4) / b.vel.length();
}

const tracerDir = new THREE.Vector3();
function updateBullets(dt) {
  let n = 0;
  for (const b of bullets) {
    if (!b.active) continue;
    b.life -= dt;
    b.prev.copy(b.pos);
    b.pos.addScaledVector(b.vel, dt);
    let dead = b.life <= 0;
    if (!dead && playerAlive() && segmentPointDistance(b.prev, b.pos, ship.position) < CONFIG.playerHitRadius) {
      damagePlayer(CONFIG.hunterGunDamage, false, b.owner);
      dead = true;
    }
    if (!dead && solidAt(b.pos)) dead = true;
    if (dead) { b.active = false; continue; }
    tracerDir.copy(b.vel).normalize();
    const o = n * 6;
    bulletPositions[o] = b.pos.x; bulletPositions[o + 1] = b.pos.y; bulletPositions[o + 2] = b.pos.z;
    bulletPositions[o + 3] = b.pos.x - tracerDir.x * TRACER_LEN;
    bulletPositions[o + 4] = b.pos.y - tracerDir.y * TRACER_LEN;
    bulletPositions[o + 5] = b.pos.z - tracerDir.z * TRACER_LEN;
    n++;
  }
  bulletGeo.setDrawRange(0, n * 2);
  bulletGeo.attributes.position.needsUpdate = true;
}

// ============================================================================
// Enemy rockets — home in on you, slower and less agile than you
// ============================================================================
const rocketGeo = new THREE.CylinderGeometry(0.2, 0.2, 1.8, 8).rotateX(Math.PI / 2); // along Z
const rocketMat = paint(0x3a3a40, 0.5, 0.4);
export const enemyRockets = Array.from({ length: 12 }, () => {
  const group = new THREE.Group();
  group.add(new THREE.Mesh(rocketGeo, rocketMat));
  const flame = new THREE.Sprite(new THREE.SpriteMaterial({
    map: sparkTex, color: 0xff3d1f, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
  }));
  flame.position.z = 1.1;
  flame.scale.setScalar(4);
  group.add(flame);
  group.visible = false;
  scene.add(group);
  return { group, active: false, pos: group.position, dir: new THREE.Vector3(), life: 0, speed: 0, target: null, owner: -1 };
});

// target: what it homes in on ({ pos, alive }): you (selfTarget), or in a Dogfight another
// player (only drawn there: it blows up when it reaches them; it still hits you if it meets you)
export function launchRocket(origin, dir, target = selfTarget, owner = -1) {
  const r = enemyRockets.find((x) => !x.active);
  if (!r) return;
  r.active = true;
  r.target = target;
  r.owner = owner;
  r.group.visible = true;
  r.pos.copy(origin);
  r.dir.copy(dir);
  r.life = CONFIG.hunterRocketLife;
  r.speed = plane().boost * speedFactor() * CONFIG.hunterRocketBoostFactor; // faster than your boost: dodge by turning
}

function removeRocket(r, explode) {
  if (explode) triggerExplosion(r.pos, r.dir.clone().multiplyScalar(50), 0.35);
  r.active = false;
  r.group.visible = false;
}

const rocketTo = new THREE.Vector3();
const rocketAxis = new THREE.Vector3();
const rocketLook = new THREE.Vector3();
// Hit check along the path: the rocket's move this frame, seen from the (also moving) player,
// so a fast rocket can't skip through the plane between two frames.
const shipLast = new THREE.Vector3();   // player position one frame ago
const relFrom = new THREE.Vector3();
const relTo = new THREE.Vector3();
const ORIGIN = new THREE.Vector3();
function updateRockets(dt) {
  if (shipLast.distanceToSquared(ship.position) > 200 * 200) shipLast.copy(ship.position); // teleport / first frame
  for (const r of enemyRockets) {
    if (!r.active) continue;
    r.life -= dt;
    if (r.life <= 0) { removeRocket(r, true); continue; }
    const t = r.target;
    if (t && t.alive) { // homing, limited by the turn rate
      rocketTo.subVectors(t.pos, r.pos).normalize();
      const angle = r.dir.angleTo(rocketTo);
      const maxTurn = CONFIG.hunterRocketTurnRate * dt;
      if (angle <= maxTurn) r.dir.copy(rocketTo);
      else {
        rocketAxis.crossVectors(r.dir, rocketTo);
        if (rocketAxis.lengthSq() > 1e-12) r.dir.applyAxisAngle(rocketAxis.normalize(), maxTurn).normalize();
      }
    }
    relFrom.subVectors(r.pos, shipLast);              // rocket relative to the player, before ...
    r.pos.addScaledVector(r.dir, r.speed * dt);
    relTo.subVectors(r.pos, ship.position);           // ... and after this frame's move
    r.group.lookAt(rocketLook.copy(r.pos).sub(r.dir)); // +Z backward
    if (playerAlive() && segmentPointDistance(relFrom, relTo, ORIGIN) < CONFIG.playerHitRadius + 1.5) {
      damagePlayer(CONFIG.hunterRocketDamage, false, r.owner);
      removeRocket(r, true);
    } else if (solidAt(r.pos) ||
        (t && t !== selfTarget && t.alive && r.pos.distanceTo(t.pos) < CONFIG.npcHitRadius + 1)) {
      removeRocket(r, true);
    }
  }
  shipLast.copy(ship.position);
}

// a rocket is chasing you (for the MISSILE warning)
export const missileIncoming = () => playerAlive() && enemyRockets.some(
  (r) => r.active && r.target === selfTarget && r.pos.distanceTo(ship.position) < CONFIG.edgeArrowRange,
);

// ============================================================================
// Hunter lasers (Halo hunters): a red beam, on/off cycles
// ============================================================================
const beamGeo = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true).translate(0, 0.5, 0); // base at 0, along +Y
const beamCoreMat = new THREE.MeshBasicMaterial({
  color: 0xffffff, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false,
});
const beamGlowMat = new THREE.MeshBasicMaterial({
  color: 0xff2a6d, transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false,
});
export function makeBeam() {
  const g = new THREE.Group();
  const core = new THREE.Mesh(beamGeo, beamCoreMat);
  core.scale.set(0.15, 1, 0.15);
  const glow = new THREE.Mesh(beamGeo, beamGlowMat);
  glow.scale.set(0.8, 1, 0.8);
  g.add(core, glow);
  g.visible = false;
  scene.add(g);
  return g;
}

// ============================================================================
// Hunters: spawn, fly, shoot
// ============================================================================
const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();
const toPlayer = new THREE.Vector3();
const desired = new THREE.Vector3();
const ahead = new THREE.Vector3();
const turnAxis = new THREE.Vector3();
const look = new THREE.Vector3();
const muzzle = new THREE.Vector3();
const aim = new THREE.Vector3();
const playerVel = new THREE.Vector3();

// a random point near the map edge, at least survivalSpawnMin from you (Dogfight: from every
// player in `away`), high enough
export function spawnHunter(npc, away = [ship.position]) {
  const edge = worldHalf - 300;
  for (let tries = 0; tries < 50; tries++) {
    const a = Math.random() * Math.PI * 2;
    // a point on the square near the border, in direction a
    const s = edge / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a)));
    npc.pos.set(Math.cos(a) * s, 0, Math.sin(a) * s);
    if (away.every((p) => Math.hypot(npc.pos.x - p.x, npc.pos.z - p.z) >= CONFIG.survivalSpawnMin)) break;
  }
  npc.pos.y = Math.max(heightAt(npc.pos.x, npc.pos.z) + 60, 150 + Math.random() * 150);
  const h = npc.hunt;
  h.dir.set(-npc.pos.x, 0, -npc.pos.z).normalize(); // toward the middle
  npc.alive = true;
  npc.health = CONFIG.npcHealth;
  npc.respawnIn = 0;
  npc.bank = 0;
  npc.spotted = false;
  npc.markTime = 0;
  npc.unseenTime = 0;
  npc.vel.set(0, 0, 0);
  npc.root.visible = true;
  npc.root.position.copy(npc.pos);
  npc.root.lookAt(look.copy(npc.pos).sub(h.dir));
  npc.model.rotation.z = 0;
  // stagger the weapons so they don't all fire in sync
  h.gunCd = Math.random() * 1.5;
  h.burst = 0;
  h.pause = 0;
  h.rocketCd = 2 + Math.random() * 4;
  h.laserOn = false;
  h.laserT = Math.random() * CONFIG.hunterLaserOff;
  h.muzzleIndex = 0;
  h.breakOff = 0;
  if (h.beam) h.beam.visible = false;
}

// all 8 NPC planes become hunters (called when Survival starts)
export function resetHunters() {
  clearHunterShots();
  resetPacks(true);
  state.health = CONFIG.survivalHealth;
  state.hurt = 0;
  state.heal = 0;
  for (const npc of npcs) {
    ensureHunt(npc);
    spawnHunter(npc);
  }
}

// hunter data of an NPC plane (made once). target / speed / turn: see flyHunter
export function ensureHunt(npc) {
  npc.hunt ??= { dir: new THREE.Vector3(), beam: npc.skin.weapon === 'laser' ? makeBeam() : null };
  return npc.hunt;
}

// hide all enemy shots and the health packs (start / back to the menu)
export function clearHunterShots() {
  resetPacks(false);
  clearEnemyShots();
}

// hide all enemy bullets, rockets and hunter laser beams
export function clearEnemyShots() {
  bullets.forEach((b) => { b.active = false; });
  bulletGeo.setDrawRange(0, 0);
  enemyRockets.forEach((r) => removeRocket(r, false));
  for (const npc of npcs) if (npc.hunt && npc.hunt.beam) npc.hunt.beam.visible = false;
}

// Fly one hunter for dt. It chases h.target ({ pos, vel, alive }; null = none: circle around)
// at h.speed (m/s), turning at most h.turn (rad/s). Flying into something: h.crashed(npc), else
// it counts as your kill (Survival).
export function flyHunter(npc, dt) {
  const h = npc.hunt;
  const speed = h.speed;
  let rate = h.turn;
  const T = h.target;

  h.breakOff = Math.max(0, h.breakOff - dt);
  if (T && T.alive) {
    const dist = toPlayer.subVectors(T.pos, npc.pos).length();
    if (dist < CONFIG.hunterBreakOff && h.breakOff === 0) h.breakOff = CONFIG.hunterBreakOffTime;
    if (h.breakOff > 0) {
      // attack run over: pull away from the target (mostly sideways/level), then come around again
      desired.subVectors(npc.pos, T.pos);
      desired.y *= 0.3;
      desired.normalize();
      if (h.breakOff > CONFIG.hunterBreakOffTime - 0.8) rate = CONFIG.hunterAvoidTurnRate; // sharp break
    } else {
      // chase: aim a little ahead of where the target is going
      const lead = Math.min(dist / speed, 2) * 0.5;
      desired.copy(T.pos).addScaledVector(T.vel, lead).sub(npc.pos).normalize();
    }
  } else {
    // you're gone: circle around
    desired.set(h.dir.x, 0, h.dir.z).normalize().applyAxisAngle(UP, 0.6);
  }

  // look ahead along the current heading: buildings / ground -> pull up hard
  let danger = npc.pos.y < heightAt(npc.pos.x, npc.pos.z) + CONFIG.hunterClearance * 0.5;
  for (let k = 1; k <= 4 && !danger; k++) {
    ahead.copy(npc.pos).addScaledVector(h.dir, speed * CONFIG.hunterLookAhead * (k / 4));
    if (ahead.y < heightAt(ahead.x, ahead.z) + CONFIG.hunterClearance) danger = true;
  }
  if (danger) {
    desired.set(h.dir.x, 0, h.dir.z);
    if (desired.lengthSq() < 1e-6) desired.set(0, 0, 1);
    desired.normalize();
    desired.y = 1; // 45° climb
    desired.normalize();
    rate = CONFIG.hunterAvoidTurnRate;
  }
  // border walls + ceiling
  ahead.copy(npc.pos).addScaledVector(h.dir, speed * CONFIG.hunterLookAhead);
  if (wallDistance(ahead) < 150) {
    desired.lerp(tmpA.set(-npc.pos.x, 0, -npc.pos.z).normalize(), 0.85).normalize();
    rate = CONFIG.hunterAvoidTurnRate;
  }
  if (ahead.y > CONFIG.worldCeiling - 40) {
    desired.y = Math.min(desired.y, -0.5);
    desired.normalize();
    rate = CONFIG.hunterAvoidTurnRate;
  }

  // turn toward desired, limited by the turn rate
  const headingBefore = Math.atan2(h.dir.x, h.dir.z);
  const angle = h.dir.angleTo(desired);
  const maxTurn = rate * dt;
  if (angle <= maxTurn) {
    h.dir.copy(desired);
  } else {
    turnAxis.crossVectors(h.dir, desired);
    if (turnAxis.lengthSq() < 1e-12) turnAxis.copy(UP); // exactly opposite: turn sideways
    h.dir.applyAxisAngle(turnAxis.normalize(), maxTurn).normalize();
  }
  npc.pos.addScaledVector(h.dir, speed * dt);
  npc.vel.copy(h.dir).multiplyScalar(speed);

  // bank into turns
  if (dt > 0) {
    let dh = Math.atan2(h.dir.x, h.dir.z) - headingBefore;
    dh = Math.atan2(Math.sin(dh), Math.cos(dh));
    npc.bank += (clamp((dh / dt) * CONFIG.bankAmount, -0.9, 0.9) - npc.bank) * damp(3, dt);
  }
  npc.root.position.copy(npc.pos);
  npc.root.lookAt(look.copy(npc.pos).sub(h.dir)); // +Z backward = nose (-Z) forward
  npc.model.rotation.z = npc.bank;

  // flew into a building / the ground / the border: counts as your kill (Dogfight: h.crashed)
  if (state.mode === 'playing' &&
      (solidAt(npc.pos) || wallDistance(npc.pos) < 1 || npc.pos.y > CONFIG.worldCeiling - 1)) {
    if (h.crashed) h.crashed(npc);
    else destroyNpc(npc);
  }
}

const muzzleToWorld = (npc, m, out) => out.copy(m).applyQuaternion(npc.root.quaternion).add(npc.pos);

function hunterWeapons(npc, dt) {
  const h = npc.hunt;
  const w = npc.skin.weapon;
  const dist = toPlayer.subVectors(ship.position, npc.pos).length();
  const angle = h.dir.angleTo(toPlayer);
  const loud = clamp(1 - dist / 900, 0.1, 1); // enemy sounds fade with distance

  if (h.breakOff > 0) { if (h.beam) h.beam.visible = false; return; } // no shooting while breaking off
  if (w === 'gun' || w === 'twin') {
    h.gunCd = Math.max(0, h.gunCd - dt);
    if (h.pause > 0) { h.pause -= dt; return; }
    if (h.gunCd > 0 || dist > CONFIG.hunterGunRange || angle > deg(CONFIG.hunterGunCone)) return;
    if (blockedByBuilding(npc.pos, ship.position)) return;
    h.gunCd = CONFIG.hunterGunInterval;
    playerVel.copy(forward).multiplyScalar(state.speed);
    const spread = Math.tan(deg(CONFIG.hunterGunSpread));
    for (const m of npc.skin.muzzles) {
      muzzleToWorld(npc, m, muzzle);
      // lead the target, then add random spread
      aim.copy(ship.position).addScaledVector(playerVel, muzzle.distanceTo(ship.position) / CONFIG.hunterBulletSpeed);
      tmpB.subVectors(aim, muzzle).normalize();
      tmpB.x += (Math.random() - 0.5) * 2 * spread;
      tmpB.y += (Math.random() - 0.5) * 2 * spread;
      tmpB.z += (Math.random() - 0.5) * 2 * spread;
      fireBullet(muzzle, tmpB.normalize(), npc.vel);
    }
    beep(240 + Math.random() * 40, 0.035, 'square', 0.025 * loud, 'guns');
    h.burst += CONFIG.hunterGunInterval;
    if (h.burst >= CONFIG.hunterBurst) { h.burst = 0; h.pause = CONFIG.hunterBurstPause; }
  } else if (w === 'rocket') {
    h.rocketCd = Math.max(0, h.rocketCd - dt);
    if (h.rocketCd > 0 || dist > CONFIG.hunterRocketRange || angle > deg(CONFIG.hunterRocketCone)) return;
    if (blockedByBuilding(npc.pos, ship.position)) return;
    h.rocketCd = CONFIG.hunterRocketInterval;
    const m = npc.skin.muzzles[h.muzzleIndex++ % npc.skin.muzzles.length];
    launchRocket(muzzleToWorld(npc, m, muzzle), h.dir);
    beep(300, 0.3, 'sawtooth', 0.08 * loud, 'guns');
  } else if (w === 'laser') {
    h.laserT -= dt;
    if (h.laserT <= 0) {
      h.laserOn = !h.laserOn;
      h.laserT = h.laserOn ? CONFIG.hunterLaserOn : CONFIG.hunterLaserOff;
    }
    const firing = h.laserOn && dist <= CONFIG.hunterLaserRange + 100 && angle <= deg(CONFIG.hunterLaserCone);
    h.beam.visible = firing;
    if (!firing) return;
    muzzleToWorld(npc, npc.skin.muzzles[0], muzzle);
    h.beam.position.copy(muzzle);
    h.beam.quaternion.setFromUnitVectors(UP, h.dir);
    h.beam.scale.set(1, 1, 1);
    h.beam.children.forEach((c) => { c.scale.y = CONFIG.hunterLaserRange; });
    // hit: you are within range, close to the beam line, and no building in between
    tmpA.copy(muzzle).addScaledVector(h.dir, CONFIG.hunterLaserRange);
    if (dist <= CONFIG.hunterLaserRange &&
        segmentPointDistance(muzzle, tmpA, ship.position) < CONFIG.playerHitRadius + 1 &&
        !blockedByBuilding(npc.pos, ship.position)) {
      damagePlayer(CONFIG.hunterLaserDps * dt, true);
    }
  }
}

// Survival: the hunters chase you
const me = { pos: ship.position, vel: new THREE.Vector3(), get alive() { return playerAlive(); } };

// per frame in Survival
export function updateHunters(dt) {
  const flying = state.mode === 'playing' || state.mode === 'over';

  // no healing over time: only health packs. Red (hit) and green (healed) flashes fade.
  updateHealthPacks(dt);
  state.hurt = Math.max(0, state.hurt - dt * 1.5);
  state.heal = Math.max(0, state.heal - dt * 1.2);

  me.vel.copy(forward).multiplyScalar(state.speed);
  for (const npc of npcs) {
    const h = npc.hunt;
    if (!npc.alive) {
      if (h.beam) h.beam.visible = false;
      npc.respawnIn -= dt;
      if (npc.respawnIn <= 0 && flying) spawnHunter(npc);
      continue;
    }
    h.target = me;
    h.speed = hunterSpeed(npc);
    h.turn = CONFIG.hunterTurnRate;
    h.crashed = null;
    if (flying) flyHunter(npc, dt);
    if (npc.alive && playerAlive()) hunterWeapons(npc, dt);
    else if (h.beam) h.beam.visible = false;
  }
  updateEnemyShots(dt);
}

// enemy bullets + rockets fly (and hit you), MISSILE warning beeps (Survival + Dogfight NPCs)
let missileBeepIn = 0;
export function updateEnemyShots(dt) {
  updateBullets(dt);
  updateRockets(dt);
  missileBeepIn -= dt;
  if (missileIncoming() && missileBeepIn <= 0) {
    beep(1400, 0.08, 'square', 0.06);
    missileBeepIn = 0.45;
  }
}
