// Speed lines, explosions and per-frame visual effects.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { scene, camera, clamp, sparkTex } from './core.js';
import { flashEl } from './dom.js';
import { state, speedFraction } from './state.js';
import { rings, borderWallMat, borderCeilMat, wallDistance, ceilingDistance } from './world.js';
import { ship, shipModel, engineMat, shipEngines } from './planes.js';

// ============================================================================
// Speed lines — streaks in camera space, longer & brighter with speed
// ============================================================================
const lines = [];
const linePositions = new Float32Array(CONFIG.lineCount * 6);
const lineGeo = new THREE.BufferGeometry();
lineGeo.setAttribute('position', new THREE.BufferAttribute(linePositions, 3));
const lineMat = new THREE.LineBasicMaterial({ color: 0xcfe0ff, transparent: true, opacity: 0, depthWrite: false });
const speedLines = new THREE.LineSegments(lineGeo, lineMat);
speedLines.frustumCulled = false;
camera.add(speedLines);

function resetLine(l, z) {
  // keep the center clear so streaks don't cover the ship
  let x, y;
  do {
    x = (Math.random() - 0.5) * 60;
    y = (Math.random() - 0.5) * 36;
  } while (x * x + y * y < 36);
  l.x = x; l.y = y; l.z = z;
}
for (let i = 0; i < CONFIG.lineCount; i++) {
  const l = {};
  resetLine(l, -Math.random() * CONFIG.lineDepth);
  lines.push(l);
}

// ============================================================================
// Explosion — glowing particle burst + expanding fireball
// ============================================================================
const EXPLOSION_LIFE = 1.4; // seconds the visual effect lasts


// A small pool, so several things can blow up at once (you, NPCs, rockets)
function createExplosion() {
  const n = CONFIG.explosionParticles;
  const e = { age: 0, active: false, scale: 1 };
  e.positions = new Float32Array(n * 3);
  e.velocities = new Float32Array(n * 3);
  e.geo = new THREE.BufferGeometry();
  e.geo.setAttribute('position', new THREE.BufferAttribute(e.positions, 3));
  e.mat = new THREE.PointsMaterial({
    color: 0xffa040, size: 3, map: sparkTex, transparent: true, opacity: 0,
    blending: THREE.AdditiveBlending, depthWrite: false,
  });
  e.points = new THREE.Points(e.geo, e.mat);
  e.points.frustumCulled = false;
  e.points.visible = false;
  scene.add(e.points);
  // fireball: a camera-facing glow sprite
  e.fireMat = new THREE.SpriteMaterial({
    color: 0xff6a1a, map: sparkTex, transparent: true, opacity: 0,
    blending: THREE.AdditiveBlending, depthWrite: false,
  });
  e.fireball = new THREE.Sprite(e.fireMat);
  e.fireball.visible = false;
  scene.add(e.fireball);
  return e;
}
const explosions = Array.from({ length: 6 }, createExplosion);

// scale: 1 = plane explosion, smaller for rocket impacts
export function triggerExplosion(pos, velocity, scale = 1) {
  // a free one, else reuse the oldest
  const e = explosions.find((x) => !x.active) || explosions.reduce((a, b) => (a.age > b.age ? a : b));
  const { positions: p, velocities: v } = e;
  for (let i = 0; i < p.length; i += 3) {
    // random direction on a sphere
    let x, y, z, d;
    do {
      x = Math.random() * 2 - 1; y = Math.random() * 2 - 1; z = Math.random() * 2 - 1;
      d = x * x + y * y + z * z;
    } while (d > 1 || d < 0.01);
    const s = ((20 + Math.random() * 60) * scale) / Math.sqrt(d);
    p[i] = pos.x; p[i + 1] = pos.y; p[i + 2] = pos.z;
    // particles keep a bit of the exploding object's momentum
    v[i] = x * s + velocity.x * 0.3;
    v[i + 1] = y * s + velocity.y * 0.3;
    v[i + 2] = z * s + velocity.z * 0.3;
  }
  e.geo.attributes.position.needsUpdate = true;
  e.mat.size = 3 * Math.max(0.5, scale);
  e.fireball.position.copy(pos);
  e.scale = scale;
  e.age = 0;
  e.active = true;
  e.points.visible = true;
  e.fireball.visible = true;
}

