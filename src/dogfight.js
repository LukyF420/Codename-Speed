// Dogfight (multiplayer): weapons against the other players, health, kills, match time and
// shared packs. The shooter's own game decides what it hits (you hit what you see) and tells
// the host; the host keeps everyone's health and the score and tells the others.
import { CONFIG } from './config.js';
import { V } from './core.js';
import { messageEl, matchTimeEl, killFeedEl, scoreboardEl, scoreHeadEl, scoreRowsEl, scoreNoteEl, scoreColEls } from './dom.js';
import { state, keys, hitMarker, fillBoost } from './state.js';
import { beep } from './audio.js';
import { openSpawn } from './world.js';
import { ship } from './planes.js';
import { updateSpotting } from './npcs.js';
import { combat, selfTarget, rocketAtMe, showRemoteFire, launchRemoteRocket } from './weapons.js';
import { packHook, setPack, healthPacks, boostPacks, fullHealth, updateHealthPacks, clearEnemyShots } from './survival.js';
import { formatTime } from './hud.js';
import { sendToHost, sendToGuest } from './net.js';
import { PLAYER_COLORS, others, npcViews } from './players.js';
import { lobby, HOST_ID, connectMatch, endFlight } from './lobby.js';
import { npcLink, npcName, simNpc, npcDown, npcRocket, startNpcs, stopNpcs, updateMatchNpcs } from './mpnpcs.js';

// main.js sets explode(): blow up the own plane (shot down / rammed), without reporting it again
export const dogfightHooks = { explode() {} };

const now = () => performance.now();
const isHost = () => lobby.role === 'host';
const inLobby = (id) => lobby.players.find((p) => p.id === id);
const flying = (id) => !!inLobby(id)?.flying;
const nameOf = (id) => inLobby(id)?.name ?? 'Someone';
const HOW = ['shot', 'crash', 'ram'];
const isId = (n) => Number.isInteger(n) && n >= 0 && n < 1e6;
const isNpcNo = (n) => Number.isInteger(n) && n >= 0 && n < CONFIG.lobbyNpcMax;

// ============================================================================
// What every player knows (from the host's messages)
// ============================================================================
const view = {
  scores: new Map(), // id -> { kills, deaths }
  npcScores: new Map(), // NPC number -> { kills, deaths }
  endsAt: 0,         // time is up at this moment (ms, own clock); 0 = no limit
  over: false,
  overAt: 0,
  killedBy: -1,      // who shot us down last (-1: crashed / an NPC)
  killedNpc: -1,     // the NPC that shot us down (-1: none)
  killedHow: 'crash',
};
const feed = [];     // kill feed: { text, me, at }
const playerList = []; // the other players + the NPCs: targets for the own weapons (weapons.js)
const pending = new Map(); // own hits not sent yet: player id -> damage
const pendingNpc = new Map(); // ... on NPCs: NPC number -> damage
const pendingHurt = new Map(); // damage NPCs did to us, not sent yet: NPC number -> damage
let lastSend = 0;

// ============================================================================
// Host: health, score, time, packs
// ============================================================================
const host = {
  players: new Map(), // id -> { hp, kills, deaths, deadUntil, lastHitBy, lastHitAt, lastNpc, lastNpcAt }
  npcs: new Map(),    // NPC number -> { kills, deaths }
  endsAt: 0, over: false, overAt: 0, timer: 0,
  packs: { health: [], boost: [] }, // ms when a taken pack is back (0 = there)
};

function record(id) {
  if (!inLobby(id)) return null;
  if (!host.players.has(id)) {
    host.players.set(id, { hp: fullHealth(), kills: 0, deaths: 0, deadUntil: 0, lastHitBy: -1, lastHitAt: 0,
      lastNpc: -1, lastNpcAt: 0 });
  }
  return host.players.get(id);
}
function npcRecord(k) {
  if (!simNpc(k)) return null;
  if (!host.npcs.has(k)) host.npcs.set(k, { kills: 0, deaths: 0 });
  return host.npcs.get(k);
}

