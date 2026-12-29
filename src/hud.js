// HUD text, plane dropdown, crosshairs and NPC markers.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { camera, clamp } from './core.js';
import { speedEl, ringsEl, timeEl, boostEl, boostBarEl, messageEl, statsEl, warningEl, skinSelect, killsEl, killsValEl, weaponEl, rewardEl, brakeEl, xhair, xctx,
  survivalEl, survTimeEl, survLevelEl, healthBarEl, healthFillEl, missileEl, hurtEl, modeSelect, speedClassEl,
  healEl, healTextEl, outWarnEl, outCountEl } from './dom.js';
import { state, hitMarker, forward, pointer } from './state.js';
import { rings, wallDistance, ceilingDistance } from './world.js';
import { ship, SKINS, plane, setSkin } from './planes.js';
import { npcs } from './npcs.js';
import { weapon, aimPoint, rocketAtMe, selfTarget } from './weapons.js';
import { isUnlocked, requirement } from './rewards.js';
import { others, npcViews } from './players.js';
import { bots } from './elimbots.js';
import { scheme, mouseLocked } from './controls.js';
import { enemyRockets, missileIncoming, healthPacks, boostPacks, fullHealth } from './survival.js';

// m:ss
export const formatTime = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

// best Survival time: shown in the Survival entry of the mode dropdown
export function setSurvivalBest(sec) {
  const option = [...modeSelect.options].find((o) => o.value === 'survival');
  if (option) option.textContent = sec > 0 ? `Survival · best ${formatTime(sec)}` : 'Survival';
}

// plane dropdown: filled from SKINS; locked gold planes are greyed out and say how to earn them
for (const s of SKINS) skinSelect.add(new Option(s.name, s.id));
skinSelect.addEventListener('change', () => {
  setSkin(SKINS.findIndex((s) => s.id === skinSelect.value));
});

export function refreshSkinOptions() {
  SKINS.forEach((s, i) => {
    const option = skinSelect.options[i];
    const open = isUnlocked(s);
    option.disabled = !open;
    option.textContent = open ? s.name : `${s.name}  🔒 ${requirement(s)}`;
  });
}
refreshSkinOptions();

// gold banner at the top, e.g. "★ GOLD TWIN UNLOCKED ★" (animation in index.html)
export function showReward(text) {
  rewardEl.textContent = text;
  rewardEl.classList.remove('show');
  void rewardEl.offsetWidth; // restart the CSS animation
  rewardEl.classList.add('show');
}

export function setMessage(big, small = '') {
  messageEl.innerHTML = big ? `${big}${small ? `<small>${small}</small>` : ''}` : '';
}

