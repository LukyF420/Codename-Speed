// Network: direct connections (WebRTC through PeerJS). The host is the center, every
// guest has one connection to it; guests are not connected to each other.
// This file only moves messages (plain objects with a type `t`); lobby.js decides what they mean.
import { CONFIG } from './config.js';

let session = 0;      // goes up on every start / leave, so late callbacks of an old session are ignored
let peer = null;      // our PeerJS object
let handlers = null;  // callbacks of the running session
let hostLink = null;  // guest: connection to the host
let guests = new Map(); // host: id -> connection
let nextGuestId = 1;
let heartbeat = 0;
let joinTimer = 0;

// PeerJS is loaded on first use only, so Singleplayer never contacts any service
let loading = null;
function loadPeerJs() {
  loading ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = new URL('../lib/peerjs.min.js', import.meta.url).href;
    script.onload = resolve;
    script.onerror = () => { loading = null; reject(new Error('PeerJS could not be loaded')); };
    document.head.appendChild(script);
  });
  return loading;
}

// a connection: { conn, seen (time of the last message), since, accepted }
function addLink(conn, onMessage, onGone) {
  const link = { conn, seen: performance.now(), since: performance.now(), accepted: false, gone: false };
  link.drop = () => {
    if (link.gone) return;
    link.gone = true;
    conn.close();
    onGone();
  };
  conn.on('data', (msg) => {
    if (link.gone) return;
    link.seen = performance.now();
    if (msg && typeof msg === 'object' && typeof msg.t === 'string' && msg.t !== 'ping') onMessage(msg);
  });
  conn.on('close', link.drop);
  conn.on('error', link.drop);
  return link;
}

const post = (link, msg) => { if (link && !link.gone && link.conn.open) link.conn.send(msg); };

// Every netPing seconds: say "still here", drop silent connections, get back to the PeerJS server
function beat() {
  const now = performance.now();
  const links = hostLink ? [hostLink] : [...guests.values()];
  for (const link of links) {
    post(link, { t: 'ping' });
    const joining = !hostLink && !link.accepted; // host: still connecting, or never said hello
    const lost = joining
      ? now - link.since > CONFIG.netJoinTimeout * 1000
      : now - link.seen > CONFIG.netTimeout * 1000;
    if (lost) link.drop();
  }
  if (!hostLink && peer && peer.open === false && peer.disconnected && !peer.destroyed) peer.reconnect();
}

// callbacks: open(lobbyId), message(guestId, msg), gone(guestId), online(bool), fail(reason)
export async function startHost(callbacks) {
  leave();
  const mine = session;
  handlers = callbacks;
  try { await loadPeerJs(); } catch { if (mine === session) fail('offline'); return; }
  if (mine !== session) return;
  peer = new window.Peer();
  let opened = false;
  peer.on('open', (id) => {
    if (mine !== session) return;
    if (!opened) handlers.open(id);
    opened = true;
    handlers.online(true);
  });
  peer.on('disconnected', () => { if (mine === session && opened) handlers.online(false); });
  peer.on('error', (err) => {
    // once the lobby is open, trouble with the PeerJS server is no reason to end it
    if (mine === session && !opened) fail(err.type === 'browser-incompatible' ? 'browser' : 'offline');
  });
  peer.on('connection', (conn) => {
    if (mine !== session) { conn.close(); return; }
    const id = nextGuestId++;
    guests.set(id, addLink(conn,
      (msg) => { if (mine === session) handlers.message(id, msg); },
      () => { if (mine === session && guests.delete(id)) handlers.gone(id); }));
  });
  heartbeat = setInterval(beat, CONFIG.netPing * 1000);
}

// callbacks: open(), message(msg), fail(reason)
export async function startGuest(lobbyId, callbacks) {
  leave();
  const mine = session;
  handlers = callbacks;
  joinTimer = setTimeout(() => { if (mine === session) fail('timeout'); }, CONFIG.netJoinTimeout * 1000);
  try { await loadPeerJs(); } catch { if (mine === session) fail('offline'); return; }
  if (mine !== session) return;
  peer = new window.Peer();
  let connected = false;
  peer.on('error', (err) => {
    if (mine !== session || connected) return;
    fail({ 'peer-unavailable': 'missing', 'browser-incompatible': 'browser', webrtc: 'timeout' }[err.type] || 'offline');
  });
  peer.on('open', () => {
    if (mine !== session || hostLink) return;
    const conn = peer.connect(lobbyId, { reliable: true, serialization: 'json' });
    if (!conn) { fail('offline'); return; }
    conn.on('open', () => {
      if (mine !== session) return;
      connected = true;
      clearTimeout(joinTimer);
      hostLink.seen = performance.now();
      heartbeat = setInterval(beat, CONFIG.netPing * 1000);
      handlers.open();
    });
    hostLink = addLink(conn,
      (msg) => { if (mine === session) handlers.message(msg); },
      () => { if (mine === session) fail(connected ? 'lost' : 'timeout'); });
  });
}

// ends the session, then tells the lobby why
function fail(reason) {
  const h = handlers;
  leave();
  h.fail(reason);
}

export const sendToHost = (msg) => post(hostLink, msg);
export const sendToGuest = (id, msg) => post(guests.get(id), msg);

// host: this guest is a player now
export function acceptGuest(id) {
  const link = guests.get(id);
  if (link) link.accepted = true;
}

// host: last message to a guest, then hang up (a moment later, so the message still gets out)
export function dismissGuest(id, msg) {
  const link = guests.get(id);
  if (!link) return;
  post(link, msg);
  setTimeout(link.drop, 500);
}

// ends the session. farewell: last message to the other side (guests or host)
export function leave(farewell = null) {
  session++;
  clearInterval(heartbeat);
  clearTimeout(joinTimer);
  if (farewell) for (const link of [hostLink, ...guests.values()]) post(link, farewell);
  const old = peer;
  peer = null;
  handlers = null;
  hostLink = null;
  guests = new Map();
  if (old) setTimeout(() => old.destroy(), farewell ? 500 : 0);
}
