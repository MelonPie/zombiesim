// The solid boxes of a world (shared/solids.js), in buckets of 4 m: the question "what stands at (x, z)"
// is asked thousands of times a tick.
import { solidHit } from '../shared/solids.js';

const CELL = 4, REACH = 0.6; // m; REACH: the widest `pad` that finds every box
const key = (x, z) => Math.floor(x / CELL) * 100003 + Math.floor(z / CELL);
const KEEP = 0.35; // m paths keep from a box: the radius of a body (combat.js)
// On the floor a body with its feet at `y` is on? Without `y` the ground floor is meant.
const level = (b, y) => (y === undefined ? b.ground : y - b.y > -2 && y - b.y < Math.max(b.h, 2) - 0.1);

export class Solids {
  constructor() { this.boxes = new Map(); this.buckets = new Map(); this.version = 0; }

  get(id) { return this.boxes.get(id); }

  _keys(b) {
    const s = Math.abs(b.sin), c = Math.abs(b.cos), rx = b.hd * s + b.hw * c + REACH, rz = b.hd * c + b.hw * s + REACH, out = [];
    for (let x = Math.floor((b.x - rx) / CELL); x <= Math.floor((b.x + rx) / CELL); x++) for (let z = Math.floor((b.z - rz) / CELL); z <= Math.floor((b.z + rz) / CELL); z++) out.push(x * 100003 + z);
    return out;
  }

  add(box) {
    if (this.boxes.has(box.id)) this.remove(box.id);
    box.sin = Math.sin(box.rot); box.cos = Math.cos(box.rot);
    this.boxes.set(box.id, box);
    for (const k of this._keys(box)) { const l = this.buckets.get(k); if (l) l.push(box); else this.buckets.set(k, [box]); }
    this.version++;
    return box;
  }

  remove(id) {
    const b = this.boxes.get(id);
    if (!b) return;
    this.boxes.delete(id);
    for (const k of this._keys(b)) { const l = this.buckets.get(k).filter((o) => o !== b); if (l.length) this.buckets.set(k, l); else this.buckets.delete(k); }
    this.version++;
  }

  // Put a box somewhere else: { x, y, z, rot }, what is missing stays.
  move(id, to) {
    const b = this.boxes.get(id);
    if (!b) return;
    this.remove(id);
    this.add(Object.assign(b, to));
  }

  // The box (of that kind) covering (x, z), with `pad` (0.6 at most) around it, or null.
  at(x, z, pad = 0, y = undefined, kind = null) {
    const near = this.buckets.get(key(x, z));
    if (near) for (const b of near) if ((!kind || b.kind === kind) && level(b, y) && solidHit(b, x, z, pad)) return b;
    return null;
  }

  // The box whose heights reach between `lo` and `hi` there (half a metre more for a car on a slope).
  within(x, z, lo, hi) {
    const near = this.buckets.get(key(x, z));
    if (near) for (const b of near) if (b.y - (b.top ? 0.5 : 0) < hi && b.y + b.h + (b.top ? 0.5 : 0.01) > lo && solidHit(b, x, z)) return b;
    return null;
  }

  // The box a way may not lead past at (x, z). A car stands askew in the street: more room, or bodies hang on its corners.
  tooNear(x, z, y, carPad) {
    const near = this.buckets.get(key(x, z));
    if (near) for (const b of near) if (level(b, y) && solidHit(b, x, z, b.kind === 'car' ? carPad : KEEP)) return b;
    return null;
  }
}
