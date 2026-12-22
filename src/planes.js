// The player ship and the plane skins (look, speeds, weapon).
import * as THREE from 'three';
import { renderer, scene, paint, V } from './core.js';
import { skinSelect, skinStatsEl } from './dom.js';
import { isUnlocked, inMultiplayer } from './rewards.js';

// ============================================================================
// Ship + skins (each plane: own look, speeds and weapon — see SKINS)
// ============================================================================
export const ship = new THREE.Group();
export const shipModel = new THREE.Group(); // gets visual bank + menu spin; ship gets the flight rotation
ship.add(shipModel);
scene.add(ship);

// shared by all skins: engine glows change color/size with boost (see updateEffects)
export const engineMat = new THREE.MeshBasicMaterial({ color: 0xff8a2a });
const glassMat = new THREE.MeshStandardMaterial({
  color: 0x7fe3ff, emissive: 0x0a3a55, metalness: 0.1, roughness: 0.05,
});

// --- gold skins: polished metal needs something to reflect, so they get a small
// "studio" environment (dark sky, warm bright horizon, a few lights). Only gold
// materials use it; the rest of the scene looks exactly as before.
const goldEnv = (() => {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const g = c.getContext('2d');
  const sky = g.createLinearGradient(0, 0, 0, 256);
  sky.addColorStop(0, '#2a3358');
  sky.addColorStop(0.22, '#8c90b4');
  sky.addColorStop(0.4, '#fff0cc');
  sky.addColorStop(0.5, '#ffe6a8');
  sky.addColorStop(0.56, '#c88a3a');
  sky.addColorStop(0.7, '#3a2818');
  sky.addColorStop(1, '#0c0906');
  g.fillStyle = sky;
  g.fillRect(0, 0, 512, 256);
  g.fillStyle = 'rgba(255, 250, 235, 0.55)'; // soft light strips overhead: highlights on flat parts
  g.fillRect(0, 22, 512, 10);
  g.fillRect(0, 58, 512, 6);
  for (const [x, y, r] of [[70, 70, 34], [250, 46, 44], [410, 84, 30], [330, 150, 18]]) {
    const spot = g.createRadialGradient(x, y, 0, x, y, r);
    spot.addColorStop(0, 'rgba(255, 255, 255, 1)');
    spot.addColorStop(1, 'rgba(255, 255, 255, 0)');
    g.fillStyle = spot;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.mapping = THREE.EquirectangularReflectionMapping;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromEquirectangular(tex).texture;
  pmrem.dispose();
  tex.dispose();
  return env;
})();
export const goldMat = new THREE.MeshStandardMaterial({
  color: 0xffc94d, metalness: 1, roughness: 0.2, envMap: goldEnv, envMapIntensity: 1.4,
});
const blackChromeMat = new THREE.MeshStandardMaterial({
  color: 0x202024, metalness: 1, roughness: 0.12, envMap: goldEnv, envMapIntensity: 1.0,
});
const goldGlassMat = new THREE.MeshStandardMaterial({
  color: 0xffcf7a, emissive: 0x4a2a00, metalness: 0.6, roughness: 0.05, envMap: goldEnv,
});

const ALONG_Z = Math.PI / 2;    // rotation.x that lays a cylinder along Z (its +Y end goes to the back)
const NOSE_FWD = -Math.PI / 2;  // rotation.x that points a cone's tip forward (-Z)

// Small model builder. Model axes: +X right, +Y up, -Z forward.
// engMat: the player's ship uses engineMat (reacts to boost); NPCs get their own.
// gold: gold body, black chrome accents, amber glass (same shape).
function skinBuilder(engMat = engineMat, gold = false) {
  const group = new THREE.Group();
  const engines = [];
  const add = (geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    group.add(m);
    return m;
  };
  const engine = (x, y, z, r) => engines.push(add(new THREE.SphereGeometry(r, 12, 8), engMat, x, y, z));
  const glass = gold ? goldGlassMat : glassMat;
  const cockpit = (x, y, z, r = 0.45) => add(new THREE.SphereGeometry(r, 14, 10), glass, x, y, z).scale.set(1, 0.7, 1.7);
  // pick the normal paint, or gold / black chrome for the gold version
  const body = (normal) => (gold ? goldMat : normal);
  const accent = (normal) => (gold ? blackChromeMat : normal);
  return { group, engines, add, engine, cockpit, body, accent };
}

// Arrow — the original ship: cone body, straight wings, tail fin, 1 engine
function buildArrow(engMat, gold) {
  const b = skinBuilder(engMat, gold);
  const body = b.body(paint(0xe8ecf5, 0.4, 0.35));
  const accent = b.accent(paint(0xff3d6e, 0.3, 0.4));
  b.add(new THREE.ConeGeometry(0.9, 5, 8), body, 0, 0, 0, NOSE_FWD);
  b.add(new THREE.BoxGeometry(6, 0.18, 1.6), accent, 0, -0.1, 0.9);
  b.add(new THREE.BoxGeometry(0.15, 1.2, 1.2), accent, 0, 0.6, 1.6);
  b.engine(0, 0, 2.6, 0.55);
  return b;
}

// Twin — two fuselages joined by one wide wing: 2 cockpits, 2 engines, twin tail
function buildTwin(engMat, gold) {
  const b = skinBuilder(engMat, gold);
  const body = b.body(paint(0x2b3a55, 0.5, 0.35));
  const accent = b.accent(paint(0xffc531, 0.3, 0.4));
  for (const x of [-1.6, 1.6]) {
    b.add(new THREE.CylinderGeometry(0.5, 0.55, 4.4, 12), body, x, 0, 0.3, ALONG_Z); // z -1.9 .. 2.5
    b.add(new THREE.ConeGeometry(0.55, 1.5, 12), accent, x, 0, -2.65, NOSE_FWD);    // z -3.4 .. -1.9
    b.cockpit(x, 0.45, -1.2);
    b.add(new THREE.BoxGeometry(0.12, 1.1, 0.9), accent, x, 0.6, 2.0);              // tail fin
    b.engine(x, 0, 2.6, 0.5);
  }
  b.add(new THREE.BoxGeometry(7.6, 0.16, 1.6), body, 0, -0.05, 0.1);  // one wing through both
  b.add(new THREE.BoxGeometry(3.32, 0.1, 0.6), accent, 0, 1.1, 2.1);  // stabilizer joining the fins
  return b;
}

// Stingray — flat delta flying wing, no tail, center hump + cockpit, 3 engines
function buildStingray(engMat, gold) {
  const b = skinBuilder(engMat, gold);
  const body = b.body(paint(0x1b2029, 0.6, 0.3));
  const accent = b.accent(paint(0x18e0c8, 0.3, 0.35));
  // outline drawn in X/Y, extruded, then laid flat: shape +Y becomes forward (-Z)
  const shape = new THREE.Shape();
  shape.moveTo(0, 3.2);       // nose
  shape.lineTo(4.2, -1.8);    // right wing tip
  shape.lineTo(0, -1.1);      // notch at the back center
  shape.lineTo(-4.2, -1.8);   // left wing tip
  shape.closePath();
  const wingGeo = new THREE.ExtrudeGeometry(shape, { depth: 0.22, bevelEnabled: false });
  wingGeo.translate(0, 0, -0.11); // center the thickness
  b.add(wingGeo, body, 0, 0, 0, -Math.PI / 2);
  b.add(new THREE.SphereGeometry(0.9, 16, 10), body, 0, 0.1, -0.1).scale.set(1, 0.45, 2.0); // hump
  b.cockpit(0, 0.42, -1.0, 0.42);
  for (const x of [-3.4, 3.4]) b.add(new THREE.BoxGeometry(0.08, 0.7, 0.8), accent, x, 0.3, 1.3); // wingtip fins
  b.engine(-1.2, 0.1, 1.4, 0.32);
  b.engine(0, 0.1, 1.8, 0.4);
  b.engine(1.2, 0.1, 1.4, 0.32);
  return b;
}

// Halo — slim body inside a ring wing on 4 struts, 1 big main engine + 2 small on the ring
function buildHalo(engMat, gold) {
  const b = skinBuilder(engMat, gold);
  const body = b.body(paint(0xf2f2f5, 0.35, 0.3));
  const accent = b.accent(paint(0x8a5cff, 0.4, 0.3));
  const ringR = 2.2;
  b.add(new THREE.CylinderGeometry(0.6, 0.45, 4.2, 14), body, 0, 0, 0.3, ALONG_Z); // z -1.8 .. 2.4
  b.add(new THREE.ConeGeometry(0.45, 1.6, 14), body, 0, 0, -2.6, NOSE_FWD);       // z -3.4 .. -1.8
  b.cockpit(0, 0.4, -0.9, 0.4);
  b.add(new THREE.TorusGeometry(ringR, 0.2, 10, 48), accent, 0, 0, 1.0);          // ring around the body
  for (let k = 0; k < 4; k++) {
    const a = Math.PI / 4 + (k * Math.PI) / 2; // X-shaped struts
    const len = ringR - 0.55;
    const mid = 0.55 + len / 2;
    b.add(new THREE.BoxGeometry(0.12, len, 0.5), body, -Math.sin(a) * mid, Math.cos(a) * mid, 1.0, 0, 0, a);
  }
  b.engine(0, 0, 2.55, 0.6);
  b.engine(-ringR, 0, 1.35, 0.25);
  b.engine(ringR, 0, 1.35, 0.25);
  return b;
}


// Weapon effect colors. tracer2: every other volley (gold sparkle). rocketMat: rocket body (null = normal).
const NORMAL_FX = { tracer2: null, flame: 0xff9a3a, glow: 0x9b7bff, haze: 0x7b5cff, flash: 0xe2d6ff, impact: 0xc8b4ff, rocketMat: null };
const GOLD_FX = { tracer2: 0xfff4cc, flame: 0xffc21a, glow: 0xffb21e, haze: 0xff7a00, flash: 0xfff0b8, impact: 0xffdf8a, rocketMat: goldMat };

// cruise/boost: m/s. weapon: gun | twin | rocket | laser. muzzles: where shots leave the model.
// color: crosshair color. tracer: bullet color. Dots: 1-3 for the menu stats line.
export const SKINS = [
  {
    id: 'arrow', name: 'Arrow', build: buildArrow, cruise: 150, boost: 340, speedDots: 2, boostDots: 2,
    weapon: 'gun', weaponName: 'Machine gun', color: '#ff4d7a', tracer: 0xff8fae,
    muzzles: [V(0, 0, -2.6)],
  },
  {
    id: 'twin', name: 'Twin', build: buildTwin, cruise: 125, boost: 380, speedDots: 1, boostDots: 3,
    weapon: 'twin', weaponName: 'Double machine gun', color: '#ffc531', tracer: 0xffd970,
    muzzles: [V(-1.6, 0, -3.4), V(1.6, 0, -3.4)],
  },
  {
    id: 'stingray', name: 'Stingray', build: buildStingray, cruise: 180, boost: 290, speedDots: 3, boostDots: 1,
    weapon: 'rocket', weaponName: 'Heat-seeking rockets', color: '#18e0c8', tracer: 0x18e0c8,
    muzzles: [V(-1.6, -0.25, 0.2), V(1.6, -0.25, 0.2)], // under the wings, alternating
  },
  {
    id: 'halo', name: 'Halo', build: buildHalo, cruise: 175, boost: 390, speedDots: 3, boostDots: 3,
    weapon: 'laser', weaponName: 'Laser', color: '#b39bff', tracer: 0xb39bff,
    muzzles: [V(0, 0, -3.4)],
  },
];
for (const s of SKINS) s.fx = NORMAL_FX;
// gold versions: same plane (stats, weapon, crosshair color), gold look + gold weapon effects.
// Unlocked by progression challenges (see rewards.js / CONFIG.progress).
for (const base of SKINS.slice()) {
  SKINS.push({
    ...base,
    id: `${base.id}-gold`, name: `Gold ${base.name}`, base: base.id, gold: true,
    build: (engMat) => base.build(engMat, true),
    tracer: 0xffb300, fx: GOLD_FX,
  });
}
const skinModels = SKINS.map((s) => s.build()); // built once, swapped on selection
export let shipEngines = [];
export let currentSkin = 0;
export const plane = () => SKINS[currentSkin];

export function setSkin(index) {
  currentSkin = (index + SKINS.length) % SKINS.length;
  // a locked plane (e.g. remembered from before the progression reset): the normal one, else the Arrow
  if (!isUnlocked(SKINS[currentSkin])) currentSkin = SKINS.findIndex((s) => s.id === (SKINS[currentSkin].base ?? 'arrow'));
  if (!isUnlocked(SKINS[currentSkin])) currentSkin = SKINS.findIndex((s) => s.id === 'arrow');
  shipModel.clear();
  shipModel.add(skinModels[currentSkin].group);
  shipEngines = skinModels[currentSkin].engines;
  skinSelect.value = SKINS[currentSkin].id;
  const p = plane();
  const dots = (n) => '●'.repeat(n) + '○'.repeat(3 - n);
  skinStatsEl.textContent = `Speed ${dots(p.speedDots)}  ·  Boost ${dots(p.boostDots)}  ·  ${p.weaponName}` +
    (p.gold ? '  ·  Gold edition' : '');
  try {
    localStorage.setItem(skinKey(), SKINS[currentSkin].id);
  } catch {
    // storage blocked: the choice just isn't remembered
  }
}

// the plane is remembered per mode (Multiplayer has all four planes free)
const skinKey = () => (inMultiplayer() ? 'speed.skin.multi' : 'speed.skin');
// select the plane saved for the current mode (Multiplayer the first time: keep the current one)
export function loadSkin() {
  let saved = null;
  try { saved = localStorage.getItem(skinKey()); } catch { /* storage blocked */ }
  const index = SKINS.findIndex((s) => s.id === saved);
  setSkin(index >= 0 ? index : currentSkin);
}

// menu A / D: next / previous plane, skipping locked planes
export function stepSkin(dir) {
  let i = currentSkin;
  do {
    i = (i + dir + SKINS.length) % SKINS.length;
  } while (!isUnlocked(SKINS[i]) && i !== currentSkin);
  setSkin(i);
}
