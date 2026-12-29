// Elimination Race track: an endless, procedurally generated course. Everyone builds the same one
// from the host's seed. The center line never turns back (heading within ±75° of north), so its z
// keeps falling: a point's place along the track is easy to find. The track is built in chunks ahead
// of the leader and removed behind the last racer.
// Biomes: sections of CONFIG.track.section m in a fixed order (BIOMES), then again; harder along the
// track (`hard`). Solid shapes (buildings, canyon walls, the cave) are worked out from (s, u, height)
// with the same functions the meshes are built from, so what you see is what you hit.
// Values: CONFIG.track.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { scene, mulberry32, clamp } from './core.js';
import { groundMesh } from './world.js';

const T = CONFIG.track;
const CI = T.city, CA = T.canyon, CV = T.cave;
const STEP = T.step;
const PER_CHUNK = Math.round(T.chunk / STEP); // samples per chunk
const BIOMES = ['city', 'country', 'canyon', 'cave'];

export const elimGroup = new THREE.Group(); // everything of the track (shown in the 'elim' world only)
elimGroup.visible = false;
scene.add(elimGroup);

// ============================================================================
// Shape: heading and hills are sums of sine waves with random phases (seeded)
// ============================================================================
let seed = 1;
let waves = null; // { heading, hill, clear, base, cave } (see buildTrack)

const smooth = (t) => { const x = clamp(t, 0, 1); return x * x * (3 - 2 * x); };
const headingAt = (s) => waves.heading.reduce((sum, w) => sum + w.a * Math.sin(s * w.f + w.p), 0);
// a number 0..1 from the seed and up to three integers (the same on every computer)
const hash = (a, b = 0, c = 0) =>
  mulberry32((Math.imul(seed, 2654435761) ^ Math.imul(a, 40503) ^ Math.imul(b, 9973) ^ Math.imul(c, 7919)) >>> 0)();
// hill height at a world point (before fading out toward the terrain's edge)
function hill(x, z) {
  const [k1, k2, k3, k4, q1, q2, q3, q4] = waves.hill;
  const n = Math.sin(x * k1 + q1) * Math.sin(z * k2 + q2) + 0.6 * Math.sin((x * 0.7 + z) * k3 + q3) +
    0.35 * Math.sin((x - z * 0.6) * k4 + q4); // about -2 .. 2
  return T.hillHeight * smooth((n + 0.6) / 2.6);
}
const fade = (u) => 1 - smooth((Math.abs(u) - T.terrainHalf * 0.6) / (T.terrainHalf * 0.4));

// ============================================================================
// Biomes + difficulty
// ============================================================================
// which biome s lies in: kind, its section's start / end, w = Countryside weight (hills fade in and
// out over `blend` m), r = Canyon walls (grow over the first `blend` m)
export function biomeAt(s) {
  const k = Math.floor(Math.max(0, s) / T.section);
  const start = k * T.section, end = start + T.section, local = s - start;
  const kind = BIOMES[k % BIOMES.length];
  return {
    kind, start, end, local,
    w: kind === 'country' ? smooth(local / T.blend) * smooth((T.section - local) / T.blend) : 0,
    r: kind === 'canyon' ? smooth(local / T.blend) : 0,
  };
}
// 0 at the start .. 1 after rampLength m; hard([a, b], s) goes from a to b
const hard = (pair, s) => pair[0] + (pair[1] - pair[0]) * clamp((s - T.startS) / T.rampLength, 0, 1);
const countryHalf = (s) => hard(T.halfWidth, s);
const canyonFloor = (s) => hard(CA.floor, s);
// cave size: hard values with ±12 % waves
const caveRx = (s) => hard(CV.rx, s) * (1 + 0.12 * Math.sin(s * waves.cave[0] + waves.cave[1]));
const caveRy = (s) => hard(CV.ry, s) * (1 + 0.12 * Math.sin(s * waves.cave[2] + waves.cave[3]));

