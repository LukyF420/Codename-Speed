// Entry point: input, game flow, flight, camera, main loop.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { renderer, scene, camera, clamp, damp, raceGroup, openGroup } from './core.js';
import { messageEl, menuEl, skinSelect, classSelect, controlsSelect, controlsHelpEl, mouseHintEl, modeSelect,
  playButton, botCountSelect, botLevelSelect, botPickEl } from './dom.js';
import { state, keys, pointer, forward, speedFraction, speedFactor } from './state.js';
import { scheme, steerInput, boostHeld, brakeHeld, usesCtrl, onControlsChange, showControls, hideControls,
  mouseLocked, lockMouse, unlockMouse, escFreesMouse, updateMouse, followTurn } from './controls.js';
import { audio, initAudio, updateAudio, beep, playMusic, stopMusic } from './audio.js';
import { track, rings, openSpawn, wallDistance, raceGrid, cityGrid, blinkTowerLights, skyCeiling, followCeiling } from './world.js';
import { buildTrack, showTrack, startPlace, trackHits, frameAt, followGround } from './trackgen.js';
import { ship, shipModel, SKINS, plane, stepSkin, loadSkin } from './planes.js';
import { triggerExplosion, stopAllExplosions, updateExplosions, updateSpeedLines, updateEffects } from './effects.js';
import { npcs, updateNpcs, resetNpcs, hideNpcs, updateNpcSpotting, destroyNpc } from './npcs.js';
import { updateWeapons, resetWeapons, segmentPointDistance } from './weapons.js';
import { setMessage, updateHud, drawCrosshair, refreshSkinOptions, showReward, formatTime, setSurvivalBest } from './hud.js';
import { unlock, allBasesUnlocked, unlockedCount, setMultiplayer, inMultiplayer } from './rewards.js';
import { showScreen, menuKey, onScreen } from './menu.js';
import { lobby, updateLobby, connectGame, leaveFlight, mySlot } from './lobby.js';
import { others, npcViews, updatePlayers, resetPlayers, playerSpawn, countJump } from './players.js';
import { SOLO_SLOTS } from './elimbots.js';
import { resetHunters, updateHunters, clearHunterShots, survivalLevel, resetBoostPacks, updateBoostPacks,
  showHealthPacks, fullHealth, setBoostPackCount } from './survival.js';
import { dogfightHooks, beginDogfight, stopDogfight, updateDogfight, spotPlanes, reportCrash, respawnPoint } from './dogfight.js';
import { beginElimination, stopElimination, updateElimination, spectateTarget, myTrack, markOffTrack } from './elimination.js';

// ============================================================================
// Input
// ============================================================================

window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement && e.code !== 'Escape') return; // typing: no game keys
  if (state.mode === 'ready' && menuKey(e)) return;
  keys.add(e.code);
  // Esc in flight: back to the menu (multiplayer: guest back to the lobby, the host presses it twice)
  // (Mouse controls: the first Esc only releases the cursor)
  if (e.code === 'Escape' && state.mode !== 'ready' && !e.repeat && !escFreesMouse()) {
    if (!state.multi) restart();
    else leaveFlight();
  }
  const inSingleMenu = state.mode === 'ready' && state.menu === 'single';
  if (inSingleMenu || (state.mode === 'ready' && state.menu === 'lobby')) {
    // A/D or Left/Right switch the plane. preventDefault so a focused
    // dropdown doesn't also change its value on the same key press.
    if (e.code === 'KeyA' || e.code === 'ArrowLeft') { stepSkin(-1); e.preventDefault(); }
    if (e.code === 'KeyD' || e.code === 'ArrowRight') { stepSkin(1); e.preventDefault(); }
  }
  // focused speed / mode / controls dropdowns only change with the mouse (keys stay game keys;
  // Enter = PLAY is handled by menuKey)
  if ([skinSelect, classSelect, modeSelect, controlsSelect, botCountSelect, botLevelSelect].includes(e.target) &&
    (e.key.length === 1 || e.code.startsWith('Arrow'))) e.preventDefault();
  if (e.code === 'Space') e.preventDefault();
  if (e.code === 'Tab' && state.mode !== 'ready') e.preventDefault(); // Dogfight: hold for the ranking
  // Ctrl = air brake (Arrow-Keys): stop Ctrl+A / S / D (select all / save / bookmark) from reaching
  // the browser. Ctrl+W (close tab) can't be blocked by a web page.
  if (usesCtrl() && e.ctrlKey && (e.code === 'KeyA' || e.code === 'KeyS' || e.code === 'KeyD')) e.preventDefault();
});
window.addEventListener('keyup', (e) => keys.delete(e.code));

// Sound may only start after a click / key press: the first one in a menu starts the menu music
const firstInput = () => {
  if (state.mode !== 'ready') return;
  initAudio();
  if (audio.ctx.state === 'suspended') audio.ctx.resume();
  playMusic('menu');
};
window.addEventListener('pointerdown', firstInput);
window.addEventListener('keydown', (e) => { if (e.code !== 'Escape') firstInput(); }); // (Esc never counts)

