// Multiplayer lobby: create / join, player list, NPC settings (host), invite link, and
// start / end of a flight (the planes themselves: players.js).
// The host owns the list and the settings and sends them to everyone after each change.
import { CONFIG } from './config.js';
import { state } from './state.js';
import { SKINS, plane } from './planes.js';
import { cleanName, playerName, showScreen, onScreen } from './menu.js';
import { startHost, startGuest, sendToHost, sendToGuest, sendFastToHost, sendFastToGuest, acceptGuest, dismissGuest, leave } from './net.js';
import { PLAYER_COLORS, others, hiddenPlayers, setOthers, receiveState, stampState, isState, packSelf, isNpcBatch, receiveNpcBatch }
  from './players.js';
import { netStatusEls, createBtn, joinBtn, leaveBtn, copyBtn, inviteBox, inviteInput, inviteNoteEl,
  playerListEl, playerCountEl, npcCountSelect, npcLevelSelect, npcNoteEl, matchSelect, speedSelect, startNoteEl,
  startBtn, flightListEl, noticeEl } from './dom.js';

export const HOST_ID = 0;
const REASONS = {
  full: 'This lobby is full.',
  version: 'The host has a different game version. Both reload the page, then try again.',
  closed: 'The host closed the lobby.',
  lost: 'Connection to the host lost.',
  missing: 'Lobby not found. It may be closed, or the link is incomplete.',
  timeout: 'Could not connect to the host. A strict network or firewall may block it.',
  offline: 'The connection service can’t be reached. Check your internet connection.',
  browser: 'This browser does not support direct connections.',
};

export const lobby = {
  role: null,                    // null | host | guest
  me: HOST_ID,                   // own player id
  players: [],                   // { id, name, skin, slot, flying }, host first. slot 0-7: color + start place
  flight: false,                 // a flight is running (single players may still sit in the lobby)
  npcs: { count: 0, level: 'normal', names: [] }, // names: indices into CONFIG.npcNames (per flight)
  // dogfight false + elim false = fly together. minutes 0 = no limit. elim: Elimination Race (seed: its track)
  match: { dogfight: true, elim: false, minutes: CONFIG.dogfightDefault, seed: 1 },
  speed: 0,                      // speed class for everyone (index in CONFIG.speedClasses)
};
let sentSkin = null; // plane the others know about

// starting / stopping the game itself is main.js's job: it sets these two
let game = { start() {}, stop() {} };
export const connectGame = (functions) => { game = functions; };

// the match (dogfight.js, elimination.js) gets the messages the lobby doesn't know, and is told when a
// player joins the running flight; hostEnd() = the host pressed Esc twice: true if it takes care of the end
// kills(id): what the list in flight shows before a name (Dogfight: kills; null = nothing)
const noMatch = { hostMessage() {}, guestMessage() {}, joined() {}, hostEnd: () => false, kills: () => null };
const matches = { dogfight: noMatch, elim: noMatch };
export const connectMatch = (functions, kind = 'dogfight') => { matches[kind] = functions; };
const activeMatch = () => matches[lobby.match.elim ? 'elim' : 'dogfight'];
export const mySlot = () => lobby.players.find((p) => p.id === lobby.me)?.slot ?? 0;

// ============================================================================
// Invite link: <page>#join=<lobby id>
// ============================================================================
let joinId = '';
function readLink() {
  const match = /^#join=([\w-]{1,64})$/.exec(location.hash);
  return match ? match[1] : '';
}
function forgetLink() {
  joinId = '';
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
}
function openLink() {
  joinId = readLink();
  state.home = joinId ? 'join' : 'main'; // where the name screen leads to
  return joinId;
}
if (openLink()) state.menu = 'join';
// a link opened in a tab that already runs the game
window.addEventListener('hashchange', () => {
  if (state.mode === 'ready' && !lobby.role && openLink()) showScreen('join');
});

// ============================================================================
// Screen
// ============================================================================
const setStatus = (text) => { for (const el of netStatusEls) el.textContent = text; };
const setBusy = (busy) => { createBtn.disabled = busy; joinBtn.disabled = busy; };