// where a plane counts as off track at the side (not where a wall is: that is a crash)
export function corridorAt(s) {
  const b = biomeAt(s);
  if (b.kind === 'city') return hard(CI.street, s);
  if (b.kind === 'country') return countryHalf(s);
  if (b.kind === 'canyon') return canyonFloor(s) + CA.wallRun;
  return hard(CV.rx, s);
}
export const hasPoles = (s) => biomeAt(s).kind === 'country'; // ("OFF TRACK" warning near the poles)

// the room where nothing can be hit: |u| <= u, v0 <= height above the center line <= v1 (bots
// fly only there; boost packs lie inside it)
export function botRoom(s) {
  const b = biomeAt(s);
  if (b.local < 30 && biomeAt(s - 30).kind === 'cave') return { u: 0.35 * hard(CV.rx, s), v0: -6, v1: 12 }; // (cave exit)
  if (b.kind === 'city') return { u: 0.75 * hard(CI.street, s), v0: 0, v1: 40 };
  if (b.kind === 'country') return { u: 0.65 * countryHalf(s), v0: 10, v1: 45 };
  if (b.kind === 'canyon') return { u: 0.55 * canyonFloor(s), v0: 0, v1: 35 };
  return { u: 0.35 * hard(CV.rx, s), v0: -6, v1: 12 };
}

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
// City / Canyon / Cave: a gentle wave around `base`
const baseHeight = (s) => T.base + T.baseWaves[0] * Math.sin(s * waves.base[0] + waves.base[1]) +
  T.baseWaves[1] * Math.sin(s * waves.base[2] + waves.base[3]);
// Countryside: what sample i needs: above every hill inside the corridor
function need(i) {
  const s = i * STEP, w = biomeAt(s).w;
  if (w === 0) return 0;
  const h = hs[i], rx = Math.cos(h), rz = -Math.sin(h), half = countryHalf(s);
  let top = 0;
  for (const u of [-1, -0.5, 0, 0.5, 1]) {
    const d = u * half;
    top = Math.max(top, hill(xs[i] + rx * d, zs[i] + rz * d) * fade(d) * w);
  }
  return top + T.minClear;
}
function makeHeights(n) {
  makePositions(n + SMOOTH);
  const [mid, amp1, amp2] = T.clearance;
  const [f1, p1, f2, p2] = waves.clear;
  while (ys.length <= n) {
    const i = ys.length;
    const w = biomeAt(i * STEP).w;
    let sum = 0;
    for (let k = Math.max(0, i - SMOOTH); k <= i + SMOOTH; k++) {
      const s = k * STEP;
      sum += hill(xs[k], zs[k]) * biomeAt(s).w + mid + amp1 * Math.sin(s * f1 + p1) + amp2 * Math.sin(s * f2 + p2);
    }
    const country = sum / (i + SMOOTH - Math.max(0, i - SMOOTH) + 1);
    ys.push(Math.max(baseHeight(i * STEP) * (1 - w) + country * w, need(i)));
  }
}
function centerY(s) {
  const f = Math.max(0, s) / STEP, i = Math.floor(f);
  makeHeights(i + 1);
  return ys[i] + (ys[i + 1] - ys[i]) * (f - i);
}

// the ground u m beside the center line at s (x, z: the world point, for the hills; yc: center line)
export function groundAt(x, z, u, s, yc) {
  const b = biomeAt(s);
  if (b.kind === 'city') return 0;
  if (b.kind === 'country') return hill(x, z) * fade(u) * b.w;
  if (b.kind === 'canyon') { // floor, steep walls up to the rim, a plateau beyond
    const floor = yc - CA.depth, rim = yc + CA.rim;
    const t = smooth((Math.abs(u) - canyonFloor(s)) / CA.wallRun);
    return (floor + (rim - floor) * t) * fade(u) * b.r;
  }
  // cave: the mountain above the tunnel; in the tunnel's place below its floor (the tunnel is solid)
  return Math.abs(u) < CV.hole ? yc - caveRy(s) - 5 : (yc + CV.top) * fade(u);
}

