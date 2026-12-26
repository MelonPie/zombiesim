// The smooth surface of the ground (#49): a value at the middle of every block, positive in the ground, negative in
// the air, and the surface where it is zero. Nothing of it is saved or sent: it follows from terrainHeight and from
// what exists anyway, `destroyed` (gone) and the health of damaged blocks (how full they are).
// Blocks go on deciding what is solid, what fits and where paths lead. This only says how high one stands on
// them, where a blow meets the ground, and what it looks like.
//
// Server and browser have to agree to the last digit: only + - * / and Math.sqrt, floor, min, max, abs, and the
// health as it is sent, a fraction with three digits.

import { VOXEL as V } from './constants.js';
import { terrainHeight } from './terrain.js';
import { durabilityOf } from './blocks.js';
import { voxelMaterialAt } from './voxel.js'; // (which imports this file: only used inside of functions)

export const GONE = -0.25; // the value of a block that was dug out
const FAR = 0.5;           // values go no further than that from zero
export const LIFT = 0.25;  // the surface lies that much over terrainHeight: then its sign is "is there a block"
const TILE = 16;           // columns to a side of a kept square of heights
const colKey = (gx, gz) => gx * 131071 + gz;
const valueKey = (gx, gy, gz) => colKey(gx, gz) * 256 + gy + 64;
const clamp = (v) => (v < -FAR ? -FAR : v > FAR ? FAR : v);

// terrainHeight at the middle of a column, worked out once. Without LIFT: added before keeping it, the rounding
// would move a block here and there.
export function rawHeight(vctx, gx, gz) {
  const S = vctx.smooth, tx = Math.floor(gx / TILE), tz = Math.floor(gz / TILE);
  let t = S.last;
  if (S.lastX !== tx || S.lastZ !== tz) {
    const k = colKey(tx, tz);
    t = S.heights.get(k);
    if (!t) S.heights.set(k, (t = new Float64Array(TILE * TILE).fill(NaN)));
    S.last = t; S.lastX = tx; S.lastZ = tz;
  }
  const i = (gx - tx * TILE) * TILE + gz - tz * TILE, h = t[i];
  return h === h ? h : (t[i] = terrainHeight((gx + 0.5) * V, (gz + 0.5) * V, vctx.seed, vctx.terrain));
}

// Which columns have a gone or damaged block, kept by the very Set and Map everybody changes: they get methods of
// their own here, so nobody who changes them has to know. The key of a slab (slabs.js) is no block.
export function makeSmooth(vctx, hp) {
  const S = (vctx.smooth = { version: 0, off: false, heights: new Map(), last: null, lastX: NaN, lastZ: NaN, own: new Map(), near: new Map(), values: new Map() }); // own: column -> its rows; near: how many in the 3 x 3 columns
  const bump = (m, k, by) => { const n = (m.get(k) || 0) + by; if (n) m.set(k, n); else m.delete(k); };
  const row = (k, gy, by) => { const l = S.own.get(k); if (by > 0) { if (l) l.push(gy); else S.own.set(k, [gy]); } else if (l.length > 1) l.splice(l.indexOf(gy), 1); else S.own.delete(k); };
  const note = (key, by) => {
    S.version++;
    const a = key.indexOf(','), b = key.indexOf(',', a + 1), gx = +key.slice(0, a), gy = +key.slice(a + 1, b), gz = +key.slice(b + 1);
    S.values.delete(valueKey(gx, gy, gz));
    if (gy > Math.floor(rawHeight(vctx, gx, gz) / V)) return;
    row(colKey(gx, gz), gy, by);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) bump(S.near, colKey(gx + i, gz + j), by);
  };
  const { destroyed, health } = vctx, set = Set.prototype, map = Map.prototype;
  const own = (o, methods) => { for (const [name, value] of Object.entries(methods)) Object.defineProperty(o, name, { value, configurable: true, writable: true, enumerable: false }); };
  own(destroyed, {
    add(k) { if (!set.has.call(this, k)) { set.add.call(this, k); note(k, 1); } return this; },
    delete(k) { const had = set.delete.call(this, k); if (had) note(k, -1); return had; },
    clear() { for (const k of this) note(k, -1); set.clear.call(this); },
  });
  own(health, {
    set(k, v) { const old = map.get.call(this, k); map.set.call(this, k, v); if (old === undefined) note(k, 1); else if (old !== v) { S.version++; S.values.delete(valueKey(...k.split(',').map(Number))); } return this; },
    delete(k) { const had = map.delete.call(this, k); if (had) note(k, -1); return had; },
    clear() { for (const k of this.keys()) note(k, -1); map.clear.call(this); },
  });
  for (const k of destroyed) note(k, 1);
  for (const k of health.keys()) note(k, 1);
  // How full a damaged block is, as the browser knows it; undefined for a whole one.
  vctx.worn = (key, gx, gy, gz) => {
    const v = health.get(key);
    if (v === undefined) return undefined;
    return Math.min(1, hp ? +(v / durabilityOf(voxelMaterialAt(vctx, gx, gy, gz) || 'wood')).toFixed(3) : v);
  };
}

// Is a block of this column, or of one of the eight around it, gone or damaged?
export const touchedAt = (vctx, gx, gz) => !vctx.smooth.off && vctx.smooth.near.has(colKey(gx, gz));

