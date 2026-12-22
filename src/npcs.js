// NPC planes in the open world: paths, movement, view markers, damage.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { camera, mulberry32, clamp, damp, openGroup, V } from './core.js';
import { state, hitMarker, fillBoost, speedFactor } from './state.js';
import { beep } from './audio.js';
import { cityGrid } from './world.js';
import { SKINS } from './planes.js';
import { triggerExplosion } from './effects.js';

// ============================================================================
// NPC planes — open world only, harmless. Each loops along a fixed path that
// fits its plane: Arrow between buildings, Twin over rooftops, Stingray very
// high, Halo around the whole map.
// ============================================================================
const npcEngineMat = new THREE.MeshBasicMaterial({ color: 0xff8a2a });
const NPC_STEP = 10; // meters between path samples
export const npcs = [];

// closed smooth curve through pts -> evenly spaced samples
function samplePath(pts) {
  const curve = new THREE.CatmullRomCurve3(pts, true, 'centripetal');
  curve.arcLengthDivisions = pts.length * 50; // accurate spacing on long loops
  const length = curve.getLength();
  const n = Math.max(8, Math.round(length / NPC_STEP));
  // a closed curve's last spaced point equals the first: drop it
  return { samples: curve.getSpacedPoints(n).slice(0, n), step: length / n };
}

// Raise path samples so they clear every building within `radius` (horizontally)
// by at least `clearance`. Max-filter, then average along the loop: the path
// climbs early and smoothly, and the average can never drop below what a point needs.
function fitAltitude(samples, radius, clearance) {
  const n = samples.length;
  const need = samples.map((p) => {
    return cityGrid.maxTopNear(p.x, p.z, radius) + clearance; // 0 = only ground
  });
  const W = Math.round(150 / NPC_STEP); // max-filter half window
  const A = Math.round(100 / NPC_STEP); // average half window (must be <= W)
  const maxed = need.map((_, i) => {
    let m = 0;
    for (let k = -W; k <= W; k++) m = Math.max(m, need[(i + k + n) % n]);
    return m;
  });
  samples.forEach((p, i) => {
    let s = 0;
    for (let k = -A; k <= A; k++) s += maxed[(i + k + n) % n];
    p.y = Math.max(p.y, s / (2 * A + 1));
  });
}

// --- path shapes ---

// rectangle along avenues; extra points 70 m before/after each corner keep the turns tight
function rectPath(x0, x1, z0, z1, y) {
  const c = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
  const pts = [];
  for (let i = 0; i < 4; i++) {
    const [ax, az] = c[(i + 3) % 4];
    const [bx, bz] = c[i];
    const [cx, cz] = c[(i + 1) % 4];
    const inLen = Math.hypot(bx - ax, bz - az);
    const outLen = Math.hypot(cx - bx, cz - bz);
    pts.push(V(bx - ((bx - ax) / inLen) * 70, y, bz - ((bz - az) / inLen) * 70));
    pts.push(V(bx, y, bz));
    pts.push(V(bx + ((cx - bx) / outLen) * 70, y, bz + ((cz - bz) / outLen) * 70));
  }
  return pts;
}

// (wobbly) ellipse around (cx, cz), rotated by rot
function ellipsePath(cx, cz, rx, rz, rot, count, wobble, rnd, y) {
  const pts = [];
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    const w = 1 + (rnd() - 0.5) * wobble;
    const x = Math.cos(a) * rx * w;
    const z = Math.sin(a) * rz * w;
    pts.push(V(cx + x * Math.cos(rot) - z * Math.sin(rot), y, cz + x * Math.sin(rot) + z * Math.cos(rot)));
  }
  return pts;
}

// figure eight (lemniscate of Gerono) with a gentle altitude wave
function figureEightPath(r, rot, y, count) {
  const pts = [];
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    const x = r * Math.sin(a);
    const z = r * Math.sin(a) * Math.cos(a);
    pts.push(V(x * Math.cos(rot) - z * Math.sin(rot), y + 10 * Math.sin(3 * a), x * Math.sin(rot) + z * Math.cos(rot)));
  }
  return pts;
}