// ============================================================================
// City buildings + sky bridges, Canyon arches: from the seed, worked out per slot (no lists)
// ============================================================================
// building on `side` (-1 left, 1 right) at s: { top, depth, street, center } or null (gap / no city)
function cityLot(s, side) {
  const j = Math.floor(s / CI.lot);
  const from = j * CI.lot, to = from + CI.lot - CI.lotGap;
  if (s > to) return null;
  const b = biomeAt(from);
  if (b.kind !== 'city' || to > b.end) return null;
  const center = (from + to) / 2;
  const bridge = cityBridge(j);
  // random height, but always well above the track (the street is a canyon of buildings)
  let top = Math.max(CI.height[0] + (CI.height[1] - CI.height[0]) * hash(j, side, 1), centerY(center) + CI.above);
  if (bridge) top = Math.max(top, bridge.y1 + 20);
  return { top, depth: CI.depth[0] + (CI.depth[1] - CI.depth[0]) * hash(j, side, 2), street: hard(CI.street, center), center };
}
// sky bridge at building slot j: { s, y0, y1, half } or null
function cityBridge(j) {
  const from = j * CI.lot, center = from + (CI.lot - CI.lotGap) / 2;
  const b = biomeAt(from);
  if (b.kind !== 'city' || from + CI.lot > b.end || center < T.startS + 450) return null;
  if (hash(j, 3) >= hard(CI.bridgeChance, center)) return null;
  const y0 = centerY(center) + CI.bridgeLow + (CI.bridgeHigh - CI.bridgeLow) * hash(j, 4);
  return { s: center, y0, y1: y0 + CI.bridgeThick, half: hard(CI.street, center) + 4 };
}
// rock arch in 100 m slot j: { s, y0, y1, half } or null
function canyonArch(j) {
  const center = j * 100 + 50;
  const b = biomeAt(center);
  if (b.kind !== 'canyon' || center - b.start < T.blend + 100 || b.end - center < 150) return null;
  if (hash(j, 5) >= hard(CA.archChance, center)) return null;
  const y0 = centerY(center) + CA.archLow + 20 * hash(j, 6);
  return { s: center, y0, y1: y0 + CA.archThick, half: canyonFloor(center) + CA.wallRun + 15 };
}
// a beam across the track (bridge / arch) hit at (s, u, y)?
const beamHit = (o, s, u, y, width) => o && Math.abs(s - o.s) < width / 2 + 1.5 && y > o.y0 - 1.5 && y < o.y1 + 1.5 &&
  Math.abs(u) < o.half;