export function updateHud() {
  speedEl.textContent = Math.round(state.speed * 3.6);
  const speedClass = CONFIG.speedClasses[state.speedClass].name.toUpperCase();
  if (speedClassEl.textContent !== ` · ${speedClass}`) speedClassEl.textContent = ` · ${speedClass}`;
  brakeEl.style.display = state.braking && state.mode !== 'ready' ? 'block' : 'none';
  ringsEl.textContent = `${state.ringsHit} / ${rings.length}`;
  timeEl.textContent = state.time.toFixed(2);
  boostEl.style.width = `${(state.boost * 100).toFixed(1)}%`;
  boostBarEl.classList.toggle('locked', state.boostLock > 0); // empty-bar lockout: dark red
  boostBarEl.style.boxShadow = state.boostFlash > 0 // boost pack picked up: blue glow
    ? `0 0 ${(4 + 18 * state.boostFlash).toFixed(1)}px rgba(60, 150, 255, ${state.boostFlash.toFixed(2)})` : '';

  // rings + time only mean something in the race
  statsEl.style.display = state.world === 'race' ? '' : 'none';

  // ceiling (every mode) + walls (city): warning close to them, ENGINE STALL above the ceiling,
  // a countdown outside the walls
  const flying = (state.mode === 'playing' || state.mode === 'finished') && state.exploding === 0;
  const nearCeiling = ceilingDistance(ship.position) < CONFIG.borderWarnDistance;
  const nearWall = state.world === 'open' && wallDistance(ship.position) < CONFIG.borderWarnDistance;
  const warning = !flying ? '' : state.stalled ? 'ENGINE STALL'
    : state.outside > 0 ? '' : nearCeiling || nearWall ? (state.world === 'open' ? 'WORLD BORDER' : 'CEILING') : '';
  if (warningEl.textContent !== warning && warning) warningEl.textContent = warning;
  warningEl.classList.toggle('stall', state.stalled);
  warningEl.style.display = warning ? 'block' : 'none';
  const outside = flying && state.outside > 0;
  outWarnEl.style.display = outside ? 'block' : 'none';
  if (outside) outCountEl.textContent = Math.max(1, Math.ceil(CONFIG.borderGrace - state.outside));

  // kills (open world) + weapon status (in flight)
  const inGame = state.mode !== 'ready';
  killsEl.style.display = inGame && state.world === 'open' && !state.multi ? 'block' : 'none';
  killsValEl.textContent = state.kills;
  weaponEl.style.display = inGame && (!state.multi || state.dogfight) && !state.elim ? 'block' : 'none';
  const p = plane();
  let status = '';
  if (p.weapon === 'rocket') {
    status = weapon.locked ? ' · LOCKED' : weapon.cooldown > 0 ? ' · RELOADING' : '';
  } else { // guns + laser overheat
    status = weapon.overheated ? ' · OVERHEATED' : ` · HEAT ${Math.round(weapon.heat * 100)}%`;
  }
  weaponEl.textContent = `[${scheme().fireKey}] ${p.weaponName.toUpperCase()}${status}`;
  weaponEl.style.color = p.color;

  // Survival: time, level, health, missile warning, red damage flash (Dogfight: all but time + level)
  const surv = state.survival && inGame;
  const health = (surv || state.dogfight) && inGame;
  survivalEl.style.display = surv ? 'block' : 'none';
  healthBarEl.style.display = health ? 'block' : 'none';
  if (surv) {
    survTimeEl.textContent = formatTime(state.time);
    survLevelEl.textContent = state.level;
  }
  if (health) healthFillEl.style.width = `${((state.health / fullHealth()) * 100).toFixed(1)}%`;
  const missile = (surv && missileIncoming()) || (state.dogfight && inGame && (rocketAtMe() || missileIncoming()));
  missileEl.style.display = missile ? 'block' : 'none';
  hurtEl.style.opacity = health ? state.hurt.toFixed(3) : '0';
  healEl.style.opacity = health ? state.heal.toFixed(3) : '0';
  if (state.pickups !== shownPickups) { // a health pack was just picked up
    shownPickups = state.pickups;
    healTextEl.classList.remove('show');
    void healTextEl.offsetWidth; // restart the CSS animation
    healTextEl.classList.add('show');
  }
}
let shownPickups = 0;

// Survival: red arrows at the screen edge for hunters (and orange for rockets) that are
// close but off screen, pointing toward them. Closer = bigger and brighter.
const camSpace = new THREE.Vector3();
// range: hunters/rockets only nearby; health packs + players at any distance (fixed brightness)
function edgeArrow(pos, color, range = CONFIG.edgeArrowRange, label = '') {
  const d = pos.distanceTo(camera.position);
  if (d > range) return;
  projV.copy(pos).project(camera);
  if (projV.z < 1 && Math.abs(projV.x) <= 1 && Math.abs(projV.y) <= 1) return; // on screen
  camSpace.copy(pos).applyMatrix4(camera.matrixWorldInverse); // x right, y up, -z ahead
  let dx = camSpace.x;
  let dy = camSpace.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-3) { dx = 0; dy = -1; } else { dx /= len; dy /= len; } // straight behind: point down
  const w = xhair.width / 2;
  const h = xhair.height / 2;
  const m = 46; // margin
  const t = Math.min((w - m) / Math.max(Math.abs(dx), 1e-6), (h - m) / Math.max(Math.abs(dy), 1e-6));
  const x = w + dx * t;
  const y = h - dy * t;
  const k = range === Infinity ? 0.3 : 1 - d / range; // 0 far .. 1 close
  const size = 10 + 10 * k;
  const a = Math.atan2(-dy, dx); // screen angle
  xctx.globalAlpha = 0.45 + 0.55 * k;
  xctx.fillStyle = color;
  xctx.beginPath();
  xctx.moveTo(x + Math.cos(a) * size, y + Math.sin(a) * size);
  xctx.lineTo(x + Math.cos(a + 2.5) * size, y + Math.sin(a + 2.5) * size);
  xctx.lineTo(x + Math.cos(a - 2.5) * size, y + Math.sin(a - 2.5) * size);
  xctx.closePath();
  xctx.fill();
  if (label) { // toward the middle of the screen, always inside it
    xctx.globalAlpha = 0.85;
    xctx.font = '600 12px "Segoe UI", sans-serif';
    xctx.textAlign = dx < -0.5 ? 'left' : dx > 0.5 ? 'right' : 'center';
    xctx.fillText(label, clamp(x - dx * 20, 70, w * 2 - 70), y + dy * 20 + 4);
  }
  xctx.globalAlpha = 1;
}