function stopExplosion(e) {
  e.active = false;
  e.points.visible = false;
  e.fireball.visible = false;
}

export function stopAllExplosions() {
  explosions.forEach(stopExplosion);
}

export function updateExplosions(dt) {
  const drag = Math.exp(-1.8 * dt);
  for (const e of explosions) {
    if (!e.active) continue;
    e.age += dt;
    const t = e.age / EXPLOSION_LIFE;
    if (t >= 1) { stopExplosion(e); continue; }
    const { positions: p, velocities: v } = e;
    for (let i = 0; i < p.length; i += 3) {
      v[i] *= drag; v[i + 1] = v[i + 1] * drag - 9.8 * dt; v[i + 2] *= drag;
      p[i] += v[i] * dt; p[i + 1] += v[i + 1] * dt; p[i + 2] += v[i + 2] * dt;
    }
    e.geo.attributes.position.needsUpdate = true;
    e.mat.opacity = 1 - t;
    e.fireball.scale.setScalar((6 + t * 50) * e.scale); // sprite scale = diameter in meters
    e.fireMat.opacity = 0.9 * (1 - t) * (1 - t);
  }
}

// ============================================================================
// Effects
// ============================================================================
export function updateSpeedLines(dt) {
  const f = speedFraction();
  const travel = state.speed * dt;
  const len = 1 + f * f * 28;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    l.z += travel;
    if (l.z > 0) resetLine(l, l.z - CONFIG.lineDepth);
    const o = i * 6;
    linePositions[o] = l.x; linePositions[o + 1] = l.y; linePositions[o + 2] = l.z;
    linePositions[o + 3] = l.x; linePositions[o + 4] = l.y; linePositions[o + 5] = l.z - len;
  }
  lineGeo.attributes.position.needsUpdate = true;
  lineMat.opacity = clamp((f - 0.25) * 1.2, 0, 0.75);
}

export function updateEffects(dt) {
  // engine glow pulses and grows with boost
  // (and shrinks + dims while the air brake is on; gone while the engine is stalled)
  const s = state.stalled ? 0.001 : state.boosting ? 1.6 + Math.random() * 0.4
    : state.braking ? 0.55 + Math.random() * 0.1
    : 0.9 + Math.random() * 0.15;
  for (const eng of shipEngines) eng.scale.setScalar(s);
  engineMat.color.setHex(state.boosting ? 0x6fd3ff : state.braking ? 0xa8461a : 0xff8a2a);

  // ship is gone while exploding, blinks while invulnerable
  shipModel.visible = state.exploding === 0 &&
    (state.invulnerable === 0 || Math.floor(state.invulnerable * 12) % 2 === 0);

  // world border glows brighter the closer you get (the ceiling: in every mode)
  // (fades out while the camera is right at it: one grid line would cover the screen)
  const near = (d, range) => 1 - clamp(d / range, 0, 1); // 0 far .. 1 touching
  const camFade = (d) => clamp(Math.abs(d) / CONFIG.borderCamFade, 0.1, 1);
  if (state.world === 'open') {
    borderWallMat.opacity = (0.35 + 0.65 * near(wallDistance(ship.position), CONFIG.borderGlowDistance)) *
      camFade(wallDistance(camera.position));
  }
  borderCeilMat.opacity = (0.08 + 0.9 * near(Math.abs(ceilingDistance(ship.position)), CONFIG.borderWarnDistance)) *
    camFade(ceilingDistance(camera.position));

  // ring highlight: next ring bright, the rest dim
  rings.forEach((r, i) => {
    r.mat.emissiveIntensity = i === state.nextRing ? 2.2 + Math.sin(performance.now() * 0.01) * 0.5 : 0.5;
  });

  state.flash = Math.max(0, state.flash - dt * 2.5);
  flashEl.style.opacity = state.flash.toFixed(3);
}