// Boost packs: number n sits boostFirst + n · boostGap m along the track, left / middle / right
// inside the bots' room (from the seed: the same for everyone), packHeight above the center line
// (Cave: on it). Every player has their own (elimination.js); the bots too (elimbots.js).
const LANES = [-1, 0, 1];
const packFrame = { pos: new THREE.Vector3(), dir: new THREE.Vector3(), right: new THREE.Vector3() };
export const packS = (n) => T.boostFirst + n * T.boostGap;
export const packsUpTo = (s) => (s < T.boostFirst ? -1 : Math.floor((s - T.boostFirst) / T.boostGap)); // last pack at or before s
export const packHeightAt = (s) => (biomeAt(s).kind === 'cave' ? 0 : T.packHeight);
export function packAt(n, out = new THREE.Vector3()) {
  const s = packS(n);
  const u = LANES[Math.floor(hash(n, 8) * LANES.length)] * botRoom(s).u;
  frameAt(s, packFrame);
  out.copy(packFrame.pos).addScaledVector(packFrame.right, u);
  out.y += packHeightAt(s);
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
// Chunks: terrain strip, then per biome: buildings + bridges, poles + trees, arches, the tunnel
// ============================================================================
const chunks = new Map(); // chunk number -> { meshes, geometries, trees, spikes }
const terrainMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true });
const rockMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true, side: THREE.DoubleSide });
const mouthMat = new THREE.MeshStandardMaterial({ color: 0x2c2a33, roughness: 0.95, flatShading: true, side: THREE.DoubleSide });
const boxGeo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0); // base at y = 0
const towerMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, flatShading: true });
const bridgeMat = new THREE.MeshStandardMaterial({
  color: 0x8fb4ff, emissive: 0x1d3a80, emissiveIntensity: 0.6, metalness: 0.5, roughness: 0.3, flatShading: true,
});
const archMat = new THREE.MeshStandardMaterial({ color: 0x7a3b28, roughness: 0.95, flatShading: true });
const poleGeo = new THREE.BoxGeometry(0.9, 1, 0.9).translate(0, 0.5, 0);
const poleMats = [new THREE.MeshBasicMaterial({ color: 0x3df0ff }), new THREE.MeshBasicMaterial({ color: 0xff3cac })];
const treeGeo = new THREE.ConeGeometry(1, 1, 6).translate(0, 0.5, 0);
const treeMat = new THREE.MeshStandardMaterial({ color: 0x1d4a2c, roughness: 0.9, flatShading: true });
const spikeGeo = new THREE.ConeGeometry(1, 1, 7).translate(0, 0.5, 0); // tip at y = 1
const spikeMat = new THREE.MeshStandardMaterial({ color: 0x3a3442, roughness: 0.9, flatShading: true });
const crystalGeo = new THREE.OctahedronGeometry(1);
const crystalMats = [0x3df0ff, 0xb066ff, 0x66ffcc].map((c) => new THREE.MeshBasicMaterial({ color: c }));
const FIELDS = [0x2f6b40, 0x41803a, 0x5a8034, 0x2b5e55, 0x6b7f38, 0x387552].map((c) => new THREE.Color(c));
const ROCK = [0x7a3b28, 0x9c5530, 0x6b3324, 0x8a4a2c].map((c) => new THREE.Color(c));
const SAND = new THREE.Color(0x8a5a3a);
const STREET = new THREE.Color(0x2a3140), PAVEMENT = new THREE.Color(0x1c2230);
const MOUNTAIN = [new THREE.Color(0x2a2a33), new THREE.Color(0x353140)];
const CAVE_ROCK = [0x1a1824, 0x231f2e, 0x2c2838].map((c) => new THREE.Color(c));
const EDGE = new THREE.Color(0x141a33); // the ground plane's color (the terrain fades into it)
const GROUND_TINT = new THREE.Color(0x4a8a5a); // the ground plane in the race: greenish

// terrain columns: dense near the track (walls, street), sparse farther out
const COLS = [];
for (let u = -T.terrainHalf; u < -160; u += 40) COLS.push(u);
for (let u = -160; u <= 160; u += 8) COLS.push(u);
for (let u = 200; u <= T.terrainHalf; u += 40) COLS.push(u);

const tmpM = new THREE.Matrix4(), tmpQ = new THREE.Quaternion(), tmpP = new THREE.Vector3(), tmpS = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const yawAt = (i) => hs[i]; // (a heading is the yaw of a plane flying along the track)

function terrainColor(color, b, s, u, y, yc) {
  if (b.kind === 'city') color.copy(Math.abs(u) < hard(CI.street, s) ? STREET : PAVEMENT);
  else if (b.kind === 'country') {
    const patch = Math.abs(Math.floor(s / 120) * 7 + Math.floor(u / 90) * 13) % FIELDS.length;
    color.copy(FIELDS[patch]);
  } else if (b.kind === 'canyon') {
    if (y < yc - CA.depth + 2) color.copy(SAND).lerp(FIELDS[0], 1 - b.r);
    else color.copy(ROCK[Math.abs(Math.floor(y / 12)) % ROCK.length]).lerp(FIELDS[0], 1 - b.r);
  } else color.copy(MOUNTAIN[Math.abs(Math.floor(u / 60) + Math.floor(s / 90)) % 2]);
  return color.lerp(EDGE, 1 - fade(u));
}

// instanced boxes / cones from a list of matrices (+ colors)
function instanced(geo, mat, list, colors = null) {
  const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, list.length));
  mesh.count = list.length;
  list.forEach((mm, k) => mesh.setMatrixAt(k, mm));
  if (colors) colors.forEach((c, k) => mesh.setColorAt(k, c));
  return mesh;
}
// a box standing on the track's frame at s: size along the track (len), across (wid), height
function trackBox(s, u, y, len, wid, height) {
  const f = frameAt(s);
  tmpP.copy(f.pos).addScaledVector(f.right, u);
  tmpP.y = y;
  const i = Math.floor(s / STEP);
  return tmpM.compose(tmpP, tmpQ.setFromAxisAngle(UP, yawAt(i)), tmpS.set(wid, height, len)).clone();
}