for (let n = 0; n <= CONFIG.lobbyNpcMax; n++) npcCountSelect.add(new Option(n === 0 ? 'none' : n, n));
for (const level of CONFIG.lobbyNpcLevels) npcLevelSelect.add(new Option(level, level));
for (const minutes of CONFIG.dogfightLengths) {
  matchSelect.add(new Option(minutes ? `Dogfight · ${minutes} min` : 'Dogfight · no limit', minutes));
}
matchSelect.add(new Option('Elimination Race (no weapons)', 'elim'));
matchSelect.add(new Option('Fly together (no weapons)', 'fly'));
const matchValue = (m) => (m.elim ? 'elim' : m.dogfight ? String(m.minutes) : 'fly');
CONFIG.speedClasses.forEach((c, i) => speedSelect.add(new Option(`${c.name} (× ${c.factor})`, i)));

function render() {
  const host = lobby.role === 'host';
  playerCountEl.textContent = `${lobby.players.length} / ${CONFIG.lobbyMaxPlayers}`;
  playerListEl.replaceChildren(...lobby.players.map((p) => {
    const row = document.createElement('li');
    const name = document.createElement('b');
    name.textContent = p.name; // (textContent: names come from other people)
    name.style.color = PLAYER_COLORS[p.slot];
    const info = document.createElement('span');
    info.textContent = [SKINS.find((s) => s.id === p.skin).name, p.id === HOST_ID && 'host', p.id === lobby.me && 'you',
      lobby.flight && p.flying && 'flying']
      .filter(Boolean).join(' · ');
    row.append(name, info);
    return row;
  }));
  inviteBox.style.display = host ? '' : 'none';
  // NPC planes: Dogfight only, can't change while a flight runs
  const npcsFixed = !host || lobby.flight || !lobby.match.dogfight;
  npcCountSelect.disabled = npcsFixed;
  npcLevelSelect.disabled = npcsFixed || lobby.npcs.count === 0;
  npcCountSelect.value = lobby.npcs.count;
  npcLevelSelect.value = lobby.npcs.level;
  npcNoteEl.textContent = !lobby.match.dogfight ? 'Dogfight only'
    : host ? 'They hunt the nearest player.' : 'set by the host';
  matchSelect.disabled = !host || lobby.flight; // (can't change while a flight runs)
  matchSelect.value = matchValue(lobby.match);
  speedSelect.disabled = !host || lobby.flight;
  speedSelect.value = lobby.speed;
  // Elimination Race: at least 2 players, and nobody joins a race that runs
  const elim = lobby.match.elim;
  const tooFew = elim && lobby.players.length < 2;
  startBtn.textContent = lobby.flight ? (elim ? 'Race running' : 'Join flight (Enter)') : 'Start (Enter)';
  startBtn.disabled = host ? !lobby.flight && tooFew : !lobby.flight || elim; // (guests: join a running flight)
  const what = elim ? 'Race' : lobby.match.dogfight ? 'Dogfight' : 'Flight';
  startNoteEl.textContent = lobby.flight
    ? (elim ? 'A race is running. Wait for the next one.' : `A ${what.toLowerCase()} is running.`)
    : host ? (tooFew ? 'The Elimination Race needs at least 2 players.'
      : elim ? `Last place is out every ${CONFIG.elimEvery} s after the first ${CONFIG.elimFirst} s. No weapons.`
        : lobby.match.dogfight ? 'Most kills wins. In flight: hold Tab for the ranking.' : 'Fly together over the city, no weapons.')
      : `The host starts the ${what.toLowerCase()}.`;
  setOthers(lobby.players.filter((p) => p.id !== lobby.me));
}

function enterLobby(role) {
  lobby.role = role;
  setBusy(false);
  setStatus('');
  render();
  showScreen('lobby');
}

// back to a menu screen, with the reason
function exitLobby(screen, reason = '') {
  if (state.multi) game.stop();
  lobby.role = null;
  lobby.players = [];
  lobby.flight = false;
  setOthers([]);
  setBusy(false);
  showScreen(screen);
  setStatus(reason);
}

