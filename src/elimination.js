// Elimination Race (multiplayer, no weapons): everyone races along the generated track
// (trackgen.js). After CONFIG.elimFirst s the player furthest behind is out, then again every
// CONFIG.elimEvery s, until one is left: the winner. Each player's game measures its own progress
// along the track and sends it to the host; the host decides who is out and sends the standings.
// Singleplayer (solo): the same race in this browser only, against bots (elimbots.js): our game is
// the host, messages go straight to the functions, and the clock is the game's clock.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { elimHudEl, elimListEl, elimNextEl, elimLastEl, elimWarnEl, messageEl, scoreboardEl, scoreHeadEl, scoreRowsEl,
  scoreNoteEl, scoreColEls } from './dom.js';
import { state, keys, fillBoost } from './state.js';
import { beep } from './audio.js';
import { ship } from './planes.js';
import { locate, updateTrack, frameAt, elimGroup, packAt, packsUpTo, corridorAt, hasPoles } from './trackgen.js';
import { boostPackModel, boostPackSound } from './survival.js';
import { sendToHost, sendToGuest } from './net.js';
import { PLAYER_COLORS, others, hiddenPlayers } from './players.js';
import { bots, startBots, stopBots, botOut, updateBots, SOLO_SLOTS } from './elimbots.js';
import { playerName } from './menu.js';
import { lobby, HOST_ID, connectMatch, endFlight } from './lobby.js';

let solo = false;     // Singleplayer race against bots
let soloEnd = null;   // solo: called when the result has been shown (back to the menu)
let gameMs = 0;       // solo: the game's clock (stops while the tab is hidden, like the bots)
const now = () => performance.now();
const hostNow = () => (solo ? gameMs : performance.now());
const isHost = () => solo || lobby.role === 'host';
const myId = () => (solo ? 0 : lobby.me);
const inLobby = (id) => lobby.players.find((p) => p.id === id);
const nameOf = (id) => (!solo ? inLobby(id)?.name ?? 'Someone' : id === 0 ? playerName() : bots.get(id)?.name ?? 'Bot');
const slotOf = (id) => (!solo ? inLobby(id)?.slot ?? 0 : id === 0 ? SOLO_SLOTS[0] : bots.get(id)?.slot ?? 0);
const isId = (n) => Number.isInteger(n) && n >= 0 && n < 1e6;
const isS = (n) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n < 1e8;
const T = CONFIG.track;

// ============================================================================
// What every player knows (from the host's standings)
// ============================================================================
const view = {
  progress: new Map(), // id -> m along the track
  out: [],             // ids, in the order they went out
  nextAt: 0,           // the next elimination (own clock, ms); 0 = none
  over: false, overAt: 0, winner: -1,
};
// own plane: where it is on the track
const me = { s: T.startS, u: 0, hint: -1, out: false, offUntil: 0 };
let lastProgress = 0;

// ============================================================================
// Host: progress of everyone, the elimination clock
// ============================================================================
const host = { progress: new Map(), out: [], startedAt: 0, nextAt: 0, over: false, overAt: 0, winner: -1, timer: 0, lastSend: 0 };

function toPlayer(id, msg) {
  if (solo || id === HOST_ID) guestMessage(msg);
  else sendToGuest(id, msg);
}
function toAll(msg) {
  if (solo) { guestMessage(msg); return; }
  for (const p of lobby.players) if (p.flying) toPlayer(p.id, msg);
}
function toHost(msg) {
  if (solo) hostMessage(0, msg);
  else if (isHost()) hostMessage(HOST_ID, msg);
  else sendToHost(msg);
}

const racing = () => [...host.progress.keys()].filter((id) => !host.out.includes(id));

function sendStandings() {
  host.lastSend = hostNow();
  toAll({
    t: 'estate', next: host.over || !host.nextAt ? -1 : Math.max(0, host.nextAt - hostNow()),
    list: [...host.progress].map(([id, s]) => [id, Math.round(s * 10) / 10]),
    out: host.out, over: host.over, winner: host.winner,
  });
}