// left mouse button = fire, right mouse button = air brake (see pointer in state.js)
window.addEventListener('mousedown', (e) => {
  // Mouse controls, cursor released: a left click only locks it again (no shot)
  if (state.mode !== 'ready' && scheme().steer === 'mouse' && !mouseLocked()) {
    if (e.button === 0) lockMouse();
    return;
  }
  if (e.button === 0 && state.mode !== 'ready') pointer.fire = true;
  if (e.button === 2 && state.mode !== 'ready') pointer.brake = true;
});
window.addEventListener('mouseup', (e) => {
  if (e.button === 0) pointer.fire = false;
  if (e.button === 2) pointer.brake = false;
});
// no right-click menu in flight (right mouse = brake)
window.addEventListener('contextmenu', (e) => {
  if (state.mode !== 'ready') e.preventDefault();
});
window.addEventListener('blur', () => {
  keys.clear();
  pointer.fire = false;
  pointer.brake = false;
});

// the Singleplayer menu help line shows the keys of the chosen controls (controls.js)
onControlsChange(() => {
  controlsHelpEl.textContent = scheme().legend.map(([, what, does]) => `${what} ${does.toLowerCase()}`).join('  ·  ');
});

const prevPos = new THREE.Vector3();

function placeShip(pos, dir) {
  ship.position.copy(pos);
  prevPos.copy(pos);
  countJump(); // multiplayer: the others see a jump, not a very fast flight
  // point the ship along dir, wings level
  shipEuler.set(Math.asin(clamp(dir.y, -1, 1)), Math.atan2(-dir.x, -dir.z), 0);
  ship.quaternion.setFromEuler(shipEuler);
  state.yawRate = 0;
  state.pitchRate = 0;
  state.stalled = false; // (a new place: engine running, inside the walls)
  state.outside = 0;
}

function setWorld(world) {
  state.world = world;
  raceGroup.visible = world === 'race';
  openGroup.visible = world === 'open';
  showTrack(world === 'elim'); // Elimination Race: the generated track (trackgen.js)
  skyCeiling.visible = world !== 'open'; // (the city has its own ceiling + walls)
  if (world === 'race') {
    state.checkpoint.pos.copy(track.getPointAt(0));
    state.checkpoint.dir.copy(track.getTangentAt(0)).normalize();
  } else if (world === 'elim') {
    const start = startPlace(state.multi ? mySlot() : SOLO_SLOTS[0]); // (Singleplayer: in the middle)
    state.checkpoint.pos.copy(start.pos);
    state.checkpoint.dir.copy(start.dir);
  } else {
    const spawn = state.multi ? playerSpawn(mySlot()) : openSpawn;
    state.checkpoint.pos.copy(spawn.pos);
    state.checkpoint.dir.copy(spawn.dir);
  }
  placeShip(state.checkpoint.pos, state.checkpoint.dir);
  snapCamera();
}

// ============================================================================
// Speed class (Singleplayer choice, localStorage 'speed.class'; multiplayer: the host's, see lobby.js)
// ============================================================================
let singleClass = 0;
try {
  const saved = CONFIG.speedClasses.findIndex((c) => c.id === localStorage.getItem('speed.class'));
  if (saved >= 0) singleClass = saved;
} catch { /* storage blocked */ }

CONFIG.speedClasses.forEach((c, i) => classSelect.add(new Option(c.name, i)));

function showSpeedClass() {
  state.speedClass = singleClass;
  classSelect.value = singleClass;
  setSurvivalBest(loadSurvivalBest()); // (each class has its own best time)
}

function setSpeedClass(index) {
  singleClass = index;
  try { localStorage.setItem('speed.class', CONFIG.speedClasses[singleClass].id); } catch { /* storage blocked */ }
  showSpeedClass();
  beep(500 + singleClass * 150, 0.08, 'triangle', 0.1);
}
classSelect.addEventListener('change', () => setSpeedClass(Number(classSelect.value)));

