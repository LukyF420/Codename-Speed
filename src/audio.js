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
// Flight music (music/fight_looped.mp3, see music/CREDITS.txt): plays from the start of a flight
// until it ends, as ONE looping buffer source = a seamless, sample-exact loop without overlap.
// ============================================================================
const MUSIC_URL = 'music/fight_looped.mp3';
let musicFile = null;   // Promise of the file (ArrayBuffer or null), fetched on the first click / key
let musicTrack = null;  // Promise of { buffer, loopStart, loopEnd } (decoded once)
let music = null;       // the playing source: { src, gain }
let musicWanted = false;
let musicPlay = 0;      // counts start / stop calls: a late decode must not start an old request

export function loadMusic() {
  if (!musicFile) musicFile = fetch(MUSIC_URL).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null);
  return musicFile;
}
window.addEventListener('pointerdown', loadMusic, { once: true });
window.addEventListener('keydown', loadMusic, { once: true });

// decode, and find where the sound really starts / ends: some browsers keep the MP3 encoder's
// silence at the edges, which would be a gap at every repeat
function decodeMusic() {
  if (!musicTrack) {
    musicTrack = loadMusic()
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
  return musicTrack;
}

function stopMusicNow() {
  if (!music) return;
  try { music.src.stop(); } catch { /* already stopped */ }
  music.src.disconnect();
  music = null;
}

// a flight starts: the track from its beginning
export function startMusic() {
  const play = ++musicPlay;
  musicWanted = true;
  stopMusicNow(); // (also a track still fading out: never two at once)
  if (!audio) return;
  decodeMusic().then((track) => {
    if (!track || play !== musicPlay || !musicWanted) return;
    const { ctx } = audio;
    const src = ctx.createBufferSource();
    src.buffer = track.buffer;
    src.loop = true;
    src.loopStart = track.loopStart;
    src.loopEnd = track.loopEnd;
    const gain = ctx.createGain();
    gain.gain.value = CONFIG.musicVolume;
    src.connect(gain).connect(audio.channels.music);
    src.start(0, track.loopStart);
    music = { src, gain };
  });
}

// the flight ends: fade out
export function stopMusic() {
  musicPlay++;
  musicWanted = false;
  if (!music || music.fading) return; // (a second stop: already fading)
  music.fading = true;
  const { ctx } = audio;
  const t = ctx.currentTime;
  music.gain.gain.setValueAtTime(music.gain.gain.value, t);
  music.gain.gain.linearRampToValueAtTime(0, t + CONFIG.musicFadeOut);
  music.src.stop(t + CONFIG.musicFadeOut + 0.05);
  const fading = music;
  music.src.onended = () => { fading.src.disconnect(); if (music === fading) music = null; };
}
export const musicPlaying = () => music; // (tests)