function startHostRace() {
  host.progress.clear();
  if (solo) for (const id of [0, ...bots.keys()]) host.progress.set(id, T.startS);
  else for (const p of lobby.players) if (p.flying) host.progress.set(p.id, T.startS);
  host.out = [];
  host.startedAt = hostNow();
  host.nextAt = 0; // set at the host's GO (hostTick)
  host.over = false;
  host.winner = -1;
  clearInterval(host.timer);
  // (solo: every frame, from updateElimination; multiplayer: also while the host's tab is hidden, once a second)
  if (!solo) host.timer = setInterval(hostTick, 100);
  sendStandings();
}

function eliminate(id) {
  if (host.out.includes(id)) return;
  host.out.push(id);
  if (solo) botOut(id); // (a bot's plane disappears)
  sendStandings();
}

function finishRace(winner) {
  host.over = true;
  host.overAt = hostNow();
  host.winner = winner;
  sendStandings();
}

function hostTick() {
  if (!isHost() || (!solo && !lobby.flight) || !state.elim) { clearInterval(host.timer); return; }
  const t = hostNow();
  // the elimination clock starts at the host's GO (a slow countdown must not eat racing time);
  // if the host's tab is hidden, a little after the countdown should have ended
  if (!host.nextAt && (state.mode !== 'countdown' || t - host.startedAt > (CONFIG.countdown + 2) * 1000)) {
    host.nextAt = t + CONFIG.elimFirst * 1000;
  }
  if (!host.over) {
    // left the race (back in the lobby, or gone) = out
    if (!solo) for (const id of racing()) if (!inLobby(id)?.flying) eliminate(id);
    let left = racing();
    if (left.length >= 2 && host.nextAt && t >= host.nextAt) {
      const last = left.reduce((a, b) => (host.progress.get(b) < host.progress.get(a) ? b : a));
      eliminate(last);
      host.nextAt += CONFIG.elimEvery * 1000;
      left = racing();
    }
    if (left.length <= 1) finishRace(left.length ? left[0] : -1);
  } else if (t - host.overAt >= CONFIG.elimResultTime * 1000) {
    if (solo) soloEnd?.();
    else endFlight();
    return;
  }
  if (t - host.lastSend >= 1000 / CONFIG.elimStateRate) sendStandings();
}

function hostMessage(id, msg) {
  if (msg.t === 'eprog' && isS(msg.s) && host.progress.has(id) && !host.out.includes(id)) {
    host.progress.set(id, msg.s);
  }
}

// Esc twice: the race ends now, the one furthest ahead wins
function hostEnd() {
  if (host.over || !state.elim) return false;
  const left = racing();
  finishRace(left.length ? left.reduce((a, b) => (host.progress.get(b) > host.progress.get(a) ? b : a)) : -1);
  return true;
}

// ============================================================================
// Every player: the standings from the host
// ============================================================================
function guestMessage(msg) {
  if (!state.elim || msg.t !== 'estate' || !Array.isArray(msg.list) || !Array.isArray(msg.out)) return;
  view.progress = new Map(msg.list.filter((e) => Array.isArray(e) && isId(e[0]) && isS(e[1])).slice(0, CONFIG.lobbyMaxPlayers));
  const out = msg.out.filter(isId).slice(0, CONFIG.lobbyMaxPlayers);
  // someone else is out: a sound for everyone still racing (the one who is out: knockedOut)
  if (!me.out && out.some((id) => id !== myId() && !view.out.includes(id))) outSound();
  view.out = out;
  view.nextAt = typeof msg.next === 'number' && msg.next >= 0 ? now() + Math.min(msg.next, 600000) : 0;
  if (msg.over === true && !view.over) view.overAt = now();
  view.over = msg.over === true;
  view.winner = isId(msg.winner) ? msg.winner : -1;
  hiddenPlayers.clear();
  if (!solo) for (const id of view.out) if (id !== lobby.me) hiddenPlayers.add(id);
  if (!me.out && view.out.includes(myId())) knockedOut();
}