// ============================================================================
// Singleplayer mode (dropdown, localStorage 'speed.mode') + PLAY (Enter presses it: data-default)
// ============================================================================
const MODES = [['race', 'Race'], ['open', 'Open World'], ['survival', 'Survival'], ['elim', 'Elimination Race']];
for (const [id, name] of MODES) modeSelect.add(new Option(name, id));
// Elimination Race: number of bots + their level (localStorage 'speed.elimBots', 'speed.elimLevel'),
// only shown when that mode is chosen
for (const n of CONFIG.elimBotCounts) botCountSelect.add(new Option(String(n), n));
for (const level of Object.keys(CONFIG.elimBotLevels)) botLevelSelect.add(new Option(level, level));
botCountSelect.value = CONFIG.elimBotDefault;
botLevelSelect.value = 'normal';
try {
  const saved = localStorage.getItem('speed.mode');
  if (MODES.some(([id]) => id === saved)) modeSelect.value = saved;
  const bots = Number(localStorage.getItem('speed.elimBots'));
  if (CONFIG.elimBotCounts.includes(bots)) botCountSelect.value = bots;
  const level = localStorage.getItem('speed.elimLevel');
  if (level in CONFIG.elimBotLevels) botLevelSelect.value = level;
} catch { /* storage blocked */ }
const showBotPick = () => { botPickEl.style.display = modeSelect.value === 'elim' ? '' : 'none'; };
showBotPick();
modeSelect.addEventListener('change', () => {
  try { localStorage.setItem('speed.mode', modeSelect.value); } catch { /* storage blocked */ }
  showBotPick();
  modeSelect.blur(); // keys go back to the game
});
for (const [select, key] of [[botCountSelect, 'speed.elimBots'], [botLevelSelect, 'speed.elimLevel']]) {
  select.addEventListener('change', () => {
    try { localStorage.setItem(key, select.value); } catch { /* storage blocked */ }
    select.blur();
  });
}
playButton.addEventListener('click', () => {
  if (state.mode !== 'ready' || state.menu !== 'single') return;
  // a click / key press counts as a user gesture, so audio may start here
  initAudio();
  if (audio && audio.ctx.state === 'suspended') audio.ctx.resume();
  const mode = modeSelect.value;
  if (mode === 'elim') { // a new track every race
    buildTrack(1 + Math.floor(Math.random() * (2 ** 31 - 2)));
    startGame('elim');
    return;
  }
  startGame(mode === 'race' ? 'race' : 'open', mode === 'survival');
});

// Back to the start screen (the city in the background, the camera circles it: updateCamera)
function restart() {
  state.mode = 'ready';
  state.time = 0;
  state.speed = 0;
  state.boost = 1;
  state.boostLock = 0;
  state.nextRing = 0;
  state.ringsHit = 0;
  state.invulnerable = 0;
  state.exploding = 0;
  state.shake = 0;
  state.kills = 0;
  state.survival = false;
  if (state.dogfight) stopDogfight();
  state.dogfight = false;
  if (state.elim) stopElimination();
  state.elim = false;
  state.multi = false;
  resetPlayers();
  stopAllExplosions();
  resetWeapons();
  clearHunterShots();
  resetBoostPacks(false);
  showSpeedClass(); // (also the best Survival time of that class)
  rings.forEach((r) => { r.mesh.visible = true; });
  shipModel.rotation.z = 0; // no leftover bank in the menu preview
  setWorld('open');
  resetNpcs(); // the harmless NPC planes fly their routes in the background
  setMessage('');
  hideControls();
  unlockMouse();
  playMusic('menu'); // (needs the first click / key press, see below)
  menuEl.style.display = '';
  showScreen(state.menu); // the screen the game was started from
}

// survival: true = Survival mode (open world map, the NPCs hunt you)
// multi: true = flying together with the other players of the lobby (open world map),
// with weapons if the host chose a Dogfight
function startGame(world, survival = false, multi = false) {
  state.multi = multi;
  state.speedClass = multi ? lobby.speed : singleClass;
  state.dogfight = multi && lobby.match.dogfight;
  state.elim = multi ? lobby.match.elim : world === 'elim'; // (Singleplayer: against bots)
  menuEl.style.display = 'none';
  skinSelect.blur(); // W/S/arrows must not change the dropdowns during flight
  classSelect.blur();
  document.activeElement?.blur?.(); // (also PLAY / the mode dropdown)
  shipModel.rotation.y = 0; // undo the menu spin
  setWorld(world);
  state.kills = 0;
  state.survival = survival;
  state.level = 1;
  resetWeapons();
  if (survival) resetHunters();
  else clearHunterShots(); // (also hides the health packs)
  resetBoostPacks(world === 'open'); // boost packs: Open World + Survival
  if (multi) { hideNpcs(); resetPlayers(); }
  else if (!survival && world === 'open') resetNpcs();
  if (state.dogfight) {
    showHealthPacks(true);
    state.invulnerable = CONFIG.dogfightProtect;
    beginDogfight();
  }
  if (state.elim) {
    beginElimination(multi ? null
      : { bots: Number(botCountSelect.value), level: botLevelSelect.value, end: restart }); // (end: back to the menu)
  }
  state.mode = 'countdown';
  state.countdown = CONFIG.countdown;
  run.crashes = 0;
  run.pickups = state.pickups;
  showControls(); // the keyboard / mouse picture of the chosen controls, for a few seconds
  stopMusic(CONFIG.countdown); // the menu music fades out during the countdown (flight music: at GO!)
  lockMouse(); // Mouse controls (works when started by a key press; otherwise: "Click to steer")
}

// Dogfight: shot down or rammed (the host already knows)
dogfightHooks.explode = () => { if (state.mode === 'playing') crash(false); };

// multiplayer flight: started / ended by the lobby
connectGame({
  start() {
    initAudio();
    if (audio && audio.ctx.state === 'suspended') audio.ctx.resume();
    if (lobby.match.elim) buildTrack(lobby.match.seed); // (everyone builds the same track)
    startGame(lobby.match.elim ? 'elim' : 'open', false, true);
  },
  stop: restart, // back to the lobby screen
});