// host -> one player (the host itself: straight to the own handler)
function toPlayer(id, msg) {
  if (id === HOST_ID) guestMessage(msg);
  else sendToGuest(id, msg);
}
function toAll(msg, except = -1) {
  for (const p of lobby.players) if (p.flying && p.id !== except) toPlayer(p.id, msg);
}
// player -> host (the host itself: straight to the host handler)
function toHost(msg) {
  if (isHost()) hostMessage(HOST_ID, msg);
  else sendToHost(msg);
}

function scoreMessage() {
  return {
    t: 'score', over: host.over,
    left: host.endsAt ? Math.max(0, host.endsAt - now()) : -1,
    list: [...host.players].map(([id, r]) => [id, r.kills, r.deaths]),
    npcs: [...host.npcs].map(([k, r]) => [k, r.kills, r.deaths]),
  };
}

function packsMessage() {
  const back = (list) => list.map((t) => Math.max(0, (t - now()) / 1000));
  return { t: 'packs', health: back(host.packs.health), boost: back(host.packs.boost) };
}

function startHostMatch() {
  host.players.clear();
  host.npcs.clear();
  for (const p of lobby.players) if (p.flying) record(p.id);
  for (let k = 0; k < lobby.npcs.count; k++) npcRecord(k);
  const minutes = lobby.match.minutes;
  host.endsAt = minutes ? now() + (CONFIG.countdown + minutes * 60) * 1000 : 0; // the clock starts at GO
  host.over = false;
  host.packs.health = healthPacks.map(() => 0);
  host.packs.boost = boostPacks.map(() => 0);
  clearInterval(host.timer);
  host.timer = setInterval(hostTick, 250); // (also runs while the host's tab is hidden, once a second)
  toAll(scoreMessage());
}

function hostTick() {
  if (!isHost() || !lobby.flight || !state.dogfight) { clearInterval(host.timer); return; }
  if (!host.over && host.endsAt && now() >= host.endsAt) finishMatch();
  if (host.over && now() - host.overAt >= CONFIG.dogfightResultTime * 1000) endFlight();
}

function finishMatch() {
  host.over = true;
  host.overAt = now();
  toAll(scoreMessage());
}

// a player is down. by: who gets the kill (-1: nobody). how: shot | crash | ram.
// byNpc: the NPC that gets the kill (shot them down, or hit them shortly before a crash)
function kill(to, by, how, byNpc = -1) {
  const t = record(to);
  if (!t) return;
  t.deaths++;
  t.hp = fullHealth();
  t.deadUntil = now() + CONFIG.dogfightRespawn * 1000;
  t.lastHitBy = -1;
  t.lastNpc = -1;
  const killer = by !== to ? record(by) : null;
  if (killer) killer.kills++;
  const npcKiller = !killer && byNpc >= 0 ? npcRecord(byNpc) : null;
  if (npcKiller) npcKiller.kills++;
  toAll({ t: 'kill', by: killer ? by : -1, to, how, nby: npcKiller ? byNpc : -1 });
  toAll(scoreMessage());
}

// an NPC is down: back after npcRespawn. A player's kill on it counts like a player kill.
function killNpc(k, by, how) {
  const npc = simNpc(k);
  if (!npc || !npc.alive) return;
  npcDown(k);
  const r = npcRecord(k);
  if (r) r.deaths++;
  const killer = record(by);
  if (killer) killer.kills++;
  toAll({ t: 'kill', by: killer ? by : -1, to: -1, npc: k, how });
  toAll(scoreMessage());
}

// a hit by a player in the last dogfightCrashCredit seconds: they get the kill if it crashes
const creditOf = (r, t) => (r.lastHitBy >= 0 && t - r.lastHitAt < CONFIG.dogfightCrashCredit * 1000 ? r.lastHitBy : -1);
// ... the same for an NPC's hit on a player (only if no player gets it)
const npcCreditOf = (r, t) => (r.lastNpc >= 0 && t - r.lastNpcAt < CONFIG.dogfightCrashCredit * 1000 ? r.lastNpc : -1);