// Dogfight: the other players and the NPCs get a view marker like the NPCs in Open World (square
// + distance for npcMarkTime when they come into view, see spotPlanes in dogfight.js); players
// in their color with their name. NPCs hunting you nearby: red edge arrows, their rockets at you: orange.
function drawMatchMarkers() {
  xctx.lineWidth = 2;
  xctx.textAlign = 'center';
  for (const o of [...others.values(), ...npcViews.values()]) {
    if (!o.shown || o.exploding) continue;
    if (o.isNpc && o.huntsMe) edgeArrow(o.pos, '#ff3355');
    if (o.markTime <= 0) continue;
    const s = toScreen(o.pos, screenB);
    if (!s.ok) continue;
    const d = o.pos.distanceTo(camera.position);
    const half = clamp(4000 / d, 10, 40);
    const color = o.isNpc ? '#ff3355' : o.color;
    xctx.globalAlpha = Math.min(1, o.markTime / 0.5);
    xctx.strokeStyle = color;
    xctx.fillStyle = color;
    xctx.strokeRect(s.x - half, s.y - half, half * 2, half * 2);
    xctx.font = '12px "Segoe UI", sans-serif';
    xctx.fillText(`${Math.round(d)} m`, s.x, s.y + half + 14);
    if (!o.isNpc) {
      xctx.font = '700 14px "Segoe UI", sans-serif';
      xctx.fillText(o.name, s.x, s.y - half - 6);
    }
  }
  xctx.globalAlpha = 1;
  for (const r of enemyRockets) if (r.active && r.target === selfTarget) edgeArrow(r.pos, '#ffaa33');
}

// Fly together + Elimination Race: name + distance over every other player's plane (Singleplayer
// race: the bots), also behind buildings; arrow when off screen
function drawPlayerTags() {
  xctx.shadowColor = '#000';
  xctx.shadowBlur = 4;
  for (const p of [...others.values(), ...bots.values()]) {
    if (!p.shown || p.exploding) continue;
    const s = toScreen(p.pos, screenB);
    if (!s.ok || s.x < 0 || s.x > xhair.width || s.y < 0 || s.y > xhair.height) {
      edgeArrow(p.pos, p.color, Infinity, p.name);
      continue;
    }
    const d = p.pos.distanceTo(camera.position);
    const gap = clamp(3000 / d, 10, 90); // above the plane, also close up
    xctx.fillStyle = p.color;
    xctx.textAlign = 'center';
    xctx.font = '700 15px "Segoe UI", sans-serif';
    xctx.fillText(p.name, s.x, s.y - gap - 14);
    xctx.font = '12px "Segoe UI", sans-serif';
    xctx.fillText(d < 1000 ? `${Math.round(d)} m` : `${(d / 1000).toFixed(1)} km`, s.x, s.y - gap);
  }
  xctx.shadowBlur = 0;
}

// ============================================================================
// Crosshairs — one per plane, drawn where the guns converge (CONFIG.gunConverge)
// ============================================================================
const projV = new THREE.Vector3();
const screenA = { x: 0, y: 0, ok: false };
const screenB = { x: 0, y: 0, ok: false };

function toScreen(v, out) {
  projV.copy(v).project(camera);
  out.x = ((projV.x + 1) / 2) * xhair.width;
  out.y = ((1 - projV.y) / 2) * xhair.height;
  out.ok = projV.z < 1; // false when behind the camera
  return out;
}

function ring(x, y, r, from = 0, to = Math.PI * 2) {
  xctx.beginPath();
  xctx.arc(x, y, r, from, to);
  xctx.stroke();
}
function line(x1, y1, x2, y2) {
  xctx.beginPath();
  xctx.moveTo(x1, y1);
  xctx.lineTo(x2, y2);
  xctx.stroke();
}

// mouse controls: the locked cursor (the browser hides the real one), a small white dot + ring
function drawMouseCursor() {
  xctx.lineWidth = 1.5;
  xctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
  ring(pointer.x, pointer.y, 7);
  xctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
  xctx.beginPath();
  xctx.arc(pointer.x, pointer.y, 2, 0, Math.PI * 2);
  xctx.fill();
}