// another racer is out: a short falling two-tone (Effects channel)
function outSound() {
  beep(880, 0.12, 'square', 0.09);
  setTimeout(() => beep(587, 0.22, 'square', 0.09), 120);
}

// out: the own plane disappears, the camera follows the leader
function knockedOut() {
  me.out = true;
  state.mode = 'over';
  state.exploding = 0;
  state.speed = 0;
  ship.visible = false;
  beep(300, 0.3, 'sawtooth', 0.14);
  setTimeout(() => beep(200, 0.5, 'sawtooth', 0.14), 250);
}

// players still racing first (furthest ahead first), then the ones who are out (last out first)
function ranking() {
  const rows = [];
  const racingIds = [...view.progress.keys()].filter((id) => !view.out.includes(id))
    .sort((a, b) => view.progress.get(b) - view.progress.get(a));
  for (const id of racingIds) rows.push({ id, out: false, s: view.progress.get(id) });
  for (const id of [...view.out].reverse()) rows.push({ id, out: true, s: view.progress.get(id) ?? 0 });
  return rows.map((r, i) => ({ ...r, place: i + 1, name: nameOf(r.id), color: PLAYER_COLORS[slotOf(r.id)] }));
}
const ordinal = (n) => `${n}${[, 'st', 'nd', 'rd'][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] ?? 'th'}`;

connectMatch({
  hostMessage, guestMessage, hostEnd,
  joined() {}, // (nobody joins a running race: lobby.js)
  kills(id) { // the list in flight: place (or OUT) before the name
    if (!state.elim) return null;
    const r = ranking().find((x) => x.id === id);
    return !r ? null : r.out ? 'OUT' : `${r.place}.`;
  },
}, 'elim');

// ============================================================================
// Start / stop / every frame (main.js)
// ============================================================================
// Singleplayer: soloRace = { bots: 1..7, level: 'easy' | 'normal' | 'hard', end() } (end: back to
// the menu after the result). Multiplayer: no argument.
export function beginElimination(soloRace = null) {
  solo = soloRace !== null;
  soloEnd = solo ? soloRace.end : null;
  gameMs = 0;
  if (solo) startBots(soloRace.bots, soloRace.level);
  view.progress = new Map();
  view.out = [];
  view.nextAt = 0;
  view.over = false;
  view.winner = -1;
  me.s = T.startS;
  me.u = 0;
  me.hint = -1;
  me.out = false;
  me.offUntil = 0;
  ship.visible = true;
  clearPacks(); // (a new track)
  if (isHost()) startHostRace();
}

export function stopElimination() {
  clearInterval(host.timer);
  host.over = true;
  hiddenPlayers.clear();
  stopBots();
  clearPacks();
  solo = false;
  soloEnd = null;
  elimListEl.style.display = 'none';
  shownList = '';
  ship.visible = true;
  elimHudEl.style.display = 'none';
  scoreboardEl.style.display = 'none';
  messageEl.replaceChildren();
}

// ============================================================================
// Boost packs along the track: every player has their own (taking one hides it only here)
// ============================================================================
const packs = new Map(); // pack number -> model (only near the racers)
const taken = new Set(); // pack numbers we took
function dropPack(n) {
  const g = packs.get(n);
  elimGroup.remove(g);
  g.children[0].material.dispose(); // (ring + flame)
  g.children[g.children.length - 1].material.dispose(); // (glow)
  packs.delete(n);
}
function updatePacks(dt, lo, hi) {
  const from = Math.max(0, packsUpTo(lo) + 1), to = packsUpTo(hi);
  for (const n of [...packs.keys()]) if (n < from || n > to) dropPack(n);
  for (let n = from; n <= to; n++) {
    if (!packs.has(n)) {
      const g = boostPackModel();
      packAt(n, g.position);
      elimGroup.add(g);
      packs.set(n, g);
    }
    const g = packs.get(n);
    g.visible = !taken.has(n);
    g.rotation.y += dt * 1.8; // spin
  }
  state.boostFlash = Math.max(0, state.boostFlash - dt * 1.5);
  // pickup: fly into the cube around it; fills the bar, ends the lockout (not used at a full bar)
  if (me.out || state.mode !== 'playing' || state.exploding > 0 || state.boost >= 1) return;
  const half = CONFIG.healthPackHitbox / 2, p = ship.position;
  for (const [n, g] of packs) {
    if (taken.has(n)) continue;
    const q = g.position;
    if (Math.abs(p.x - q.x) < half && Math.abs(p.y - q.y) < half && Math.abs(p.z - q.z) < half) {
      taken.add(n);
      g.visible = false;
      fillBoost();
      boostPackSound();
    }
  }
}
function clearPacks() {
  for (const n of [...packs.keys()]) dropPack(n);
  taken.clear();
}