// host: the NPCs' own events (mpnpcs.js)
npcLink.rocket = (k, to) => toAll({ t: 'nrocket', n: k, to });
npcLink.crashed = (k) => {
  const npc = simNpc(k);
  if (npc) killNpc(k, creditOf(npc.hunt, now()), 'crash');
};
// every player: an NPC hit us (sent with the own hits)
npcLink.hurt = (amount, k) => {
  if (!state.dogfight || view.over) return;
  pendingHurt.set(k, (pendingHurt.get(k) || 0) + amount);
};

// where the host last saw a player (for the ramming check)
function posOf(id) {
  if (id === HOST_ID) return state.exploding === 0 ? ship.position : null;
  const p = others.get(id);
  return p && p.shown ? p.pos : null;
}

function hostMessage(id, msg) {
  if (!state.dogfight || !lobby.flight || host.over || !flying(id)) return;
  const me = record(id);
  if (!me) return;
  const t = now();
  if (msg.t === 'hit' && isNpcNo(msg.npc)) { // a hit on an NPC
    const npc = simNpc(msg.npc);
    const dmg = msg.dmg;
    if (!npc || !npc.alive || typeof dmg !== 'number' || !(dmg > 0)) return;
    npc.health -= Math.min(dmg, CONFIG.dogfightMaxHit);
    npc.hunt.lastHitBy = id;
    npc.hunt.lastHitAt = t;
    if (npc.health <= 0) killNpc(msg.npc, id, 'shot');
  } else if (msg.t === 'hurt') { // an NPC hit this player
    const npc = isNpcNo(msg.npc) ? simNpc(msg.npc) : null;
    const dmg = msg.dmg;
    if (!npc || typeof dmg !== 'number' || !(dmg > 0) || t < me.deadUntil) return;
    me.hp -= Math.min(dmg, CONFIG.dogfightMaxHit);
    me.lastNpc = msg.npc;
    me.lastNpcAt = t;
    if (me.hp <= 0) kill(id, -1, 'shot', msg.npc);
    else toPlayer(id, { t: 'hp', hp: Math.round(me.hp * 10) / 10 });
  } else if (msg.t === 'hit') {
    const target = record(msg.to);
    const dmg = msg.dmg;
    if (!target || msg.to === id || !flying(msg.to) || typeof dmg !== 'number' || !(dmg > 0)) return;
    if (t < target.deadUntil) return; // already down
    target.hp -= Math.min(dmg, CONFIG.dogfightMaxHit);
    target.lastHitBy = id;
    target.lastHitAt = t;
    if (target.hp <= 0) kill(msg.to, id, 'shot');
    else toPlayer(msg.to, { t: 'hp', hp: Math.round(target.hp * 10) / 10 });
  } else if (msg.t === 'crash') {
    if (t < me.deadUntil) return; // (shot down at the same moment: counts once)
    const npc = isNpcNo(msg.npc) ? simNpc(msg.npc) : null;
    const at = posOf(id);
    // rammed an NPC: both down, nobody gets a kill (if the host saw them close together too)
    if (npc && npc.alive && (!at || at.distanceTo(npc.pos) < 150)) {
      kill(id, -1, 'ram');
      killNpc(msg.npc, -1, 'ram');
      return;
    }
    const other = isId(msg.ram) && msg.ram !== id && flying(msg.ram) ? record(msg.ram) : null;
    const a = posOf(id);
    const b = other && posOf(msg.ram);
    // rammed: both down, nobody gets a kill (only if the host saw them close together too)
    if (other && (!a || !b || a.distanceTo(b) < 150)) {
      kill(id, -1, 'ram');
      if (t >= other.deadUntil) kill(msg.ram, -1, 'ram');
      return;
    }
    // a crash soon after being hit: the hitter gets the kill (a player first, else an NPC)
    const by = creditOf(me, t);
    kill(id, by, 'crash', by >= 0 ? -1 : npcCreditOf(me, t));
  } else if (msg.t === 'rocket') {
    const to = isId(msg.to) ? msg.to : -1;
    toAll({ t: 'rocket', from: id, to, npc: isNpcNo(msg.npc) ? msg.npc : -1 }, id);
  } else if (msg.t === 'pack') {
    const list = host.packs[msg.kind === 'health' ? 'health' : msg.kind === 'boost' ? 'boost' : ''];
    const i = msg.i;
    if (!list || !Number.isInteger(i) || i < 0 || i >= list.length) return;
    if (t < list[i]) { // someone else was first: put it right on the taker's screen
      toPlayer(id, { t: 'pack', kind: msg.kind, i, back: (list[i] - t) / 1000 });
      if (msg.kind === 'health') toPlayer(id, { t: 'hp', hp: Math.round(me.hp * 10) / 10 });
      return;
    }
    const back = msg.kind === 'health' ? CONFIG.healthPackRespawn : CONFIG.boostPackRespawn;
    list[i] = t + back * 1000;
    if (msg.kind === 'health' && t >= me.deadUntil) me.hp = fullHealth();
    toAll({ t: 'pack', kind: msg.kind, i, back }, id);
  }
}