export function drawCrosshair(dt) {
  hitMarker.t = Math.max(0, hitMarker.t - dt);
  hitMarker.kill = Math.max(0, hitMarker.kill - dt);
  xctx.clearRect(0, 0, xhair.width, xhair.height);
  if (state.mode === 'ready' || state.exploding > 0) return;
  camera.updateMatrixWorld(); // project with this frame's camera
  if (mouseLocked()) drawMouseCursor();

  // NPC view markers: red square + distance, fading out over the last 0.5 s
  if (state.world === 'open' && !state.multi) {
    xctx.lineWidth = 2;
    xctx.shadowBlur = 0;
    xctx.strokeStyle = '#ff3355';
    xctx.fillStyle = '#ff3355';
    xctx.font = '12px "Segoe UI", sans-serif';
    xctx.textAlign = 'center';
    for (const npc of npcs) {
      if (!npc.alive || npc.markTime <= 0) continue;
      const s = toScreen(npc.pos, screenB);
      if (!s.ok) continue;
      const d = npc.pos.distanceTo(camera.position);
      const half = clamp(4000 / d, 10, 40); // shrinks with distance
      xctx.globalAlpha = Math.min(1, npc.markTime / 0.5);
      xctx.strokeRect(s.x - half, s.y - half, half * 2, half * 2);
      xctx.fillText(`${Math.round(d)} m`, s.x, s.y + half + 14);
    }
    xctx.globalAlpha = 1;
  }

  if (state.survival) {
    for (const npc of npcs) if (npc.alive) edgeArrow(npc.pos, '#ff3355');
    for (const r of enemyRockets) if (r.active) edgeArrow(r.pos, '#ffaa33');
  }
  if (state.survival || state.dogfight) {
    // health packs: green square + distance on screen, green arrow off screen (any distance)
    xctx.strokeStyle = '#3dff6e';
    xctx.fillStyle = '#3dff6e';
    xctx.lineWidth = 2;
    xctx.font = '12px "Segoe UI", sans-serif';
    xctx.textAlign = 'center';
    for (const p of healthPacks) {
      if (!p.active) continue;
      const s = toScreen(p.pos, screenB);
      if (s.ok && s.x >= 0 && s.x <= xhair.width && s.y >= 0 && s.y <= xhair.height) {
        const d = p.pos.distanceTo(camera.position);
        const half = clamp(18000 / d, 8, 70); // the ring is 24 m wide
        xctx.strokeRect(s.x - half, s.y - half, half * 2, half * 2);
        xctx.fillText(`+ ${Math.round(d)} m`, s.x, s.y + half + 14);
      } else {
        edgeArrow(p.pos, '#3dff6e', Infinity);
      }
    }
  }

  // boost packs (Open World + Survival): blue square + distance, on screen and close enough only
  if (state.world === 'open') {
    xctx.strokeStyle = '#2f8cff';
    xctx.fillStyle = '#2f8cff';
    xctx.lineWidth = 2;
    xctx.font = '12px "Segoe UI", sans-serif';
    xctx.textAlign = 'center';
    for (const p of boostPacks) {
      if (!p.active || !p.on) continue;
      const d = p.pos.distanceTo(camera.position);
      if (d > CONFIG.boostPackMarkRange) continue;
      const s = toScreen(p.pos, screenB);
      if (!s.ok || s.x < 0 || s.x > xhair.width || s.y < 0 || s.y > xhair.height) continue;
      const half = clamp(18000 / d, 8, 70);
      xctx.strokeRect(s.x - half, s.y - half, half * 2, half * 2);
      xctx.fillText(`BOOST ${Math.round(d)} m`, s.x, s.y + half + 14);
    }
  }

  if (state.dogfight) drawMatchMarkers();
  else if (state.multi || state.elim) return drawPlayerTags(); // no weapons: no crosshair

  // aim assist zone (guns + laser): faint corner brackets around the normal crosshair position
  if (plane().weapon !== 'rocket') {
    const z = toScreen(projV.copy(ship.position).addScaledVector(forward, CONFIG.gunConverge), screenA);
    if (z.ok) {
      const hw = (CONFIG.aimAssistWidth * xhair.width) / 2;
      const hh = (CONFIG.aimAssistHeight * xhair.height) / 2;
      const k = 16;
      xctx.globalAlpha = weapon.assistTarget ? 0.45 : 0.22;
      xctx.strokeStyle = '#ffffff';
      xctx.lineWidth = 1.5;
      xctx.shadowBlur = 0;
      for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const cx = z.x + sx * hw;
        const cy = z.y + sy * hh;
        line(cx, cy, cx - sx * k, cy);
        line(cx, cy, cx, cy - sy * k);
      }
      xctx.globalAlpha = 1;
    }
  }

  const c = toScreen(aimPoint, screenA);
  if (!c.ok) return;
  const p = plane();
  const { x, y } = c;
  xctx.lineWidth = 2;
  xctx.strokeStyle = p.color;
  xctx.fillStyle = p.color;
  xctx.shadowColor = p.color;
  xctx.shadowBlur = 6;

  if (p.weapon === 'gun') {
    // Arrow: classic cross with a gap + center dot
    line(x - 18, y, x - 6, y); line(x + 6, y, x + 18, y);
    line(x, y - 18, x, y - 6); line(x, y + 6, x, y + 18);
    xctx.beginPath(); xctx.arc(x, y, 2, 0, Math.PI * 2); xctx.fill();
  } else if (p.weapon === 'twin') {
    // Twin: one small ring per gun + brackets that join them
    ring(x - 11, y, 6); ring(x + 11, y, 6);
    line(x - 24, y - 10, x - 24, y + 10); line(x - 24, y - 10, x - 19, y - 10); line(x - 24, y + 10, x - 19, y + 10);
    line(x + 24, y - 10, x + 24, y + 10); line(x + 24, y - 10, x + 19, y - 10); line(x + 24, y + 10, x + 19, y + 10);
  } else if (p.weapon === 'rocket') {
    // Stingray: lock circle = the lock cone, seen at the aim distance
    const half = CONFIG.gunConverge * Math.tan(THREE.MathUtils.degToRad(CONFIG.lockConeDeg));
    projV.set(1, 0, 0).applyQuaternion(camera.quaternion); // camera right
    const edge = toScreen(projV.multiplyScalar(half).add(aimPoint), screenB);
    const r = Math.max(12, Math.hypot(edge.x - x, edge.y - y));
    xctx.setLineDash([6, 6]);
    ring(x, y, r);
    xctx.setLineDash([]);
    xctx.beginPath(); xctx.arc(x, y, 2, 0, Math.PI * 2); xctx.fill();
    // lock diamond closes in on the target, red when locked
    if (weapon.lockTarget) {
      const t = toScreen(weapon.lockTarget.pos, screenB);
      if (t.ok) {
        const k = Math.min(1, weapon.lockTime / CONFIG.lockTime);
        const s = 44 - 26 * k;
        const col = weapon.locked ? '#ff3355' : p.color;
        xctx.strokeStyle = col;
        xctx.shadowColor = col;
        xctx.beginPath();
        xctx.moveTo(t.x, t.y - s); xctx.lineTo(t.x + s, t.y); xctx.lineTo(t.x, t.y + s); xctx.lineTo(t.x - s, t.y);
        xctx.closePath();
        xctx.stroke();
        if (weapon.locked) {
          xctx.fillStyle = col;
          xctx.font = 'bold 14px "Segoe UI", sans-serif';
          xctx.textAlign = 'center';
          xctx.fillText('LOCKED', t.x, t.y - s - 8);
        }
      }
    }
  } else if (p.weapon === 'laser') {
    // Halo: ring + dot, heat arc around it; filled glow when a target is in laser range
    if (weapon.laserOnTarget) {
      xctx.globalAlpha = 0.3;
      xctx.beginPath(); xctx.arc(x, y, 14, 0, Math.PI * 2); xctx.fill();
      xctx.globalAlpha = 1;
      xctx.lineWidth = 3;
    }
    ring(x, y, 14);
    xctx.lineWidth = 2;
    xctx.beginPath(); xctx.arc(x, y, 2, 0, Math.PI * 2); xctx.fill();
  }

  // heat arc around the crosshair (guns + laser)
  if (p.weapon !== 'rocket' && weapon.heat > 0) {
    const col = weapon.overheated ? '#ff3355' : weapon.heat > 0.7 ? '#ff9a3a' : p.color;
    xctx.strokeStyle = col;
    xctx.shadowColor = col;
    xctx.lineWidth = 4;
    const r = p.weapon === 'laser' ? 22 : p.weapon === 'twin' ? 32 : 26; // outside the crosshair
    ring(x, y, r, -Math.PI / 2, -Math.PI / 2 + weapon.heat * Math.PI * 2);
    xctx.lineWidth = 2;
  }

  // hit marker (white), bigger + red on a kill
  xctx.shadowBlur = 0;
  if (hitMarker.kill > 0) {
    xctx.strokeStyle = '#ff3355';
    xctx.lineWidth = 3;
    for (const [dx, dy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) line(x + dx * 14, y + dy * 14, x + dx * 28, y + dy * 28);
  } else if (hitMarker.t > 0) {
    xctx.strokeStyle = '#ffffff';
    xctx.lineWidth = 2;
    for (const [dx, dy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) line(x + dx * 9, y + dy * 9, x + dx * 17, y + dy * 17);
  }
}
