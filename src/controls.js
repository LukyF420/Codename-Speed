// Flight controls: three schemes (WASD, Arrow-Keys, Mouse), chosen in the menu (bottom left) and
// saved in localStorage 'speed.controls'. Only the keys of the chosen scheme work in flight.
// Also: the keyboard + mouse picture (hover tooltip in the menu, 5 s at the start of a flight).
import { CONFIG } from './config.js';
import { clamp, camera } from './core.js';
import { controlsSelect, controlsTipEl, controlsShowEl, invertBox } from './dom.js';
import { keys, pointer } from './state.js';

// steer / boost / fire / brake: the keys (codes) or mouse buttons (mouse0 = left, mouse2 = right);
// fireKey: shown in the HUD weapon line; legend: the lines under the picture
export const SCHEMES = [
  {
    id: 'wasd', name: 'WASD', steer: 'keys', left: 'KeyA', right: 'KeyD', up: 'KeyW', down: 'KeyS',
    boost: ['ShiftLeft', 'ShiftRight'], fire: 'mouse0', brake: 'mouse2', fireKey: 'LEFT CLICK',
    legend: [['steer', 'W A S D', 'Steering'], ['boost', 'Shift', 'Boost'], ['fire', 'Left click', 'Shoot'],
      ['brake', 'Right click', 'Brake']],
  },
  {
    id: 'arrows', name: 'Arrow-Keys', steer: 'keys', left: 'ArrowLeft', right: 'ArrowRight', up: 'ArrowUp', down: 'ArrowDown',
    boost: ['Space'], fire: 'KeyC', brake: ['ControlLeft', 'ControlRight'], fireKey: 'C',
    legend: [['steer', 'Arrow keys', 'Steering'], ['boost', 'Space', 'Boost'], ['fire', 'C', 'Shoot'],
      ['brake', 'Ctrl', 'Brake']],
  },
  {
    id: 'mouse', name: 'Mouse', steer: 'mouse',
    boost: ['ShiftLeft', 'ShiftRight'], fire: 'mouse0', brake: 'mouse2', fireKey: 'LEFT CLICK',
    legend: [['steer', 'Mouse', 'Steering'], ['boost', 'Shift', 'Boost'], ['fire', 'Left click', 'Shoot'],
      ['brake', 'Right click', 'Brake']],
  },
];

let current = 0;
try {
  const saved = SCHEMES.findIndex((s) => s.id === localStorage.getItem('speed.controls'));
  if (saved >= 0) current = saved;
} catch { /* storage blocked */ }
export const scheme = () => SCHEMES[current];

// ============================================================================
// Reading the input (flight)
// ============================================================================
const held = (what) => {
  if (what === 'mouse0') return pointer.fire;
  if (what === 'mouse2') return pointer.brake;
  return (Array.isArray(what) ? what : [what]).some((code) => keys.has(code));
};
export const boostHeld = () => held(scheme().boost);
export const brakeHeld = () => held(scheme().brake);
export const fireHeld = () => held(scheme().fire);
export const usesCtrl = () => scheme().brake.includes?.('ControlLeft') === true;

// "Invert up / down" (menu SETTINGS, every scheme, saved in 'speed.invert', on by default):
// on = up (W, Arrow Up, cursor above the middle) = nose down, like a flight stick; off = nose up
let invert = true;
try { const v = localStorage.getItem('speed.invert'); if (v !== null) invert = v === '1'; } catch { /* storage blocked */ }
invertBox.checked = invert;
invertBox.addEventListener('change', () => {
  invert = invertBox.checked;
  try { localStorage.setItem('speed.invert', invert ? '1' : '0'); } catch { /* storage blocked */ }
  invertBox.blur(); // keys go back to the game
});
const upSign = () => (invert ? -1 : 1); // "up" input -> pitch (+ = nose up)

