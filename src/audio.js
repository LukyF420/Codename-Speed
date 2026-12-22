// Wind noise, beeps, the laser hum and the flight music (WebAudio), in four channels the player can
// switch off and turn up / down in the menu (bottom left): wind, guns (all weapon sounds, from
// everyone), effects (everything else: explosions, hits, countdown, pickups, warnings) and music.
import { CONFIG } from './config.js';

// ============================================================================
// Sound settings (saved in localStorage 'speed.sound')
// ============================================================================
const SOUND_KEY = 'speed.sound';
export const CHANNELS = ['wind', 'guns', 'effects', 'music'];
export const soundSettings = structuredClone(CONFIG.soundDefaults);
try {
  const saved = JSON.parse(localStorage.getItem(SOUND_KEY) || '{}');
  for (const c of CHANNELS) {
    if (typeof saved?.[c]?.on === 'boolean') soundSettings[c].on = saved[c].on;
    if (Number.isFinite(saved?.[c]?.vol)) soundSettings[c].vol = Math.min(Math.max(saved[c].vol, 0), 1.5);
  }
} catch { /* storage blocked or broken: defaults */ }

const channelLevel = (c) => (soundSettings[c].on ? soundSettings[c].vol : 0);

// change one channel (on: true / false, vol: 0..1.5; leave one out to keep it)
export function setSound(channel, { on, vol } = {}) {
  const s = soundSettings[channel];
  if (typeof on === 'boolean') s.on = on;
  if (Number.isFinite(vol)) s.vol = Math.min(Math.max(vol, 0), 1.5);
  try { localStorage.setItem(SOUND_KEY, JSON.stringify(soundSettings)); } catch { /* storage blocked */ }
  if (audio) audio.channels[channel].gain.setTargetAtTime(channelLevel(channel), audio.ctx.currentTime, 0.02);
}

// ============================================================================
// Audio — wind noise that rises with speed (started on the first key press / click)
// ============================================================================
export let audio = null;
export function initAudio() {
  if (audio) return;
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  const channels = {};
  for (const c of CHANNELS) {
    channels[c] = ctx.createGain();
    channels[c].gain.value = channelLevel(c);
    channels[c].connect(ctx.destination);
  }
  const buffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  const noise = ctx.createBufferSource();
  noise.buffer = buffer;
  noise.loop = true;
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.Q.value = 0.8;
  const gain = ctx.createGain();
  gain.gain.value = 0;
  noise.connect(filter).connect(gain).connect(channels.wind);
  noise.start();
  audio = { ctx, filter, gain, channels };
}
export function updateAudio(speedFrac) {
  if (!audio) return;
  const t = audio.ctx.currentTime;
  audio.gain.gain.setTargetAtTime(0.03 + speedFrac * 0.35, t, 0.1);
  audio.filter.frequency.setTargetAtTime(250 + speedFrac * 1800, t, 0.1);
}
// channel: 'effects' or 'guns' (weapon sounds)
export function beep(freq, duration, type = 'sine', volume = 0.2, channel = 'effects') {
  if (!audio || !soundSettings[channel].on) return;
  const { ctx } = audio;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  g.gain.setValueAtTime(volume, ctx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);
  osc.connect(g).connect(audio.channels[channel]);
  osc.start();
  osc.stop(ctx.currentTime + duration);
}

// continuous hum while the laser fires (guns channel)
let laserHum = null;
export function setLaserSound(on) {
  if (!audio) return;
  if (on && !laserHum) {
    const osc = audio.ctx.createOscillator();
    const g = audio.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.value = 110;
    g.gain.value = 0.04;
    osc.connect(g).connect(audio.channels.guns);
    osc.start();
    laserHum = osc;
  } else if (!on && laserHum) {
    laserHum.stop();
    laserHum = null;
  }
}

