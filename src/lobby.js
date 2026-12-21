// Multiplayer lobby: create / join, player list, NPC settings (host), invite link.
// The host owns the list and the settings and sends them to everyone after each change.
import { CONFIG } from './config.js';
import { state } from './state.js';
import { SKINS, plane } from './planes.js';
import { cleanName, playerName, showScreen, onScreen } from './menu.js';
import { startHost, startGuest, sendToHost, sendToGuest, acceptGuest, dismissGuest, leave } from './net.js';
import { netStatusEls, createBtn, joinBtn, leaveBtn, copyBtn, inviteBox, inviteInput, inviteNoteEl,
  playerListEl, playerCountEl, npcCountSelect, npcLevelSelect, npcNoteEl, startNoteEl } from './dom.js';

const HOST_ID = 0;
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
  players: [],                   // { id, name, skin }, host first
  npcs: { count: 0, level: 'normal' },
};
let sentSkin = null; // plane the others know about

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

function render() {
  const host = lobby.role === 'host';
  playerCountEl.textContent = `${lobby.players.length} / ${CONFIG.lobbyMaxPlayers}`;
  playerListEl.replaceChildren(...lobby.players.map((p) => {
    const row = document.createElement('li');
    const name = document.createElement('b');
    name.textContent = p.name; // (textContent: names come from other people)
    const info = document.createElement('span');
    info.textContent = [SKINS.find((s) => s.id === p.skin).name, p.id === HOST_ID && 'host', p.id === lobby.me && 'you']
      .filter(Boolean).join(' · ');
    row.append(name, info);
    return row;
  }));
  inviteBox.style.display = host ? '' : 'none';
  npcCountSelect.disabled = !host;
  npcLevelSelect.disabled = !host || lobby.npcs.count === 0;
  npcCountSelect.value = lobby.npcs.count;
  npcLevelSelect.value = lobby.npcs.level;
  npcNoteEl.textContent = host ? '' : 'set by the host';
  startNoteEl.textContent = host ? 'Dogfight is coming in the next update.' : 'The host starts the match. Dogfight is coming in the next update.';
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
  lobby.role = null;
  lobby.players = [];
  setBusy(false);
  showScreen(screen);
  setStatus(reason);
}

// ============================================================================
// Messages. Everything that arrives is checked: it comes from another computer.
// ============================================================================
const validSkin = (id) => (SKINS.some((s) => s.id === id) ? id : SKINS[0].id);
const validName = (text) => cleanName(typeof text === 'string' ? text.slice(0, 200) : '') || 'Pilot';
const validNpcs = (n) => ({
  count: Number.isInteger(n?.count) ? Math.min(Math.max(n.count, 0), CONFIG.lobbyNpcMax) : 0,
  level: CONFIG.lobbyNpcLevels.includes(n?.level) ? n.level : 'normal',
});

// host -> everyone
function broadcast() {
  render();
  for (const p of lobby.players) {
    if (p.id !== HOST_ID) sendToGuest(p.id, { t: 'lobby', you: p.id, players: lobby.players, npcs: lobby.npcs });
  }
}

function hostMessage(id, msg) {
  const player = lobby.players.find((p) => p.id === id);
  if (msg.t === 'hello' && !player) {
    if (msg.version !== CONFIG.netVersion) dismissGuest(id, { t: 'bye', reason: 'version' });
    else if (lobby.players.length >= CONFIG.lobbyMaxPlayers) dismissGuest(id, { t: 'bye', reason: 'full' });
    else {
      acceptGuest(id);
      lobby.players.push({ id, name: validName(msg.name), skin: validSkin(msg.skin) });
      broadcast();
    }
  } else if (msg.t === 'bye') {
    dismissGuest(id, { t: 'bye', reason: 'closed' }); // left on purpose -> gone(id)
  } else if (msg.t === 'skin' && player) {
    player.skin = validSkin(msg.skin);
    broadcast();
  }
}

function guestMessage(msg) {
  if (msg.t === 'bye') {
    leave();
    exitLobby('join', Object.hasOwn(REASONS, msg.reason) ? REASONS[msg.reason] : REASONS.lost);
  } else if (msg.t === 'lobby' && Array.isArray(msg.players)) {
    lobby.me = msg.you;
    lobby.players = msg.players.slice(0, CONFIG.lobbyMaxPlayers)
      .map((p) => ({ id: p?.id, name: validName(p?.name), skin: validSkin(p?.skin) }));
    lobby.npcs = validNpcs(msg.npcs);
    if (lobby.role) render();
    else enterLobby('guest');
  }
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
      sentSkin = plane().id;
      lobby.players = [{ id: HOST_ID, name: playerName(), skin: sentSkin }];
      inviteInput.value = `${location.origin}${location.pathname}#join=${id}`;
      const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
      inviteNoteEl.textContent = local ? 'Test link: only works on this computer.' : 'Anyone with this link can join.';
      enterLobby('host');
    },
    message: hostMessage,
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

for (const select of [npcCountSelect, npcLevelSelect]) {
  select.addEventListener('change', () => {
    if (lobby.role !== 'host') return;
    lobby.npcs = validNpcs({ count: Number(npcCountSelect.value), level: npcLevelSelect.value });
    broadcast();
  });
}

// called every frame: tell the others when the plane was changed
export function updateLobby() {
  if (!lobby.role || plane().id === sentSkin) return;
  sentSkin = plane().id;
  if (lobby.role === 'host') {
    lobby.players[0].skin = sentSkin;
    broadcast();
  } else {
    sendToHost({ t: 'skin', skin: sentSkin });
  }
}