function buildChunk(c) {
  const first = c * PER_CHUNK, last = first + PER_CHUNK;
  makeHeights(last + 2);
  const rand = mulberry32(seed * 31 + c * 7919);
  const meshes = [], geometries = [], trees = [], spikes = [];
  const s0 = first * STEP, s1 = last * STEP;

  // --- terrain: rows every 2 samples; no ground in the tunnel's place (the tunnel is its own mesh) ---
  const ROWS = PER_CHUNK / 2;
  const pos = [], col = [], index = [], hole = [];
  const color = new THREE.Color();
  for (let r = 0; r <= ROWS; r++) {
    const i = first + r * 2, s = i * STEP, b = biomeAt(s);
    const rx = Math.cos(hs[i]), rz = -Math.sin(hs[i]);
    for (const u of COLS) {
      const x = xs[i] + rx * u, z = zs[i] + rz * u;
      const y = groundAt(x, z, u, s, ys[i]);
      pos.push(x, y, z);
      const cc = terrainColor(color, b, s, u, y, ys[i]);
      col.push(cc.r, cc.g, cc.b);
      hole.push(Math.abs(u) < CV.hole);
    }
  }
  const N = COLS.length;
  for (let r = 0; r < ROWS; r++) {
    const inCave = biomeAt((first + r * 2 + 1) * STEP).kind === 'cave';
    for (let k = 0; k < N - 1; k++) {
      const a = r * N + k, bb = a + 1, d = a + N, e = d + 1;
      if (inCave && (hole[a] || hole[bb])) continue;
      index.push(a, bb, d, bb, e, d); // (counter-clockwise seen from above: the faces point up)
    }
  }
  const terrain = new THREE.BufferGeometry();
  terrain.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  terrain.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  terrain.setIndex(index);
  terrain.computeVertexNormals();
  geometries.push(terrain);
  meshes.push(new THREE.Mesh(terrain, terrainMat));

  // --- City: a building on each side per slot (gaps between), sky bridges across the street ---
  const towers = [], towerColors = [], bridges = [];
  for (let j = Math.floor(s0 / CI.lot); j * CI.lot < s1; j++) {
    const from = j * CI.lot;
    if (from < s0) continue;
    for (const side of [-1, 1]) {
      const lot = cityLot(from, side);
      if (!lot) continue;
      const len = CI.lot - CI.lotGap;
      towers.push(trackBox(lot.center, side * (lot.street + lot.depth / 2), 0, len, lot.depth, lot.top));
      const tall = lot.top / CI.height[1];
      towerColors.push(new THREE.Color().setHSL(0.5 + rand() * 0.1 + tall * 0.06, 0.12 + rand() * 0.15, 0.22 + rand() * 0.25 + tall * 0.08));
    }
    const br = cityBridge(j);
    if (br) bridges.push(trackBox(br.s, 0, br.y0, CI.bridgeWidth, br.half * 2 + 10, CI.bridgeThick));
  }
  if (towers.length) meshes.push(instanced(boxGeo, towerMat, towers, towerColors));
  if (bridges.length) meshes.push(instanced(boxGeo, bridgeMat, bridges));

  // --- Countryside: glowing poles at the corridor edges (left cyan, right pink), trees ---
  const every = Math.round(T.poleGap / STEP);
  [-1, 1].forEach((side, n) => {
    const list = [];
    for (let i = first; i < last; i += every) {
      const s = i * STEP;
      if (!hasPoles(s)) continue;
      const u = side * countryHalf(s);
      const x = xs[i] + Math.cos(hs[i]) * u, z = zs[i] - Math.sin(hs[i]) * u;
      const g = groundAt(x, z, u, s, ys[i]);
      list.push(tmpM.compose(tmpP.set(x, g, z), tmpQ.identity(), tmpS.set(1, ys[i] + 30 - g, 1)).clone());
    }
    if (list.length) meshes.push(instanced(poleGeo, poleMats[n], list));
  });
  const treeList = [];
  for (let n = 0; n < T.treesPerChunk; n++) {
    const i = first + Math.floor(rand() * PER_CHUNK), s = i * STEP;
    const u = (rand() * 2 - 1) * T.terrainHalf * 0.7;
    const h = 8 + rand() * 14, r = 3 + rand() * 3;
    if (biomeAt(s).w < 0.3) continue;
    const x = xs[i] + Math.cos(hs[i]) * u, z = zs[i] - Math.sin(hs[i]) * u;
    const g = groundAt(x, z, u, s, ys[i]);
    trees.push({ x, z, r, top: g + h });
    treeList.push(tmpM.compose(tmpP.set(x, g - 1, z), tmpQ.identity(), tmpS.set(r, h + 1, r)).clone());
  }
  if (treeList.length) meshes.push(instanced(treeGeo, treeMat, treeList));

  // --- Canyon: rock arches ---
  const arches = [];
  for (let j = Math.ceil((s0 - 50) / 100); j * 100 + 50 < s1; j++) {
    const a = canyonArch(j);
    if (a) arches.push(trackBox(a.s, 0, a.y0, CA.archWidth, a.half * 2, CA.archThick));
  }
  if (arches.length) meshes.push(instanced(boxGeo, archMat, arches));

  // --- Cave: the tunnel (rings every sample), its mouths, stalactites / stalagmites, crystals ---
  const caveRows = [];
  for (let i = first; i <= last; i++) {
    const s = i * STEP;
    if (biomeAt(s).kind === 'cave' || (i > 0 && biomeAt(s - STEP).kind === 'cave' && biomeAt(s).kind !== 'cave')) caveRows.push(i);
  }
  if (caveRows.length >= 2) {
    const SEG = 24, tp = [], tc = [], ti = [];
    caveRows.forEach((i, r) => {
      const s = i * STEP, ax = Math.cos(hs[i]), az = -Math.sin(hs[i]);
      const rxs = caveRx(s), rys = caveRy(s);
      for (let k = 0; k < SEG; k++) {
        const a = (k / SEG) * Math.PI * 2;
        const bump = 1 + 0.06 * Math.sin(k * 2.3 + i * 0.7) * hash(i, k, 9);
        const u = Math.cos(a) * rxs * bump, h = Math.sin(a) * rys * bump;
        tp.push(xs[i] + ax * u, ys[i] + h, zs[i] + az * u);
        const cc = CAVE_ROCK[Math.floor(hash(i, k, 10) * CAVE_ROCK.length)];
        tc.push(cc.r, cc.g, cc.b);
      }
      if (r === 0) return;
      for (let k = 0; k < SEG; k++) {
        const a0 = (r - 1) * SEG + k, a1 = (r - 1) * SEG + (k + 1) % SEG, b0 = a0 + SEG, b1 = a1 + SEG;
        ti.push(a0, b0, a1, a1, b0, b1);
      }
    });
    const tube = new THREE.BufferGeometry();
    tube.setAttribute('position', new THREE.Float32BufferAttribute(tp, 3));
    tube.setAttribute('color', new THREE.Float32BufferAttribute(tc, 3));
    tube.setIndex(ti);
    tube.computeVertexNormals();
    geometries.push(tube);
    meshes.push(new THREE.Mesh(tube, rockMat));

    // mouths: a rock face with an elliptic hole where a cave section starts / ends
    for (const i of caveRows) {
      const s = i * STEP, b = biomeAt(s);
      const isStart = b.kind === 'cave' && b.local < STEP / 2;
      const isEnd = b.kind !== 'cave';
      if (!isStart && !isEnd) continue;
      const rxs = caveRx(s), rys = caveRy(s), W = CV.hole + 8;
      const shape = new THREE.Shape([new THREE.Vector2(-W, -rys - 40), new THREE.Vector2(W, -rys - 40),
        new THREE.Vector2(W, CV.top + 6), new THREE.Vector2(-W, CV.top + 6)]);
      shape.holes.push(new THREE.Path().absellipse(0, 0, rxs, rys, 0, Math.PI * 2, false));
      const face = new THREE.ShapeGeometry(shape, 24);
      const f = frameAt(s);
      const back = new THREE.Vector3().crossVectors(f.right, UP); // (right × up = backward)
      face.applyMatrix4(new THREE.Matrix4().makeBasis(f.right, UP, back).setPosition(f.pos));
      geometries.push(face);
      meshes.push(new THREE.Mesh(face, mouthMat));
    }

    // stalactites (from the ceiling) / stalagmites (from the floor): their tips stay outside `band`
    const spikeList = [], count = Math.round(hard(CV.spikes, s0));
    for (let n = 0; n < count; n++) {
      const i = caveRows[0] + Math.floor(rand() * (caveRows.length - 1)), s = i * STEP;
      const b = biomeAt(s);
      const up = rand() < 0.55, len = 10 + rand() * 30, uRel = (rand() * 2 - 1) * 0.8;
      if (b.kind !== 'cave' || b.local < 40 || b.end - s < 40) continue;
      const rxs = caveRx(s), rys = caveRy(s), u = uRel * rxs;
      const wall = rys * Math.sqrt(1 - uRel * uRel); // tunnel wall above / below this u
      const tip = up ? Math.max(CV.band[1], wall - len) : Math.min(CV.band[0], -wall + len);
      const base = up ? wall + 2 : -wall - 2;
      if (up ? base - tip < 4 : tip - base < 4) continue; // (no room for it here)
      const x = xs[i] + Math.cos(hs[i]) * u, z = zs[i] - Math.sin(hs[i]) * u;
      const r = 2 + Math.abs(base - tip) * 0.18;
      spikes.push({ x, z, yb: ys[i] + base, yt: ys[i] + tip, r });
      // cone with its tip at y = 1: stalagmite upward, stalactite turned upside down
      tmpQ.setFromAxisAngle(new THREE.Vector3(1, 0, 0), up ? Math.PI : 0);
      spikeList.push(tmpM.compose(tmpP.set(x, ys[i] + base, z), tmpQ, tmpS.set(r, Math.abs(base - tip), r)).clone());
    }
    if (spikeList.length) meshes.push(instanced(spikeGeo, spikeMat, spikeList));
    // glowing crystals on the walls
    crystalMats.forEach((mat, n) => {
      const list = [];
      for (let k = 0; k < CV.crystals / crystalMats.length; k++) {
        const i = caveRows[0] + Math.floor(rand() * caveRows.length), s = i * STEP;
        if (biomeAt(s).kind !== 'cave') continue;
        const a = rand() * Math.PI * 2, u = Math.cos(a) * caveRx(s) * 0.97, h = Math.sin(a) * caveRy(s) * 0.97;
        const x = xs[i] + Math.cos(hs[i]) * u, z = zs[i] - Math.sin(hs[i]) * u, size = 0.8 + rand() * 1.8;
        tmpQ.setFromEuler(new THREE.Euler(rand() * 3, rand() * 3, rand() * 3));
        list.push(tmpM.compose(tmpP.set(x, ys[i] + h, z), tmpQ, tmpS.set(size, size * 2.2, size)).clone());
      }
      if (list.length) meshes.push(instanced(crystalGeo, mat, list));
    });
  }

  for (const mesh of meshes) elimGroup.add(mesh);
  chunks.set(c, { meshes, geometries, trees, spikes });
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
    base: [1 / r(900, 1200), r(0, TAU), 1 / r(300, 420), r(0, TAU)],
    cave: [1 / r(70, 110), r(0, TAU), 1 / r(60, 100), r(0, TAU)],
  };
  xs.length = ys.length = zs.length = hs.length = 0;
  updateTrack(T.startS + T.ahead, 0, Infinity); // (during the countdown)
}