{
  const rnd = mulberry32(CONFIG.seed + 2);
  // radius/clearance: how far around the path buildings are avoided, and by how much
  const routes = [
    // Arrow: along the boulevards, between the buildings
    { skin: 'arrow', pts: rectPath(-1500, 1500, -1500, 1500, 35), radius: 12, clearance: 15 },
    { skin: 'arrow', pts: rectPath(-1500, 0, 0, 1500, 35).reverse(), radius: 12, clearance: 15 },
    // Twin: low over the rooftops (follows building heights)
    { skin: 'twin', pts: ellipsePath(0, 0, 1800, 1200, 0.3, 14, 0.2, rnd, 0), radius: 40, clearance: 30 },
    { skin: 'twin', pts: ellipsePath(-400, 300, 1100, 1700, -0.4, 12, 0.25, rnd, 0).reverse(), radius: 40, clearance: 30 },
    // Stingray: very high figure eights (buildings end at 340 m, ceiling at 450 m)
    { skin: 'stingray', pts: figureEightPath(2000, 0, 380, 64), radius: 20, clearance: 20 },
    { skin: 'stingray', pts: figureEightPath(2000, Math.PI / 2, 405, 64), radius: 20, clearance: 20 },
    // Halo: big circles around the whole map, in opposite directions
    { skin: 'halo', pts: ellipsePath(0, 0, 2700, 2700, 0, 48, 0, rnd, 160), radius: 25, clearance: 25 },
    { skin: 'halo', pts: ellipsePath(0, 0, 2550, 2550, 0, 48, 0, rnd, 250).reverse(), radius: 25, clearance: 25 },
  ];
  for (const r of routes) {
    const { samples, step } = samplePath(r.pts);
    fitAltitude(samples, r.radius, r.clearance);
    const skin = SKINS.find((s) => s.id === r.skin);
    const built = skin.build(npcEngineMat);
    const root = new THREE.Group(); // gets position + heading
    root.add(built.group);          // gets the bank
    openGroup.add(root);
    const loop = samples.length * step;
    npcs.push({
      skin, root, model: built.group, samples, step,
      startDist: rnd() * loop, dist: 0,
      speed: skin.cruise * CONFIG.npcSpeedFactor,
      alive: true, health: CONFIG.npcHealth, respawnIn: 0, bank: 0,
      pos: new THREE.Vector3(), vel: new THREE.Vector3(),
      spotted: false, markTime: 0, unseenTime: 0, // view marker (see updateNpcSpotting)
    });
  }
}

// position at distance d along the NPC's loop (linear between samples)
function npcSample(npc, d, out) {
  const n = npc.samples.length;
  const f = (((d / npc.step) % n) + n) % n;
  const i = Math.floor(f);
  return out.lerpVectors(npc.samples[i], npc.samples[(i + 1) % n], f - i);
}

const npcTan = new THREE.Vector3();
const npcA = new THREE.Vector3();
const npcB = new THREE.Vector3();
const npcLook = new THREE.Vector3();

