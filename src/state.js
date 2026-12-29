// Shared game state: state object, input state, flight direction, hit marker.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { clamp } from './core.js';

// ============================================================================
// Game state
// ============================================================================
export const state = {
  mode: 'ready', // ready | countdown | playing | finished | over (Survival: you died; Elimination Race: you're out)
  menu: 'main',  // menu screen while mode is 'ready': name | main | single | multi | join | lobby (see menu.js)
  home: 'main',  // screen after entering a name: main, or join (opened with an invite link)
  world: 'race', // race | open | elim (Elimination Race track, trackgen.js)
  countdown: 0,
  time: 0,
  speed: 0,
  boost: 1,
  boosting: false,
  boostLock: 0,
  boostFlash: 0,   // 1 -> 0 after picking up a boost pack (blue glow on the boost bar)    // s left of the empty-bar lockout (no boost, no refill)
  braking: false,  // air brake held (Ctrl / right mouse)
  yawRate: 0,
  pitchRate: 0,
  nextRing: 0,
  ringsHit: 0,
  checkpoint: { pos: new THREE.Vector3(), dir: new THREE.Vector3() },
  invulnerable: 0,
  exploding: 0,  // > 0 while the ship is blown up, counts down to the respawn
  stalled: false, // above the ceiling: engine off, no steering, the plane glides back down (main.js)
  outside: 0,    // s outside the world border walls (city modes): CONFIG.borderGrace s, then it explodes
  kills: 0,      // NPC planes destroyed (open world)
  shake: 0,
  flash: 0,
  // Survival
  survival: false, // true while in Survival mode (world = 'open')
  health: 100,
  heal: 0,         // green screen flash after picking up a health pack, 0..1
  pickups: 0,      // health packs picked up (the HUD shows "+HEALTH" when this changes)
  hurt: 0,         // red screen-edge flash, 0..1
  multi: false,    // true while flying together (world = 'open', see lobby.js)
  dogfight: false, // multi with weapons: Dogfight (see dogfight.js)
  elim: false,     // multi: Elimination Race (see elimination.js)
  matchOver: false,// Dogfight: time is up, the ranking is shown (no more firing)
  firing: false,   // own guns / laser fire right now (sent to the others)
  level: 1,        // hunters' speed level (one per minute)
  speedClass: 0,   // index in CONFIG.speedClasses (Singleplayer: own choice; multiplayer: the host's)
};

// every speed (planes + NPCs, all modes) × this (speed class)
export const speedFactor = () => CONFIG.speedClasses[state.speedClass].factor;

// full boost bar, lockout over, blue glow on the bar (boost pack, or a kill)
export function fillBoost() {
  state.boost = 1;
  state.boostLock = 0;
  state.boostFlash = 1;
}

// keys currently held (see main.js input)
export const keys = new Set();

// mouse buttons (only in flight: in the menu the mouse is for the dropdown)
// left = fire, right = air brake
export const pointer = { fire: false, brake: false, x: window.innerWidth / 2, y: window.innerHeight / 2 }; // x, y: cursor

// ship nose direction, updated every frame
export const forward = new THREE.Vector3();

// hit marker timers (set on hits, drawn by the crosshair)
export const hitMarker = { t: 0, kill: 0 };

export function speedFraction() {
  return clamp(state.speed / CONFIG.speedFeelMax, 0, 1);
}
