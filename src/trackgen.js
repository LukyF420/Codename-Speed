// Elimination Race track: an endless, procedurally generated course. Everyone builds the same one
// from the host's seed. The center line never turns back (heading within ±75° of north), so its z
// keeps falling: a point's place along the track is easy to find. The track is built in chunks ahead
// of the leader and removed behind the last racer. Step 1: countryside (hills, fields, trees).
// Values: CONFIG.track.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { scene, mulberry32, clamp } from './core.js';
import { groundMesh } from './world.js';

const T = CONFIG.track;
const STEP = T.step;
const PER_CHUNK = Math.round(T.chunk / STEP); // samples per chunk

export const elimGroup = new THREE.Group(); // everything of the track (shown in the 'elim' world only)
elimGroup.visible = false;
scene.add(elimGroup);

// ============================================================================
// Shape: heading and hills are sums of sine waves with random phases (seeded)
// ============================================================================
let seed = 1;
let waves = null; // { heading: [{ a, f, p }], hill: [k1, k2, k3, k4, q1, q2, q3, q4], clear: [f1, p1, f2, p2] }

const smooth = (t) => { const x = clamp(t, 0, 1); return x * x * (3 - 2 * x); };
const headingAt = (s) => waves.heading.reduce((sum, w) => sum + w.a * Math.sin(s * w.f + w.p), 0);
// hill height at a world point (before fading out toward the terrain's edge)
function hill(x, z) {
  const [k1, k2, k3, k4, q1, q2, q3, q4] = waves.hill;
  const n = Math.sin(x * k1 + q1) * Math.sin(z * k2 + q2) + 0.6 * Math.sin((x * 0.7 + z) * k3 + q3) +
    0.35 * Math.sin((x - z * 0.6) * k4 + q4); // about -2 .. 2
  return T.hillHeight * smooth((n + 0.6) / 2.6);
}
const fade = (u) => 1 - smooth((Math.abs(u) - T.terrainHalf * 0.6) / (T.terrainHalf * 0.4));
// the ground at a world point that lies u m beside the center line
export const groundAt = (x, z, u) => hill(x, z) * fade(u);

// ============================================================================
// Center line: samples every STEP m (x, y, z, heading). Positions are made a little ahead of the
// heights, because a height is an average along the line.
// ============================================================================
const xs = [], ys = [], zs = [], hs = [];
const SMOOTH = 10; // samples on each side for the height average
function makePositions(n) {
  while (xs.length <= n) {
    const i = xs.length;
    if (i === 0) { xs.push(0); zs.push(0); hs.push(headingAt(0)); continue; }
    const h = headingAt((i - 0.5) * STEP);
    xs.push(xs[i - 1] - Math.sin(h) * STEP);
    zs.push(zs[i - 1] - Math.cos(h) * STEP);
    hs.push(headingAt(i * STEP));
  }
}
// what sample i needs: above every hill inside the corridor
function need(i) {
  const h = hs[i], rx = Math.cos(h), rz = -Math.sin(h);
  let top = 0;
  for (const u of [-1, -0.5, 0, 0.5, 1]) {
    const w = u * T.halfWidth;
    top = Math.max(top, groundAt(xs[i] + rx * w, zs[i] + rz * w, w));
  }
  return top + T.minClear;
}
function makeHeights(n) {
  makePositions(n + SMOOTH);
  const [mid, amp1, amp2] = T.clearance;
  const [f1, p1, f2, p2] = waves.clear;
  while (ys.length <= n) {
    const i = ys.length;
    let sum = 0;
    for (let k = Math.max(0, i - SMOOTH); k <= i + SMOOTH; k++) {
      const s = k * STEP;
      sum += hill(xs[k], zs[k]) + mid + amp1 * Math.sin(s * f1 + p1) + amp2 * Math.sin(s * f2 + p2);
    }
    ys.push(Math.max(sum / (i + SMOOTH - Math.max(0, i - SMOOTH) + 1), need(i)));
  }
}

