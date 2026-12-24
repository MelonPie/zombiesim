// Which lamps and torches the few pooled lights stand at (render/world.js): those whose light the
// player can see, and no longer simply the nearest ones. No three.js in here, so that the tests can
// load it: test/lights.test.js holds it to the plan of the silo.
//
// An emitter is { id, x, y, z, range, power }, standing where its flame or bulb is. It may bring
// `rays`, the directions it shines in (a floodlight); without them it lights all round. One with
// `moves` (a torch somebody carries) is one object whose place is changed in every frame.
import { raycastVoxel, parseVkey, V as VOXEL } from '../../shared/voxel.js';

const GRID = 0.8;     // m between the points of the floor a light is followed to
const REACH = 0.7;    // of its range: what lies further out is hardly lit
const PULL = 0.15;    // m a sample stays in front of the surface it was found on
const MOST = 200;     // samples per light; on open ground, where there are more, every second one does
const FOLLOW = 1;     // m a carried light may move before it is followed over the floor again
const OTHER_FLOOR = 1e4; // no light gets through the slab between: these come last

const dist2 = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2;

export class LightRanker {
  // perFrame: how many emitters one scan() rates (at least 2, or no new one gets its turn); max: how many of the nearest get looked at at all.
  constructor(vctx, { perFrame = 3, max = 24, raycast = raycastVoxel } = {}) {
    Object.assign(this, { vctx, perFrame, max, raycast });
    this.known = new Map(); // id -> { e, samples, score, turn, at: where the samples were taken }
    this.eye = { x: 0, y: 0, z: 0 };
    this.turn = 0;
    this.sight = true; // false: nothing is looked at, the nearest count (a camera above open roofs)
  }

  setEmitters(list) {
    const next = new Map();
    for (const e of list) {
      const k = this.known.get(e.id), at = k?.at;
      if (k && e.moves) { // keeps its rating while it is followed anew, or its light would drop out
        if (at && dist2(at, e) >= FOLLOW ** 2) k.samples = null;
        k.e = e; next.set(e.id, k);
      } else if (at && at.x === e.x && at.y === e.y && at.z === e.z && at.range === e.range) { k.e = e; next.set(e.id, k); }
      else next.set(e.id, { e, samples: null, score: null, turn: 0, at: null });
    }
    this.known = next;
  }

  // Rate the emitters whose turn it is, or `all` of the nearest at once.
  scan(eye, all = false) {
    this.eye = { x: eye.x, y: eye.y, z: eye.z };
    if (!this.sight) return;
    const near = [...this.known.values()];
    for (const k of near) k.d = this._distance(k.e);
    near.sort((a, b) => a.d - b.d);
    for (const k of near.splice(this.max)) k.score = null; // too far to be looked at: by distance again
    if (!all) near.sort((a, b) => a.turn - b.turn);
    let left = all ? Infinity : this.perFrame;
    for (const k of near) {
      const fresh = !k.samples, cost = fresh ? 2 : 1; // following a light takes more rays than rating it
      if (left < cost) break;
      left -= cost;
      k.turn = ++this.turn;
      if (fresh) {
        k.samples = this._samples(k.e);
        k.at = { x: k.e.x, y: k.e.y, z: k.e.z, range: k.e.range }; // a copy: a carried one is changed in place
      }
      if (!fresh || all) k.score = this._rate(k);
    }
  }

  // Best first: what is seen, then the rest by distance.
  ranked() {
    const out = [];
    for (const { e, score } of this.known.values()) out.push({ e, score: this.sight && score > 0 ? score : -this._distance(e) });
    return out.sort((a, b) => b.score - a.score);
  }

  // Dug or built: follow the light again wherever it may fall differently now.
  voxelsChanged(keys) {
    const at = [...keys].map((k) => { const [x, y, z] = parseVkey(k); return { x: (x + 0.5) * VOXEL, y: (y + 0.5) * VOXEL, z: (z + 0.5) * VOXEL }; });
    for (const k of this.known.values()) if (k.samples && at.some((p) => dist2(p, k.e) <= k.e.range ** 2)) k.samples = null;
  }

  _distance(e) {
    const dy = e.y - this.eye.y;
    return dist2(e, this.eye) + (dy < -2.2 || dy > 2.9 ? OTHER_FLOOR : 0);
  }