// start place of a slot: all side by side on the start line, facing along the track
export function startPlace(slot) {
  const f = frameAt(T.startS);
  return { pos: f.pos.clone().addScaledVector(f.right, (slot - 3.5) * T.gridGap), dir: f.dir.clone() };
}

// is the point (step, located at `at`) inside something solid?
function solidAt(p, at) {
  const s = at.s, u = at.u, yc = at.centerY, b = biomeAt(s);
  if (b.kind === 'cave') { // inside the tunnel, or in the rock (1.5 m: the plane's size)
    const rx = caveRx(s) - 1.5, ry = caveRy(s) - 1.5, h = p.y - yc;
    if ((u / rx) ** 2 + (h / ry) ** 2 > 1) return true;
  } else if (p.y < groundAt(p.x, p.z, u, s, yc) + 1.5) return true; // ground, canyon walls
  if (b.kind === 'city') {
    const lot = cityLot(s, u < 0 ? -1 : 1);
    if (lot && Math.abs(u) > lot.street - 1.5 && Math.abs(u) < lot.street + lot.depth + 1.5 && p.y < lot.top + 1.5) return true;
    if (beamHit(cityBridge(Math.floor(s / CI.lot)), s, u, p.y, CI.bridgeWidth)) return true;
  }
  if (b.kind === 'canyon') {
    const j = Math.floor(s / 100);
    if (beamHit(canyonArch(j), s, u, p.y, CA.archWidth)) return true;
  }
  const c = Math.floor(s / T.chunk);
  for (const cc of [c - 1, c, c + 1]) {
    const chunk = chunks.get(cc);
    if (!chunk) continue;
    for (const t of chunk.trees) {
      if (p.y < t.top && (p.x - t.x) ** 2 + (p.z - t.z) ** 2 < (t.r + 1.5) ** 2) return true;
    }
    for (const k of chunk.spikes) { // cone: radius r at the base, 0 at the tip
      const lo = Math.min(k.yb, k.yt), hi = Math.max(k.yb, k.yt);
      if (p.y < lo || p.y > hi) continue;
      const rad = k.r * (Math.abs(p.y - k.yt) / (hi - lo));
      if ((p.x - k.x) ** 2 + (p.z - k.z) ** 2 < (rad + 1.5) ** 2) return true;
    }
  }
  return false;
}

