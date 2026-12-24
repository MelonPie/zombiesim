// Plays the game's recorded lines (shared/voicelines.js, client/public/voice/). One queue for
// conversations, said one after the other; and single calls at a place in the world, quieter
// with distance. `has()` tells whether a line was recorded, so the caller can fall back.
import { lineId } from '@shared/voicelines.js';
import { publicUrl } from '../publicUrl.js';
import { ac, placeAt } from './sfx.js';

let manifest = null;
const loading = fetch(publicUrl('voice/manifest.json')).then((r) => (r.ok ? r.json() : {})).catch(() => ({})).then((m) => { manifest = m; return m; });
export const voiceReady = () => loading;

export function hasLine(voice, text) { return !!manifest?.[lineId(voice, text)]; }

const url = (voice, text) => publicUrl(`voice/${lineId(voice, text)}.mp3`);

// One line after the other. An item is { play(done), keep }: play starts it, calls done when it is
// over and returns what silences it. `keep` marks a sentence that cut('others') leaves alone.
export class LinePlayer {
  constructor() { this.queue = []; this.now = null; }

  add(item) { this.queue.push(item); if (!this.now) this._next(); }
  recording(voice, text, volume, keep) { this.add({ keep, play: (done) => playFile(url(voice, text), volume, done) }); }

  _next() {
    const item = this.now = this.queue.shift() || null;
    if (item) item.stop = item.play(() => { if (this.now === item) this._next(); });
  }

  // Silence: everything, or with 'others' all but the lines to keep.
  cut(what = 'all') {
    const stays = (i) => what === 'others' && i.keep, now = this.now;
    this.queue = this.queue.filter(stays);
    if (now && !stays(now)) { this.now = null; now.stop(); this._next(); }
  }
}

function playFile(src, volume, done) {
  const a = new Audio(src);
  a.volume = Math.max(0, Math.min(1, volume));
  a.onended = a.onerror = done;
  a.play().catch(done); // not allowed before a click: skip it
  return () => { a.onended = a.onerror = null; a.pause(); };
}

// A call out in the world: on its own, at a volume that falls with distance, from the side `pan`.
export function sayAt(voice, text, distance, volume = 1, pan = 0, reach = 28) {
  if (!hasLine(voice, text) || distance > reach) return false;
  const a = new Audio(url(voice, text));
  a.volume = Math.max(0, Math.min(1, volume * (1 - distance / reach) ** 1.5));
  ac().createMediaElementSource(a).connect(placeAt({ pan }));
  a.play().catch(() => {});
  return true;
}
