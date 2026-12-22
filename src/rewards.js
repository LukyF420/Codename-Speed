// Progression: which planes are unlocked (saved in localStorage 'speed.progress').
// Everyone starts with the Arrow. Twin, Stingray and Halo each have their own condition (any order);
// the gold planes are challenges flown in their plane, open once all four planes are unlocked.
// The conditions are checked in main.js; the numbers are in CONFIG.progress.
// (The old key 'speed.unlocks' from the first reward system is ignored on purpose: a fresh start.)
import { CONFIG } from './config.js';

const STORAGE_KEY = 'speed.progress';
const BASES = ['twin', 'stingray', 'halo'];
const unlocked = new Set();
try {
  const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
  if (Array.isArray(saved)) saved.forEach((id) => { if (typeof id === 'string') unlocked.add(id); });
} catch {
  // storage blocked or broken: start with the Arrow only
}

// Multiplayer (its menu screens + flights): the four planes are free there, gold planes still need
// the progression. Switched by main.js when the menu screen changes.
let multiplayer = false;
export const setMultiplayer = (on) => { multiplayer = on; };
export const inMultiplayer = () => multiplayer;

export const isUnlocked = (skin) => skin.id === 'arrow' || (multiplayer && !skin.gold) || unlocked.has(skin.id);
// the gold challenges count once all four planes are unlocked
export const allBasesUnlocked = () => BASES.every((id) => unlocked.has(id));
export const unlockedCount = () => 1 + unlocked.size; // (+ the Arrow)

// returns true only the first time (so the banner shows once)
export function unlock(id) {
  if (unlocked.has(id)) return false;
  unlocked.add(id);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...unlocked]));
  } catch {
    // storage blocked: unlocked for this session only
  }
  return true;
}

// how a plane is earned (shown in the plane dropdown while locked)
const mmss = (sec) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
const className = (i) => CONFIG.speedClasses[i].name;
export function requirement(skin) {
  const P = CONFIG.progress;
  if (skin.gold && !allBasesUnlocked()) return 'unlock all four planes first';
  switch (skin.id) {
    case 'twin': return 'finish a Race';
    case 'stingray': return `survive ${mmss(P.stingraySurvive)} in Survival`;
    case 'halo': return `all ${CONFIG.ringCount} rings in a Race at ${className(P.haloClass)}`;
    case 'arrow-gold': return `Arrow: all ${CONFIG.ringCount} rings at ${className(P.goldArrowClass)} under ${P.goldArrowTime} s, no crash`;
    case 'twin-gold': return `Twin: survive ${mmss(P.goldTwinSurvive)} in Survival at ${className(P.goldTwinClass)}+`;
    case 'stingray-gold': return `Stingray: ${P.goldStingrayKills} kills in the first ${mmss(P.goldStingrayTime)} of Open World`;
    case 'halo-gold': return `Halo: survive ${mmss(P.goldHaloSurvive)} in Survival, no health pack`;
    default: return '';
  }
}
