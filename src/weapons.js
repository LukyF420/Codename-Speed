// Machine guns, rockets with lock-on, laser.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { scene, camera, clamp, damp, sparkTex, paint, V } from './core.js';
import { state, keys, pointer, forward, hitMarker } from './state.js';
import { beep, setLaserSound } from './audio.js';
import { raceGrid, cityGrid } from './world.js';
import { ship, plane } from './planes.js';
import { triggerExplosion } from './effects.js';
import { npcs, damageNpc, blockedByBuilding } from './npcs.js';

// ============================================================================
// Weapons — hold F. Machine gun / double machine gun / rockets / laser by plane.
// ============================================================================
export const weapon = {
  cooldown: 0, muzzleIndex: 0, volleys: 0,
  heat: 0, overheated: false, laserOnTarget: false,
  lockTarget: null, lockTime: 0, locked: false,
  assistTarget: null, // aim assist: the target the crosshair is on (guns + laser)
};
export const aimPoint = new THREE.Vector3();   // where the guns converge = crosshair position
const muzzleWorld = new THREE.Vector3();
const shotDir = new THREE.Vector3();

const obstaclesNow = () => (state.world === 'race' ? raceGrid : cityGrid); // lookup grid

// is p inside the ground, a pillar or a building?
function pointBlocked(p) {
  return p.y < 0 || obstaclesNow().pointHits(p.x, p.y, p.z);
}

