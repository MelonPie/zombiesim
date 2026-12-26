// Procedural Web Audio sound effects. One function per sound so real audio files
// can be swapped in later behind the same API.

let ctx = null;
export function ac() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

// `out` is where a sound goes: the loudspeaker, or a place in the world (placeAt).
function toneTo(out, freq, dur, type = 'sine', gain = 0.2, slideTo = null) {
  const a = ac();
  const osc = a.createOscillator();
  const g = a.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, a.currentTime + dur);
  g.gain.setValueAtTime(gain, a.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, a.currentTime + dur);
  osc.connect(g).connect(out || a.destination);
  osc.start();
  osc.stop(a.currentTime + dur);
}

function noiseTo(out, dur, gain = 0.25, filterFreq = 1000) {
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
  src.connect(filter).connect(g).connect(out || a.destination);
  src.start();
  src.stop(a.currentTime + dur);
}

// The way to the loudspeaker for something at a volume and a side. A panner halves the power of a
// mono sound in the middle, LOUD makes up for it.
const LOUD = Math.SQRT2;
export function placeAt(where) { return wayOut(where).g; }
function wayOut({ volume = 1, pan = 0 }) {
  const a = ac(), g = a.createGain(), side = a.createStereoPanner();
  g.channelCount = 1; g.channelCountMode = 'explicit'; // a stereo recording would be panned otherwise
  g.gain.value = volume * LOUD;
  side.pan.value = pan;
  g.connect(side).connect(a.destination);
  return { g, side };
}

// The one sound that never pauses: a machine running. Started the first time it can be heard, then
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

// The horn at the cave gates: one long hoarse blast after the other, thrown back by the caves. Two
// reeds a little apart rasp against each other, a third lies below, breath goes over all of it.
// The echo hangs behind the blast, so that it still rings out when the horn is cut off.
const HORN = { LONG: 3.4, EVERY: 5, REEDS: [[146, 0.4], [155, 0.4], [73.5, 0.35]], BREATH: 0.5, GAIN: 0.16, ECHOES: [[0.31, 0.5], [0.53, 0.4]], AGAIN: 0.45 };
let horn = null; // { out, mouth, breath, blast, next }
function buildHorn(a) {
  const out = a.createGain(), mouth = a.createBiquadFilter();
  mouth.type = 'lowpass'; mouth.frequency.value = 1300;
  mouth.connect(out).connect(a.destination);
  for (const [secs, part] of HORN.ECHOES) {
    const delay = a.createDelay(1), dull = a.createBiquadFilter(), again = a.createGain(), g = a.createGain();
    delay.delayTime.value = secs; dull.type = 'lowpass'; dull.frequency.value = 650; again.gain.value = HORN.AGAIN; g.gain.value = part;
    mouth.connect(delay).connect(dull).connect(g).connect(out);
    dull.connect(again).connect(delay);
  }
  const breath = a.createBuffer(1, a.sampleRate, a.sampleRate), data = breath.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return { out, mouth, breath, blast: null, next: 0 };
}
function blowHorn(a, t) {
  const lips = a.createGain(), end = t + HORN.LONG, sources = [];
  lips.gain.setValueAtTime(0, t);
  lips.gain.linearRampToValueAtTime(1, t + 0.12);
  lips.gain.setTargetAtTime(0, end - 0.35, 0.08);
  for (const [freq, part] of HORN.REEDS) {
    const osc = a.createOscillator(), g = a.createGain();
    osc.type = 'sawtooth'; g.gain.value = part;
    osc.frequency.setValueAtTime(freq * 0.86, t); // it has to get going, and sags when the air runs out
    osc.frequency.setTargetAtTime(freq, t, 0.09);
    osc.frequency.setTargetAtTime(freq * 0.8, end - 0.35, 0.2);
    osc.connect(g).connect(lips); sources.push(osc);
  }
  const air = a.createBufferSource(), band = a.createBiquadFilter(), g = a.createGain();
  air.buffer = horn.breath; air.loop = true;
  band.type = 'bandpass'; band.frequency.value = 900; g.gain.value = HORN.BREATH;
  air.connect(band).connect(g).connect(lips); sources.push(air);
  for (const s of sources) { s.start(t); s.stop(end); }
  sources[0].onended = () => lips.disconnect();
  lips.connect(horn.mouth);
  return { lips, sources, end };
}

// The trial desk of story mode: one burst per Play, a tone or four thuds of the thumper.
const DESK = { LONG: 2, IN: 0.05, OUT: 0.15, STEPS: [0.2, 0.3, 0.45, 0.67, 1], GAIN: 0.25, HUSH: 0.5, DULL: 220, THUDS: 4, EVERY: 0.5, THUD: [90, 45, 0.3], KNOCK: [0.05, 500] };
let burst = null; // { g, side, level, sources, end }

