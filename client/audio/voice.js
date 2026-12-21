// Plays the game's recorded lines (shared/voicelines.js, client/public/voice/). One queue for
// conversations, said one after the other; and single calls at a place in the world, quieter
// with distance. `has()` tells whether a line was recorded, so the caller can fall back.
import { lineId } from '@shared/voicelines.js';
import { publicUrl } from '../publicUrl.js';

let manifest = null;
const loading = fetch(publicUrl('voice/manifest.json')).then((r) => (r.ok ? r.json() : {})).catch(() => ({})).then((m) => { manifest = m; return m; });
export const voiceReady = () => loading;

export function hasLine(voice, text) { return !!manifest?.[lineId(voice, text)]; }

const url = (voice, text) => publicUrl(`voice/${lineId(voice, text)}.mp3`);

export class LinePlayer {
  constructor() { this.queue = []; this.now = null; this.volume = 1; }

  // Queued after what is being said, or instead of it with `now`. False when there is no recording.
  say(voice, text, { now = false, volume = this.volume } = {}) {
    if (!hasLine(voice, text)) return false;
    if (now) this.stop();
    this.queue.push({ src: url(voice, text), volume });
    if (!this.now) this._next();
    return true;
  }

  _next() {
    const item = this.queue.shift();
    if (!item) { this.now = null; return; }
    const a = new Audio(item.src);
    a.volume = Math.max(0, Math.min(1, item.volume));
    this.now = a;
    a.onended = a.onerror = () => { if (this.now === a) this._next(); };
    a.play().catch(() => { if (this.now === a) this._next(); }); // not allowed before a click: skip it
  }

  stop() {
    this.queue.length = 0;
    if (this.now) { this.now.onended = this.now.onerror = null; this.now.pause(); this.now = null; }
  }
}

// A call out in the world: on its own, at a volume that falls with distance.
export function sayAt(voice, text, distance, volume = 1, reach = 28) {
  if (!hasLine(voice, text) || distance > reach) return false;
  const a = new Audio(url(voice, text));
  a.volume = Math.max(0, Math.min(1, volume * (1 - distance / reach) ** 1.5));
  a.play().catch(() => {});
  return true;
}
