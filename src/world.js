// Ground, race track (pillars + rings) and the open world city with its border.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { renderer, scene, mulberry32, clamp, raceGroup, openGroup, makeObstacle, ObstacleGrid } from './core.js';

const rand = mulberry32(CONFIG.seed); // seeded: the track is the same every run

// ============================================================================
// Ground — grid texture so the ground visibly rushes by (40 m tiles; the Elimination Race moves it
// along with the camera, see trackgen.js)
// ============================================================================
export let groundMesh = null;
{
  const size = 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  g.fillStyle = '#141a33';
  g.fillRect(0, 0, size, size);
  g.strokeStyle = '#3d5bff';
  g.lineWidth = 6;
  g.strokeRect(0, 0, size, size);
  g.strokeStyle = '#22306e';
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(size / 2, 0); g.lineTo(size / 2, size);
  g.moveTo(0, size / 2); g.lineTo(size, size / 2);
  g.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(600, 600);
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();

  groundMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(24000, 24000),
    new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9 })
  );
  groundMesh.rotation.x = -Math.PI / 2;
  scene.add(groundMesh);
}

// ============================================================================
// Track — a smooth random curve through the air
// ============================================================================
const trackPoints = [];
{
  const p = new THREE.Vector3(0, 40, 0);
  let heading = 0;
  for (let i = 0; i < CONFIG.trackSegments; i++) {
    trackPoints.push(p.clone());
    // keep the first few segments straight for a clean launch
    if (i > 2) heading += (rand() - 0.5) * 1.0;
    p.x += -Math.sin(heading) * CONFIG.segmentLength;
    p.z += -Math.cos(heading) * CONFIG.segmentLength;
    p.y = clamp(p.y + (rand() - 0.5) * 50, 18, 90);
  }
}
export const track = new THREE.CatmullRomCurve3(trackPoints);
const trackLength = track.getLength();

// Dense samples for pillar placement checks
const trackSamples = track.getSpacedPoints(Math.ceil(trackLength / 10));

// ============================================================================
// Pillars — the canyon. Close objects rushing past = speed.
// ============================================================================
export const pillars = []; // obstacles (see makeObstacle), not turned
{
  const up = new THREE.Vector3(0, 1, 0);
  const side = new THREE.Vector3();
  const tooClose = (x, z, half) => {
    const minD = CONFIG.pillarMinOffset - 10 + half;
    const minD2 = minD * minD;
    for (const s of trackSamples) {
      const dx = s.x - x, dz = s.z - z;
      if (dx * dx + dz * dz < minD2) return true;
    }
    return false;
  };

  const steps = Math.floor(trackLength / CONFIG.pillarStep);
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    const pos = track.getPointAt(u);
    const tan = track.getTangentAt(u);
    side.crossVectors(tan, up).normalize();
    for (const dir of [-1, 1]) {
      const count = 1 + Math.floor(rand() * 2);
      for (let k = 0; k < count; k++) {
        const half = 4 + rand() * 8;
        const offset = CONFIG.pillarMinOffset + half +
          rand() * (CONFIG.pillarMaxOffset - CONFIG.pillarMinOffset);
        const x = pos.x + side.x * offset * dir + (rand() - 0.5) * 10;
        const z = pos.z + side.z * offset * dir + (rand() - 0.5) * 10;
        const height = 30 + rand() * 150;
        if (!tooClose(x, z, half)) pillars.push(makeObstacle(x, z, half, half, height));
      }
    }
  }

  const geo = new THREE.BoxGeometry(1, 1, 1);
  geo.translate(0, 0.5, 0); // base at y = 0
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7, flatShading: true });
  const mesh = new THREE.InstancedMesh(geo, mat, pillars.length);
  const m = new THREE.Matrix4();
  const col = new THREE.Color();
  pillars.forEach((p, i) => {
    m.makeScale(p.hx * 2, p.height, p.hz * 2);
    m.setPosition(p.x, 0, p.z);
    mesh.setMatrixAt(i, m);
    col.setHSL(0.62 + rand() * 0.12, 0.45, 0.25 + rand() * 0.25);
    mesh.setColorAt(i, col);
  });
  raceGroup.add(mesh);
}
export const raceGrid = new ObstacleGrid(pillars); // lookup grid over `pillars`

// ============================================================================
// Rings — the objective
// ============================================================================
export const rings = [];
{
  const geo = new THREE.TorusGeometry(CONFIG.ringRadius, 1.1, 10, 48);
  for (let i = 0; i < CONFIG.ringCount; i++) {
    const u = 0.04 + (i / (CONFIG.ringCount - 1)) * 0.94;
    const pos = track.getPointAt(u);
    const normal = track.getTangentAt(u).normalize();
    const mat = new THREE.MeshStandardMaterial({ color: 0x222222, emissive: 0x00e5ff, emissiveIntensity: 0.5 });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(pos);
    mesh.lookAt(pos.clone().add(normal)); // torus faces along the track
    raceGroup.add(mesh);
    rings.push({ mesh, mat, pos, normal });
  }
}