// own place on the track (main.js: off-track resets + respawns use it)
export const myTrack = () => me;
export const markOffTrack = () => { me.offUntil = now() + 1500; };

export function updateElimination(dt) {
  if (solo) {
    gameMs += dt * 1000;
    updateBots(dt, state.mode !== 'countdown');
    for (const b of bots.values()) if (!b.out) host.progress.set(b.id, b.s);
  }
  if (!me.out && state.exploding === 0 && state.mode !== 'countdown') {
    const at = locate(ship.position, me.hint);
    me.hint = at.i;
    me.s = at.s;
    me.u = at.u;
  }
  if (!me.out && (solo || now() - lastProgress >= 1000 / CONFIG.elimProgressRate)) {
    lastProgress = now();
    toHost({ t: 'eprog', s: me.s });
  }
  // keep the track built from the last racer to ahead of the leader
  const all = [...view.progress].filter(([id]) => !view.out.includes(id)).map(([, s]) => s);
  if (!me.out || !all.length) all.push(me.s);
  const hi = Math.max(...all) + T.ahead, lo = Math.min(...all) - T.behind;
  updateTrack(hi, lo);
  updatePacks(dt, lo, hi);
  if (solo) { // (our game is the host: the standings every frame)
    hostTick();
    if (state.elim) sendStandings(); // (not when hostTick just ended the race: back in the menu)
  }
  if (state.elim) drawHud();
}

// eliminated: the camera follows the leader (main.js asks every frame). null = the own plane
const lookAt = new THREE.Object3D();
const frame = { pos: new THREE.Vector3(), dir: new THREE.Vector3(), right: new THREE.Vector3() };
export function spectateTarget() {
  if (!me.out) return null;
  const leader = ranking().find((r) => !r.out) ?? ranking()[0];
  if (!leader) return null;
  const o = solo ? bots.get(leader.id) : others.get(leader.id);
  if (o?.shown) return o.root;
  frameAt(leader.s, frame); // (not shown right now: a point on the track)
  lookAt.position.copy(frame.pos);
  lookAt.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), frame.dir);
  return lookAt;
}

// ============================================================================
// HUD: standings list (top left), next elimination, warnings, standings board (Tab / end)
// ============================================================================
let shownBoard = '';
let shownList = '';
// top left: one row per racer, best first: place, name (own row: ▶), gap to the leader; the last
// one racing in red; those who are out at the bottom, greyed out
function drawList(rows, racingRows) {
  const lead = racingRows[0]?.s ?? 0;
  const lastId = racingRows.length >= 2 ? racingRows[racingRows.length - 1].id : -1;
  const list = rows.map((r) => ({
    text: `${r.id === myId() ? '▶ ' : '   '}${r.place}. ${r.name}`, color: r.color, out: r.out, last: r.id === lastId,
    gap: r.out ? 'OUT' : r.place === 1 ? 'leader' : `-${Math.round((lead - r.s) / 10) * 10} m`,
  }));
  const key = JSON.stringify(list);
  if (key === shownList) return;
  shownList = key;
  elimListEl.replaceChildren(...list.map((r) => {
    const row = document.createElement('div');
    if (r.out) row.className = 'out';
    else if (r.last) row.className = 'last';
    const name = document.createElement('span');
    name.textContent = r.text; // (names come from other people: textContent only)
    name.style.color = r.color;
    const gap = document.createElement('span');
    gap.className = 'gap';
    gap.textContent = `   ${r.gap}`;
    row.append(name, gap);
    return row;
  }));
}
let shownMessage = '';
function showMessage(big, small) {
  const key = `${big}|${small}`;
  if (key === shownMessage) return;
  shownMessage = key;
  const line = document.createElement('small');
  line.textContent = small; // (names come from other people: textContent only)
  messageEl.replaceChildren(document.createTextNode(big), line);
}