// Crash anywhere: blow up, then respawn after CONFIG.explosionTime (see updateFlight).
// Dogfight: report = tell the host (not when the host's message caused it); ram = id of the rammed player
function crash(report = true, ram = -1, ramNpc = -1) {
  if (state.dogfight && report) reportCrash(ram, ramNpc);
  triggerExplosion(ship.position, forward.clone().multiplyScalar(state.speed));
  state.stalled = false;
  state.outside = 0;
  state.exploding = state.dogfight ? CONFIG.dogfightRespawn : CONFIG.explosionTime;
  state.speed = 0;
  state.boosting = false;
  state.braking = false;
  state.shake = 1.5;
  state.flash = 0.5;
  beep(70, 0.6, 'sawtooth', 0.3);
  beep(45, 0.9, 'square', 0.2);
  run.crashes++;
  if (state.survival) endSurvival(); // no respawn in Survival
}

// ============================================================================
// Survival — game over + best time per speed class (localStorage, seconds: 'speed.survivalBest' for
// the first class, the record from before there were classes; 'speed.survivalBest.<class id>' else)
// ============================================================================
const bestKey = () => (state.speedClass === 0 ? 'speed.survivalBest'
  : `speed.survivalBest.${CONFIG.speedClasses[state.speedClass].id}`);
function loadSurvivalBest() {
  try { return Number(localStorage.getItem(bestKey())) || 0; } catch { return 0; }
}

function endSurvival() {
  state.mode = 'over'; // the ship stays blown up, hunters circle, timer stopped
  const time = state.time;
  const best = loadSurvivalBest();
  const isNew = time > best;
  if (isNew) {
    try { localStorage.setItem(bestKey(), String(time)); } catch { /* storage blocked */ }
  }
  setMessage(`SURVIVED ${formatTime(time)}`,
    `${state.kills} kills &nbsp;·&nbsp; ${isNew ? 'NEW BEST!' : `Best ${formatTime(best)}`} &nbsp;·&nbsp; Esc for menu`);
}

// hunters get faster every minute: announce it
function checkSurvivalLevel() {
  const level = survivalLevel();
  if (level > state.level) {
    state.level = level;
    // (through the banner queue: the unlock times in Survival are level-up times too)
    queueBanner(`HUNTERS FASTER · LEVEL ${level}`, () => {
      beep(520, 0.2, 'sawtooth', 0.12);
      setTimeout(() => beep(390, 0.35, 'sawtooth', 0.12), 180);
    });
  }
}

function respawn() {
  if (state.dogfight) { // far away from the others, full health
    const spot = respawnPoint();
    state.checkpoint.pos.copy(spot.pos);
    state.checkpoint.dir.copy(spot.dir);
    state.health = fullHealth();
  }
  if (state.elim) { // back on the track where you crashed
    const at = frameAt(myTrack().s);
    state.checkpoint.pos.copy(at.pos);
    state.checkpoint.dir.copy(at.dir);
  }
  placeShip(state.checkpoint.pos, state.checkpoint.dir);
  state.speed = plane().cruise * speedFactor() * 0.4;
  state.invulnerable = state.dogfight ? CONFIG.dogfightProtect : CONFIG.crashInvulnerable;
  snapCamera();
}

// ============================================================================
// Update
// ============================================================================
const tmpV = new THREE.Vector3();
const tmpV2 = new THREE.Vector3();
const shipEuler = new THREE.Euler(0, 0, 0, 'YXZ');
const shipUp = new THREE.Vector3();
const levelUp = new THREE.Vector3();
const WORLD_UP = new THREE.Vector3(0, 1, 0);

// Roll the ship (around its forward axis) toward wings-level. Works upside down too.
function autoLevel(dt) {
  forward.set(0, 0, -1).applyQuaternion(ship.quaternion);
  shipUp.set(0, 1, 0).applyQuaternion(ship.quaternion);
  // "level" up = world up with the forward component removed
  levelUp.copy(WORLD_UP).addScaledVector(forward, -forward.y);
  const len = levelUp.length();
  if (len < 0.15) return; // pointing (almost) straight up/down: no clear "upright", leave it
  levelUp.divideScalar(len);
  // signed angle from shipUp to levelUp, measured around forward
  const angle = Math.atan2(tmpV.crossVectors(shipUp, levelUp).dot(forward), shipUp.dot(levelUp));
  // local +Z points backward, so rotating around forward by +a = rotateZ(-a)
  ship.rotateZ(-angle * damp(CONFIG.autoLevel, dt));
}

