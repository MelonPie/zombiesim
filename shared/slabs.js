// Pavements (#45): a slab of 10 cm lies on every paved block, which is earth itself. It ends at the true line
// of the road (covers.js) and not at the edge of the blocks, so a block of the road beside it may carry a
// sliver of it. Server and browser both ask here: only + - * / and Math.sqrt.
//
// A slab that was dug up is the key of the empty cell over its block in `destroyed`, a damaged one has its hp
// under the same key in `voxHealth`. That cell is no block: `solidVoxel` never answers for it.

import { VOXEL as V } from './constants.js';
import { coverIndex } from './covers.js';

export const SLAB = 0.1; // how high
export const KERB = 0.15, STONE = 0.5; // a kerb stone, across and along the road
export const EDGING = 0.07; // the stone towards the grass

const BUCKET = 8, SIDE = BUCKET / V; // metres as in covers.js, and cells
const HALF = 0.3536; // from the middle of a cell to its corners
const FAR = -9;
export const OUT = 1, EDGE = 2, IN = 3, PLAIN = 4; // a cell: outside, on the outline, inside, so far inside that no stone reaches it

export const slabKey = (ci, gx, gz) => `${gx},${ci.tVy + 1},${gz}`; // vkey of voxel.js, which imports this file

// The outline of the slabs of a coverIndex: (x, z) => null far from any pavement, or in metres
//   s  how deep inside of the slab      a  how deep inside of the asphalt (the kerb lies at 0 to -KERB)
//   e  how deep inside from the edge to the grass
//   bare  on a path or a square, which has no edging stone
//   u  place along the kerb             v  place along the edging
// The order of the strokes is that of covers.js. Depths beyond a metre are only "far".
export function slabField(index) {
  const buckets = new Map();
  for (const [k, items] of index.buckets) {
    if (!items.some(({ n }) => index.strokes[n].kind === 'paving')) continue;
    const lanes = [], rects = [];
    for (const { n, e, at } of items) {
      const st = index.strokes[n];
      if (st.mark) continue;
      if (st.rect) { rects.push({ n, kind: st.kind, r: st.rect }); continue; }
      const dx = e[2] - e[0], dz = e[3] - e[1], len = dx * dx + dz * dz || 1;
      lanes.push({ kind: st.kind, r: st.r, ax: e[0], az: e[1], dx, dz, len, long: Math.sqrt(len), at: at || 0 });
    }
    rects.sort((p, q) => p.n - q.n);
    buckets.set(k, { lanes, rects, cells: new Uint8Array(SIDE * SIDE), bent: new Uint8Array(SIDE * SIDE) });
  }
  const bucketAt = (x, z) => buckets.get(Math.floor(x / BUCKET) * 131071 + Math.floor(z / BUCKET));
  const depth = (b, x, z) => {
    let walk = FAR, road = FAR, a = FAR, u = 0, v = 0, bare = false;
    for (const l of b.lanes) {
      const p = x - l.ax, q = z - l.az, k = Math.max(0, Math.min(1, (p * l.dx + q * l.dz) / l.len)), i = p - l.dx * k, j = q - l.dz * k;
      const d = l.r - Math.sqrt(i * i + j * j), t = k * l.long; // how deep inside, how far along
      if (l.kind === 'paving') { if (d > walk) { walk = d; v = l.at + t; } continue; }
      if (d > road) road = d;
      if (l.kind === 'asphalt' && d > a) { a = d; u = l.at + t; }
    }
    let s = Math.min(walk, -road), e = walk;
    for (const { kind, r: [x0, z0, x1, z1] } of b.rects) {
      const r = Math.min(x - x0, x1 - x, z - z0, z1 - z);
      if (r < -1) continue;
      if (kind === 'paving') { s = Math.max(s, r); a = Math.min(a, -r); bare ||= r > -1e-6; continue; }
      s = Math.min(s, -r);
      if (kind !== 'asphalt') a = Math.min(a, -r);
      else if (r > a) { a = r; u = Math.min(Math.abs(x - x0), Math.abs(x1 - x)) < Math.min(Math.abs(z - z0), Math.abs(z1 - z)) ? z : x; }
    }
    return { s, a, e, u, v, bare };
  };
  const field = (x, z) => { const b = bucketAt(x, z); return b ? depth(b, x, z) : null; };
  // No depth changes faster than one moves, so the middle of a cell answers for most of them, once.
  field.cell = (gx, gz) => {
    const bx = Math.floor(gx / SIDE), bz = Math.floor(gz / SIDE), b = buckets.get(bx * 131071 + bz);
    if (!b) return OUT;
    const i = (gz - bz * SIDE) * SIDE + gx - bx * SIDE;
    if (b.cells[i]) return b.cells[i];
    const { s } = depth(b, (gx + 0.5) * V, (gz + 0.5) * V);
    return (b.cells[i] = s > HALF + KERB ? PLAIN : s > HALF ? IN : s < -HALF ? OUT : EDGE);
  };
  // Is the outline more than a straight line in this cell? Then the middle is not what lies between the corners.
  // (All depths are distances, or the largest or smallest of some.)
  field.bent = (gx, gz) => {
    const bx = Math.floor(gx / SIDE), bz = Math.floor(gz / SIDE), b = buckets.get(bx * 131071 + bz);
    if (!b) return false;
    const i = (gz - bz * SIDE) * SIDE + gx - bx * SIDE;
    if (!b.bent[i]) {
      const m = depth(b, (gx + 0.5) * V, (gz + 0.5) * V), c = [0, 1, 2, 3].map((k) => field((gx + (k & 1)) * V, (gz + (k >> 1)) * V) || m);
      const off = (k, by) => Math.abs(c[0][k] + c[1][k] + c[2][k] + c[3][k] - 4 * m[k]) > by || Math.abs(c[0][k] + c[3][k] - c[1][k] - c[2][k]) > by;
      // far from the road, or from the grass, it does not matter how those run
      const near = (k, to) => c.some((q) => q[k] > -to && q[k] < to);
      b.bent[i] = 1 + (off('s', 1e-3) || (near('a', 0.7) && (off('a', 1e-3) || off('u', 1e-2))) || (near('e', 0.7) && (off('e', 1e-3) || off('v', 1e-2) || c.some((q) => q.bare !== m.bare))));
    }
    return b.bent[i] === 2;
  };
  // Does a slab reach over the point? The block a paved cell ends with counts as inside, that of any other not.
  field.covers = (x, z, paved) => {
    const c = field.cell(Math.floor(x / V), Math.floor(z / V));
    return c === EDGE ? field(x, z).s > (paved ? -1e-9 : 1e-9) : c !== OUT;
  };
  return field;
}