// Mouse steering: the cursor marks a direction; the plane turns toward it (faster the farther
// away it is) and the cursor moves toward the middle by what the plane turned (followTurn), so
// the plane flies where the cursor points. Angles of the cursor from the middle of the view:
const focal = () => (window.innerHeight / 2) / Math.tan((camera.fov * Math.PI) / 360); // px per tan(angle)
const aim = { right: 0, up: 0 }; // rad
function cursorAngles() {
  const f = focal();
  aim.right = Math.atan((pointer.x - window.innerWidth / 2) / f);
  aim.up = Math.atan((window.innerHeight / 2 - pointer.y) / f);
  return aim;
}
const deadZone = (a) => {
  const d = (CONFIG.mouseDeadZone * Math.PI) / 180;
  return Math.abs(a) < d ? 0 : a - Math.sign(a) * d;
};
// steering: yaw + = left, pitch + = nose up; -1..1 (main.js multiplies by the turn rates)
export function steerInput(out) {
  const s = scheme();
  if (s.steer === 'mouse' && !mouseLocked()) {
    out.yaw = 0; // cursor released: fly straight until clicked in again
    out.pitch = 0;
  } else if (s.steer === 'mouse') {
    cursorAngles();
    out.yaw = clamp((-CONFIG.mouseAimGain * deadZone(aim.right)) / CONFIG.maxYawRate, -1, 1);
    out.pitch = upSign() * clamp((CONFIG.mouseAimGain * deadZone(aim.up)) / CONFIG.maxPitchRate, -1, 1);
  } else {
    const up = (keys.has(s.up) ? 1 : 0) - (keys.has(s.down) ? 1 : 0);
    out.yaw = (keys.has(s.left) ? 1 : 0) - (keys.has(s.right) ? 1 : 0);
    out.pitch = upSign() * up;
  }
  return out;
}
// every frame in flight after the plane turned (rad/s, yaw + = left, pitch + = nose up): the cursor's
// direction gets that much closer to the middle (never past it)
const toward = (a, step) => { // angle a moved by the turn; stops at the middle instead of passing it
  const next = a - step;
  return Math.sign(next) !== Math.sign(a) ? 0 : next;
};
export function followTurn(yawRate, pitchRate, dt) {
  if (scheme().steer !== 'mouse' || !mouseLocked()) return;
  cursorAngles();
  const right = toward(aim.right, -yawRate * dt);           // turning right = toward a cursor on the right
  const up = toward(aim.up, upSign() * pitchRate * dt);     // inverted: nose down = toward a cursor above
  const f = focal();
  pointer.x = window.innerWidth / 2 + f * Math.tan(right);
  pointer.y = window.innerHeight / 2 - f * Math.tan(up);
}
// Mouse controls in flight: the cursor is locked (pointer lock) so it can't leave the window.
// The browser hides it and only reports movement: the game keeps its own cursor position, clamped
// to the window (the HUD draws it). Esc: the browser releases the lock (pages can't stop that).
export const mouseLocked = () => document.pointerLockElement === document.body;
let releasedAt = -Infinity;
let movedAt = 0; // last mouse movement (performance.now)
export function lockMouse() {
  if (scheme().steer !== 'mouse' || mouseLocked()) return;
  try {
    // needs a click / key press; refused otherwise (and ~1 s after an Esc): "Click to steer" shows
    document.body.requestPointerLock()?.catch?.(() => {});
  } catch { /* refused */ }
}
export function unlockMouse() {
  if (mouseLocked()) document.exitPointerLock();
}
// Esc in flight: true = it only released the cursor (the browser does that itself; the key press
// may or may not reach the page before the lock is gone), so it must not also leave the flight
export function escFreesMouse() {
  if (mouseLocked()) { unlockMouse(); return true; }
  return performance.now() - releasedAt < 300;
}
document.addEventListener('pointerlockchange', () => {
  if (mouseLocked()) { // start in the middle = no steering
    pointer.x = window.innerWidth / 2;
    pointer.y = window.innerHeight / 2;
  } else releasedAt = performance.now();
});
// every frame in flight: no mouse movement for mouseReturnDelay -> the cursor glides back to the
// middle (slowing down near it), so the plane goes back to straight flight
export function updateMouse(dt) {
  if (!mouseLocked() || performance.now() - movedAt < CONFIG.mouseReturnDelay * 1000) return;
  const k = 1 - Math.exp((-3 * dt) / CONFIG.mouseReturnTime); // 95 % of the way in mouseReturnTime
  pointer.x += (window.innerWidth / 2 - pointer.x) * k;
  pointer.y += (window.innerHeight / 2 - pointer.y) * k;
}
document.addEventListener('pointerlockerror', () => {}); // refused: the player clicks in
window.addEventListener('mousemove', (e) => {
  if (mouseLocked()) {
    if (e.movementX || e.movementY) movedAt = performance.now();
    pointer.x = clamp(pointer.x + e.movementX, 0, window.innerWidth);
    pointer.y = clamp(pointer.y + e.movementY, 0, window.innerHeight);
  } else {
    pointer.x = e.clientX;
    pointer.y = e.clientY;
  }
});