// ============================================================================
// Music (files in music/, see music/CREDITS.txt), one track at a time, never two at once:
// - flight: music/fight_looped.mp3 from the start of a flight until it ends, as ONE looping buffer
//   source = a seamless, sample-exact loop
// - menu: music/hyperflight_racing.mp3 on the menu screens (incl. the lobby): plays once, then
//   menuMusicGap s of silence, then again from the beginning
// Switching fades the old track out (musicFadeOut); the new one starts when that fade has ended.
// A flight start: the menu music fades during the whole countdown, the flight music starts
// flightMusicDelay s after "GO!" (after the ding).
// ============================================================================
const TRACKS = {
  flight: { url: 'music/fight_looped.mp3', loop: true, volume: () => CONFIG.musicVolume },
  menu: { url: 'music/hyperflight_racing.mp3', loop: false, volume: () => CONFIG.menuMusicVolume },
};
const files = {};    // name -> Promise of the file (ArrayBuffer or null), fetched on the first click / key
const decoded = {};  // name -> Promise of { buffer, loopStart, loopEnd } (decoded once)
let music = null;    // the current source: { name, src, gain, fading, endAt }
const fading = new Set(); // tracks fading out (gone when their source has ended)
// audio time when every fading track is silent: a new track starts no earlier
const fadeEnd = () => Math.max(0, ...[...fading].map((m) => m.endAt));
let musicPlay = 0;   // counts requests: a late decode must not start an old request

export function loadMusic() {
  for (const [name, t] of Object.entries(TRACKS)) {
    if (!files[name]) files[name] = fetch(t.url).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null);
  }
}
window.addEventListener('pointerdown', loadMusic, { once: true });
window.addEventListener('keydown', loadMusic, { once: true });

// decode, and find where the sound really starts / ends: some browsers keep the MP3 encoder's
// silence at the edges, which would be a gap at every repeat of the loop
function decodeMusic(name) {
  if (!decoded[name]) {
    loadMusic();
    decoded[name] = files[name]
      .then((data) => (data ? audio.ctx.decodeAudioData(data) : null))
      .then((buffer) => {
        if (!buffer) return null;
        const chans = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
        const loud = (i) => chans.some((d) => Math.abs(d[i]) > 1e-4);
        let first = 0;
        let last = buffer.length - 1;
        while (first < last && !loud(first)) first++;
        while (last > first && !loud(last)) last--;
        return { buffer, loopStart: first / buffer.sampleRate, loopEnd: (last + 1) / buffer.sampleRate };
      })
      .catch(() => null);
  }
  return decoded[name];
}

// fade a track out over `time` s; a fade already running is only ever made shorter
// (e.g. Esc during the countdown: the slow fade finishes within musicFadeOut)
function fadeOut(m, time = CONFIG.musicFadeOut) {
  const t = audio.ctx.currentTime;
  if (m.fading && m.endAt <= t + time) return;
  m.fading = true;
  fading.add(m);
  m.gain.gain.cancelScheduledValues(t);
  m.gain.gain.setValueAtTime(m.gain.gain.value, t);
  m.gain.gain.linearRampToValueAtTime(0, t + time);
  m.endAt = t + time;
  try { m.src.stop(m.endAt); } catch { /* old browsers: stop only once */ }
}

// start a source of the track at audio time `when` (menu: after it ends, the gap, then again)
function startTrack(name, track, when) {
  const { ctx } = audio;
  const t = TRACKS[name];
  const src = ctx.createBufferSource();
  src.buffer = track.buffer;
  src.loop = t.loop;
  src.loopStart = track.loopStart;
  src.loopEnd = track.loopEnd;
  const gain = ctx.createGain();
  gain.gain.value = t.volume();
  src.connect(gain).connect(audio.channels.music);
  src.start(when, track.loopStart);
  const m = { name, src, gain, fading: false, endAt: Infinity };
  src.onended = () => {
    src.disconnect();
    fading.delete(m);
    if (music !== m) return;
    if (m.fading || t.loop) { music = null; return; }
    // the menu track has ended: silence, then again from the beginning
    startTrack(name, track, ctx.currentTime + CONFIG.menuMusicGap);
  };
  music = m;
}

// play 'flight' or 'menu' (keeps playing if it already does), `delay` s from now at the earliest
export function playMusic(name, delay = 0) {
  if (music && music.name === name && !music.fading) return;
  const play = ++musicPlay;
  if (!audio) return;
  if (music) fadeOut(music);
  const at = audio.ctx.currentTime + delay;
  decodeMusic(name).then((track) => {
    if (!track || play !== musicPlay) return;
    if (music && !music.fading) fadeOut(music); // (never two at once)
    startTrack(name, track, Math.max(audio.ctx.currentTime, at, fadeEnd()));
  });
}

// no music: fades out over `time` s (the countdown: the menu music fades during all of it)
export function stopMusic(time = CONFIG.musicFadeOut) {
  musicPlay++;
  if (music) fadeOut(music, time);
}
export const musicPlaying = () => music; // (tests)