// a player joined the running flight: tell them the score, time and packs
function joined(id) {
  if (!state.dogfight || !isHost()) return;
  record(id);
  toAll(scoreMessage());
  toPlayer(id, packsMessage());
}

// host pressed Esc twice: show the ranking first (a second time: end right away)
function hostEnd() {
  if (!state.dogfight || host.over || state.mode === 'countdown') return false;
  finishMatch();
  return true;
}

// ============================================================================
// Every player: messages from the host
// ============================================================================
const validCount = (n) => (Number.isInteger(n) && n >= 0 ? Math.min(n, 9999) : 0);
const validBack = (n) => (typeof n === 'number' && n > 0 ? Math.min(n, 600) : 0);

function addFeed(text, me) {
  feed.push({ text, me, at: now() });
  if (feed.length > 5) feed.shift();
}

function guestMessage(msg) {
  if (!state.dogfight) return;
  if (msg.t === 'score' && Array.isArray(msg.list)) {
    view.scores.clear();
    for (const row of msg.list.slice(0, CONFIG.lobbyMaxPlayers * 4)) {
      if (Array.isArray(row) && isId(row[0])) view.scores.set(row[0], { kills: validCount(row[1]), deaths: validCount(row[2]) });
    }
    view.npcScores.clear();
    for (const row of Array.isArray(msg.npcs) ? msg.npcs.slice(0, CONFIG.lobbyNpcMax) : []) {
      if (Array.isArray(row) && isNpcNo(row[0])) view.npcScores.set(row[0], { kills: validCount(row[1]), deaths: validCount(row[2]) });
    }
    view.endsAt = typeof msg.left === 'number' && msg.left >= 0 ? now() + Math.min(msg.left, 36e5) : 0;
    if (msg.over === true && !view.over) {
      view.over = true;
      view.overAt = now();
      state.matchOver = true;
      [784, 659, 523, 784].forEach((f, i) => setTimeout(() => beep(f, 0.25, 'triangle', 0.15), i * 160));
    }
  } else if (msg.t === 'kill' && (isId(msg.to) || isNpcNo(msg.npc))) {
    const by = isId(msg.by) ? msg.by : -1;
    const byNpc = isNpcNo(msg.nby) ? msg.nby : -1;
    const how = HOW.includes(msg.how) ? msg.how : 'shot';
    const victim = isId(msg.to) ? nameOf(msg.to) : npcName(msg.npc);
    const killer = by >= 0 ? nameOf(by) : byNpc >= 0 ? npcName(byNpc) : '';
    const text = killer ? `${killer}  ✈  ${victim}` : how === 'ram' ? `${victim} rammed` : `${victim} crashed`;
    addFeed(text, by === lobby.me || msg.to === lobby.me);
    if (by === lobby.me) {
      fillBoost(); // a kill fills the boost bar
      hitMarker.kill = 0.4;
      beep(60, 0.6, 'sawtooth', 0.2);
    }
    if (msg.to === lobby.me) {
      view.killedBy = by;
      view.killedNpc = byNpc;
      view.killedHow = how;
      if (state.exploding === 0) dogfightHooks.explode();
    }
  } else if (msg.t === 'hp' && typeof msg.hp === 'number' && Number.isFinite(msg.hp)) {
    const hp = Math.max(0, Math.min(msg.hp, fullHealth()));
    if (state.exploding > 0) return;
    if (hp < state.health) { // hit: red flash at the screen edges, like in Survival
      const amount = state.health - hp;
      state.hurt = Math.min(1, Math.max(state.hurt, 0.45) + amount * 0.02);
      state.shake = Math.max(state.shake, 0.5);
      beep(90, 0.12, 'sawtooth', 0.12);
    }
    state.health = hp;
  } else if (msg.t === 'rocket' && isId(msg.from) && msg.from !== lobby.me) {
    const shooter = others.get(msg.from);
    const target = isNpcNo(msg.npc) ? npcViews.get(msg.npc) ?? null
      : msg.to === lobby.me ? selfTarget : others.get(msg.to) ?? null;
    if (shooter) launchRemoteRocket(shooter, target);
  } else if (msg.t === 'nrocket' && isNpcNo(msg.n) && Number.isInteger(msg.to)) {
    npcRocket(msg.n, msg.to);
  } else if (msg.t === 'pack' && (msg.kind === 'health' || msg.kind === 'boost') && Number.isInteger(msg.i)) {
    setPack(msg.kind, msg.i, validBack(msg.back));
  } else if (msg.t === 'packs') {
    for (const kind of ['health', 'boost']) {
      if (Array.isArray(msg[kind])) msg[kind].slice(0, 32).forEach((back, i) => setPack(kind, i, validBack(back)));
    }
  }
}