// shortest distance from point c to the segment a-b
export function segmentPointDistance(a, b, c) {
  const abx = b.x - a.x, aby = b.y - a.y, abz = b.z - a.z;
  const len2 = abx * abx + aby * aby + abz * abz;
  const t = len2 > 0 ? clamp(((c.x - a.x) * abx + (c.y - a.y) * aby + (c.z - a.z) * abz) / len2, 0, 1) : 0;
  const dx = a.x + abx * t - c.x, dy = a.y + aby * t - c.y, dz = a.z + abz * t - c.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

function muzzleToWorld(m, out) {
  return out.copy(m).applyQuaternion(ship.quaternion).add(ship.position);
}

// --- bullets: pooled, drawn as glowing tracer lines ---
const MAX_BULLETS = 300;
const TRACER_LEN = 14;
const bullets = Array.from({ length: MAX_BULLETS }, () => ({
  active: false, life: 0, pos: new THREE.Vector3(), prev: new THREE.Vector3(),
  vel: new THREE.Vector3(), color: new THREE.Color(),
}));
const bulletPositions = new Float32Array(MAX_BULLETS * 6);
const bulletColors = new Float32Array(MAX_BULLETS * 6);
const bulletGeo = new THREE.BufferGeometry();
bulletGeo.setAttribute('position', new THREE.BufferAttribute(bulletPositions, 3));
bulletGeo.setAttribute('color', new THREE.BufferAttribute(bulletColors, 3));
bulletGeo.setDrawRange(0, 0);
const bulletLines = new THREE.LineSegments(bulletGeo, new THREE.LineBasicMaterial({
  vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
}));
bulletLines.frustumCulled = false;
scene.add(bulletLines);

function fireBullet(origin, dir, color) {
  const b = bullets.find((x) => !x.active);
  if (!b) return;
  b.active = true;
  b.life = CONFIG.bulletLife;
  b.pos.copy(origin);
  b.prev.copy(origin);
  b.vel.copy(dir).multiplyScalar(CONFIG.bulletSpeed).addScaledVector(forward, state.speed);
  b.color.setHex(color);
}

function updateBullets(dt) {
  let n = 0;
  for (const b of bullets) {
    if (!b.active) continue;
    b.life -= dt;
    b.prev.copy(b.pos);
    b.pos.addScaledVector(b.vel, dt);
    let dead = b.life <= 0;
    if (!dead && state.world === 'open') {
      for (const npc of npcs) {
        if (npc.alive && segmentPointDistance(b.prev, b.pos, npc.pos) < CONFIG.npcHitRadius) {
          damageNpc(npc, CONFIG.bulletDamage);
          dead = true;
          break;
        }
      }
    }
    if (!dead && pointBlocked(b.pos)) dead = true;
    if (dead) { b.active = false; continue; }
    // tracer line from the bullet back along its flight direction
    shotDir.copy(b.vel).normalize();
    const o = n * 6;
    bulletPositions[o] = b.pos.x; bulletPositions[o + 1] = b.pos.y; bulletPositions[o + 2] = b.pos.z;
    bulletPositions[o + 3] = b.pos.x - shotDir.x * TRACER_LEN;
    bulletPositions[o + 4] = b.pos.y - shotDir.y * TRACER_LEN;
    bulletPositions[o + 5] = b.pos.z - shotDir.z * TRACER_LEN;
    bulletColors[o] = bulletColors[o + 3] = b.color.r;
    bulletColors[o + 1] = bulletColors[o + 4] = b.color.g;
    bulletColors[o + 2] = bulletColors[o + 5] = b.color.b;
    n++;
  }
  bulletGeo.setDrawRange(0, n * 2);
  bulletGeo.attributes.position.needsUpdate = true;
  bulletGeo.attributes.color.needsUpdate = true;
}

// --- rockets: pooled meshes with a flame glow; home in on a locked target ---
const MAX_ROCKETS = 8;
const rocketGeo = new THREE.CylinderGeometry(0.15, 0.15, 1.6, 8).rotateX(Math.PI / 2); // along Z
const rocketMat = paint(0xe8e8e8, 0.5, 0.4);
const rockets = Array.from({ length: MAX_ROCKETS }, () => {
  const group = new THREE.Group();
  const body = new THREE.Mesh(rocketGeo, rocketMat);
  group.add(body);
  const flame = new THREE.Sprite(new THREE.SpriteMaterial({
    map: sparkTex, color: 0xff9a3a, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
  }));
  flame.position.z = 1.0; // tail (+Z = back)
  flame.scale.setScalar(3);
  group.add(flame);
  group.visible = false;
  scene.add(group);
  return { group, body, flame, active: false, pos: group.position, prev: new THREE.Vector3(), dir: new THREE.Vector3(), speed: 0, life: 0, target: null };
});

// fx: the plane's weapon effect colors (gold planes: gold rocket + flame)
function launchRocket(origin, dir, target, fx) {
  const r = rockets.find((x) => !x.active);
  if (!r) return;
  r.body.material = fx.rocketMat || rocketMat;
  r.flame.material.color.setHex(fx.flame);
  r.active = true;
  r.group.visible = true;
  r.pos.copy(origin);
  r.prev.copy(origin);
  r.dir.copy(dir);
  r.speed = CONFIG.rocketSpeed + state.speed * 0.5;
  r.life = CONFIG.rocketLife;
  r.target = target;
}

function removeRocket(r, explode) {
  if (explode) triggerExplosion(r.pos, V(0, 0, 0), 0.35);
  r.active = false;
  r.group.visible = false;
  r.target = null;
}

const rocketAxis = new THREE.Vector3();
const rocketLook = new THREE.Vector3();
function updateRockets(dt) {
  for (const r of rockets) {
    if (!r.active) continue;
    r.life -= dt;
    if (r.life <= 0) { removeRocket(r, true); continue; }
    // homing: turn toward the target, limited by the turn rate
    if (r.target && r.target.alive) {
      shotDir.subVectors(r.target.pos, r.pos).normalize();
      const angle = r.dir.angleTo(shotDir);
      const maxTurn = CONFIG.rocketTurnRate * dt;
      if (angle <= maxTurn) {
        r.dir.copy(shotDir);
      } else {
        rocketAxis.crossVectors(r.dir, shotDir);
        if (rocketAxis.lengthSq() > 1e-12) r.dir.applyAxisAngle(rocketAxis.normalize(), maxTurn).normalize();
      }
    }
    r.prev.copy(r.pos);
    r.pos.addScaledVector(r.dir, r.speed * dt);
    r.group.lookAt(rocketLook.copy(r.pos).sub(r.dir)); // +Z backward
    let done = false;
    if (state.world === 'open') {
      for (const npc of npcs) {
        if (npc.alive && segmentPointDistance(r.prev, r.pos, npc.pos) < CONFIG.npcHitRadius + 1) {
          damageNpc(npc, CONFIG.rocketDamage);
          done = true;
          break;
        }
      }
    }
    if (done || pointBlocked(r.pos)) removeRocket(r, true);
  }
}

// Stingray lock-on: a target within lockRange that stays inside the lock cone for lockTime.
// Once locked, the cone is twice as wide so the lock doesn't drop at the slightest wobble.
function updateLock(dt) {
  const cone = THREE.MathUtils.degToRad(CONFIG.lockConeDeg);
  let best = null;
  let bestAngle = Infinity;
  if (state.world === 'open') {
    for (const npc of npcs) {
      if (!npc.alive) continue;
      shotDir.subVectors(npc.pos, ship.position);
      if (shotDir.length() > CONFIG.lockRange) continue;
      const angle = forward.angleTo(shotDir);
      const limit = npc === weapon.lockTarget && weapon.locked ? cone * 2 : cone;
      if (angle <= limit && angle < bestAngle) { best = npc; bestAngle = angle; }
    }
  }
  if (best && best === weapon.lockTarget) {
    weapon.lockTime += dt;
  } else {
    weapon.lockTarget = best;
    weapon.lockTime = 0;
  }
  const wasLocked = weapon.locked;
  weapon.locked = !!best && weapon.lockTime >= CONFIG.lockTime;
  if (weapon.locked && !wasLocked) beep(1800, 0.15, 'square', 0.06);
}

function resetLock() {
  weapon.lockTarget = null;
  weapon.lockTime = 0;
  weapon.locked = false;
}

// --- laser: instant hit along the aim direction, limited range, overheats ---
const beamGeo = new THREE.CylinderGeometry(1, 1, 1, 10, 1, true).translate(0, 0.5, 0); // base at 0, along +Y
const laserGroup = new THREE.Group();
const laserCore = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({
  color: 0xffffff, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false,
}));
const laserGlow = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({
  color: 0x9b7bff, transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false,
}));
const laserHaze = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({ // wide soft outer glow
  color: 0x7b5cff, transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false,
}));
laserGroup.add(laserCore, laserGlow, laserHaze);
laserGroup.visible = false;
scene.add(laserGroup);
const laserImpact = new THREE.Sprite(new THREE.SpriteMaterial({
  map: sparkTex, color: 0xc8b4ff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
}));
laserImpact.visible = false;
scene.add(laserImpact);
const laserFlash = new THREE.Sprite(new THREE.SpriteMaterial({ // flickering flash at the nose
  map: sparkTex, color: 0xe2d6ff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
}));
laserFlash.visible = false;
scene.add(laserFlash);
const Y_AXIS = new THREE.Vector3(0, 1, 0);


