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
const OUT = 1, IN = 2, EDGE = 3; // what is known of a cell

export const slabKey = (ci, gx, gz) => `${gx},${ci.tVy + 1},${gz}`; // vkey of voxel.js, which imports this file

// Depth inside a stretch of a lane, and how far along it one is.
function along(r, [ax, az, bx, bz], x, z) {
  const dx = bx - ax, dz = bz - az, len = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len)), u = x - ax - dx * t, w = z - az - dz * t;
  return [r - Math.sqrt(u * u + w * w), t * Math.sqrt(len)];
}

// The outline of the slabs of a coverIndex: (x, z) => null far from any pavement, or in metres
//   s  how deep inside of the slab      a  how deep inside of the asphalt (the kerb lies at 0 to -KERB)
//   e  how deep inside from the edge to the grass; large where there is no edging stone (paths, squares)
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
      if (st.rect) rects.push({ n, kind: st.kind, r: st.rect }); else lanes.push({ kind: st.kind, r: st.r, e, at: at || 0 });
    }
    rects.sort((p, q) => p.n - q.n);
    buckets.set(k, { lanes, rects, cells: new Uint8Array(SIDE * SIDE) });
  }
  const bucketAt = (x, z) => buckets.get(Math.floor(x / BUCKET) * 131071 + Math.floor(z / BUCKET));
  const depth = (b, x, z) => {
    let walk = FAR, road = FAR, a = FAR, u = 0, v = 0, bare = false;
    for (const l of b.lanes) {
      const [d, t] = along(l.r, l.e, x, z);
      if (l.kind === 'paving') { if (d > walk) { walk = d; v = l.at + t; } continue; }
      if (d > road) road = d;
      if (l.kind === 'asphalt' && d > a) { a = d; u = l.at + t; }
    }
    let s = Math.min(walk, -road), e = walk;
    for (const { kind, r: [x0, z0, x1, z1] } of b.rects) {
      const r = Math.min(x - x0, x1 - x, z - z0, z1 - z);
      if (r < -1) continue;
      if (kind === 'paving') { s = Math.max(s, r); a = Math.min(a, -r); e = Math.max(e, r); bare ||= r > -0.01; continue; }
      s = Math.min(s, -r);
      if (kind !== 'asphalt') a = Math.min(a, -r);
      else if (r > a) { a = r; u = Math.min(Math.abs(x - x0), Math.abs(x1 - x)) < Math.min(Math.abs(z - z0), Math.abs(z1 - z)) ? z : x; }
    }
    return { s, a, e: bare ? -FAR : e, u, v };
  };
  const field = (x, z) => { const b = bucketAt(x, z); return b ? depth(b, x, z) : null; };
  // Is the point on the outline of a slab? No depth changes faster than one moves, so the middle of a cell
  // answers for most of them, once. A paved block lies inside with its edge, any other does not.
  field.covers = (x, z, paved) => {
    const b = bucketAt(x, z);
    if (!b) return false;
    const gx = Math.floor(x / V), gz = Math.floor(z / V), i = (gz - Math.floor(gz / SIDE) * SIDE) * SIDE + gx - Math.floor(gx / SIDE) * SIDE;
    let c = b.cells[i];
    if (!c) { const { s } = depth(b, (gx + 0.5) * V, (gz + 0.5) * V); c = b.cells[i] = s > HALF ? IN : s < -HALF ? OUT : EDGE; }
    if (c !== EDGE) return c === IN;
    return depth(b, x, z).s > (paved ? -1e-9 : 1e-9);
  };
  return field;
}

// The field of a world, null where nothing is paved.
export const slabsOf = (paint, lanes) => ((paint || []).some((r) => r[4] === 'paving') || (lanes || []).some((l) => l.walk) ? slabField(coverIndex(paint, lanes)) : null);

// Does a slab lie on this block: the thing one digs up? `ci` is its columnInfo.
export const slabIn = (vctx, ci, gx, gz) => ci.cover === 'paving' && !ci.b && !vctx.destroyed.has(`${gx},${ci.tVy},${gz}`) && !vctx.destroyed.has(slabKey(ci, gx, gz));

// How much higher the ground is at a point, 0 or SLAB. Ask only for the top of the ground voxel.
export function slabTop(vctx, ci, x, z) {
  if (!vctx.slabs || ci.b) return 0;
  const paved = ci.cover === 'paving';
  if (!vctx.slabs.covers(x, z, paved)) return 0;
  const gx = Math.floor(x / V), gz = Math.floor(z / V);
  return (paved ? slabIn(vctx, ci, gx, gz) : !vctx.destroyed.has(`${gx},${ci.tVy},${gz}`)) ? SLAB : 0;
}

// Rows of a body are counted from the top of the block, or whoever stands on a slab would reach into one row
// more: the height of the feet without the slab under them. Blocks end at multiples of V, only slabs do not.
export const offSlab = (y) => (Math.abs(y - Math.floor(y / V) * V - SLAB) < 1e-6 ? y - SLAB : y);