// Boost packs: number n sits boostFirst + n · boostGap m along the track, in the left, middle or
// right part of the corridor (from the seed: the same for everyone), packHeight above the center
// line. Every player has their own (elimination.js); the bots too (elimbots.js).
const LANES = [-0.6, 0, 0.6];
const packFrame = { pos: new THREE.Vector3(), dir: new THREE.Vector3(), right: new THREE.Vector3() };
export const packS = (n) => T.boostFirst + n * T.boostGap;
export const packsUpTo = (s) => (s < T.boostFirst ? -1 : Math.floor((s - T.boostFirst) / T.boostGap)); // last pack at or before s
export function packAt(n, out = new THREE.Vector3()) {
  const u = LANES[Math.floor(mulberry32(seed * 97 + n * 131)() * LANES.length)] * T.halfWidth;
  frameAt(packS(n), packFrame);
  out.copy(packFrame.pos).addScaledVector(packFrame.right, u);
  out.y += T.packHeight;
  return { u, pos: out };
}

// a point on the center line + its direction and right side, s m along the track
export function frameAt(s, out = { pos: new THREE.Vector3(), dir: new THREE.Vector3(), right: new THREE.Vector3() }) {
  const f = Math.max(0, s) / STEP;
  const i = Math.floor(f), t = f - i;
  makeHeights(i + 1);
  out.pos.set(xs[i] + (xs[i + 1] - xs[i]) * t, ys[i] + (ys[i + 1] - ys[i]) * t, zs[i] + (zs[i + 1] - zs[i]) * t);
  out.dir.set(xs[i + 1] - xs[i], ys[i + 1] - ys[i], zs[i + 1] - zs[i]).normalize();
  const h = hs[i] + (hs[i + 1] - hs[i]) * t;
  out.right.set(Math.cos(h), 0, -Math.sin(h));
  return out;
}

// where a point is: s along the track, u to the right of the center line, y of the center line.
// hint: the sample index of the last call for the same plane (fast); -1 = search
const loc = { s: 0, u: 0, centerY: 0, i: 0 };
export function locate(p, hint = -1) {
  makeHeights(Math.max(hint, 0) + 2);
  let i = hint;
  if (i < 0 || i >= ys.length - 1) { // binary search on z (it keeps falling along the track)
    let lo = 0, hi = ys.length - 2;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (zs[m] > p.z) lo = m + 1; else hi = m;
    }
    i = lo;
  }
  const d2 = (k) => (p.x - xs[k]) ** 2 + (p.z - zs[k]) ** 2;
  for (let n = 0; n < 2000; n++) { // walk to the nearest sample
    if (i + 2 >= ys.length) makeHeights(i + 2);
    if (d2(i + 1) < d2(i)) i++;
    else if (i > 0 && d2(i - 1) < d2(i)) i--;
    else break;
  }
  // onto the segment toward the next sample (or the one before)
  const h = hs[i], fx = -Math.sin(h), fz = -Math.cos(h);
  const along = (p.x - xs[i]) * fx + (p.z - zs[i]) * fz;
  const k = along < 0 && i > 0 ? i - 1 : i;
  const t = clamp(((p.x - xs[k]) * -Math.sin(hs[k]) + (p.z - zs[k]) * -Math.cos(hs[k])) / STEP, 0, 1);
  loc.i = i;
  loc.s = (k + t) * STEP;
  loc.u = (p.x - xs[k]) * Math.cos(hs[k]) + (p.z - zs[k]) * -Math.sin(hs[k]);
  loc.centerY = ys[k] + (ys[k + 1] - ys[k]) * t;
  return loc;
}

// ============================================================================
// Chunks: terrain strip, corridor poles, trees
// ============================================================================
const chunks = new Map(); // chunk number -> { meshes, geometries, trees: [{ x, z, r, top }] }
const terrainMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true });
const poleGeo = new THREE.BoxGeometry(0.9, 1, 0.9).translate(0, 0.5, 0);
const poleMats = [new THREE.MeshBasicMaterial({ color: 0x3df0ff }), new THREE.MeshBasicMaterial({ color: 0xff3cac })];
const treeGeo = new THREE.ConeGeometry(1, 1, 6).translate(0, 0.5, 0);
const treeMat = new THREE.MeshStandardMaterial({ color: 0x1d4a2c, roughness: 0.9, flatShading: true });
const FIELDS = [0x2f6b40, 0x41803a, 0x5a8034, 0x2b5e55, 0x6b7f38, 0x387552].map((c) => new THREE.Color(c));
const EDGE = new THREE.Color(0x141a33); // the ground plane's color (the terrain fades into it)
const GROUND_TINT = new THREE.Color(0x4a8a5a); // the ground plane in the race: greenish

