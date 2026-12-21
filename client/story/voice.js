// Spoken lines for story mode: the browser's own speech synthesis, no server and no files.
// Every person keeps the same voice, pitch and pace (chosen from their name, so it stays the
// same across reloads); Juna speaks what the player answers, a narrator reads intros and endings.
// Which voices exist depends on the system: when there is none of the right kind, pitch has to
// make the difference.

const KEY = 'zs_voices'; // localStorage: { on, volume }
const FEMALE = /female|woman|samantha|victoria|karen|moira|tessa|fiona|zira|susan|hazel|serena|allison|ava|kate|libby|sonia|jenny|aria|emma|amy|joanna|salli|kimberly/i;
const MALE = /\bmale\b|man\b|daniel|alex\b|fred|david|mark|george|ryan|guy|arthur|oliver|thomas|brian|matthew|joey|justin|tom\b|rishi|aaron/i;

export function hash(text) {
  let h = 2166136261;
  for (const c of String(text)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

// The voice for one speaker out of a list like speechSynthesis.getVoices(). Pure, for the tests.
// `female`: true, false, or null for the narrator. Returns { voice, pitch, rate }.
export function pickVoice(voices, name, female) {
  const english = voices.filter((v) => /^en/i.test(v.lang || ''));
  const pool = english.length ? english : voices;
  const kind = female === null ? pool : pool.filter((v) => (female ? FEMALE : MALE).test(v.name) && !(female ? MALE : FEMALE).test(v.name));
  const from = kind.length ? kind : pool, h = hash(name);
  const voice = from.length ? from[h % from.length] : null;
  // no voice of the right kind: pitch does the work
  const shift = kind.length || female === null ? 0 : female ? 0.35 : -0.3;
  const pitch = female === null ? 0.9 : Math.max(0.5, Math.min(1.8, 1 + shift + (((h >>> 8) % 9) - 4) * 0.04));
  const rate = female === null ? 0.92 : 0.95 + (((h >>> 16) % 7) - 3) * 0.025;
  return { voice, pitch, rate };
}

// What is said, without what is only written: stage directions in brackets, typographic quotes.
export const spoken = (text) => String(text).replace(/\([^)]*\)/g, '').replace(/[“”"]/g, '').replace(/\s+/g, ' ').trim();

export class Voices {
  constructor() {
    this.synth = typeof window !== 'undefined' ? window.speechSynthesis : null;
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { /* defaults */ }
    this.on = saved.on !== false;
    this.volume = saved.volume ?? 0.9;
    this.cast = new Map();
    this.synth?.addEventListener?.('voiceschanged', () => this.cast.clear());
  }
  get available() { return !!this.synth; }
  save() { localStorage.setItem(KEY, JSON.stringify({ on: this.on, volume: this.volume })); }
  set(on, volume = this.volume) { this.on = on; this.volume = volume; this.save(); if (!on) this.stop(); }

  _for(name, female) {
    const k = `${name}|${female}`;
    if (!this.cast.has(k)) this.cast.set(k, pickVoice(this.synth.getVoices(), name, female));
    return this.cast.get(k);
  }

  // Queued after whatever is being said, unless `now`.
  say(text, name, female, { now = false } = {}) {
    if (!this.synth || !this.on || !text) return;
    if (now) this.synth.cancel();
    const u = new SpeechSynthesisUtterance(spoken(text)), v = this._for(name, female);
    if (v.voice) { u.voice = v.voice; u.lang = v.voice.lang; } else u.lang = 'en-GB';
    Object.assign(u, { pitch: v.pitch, rate: v.rate, volume: this.volume });
    this.synth.speak(u);
  }
  stop() { this.synth?.cancel(); }
}
