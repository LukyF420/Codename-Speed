// Wind noise, beeps and the laser hum (WebAudio), in three channels the player can switch off and
// turn up / down in the menu (bottom left): wind, guns (all weapon sounds, from everyone) and
// effects (everything else: explosions, hits, countdown, pickups, warnings).
import { CONFIG } from './config.js';

// ============================================================================
// Sound settings (saved in localStorage 'speed.sound')
// ============================================================================
const SOUND_KEY = 'speed.sound';
export const CHANNELS = ['wind', 'guns', 'effects'];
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