// ============================================================================
// Messages. Everything that arrives is checked: it comes from another computer.
// ============================================================================
const validSkin = (id) => (SKINS.some((s) => s.id === id) ? id : SKINS[0].id);
const validName = (text) => cleanName(typeof text === 'string' ? text.slice(0, 200) : '') || 'Pilot';
const validNames = (list) => (Array.isArray(list) ? list.slice(0, CONFIG.lobbyNpcMax) : [])
  .filter((i, at, all) => Number.isInteger(i) && i >= 0 && i < CONFIG.npcNames.length && all.indexOf(i) === at);
const validNpcs = (n) => ({
  count: Number.isInteger(n?.count) ? Math.min(Math.max(n.count, 0), CONFIG.lobbyNpcMax) : 0,
  level: CONFIG.lobbyNpcLevels.includes(n?.level) ? n.level : 'normal',
  names: validNames(n?.names),
});
// host, at the start of a flight: the NPCs' names at random, none twice
function pickNpcNames() {
  const all = CONFIG.npcNames.map((_, i) => i);
  for (let i = all.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [all[i], all[j]] = [all[j], all[i]];
  }
  lobby.npcs.names = all.slice(0, lobby.npcs.count);
}

const validSpeed = (n) => (Number.isInteger(n) && n >= 0 && n < CONFIG.speedClasses.length ? n : 0);
const validSlot = (n) => (Number.isInteger(n) && n >= 0 && n < CONFIG.lobbyMaxPlayers ? n : 0);
const validMatch = (m) => ({
  elim: m?.elim === true,
  dogfight: m?.elim !== true && m?.dogfight !== false,
  minutes: CONFIG.dogfightLengths.includes(m?.minutes) ? m.minutes : CONFIG.dogfightDefault,
  seed: Number.isInteger(m?.seed) && m.seed > 0 && m.seed < 2 ** 31 ? m.seed : 1,
});

// host -> everyone
function broadcast() {
  render();
  for (const p of lobby.players) {
    if (p.id !== HOST_ID) {
      sendToGuest(p.id, { t: 'lobby', you: p.id, players: lobby.players, npcs: lobby.npcs, match: lobby.match, speed: lobby.speed,
        flight: lobby.flight });
    }
  }
}

function hostMessage(id, msg) {
  const player = lobby.players.find((p) => p.id === id);
  if (msg.t === 'hello' && !player) {
    if (msg.version !== CONFIG.netVersion) dismissGuest(id, { t: 'bye', reason: 'version' });
    else if (lobby.players.length >= CONFIG.lobbyMaxPlayers) dismissGuest(id, { t: 'bye', reason: 'full' });
    else {
      acceptGuest(id);
      let slot = 0; // first free place
      while (lobby.players.some((p) => p.slot === slot)) slot++;
      lobby.players.push({ id, name: validName(msg.name), skin: validSkin(msg.skin), slot, flying: false });
      broadcast();
    }
  } else if (msg.t === 'bye') {
    dismissGuest(id, { t: 'bye', reason: 'closed' }); // left on purpose -> gone(id)
  } else if (msg.t === 'skin' && player) {
    player.skin = validSkin(msg.skin);
    broadcast();
  } else if (msg.t === 'fly' && player) { // joins the running flight / back to the lobby
    player.flying = lobby.flight && msg.on === true && !lobby.match.elim; // (no joining a running race)
    broadcast();
    if (player.flying) activeMatch().joined(id);
  } else if (player) {
    activeMatch().hostMessage(id, msg);
  }
}

// a plane's state from a guest: show it and pass it on to everyone else who is flying.
// (Driven by the messages, not by frames, so it goes on while the host's tab is hidden.)
function hostFast(id, buffer) {
  if (!lobby.flight || !isState(buffer) || !lobby.players.some((p) => p.id === id && p.flying)) return;
  stampState(buffer, id);
  receiveState(buffer);
  for (const p of lobby.players) {
    if (p.flying && p.id !== id && p.id !== HOST_ID) sendFastToGuest(p.id, buffer);
  }
}