// ============================================================================
// Ceiling (every mode): above CONFIG.worldCeiling the engine stalls. No thrust, no steering: the
// nose drops toward a dive (same heading, wings level), gravity takes speed while climbing and gives
// it back diving. CONFIG.stallRecover m below the ceiling the engine starts again.
// ============================================================================
const stallTarget = new THREE.Quaternion();
let stallYaw = 0;     // heading the plane dives along
let sputterIn = 0;    // s until the next sputter sound
function startStall() {
  state.stalled = true;
  state.boosting = false;
  state.braking = false;
  forward.set(0, 0, -1).applyQuaternion(ship.quaternion);
  if (Math.hypot(forward.x, forward.z) > 0.2) stallYaw = Math.atan2(-forward.x, -forward.z);
  else { // pointing (almost) straight up / down: on over the top (away from the plane's up)
    shipUp.set(0, 1, 0).applyQuaternion(ship.quaternion);
    stallYaw = Math.atan2(shipUp.x, shipUp.z);
  }
  sputterIn = 0.45;
  beep(320, 0.35, 'sawtooth', 0.12);
  setTimeout(() => beep(150, 0.6, 'sawtooth', 0.12), 180);
}
function endStall() {
  state.stalled = false;
  state.yawRate = 0;
  state.pitchRate = 0;
  beep(330, 0.12, 'square', 0.1);
  setTimeout(() => beep(660, 0.25, 'square', 0.1), 110);
}
function stallFlight(dt) {
  updateMouse(dt); // (Mouse controls: the cursor still glides back to the middle)
  state.yawRate = 0;
  state.pitchRate = 0;
  forward.set(0, 0, -1).applyQuaternion(ship.quaternion);
  if (Math.hypot(forward.x, forward.z) > 0.2) stallYaw = Math.atan2(-forward.x, -forward.z);
  shipEuler.set(-THREE.MathUtils.degToRad(CONFIG.stallDive), stallYaw, 0);
  stallTarget.setFromEuler(shipEuler);
  ship.quaternion.rotateTowards(stallTarget, CONFIG.stallTurnRate * dt);
  forward.set(0, 0, -1).applyQuaternion(ship.quaternion);
  // gravity along the flight path, drag toward a glide speed (no thrust)
  const glide = plane().cruise * speedFactor() * CONFIG.stallGlide;
  state.speed -= CONFIG.stallGravity * forward.y * dt;
  state.speed += (glide - state.speed) * damp(CONFIG.stallDrag, dt);
  state.speed = Math.max(CONFIG.stallMinSpeed * speedFactor(), state.speed);
  // the boost bar refills as usual (it can't be used)
  state.boostLock = Math.max(0, state.boostLock - dt);
  if (state.boostLock === 0) state.boost = Math.min(1, state.boost + CONFIG.boostRegen * dt);
  // the dead engine sputters
  sputterIn -= dt;
  if (sputterIn <= 0) {
    sputterIn = 0.3 + Math.random() * 0.25;
    beep(55 + Math.random() * 35, 0.12, 'square', 0.08);
  }
}

const steer = { yaw: 0, pitch: 0 };
function updateFlight(dt) {
  // --- blown up: wait, then respawn ---
  if (state.exploding > 0) {
    state.exploding -= dt;
    if (state.exploding <= 0) {
      state.exploding = 0;
      respawn();
    }
    return;
  }

  // --- ceiling: the engine stalls above it, starts again a little below ---
  if (!state.stalled && ship.position.y > CONFIG.worldCeiling) startStall();
  else if (state.stalled && ship.position.y < CONFIG.worldCeiling - CONFIG.stallRecover) endStall();
  if (state.stalled) stallFlight(dt);
  else flyEngine(dt);

  // --- move ---
  shipModel.rotation.z = state.yawRate * CONFIG.bankAmount;
  forward.set(0, 0, -1).applyQuaternion(ship.quaternion);
  prevPos.copy(ship.position);
  ship.position.addScaledVector(forward, state.speed * dt);

  // --- world border walls (city modes): borderGrace s to fly back, then the plane explodes ---
  if (state.world === 'open') {
    if (wallDistance(ship.position) < 0) {
      const before = state.outside;
      state.outside += dt;
      const left = (t) => Math.ceil(CONFIG.borderGrace - t);
      if (before === 0 || left(state.outside) < left(before)) beep(before === 0 ? 900 : 700, 0.15, 'square', 0.13);
      if (state.outside >= CONFIG.borderGrace) { crash(); return; }
    } else {
      state.outside = 0;
    }
  }

  collide(dt);
}