connectMatch({
  hostMessage, guestMessage, joined, hostEnd,
  kills: (id) => (state.dogfight ? view.scores.get(id)?.kills ?? 0 : null),
});

// ============================================================================
// Own weapons and packs
// ============================================================================
// (players and NPCs take the same share of the Singleplayer damage: a kill is a kill)
function hitPlayer(p, amount, quiet) {
  if (!p.alive || view.over) return;
  const list = p.isNpc ? pendingNpc : pending;
  list.set(p.id, (list.get(p.id) || 0) + amount * CONFIG.dogfightDamage);
  hitMarker.t = 0.12;
  if (!quiet) beep(1500, 0.04, 'triangle', 0.06);
}

function sendHits() {
  if (now() - lastSend < CONFIG.dogfightHitSend) return;
  lastSend = now();
  const round = (dmg) => Math.round(dmg * 100) / 100;
  for (const [to, dmg] of pending) toHost({ t: 'hit', to, dmg: round(dmg) });
  for (const [k, dmg] of pendingNpc) toHost({ t: 'hit', npc: k, dmg: round(dmg) });
  for (const [k, dmg] of pendingHurt) toHost({ t: 'hurt', npc: k, dmg: round(dmg) });
  pending.clear();
  pendingNpc.clear();
  pendingHurt.clear();
}

function rocketFired(target) {
  if (target && target.isNpc && npcViews.get(target.id) === target) toHost({ t: 'rocket', to: -1, npc: target.id });
  else toHost({ t: 'rocket', to: target && others.get(target.id) === target ? target.id : -1 });
}

function packTaken(kind, i) {
  toHost({ t: 'pack', kind, i });
}

// own crash (building, ground, border, ramming): tell the host. ram: id of the rammed player,
// npc: number of the rammed NPC
export function reportCrash(ram = -1, npc = -1) {
  view.killedBy = -1;
  view.killedNpc = -1;
  view.killedHow = ram >= 0 || npc >= 0 ? 'ram' : 'crash';
  pending.clear();
  pendingNpc.clear();
  pendingHurt.clear();
  toHost({ t: 'crash', ram, npc });
}