// A pitch as [[frequency, share], ...]. Small loudspeakers play next to nothing below 100 Hz, so the
// lower it is, the more overtones it gets; the pitch itself stays the strongest.
export function partsOf(pitch) {
  const w = Math.max(0, Math.min(1, (160 - pitch) / 140)), parts = [[pitch, 1]];
  if (w > 0) for (let n = 2; n <= Math.ceil(240 / pitch); n++) parts.push([pitch * n, w / 2]);
  const sum = parts.reduce((s, [, share]) => s + share, 0);
  return parts.map(([f, share]) => [f, share / sum]);
}

// Both return the sources they started, each as [source, when it ends].
function deskTone(a, out, t, pitch) {
  const lips = a.createGain(), end = t + DESK.LONG;
  lips.gain.setValueAtTime(0, t);
  lips.gain.linearRampToValueAtTime(1, t + DESK.IN);
  lips.gain.setValueAtTime(1, end - DESK.OUT);
  lips.gain.linearRampToValueAtTime(0, end);
  lips.connect(out);
  return partsOf(pitch).map(([freq, share]) => {
    const osc = a.createOscillator(), g = a.createGain();
    osc.frequency.value = freq; g.gain.value = share;
    osc.connect(g).connect(lips); osc.start(t); osc.stop(end);
    return [osc, end];
  });
}
function deskThuds(a, out, t0) {
  const [from, to, secs] = DESK.THUD, [knock, below] = DESK.KNOCK, sources = [];
  const buf = a.createBuffer(1, Math.ceil(a.sampleRate * knock), a.sampleRate), data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  const hit = (source, first, dur, t) => { // struck, then dying away
    const g = a.createGain();
    g.gain.setValueAtTime(first, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    g.connect(out); source.start(t); source.stop(t + dur); sources.push([source, t + dur]);
    return g;
  };
  for (let i = 0; i < DESK.THUDS; i++) {
    const t = t0 + i * DESK.EVERY, osc = a.createOscillator(), air = a.createBufferSource(), dull = a.createBiquadFilter();
    osc.frequency.value = from;
    osc.frequency.setValueAtTime(from, t); osc.frequency.exponentialRampToValueAtTime(to, t + secs);
    osc.connect(hit(osc, 1, secs, t));
    air.buffer = buf; dull.type = 'lowpass'; dull.frequency.value = below;
    air.connect(dull).connect(hit(air, 0.6, knock, t));
  }
  return sources;
}
function cutBurst() {
  if (!burst) return;
  const t = ac().currentTime, { g, sources, end } = burst;
  burst = null;
  if (t >= end) return;
  g.gain.cancelScheduledValues(t);
  g.gain.setTargetAtTime(0, t, 0.04);
  for (const [s, to] of sources) if (to > t + 0.2) s.stop(t + 0.2); // thuds still to come never begin
}

// Every short sound, made of notes and noise that go where the caller wants, late ones included.
const sounds = (tone, noise) => ({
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
  // a crack, then pieces ringing on the floor: the more panes, the longer
  glass(n = 1) {
    noise(0.12 + Math.min(n, 12) * 0.02, 0.25, 7000);
    const bits = 2 + Math.min(4, Math.floor(n / 2));
    for (let i = 0; i < bits; i++) setTimeout(() => tone(2300 + ((i * 7) % 5) * 420, 0.09, 'triangle', 0.1), i * 55);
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
  snarl() { noise(0.35, 0.1, 500); tone(110, 0.45, 'sawtooth', 0.16, 65); tone(150, 0.25, 'square', 0.05, 90); }, // the one on the poles, story mode
  pickup() { tone(660, 0.08, 'sine', 0.2); tone(880, 0.08, 'sine', 0.15); },
  scavenge() { tone(440, 0.1, 'sine', 0.18); tone(550, 0.1, 'sine', 0.15); },
  craft() { tone(330, 0.1, 'square', 0.18); tone(440, 0.12, 'square', 0.15); },
  place() { tone(200, 0.15, 'triangle', 0.2); },
  hurt() { tone(160, 0.2, 'sawtooth', 0.25, 80); },
  // out of air (ui/breath.js): two dull thuds, their upper part is for small loudspeakers
  heartbeat() {
    const thud = (gain) => { tone(62, 0.16, 'sine', gain, 42); tone(135, 0.1, 'triangle', gain * 0.45, 85); };
    thud(0.4);
    setTimeout(() => thud(0.28), 140);
  },
  choke() { // bubbles in the throat
    noise(0.3, 0.16, 420);
    for (const [t, f] of [[0, 210], [90, 160], [170, 240], [260, 140]]) setTimeout(() => tone(f, 0.08, 'sine', 0.16, f * 1.7), t);
  },
  gasp() { // drawn in, so it swells and gets brighter
    for (const [t, gain, bright] of [[0, 0.1, 1100], [110, 0.19, 1700], [220, 0.27, 2400]]) setTimeout(() => noise(0.28, gain, bright), t);
  },
  error() { tone(140, 0.15, 'square', 0.2); },
  npcShot() { noise(0.12, 0.22, 900); tone(150, 0.08, 'square', 0.1, 60); },
  tower() { tone(800, 0.06, 'sawtooth', 0.12, 300); },
  explosion() { tone(90, 0.6, 'sawtooth', 0.3, 30); noise(0.5, 0.35, 700); },
  dig() { noise(0.12, 0.25, 1600); tone(180, 0.08, 'square', 0.12); },
  bell() { for (const t of [0, 420, 840]) setTimeout(() => { tone(880, 0.5, 'triangle', 0.2); tone(1318, 0.35, 'sine', 0.1); }, t); },
  drink() { for (const t of [0, 170, 340]) setTimeout(() => tone(230 + t * 0.3, 0.09, 'sine', 0.16, 330), t); },
  click() { tone(1800, 0.02, 'square', 0.06); }, // a switch
  // eating: a soft bite, then the little rising chime of being healed
  eat() { noise(0.09, 0.18, 900); setTimeout(() => tone(520, 0.1, 'sine', 0.14), 90); },
  // medkit: tape tearing, then a soft two-note "patched up"
  heal() {
    noise(0.18, 0.12, 2200);
    setTimeout(() => tone(520, 0.12, 'sine', 0.16), 200);
    setTimeout(() => tone(780, 0.16, 'sine', 0.14), 320);
  },
});

export const sfx = {
  ...sounds((...n) => toneTo(null, ...n), (...n) => noiseTo(null, ...n)),
  // One of the sounds above at a place in the world, see hearing.js.
  at(name, where) {
    const out = placeAt(where);
    sounds((...n) => toneTo(out, ...n), (...n) => noiseTo(out, ...n))[name](where.n);
  },
  // One press of Play at the trial desk; the one before is cut off. pitch in Hz, loud 1 to 5.
  desk({ pitch, loud, hush, thumper, volume, pan }) {
    cutBurst();
    const a = ac(), t = a.currentTime, level = DESK.STEPS[loud - 1] * DESK.GAIN * (hush ? DESK.HUSH : 1);
    const { g, side } = wayOut({ volume: volume * level, pan });
    let into = g;
    if (hush) { into = a.createBiquadFilter(); into.type = 'lowpass'; into.frequency.value = DESK.DULL; into.connect(g); }
    const sources = thumper ? deskThuds(a, into, t) : deskTone(a, into, t, pitch);
    burst = { g, side, level, sources, end: Math.max(...sources.map(([, end]) => end)) };
  },
  // Called every frame with { volume, pan }, null when one has left the desk. It ends by itself.
  deskAt(where) {
    if (!burst) return;
    if (!where) { cutBurst(); return; }
    const t = ac().currentTime;
    if (t >= burst.end) { burst = null; return; }
    burst.g.gain.setTargetAtTime(where.volume * burst.level * LOUD, t, 0.05);
    burst.side.pan.setTargetAtTime(where.pan, t, 0.05);
  },
  // Called every frame with 0 to 1, 0 when it is silenced. Each blast ends by itself, so without
  // frames (another tab) there is no next one.
  horn(level) {
    if (!(level > 0)) {
      if (!horn?.blast) return;
      const { lips, sources, end } = horn.blast, t = ac().currentTime;
      if (t < end) {
        lips.gain.cancelScheduledValues(t);
        lips.gain.setTargetAtTime(0, t, 0.05);
        for (const s of sources) s.stop(t + 0.3);
      }
      Object.assign(horn, { blast: null, next: 0 }); // the volume stays: the echo is still in the air
      return;
    }
    const a = ac(), t = a.currentTime;
    const fresh = !horn; horn ||= buildHorn(a);
    horn.out.gain.cancelScheduledValues(t);
    if (fresh) horn.out.gain.setValueAtTime(level * HORN.GAIN, t); else horn.out.gain.setTargetAtTime(level * HORN.GAIN, t, 0.12);
    if (t >= horn.next) Object.assign(horn, { blast: blowHorn(a, t), next: t + HORN.EVERY });
  },
  // Called every frame with 0 to 1. Left alone (another tab, no frames) it fades out by itself.
  hum(level) {
    if (!humGain && !(level > 0)) return;
    const a = ac(), t = a.currentTime;
    if (!humGain) startHum(a);
    humGain.gain.cancelScheduledValues(t);
    humGain.gain.setTargetAtTime(level * HUM.GAIN, t, 0.12);
    humGain.gain.setTargetAtTime(0, t + 1.5, 0.3);
  },
};
