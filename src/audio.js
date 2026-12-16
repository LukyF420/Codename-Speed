// Wind noise, beeps and the laser hum (WebAudio).

// ============================================================================
// Audio — wind noise that rises with speed (started when Enter or O is pressed)
// ============================================================================
export let audio = null;
export function initAudio() {
  if (audio) return;
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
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
  noise.connect(filter).connect(gain).connect(ctx.destination);
  noise.start();
  audio = { ctx, filter, gain };
}
export function updateAudio(speedFrac) {
  if (!audio) return;
  const t = audio.ctx.currentTime;
  audio.gain.gain.setTargetAtTime(0.03 + speedFrac * 0.35, t, 0.1);
  audio.filter.frequency.setTargetAtTime(250 + speedFrac * 1800, t, 0.1);
}
export function beep(freq, duration, type = 'sine', volume = 0.2) {
  if (!audio) return;
  const { ctx } = audio;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  g.gain.setValueAtTime(volume, ctx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);
  osc.connect(g).connect(ctx.destination);
  osc.start();
  osc.stop(ctx.currentTime + duration);
}

// continuous hum while the laser fires
let laserHum = null;
export function setLaserSound(on) {
  if (!audio) return;
  if (on && !laserHum) {
    const osc = audio.ctx.createOscillator();
    const g = audio.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.value = 110;
    g.gain.value = 0.04;
    osc.connect(g).connect(audio.ctx.destination);
    osc.start();
    laserHum = osc;
  } else if (!on && laserHum) {
    laserHum.stop();
    laserHum = null;
  }
}