// ============================================================================
// Open World — a city of districts, enclosed by the world border
// ============================================================================
// Straight boulevards split the map into blocks. Each block holds a few districts: the
// lots nearest to a district's seed point belong to it (irregular borders), and every
// district has its own street grid angle, lot size and street width. Heights rise toward
// the center, where the two center boulevards cross in an open "Times Square" with tall
// towers and glowing billboards. Sky bridges link tall neighbours across their street.
export const buildings = []; // obstacles (see makeObstacle): the buildings, then the bridges
export const worldHalf = CONFIG.worldSize / 2;
export const openSpawn = { pos: new THREE.Vector3(0, CONFIG.spawnHeight, 0), dir: new THREE.Vector3(0, 0, -1) };
// Survival health packs: one in each corner (see survival.js); the city leaves a clear pad around them
const packOffset = worldHalf - CONFIG.healthPackInset;
export const healthPackSpots = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(
  ([sx, sz]) => new THREE.Vector3(sx * packOffset, CONFIG.healthPackHeight, sz * packOffset),
);
// Boost packs: in a narrow street of a district, evenly spread around the center (found below)
export const boostPackSpots = [];
export let cityGrid = null; // lookup grid over `buildings`
// Twin Towers' red roof lights: blink (blinkTowerLights, every frame from main.js)
const towerLightMat = new THREE.MeshBasicMaterial({ color: 0xff2020 });
export function blinkTowerLights(seconds) {
  const T = CONFIG.twinTowers;
  towerLightMat.color.setHex(seconds % T.lightBlink < T.lightOn ? 0xff2020 : 0x300606);
}