function buildChunk(c) {
  const first = c * PER_CHUNK, last = first + PER_CHUNK;
  makeHeights(last + 1);
  const rand = mulberry32(seed * 31 + c * 7919);
  const meshes = [], geometries = [], trees = [];

  // terrain: rows every 2 samples, columns across the whole strip
  const COLS = 33, ROWS = PER_CHUNK / 2;
  const pos = [], col = [], index = [];
  const color = new THREE.Color();
  for (let r = 0; r <= ROWS; r++) {
    const i = first + r * 2;
    const rx = Math.cos(hs[i]), rz = -Math.sin(hs[i]);
    for (let k = 0; k < COLS; k++) {
      const u = -T.terrainHalf + (2 * T.terrainHalf * k) / (COLS - 1);
      const x = xs[i] + rx * u, z = zs[i] + rz * u;
      pos.push(x, groundAt(x, z, u), z);
      // fields: patches along and across the track, darker toward the edge
      const patch = Math.abs(Math.floor((i * STEP) / 120) * 7 + Math.floor(u / 90) * 13) % FIELDS.length;
      color.copy(FIELDS[patch]).lerp(EDGE, 1 - fade(u));
      col.push(color.r, color.g, color.b);
    }
  }
  for (let r = 0; r < ROWS; r++) {
    for (let k = 0; k < COLS - 1; k++) {
      const a = r * COLS + k, b = a + 1, d = a + COLS, e = d + 1;
      index.push(a, b, d, b, e, d); // (counter-clockwise seen from above: the faces point up)
    }
  }
  const terrain = new THREE.BufferGeometry();
  terrain.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  terrain.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  terrain.setIndex(index);
  terrain.computeVertexNormals();
  geometries.push(terrain);
  meshes.push(new THREE.Mesh(terrain, terrainMat));

  // corridor poles: glowing, from the ground up to above the center line (left cyan, right pink)
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), scl = new THREE.Vector3();
  const every = Math.round(T.poleGap / STEP);
  [-1, 1].forEach((side, n) => {
    const list = [];
    for (let i = first; i < last; i += every) {
      const u = side * T.halfWidth;
      const x = xs[i] + Math.cos(hs[i]) * u, z = zs[i] - Math.sin(hs[i]) * u;
      const g = groundAt(x, z, u);
      list.push(m.compose(p.set(x, g, z), q, scl.set(1, ys[i] + 30 - g, 1)).clone());
    }
    const poles = new THREE.InstancedMesh(poleGeo, poleMats[n], list.length);
    list.forEach((mm, k) => poles.setMatrixAt(k, mm));
    meshes.push(poles);
  });

  // trees: on the terrain, some inside the corridor (they only matter when you fly low)
  const treeList = [];
  for (let n = 0; n < T.treesPerChunk; n++) {
    const i = first + Math.floor(rand() * PER_CHUNK);
    const u = (rand() * 2 - 1) * T.terrainHalf * 0.7;
    const x = xs[i] + Math.cos(hs[i]) * u, z = zs[i] - Math.sin(hs[i]) * u;
    const g = groundAt(x, z, u);
    const h = 8 + rand() * 14, r = 3 + rand() * 3;
    trees.push({ x, z, r, top: g + h });
    treeList.push(m.compose(p.set(x, g - 1, z), q, scl.set(r, h + 1, r)).clone());
  }
  const treeMesh = new THREE.InstancedMesh(treeGeo, treeMat, treeList.length);
  treeList.forEach((mm, k) => treeMesh.setMatrixAt(k, mm));
  meshes.push(treeMesh);

  for (const mesh of meshes) elimGroup.add(mesh);
  chunks.set(c, { meshes, geometries, trees });
}