// normal flight: steering + speed / boost / brake
function flyEngine(dt) {
  // --- steering input (keys of the chosen controls, or the mouse: controls.js) ---
  updateMouse(dt); // (Mouse controls: no movement -> slowly back to straight flight)
  steerInput(steer);
  const yawIn = steer.yaw;
  const pitchIn = steer.pitch;

  const k = damp(scheme().steer === 'mouse' ? CONFIG.mouseSteerResponse : CONFIG.steerResponse, dt);
  state.yawRate += (yawIn * CONFIG.maxYawRate - state.yawRate) * k;
  state.pitchRate += (pitchIn * CONFIG.maxPitchRate - state.pitchRate) * k;

  // free rotation around the ship's own axes (no pitch limit -> loops)
  ship.rotateY(state.yawRate * dt);
  ship.rotateX(state.pitchRate * dt);
  followTurn(state.yawRate, state.pitchRate, dt); // (Mouse controls: the cursor follows the turn)
  if (pitchIn === 0) autoLevel(dt); // never fights a loop in progress
  ship.quaternion.normalize();

  // --- speed & boost (cruise/boost speed depend on the plane and the speed class) ---
  const cruise = plane().cruise * speedFactor();
  const boost = plane().boost * speedFactor();
  const wantBoost = boostHeld();
  // air brake wins over boost (and uses no boost energy)
  state.braking = brakeHeld();
  // empty bar: locked for CONFIG.boostLockout s (no boost, no refill), then it refills again
  state.boostLock = Math.max(0, state.boostLock - dt);
  const refill = state.boostLock === 0 ? CONFIG.boostRegen * dt : 0;
  state.boosting = !state.braking && wantBoost && state.boost > 0 && state.boostLock === 0;
  if (state.braking) {
    state.boost = Math.min(1, state.boost + refill);
    state.speed += (cruise * CONFIG.brakeFactor - state.speed) * damp(CONFIG.brakeDecelRate, dt);
  } else if (state.boosting) {
    state.boost = Math.max(0, state.boost - CONFIG.boostDrain * dt);
    if (state.boost === 0) state.boostLock = CONFIG.boostLockout; // ran dry
    state.speed += (boost - state.speed) * damp(CONFIG.boostAccelRate, dt);
  } else {
    state.boost = Math.min(1, state.boost + refill);
    const rate = state.speed > cruise ? CONFIG.decelRate : CONFIG.accelRate;
    state.speed += (cruise - state.speed) * damp(rate, dt);
  }
}

// buildings, ground, pillars, the track's corridor, NPCs, players; race rings
function collide(dt) {
  // --- collisions ---
  state.invulnerable = Math.max(0, state.invulnerable - dt);
  if (state.world === 'elim') { // Elimination Race: corridor, ground, trees (trackgen.js)
    const hit = trackHits(prevPos, ship.position, myTrack().hint, state.invulnerable === 0);
    if (hit === 'off') backOnTrack();
    else if (hit === 'crash') crash();
    return;
  }
  if (state.invulnerable === 0) {
    const p = ship.position;
    let hit = p.y < 1;
    // the whole way since the last frame, in steps of at most crashStep (fast planes move ~10 m per
    // frame: a thin sky bridge must not slip through between two frames)
    const grid = state.world === 'race' ? raceGrid : cityGrid;
    const steps = Math.max(1, Math.ceil(prevPos.distanceTo(p) / CONFIG.crashStep));
    for (let i = 1; i <= steps && !hit; i++) {
      tmpV.lerpVectors(prevPos, p, i / steps);
      hit = grid.pointHits(tmpV.x, tmpV.y, tmpV.z, 1.5, 1);
    }
    // ramming: closest the plane came to the other one on its way this frame
    const rams = (o) => segmentPointDistance(prevPos, p, o.pos) < CONFIG.npcHitRadius + 1.5;
    // ramming an NPC plane blows up both (Dogfight NPCs: see below)
    if (!hit && state.world === 'open' && !state.multi) {
      for (const npc of npcs) {
        if (npc.alive && rams(npc)) {
          destroyNpc(npc);
          hit = true;
          break;
        }
      }
    }
    if (hit) { crash(); return; }
    // Dogfight: ramming another player blows up both (nobody gets a kill)
    if (state.dogfight) {
      for (const o of others.values()) {
        if (o.alive && rams(o)) { crash(true, o.id); return; }
      }
      for (const v of npcViews.values()) {
        if (v.alive && rams(v)) { crash(true, -1, v.id); return; }
      }
    }
  }

  // --- rings (race only): detect crossing of the next ring's plane between frames ---
  if (state.world === 'race' && state.nextRing < rings.length) {
    const r = rings[state.nextRing];
    const d0 = tmpV.subVectors(prevPos, r.pos).dot(r.normal);
    const d1 = tmpV.subVectors(ship.position, r.pos).dot(r.normal);
    if (d0 < 0 && d1 >= 0) {
      const t = d0 / (d0 - d1);
      tmpV2.lerpVectors(prevPos, ship.position, t);
      const passed = tmpV2.distanceTo(r.pos) <= CONFIG.ringRadius;
      r.mesh.visible = false;
      state.checkpoint.pos.copy(r.pos);
      state.checkpoint.dir.copy(r.normal);
      state.nextRing++;
      if (passed) {
        state.ringsHit++;
        state.boost = Math.min(1, state.boost + CONFIG.ringBoostGain);
        state.boostLock = 0; // a ring ends the empty-bar lockout
        state.speed += CONFIG.ringSpeedKick;
        state.flash = 0.25;
        state.shake = Math.max(state.shake, 0.4);
        beep(880 + state.ringsHit * 12, 0.25, 'triangle', 0.15);
      } else {
        beep(160, 0.3, 'square', 0.12);
      }
      if (state.nextRing >= rings.length) finish();
    }
  }
}

// Elimination Race: left the corridor -> back on the center line, a bit slower, short protection
function backOnTrack() {
  const at = frameAt(myTrack().s);
  placeShip(at.pos, at.dir);
  state.speed *= 0.7;
  state.invulnerable = CONFIG.crashInvulnerable;
  state.flash = 0.35;
  beep(220, 0.25, 'square', 0.12);
  markOffTrack();
  snapCamera();
}