{
  const cityRand = mulberry32(CONFIG.seed + 1); // own seed, so the race track stays identical
  const rr = ([a, b]) => a + cityRand() * (b - a);
  const deg = THREE.MathUtils.degToRad;
  const [sqX, sqZ] = [CONFIG.timesSquare[0] / 2, CONFIG.timesSquare[1] / 2];

  // rectangle helpers: r = { x, z, hx, hz, c, s } (c, s = cos / sin of the angle)
  const toLocal = (r, x, z) => {
    const dx = x - r.x, dz = z - r.z;
    return [dx * r.c - dz * r.s, dx * r.s + dz * r.c];
  };
  const toWorld = (r, u, v) => [r.x + u * r.c + v * r.s, r.z - u * r.s + v * r.c];
  const rectDistance = (r, x, z) => { // top view: point to rectangle edge (0 inside)
    const [u, v] = toLocal(r, x, z);
    return Math.hypot(Math.max(0, Math.abs(u) - r.hx), Math.max(0, Math.abs(v) - r.hz));
  };
  const rectsOverlap = (a, b, gap) => { // separating axis test, with `gap` between them
    const dx = b.x - a.x, dz = b.z - a.z;
    for (const [nx, nz] of [[a.c, -a.s], [a.s, a.c], [b.c, -b.s], [b.s, b.c]]) {
      const ra = a.hx * Math.abs(nx * a.c - nz * a.s) + a.hz * Math.abs(nx * a.s + nz * a.c);
      const rb = b.hx * Math.abs(nx * b.c - nz * b.s) + b.hz * Math.abs(nx * b.s + nz * b.c);
      if (Math.abs(nx * dx + nz * dz) >= ra + rb + gap) return false;
    }
    return true;
  };
  const corners = (r) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => toWorld(r, a * r.hx, b * r.hz));
  const square = { x: 0, z: 0, hx: sqX, hz: sqZ, c: 1, s: 0 };

  // --- blocks between the boulevards ---
  const lines = [-worldHalf, ...CONFIG.boulevards, worldHalf];
  const hb = CONFIG.boulevardWidth / 2;
  const edges = [];
  for (let i = 0; i < lines.length - 1; i++) {
    edges.push([lines[i] + (i === 0 ? CONFIG.borderMargin : hb), lines[i + 1] - (i === lines.length - 2 ? CONFIG.borderMargin : hb)]);
  }
  const blocks = [];
  for (const [x0, x1] of edges) for (const [z0, z1] of edges) blocks.push({ x0, x1, z0, z1, districts: [] });
  const inBlock = (bl, x, z, m = 0) => x >= bl.x0 + m && x <= bl.x1 - m && z >= bl.z0 + m && z <= bl.z1 - m;

  // --- districts ---
  const district = (bl, x, z, angle, ox = x, oz = z) => {
    const d = { x, z, ox, oz, angle, c: Math.cos(angle), s: Math.sin(angle), L: rr(CONFIG.lotSize), S: rr(CONFIG.streetWidth), lots: new Map() };
    bl.districts.push(d);
    return d;
  };
  for (const bl of blocks) {
    const [n0, n1] = CONFIG.districtsPerBlock;
    const n = n0 + Math.floor(cityRand() * (n1 - n0 + 1));
    for (let k = 0; k < n; k++) {
      const angle = deg(CONFIG.districtAngles[Math.floor(cityRand() * CONFIG.districtAngles.length)]);
      district(bl, bl.x0 + cityRand() * (bl.x1 - bl.x0), bl.z0 + cityRand() * (bl.z1 - bl.z0), angle);
    }
    // the 4 blocks around the center: a straight district lined up with Times Square
    const cx = Math.abs(bl.x0) < Math.abs(bl.x1) ? bl.x0 : bl.x1;
    const cz = Math.abs(bl.z0) < Math.abs(bl.z1) ? bl.z0 : bl.z1;
    if (Math.abs(cx) <= hb + 1 && Math.abs(cz) <= hb + 1) {
      const sx = Math.sign(cx), sz = Math.sign(cz);
      const d = district(bl, sx * sqX, sz * sqZ, 0);
      d.ox = sx * (hb + d.L / 2);   // lots start at the boulevard ...
      d.oz = sz * (sqZ + d.L / 2);  // ... and right after the square
    }
  }
  const ownerOf = (bl, x, z) => { // nearest district seed in the block
    let best = null, bd = Infinity;
    for (const d of bl.districts) {
      const dd = (d.x - x) ** 2 + (d.z - z) ** 2;
      if (dd < bd) { bd = dd; best = d; }
    }
    return best;
  };
  const lotCenter = (d, i, j) => [d.ox + i * d.L * d.c + j * d.L * d.s, d.oz - i * d.L * d.s + j * d.L * d.c];
  const lotIndex = (d, x, z) => { // fractional lot coordinates of a world point
    const dx = x - d.ox, dz = z - d.oz;
    return [(dx * d.c - dz * d.s) / d.L, (dx * d.s + dz * d.c) / d.L];
  };
  const onPackPad = (b) => healthPackSpots.some(
    (s) => Math.abs(b.x - s.x) < CONFIG.healthPackClear + b.ex && Math.abs(b.z - s.z) < CONFIG.healthPackClear + b.ez,
  );

  const clear = CONFIG.boostPackClear;
  // narrow a building so it keeps `clear` from every boost pack; false = nothing left
  const narrowForPacks = (r) => {
    for (const p of boostPackSpots) {
      for (let tries = 0; tries < 2 && rectDistance(r, p.x, p.z) < clear - 0.01; tries++) {
        const [u, v] = toLocal(r, p.x, p.z);
        // cut back the side facing the pack, along the axis the pack is most outside of
        const alongU = Math.abs(u) - r.hx >= Math.abs(v) - r.hz;
        const pos = alongU ? u : v, half = alongU ? r.hx : r.hz;
        const sign = Math.sign(pos) || 1;
        const near = sign * (Math.abs(pos) - clear), far = -sign * half;
        if ((near - far) * sign < 12) return false; // less than 12 m left
        const mid = (near + far) / 2, newHalf = Math.abs(near - far) / 2;
        const [x, z] = alongU ? toWorld(r, mid, 0) : toWorld(r, 0, mid);
        r.x = x; r.z = z;
        if (alongU) r.hx = newHalf; else r.hz = newHalf;
      }
      if (rectDistance(r, p.x, p.z) < clear - 0.01) return false; // (0.01: rounding)
    }
    return true;
  };
  // angle-0 buildings reaching into Times Square are cut back; others are dropped
  const keepOutOfSquare = (r) => {
    const m = 8;
    const X = sqX + m, Z = sqZ + m;
    if (!rectsOverlap(r, square, m)) return true;
    if (r.angle !== 0) return false;
    const px = X - (Math.abs(r.x) - r.hx), pz = Z - (Math.abs(r.z) - r.hz);
    if (px <= pz) {
      const sgn = Math.sign(r.x), far = r.x + sgn * r.hx, near = sgn * X;
      r.x = (near + far) / 2; r.hx = Math.abs(far - near) / 2;
    } else {
      const sgn = Math.sign(r.z), far = r.z + sgn * r.hz, near = sgn * Z;
      r.z = (near + far) / 2; r.hz = Math.abs(far - near) / 2;
    }
    return r.hx >= 8 && r.hz >= 8;
  };

  // --- buildings ---
  const BUCKET = 150; // placed buildings by area, for the overlap test
  const placed = new Map();
  const bucketKeys = (r, pad) => {
    const keys = [];
    const ex = Math.abs(r.c) * r.hx + Math.abs(r.s) * r.hz + pad, ez = Math.abs(r.s) * r.hx + Math.abs(r.c) * r.hz + pad;
    for (let i = Math.floor((r.x - ex) / BUCKET); i <= Math.floor((r.x + ex) / BUCKET); i++) {
      for (let j = Math.floor((r.z - ez) / BUCKET); j <= Math.floor((r.z + ez) / BUCKET); j++) keys.push(i * 100003 + j);
    }
    return keys;
  };
  const heightAtDistance = (dist) => {
    const f = clamp(dist / CONFIG.heightFalloff, 0, 1);
    return CONFIG.heightEdge + (CONFIG.heightCenter - CONFIG.heightEdge) * (1 - f) ** CONFIG.heightCurve;
  };
  const rects = []; // buildings before they become obstacles
  // try to place r (full size, then smaller); true = placed. Gets its height here.
  const place = (r, bl) => {
    if (!keepOutOfSquare(r)) return false;
    const fullX = r.hx, fullZ = r.hz;
    for (const f of [1, 0.75, 0.55]) {
      r.hx = fullX * f; r.hz = fullZ * f;
      if (r.hx < 6 || r.hz < 6) return false;
      if (corners(r).some(([cx, cz]) => !inBlock(bl, cx, cz))) continue; // stays off the boulevards
      const ext = { ex: Math.abs(r.c) * r.hx + Math.abs(r.s) * r.hz, ez: Math.abs(r.s) * r.hx + Math.abs(r.c) * r.hz };
      if (onPackPad({ x: r.x, z: r.z, ...ext })) return false;
      const gap = CONFIG.buildingGap - 0.01; // (0.01: rounding, so an exactly 50 m street fits)
      if (bucketKeys(r, gap).some((k) => (placed.get(k) || []).some((o) => rectsOverlap(r, o, gap)))) continue;
      for (const k of bucketKeys(r, 0)) { if (!placed.has(k)) placed.set(k, []); placed.get(k).push(r); }
      // height: rises toward the center; the towers around Times Square are the tallest
      let height = heightAtDistance(Math.hypot(r.x, r.z)) * r.jitter;
      if (rectDistance(square, r.x, r.z) - Math.max(r.hx, r.hz) < CONFIG.timesSquareReach) {
        height = Math.max(height, CONFIG.buildingMaxHeight * CONFIG.timesSquareTowers * rr([0.9, 1.05]));
      }
      r.height = clamp(height, CONFIG.buildingMinHeight, CONFIG.buildingMaxHeight);
      rects.push(r);
      return true;
    }
    return false;
  };
  // frontage: a row of buildings lined up along every edge of every block (the boulevards' walls)
  for (const bl of blocks) {
    const sides = [ // [along from, along to, fixed edge, inward sign, runs along x?]
      [bl.x0, bl.x1, bl.z0, 1, true], [bl.x0, bl.x1, bl.z1, -1, true],
      [bl.z0, bl.z1, bl.x0, 1, false], [bl.z0, bl.z1, bl.x1, -1, false],
    ];
    for (const [from, to, edge, inward, alongX] of sides) {
      let cur = from + cityRand() * 10;
      while (to - cur > 20) {
        const w = Math.min(rr(CONFIG.frontageWidth), to - cur);
        const depth = rr(CONFIG.frontageDepth);
        const a = cur + w / 2, b = edge + inward * depth / 2;
        const r = alongX
          ? { x: a, z: b, hx: w / 2, hz: depth / 2, angle: 0, c: 1, s: 0, jitter: rr(CONFIG.heightJitter) }
          : { x: b, z: a, hx: depth / 2, hz: w / 2, angle: 0, c: 1, s: 0, jitter: rr(CONFIG.heightJitter) };
        place(r, bl);
        cur += w + rr(CONFIG.frontageGap);
      }
    }
  }
  for (const bl of blocks) {
    for (const d of bl.districts) {
      // lot range covering the block
      let i0 = Infinity, i1 = -Infinity, j0 = Infinity, j1 = -Infinity;
      for (const [x, z] of [[bl.x0, bl.z0], [bl.x1, bl.z0], [bl.x0, bl.z1], [bl.x1, bl.z1]]) {
        const [fi, fj] = lotIndex(d, x, z);
        i0 = Math.min(i0, Math.floor(fi) - 1); i1 = Math.max(i1, Math.ceil(fi) + 1);
        j0 = Math.min(j0, Math.floor(fj) - 1); j1 = Math.max(j1, Math.ceil(fj) + 1);
      }
      const maxHalf = (d.L - d.S) / 2;
      for (let i = i0; i <= i1; i++) {
        for (let j = j0; j <= j1; j++) {
          const [x, z] = lotCenter(d, i, j);
          if (!inBlock(bl, x, z) || ownerOf(bl, x, z) !== d) continue;
          if (cityRand() > CONFIG.buildingChance) continue;
          const r = {
            x, z, hx: maxHalf * rr(CONFIG.buildingFill), hz: maxHalf * rr(CONFIG.buildingFill),
            angle: d.angle, c: d.c, s: d.s, jitter: rr(CONFIG.heightJitter),
          };
          if (!place(r, bl)) continue;
          r.lot = [d, i, j];
          d.lots.set(`${i},${j}`, r);
        }
      }
    }
  }
  // --- boost pack spots: in the street between two buildings of a district that face each
  // other, near evenly spread points around the center. Then every building closer than
  // boostPackClear is narrowed (the street bulges there); one with too little left goes.
  const facing = (a, b, alongU) => { // street between a and b (same angle): [x, z, gap, overlap] or null
    const [bu, bv] = toLocal(a, b.x, b.z);
    const along = alongU ? bu : bv, side = alongU ? bv : bu;
    const aAlong = alongU ? a.hx : a.hz, bAlong = alongU ? b.hx : b.hz;
    const aSide = alongU ? a.hz : a.hx, bSide = alongU ? b.hz : b.hx;
    const gap = along - bAlong - aAlong;
    const lo = Math.max(-aSide, side - bSide), hi = Math.min(aSide, side + bSide);
    const midAlong = aAlong + gap / 2, midSide = (lo + hi) / 2;
    const [x, z] = alongU ? toWorld(a, midAlong, midSide) : toWorld(a, midSide, midAlong);
    return { x, z, gap, overlap: hi - lo, aSize: 2 * aAlong, bSize: 2 * bAlong };
  };
  // the 8 normal spots on a ring, then the multiplayer extras: pairs on opposite sides,
  // the pairs 60° apart (15° off the boulevards)
  const targets = [];
  for (let k = 0; k < CONFIG.boostPackCount; k++) {
    const a = ((k + 0.5) / CONFIG.boostPackCount) * Math.PI * 2;
    targets.push([Math.cos(a) * CONFIG.boostPackRadius, Math.sin(a) * CONFIG.boostPackRadius]);
  }
  CONFIG.boostPackExtra.forEach((_, k) => {
    for (const half of [0, Math.PI]) {
      const a = THREE.MathUtils.degToRad(15 + k * 60) + half;
      targets.push([Math.cos(a) * CONFIG.boostPackExtraRadius, Math.sin(a) * CONFIG.boostPackExtraRadius]);
    }
  });
  for (const [tx, tz] of targets) {
    let best = null;
    for (const bl of blocks) {
      if (!inBlock(bl, tx, tz, -400)) continue;
      for (const d of bl.districts) {
        for (const r of d.lots.values()) {
          const [, i, j] = r.lot;
          for (const [di, dj] of [[1, 0], [0, 1]]) {
            const o = d.lots.get(`${i + di},${j + dj}`);
            if (!o) continue;
            const f = facing(r, o, di === 1);
            if (f.gap < 10 || f.overlap < 30) continue; // a real street with walls on both sides
            const cut = clear - f.gap / 2;                // both get narrowed by this much ...
            if (Math.min(f.aSize, f.bSize) - cut < 14) continue; // ... and must keep 14 m
            const dist = Math.hypot(f.x - tx, f.z - tz);
            if (!best || dist < best.dist) best = { dist, x: f.x, z: f.z };
          }
        }
      }
    }
    boostPackSpots.push(new THREE.Vector3(best.x, CONFIG.healthPackHeight, best.z));
  }
  for (const r of rects) r.removed = !narrowForPacks(r);
  // the Twin Towers' plaza: buildings there go (after everything above, so the rest stays the same)
  const TT = CONFIG.twinTowers;
  for (const r of rects) r.cleared = rectDistance(r, TT.x, TT.z) < TT.plaza;

  for (const r of rects) if (!r.removed && !r.cleared) buildings.push(makeObstacle(r.x, r.z, r.hx, r.hz, r.height, r.angle));

  // --- sky bridges: between tall neighbours of the same district, across their street ---
  const bridgeRects = [];
  for (const bl of blocks) {
    for (const d of bl.districts) {
      for (const a of d.lots.values()) {
        const [, i, j] = a.lot;
        for (const [di, dj] of [[1, 0], [0, 1]]) {
          const b = d.lots.get(`${i + di},${j + dj}`);
          if (!b || a.removed || b.removed || Math.min(a.height, b.height) < CONFIG.bridgeMinHeight) continue;
          const centerFactor = clamp(1 - Math.hypot(a.x, a.z) / CONFIG.heightFalloff, 0, 1);
          if (cityRand() > CONFIG.bridgeChance * centerFactor) continue;
          // in a's frame: along = toward b, side = across
          const [bu, bv] = toLocal(a, b.x, b.z);
          const along = di ? bu : bv, side = di ? bv : bu;
          const aAlong = di ? a.hx : a.hz, bAlong = di ? b.hx : b.hz;
          const aSide = di ? a.hz : a.hx, bSide = di ? b.hz : b.hx;
          const gap = along - bAlong - aAlong;
          if (gap < 5 || gap > 70) continue; // (streets are 50–60 m)
          const lo = Math.max(-aSide, side - bSide), hi = Math.min(aSide, side + bSide);
          if (hi - lo < CONFIG.bridgeWidth + 4) continue; // the facing walls must overlap enough
          const midAlong = aAlong + gap / 2, midSide = (lo + hi) / 2;
          const [x, z] = di ? toWorld(a, midAlong, midSide) : toWorld(a, midSide, midAlong);
          const halfLen = gap / 2 + 2, halfW = CONFIG.bridgeWidth / 2; // 2 m into each wall
          const br = { x, z, hx: di ? halfLen : halfW, hz: di ? halfW : halfLen, angle: d.angle, c: d.c, s: d.s };
          if (boostPackSpots.some((p) => rectDistance(br, p.x, p.z) < clear)) continue;
          const y0 = Math.min(a.height, b.height) * rr([0.4, 0.7]);
          if (a.cleared || b.cleared) continue; // (checked last: same random numbers as before)
          bridgeRects.push(br);
          const o = makeObstacle(x, z, br.hx, br.hz, y0 + CONFIG.bridgeThickness, d.angle, y0);
          o.bridge = true;
          buildings.push(o);
        }
      }
    }
  }
  // --- Twin Towers: two towers side by side, the gap facing the center, a sky bridge between ---
  const toCenter = new THREE.Vector2(-TT.x, -TT.z).normalize();
  const side = new THREE.Vector2(-toCenter.y, toCenter.x); // along the pair
  const ttAngle = Math.atan2(-side.y, side.x);             // local u axis = along the pair
  const twinTowers = [-1, 1].map((k) => {
    const off = k * (TT.size + TT.gap) / 2;
    const o = makeObstacle(TT.x + side.x * off, TT.z + side.y * off, TT.size / 2, TT.size / 2, TT.height, ttAngle);
    o.landmark = true;
    buildings.push(o);
    return o;
  });
  {
    const o = makeObstacle(TT.x, TT.z, TT.gap / 2 + 2, TT.bridgeWidth / 2, TT.bridgeY + TT.bridgeThickness, ttAngle, TT.bridgeY);
    o.bridge = true; // (drawn with the other sky bridges)
    buildings.push(o);
  }
  cityGrid = new ObstacleGrid(buildings);

  // --- meshes ---
  const UP = new THREE.Vector3(0, 1, 0);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3();
  const col = new THREE.Color();
  const boxGeo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0); // base at y = 0
  const towers = buildings.filter((o) => !o.bridge && !o.landmark);
  const bridges = buildings.filter((o) => o.bridge);
  const towerMesh = new THREE.InstancedMesh(boxGeo,
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, flatShading: true }), towers.length);
  towers.forEach((o, i) => {
    m.compose(pos.set(o.x, 0, o.z), q.setFromAxisAngle(UP, o.angle), scl.set(o.hx * 2, o.height, o.hz * 2));
    towerMesh.setMatrixAt(i, m);
    const tall = o.height / CONFIG.buildingMaxHeight; // taller = a bit bluer and lighter
    col.setHSL(0.5 + cityRand() * 0.1 + tall * 0.06, 0.12 + cityRand() * 0.15, 0.22 + cityRand() * 0.25 + tall * 0.08);
    towerMesh.setColorAt(i, col);
  });
  openGroup.add(towerMesh);
  if (bridges.length) {
    const bridgeMesh = new THREE.InstancedMesh(boxGeo, new THREE.MeshStandardMaterial({
      color: 0x8fb4ff, emissive: 0x1d3a80, emissiveIntensity: 0.6, metalness: 0.5, roughness: 0.3, flatShading: true,
    }), bridges.length);
    bridges.forEach((o, i) => {
      m.compose(pos.set(o.x, o.y0, o.z), q.setFromAxisAngle(UP, o.angle), scl.set(o.hx * 2, o.height - o.y0, o.hz * 2));
      bridgeMesh.setMatrixAt(i, m);
    });
    openGroup.add(bridgeMesh);
  }

  // Twin Towers: dark glass with glowing vertical light stripes, red lights on the roofs
  {
    const c = document.createElement('canvas');
    c.width = 64; c.height = 512;
    const g = c.getContext('2d');
    const tr = mulberry32(CONFIG.seed + 20);
    g.fillStyle = '#16202c';
    g.fillRect(0, 0, 64, 512);
    for (let y = 0; y < 512; y += 16) { // floors, some windows lit
      g.fillStyle = 'rgba(120, 170, 220, 0.10)';
      g.fillRect(0, y, 64, 1);
      for (let x = 1; x < 64; x += 8) {
        if (tr() < 0.18) { g.fillStyle = `rgba(255, 220, 160, ${0.25 + tr() * 0.35})`; g.fillRect(x + 1, y + 4, 4, 8); }
      }
    }
    for (let x = 0; x < 64; x += 8) { // the vertical light stripes
      g.fillStyle = 'rgba(160, 215, 255, 0.85)';
      g.fillRect(x, 0, 1, 512);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    const sideMat = new THREE.MeshStandardMaterial({
      map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.55, roughness: 0.35, metalness: 0.4,
    });
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x1c2733, roughness: 0.6, flatShading: true });
    const geo = new THREE.BoxGeometry(TT.size, TT.height, TT.size).translate(0, TT.height / 2, 0);
    const lightGeo = new THREE.BoxGeometry(2.5, 2.5, 2.5);
    for (const o of twinTowers) {
      const mesh = new THREE.Mesh(geo, [sideMat, sideMat, roofMat, roofMat, sideMat, sideMat]); // +x -x +y -y +z -z
      mesh.position.set(o.x, 0, o.z);
      mesh.rotation.y = o.angle;
      openGroup.add(mesh);
      const h = TT.size / 2 - 3;
      for (const [u, v] of [[-h, -h], [h, -h], [h, h], [-h, h]]) {
        const light = new THREE.Mesh(lightGeo, towerLightMat);
        light.position.set(o.x + u * o.c + v * o.s, TT.height + 1.25, o.z - u * o.s + v * o.c);
        openGroup.add(light);
      }
    }
  }

  // --- billboards: glowing abstract neon panels on faces toward the center ---
  const palettes = [
    ['#ff2a6d', '#ffd23f'], ['#05d9e8', '#d1f7ff'], ['#ff9f1c', '#ff3cac'],
    ['#7b2ff7', '#00f5d4'], ['#f9f871', '#ff6f91'], ['#00ff9f', '#3d5bff'],
  ];
  const billboardTexture = (k) => {
    const c = document.createElement('canvas');
    c.width = 128; c.height = 256;
    const g = c.getContext('2d');
    const [p1, p2] = palettes[k];
    const tr = mulberry32(CONFIG.seed + 10 + k);
    g.fillStyle = '#12061f';
    g.fillRect(0, 0, 128, 256);
    if (k % 3 === 0) { // bands
      for (let y = 8; y < 248; y += 24) {
        const gr = g.createLinearGradient(0, 0, 128, 0);
        gr.addColorStop(0, p1); gr.addColorStop(1, p2);
        g.fillStyle = gr;
        g.fillRect(8, y, 112 * (0.3 + tr() * 0.7), 14);
      }
    } else if (k % 3 === 1) { // blocks
      for (let y = 8; y < 248; y += 20) {
        for (let x = 8; x < 120; x += 20) {
          g.globalAlpha = 0.25 + tr() * 0.75;
          g.fillStyle = tr() < 0.5 ? p1 : p2;
          g.fillRect(x, y, 16, 16);
        }
      }
      g.globalAlpha = 1;
    } else { // circle + stripes
      g.fillStyle = p1;
      g.beginPath(); g.arc(64, 80, 46, 0, Math.PI * 2); g.fill();
      g.fillStyle = p2;
      for (let y = 150; y < 248; y += 16) g.fillRect(12, y, 104, 8);
    }
    g.strokeStyle = p2;
    g.lineWidth = 6;
    g.strokeRect(3, 3, 122, 250);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  };
  const boards = palettes.map(() => []); // matrices per texture
  const faces = [ // local outward normal (u, v), face width axis, yaw of a +Z-facing plane
    { n: [1, 0], yaw: Math.PI / 2 }, { n: [-1, 0], yaw: -Math.PI / 2 },
    { n: [0, 1], yaw: 0 }, { n: [0, -1], yaw: Math.PI },
  ];
  for (const o of towers) {
    const dist = Math.hypot(o.x, o.z);
    if (dist > CONFIG.billboardRange || dist < 1) continue;
    for (const f of faces) {
      const [nu, nv] = f.n;
      const [wx, wz] = [nu * o.c + nv * o.s, -nu * o.s + nv * o.c]; // outward normal in the world
      if ((wx * -o.x + wz * -o.z) / dist < 0.25 || cityRand() > 0.85) continue; // faces the center?
      const faceW = 2 * (nu ? o.hz : o.hx);
      const depth = nu ? o.hx : o.hz;
      let y = 10 + cityRand() * 12;
      const count = 1 + Math.floor(cityRand() * 3);
      for (let k = 0; k < count; k++) {
        const w = faceW * (0.5 + cityRand() * 0.4);
        const h = clamp(w * (0.35 + cityRand() * 0.75), 8, 45);
        if (y + h > Math.min(o.height - 4, 160)) break;
        const slide = (cityRand() - 0.5) * (faceW - w);
        const u = nu ? nu * (depth + 0.6) : slide, v = nv ? nv * (depth + 0.6) : slide;
        m.compose(pos.set(o.x + u * o.c + v * o.s, y + h / 2, o.z - u * o.s + v * o.c),
          q.setFromAxisAngle(UP, o.angle + f.yaw), scl.set(w, h, 1));
        boards[Math.floor(cityRand() * palettes.length)].push(m.clone());
        y += h + 3 + cityRand() * 7;
      }
    }
  }
  const boardGeo = new THREE.PlaneGeometry(1, 1);
  boards.forEach((list, k) => {
    if (!list.length) return;
    const mesh = new THREE.InstancedMesh(boardGeo, new THREE.MeshBasicMaterial({ map: billboardTexture(k) }), list.length);
    list.forEach((mm, i) => mesh.setMatrixAt(i, mm));
    openGroup.add(mesh);
  });
}