// The value at the middle of a block. Columns of a building answer as if there were no house: the ground runs on to
// the wall and is cut off there.
export function valueAt(vctx, gx, gy, gz) {
  const d = clamp(rawHeight(vctx, gx, gz) + LIFT - (gy + 0.5) * V);
  if (d < 0 || !vctx.smooth.own.has(colKey(gx, gz))) return d; // the air never asks: the cell over the ground is the key of its slab
  const at = valueKey(gx, gy, gz), kept = vctx.smooth.values.get(at); // kept until this block is dug at again
  if (kept !== undefined) return kept;
  const k = `${gx},${gy},${gz}`, f = vctx.destroyed.has(k) ? 0 : vctx.worn(k, gx, gy, gz), v = f === undefined ? d : GONE + (d - GONE) * f;
  vctx.smooth.values.set(at, v);
  return v;
}

// The lowest row dug at in one of the 3 x 3 columns, Infinity without any.
export function lowestNear(vctx, gx, gz) {
  let low = Infinity;
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const gy of vctx.smooth.own.get(colKey(gx + i, gz + j)) || []) if (gy < low) low = gy;
  return low;
}
export const lowestRow = (vctx, gx, gz) => Math.min(...(vctx.smooth.own.get(colKey(gx, gz)) || [Infinity]));
export const ownTouched = (vctx, gx, gz) => !vctx.smooth.off && vctx.smooth.own.has(colKey(gx, gz));

// The untouched surface at a point.
export function openHeight(vctx, x, z) {
  const u = x / V - 0.5, w = z / V - 0.5, i = Math.floor(u), j = Math.floor(w), a = u - i, b = w - j;
  const p = rawHeight(vctx, i, j), q = rawHeight(vctx, i + 1, j), r = rawHeight(vctx, i, j + 1), s = rawHeight(vctx, i + 1, j + 1);
  return (p * (1 - a) + q * a) * (1 - b) + (r * (1 - a) + s * a) * b + LIFT;
}

// The columns whose middles lie round a point, with their share in it; null where all of them are as they were made.
function round(vctx, x, z) {
  const S = vctx.smooth, u = x / V - 0.5, w = z / V - 0.5, i = Math.floor(u), j = Math.floor(w);
  if (S.off || !S.near.has(colKey(i, j))) return null; // (its square holds the other three)
  const a = u - i, b = w - j, out = [[i, j, (1 - a) * (1 - b)], [i + 1, j, a * (1 - b)], [i, j + 1, (1 - a) * b], [i + 1, j + 1, a * b]].filter((c) => c[2] > 0);
  return out.some((c) => S.own.has(colKey(c[0], c[1]))) ? out : null;
}
const inColumns = (vctx, cols, y) => {
  const t = y / V - 0.5, k = Math.floor(t), c = t - k;
  let v = 0;
  for (const [i, j, share] of cols) v += (valueAt(vctx, i, k, j) * (1 - c) + (c ? valueAt(vctx, i, k + 1, j) * c : 0)) * share;
  return v;
};

// The untouched surface of a landscape nobody has a context of yet (cars.js).
export function surfaceOf(x, z, seed, terrain) {
  const u = x / V - 0.5, w = z / V - 0.5, i = Math.floor(u), j = Math.floor(w), a = u - i, b = w - j, h = (p, q) => terrainHeight((p + 0.5) * V, (q + 0.5) * V, seed, terrain);
  return (h(i, j) * (1 - a) + h(i + 1, j) * a) * (1 - b) + (h(i, j + 1) * (1 - a) + h(i + 1, j + 1) * a) * b + LIFT;
}

// The surface of the ground over a block whose top is at `block`: where the field crosses zero nearest to it, but only
// so far away. `most`: how far up. Asked by itself the field is ground at every height near the wall of a narrow
// hole, and would lift a body out through the earth.
export function surfaceOver(vctx, x, z, block, most) {
  const cols = round(vctx, x, z);
  if (!cols) return openHeight(vctx, x, z);
  if (most >= V / 2) { // mostly it lies between the middles of the two blocks there, and then none is nearer
    const v = inColumns(vctx, cols, block - V / 2), u = inColumns(vctx, cols, block + V / 2);
    if (v > 0 && u <= 0) return block - V / 2 + V * (v / (v - u));
  }
  const lo = block - V, hi = block + most;
  let best = NaN, y0 = lo, v0 = inColumns(vctx, cols, lo);
  const first = v0;
  for (let k = 1; y0 < hi; k++) { // straight lines between the middles of the blocks
    const y1 = Math.min(hi, lo + (k - 0.5) * V), v1 = inColumns(vctx, cols, y1);
    if (v0 > 0 && v1 <= 0) { const y = y0 + (y1 - y0) * (v0 / (v0 - v1)); if (!(Math.abs(best - block) <= Math.abs(y - block))) best = y; }
    y0 = y1; v0 = v1;
  }
  return best === best ? best : v0 > 0 || (first <= 0 && inColumns(vctx, cols, block) > 0) ? hi : lo;
}

// The underside of the ground over a hole whose lowest block over it begins at `block`: the other way round.
export function surfaceUnder(vctx, x, z, block) {
  const cols = round(vctx, x, z);
  if (!cols) return block;
  const lo = block - V / 2, at = (k) => lo + k * V, v = [0, 1, 2].map((k) => inColumns(vctx, cols, at(k)));
  let best = NaN;
  for (let k = 1; k < 3; k++) if (v[k - 1] <= 0 && v[k] > 0) { const y = at(k - 1) + V * (v[k - 1] / (v[k - 1] - v[k])); if (!(Math.abs(best - block) <= Math.abs(y - block))) best = y; }
  return best === best ? Math.min(best, block + V) : v[0] > 0 ? lo : block + V;
}

// The field at any point, > 0 in the ground.
export function fieldAt(vctx, x, y, z) {
  const cols = round(vctx, x, z);
  return cols ? inColumns(vctx, cols, y) : clamp(openHeight(vctx, x, z) - y);
}