// ============================================================================
// Progression — unlocking planes (see rewards.js, CONFIG.progress)
// ============================================================================
const run = { crashes: 0, pickups: 0 }; // this flight: crashes, health packs picked up before it
// banners at the top (unlocks, Survival levels): one after the other, never over each other
const bannerQueue = [];
let bannerBusy = false;
function nextBanner() {
  const next = bannerQueue.shift();
  if (!next) { bannerBusy = false; return; }
  bannerBusy = true;
  showReward(next.text);
  next.sound();
  setTimeout(nextBanner, CONFIG.rewardSpacing * 1000);
}
function queueBanner(text, sound) {
  bannerQueue.push({ text, sound });
  if (!bannerBusy) nextBanner();
}
const fanfare = () => [[784, 0], [988, 120], [1175, 240], [1568, 380]].forEach(([f, ms]) => {
  setTimeout(() => beep(f, ms === 380 ? 0.6 : 0.18, 'triangle', 0.16), ms);
});
function grantReward(id) {
  if (!unlock(id)) return; // already had it
  const skin = SKINS.find((s) => s.id === id);
  refreshSkinOptions();
  queueBanner(`★ ${skin.name.toUpperCase()} UNLOCKED ★  ${unlockedCount()} / ${SKINS.length}`, fanfare);
}

// every frame in a Singleplayer flight: Survival times, Open World kills
function checkProgress() {
  if (state.multi || state.mode !== 'playing') return;
  const P = CONFIG.progress;
  const id = plane().id;
  const gold = allBasesUnlocked();
  if (state.survival) {
    if (state.time >= P.stingraySurvive) grantReward('stingray');
    if (gold && id === 'twin' && state.speedClass >= P.goldTwinClass && state.time >= P.goldTwinSurvive) grantReward('twin-gold');
    if (gold && id === 'halo' && state.pickups === run.pickups && state.time >= P.goldHaloSurvive) grantReward('halo-gold');
  } else if (state.world === 'open') {
    if (gold && id === 'stingray' && state.kills >= P.goldStingrayKills && state.time <= P.goldStingrayTime) {
      grantReward('stingray-gold');
    }
  }
}

function finish() {
  state.mode = 'finished';
  setMessage(`${state.time.toFixed(2)} s`, `${state.ringsHit} / ${rings.length} rings &nbsp;·&nbsp; Esc for menu`);
  const P = CONFIG.progress;
  const all = state.ringsHit === rings.length;
  grantReward('twin'); // (any plane)
  if (all && state.speedClass === P.haloClass) grantReward('halo');
  if (all && allBasesUnlocked() && plane().id === 'arrow' && state.speedClass === P.goldArrowClass && run.crashes === 0 &&
    state.time < P.goldArrowTime) {
    grantReward('arrow-gold');
  }
}

// ============================================================================
// Camera — chase cam, FOV widening, shake
// ============================================================================
const camBase = new THREE.Vector3();
const lookTarget = new THREE.Vector3();


// target: the plane the camera follows (the own ship; Elimination Race when out: the leader)
function desiredCamPos(out, target = ship) {
  const f = speedFraction();
  const dist = CONFIG.camDistance + (CONFIG.camDistanceAtSpeed - CONFIG.camDistance) * f;
  // behind and slightly above the ship, in the ship's local space
  out.set(0, CONFIG.camHeight, dist).applyQuaternion(target.quaternion).add(target.position);
  return out;
}

function snapCamera() {
  desiredCamPos(camBase);
  camera.position.copy(camBase);
  camera.up.set(0, 1, 0).applyQuaternion(ship.quaternion);
  camera.lookAt(ship.position);
}

let menuAngle = 0;          // where on its circle the menu camera is (rad)
const MENU_PLANE_AHEAD = 10; // m in front of the menu camera
const MENU_PLANE_BELOW = 1.2; // m below its line of sight