// ============================================================================
// Respawn: the boulevard crossing farthest away from the other players, along the boulevard
// ============================================================================
const SPAWNS = [];
for (const x of CONFIG.boulevards) {
  for (const z of CONFIG.boulevards) {
    const dir = x === 0 && z === 0 ? openSpawn.dir.clone()
      : Math.abs(x) >= Math.abs(z) ? V(-Math.sign(x), 0, 0) : V(0, 0, -Math.sign(z)); // toward the middle
    SPAWNS.push({ pos: V(x, CONFIG.spawnHeight, z), dir });
  }
}
export const dogfightSpawns = SPAWNS; // (tests)

export function respawnPoint() {
  let best = [];
  let bestDist = -1;
  for (const s of SPAWNS) {
    let d = Infinity;
    for (const p of others.values()) if (p.shown) d = Math.min(d, p.pos.distanceTo(s.pos));
    for (const v of npcViews.values()) if (v.shown) d = Math.min(d, v.pos.distanceTo(s.pos) * 2); // (NPCs count half as much)
    if (d > bestDist + 1) { best = [s]; bestDist = d; } else if (Math.abs(d - bestDist) <= 1) best.push(s);
  }
  return best[Math.floor(Math.random() * best.length)];
}

// ============================================================================
// Start / stop / per frame
// ============================================================================
export function beginDogfight() {
  view.scores.clear();
  view.npcScores.clear();
  view.endsAt = 0;
  view.over = false;
  view.killedBy = -1;
  view.killedNpc = -1;
  feed.length = 0;
  pending.clear();
  pendingNpc.clear();
  pendingHurt.clear();
  state.matchOver = false;
  state.health = fullHealth();
  state.hurt = 0;
  state.heal = 0;
  combat.targets = playerList;
  combat.hit = hitPlayer;
  combat.rocketFired = rocketFired;
  packHook.taken = packTaken;
  shownMessage = '';
  shownFeed = '';
  shownBoard = '';
  startNpcs();
  if (isHost()) startHostMatch();
}

export function stopDogfight() {
  clearInterval(host.timer);
  host.players.clear();
  host.npcs.clear();
  combat.targets = null;
  combat.hit = null;
  combat.rocketFired = null;
  packHook.taken = null;
  stopNpcs();
  clearEnemyShots();
  pending.clear();
  pendingNpc.clear();
  pendingHurt.clear();
  state.matchOver = false;
  matchTimeEl.style.display = 'none';
  killFeedEl.replaceChildren();
  scoreboardEl.style.display = 'none';
  if (shownMessage) messageEl.replaceChildren();
  shownMessage = '';
}

let missileBeepIn = 0;
export function updateDogfight(dt) {
  playerList.length = 0;
  for (const p of others.values()) {
    playerList.push(p);
    showRemoteFire(p, dt);
  }
  for (const v of npcViews.values()) playerList.push(v);
  updateMatchNpcs(dt, now());
  sendHits();
  updateHealthPacks(dt);
  state.hurt = Math.max(0, state.hurt - dt * 1.5);
  state.heal = Math.max(0, state.heal - dt * 1.2);
  missileBeepIn -= dt;
  if (rocketAtMe() && missileBeepIn <= 0) { // (NPC rockets beep in updateMatchNpcs)
    beep(1400, 0.08, 'square', 0.06);
    missileBeepIn = 0.45;
  }
  drawMatchHud();
}

// view markers (hud.js): the other players and the NPCs are marked like the NPCs in Open World,
// not shown all the time
const seeable = (o) => o.shown && !o.exploding;
export function spotPlanes(dt) {
  if (state.mode === 'playing') updateSpotting(playerList, dt, seeable);
}

// ============================================================================
// HUD: match time, kill feed, ranking (Tab / end), messages
// ============================================================================
let shownMessage = '';
let shownFeed = '';
let shownBoard = '';

// big text + small line in the middle (names: textContent only, they come from other people)
function showMessage(big, small) {
  const key = `${big}|${small}`;
  if (key === shownMessage) return;
  shownMessage = key;
  const line = document.createElement('small');
  line.textContent = small;
  messageEl.replaceChildren(document.createTextNode(big), line);
}