// ============================================================================
// The picture: a simple keyboard + a mouse, the scheme's keys lit in the color of their action
// ============================================================================
const ROWS = [
  ['KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyY', 'KeyU', 'KeyI', 'KeyO', 'KeyP'],
  ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH', 'KeyJ', 'KeyK', 'KeyL'],
  ['ShiftLeft', 'KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB', 'KeyN', 'KeyM', 'ShiftRight'],
  ['ControlLeft', 'Space', 'ControlRight'],
];
const ARROWS = [['', 'ArrowUp', ''], ['ArrowLeft', 'ArrowDown', 'ArrowRight']];
const CAPTION = { ShiftLeft: 'Shift', ShiftRight: 'Shift', ControlLeft: 'Ctrl', ControlRight: 'Ctrl', Space: 'Space',
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' };

function actionOf(s, code) {
  const list = (what) => (Array.isArray(what) ? what : [what]);
  if (s.steer === 'keys' && [s.left, s.right, s.up, s.down].includes(code)) return 'steer';
  for (const a of ['boost', 'fire', 'brake']) if (list(s[a]).includes(code)) return a;
  return '';
}

function keyEl(s, code) {
  const k = document.createElement('span');
  k.className = `key ${code ? actionOf(s, code) : 'gap'} ${code === 'Space' ? 'wide' : ''}`;
  k.textContent = code ? CAPTION[code] ?? code.slice(3) : '';
  return k;
}

// the whole picture for scheme s (built from text only: no HTML strings)
function buildPicture(s) {
  const box = document.createElement('div');
  box.className = 'ctlpic';
  const head = document.createElement('div');
  head.className = 'ctlhead';
  head.textContent = `CONTROLS · ${s.name}`;
  const devices = document.createElement('div');
  devices.className = 'ctldevices';
  const board = document.createElement('div');
  board.className = 'ctlboard';
  for (const row of ROWS) {
    const r = document.createElement('div');
    r.className = 'ctlrow';
    r.append(...row.map((code) => keyEl(s, code)));
    board.append(r);
  }
  const arrows = document.createElement('div');
  arrows.className = 'ctlarrows';
  for (const row of ARROWS) {
    const r = document.createElement('div');
    r.className = 'ctlrow';
    r.append(...row.map((code) => keyEl(s, code)));
    arrows.append(r);
  }
  // mouse: two buttons + body; the body lights up for mouse steering
  const mouse = document.createElement('div');
  mouse.className = `ctlmouse ${s.steer === 'mouse' ? 'steer' : ''}`;
  const buttons = document.createElement('div');
  buttons.className = 'ctlbuttons';
  for (const b of ['mouse0', 'mouse2']) {
    const btn = document.createElement('span');
    btn.className = ['boost', 'fire', 'brake'].find((a) => s[a] === b) ?? '';
    buttons.append(btn);
  }
  const body = document.createElement('div');
  body.className = 'ctlbody';
  body.textContent = s.steer === 'mouse' ? '✥' : '';
  mouse.append(buttons, body);
  devices.append(board, arrows, mouse);
  const legend = document.createElement('div');
  legend.className = 'ctllegend';
  for (const [action, what, does] of s.legend) {
    const line = document.createElement('div');
    const dot = document.createElement('i');
    dot.className = action;
    line.append(dot, `${what} – ${does}`);
    legend.append(line);
  }
  box.append(head, devices, legend);
  return box;
}

// ============================================================================
// Menu dropdown + hover tooltip at the cursor, and the picture at the start of a flight
// ============================================================================
SCHEMES.forEach((s, i) => controlsSelect.add(new Option(s.name, i)));
controlsSelect.value = current;
const changed = []; // fn() after a change (menu help line)
export const onControlsChange = (fn) => { changed.push(fn); fn(); };

controlsSelect.addEventListener('change', () => {
  current = Number(controlsSelect.value);
  try { localStorage.setItem('speed.controls', scheme().id); } catch { /* storage blocked */ }
  controlsSelect.blur(); // keys go back to the game
  controlsTipEl.replaceChildren(buildPicture(scheme()));
  for (const fn of changed) fn();
});

function placeTip(e) {
  const w = controlsTipEl.offsetWidth;
  const h = controlsTipEl.offsetHeight;
  // beside the cursor, always inside the window
  controlsTipEl.style.left = `${clamp(e.clientX + 18, 8, window.innerWidth - w - 8)}px`;
  controlsTipEl.style.top = `${clamp(e.clientY - h - 18, 8, window.innerHeight - h - 8)}px`;
}
controlsSelect.addEventListener('mouseenter', (e) => {
  controlsTipEl.replaceChildren(buildPicture(scheme()));
  controlsTipEl.style.display = 'block';
  placeTip(e);
});
controlsSelect.addEventListener('mousemove', placeTip);
controlsSelect.addEventListener('mouseleave', () => { controlsTipEl.style.display = 'none'; });

// start of a flight: the picture fades in at the bottom, stays controlsShowTime s, fades out
let showTimer = 0;
export function showControls() {
  controlsShowEl.replaceChildren(buildPicture(scheme()));
  controlsShowEl.classList.add('on');
  clearTimeout(showTimer);
  showTimer = setTimeout(() => controlsShowEl.classList.remove('on'), CONFIG.controlsShowTime * 1000);
}
export function hideControls() {
  clearTimeout(showTimer);
  controlsShowEl.classList.remove('on');
  controlsTipEl.style.display = 'none';
}
