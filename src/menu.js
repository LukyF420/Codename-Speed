// Menu screens: player name, main menu, Singleplayer, Multiplayer.
import { state } from './state.js';
import { menuScreens, nameForm, nameInput, nameHintEl, pilotNameEl } from './dom.js';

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
  showScreen('main');
});

// ============================================================================
// Screens
// ============================================================================
// screen: name | main | single | multi (only visible while state.mode is 'ready')
export function showScreen(screen) {
  state.menu = name ? screen : 'name'; // no way past the name screen without a name
  for (const el of menuScreens) el.style.display = el.dataset.screen === state.menu ? 'block' : 'none';
  if (document.activeElement) document.activeElement.blur(); // keys go to the game, not to a hidden element
  pilotNameEl.textContent = name; // (textContent: a name can never inject HTML)
  if (state.menu === 'name') {
    nameInput.value = name;
    nameHintEl.classList.remove('error');
    nameInput.focus();
    nameInput.select();
  }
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
  let next = null;
  if (e.code === 'Escape' && state.menu !== 'main') next = 'main';
  else if (state.menu === 'main') {
    if (enter) next = 'single';
    if (e.code === 'KeyM') next = 'multi';
    if (e.code === 'KeyN') next = 'name';
  } else if (state.menu === 'name' && enter) next = 'name'; // clicked beside the field: focus it again
  if (!next) return false;
  e.preventDefault(); // (N must not be typed into the name field)
  if (!e.repeat) showScreen(next); // a held key doesn't jump through several screens
  return true;
}