function drawHud() {
  const t = now();
  const rows = ranking();
  const racingRows = rows.filter((r) => !r.out);
  const mine = rows.find((r) => r.id === myId());
  const flying = state.mode !== 'countdown';

  // standings list + countdown to the next elimination
  elimHudEl.style.display = 'block';
  elimListEl.style.display = 'block';
  drawList(rows, racingRows);
  const left = view.nextAt ? Math.max(0, (view.nextAt - t) / 1000) : -1;
  const showNext = flying && !view.over && left >= 0 && racingRows.length >= 2;
  elimNextEl.textContent = showNext ? `NEXT OUT IN ${Math.ceil(left)}` : '';
  elimNextEl.classList.toggle('low', showNext && left <= CONFIG.elimLastWarn);
  const last = showNext && mine && !mine.out && racingRows[racingRows.length - 1]?.id === myId() && left <= CONFIG.elimLastWarn;
  elimLastEl.style.display = last ? 'block' : 'none';
  // ("OFF TRACK" near the poles of the Countryside; elsewhere the edges are walls: a crash)
  const nearEdge = !me.out && flying && hasPoles(me.s) && Math.abs(me.u) > corridorAt(me.s) - CONFIG.elimOffWarn;
  elimWarnEl.style.display = !me.out && (nearEdge || t < me.offUntil) ? 'block' : 'none';

  // standings: hold Tab, and at the end
  const board = keys.has('Tab') || view.over;
  scoreboardEl.style.display = board ? 'block' : 'none';
  if (board) {
    const lead = racingRows[0]?.s ?? 0;
    const winner = view.winner >= 0 ? nameOf(view.winner) : '';
    const head = !view.over ? 'STANDINGS' : winner ? `${winner} WINS` : 'RACE OVER';
    const backIn = Math.max(0, Math.ceil(CONFIG.elimResultTime - (t - view.overAt) / 1000));
    const note = view.over ? `Back to the ${solo ? 'menu' : 'lobby'} in ${backIn} s` : `Last place is out every ${CONFIG.elimEvery} s`;
    const cells = rows.map((r) => [r.place, r.name,
      r.out ? '–' : r.place === 1 ? 'leader' : `-${Math.round(lead - r.s)} m`,
      r.id === view.winner ? 'WINNER' : r.out ? 'OUT' : 'racing']);
    const key = JSON.stringify([head, note, cells, myId()]);
    if (key !== shownBoard) {
      shownBoard = key;
      scoreColEls[0].textContent = 'GAP';
      scoreColEls[1].textContent = 'STATUS';
      scoreHeadEl.textContent = head;
      scoreNoteEl.textContent = note;
      scoreRowsEl.replaceChildren(...cells.map((values, i) => {
        const tr = document.createElement('tr');
        if (rows[i].id === myId()) tr.className = 'me';
        for (const value of values) {
          const td = document.createElement('td');
          td.textContent = value;
          tr.append(td);
        }
        tr.children[1].style.color = rows[i].color;
        return tr;
      }));
    }
  }

  // out: your place, and whom the camera follows
  if (me.out && !view.over) {
    const leader = racingRows[0];
    showMessage('ELIMINATED', `${mine ? `${ordinal(mine.place)} place` : ''}${leader ? `  ·  watching ${leader.name}` : ''}` +
      (solo ? '  ·  Esc for menu' : ''));
  } else if (shownMessage) {
    shownMessage = '';
    messageEl.replaceChildren();
  }
}