// What a plane flying from `prev` to `p` hits this frame: 'crash' (something solid, only if
// `solid`), 'off' (left the corridor at the side) or null. Checked every CONFIG.crashStep m.
const step = new THREE.Vector3();
export function trackHits(prev, p, hint, solid) {
  const n = Math.max(1, Math.ceil(prev.distanceTo(p) / CONFIG.crashStep));
  for (let k = 1; k <= n; k++) {
    step.lerpVectors(prev, p, k / n);
    const at = locate(step, hint);
    hint = at.i;
    if (solid && solidAt(step, at)) return 'crash';
    if (Math.abs(at.u) > corridorAt(at.s) || at.s <= 0) return 'off'; // (above: the ceiling, main.js)
  }
  return null;
}

// shown in the 'elim' world: the track, and the ground plane follows the camera (green tint)
const SKY = scene.background.clone();
const CAVE_FOG = new THREE.Color(CV.fog);
export function showTrack(on) {
  elimGroup.visible = on;
  groundMesh.material.color.copy(on ? GROUND_TINT : new THREE.Color(0xffffff));
  if (!on) {
    groundMesh.position.set(0, 0, 0);
    scene.background.copy(SKY);
    scene.fog.color.copy(SKY);
  }
}
// every frame in the race (camera position): the ground plane follows in whole 40 m tiles (so the
// grid doesn't slide; 0.5 m lower: flat valleys of the terrain are at 0 m, they must not flicker
// against it), and deep in a cave the fog + sky get dark
let camHint = -1;
export function followGround(camPos) {
  groundMesh.position.set(Math.round(camPos.x / 40) * 40, -0.5, Math.round(camPos.z / 40) * 40);
  const at = locate(camPos, camHint);
  camHint = at.i;
  const b = biomeAt(at.s);
  const dark = b.kind === 'cave' ? smooth(Math.min(b.local, b.end - at.s) / 150) : 0;
  scene.background.copy(SKY).lerp(CAVE_FOG, dark);
  scene.fog.color.copy(scene.background);
}

// (tests)
export const trackInfo = () => ({ chunks: [...chunks.keys()], samples: ys.length });
