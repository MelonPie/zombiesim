// Procedural Web Audio sound effects. One function per sound so real audio files
// can be swapped in later behind the same API.

let ctx = null;
function ac() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

function tone(freq, dur, type = 'sine', gain = 0.2, slideTo = null) {
  const a = ac();
  const osc = a.createOscillator();
  const g = a.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, a.currentTime + dur);
  g.gain.setValueAtTime(gain, a.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, a.currentTime + dur);
  osc.connect(g).connect(a.destination);
  osc.start();
  osc.stop(a.currentTime + dur);
}

function noise(dur, gain = 0.25, filterFreq = 1000) {
  const a = ac();
  const buf = a.createBuffer(1, a.sampleRate * dur, a.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  const src = a.createBufferSource();
  src.buffer = buf;
  const filter = a.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = filterFreq;
  const g = a.createGain();
  g.gain.setValueAtTime(gain, a.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, a.currentTime + dur);
  src.connect(filter).connect(g).connect(a.destination);
  src.start();
  src.stop(a.currentTime + dur);
}

// The one sound that goes on: a machine running. Started the first time it can be heard, then
// only its volume changes. Two of the tones are a little apart, so it throbs instead of beeping.
const HUM = { TONES: [[52, 'sawtooth', 0.5], [52.7, 'sawtooth', 0.4], [104, 'triangle', 0.5], [208, 'sine', 0.12]], GAIN: 0.13 };
let humGain = null;
function startHum(a) {
  const filter = a.createBiquadFilter();
  humGain = a.createGain();
  filter.type = 'lowpass';
  filter.frequency.value = 240;
  humGain.gain.value = 0;
  for (const [freq, type, part] of HUM.TONES) {
    const osc = a.createOscillator(), g = a.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    g.gain.value = part;
    osc.connect(g).connect(filter);
    osc.start();
  }
  filter.connect(humGain).connect(a.destination);
}

export const sfx = {
  // Called every frame with 0 to 1. Left alone (another tab, no frames) it fades out by itself.
  hum(level) {
    if (!humGain && !(level > 0)) return;
    const a = ac(), t = a.currentTime;
    if (!humGain) startHum(a);
    humGain.gain.cancelScheduledValues(t);
    humGain.gain.setTargetAtTime(level * HUM.GAIN, t, 0.12);
    humGain.gain.setTargetAtTime(0, t + 1.5, 0.3);
  },
  swing() { noise(0.15, 0.2, 800); },
  meleeHit() { tone(120, 0.12, 'square', 0.25); noise(0.1, 0.2, 500); },
  crossbow() { tone(600, 0.12, 'sawtooth', 0.18, 200); },
  gunshot() { noise(0.08, 0.35, 2500); tone(150, 0.07, 'square', 0.22, 60); },
  throwPin() { tone(900, 0.05, 'sine', 0.15); noise(0.08, 0.12, 900); },
  // magazine out, magazine in, slide release
  reload() {
    noise(0.05, 0.14, 2200);
    setTimeout(() => noise(0.05, 0.16, 1400), 220);
    setTimeout(() => tone(240, 0.05, 'square', 0.16), 420);
  },
  arrowHit() { tone(200, 0.08, 'square', 0.2); },
  // headshot: bright two-note ping over the normal impact thud
  headshot() {
    tone(200, 0.08, 'square', 0.2);
    tone(1100, 0.07, 'sine', 0.22);
    setTimeout(() => tone(1600, 0.09, 'sine', 0.18), 70);
  },
  zombieDie() { tone(300, 0.4, 'sawtooth', 0.2, 60); },
  humanDie() { tone(440, 0.5, 'triangle', 0.22, 110); noise(0.2, 0.12, 400); },
  zombieGroan() { tone(90, 0.5, 'sawtooth', 0.12, 70); },
  pickup() { tone(660, 0.08, 'sine', 0.2); tone(880, 0.08, 'sine', 0.15); },
  scavenge() { tone(440, 0.1, 'sine', 0.18); tone(550, 0.1, 'sine', 0.15); },
  craft() { tone(330, 0.1, 'square', 0.18); tone(440, 0.12, 'square', 0.15); },
  place() { tone(200, 0.15, 'triangle', 0.2); },
  hurt() { tone(160, 0.2, 'sawtooth', 0.25, 80); },
  error() { tone(140, 0.15, 'square', 0.2); },
  npcShot(near) { if (near > 0.05) { noise(0.12, 0.22 * near, 900); tone(150, 0.08, 'square', 0.1 * near, 60); } },
  tower() { tone(800, 0.06, 'sawtooth', 0.12, 300); },
  explosion() { tone(90, 0.6, 'sawtooth', 0.3, 30); noise(0.5, 0.35, 700); },
  dig() { noise(0.12, 0.25, 1600); tone(180, 0.08, 'square', 0.12); },
  bell() { for (const t of [0, 420, 840]) setTimeout(() => { tone(880, 0.5, 'triangle', 0.2); tone(1318, 0.35, 'sine', 0.1); }, t); },
  drink() { for (const t of [0, 170, 340]) setTimeout(() => tone(230 + t * 0.3, 0.09, 'sine', 0.16, 330), t); },
  // eating: a soft bite, then the little rising chime of being healed
  eat() { noise(0.09, 0.18, 900); setTimeout(() => tone(520, 0.1, 'sine', 0.14), 90); },
  // medkit: tape tearing, then a soft two-note "patched up"
  heal() {
    noise(0.18, 0.12, 2200);
    setTimeout(() => tone(520, 0.12, 'sine', 0.16), 200);
    setTimeout(() => tone(780, 0.16, 'sine', 0.14), 320);
  },
};
