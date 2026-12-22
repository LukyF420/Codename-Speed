// Menu screens and player name. (What happens inside the lobby screens: lobby.js)
import { state } from './state.js';
import { initAudio, audio, soundSettings, setSound, beep } from './audio.js';
import { menuScreens, nameForm, nameInput, nameHintEl, pilotNameEls, soundChecks, soundSliders } from './dom.js';

// ============================================================================
// Sound settings (bottom left on every menu screen): on / off + volume for wind, guns, effects, music
// (music only plays in flight: no sample here)
// ============================================================================
function showSoundSettings() {
  for (const box of soundChecks) box.checked = soundSettings[box.dataset.sound].on;
  for (const bar of soundSliders) {
    bar.value = Math.round(soundSettings[bar.dataset.vol].vol * 100);
    bar.disabled = !soundSettings[bar.dataset.vol].on;
  }
}
// a short sample of the channel, so you hear what you set
function testSound(channel) {
  initAudio(); // (a click counts as a user gesture: audio may start)
  if (audio.ctx.state === 'suspended') audio.ctx.resume();
  if (channel === 'guns') [0, 70, 140].forEach((ms) => setTimeout(() => beep(190, 0.05, 'square', 0.035, 'guns'), ms));
  if (channel === 'effects') beep(880, 0.2, 'triangle', 0.15);
}
for (const box of soundChecks) {
  box.addEventListener('change', () => {
    setSound(box.dataset.sound, { on: box.checked });
    showSoundSettings();
    box.blur(); // keys go back to the game (a focused input swallows them)
    if (box.checked) testSound(box.dataset.sound);
  });
}
for (const bar of soundSliders) {
  bar.addEventListener('input', () => setSound(bar.dataset.vol, { vol: Number(bar.value) / 100 }));
  bar.addEventListener('change', () => {
    bar.blur();
    testSound(bar.dataset.vol);
  });
}
showSoundSettings();

// ============================================================================
// Player name (saved in localStorage 'speed.name')
// ============================================================================
const STORAGE_KEY = 'speed.name';
const NAME_MAX = 16;
nameInput.maxLength = NAME_MAX;

// no control / invisible characters, single spaces, at most NAME_MAX characters
export function cleanName(text) {
  const visible = String(text).replace(/\s+/g, ' ').replace(/\p{C}/gu, '').trim();
  return [...visible].slice(0, NAME_MAX).join('').trim();
}

let name = '';
try { name = cleanName(localStorage.getItem(STORAGE_KEY) || ''); } catch { /* storage blocked */ }
export const playerName = () => name;

nameForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const entered = cleanName(nameInput.value);
  nameHintEl.classList.toggle('error', !entered);
  if (!entered) return;
  name = entered;
  try { localStorage.setItem(STORAGE_KEY, name); } catch { /* storage blocked: kept for this session only */ }
  showScreen(state.home);
});

// ============================================================================
// Screens
// ============================================================================
// screen: name | main | single | multi | join | lobby (only visible while state.mode is 'ready').
// Each block in index.html lists its screens in data-screen.
const listeners = [];
export const onScreen = (fn) => listeners.push(fn); // fn(screen) after every change

export function showScreen(screen) {
  state.menu = name ? screen : 'name'; // no way past the name screen without a name
  for (const el of menuScreens) el.style.display = el.dataset.screen.split(' ').includes(state.menu) ? 'block' : 'none';
  if (document.activeElement) document.activeElement.blur(); // keys go to the game, not to a hidden element
  for (const el of pilotNameEls) el.textContent = name; // (textContent: a name can never inject HTML)
  if (state.menu === 'name') {
    nameInput.value = name;
    nameHintEl.classList.remove('error');
    nameInput.focus();
    nameInput.select();
  }
  for (const fn of listeners) fn(state.menu);
}

// buttons: <button data-goto="screen">
for (const button of document.querySelectorAll('#menu [data-goto]')) {
  button.addEventListener('click', () => showScreen(button.dataset.goto));
}

// Menu navigation keys. Returns true if the key was used (the caller then ignores it).
export function menuKey(e) {
  if (e.ctrlKey || e.altKey || e.metaKey) return false;
  const enter = e.code === 'Enter' || e.code === 'NumpadEnter';
  // a focused button (Tab) reacts to Enter / Space itself
  if ((enter || e.code === 'Space') && e.target instanceof HTMLButtonElement) return true;
  if (enter) { // Enter = the screen's main button (data-default)
    const button = document.querySelector(`#menu [data-screen~="${state.menu}"] [data-default]`);
    if (button) {
      e.preventDefault();
      if (!e.repeat) button.click(); // a held key doesn't jump through several screens
      return true;
    }
  }
  let next = null;
  // (not in the lobby: leaving it by accident would end it for everyone)
  if (e.code === 'Escape' && state.menu !== 'main' && state.menu !== 'lobby') next = 'main';
  else if (state.menu === 'main') {
    if (e.code === 'KeyM') next = 'multi';
    if (e.code === 'KeyN') next = 'name';
  } else if (state.menu === 'name' && enter) next = 'name'; // clicked beside the field: focus it again
  if (!next) return false;
  e.preventDefault(); // (N must not be typed into the name field)
  if (!e.repeat) showScreen(next);
  return true;
}
