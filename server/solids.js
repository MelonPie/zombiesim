// Ways round, to and past the solid boxes of a world (shared/solids.js), for everybody who walks or shoots.
import { solidHit, Solids } from '../shared/solids.js';
import { V, groundSupportY } from '../shared/voxel.js';
import { bodyOpenAt } from './combat.js';
import { besideSitter } from './seats.js';

export { Solids };
const cell = (v) => (Math.floor(v / V) + 0.5) * V;
// Looked at half a metre above the floor: below the windows, over a step.
const walled = (world, ax, az, bx, bz, y) => { const up = (y ?? groundSupportY(world.vctx, ax, az)) + 0.5; return world.losBlocked(ax, up, az, bx, up, bz); };

// A lane between two boxes as wide as a body may run between two rows of cells (two shelves facing each
// other in a supermarket): the point in the cell of (x, z) where a body fits all the same, or null. Only
// where the next cell is no better, or every way would lead right along the corners of things.
const ASIDE = [[1, 0], [-1, 0], [0, 1], [0, -1]];
export function squeeze(world, x, z, y, body = world) {
  const fits = (px, pz) => bodyOpenAt(body, px, pz, false, y);
  for (const [i, k] of ASIDE) {
    const px = x + i * 0.2, pz = z + k * 0.2;
    if (fits(px, pz) && fits(px + k * V, pz + i * V) && fits(px - k * V, pz - i * V) && (world.solids.tooNear(x + i * V, z + k * V, y, 0.45) || !fits(x + i * V, z + k * V))) return { x: px, z: pz };
  }
  return null;
}

// The cells round (x, z), n in each direction, that take a body, and how many hang together with each: the
// gap between a crate and the corner behind it is free as well, and nobody gets into it.
function room(world, x, z, n, y, tight = false) {
  const cx = cell(x), cz = cell(z), W = 2 * n + 1, part = new Int16Array(W * W), size = [0];
  const at = (k) => [cx + (((k / W) | 0) - n) * V, cz + ((k % W) - n) * V];
  const lanes = new Map(); // cell -> where in it a body fits
  for (let k = 0; k < W * W; k++) {
    const [px, pz] = at(k), near = !tight && world.solids.tooNear(px, pz, y, 0.45);
    if (!near && bodyOpenAt(world, px, pz, false, y)) continue;
    const lane = near && !world.solids.at(px, pz, 0, y) && squeeze(world, px, pz, y);
    if (lane) lanes.set(k, lane); else part[k] = -1;
  }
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
  for (let k = 0; k < W * W; k++) if (part[k] > 0) { const [px, pz] = at(k); cells.push({ x: px, z: pz, ...lanes.get(k), size: size[part[k]] }); }
  return cells;
}
// Of some cells those that belong to the open floor, not to a pocket.
const open = (cells) => { const most = Math.max(0, ...cells.map((c) => c.size)); return cells.filter((c) => c.size * 3 >= most); };

// The nearest of them to (x, z), a metre away at most in each direction, of those that `ok`.
// `tight`: also right at a box, where no way leads.
export function nearestOpen(world, x, z, ok = () => true, tight = false) {
  const list = open(room(world, x, z, 4, undefined, tight).filter(ok)).filter((c) => Math.abs(c.x - cell(x)) < 1.25 && Math.abs(c.z - cell(z)) < 1.25), far = (c) => Math.hypot(c.x - x, c.z - z);
  return list.reduce((m, c) => (!m || far(c) < far(m) ? c : m), null);
}

// Where somebody stands to open, use or reach a box: the middle of a cell that takes a body, close to
// it and rather on the side of `from`, at most 0.9 m from its edge, with no wall in between. Null when there is none. A way that leads
// to the thing itself ends nowhere, and the search looks at everything it may before it says so.
export function besideOf(world, box, from, y = box.ground ? undefined : box.y) {
  const n = Math.ceil((Math.hypot(box.hw, box.hd) + 1) / V) + 2, away = (c) => Math.hypot(c.x - box.x, c.z - box.z), far = (c) => Math.hypot(c.x - from.x, c.z - from.z) * 0.4 + away(c);
  const list = open(room(world, box.x, box.z, n, y).filter((c) => solidHit(box, c.x, c.z, 0.9) && away(c) <= 1.75 && !walled(world, box.x, box.z, c.x, c.z, y)));
  const best = list.reduce((m, c) => (!m || far(c) < far(m) ? c : m), null);
  return best && { x: best.x, z: best.z };
}

// The goal of a way: (x, z) itself, or, where a box keeps bodies out of its cell, the nearest cell that
// takes one, rather on the same side of the box. Somebody pressed against a fridge or standing on a crate is no more than that.
export function goalCell(world, x, z, y = undefined) {
  const S = world.solids, sits = world.sitters?.size && besideSitter(world, x, z);
  if (sits) return { x: sits.x, z: sits.z };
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