function guestMessage(msg) {
  if (msg.t === 'bye') {
    leave();
    exitLobby('join', Object.hasOwn(REASONS, msg.reason) ? REASONS[msg.reason] : REASONS.lost);
  } else if (msg.t === 'lobby' && Array.isArray(msg.players)) {
    lobby.me = msg.you;
    lobby.players = msg.players.slice(0, CONFIG.lobbyMaxPlayers)
      .map((p) => ({ id: p?.id, name: validName(p?.name), skin: validSkin(p?.skin), slot: validSlot(p?.slot), flying: p?.flying === true }));
    lobby.npcs = validNpcs(msg.npcs);
    lobby.match = validMatch(msg.match);
    lobby.speed = validSpeed(msg.speed);
    const before = lobby.flight;
    lobby.flight = msg.flight === true;
    if (!lobby.role) { enterLobby('guest'); return; } // (a flight that already runs: joined with the button)
    render();
    if (!before && lobby.flight) game.start();
    if (before && !lobby.flight && state.multi) game.stop();
  } else if (lobby.role) {
    activeMatch().guestMessage(msg);
  }
}

// ============================================================================
// Flight
// ============================================================================
startBtn.addEventListener('click', () => {
  if (lobby.role === 'host' && !lobby.flight) {
    if (lobby.match.elim && lobby.players.length < 2) return;
    lobby.flight = true;
    for (const p of lobby.players) p.flying = true;
    pickNpcNames();
    lobby.match.seed = 1 + Math.floor(Math.random() * (2 ** 31 - 2)); // Elimination Race: a new track
    broadcast();
    game.start();
  } else if (lobby.role === 'guest' && lobby.flight && !lobby.match.elim) {
    sendToHost({ t: 'fly', on: true });
    game.start();
  }
});

// Esc in flight. Guest: back to the lobby, the others fly on. Host: ends it for everyone, so ask first.
let endPressed = -Infinity;
export function leaveFlight() {
  if (lobby.role === 'guest') {
    sendToHost({ t: 'fly', on: false });
    game.stop();
    return;
  }
  const now = performance.now();
  if (now - endPressed > CONFIG.hostEndConfirm * 1000) {
    endPressed = now;
    return;
  }
  endPressed = -Infinity;
  if (!activeMatch().hostEnd()) endFlight();
}

// host: the flight is over for everyone, all back to the lobby
export function endFlight() {
  if (lobby.role !== 'host' || !lobby.flight) return;
  lobby.flight = false;
  for (const p of lobby.players) p.flying = false;
  broadcast();
  game.stop();
}

// player list in flight: name + what the others are doing (rebuilt only when something changed)
let shownList = '';
function drawFlightList(now) {
  noticeEl.style.display = state.multi && now - endPressed < CONFIG.hostEndConfirm * 1000 ? 'block' : 'none';
  // (Elimination Race: its own standings list in that corner, elimination.js)
  const rows = !state.multi || state.elim ? [] : lobby.players.map((p) => ({
    name: p.name, color: PLAYER_COLORS[p.slot], kills: activeMatch().kills(p.id),
    note: p.id === lobby.me ? 'you' : !p.flying ? 'in the lobby' : others.get(p.id)?.shown || hiddenPlayers.has(p.id) ? '' : 'away',
  }));
  const key = JSON.stringify(rows);
  if (key === shownList) return;
  shownList = key;
  flightListEl.replaceChildren(...rows.map((r) => {
    const row = document.createElement('div');
    const name = r.kills === null ? r.name : `${r.kills}  ${r.name}`; // Dogfight: kills first
    row.textContent = r.note ? `${name} (${r.note})` : name;
    row.style.color = r.color;
    row.style.opacity = r.note && r.note !== 'you' ? 0.55 : 1;
    return row;
  }));
}

