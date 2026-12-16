// Renderer, scene, camera, lights, map groups and small shared helpers.
import * as THREE from 'three';
import { CONFIG } from './config.js';

// ============================================================================
// Basics
// ============================================================================
const SKY = 0x0b1026;

export const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
document.body.appendChild(renderer.domElement);

export const scene = new THREE.Scene();
scene.background = new THREE.Color(SKY);
scene.fog = new THREE.Fog(SKY, CONFIG.fogNear, CONFIG.fogFar);

export const camera = new THREE.PerspectiveCamera(CONFIG.fovMin, window.innerWidth / window.innerHeight, 0.1, 7000);
scene.add(camera);

scene.add(new THREE.HemisphereLight(0x8fb4ff, 0x1a0f2e, 1.1));
const sun = new THREE.DirectionalLight(0xffe2c0, 1.6);
sun.position.set(300, 500, 200);
scene.add(sun);

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// Seeded random so the track is the same every run
export function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const damp = (rate, dt) => 1 - Math.exp(-rate * dt); // frame-rate independent lerp factor

// Each mode has its own map; only the active one is visible
export const raceGroup = new THREE.Group();
export const openGroup = new THREE.Group();
scene.add(raceGroup, openGroup);

// ============================================================================
// Shared helpers
// ============================================================================
// soft round glow texture: explosion particles, fireballs, rocket flames, laser impact
export const sparkTex = (() => {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
  grad.addColorStop(0.35, 'rgba(255, 255, 255, 0.6)');
  grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
})();

export const paint = (color, metalness = 0.4, roughness = 0.4) =>
  new THREE.MeshStandardMaterial({ color, metalness, roughness });

export const V = (x, y, z) => new THREE.Vector3(x, y, z);

// ray vs. axis-aligned box; returns the entry distance or null
export function rayBox(o, d, minX, minY, minZ, maxX, maxY, maxZ) {
  let tmin = 0;
  let tmax = Infinity;
  const axes = [[o.x, d.x, minX, maxX], [o.y, d.y, minY, maxY], [o.z, d.z, minZ, maxZ]];
  for (const [oa, da, mn, mx] of axes) {
    if (Math.abs(da) < 1e-9) {
      if (oa < mn || oa > mx) return null;
    } else {
      let t1 = (mn - oa) / da;
      let t2 = (mx - oa) / da;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) return null;
    }
  }
  return tmin;
}

// ============================================================================
// Obstacles — boxes standing on y0 (0 = ground; bridges float) up to `height`,
// footprint centered on (x, z) with half sizes hx / hz, turned by `angle` around the
// vertical axis (same as a mesh's rotation.y). ex / ez = half size of the axis-aligned
// bounding box, for quick rejects and the lookup grid.
// ============================================================================
export function makeObstacle(x, z, hx, hz, height, angle = 0, y0 = 0) {
  const c = Math.cos(angle), s = Math.sin(angle);
  return {
    x, z, hx, hz, height, y0, angle, c, s,
    ex: Math.abs(c) * hx + Math.abs(s) * hz,
    ez: Math.abs(s) * hx + Math.abs(c) * hz,
    mark: 0, // ray queries: already tested in this query
  };
}

// is (x, z) inside the footprint, grown by pad on every side?
export function inFootprint(o, x, z, pad = 0) {
  const dx = x - o.x, dz = z - o.z;
  if (Math.abs(dx) > o.ex + pad || Math.abs(dz) > o.ez + pad) return false;
  return Math.abs(dx * o.c - dz * o.s) < o.hx + pad && Math.abs(dx * o.s + dz * o.c) < o.hz + pad;
}

// is the point inside the obstacle, grown by pad (sides + below) and padTop (above)?
export function pointInObstacle(o, x, y, z, pad = 0, padTop = pad) {
  return y < o.height + padTop && y >= o.y0 - pad && inFootprint(o, x, z, pad);
}

const slabT = [0, 0];
function slab(oa, da, mn, mx) {
  if (Math.abs(da) < 1e-9) return oa >= mn && oa <= mx;
  let t1 = (mn - oa) / da, t2 = (mx - oa) / da;
  if (t1 > t2) { const k = t1; t1 = t2; t2 = k; }
  if (t1 > slabT[0]) slabT[0] = t1;
  if (t2 < slabT[1]) slabT[1] = t2;
  return slabT[0] <= slabT[1];
}

// ray (origin o, unit direction d) vs. obstacle: entry distance (0 if inside) or null
export function rayObstacle(ob, o, d) {
  const rx = o.x - ob.x, rz = o.z - ob.z;
  slabT[0] = 0; slabT[1] = Infinity;
  if (!slab(rx * ob.c - rz * ob.s, d.x * ob.c - d.z * ob.s, -ob.hx, ob.hx)) return null;
  if (!slab(o.y, d.y, ob.y0, ob.height)) return null;
  if (!slab(rx * ob.s + rz * ob.c, d.x * ob.s + d.z * ob.c, -ob.hz, ob.hz)) return null;
  return slabT[0];
}