  // Points on what the light falls on: { x, y, z, w }, w being how brightly it is lit.
  _samples(e) {
    const out = [{ x: e.x, y: e.y, z: e.z, w: 1 }], had = new Set();
    const follow = (dx, dy, dz, far) => {
      const hit = this.raycast(this.vctx, e.x, e.y, e.z, dx, dy, dz, far);
      if (!hit) return;
      const len = Math.hypot(dx, dy, dz), t = Math.max(0, hit.dist - PULL), p = { x: e.x + dx / len * t, y: e.y + dy / len * t, z: e.z + dz / len * t };
      const key = `${Math.round(p.x / GRID)},${Math.round(p.y / GRID)},${Math.round(p.z / GRID)}`;
      if (had.has(key)) return; // one is enough where many rays end on the same bit of wall
      had.add(key);
      out.push({ ...p, w: 1 / (1 + t * t) });
    };
    if (e.rays) { for (const [dx, dy, dz] of e.rays) follow(dx, dy, dz, e.range); return out; }
    const floor = this.raycast(this.vctx, e.x, e.y, e.z, 0, -1, 0, e.range);
    const drop = (floor ? floor.dist : e.range / 2) + 0.05, r = REACH * e.range;
    for (let x = Math.ceil((e.x - r) / GRID) * GRID + 0.13; x <= e.x + r; x += GRID) {
      for (let z = Math.ceil((e.z - r) / GRID) * GRID + 0.13; z <= e.z + r; z += GRID) {
        if ((x - e.x) ** 2 + (z - e.z) ** 2 <= r * r) follow(x - e.x, -drop, z - e.z, e.range);
      }
    }
    return out.length > MOST ? out.filter((_, i) => i % 2 === 0) : out; // the light itself, the first, stays
  }

  _rate({ e, samples }) {
    const { eye } = this;
    let sum = 0;
    for (const s of samples) {
      const dx = s.x - eye.x, dy = s.y - eye.y, dz = s.z - eye.z, q2 = dx * dx + dy * dy + dz * dz, q = Math.sqrt(q2);
      if (q <= PULL || !this.raycast(this.vctx, eye.x, eye.y, eye.z, dx, dy, dz, q - PULL)) sum += s.w / (4 + q2);
    }
    return sum * e.power;
  }
}

export const FADE = 0.4; // s from full to dark, and again from dark to full at the new place
const KEEP = 1.5;        // whoever has a slot is worth this much more than one that wants it

// The pooled lights. An emitter keeps its slot for as long as it is chosen; a slot fades out before
// it moves on. One that is gone (chewed down, without power) is dark at once.
export class LightSlots {
  constructor(size) { this.slots = Array.from({ length: size }, () => ({ e: null, level: 0 })); }

  // After a jump to another place: the next step lights everything there at once.
  clear() { for (const s of this.slots) Object.assign(s, { e: null, level: 0 }); }

  // `ranked` as LightRanker gives it. `own`: the torch in the player's hand, not in `ranked`; it has
  // a slot at once and for as long as it is there. Returns the slots that got another emitter.
  step(ranked, dt, own = null) {
    const { slots } = this, moved = new Set(), byId = new Map(ranked.map((r) => [r.e.id, r.e]));
    if (own) byId.set(own.id, own);
    for (const s of slots) { s.e = (s.e && byId.get(s.e.id)) || null; if (!s.e) s.level = 0; }
    const held = new Set(slots.filter((s) => s.e).map((s) => s.e.id)), start = held.size === 0;
    const worth = ({ e, score }) => (!held.has(e.id) ? score : score > 0 ? score * KEEP : score / KEEP);
    let mine = null;
    if (own) {
      mine = slots.find((s) => s.e === own);
      if (!mine) { // an empty slot, else that of the lamp worth least
        const left = new Map(ranked.map((r) => [r.e.id, worth(r)])), of = (s) => (s.e ? left.get(s.e.id) : -Infinity);
        mine = slots.reduce((a, b) => (of(b) < of(a) ? b : a));
        if (mine.e) held.delete(mine.e.id);
        mine.e = own;
        moved.add(slots.indexOf(mine));
      }
      mine.level = 1;
    }
    const best = ranked.map((r) => ({ e: r.e, w: worth(r) })).sort((a, b) => b.w - a.w).slice(0, slots.length - (own ? 1 : 0)).map((r) => r.e);
    const chosen = new Set(best.map((e) => e.id)), waiting = best.filter((e) => !held.has(e.id));
    for (const [i, s] of slots.entries()) {
      if (s === mine) continue;
      if (s.e && chosen.has(s.e.id)) { s.level = Math.min(1, s.level + dt / FADE); continue; }
      if (s.e) s.level = Math.max(0, s.level - dt / FADE);
      if (s.level > 0 || !waiting.length) continue;
      s.e = waiting.shift(); s.level = start ? 1 : 0;
      moved.add(i);
    }
    return moved;
  }
}