// World border: 4 walls + ceiling with a glowing grid; fades in as you get close.
// fog: false so it stays visible from far away.
function makeBorderTexture(repeatX, repeatY) {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  g.fillStyle = 'rgba(255, 42, 109, 0.25)';
  g.fillRect(0, 0, size, size);
  g.strokeStyle = '#ff2a6d';
  g.lineWidth = 6;
  g.strokeRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  return tex;
}
const borderMatOptions = { transparent: true, side: THREE.DoubleSide, depthWrite: false, fog: false };
export const borderWallMat = new THREE.MeshBasicMaterial({
  ...borderMatOptions, map: makeBorderTexture(CONFIG.worldSize / 100, CONFIG.worldCeiling / 100),
});
export const borderCeilMat = new THREE.MeshBasicMaterial({
  ...borderMatOptions, map: makeBorderTexture(CONFIG.worldSize / 100, CONFIG.worldSize / 100),
});
{
  const wallGeo = new THREE.PlaneGeometry(CONFIG.worldSize, CONFIG.worldCeiling);
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2;
    const wall = new THREE.Mesh(wallGeo, borderWallMat);
    wall.position.set(Math.sin(a) * worldHalf, CONFIG.worldCeiling / 2, Math.cos(a) * worldHalf);
    wall.rotation.y = a; // plane faces along (sin a, 0, cos a), i.e. toward/away from the center
    openGroup.add(wall);
  }
  const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(CONFIG.worldSize, CONFIG.worldSize), borderCeilMat);
  ceiling.rotation.x = -Math.PI / 2;
  ceiling.position.y = CONFIG.worldCeiling;
  openGroup.add(ceiling);
}
// Race + Elimination Race: the same ceiling (no walls), following the camera in whole 100 m steps
// (one grid square), so the grid doesn't slide
export const skyCeiling = new THREE.Mesh(new THREE.PlaneGeometry(CONFIG.worldSize, CONFIG.worldSize), borderCeilMat);
skyCeiling.rotation.x = -Math.PI / 2;
skyCeiling.position.y = CONFIG.worldCeiling;
skyCeiling.visible = false;
scene.add(skyCeiling);
export function followCeiling(camPos) {
  skyCeiling.position.x = Math.round(camPos.x / 100) * 100;
  skyCeiling.position.z = Math.round(camPos.z / 100) * 100;
}

// distance from p to the nearest wall / to the ceiling (negative = outside)
export const wallDistance = (p) => worldHalf - Math.max(Math.abs(p.x), Math.abs(p.z));
export const ceilingDistance = (p) => CONFIG.worldCeiling - p.y;