// first thing the laser hits within maxDist: { dist, npc, hit }
function laserCast(origin, dir, maxDist) {
  let best = maxDist;
  let hitNpc = null;
  let hit = false;
  if (dir.y < 0) { // ground
    const t = -origin.y / dir.y;
    if (t < best) { best = t; hit = true; }
  }
  const t = obstaclesNow().rayHit(origin, dir, best);
  if (t !== null && t < best) { best = t; hit = true; }
  if (state.world === 'open') {
    const r = CONFIG.npcHitRadius + CONFIG.laserBeamRadius; // the beam has a little width
    const r2 = r * r;
    for (const npc of npcs) { // ray vs. sphere
      if (!npc.alive) continue;
      shotDir.subVectors(npc.pos, origin);
      const tc = shotDir.dot(dir);
      if (tc < 0) continue;
      const d2 = shotDir.lengthSq() - tc * tc;
      if (d2 > r2) continue;
      const t = tc - Math.sqrt(r2 - d2);
      if (t >= 0 && t < best) { best = t; hitNpc = npc; hit = true; }
    }
  }
  return { dist: best, npc: hitNpc, hit };
}

// --- aim assist (guns + laser): the crosshair slides onto a target inside the assist zone ---
// The aim point is kept in the ship's own space, so it doesn't lag behind at high speed.
const DEFAULT_AIM = new THREE.Vector3(0, 0, -CONFIG.gunConverge);
const aimLocal = DEFAULT_AIM.clone(); // smoothed
const aimWant = new THREE.Vector3();
const zoneCenter = new THREE.Vector3();
const assistV = new THREE.Vector3();
const shipInverse = new THREE.Quaternion();