// ============================================================================
// Create / join / leave
// ============================================================================
function create() {
  setBusy(true);
  setStatus('Creating lobby…');
  startHost({
    open(id) {
      lobby.me = HOST_ID;
      lobby.npcs = validNpcs(null);
      lobby.match = validMatch(null);
      lobby.speed = state.speedClass; // starts with the host's Singleplayer choice
      sentSkin = plane().id;
      lobby.players = [{ id: HOST_ID, name: playerName(), skin: sentSkin, slot: 0, flying: false }];
      inviteInput.value = `${location.origin}${location.pathname}#join=${id}`;
      const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
      inviteNoteEl.textContent = local ? 'Test link: only works on this computer.' : 'Anyone with this link can join.';
      enterLobby('host');
    },
    message: hostMessage,
    fast: hostFast,
    gone(id) {
      const before = lobby.players.length;
      lobby.players = lobby.players.filter((p) => p.id !== id);
      if (lobby.players.length < before) broadcast();
    },
    online(ok) { setStatus(ok ? '' : 'Connection service lost, reconnecting… (new players can’t join right now)'); },
    fail(reason) { exitLobby('multi', REASONS[reason]); },
  });
}

function join() {
  setBusy(true);
  setStatus('Connecting…');
  startGuest(joinId, {
    open() {
      sentSkin = plane().id;
      sendToHost({ t: 'hello', version: CONFIG.netVersion, name: playerName(), skin: sentSkin });
    },
    message: guestMessage,
    fast(buffer) {
      if (!state.multi) return;
      if (isState(buffer)) receiveState(buffer);
      else if (state.dogfight && isNpcBatch(buffer)) receiveNpcBatch(buffer); // (from the host only)
    },
    fail(reason) { exitLobby('join', REASONS[reason]); },
  });
}

const sayGoodbye = () => leave({ t: 'bye', reason: 'closed' });

createBtn.addEventListener('click', create);
joinBtn.addEventListener('click', join);
leaveBtn.addEventListener('click', () => {
  sayGoodbye();
  exitLobby('main');
});
window.addEventListener('pagehide', sayGoodbye); // tab closed or reloaded

// Esc / Cancel / Change name while connecting: stop connecting
onScreen((screen) => {
  if (screen === 'lobby' || lobby.role) return;
  leave();
  setBusy(false);
  setStatus('');
  if (screen === 'main') { forgetLink(); state.home = 'main'; }
});

copyBtn.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(inviteInput.value);
    copyBtn.textContent = 'Copied!';
  } catch { // clipboard blocked: select the link for Ctrl+C
    inviteInput.focus();
    inviteInput.select();
    copyBtn.textContent = 'Press Ctrl+C';
  }
  setTimeout(() => { copyBtn.textContent = 'Copy link'; }, 2000);
});

for (const select of [npcCountSelect, npcLevelSelect, matchSelect, speedSelect]) {
  select.addEventListener('change', () => {
    if (lobby.role !== 'host') return;
    if (!lobby.flight) {
      lobby.npcs = validNpcs({ count: Number(npcCountSelect.value), level: npcLevelSelect.value });
      const kind = matchSelect.value; // minutes | 'fly' | 'elim'
      const minutes = kind === 'fly' || kind === 'elim' ? lobby.match.minutes : Number(kind);
      lobby.match = validMatch({ dogfight: kind !== 'fly', elim: kind === 'elim', minutes });
      lobby.speed = validSpeed(Number(speedSelect.value));
    }
    broadcast();
  });
}

// called every frame (now: time of this frame in ms): sends our plane's state in flight, and
// tells the others when a different plane was chosen
let lastState = -Infinity;
export function updateLobby(now) {
  if (state.multi && now - lastState >= 1000 / CONFIG.netRate - 4) { // (-4: frames don't fit exactly)
    lastState = now;
    const buffer = packSelf(now);
    if (lobby.role === 'guest') sendFastToHost(buffer);
    else {
      stampState(buffer, HOST_ID);
      for (const p of lobby.players) if (p.flying && p.id !== HOST_ID) sendFastToGuest(p.id, buffer);
    }
  }
  drawFlightList(performance.now());
  if (!lobby.role || plane().id === sentSkin) return;
  sentSkin = plane().id;
  if (lobby.role === 'host') {
    lobby.players[0].skin = sentSkin;
    broadcast();
  } else {
    sendToHost({ t: 'skin', skin: sentSkin });
  }
}