function dropChunk(c) {
  const chunk = chunks.get(c);
  for (const mesh of chunk.meshes) {
    elimGroup.remove(mesh);
    if (mesh.isInstancedMesh) mesh.dispose();
  }
  for (const g of chunk.geometries) g.dispose();
  chunks.delete(c);
}

// keep chunks from `behind` to `ahead` m along the track (builds at most `max` new ones)
export function updateTrack(ahead, behind, max = 2) {
  const from = Math.max(0, Math.floor(behind / T.chunk)), to = Math.floor(ahead / T.chunk);
  for (const c of [...chunks.keys()]) if (c < from || c > to) dropChunk(c);
  for (let c = from, built = 0; c <= to && built < max; c++) {
    if (!chunks.has(c)) { buildChunk(c); built++; }
  }
}

// a new track from the host's seed (everything of the old one is removed)
export function buildTrack(newSeed) {
  for (const c of [...chunks.keys()]) dropChunk(c);
  seed = newSeed;
  const rand = mulberry32(seed);
  const r = (a, b) => a + rand() * (b - a);
  const TAU = Math.PI * 2;
  // heading waves: amplitudes add up to 1.3 rad (75°), tightest turn ~500 m radius
  waves = {
    heading: [{ a: 0.75, f: 1 / 1400 }, { a: 0.35, f: 1 / 600 }, { a: 0.2, f: 1 / 260 }].map((w) => ({ ...w, p: r(0, TAU) })),
    hill: [r(0.009, 0.013), r(0.011, 0.015), r(0.018, 0.024), r(0.028, 0.036), r(0, TAU), r(0, TAU), r(0, TAU), r(0, TAU)],
    clear: [1 / r(800, 1000), r(0, TAU), 1 / r(280, 380), r(0, TAU)],
  };
  xs.length = ys.length = zs.length = hs.length = 0;
  updateTrack(T.startS + T.ahead, 0, Infinity); // (during the countdown)
}

// start place of a slot: all side by side on the start line, facing along the track
export function startPlace(slot) {
  const f = frameAt(T.startS);
  return { pos: f.pos.clone().addScaledVector(f.right, (slot - 3.5) * T.gridGap), dir: f.dir.clone() };
}

// What a plane flying from `prev` to `p` hits this frame: 'off' (left the corridor at the side), 'crash'
// (ground / tree, only if `solid`) or null. Checked every CONFIG.crashStep m along the way.
const step = new THREE.Vector3();
export function trackHits(prev, p, hint, solid) {
  const n = Math.max(1, Math.ceil(prev.distanceTo(p) / CONFIG.crashStep));
  for (let k = 1; k <= n; k++) {
    step.lerpVectors(prev, p, k / n);
    const at = locate(step, hint);
    hint = at.i;
    if (Math.abs(at.u) > T.halfWidth || at.s <= 0) return 'off'; // (above: the ceiling, main.js)
    if (!solid) continue;
    if (step.y < groundAt(step.x, step.z, at.u) + 1.5) return 'crash';
    const c = Math.floor(at.s / T.chunk);
    for (const cc of [c - 1, c, c + 1]) {
      for (const t of chunks.get(cc)?.trees ?? []) {
        if (step.y < t.top && (step.x - t.x) ** 2 + (step.z - t.z) ** 2 < (t.r + 1.5) ** 2) return 'crash';
      }
    }
  }
  return null;
}

// shown in the 'elim' world: the track, and the ground plane follows the camera (green tint)
export function showTrack(on) {
  elimGroup.visible = on;
  groundMesh.material.color.copy(on ? GROUND_TINT : new THREE.Color(0xffffff));
  if (!on) groundMesh.position.set(0, 0, 0);
}
// (0.5 m lower: flat valleys of the terrain are at 0 m, they must not flicker against it)
export function followGround(camPos) { // whole 40 m tiles, so the grid doesn't slide
  groundMesh.position.set(Math.round(camPos.x / 40) * 40, -0.5, Math.round(camPos.z / 40) * 40);
}

// (tests)
export const trackInfo = () => ({ chunks: [...chunks.keys()], samples: ys.length });