// best target inside the zone (around the normal crosshair position), within reach, not behind a building
function findAssistTarget(range) {
  if (state.world !== 'open' || state.exploding > 0 || (state.mode !== 'playing' && state.mode !== 'finished')) return null;
  camera.updateMatrixWorld();
  zoneCenter.copy(ship.position).addScaledVector(forward, CONFIG.gunConverge).project(camera);
  let best = null;
  let bestScore = Infinity;
  for (const npc of npcs) {
    if (!npc.alive || npc.pos.distanceTo(ship.position) > range) continue;
    assistV.copy(npc.pos).project(camera);
    if (assistV.z >= 1) continue; // behind the camera
    // zone size in normalized screen coordinates (the whole screen is 2 wide)
    const dx = (assistV.x - zoneCenter.x) / CONFIG.aimAssistWidth;
    const dy = (assistV.y - zoneCenter.y) / CONFIG.aimAssistHeight;
    if (Math.abs(dx) > 1 || Math.abs(dy) > 1) continue;
    if (blockedByBuilding(ship.position, npc.pos)) continue;
    // closest to the middle wins; the current target is preferred, so the crosshair doesn't jump
    const score = Math.hypot(dx, dy) - (npc === weapon.assistTarget ? 0.5 : 0);
    if (score < bestScore) { best = npc; bestScore = score; }
  }
  return best;
}

function updateAim(p, dt) {
  aimWant.copy(DEFAULT_AIM);
  weapon.assistTarget = null;
  if (p.weapon !== 'rocket') {
    const laser = p.weapon === 'laser';
    const target = findAssistTarget(laser ? CONFIG.laserRange : CONFIG.aimAssistGunRange);
    if (target) {
      weapon.assistTarget = target;
      aimWant.copy(target.pos);
      if (!laser) { // guns: lead the target (bullet travel time)
        const t = target.pos.distanceTo(ship.position) / (CONFIG.bulletSpeed + state.speed);
        aimWant.addScaledVector(target.vel, t);
      }
      shipInverse.copy(ship.quaternion).invert();
      aimWant.sub(ship.position).applyQuaternion(shipInverse);
    }
  }
  aimLocal.lerp(aimWant, damp(CONFIG.aimAssistSnap, dt));
  aimPoint.copy(aimLocal).applyQuaternion(ship.quaternion).add(ship.position);
}

const laserDir = new THREE.Vector3();

