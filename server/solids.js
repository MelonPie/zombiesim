// The solid boxes of a world (shared/solids.js), in buckets of 4 m: the question "what stands at (x, z)"
// is asked thousands of times a tick.
import { solidHit, meetsSquare } from '../shared/solids.js';
import { V, groundSupportY } from '../shared/voxel.js';
import { bodyOpenAt } from './combat.js';

const CELL = 4, REACH = 0.9; // m; REACH: the widest `pad` that finds every box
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

  // The box (of that kind) covering (x, z), with `pad` (0.9 at most) around it, or null.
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

  // A box that touches the square round (x, z) on that floor.
  meeting(x, z, hx, hz = hx, y = undefined) {
    for (let i = Math.floor((x - hx) / CELL); i <= Math.floor((x + hx) / CELL); i++) for (let k = Math.floor((z - hz) / CELL); k <= Math.floor((z + hz) / CELL); k++) {
      for (const b of this.buckets.get(i * 100003 + k) || []) if (level(b, y) && meetsSquare(b, x, z, hx, hz)) return b;
    }
    return null;
  }
}

const cell = (v) => (Math.floor(v / V) + 0.5) * V;
// Looked at half a metre above the floor: below the windows, over a step.
const walled = (world, ax, az, bx, bz, y) => { const up = (y ?? groundSupportY(world.vctx, ax, az)) + 0.5; return world.losBlocked(ax, up, az, bx, up, bz); };

// The cells round (x, z), n in each direction, that take a body, and how many hang together with each: the
// gap between a crate and the corner behind it is free as well, and nobody gets into it.
function room(world, x, z, n, y) {
  const cx = cell(x), cz = cell(z), W = 2 * n + 1, part = new Int16Array(W * W), size = [0];
  const at = (k) => [cx + (((k / W) | 0) - n) * V, cz + ((k % W) - n) * V];
  for (let k = 0; k < W * W; k++) { const [px, pz] = at(k); if (world.solids.tooNear(px, pz, y, 0.45) || !bodyOpenAt(world, px, pz, false, y)) part[k] = -1; }
  for (let k = 0; k < W * W; k++) {
    if (part[k]) continue;
    const id = size.length, q = [k]; let count = 0;
    part[k] = id;
    while (q.length) {
      const c = q.pop(); count++;
      for (const o of [c % W ? c - 1 : -1, c % W < W - 1 ? c + 1 : -1, c - W, c + W]) if (o >= 0 && o < W * W && !part[o]) { part[o] = id; q.push(o); }
    }
    size.push(count);
  }
  const cells = [];
  for (let k = 0; k < W * W; k++) if (part[k] > 0) { const [px, pz] = at(k); cells.push({ x: px, z: pz, size: size[part[k]] }); }
  return cells;
}
// Of some cells those that belong to the open floor, not to a pocket.
const open = (cells) => { const most = Math.max(0, ...cells.map((c) => c.size)); return cells.filter((c) => c.size * 3 >= most); };

// Where somebody stands to open, use or reach a box: the middle of the cell nearest to `from` that takes
// a body, at most 0.9 m from its edge, with no wall in between. Null when there is none. A way that leads
// to the thing itself ends nowhere, and the search looks at everything it may before it says so.
export function besideOf(world, box, from, y = box.ground ? undefined : box.y) {
  const n = Math.ceil((Math.hypot(box.hw, box.hd) + 1) / V) + 2, far = (c) => Math.hypot(c.x - from.x, c.z - from.z);
  const list = open(room(world, box.x, box.z, n, y).filter((c) => solidHit(box, c.x, c.z, 0.9) && !walled(world, box.x, box.z, c.x, c.z, y)));
  const best = list.reduce((m, c) => (!m || far(c) < far(m) ? c : m), null);
  return best && { x: best.x, z: best.z };
}

// The goal of a way: (x, z) itself, or, where a box keeps bodies out of its cell, the nearest cell that
// takes one, rather on the same side of the box. Somebody pressed against a fridge or standing on a crate is no more than that.
export function goalCell(world, x, z, y = undefined) {
  const S = world.solids;
  if (!S?.tooNear(cell(x), cell(z), y, 0.45)) return { x, z };
  // (looked up again and again for a crowd round one player: kept until something changes, two seconds at most)
  const stamp = `${S.version}:${world.structures.version}:${world.destroyed.size}:${Math.floor(world.time / 2)}`;
  if (S.goals?.stamp !== stamp) S.goals = { stamp, map: new Map() };
  const key = `${Math.round(x * 4)},${Math.round(z * 4)},${y === undefined ? '' : Math.round(y * 2)}`, known = S.goals.map.get(key);
  if (known) return known.x === undefined ? { x, z } : { x: known.x, z: known.z };
  const cost = (c) => Math.hypot(c.x - x, c.z - z) + (boxBetween(world, x, z, c.x, c.z, y) ? 5 : 0);
  const list = open(room(world, x, z, 6, y).filter((c) => Math.hypot(c.x - x, c.z - z) <= 2.6 && !walled(world, x, z, c.x, c.z, y)));
  let best = {}, least = Infinity;
  for (const c of list) { const d = cost(c); if (d < least) { least = d; best = c; } }
  S.goals.map.set(key, best);
  return best.x === undefined ? { x, z } : { x: best.x, z: best.z };
}

// Is there a box in the line that is not where it begins or ends?
function boxBetween(world, ax, az, bx, bz, y) {
  const S = world.solids, from = S.at(ax, az, 0, y), to = S.at(bx, bz, 0, y), n = Math.ceil(Math.hypot(bx - ax, bz - az) / 0.1);
  for (let i = 1; i < n; i++) { const b = S.at(ax + ((bx - ax) * i) / n, az + ((bz - az) * i) / n, 0, y); if (b && b !== from && b !== to) return b; }
  return null;
}

// Does a box stop a shot from `from` to `to`, both { x, y, z }? Bullets fly over what is lower. `skip`: boxes that do not count.
export function shotStopped(world, from, to, skip = []) {
  const n = Math.ceil(Math.hypot(to.x - from.x, to.z - from.z) / 0.15), S = world.solids;
  for (let i = 1; i < n; i++) {
    const t = i / n, x = from.x + (to.x - from.x) * t, y = from.y + (to.y - from.y) * t, b = S.within(x, from.z + (to.z - from.z) * t, y, y);
    if (b && y >= b.y && y <= b.y + b.h && !skip.includes(b)) return true;
  }
  return false;
}
