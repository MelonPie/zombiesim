// Spoken lines for story mode: the recordings made by scripts/voice-lines.mjs where there is
// one (client/audio/voice.js), the browser's own speech synthesis where there is not.
// Every person keeps the same voice, pitch and pace (chosen from their name, so it stays the
// same across reloads); Juna speaks what the player answers, a narrator reads intros and endings.
// Which voices exist depends on the system: when there is none of the right kind, pitch has to
// make the difference.

const KEY = 'zs_voices'; // localStorage: { on, volume }
import { spoken, pickVoice } from '@shared/voicelines.js';
import { LinePlayer, hasLine } from '../audio/voice.js';

export class Voices {
  constructor() {
    this.synth = typeof window !== 'undefined' ? window.speechSynthesis : null;
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { /* defaults */ }
    this.on = saved.on !== false;
    this.volume = saved.volume ?? 0.9;
    this.cast = new Map();
    this.lines = new LinePlayer();
    this.synth?.addEventListener?.('voiceschanged', () => this.cast.clear());
  }
  get available() { return true; }
  save() { localStorage.setItem(KEY, JSON.stringify({ on: this.on, volume: this.volume })); }
  set(on, volume = this.volume) { this.on = on; this.volume = volume; this.save(); if (!on) this.stop(); }

  _for(name, female) {
    const k = `${name}|${female}`;
    if (!this.cast.has(k)) this.cast.set(k, pickVoice(this.synth.getVoices(), name, female));
    return this.cast.get(k);
  }

  // Queued after whatever is being said, unless `now`. `voice`: the recorded voice, if any.
  say(text, name, female, { now = false, voice = null } = {}) {
    if (!this.on || !text) return;
    if (voice && hasLine(voice, text)) { if (now) this.synth?.cancel(); this.lines.say(voice, text, { now, volume: this.volume }); return; }
    if (now) this.lines.stop();
    if (!this.synth) return;
    if (now) this.synth.cancel();
    const u = new SpeechSynthesisUtterance(spoken(text)), v = this._for(name, female);
    if (v.voice) { u.voice = v.voice; u.lang = v.voice.lang; } else u.lang = 'en-GB';
    Object.assign(u, { pitch: v.pitch, rate: v.rate, volume: this.volume });
    this.synth.speak(u);
  }
  stop() { this.synth?.cancel(); this.lines.stop(); }
}