// players + NPCs (marked npc: listed and ranked, but only a player can win)
const NPC_COLOR = '#ff3355';
function ranking() {
  return lobby.players
    .filter((p) => view.scores.has(p.id))
    .map((p) => ({ id: p.id, name: p.name, color: PLAYER_COLORS[p.slot], npc: false, ...view.scores.get(p.id) }))
    .concat([...view.npcScores].map(([k, s]) => ({ id: -1 - k, name: npcName(k), color: NPC_COLOR, npc: true, ...s })))
    .sort((a, b) => b.kills - a.kills || a.deaths - b.deaths || a.npc - b.npc);
}

function drawMatchHud() {
  const t = now();
  // match time
  const left = view.endsAt ? Math.max(0, view.endsAt - t) / 1000 : -1;
  matchTimeEl.style.display = left >= 0 && !view.over ? 'block' : 'none';
  if (left >= 0) {
    matchTimeEl.textContent = formatTime(Math.min(Math.ceil(left), lobby.match.minutes * 60));
    matchTimeEl.classList.toggle('low', left < 30);
  }

  // kill feed (lines fade out after dogfightFeedTime)
  while (feed.length && t - feed[0].at > CONFIG.dogfightFeedTime * 1000) feed.shift();
  const feedKey = feed.map((f) => f.at).join();
  if (feedKey !== shownFeed) {
    shownFeed = feedKey;
    killFeedEl.replaceChildren(...feed.map((f) => {
      const row = document.createElement('div');
      const span = document.createElement('span');
      span.textContent = f.text;
      if (f.me) span.className = 'me';
      row.append(span);
      return row;
    }));
  }

  // ranking: hold Tab, and at the end
  const rows = ranking();
  const board = keys.has('Tab') || view.over;
  scoreboardEl.style.display = board ? 'block' : 'none';
  if (board) {
    const players = rows.filter((r) => !r.npc); // the winner: the best player
    const top = players[0];
    const draw = players.length > 1 && players[1].kills === top.kills && players[1].deaths === top.deaths;
    const head = !view.over ? 'RANKING' : !top ? 'MATCH OVER' : draw ? 'DRAW' : `${top.name} WINS`;
    const backIn = Math.max(0, Math.ceil(CONFIG.dogfightResultTime - (t - view.overAt) / 1000));
    const note = view.over ? `Back to the lobby in ${backIn} s` : 'Most kills wins';
    const key = JSON.stringify([head, note, rows, lobby.me]);
    if (key !== shownBoard) {
      shownBoard = key;
      scoreColEls[0].textContent = 'KILLS'; // (the Elimination Race uses the same table)
      scoreColEls[1].textContent = 'DEATHS';
      scoreHeadEl.textContent = head;
      scoreNoteEl.textContent = note;
      scoreRowsEl.replaceChildren(...rows.map((r, i) => {
        const tr = document.createElement('tr');
        if (r.id === lobby.me) tr.className = 'me';
        for (const value of [i + 1, r.name, r.kills, r.deaths]) {
          const td = document.createElement('td');
          td.textContent = value;
          tr.append(td);
        }
        tr.children[1].style.color = r.color;
        if (r.npc) {
          const tag = document.createElement('small');
          tag.className = 'npctag';
          tag.textContent = 'NPC';
          tr.children[1].append(tag);
        }
        return tr;
      }));
    }
  }

  // shot down: who did it, and when you're back
  if (state.exploding > 0 && !view.over) {
    const shot = view.killedBy >= 0 || view.killedNpc >= 0;
    const big = shot ? 'SHOT DOWN' : view.killedHow === 'ram' ? 'RAMMED' : 'CRASHED';
    const who = view.killedBy >= 0 ? nameOf(view.killedBy) : view.killedNpc >= 0 ? npcName(view.killedNpc) : '';
    const by = who ? `by ${who}  ·  ` : '';
    showMessage(big, `${by}back in ${Math.ceil(state.exploding)} s`);
  } else if (shownMessage) {
    shownMessage = '';
    messageEl.replaceChildren();
  }
}