function updateCamera(dt) {
  if (state.mode === 'ready') {
    // menu: the camera flies sideways around the city just inside the border, always looking at
    // the center; the chosen plane spins slowly in front of it
    menuAngle = (menuAngle + dt * ((Math.PI * 2) / CONFIG.menuOrbitTime)) % (Math.PI * 2);
    camera.position.set(Math.cos(menuAngle) * CONFIG.menuOrbitRadius, CONFIG.menuOrbitHeight,
      Math.sin(menuAngle) * CONFIG.menuOrbitRadius);
    camera.up.set(0, 1, 0);
    camera.lookAt(0, CONFIG.menuLookHeight, 0);
    camera.fov = CONFIG.fovMin;
    camera.updateProjectionMatrix();
    // the plane: level, facing the center, a little below the line of sight
    tmpV.set(-camera.position.x, 0, -camera.position.z).normalize();
    ship.quaternion.setFromAxisAngle(WORLD_UP, Math.atan2(-tmpV.x, -tmpV.z));
    ship.position.copy(camera.position).addScaledVector(tmpV, MENU_PLANE_AHEAD);
    ship.position.y -= MENU_PLANE_BELOW;
    shipModel.rotation.y += dt * ((Math.PI * 2) / CONFIG.menuSpinTime);
    return;
  }

  const f = speedFraction();
  const target = (state.elim && spectateTarget()) || ship;

  desiredCamPos(tmpV, target);
  camBase.lerp(tmpV, damp(CONFIG.camFollow, dt));

  // shake grows with speed, boost and impacts
  state.shake = Math.max(0, state.shake - dt * 2);
  const amp = Math.max(0, f - 0.35) * CONFIG.shakeAtSpeed +
    (state.boosting ? CONFIG.shakeOnBoost : 0) + state.shake * 0.6;
  camera.position.set(
    camBase.x + (Math.random() - 0.5) * amp,
    camBase.y + (Math.random() - 0.5) * amp,
    camBase.z + (Math.random() - 0.5) * amp
  );

  lookTarget.set(0, 1, -20).applyQuaternion(target.quaternion).add(target.position);
  // camera "up" = ship's up, so the view rolls with the ship through a loop instead of flipping
  camera.up.set(0, 1, 0).applyQuaternion(target.quaternion);
  camera.lookAt(lookTarget);

  // FOV widens with speed (+ extra kick while boosting)
  const targetFov = CONFIG.fovMin + (CONFIG.fovMax - CONFIG.fovMin) * f + (state.boosting ? 6 : 0);
  camera.fov += (targetFov - camera.fov) * damp(4, dt);
  camera.updateProjectionMatrix();
}

// ============================================================================
// Main loop
// ============================================================================
const clock = new THREE.Clock();

// boost packs in use: the normal ones; in multiplayer 2 more per CONFIG.boostPackExtra player
// count the flight has reached (everyone in the flight counts the same lobby list)
function boostPacksInUse() {
  if (!state.multi) return CONFIG.boostPackCount;
  const flying = lobby.players.filter((p) => p.flying).length;
  return CONFIG.boostPackCount + 2 * CONFIG.boostPackExtra.filter((n) => flying >= n).length;
}

function tick() {
  const dt = Math.min(clock.getDelta(), 0.05);

  if (state.mode === 'countdown') {
    state.countdown -= dt;
    if (state.countdown <= 0) {
      state.mode = 'playing';
      setMessage('GO!');
      beep(1200, 0.4, 'triangle', 0.2);
      playMusic('flight', CONFIG.flightMusicDelay); // right after the ding, seamless loop until the end
      setTimeout(() => { if (state.mode === 'playing') setMessage(''); }, 700);
    } else {
      const n = Math.ceil(state.countdown);
      if (messageEl.textContent !== String(n)) { setMessage(String(n)); beep(600, 0.15, 'triangle', 0.15); }
    }
  } else if (state.mode === 'playing') {
    state.time += dt;
    updateFlight(dt);
  } else if (state.mode === 'finished') {
    updateFlight(dt); // keep flying after the finish, timer stopped
  }

  setBoostPackCount(boostPacksInUse());
  if (state.world === 'open') updateBoostPacks(dt);
  if (state.survival) {
    updateHunters(dt);
    if (state.mode === 'playing') {
      if (state.health <= 0 && state.exploding === 0) crash(); // shot down -> game over
      checkSurvivalLevel();
    }
  } else if (state.multi) {
    updatePlayers(dt, clock.oldTime); // (oldTime: when this frame started, in ms)
    if (state.dogfight) updateDogfight(dt);
  } else if (state.world === 'open') {
    updateNpcs(dt);
  }
  if (state.elim) updateElimination(dt); // (Singleplayer too: the bots)
  if ((!state.multi || state.dogfight) && !state.elim) updateWeapons(dt); // no weapons in a race / flying together
  updateCamera(dt);
  if (state.world === 'open' && !state.multi && (state.mode === 'playing' || state.mode === 'finished')) updateNpcSpotting(dt);
  if (state.dogfight) spotPlanes(dt); // view markers for the other players + NPCs
  checkProgress(); // (Singleplayer only; Survival kills don't count for Open World)
  updateSpeedLines(dt);
  updateExplosions(dt);
  updateEffects(dt);
  if (state.world === 'open') blinkTowerLights(clock.elapsedTime);
  if (state.world === 'elim') followGround(camera.position);
  if (skyCeiling.visible) followCeiling(camera.position);
  updateAudio(speedFraction());
  updateHud();
  // Mouse controls with the cursor released: "Click to steer"
  const hint = state.mode !== 'ready' && scheme().steer === 'mouse' && !mouseLocked() ? 'block' : 'none';
  if (mouseHintEl.style.display !== hint) mouseHintEl.style.display = hint;
  updateLobby(clock.oldTime);
  drawCrosshair(dt);

  renderer.render(scene, camera);
  requestAnimationFrame(tick);
}

// Multiplayer screens (and the flights started there): all four planes free, own saved plane
onScreen((screen) => {
  const multi = ['multi', 'join', 'lobby'].includes(screen);
  if (multi === inMultiplayer()) return;
  setMultiplayer(multi);
  refreshSkinOptions();
  loadSkin();
});
// start with the plane chosen last time (if the browser remembers it)
loadSkin();
restart();
tick();