// --- the per-frame weapon update ---
export function updateWeapons(dt) {
  const p = plane();
  const canFire = (state.mode === 'playing' || state.mode === 'finished') && state.exploding === 0;
  const trigger = canFire && (keys.has('KeyF') || pointer.fire);
  forward.set(0, 0, -1).applyQuaternion(ship.quaternion);
  updateAim(p, dt); // sets aimPoint (crosshair): straight ahead, or on the assist target
  weapon.cooldown = Math.max(0, weapon.cooldown - dt);

  if (p.weapon === 'gun' || p.weapon === 'twin') {
    if (trigger && weapon.cooldown === 0) {
      weapon.cooldown = p.weapon === 'gun' ? CONFIG.gunInterval : CONFIG.twinInterval;
      // gold planes: every other volley is white-gold, so the stream sparkles
      const color = p.fx.tracer2 && weapon.volleys++ % 2 ? p.fx.tracer2 : p.tracer;
      for (const m of p.muzzles) {
        muzzleToWorld(m, muzzleWorld);
        // every gun aims at the convergence point (the Twin's two guns meet there)
        fireBullet(muzzleWorld, shotDir.subVectors(aimPoint, muzzleWorld).normalize(), color);
      }
      beep(170 + Math.random() * 40, 0.05, 'square', 0.035);
    }
  }

  if (p.weapon === 'rocket' && canFire) {
    updateLock(dt);
    if (trigger && weapon.cooldown === 0) {
      weapon.cooldown = CONFIG.rocketCooldown;
      const m = p.muzzles[weapon.muzzleIndex++ % p.muzzles.length];
      launchRocket(muzzleToWorld(m, muzzleWorld), forward, weapon.locked ? weapon.lockTarget : null, p.fx);
      beep(320, 0.25, 'sawtooth', 0.08);
    }
  } else {
    resetLock();
  }

  // laser: heat up while firing, cool down otherwise; overheated = locked out until cooled to 0
  const laserOn = p.weapon === 'laser' && trigger && !weapon.overheated;
  if (laserOn) {
    weapon.heat += dt / CONFIG.laserHeatTime;
    if (weapon.heat >= 1) {
      weapon.heat = 1;
      weapon.overheated = true;
      beep(140, 0.4, 'square', 0.08);
    }
  } else {
    weapon.heat -= dt / CONFIG.laserCoolTime;
    if (weapon.heat <= 0) {
      weapon.heat = 0;
      weapon.overheated = false;
    }
  }
  weapon.laserOnTarget = false;
  if (p.weapon === 'laser' && state.exploding === 0 && state.mode !== 'ready') {
    muzzleToWorld(p.muzzles[0], muzzleWorld);
    laserDir.subVectors(aimPoint, muzzleWorld).normalize(); // = forward, unless aim assist is on a target
    const res = laserCast(muzzleWorld, laserDir, CONFIG.laserRange);
    weapon.laserOnTarget = !!res.npc;
    if (laserOn) {
      if (res.npc) damageNpc(res.npc, CONFIG.laserDps * dt, true);
      laserGroup.position.copy(muzzleWorld);
      laserGroup.quaternion.setFromUnitVectors(Y_AXIS, laserDir);
      laserGlow.material.color.setHex(p.fx.glow); // violet, or molten gold for the Gold Halo
      laserHaze.material.color.setHex(p.fx.haze);
      laserFlash.material.color.setHex(p.fx.flash);
      laserImpact.material.color.setHex(p.fx.impact);
      const flicker = 0.85 + Math.random() * 0.3;
      laserCore.scale.set(0.2 * flicker, res.dist, 0.2 * flicker);
      laserGlow.scale.set(1.1 * flicker, res.dist, 1.1 * flicker);
      laserHaze.scale.set(2.4 * flicker, res.dist, 2.4 * flicker);
      laserFlash.position.copy(muzzleWorld);
      laserFlash.scale.setScalar(6 + Math.random() * 4);
      laserImpact.visible = res.hit;
      if (res.hit) {
        laserImpact.position.copy(muzzleWorld).addScaledVector(laserDir, res.dist);
        laserImpact.scale.setScalar(5 + Math.random() * 3);
      }
    }
  }
  laserGroup.visible = laserOn && state.exploding === 0;
  laserFlash.visible = laserGroup.visible;
  if (!laserGroup.visible) laserImpact.visible = false;
  setLaserSound(laserGroup.visible);

  updateBullets(dt);
  updateRockets(dt);
}

export function resetWeapons() {
  bullets.forEach((b) => { b.active = false; });
  bulletGeo.setDrawRange(0, 0);
  rockets.forEach((r) => removeRocket(r, false));
  weapon.cooldown = 0;
  weapon.assistTarget = null;
  aimLocal.copy(DEFAULT_AIM);
  weapon.heat = 0;
  weapon.overheated = false;
  resetLock();
  laserGroup.visible = false;
  laserImpact.visible = false;
  laserFlash.visible = false;
  setLaserSound(false);
  hitMarker.t = 0;
  hitMarker.kill = 0;
}
