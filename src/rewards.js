// Rewards: which gold planes are unlocked (saved in localStorage 'speed.unlocks').
import { CONFIG } from './config.js';

const STORAGE_KEY = 'speed.unlocks';
const unlocked = new Set();
try {
  const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
  if (Array.isArray(saved)) saved.forEach((id) => unlocked.add(id));
} catch {
  // storage blocked or broken: start with nothing unlocked
}

// normal planes are always available; gold ones once earned
export const isUnlocked = (skin) => !skin.gold || unlocked.has(skin.id);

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

// how a gold plane is earned (shown in the plane dropdown while locked)
export function requirement(skin) {
  if (skin.base === 'arrow') return `all ${CONFIG.ringCount} rings in a race`;
  return `${CONFIG.rewardKills[skin.base]} kills in one Open World flight`;
}