export function updateNpcs(dt) {
  for (const npc of npcs) {
    if (!npc.alive) {
      npc.respawnIn -= dt;
      if (npc.respawnIn > 0) continue;
      // back at the start of its path
      npc.alive = true;
      npc.health = CONFIG.npcHealth;
      npc.dist = 0;
      npc.root.visible = true;
      npc.spotted = false; // a respawned plane gets marked again when it comes into view
      npc.markTime = 0;
    }
    const speed = npc.speed * speedFactor(); // (speed class)
    npc.dist += speed * dt;
    npcSample(npc, npc.dist, npc.pos);
    npcSample(npc, npc.dist + 4, npcA);
    npcTan.subVectors(npcA, npc.pos).normalize();
    npc.vel.copy(npcTan).multiplyScalar(speed);
    // bank into turns: heading change over the next ~80 m -> yaw rate
    npcSample(npc, npc.dist + 80, npcA);
    npcSample(npc, npc.dist + 84, npcB);
    let dh = Math.atan2(npcB.x - npcA.x, npcB.z - npcA.z) - Math.atan2(npcTan.x, npcTan.z);
    dh = Math.atan2(Math.sin(dh), Math.cos(dh)); // wrap to -PI..PI (positive = left turn)
    const yawRate = (dh / 80) * speed;
    npc.bank += (clamp(yawRate * CONFIG.bankAmount, -0.9, 0.9) - npc.bank) * damp(3, dt);
    npc.root.position.copy(npc.pos);
    npc.root.lookAt(npcLook.copy(npc.pos).sub(npcTan)); // +Z backward = nose (-Z) forward
    npc.model.rotation.z = npc.bank;
  }
}

export function resetNpcs() {
  for (const npc of npcs) {
    npc.alive = true;
    npc.health = CONFIG.npcHealth;
    npc.respawnIn = 0;
    npc.dist = npc.startDist;
    npc.root.visible = true;
    npc.spotted = false;
    npc.markTime = 0;
    npc.unseenTime = 0;
  }
  updateNpcs(0);
}

// multiplayer: no NPC planes (resetNpcs / resetHunters bring them back)
export function hideNpcs() {
  for (const npc of npcs) {
    npc.alive = false;
    npc.root.visible = false;
    npc.markTime = 0;
  }
}

// --- view markers: an NPC that comes into view gets a red square for npcMarkTime seconds ---
const spotV = new THREE.Vector3();
const spotDir = new THREE.Vector3();

// does a building stand between `from` and `to`?
export function blockedByBuilding(from, to) {
  spotDir.subVectors(to, from);
  const len = spotDir.length();
  spotDir.divideScalar(len);
  const reach = len - CONFIG.npcHitRadius;
  if (reach <= 0) return false;
  const t = cityGrid.rayHit(from, spotDir, reach);
  return t !== null && t < reach;
}

// "in view" = alive, on screen, within npcSpotRange and not hidden behind a building
export function updateNpcSpotting(dt) {
  updateSpotting(npcs, dt);
}

// the same for any list of planes with pos, spotted, markTime, unseenTime (Dogfight: the other
// players and the NPCs). there(plane): it can be seen at all (alive / not exploding)
export function updateSpotting(list, dt, there = (o) => o.alive) {
  camera.updateMatrixWorld();
  for (const npc of list) {
    npc.markTime = Math.max(0, npc.markTime - dt);
    let inView = false;
    if (there(npc) && npc.pos.distanceTo(camera.position) <= CONFIG.npcSpotRange) {
      spotV.copy(npc.pos).project(camera);
      if (spotV.z < 1 && Math.abs(spotV.x) <= 1 && Math.abs(spotV.y) <= 1) {
        inView = !blockedByBuilding(camera.position, npc.pos);
      }
    }
    if (inView) {
      if (!npc.spotted) {
        npc.spotted = true;
        npc.markTime = CONFIG.npcMarkTime;
      }
      npc.unseenTime = 0;
    } else {
      npc.unseenTime += dt;
      if (npc.unseenTime >= CONFIG.npcUnseenReset) npc.spotted = false;
    }
  }
}

export function damageNpc(npc, amount, quiet = false) {
  if (!npc.alive) return;
  npc.health -= amount;
  hitMarker.t = 0.12;
  if (!quiet) beep(1500, 0.04, 'triangle', 0.06);
  if (npc.health <= 0) destroyNpc(npc);
}

export function destroyNpc(npc) {
  npc.alive = false;
  npc.respawnIn = CONFIG.npcRespawn;
  npc.root.visible = false;
  triggerExplosion(npc.pos, npc.vel);
  state.kills++;
  fillBoost(); // a kill fills the boost bar
  hitMarker.kill = 0.4;
  beep(60, 0.6, 'sawtooth', 0.2);
}