// Lookup grid: every cell lists the obstacles whose bounding box touches it, so a check
// only looks at the obstacles near a point, or in the cells along a ray.
export class ObstacleGrid {
  constructor(list, cell = 100) {
    this.list = list;
    this.cell = cell;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    this.top = 0;
    for (const o of list) {
      minX = Math.min(minX, o.x - o.ex); maxX = Math.max(maxX, o.x + o.ex);
      minZ = Math.min(minZ, o.z - o.ez); maxZ = Math.max(maxZ, o.z + o.ez);
      this.top = Math.max(this.top, o.height);
    }
    if (!list.length) { minX = minZ = 0; maxX = maxZ = 1; }
    this.x0 = minX - 1;
    this.z0 = minZ - 1;
    this.nx = Math.max(1, Math.ceil((maxX + 1 - this.x0) / cell));
    this.nz = Math.max(1, Math.ceil((maxZ + 1 - this.z0) / cell));
    this.cells = Array.from({ length: this.nx * this.nz }, () => []);
    this.stamp = 0;
    for (const o of list) {
      const i0 = this.ci(o.x - o.ex), i1 = this.ci(o.x + o.ex);
      const j0 = this.cj(o.z - o.ez), j1 = this.cj(o.z + o.ez);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) this.cells[j * this.nx + i].push(o);
    }
  }
  ci(x) { return clamp(Math.floor((x - this.x0) / this.cell), 0, this.nx - 1); }
  cj(z) { return clamp(Math.floor((z - this.z0) / this.cell), 0, this.nz - 1); }

  // calls fn(o) for the obstacles in the cells touching the square around (x, z); fn true = stop
  // (an obstacle in several cells can come more than once)
  near(x, z, r, fn) {
    if (x + r < this.x0 || z + r < this.z0 || x - r > this.x0 + this.nx * this.cell || z - r > this.z0 + this.nz * this.cell) return false;
    const i0 = this.ci(x - r), i1 = this.ci(x + r), j0 = this.cj(z - r), j1 = this.cj(z + r);
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        for (const o of this.cells[j * this.nx + i]) if (fn(o)) return true;
      }
    }
    return false;
  }

  // is the point inside any obstacle (grown by pad on the sides + below, padTop above)?
  pointHits(x, y, z, pad = 0, padTop = pad) {
    if (y >= this.top + padTop) return false;
    return this.near(x, z, pad, (o) => pointInObstacle(o, x, y, z, pad, padTop));
  }

  // top of the tallest obstacle whose footprint comes within r of (x, z) (horizontally); 0 = none
  maxTopNear(x, z, r) {
    let top = 0;
    this.near(x, z, r, (o) => { if (o.height > top && inFootprint(o, x, z, r)) top = o.height; });
    return top;
  }

  // nearest obstacle hit along the ray (origin o, unit direction d) within maxDist, or null.
  // Walks the grid cells the ray crosses (top view), nearest first.
  rayHit(o, d, maxDist) {
    const cell = this.cell;
    let t0 = 0, t1 = maxDist;
    const gx1 = this.x0 + this.nx * cell, gz1 = this.z0 + this.nz * cell;
    if (Math.abs(d.x) < 1e-9) { if (o.x < this.x0 || o.x >= gx1) return null; }
    else {
      let a = (this.x0 - o.x) / d.x, b = (gx1 - o.x) / d.x;
      if (a > b) { const k = a; a = b; b = k; }
      t0 = Math.max(t0, a); t1 = Math.min(t1, b);
    }
    if (Math.abs(d.z) < 1e-9) { if (o.z < this.z0 || o.z >= gz1) return null; }
    else {
      let a = (this.z0 - o.z) / d.z, b = (gz1 - o.z) / d.z;
      if (a > b) { const k = a; a = b; b = k; }
      t0 = Math.max(t0, a); t1 = Math.min(t1, b);
    }
    if (t0 > t1) return null;
    const stamp = ++this.stamp;
    let i = this.ci(o.x + d.x * t0), j = this.cj(o.z + d.z * t0);
    const stepI = d.x > 0 ? 1 : -1, stepJ = d.z > 0 ? 1 : -1;
    const dX = Math.abs(d.x) < 1e-9 ? Infinity : cell / Math.abs(d.x);
    const dZ = Math.abs(d.z) < 1e-9 ? Infinity : cell / Math.abs(d.z);
    let tX = dX === Infinity ? Infinity : (this.x0 + (i + (stepI > 0 ? 1 : 0)) * cell - o.x) / d.x;
    let tZ = dZ === Infinity ? Infinity : (this.z0 + (j + (stepJ > 0 ? 1 : 0)) * cell - o.z) / d.z;
    let best = null;
    for (;;) {
      for (const ob of this.cells[j * this.nx + i]) {
        if (ob.mark === stamp) continue;
        ob.mark = stamp;
        const t = rayObstacle(ob, o, d);
        if (t !== null && t <= maxDist && (best === null || t < best)) best = t;
      }
      const exit = Math.min(tX, tZ);
      if (best !== null && best <= exit) return best; // nothing in a later cell can be closer
      if (exit > t1) return best;
      if (tX < tZ) { i += stepI; tX += dX; if (i < 0 || i >= this.nx) return best; }
      else { j += stepJ; tZ += dZ; if (j < 0 || j >= this.nz) return best; }
    }
  }
}