// The field of a world, null where nothing is paved.
export const slabsOf = (paint, lanes) => ((paint || []).some((r) => r[4] === 'paving') || (lanes || []).some((l) => l.walk) ? slabField(coverIndex(paint, lanes)) : null);

// Does a slab lie on this block: the thing one digs up? `ci` is its columnInfo.
export const slabIn = (vctx, ci, gx, gz) => ci.cover === 'paving' && !ci.b && !vctx.destroyed.has(`${gx},${ci.tVy},${gz}`) && !vctx.destroyed.has(slabKey(ci, gx, gz));

// Does this block carry what lies of a slab over it? One of the road beside a pavement has a sliver, which goes with it.
export const carries = (vctx, ci, gx, gz) => (ci.cover === 'paving' ? slabIn(vctx, ci, gx, gz) : !ci.b && !vctx.destroyed.has(`${gx},${ci.tVy},${gz}`));

// How much higher the ground is at a point, 0 or SLAB. Ask only for the top of the ground voxel.
export function slabTop(vctx, ci, x, z) {
  if (!vctx.slabs || ci.b) return 0;
  if (!vctx.slabs.covers(x, z, ci.cover === 'paving')) return 0;
  return carries(vctx, ci, Math.floor(x / V), Math.floor(z / V)) ? SLAB : 0;
}

// Rows of a body are counted from the top of the block, or whoever stands on a slab would reach into one row
// more: the height of the feet without the slab under them. Blocks end at multiples of V, only slabs do not.
export const offSlab = (y) => (Math.abs(y - Math.floor(y / V) * V - SLAB) < 1e-6 ? y - SLAB : y);
