// The picture of the smooth ground (#49), for one chunk. Where nobody dug, a cell is two triangles whose corners lie on
// the surface. Where a block is gone or damaged near by, marching cubes with an edge of 25 cm run over the
// field of shared/smooth.js: their grid holds the middles and the borders of the blocks, so on the border to an
// untouched cell both have the same outline, and a triangle never reaches from one column into another.
// The ground ends where a building begins; where that is open there (a hatch, a floor or wall that is gone), the
// opening is closed by the piece of that plane that lies in the ground.

import { edgeTable, triTable } from 'three/examples/jsm/objects/MarchingCubes.js';
import { V, vkey, columnMaterialAt, isGround } from '@shared/voxel.js';
import { groundMaterial } from '@shared/blocks.js';
import { slabIn, OUT, EDGE } from '@shared/slabs.js';
import { LIFT, rawHeight, valueAt, touchedAt, ownTouched, lowestRow, lowestNear } from '@shared/smooth.js';
import { layerOf } from './tiles.js';

// What lies on a face: `lay` the bottom layer and up to two over it (-1: none), `over` how deep those are at
// the corners, `mark` a road marking (shared/covers.js, whose cell this is). Only the open ground follows the
// true lines. Everything else, a hole in the road too, shows the material of its block. `crisp`: nothing frays,
// there is a kerb. `wet`: the column lies in the bed of a pond or lake, where no grass grows and earth is `mud`.
const NONE = [];
const plain = {}; // material -> its answer, the same object for every face
const only = (m) => (plain[m] ||= { lay: [layerOf(m), -1, -1], over: NONE, mark: null });
export function faceLayers(ci, m, gy, normalY, cell, wet = false) {
  const own = wet && m === 'earth' ? 'mud' : m;
  if (normalY !== 1 || (ci.b && !ci.b.vox.buried)) return only(own);
  if (gy !== ci.tVy || m !== groundMaterial(ci.cover)) return only(m === 'earth' && !ci.cover && !wet && gy >= ci.tVy - 1 ? 'grass' : own); // grass is not only skin deep
  const { base, over, mark, crisp } = cell;
  if (!over.length && !mark) return only(base);
  return { lay: [layerOf(base), over[0] ? layerOf(over[0].kind) : -1, over[1] ? layerOf(over[1].kind) : -1], over, mark, crisp };
}

// The ground under the pavements (slabs.js). `covers` leaves them out, or a flat picture of paving would lie
// beside the slabs. Where the road meets one its edge is crisp, as against paving; where a slab was dug up
// the block is bare earth, but for the part of it that is road.
const EARTH = { base: 'earth', over: NONE, mark: null };
export function underSlab(vctx, ci, gx, gz, cell) {
  const F = vctx.slabs, kind = F && !ci.b ? F.cell(gx, gz) : OUT;
  if (kind === OUT) return cell;
  const gone = ci.cover === 'paving' && !slabIn(vctx, ci, gx, gz);
  if (!gone && !cell.over.length) return cell;
  // what a slab reaches over, or would without the road
  const at = kind === EDGE ? [0, 1, 2, 3].map((i) => F((gx + (i & 1)) * V, (gz + (i >> 1)) * V)) : [];
  if (gone && at.every((q) => q && q.s > -1e-6)) return EARTH;
  if (gone) return { base: 'earth', over: cell.over, mark: cell.mark, crisp: true };
  return at.length && at.every((q) => q && (q.bare || q.e > 0)) ? { ...cell, base: 'paving', crisp: true } : cell;
}

const H = V / 2;          // the grid
const BEND = 0.01;        // m a point may lie off the straight line between its neighbours before it is drawn
export const FLOOR = 0.35; // how much a face has to look up to show what covers the ground

// The two corners of every edge of a cube, by three's order of the bits; low before high, so that two cubes find the
// very same point.
const CORNERS = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]];
const EDGES = [[0, 1], [1, 3], [2, 3], [0, 2], [4, 5], [5, 7], [6, 7], [4, 6], [0, 4], [1, 5], [3, 7], [2, 6]];

// The value of something given at the corners (0,0) (1,0) (0,1) (1,1) of a cell, over the two triangles it is cut into.
function within(d, across, u, w) {
  if ((u === 0 || u === 1) && (w === 0 || w === 1)) return d[u + 2 * w];
  if (across) return u + w <= 1 ? d[0] + (d[1] - d[0]) * u + (d[2] - d[0]) * w : d[3] + (d[2] - d[3]) * (1 - u) + (d[1] - d[3]) * (1 - w);
  return w >= u ? d[0] + (d[3] - d[2]) * u + (d[2] - d[0]) * w : d[0] + (d[1] - d[0]) * u + (d[3] - d[1]) * w;
}

// colAt(gx, gz): the columnInfo of the n x n cells from (gx0, gz0) and of one more all round.
//   covers(dx, dz)  what lies on a cell (shared/covers.js)
//   cut(ci, gy)     is this voxel left out, to look into a house?
//   hidden(dx, dz)  nobody sees the top of this cell
//   bed(x, z)       metres inside the bed of a pond or lake (bedOf in shared/covers.js)
// Returns { p, n, lay, i, borders }: positions, normals (four bytes), the layers per corner, triangles, and of the few
// corners that have any [corner, depth in the two upper layers, across, along, half width and length of a marking].
export function buildGround(vctx, colAt, gx0, gz0, n, { covers, cut = null, hidden = null, bed = null }) {
  const out = { p: [], n: [], lay: [], i: [], borders: [] }, { p: P, n: Nn, lay: Lay, i: I, borders } = out;
  const D = n + 2, raw = new Float64Array(D * D), own = new Uint8Array(D * D), near = new Uint8Array(D * D);
  const any = vctx.smooth.near.size > 0 && !vctx.smooth.off;
  for (let j = 0, at = 0; j < D; j++) for (let i = 0; i < D; i++, at++) {
    const gx = gx0 - 1 + i, gz = gz0 - 1 + j;
    raw[at] = rawHeight(vctx, gx, gz);
    if (any) { own[at] = ownTouched(vctx, gx, gz) ? 1 : 0; near[at] = touchedAt(vctx, gx, gz) ? 1 : 0; }
  }
  // the untouched surface on the grid, (i, j) counted in halves of a cell from the corner of the chunk, from -1 on
  const W = 2 * n + 3, open = new Float64Array(W * W);
  for (let j = -1; j < W - 1; j++) for (let i = -1; i < W - 1; i++) {
    const a = (i + 1) >> 1, c = i & 1 ? a : a + 1, b = (j + 1) >> 1, e = j & 1 ? b : b + 1; // columns either side, as places in `raw`
    open[(j + 1) * W + i + 1] = (raw[b * D + a] + raw[b * D + c] + (raw[e * D + a] + raw[e * D + c])) / 4 + LIFT;
  }
  const Y = (i, j) => open[(j + 1) * W + i + 1], X = (i) => (gx0 * 2 + i) * H, Z = (j) => (gz0 * 2 + j) * H;
  // the field on the grid, `k` in halves of a block from 0 up. Where nobody dug in the columns round it simply how
  // deep one is: no limit, or on a steep slope the seam to an untouched cell would gape.
  // Every block and every point is worked out once, when it is first asked for.
  let low = 0, high = 0;
  if (any) {
    low = Infinity;
    for (let at = 0; at < D * D; at++) if (own[at]) low = Math.min(low, lowestRow(vctx, gx0 - 1 + (at % D), gz0 - 1 + Math.floor(at / D)));
    for (let at = 0; at < W * W; at++) { const r = Math.floor(open[at] / V); if (r + 3 > high || !at) high = r + 3; if (r < low) low = r; }
    low -= 4;
  }
  const rows = Math.max(0, high - low + 1), blocks = new Float64Array(low === Infinity ? 0 : D * D * rows).fill(NaN), points = new Float64Array(blocks.length ? W * W * rows * 2 : 0).fill(NaN);
  const block = (at, gy) => {
    if (gy < low || gy > high) return valueAt(vctx, gx0 - 1 + (at % D), gy, gz0 - 1 + Math.floor(at / D));
    const k = at * rows + gy - low, v = blocks[k];
    return v === v ? v : (blocks[k] = valueAt(vctx, gx0 - 1 + (at % D), gy, gz0 - 1 + Math.floor(at / D)));
  };
  const column = (at, k) => (k & 1 ? block(at, (k - 1) / 2) : (block(at, k / 2 - 1) + block(at, k / 2)) / 2);
  const S = (i, j, k) => {
    const at = (j + 1) * W + i + 1, keep = k >= low * 2 && k < high * 2 + 2, key = at * rows * 2 + k - low * 2;
    if (keep) { const kept = points[key]; if (kept === kept) return kept; }
    const a = (i + 1) >> 1, c = i & 1 ? a : a + 1, b = ((j + 1) >> 1) * D, e = j & 1 ? b : b + D;
    const v = !own[b + a] && !own[b + c] && !own[e + a] && !own[e + c] ? open[at] - k * H : (column(b + a, k) + column(b + c, k) + (column(e + a, k) + column(e + c, k))) / 4;
    if (keep) points[key] = v;
    return v;
  };
  const push = (x, y, z, nx, ny, nz, lay) => {
    const l = 127 / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1);
    P.push(x, y, z); Nn.push(Math.round(nx * l), Math.round(ny * l), Math.round(nz * l), 0);
    Lay.push(lay.lay[0], lay.lay[1], lay.lay[2], lay.crisp ? 1 : 0);
    return P.length / 3 - 1;
  };
  const deeper = (over) => { const d = over.length ? over[over.length - 1].d : null; return d ? d[1] + d[2] > d[0] + d[3] : null; };
  const border = (at, { over, mark }, across, u, w) => {
    if (!over.length && !mark) return;
    const e = [at, over[0] ? within(over[0].d, across, u, w) : -9, over[1] ? within(over[1].d, across, u, w) : -9];
    if (mark) e.push(within(mark.across, across, u, w), within(mark.along, across, u, w), mark.halfW, mark.halfLen);
    borders.push(e);
  };
  const cis = new Array(D * D);
  const ciAt = (dx, dz) => (cis[(dz + 1) * D + dx + 1] ||= colAt(gx0 + dx, gz0 + dz));
  const may = (ci, dx, gy, dz) => isGround(ci, gx0 + dx, gy, gz0 + dz) && !cut?.(ci, gy);
  const stands = (ci, dx, gy, dz) => columnMaterialAt(ci, gx0 + dx, gy, gz0 + dz) !== null && !vctx.destroyed.has(vkey(gx0 + dx, gy, gz0 + dz));
  const tops = new Array(n * n);
  const topOf = (dx, dz, ci) => (tops[dz * n + dx] ||= underSlab(vctx, ci, gx0 + dx, gz0 + dz, covers(dx, dz)));

  // The points between two corners of a cell where the other side has them too: the middle, and where marching cubes meet
  // a level of their grid.
  const between = (i0, j0, i1, j1, all, add) => {
    const im = (i0 + i1) / 2, jm = (j0 + j1) / 2, ends = [[i0, j0], [im, jm], [i1, j1]];
    for (let h = 0; h < 2; h++) {
      const [ia, ja] = ends[h], [ib, jb] = ends[h + 1];
      if (all) levels(ia, ja, ib, jb, add);
      if (!h) add(im, jm, Y(im, jm), im, jm, 0);
    }
  };
  const levels = (ia, ja, ib, jb, add) => {
    const ya = Y(ia, ja), yb = Y(ib, jb), lo = Math.min(ya, yb), hi = Math.max(ya, yb), first = Math.floor(lo / H) + 1, list = [];
    for (let k = first; k * H < hi; k++) list.push(k);
    if (yb < ya) list.reverse();
    const turn = ia > ib || ja > jb, [ip, jp, iq, jq] = turn ? [ib, jb, ia, ja] : [ia, ja, ib, jb], yp = Y(ip, jp), yq = Y(iq, jq);
    for (const k of list) { const vp = yp - k * H, vq = yq - k * H, t = vp / (vp - vq); if (t > 0 && t < 1) add(ip + (iq - ip) * t, jp + (jq - jp) * t, k * H, ip, jp, t, iq, jq); }
  };
  // which way the untouched ground looks at a point of the grid, not of length 1: marching cubes mix them the same way
  const slopeX = (i, j) => Y(i - 1, j) - Y(i + 1, j), slopeZ = (i, j) => Y(i, j - 1) - Y(i, j + 1);

  const SIDES = [[-1, 0, 0, 0, 0, 2], [0, 1, 0, 2, 2, 2], [1, 0, 2, 2, 2, 0], [0, -1, 2, 0, 0, 0]]; // of a cell: the way out, and from where to where
  // must the edge have all the points of marching cubes?
  const joined = (dx, dz, ci, ox, oz) => near[(dz + oz + 1) * D + dx + ox + 1] === 1 || !!ciAt(dx + ox, dz + oz).b !== !!ci.b;
  const node = (i, j, cell) => push(X(i), Y(i, j), Z(j), slopeX(i, j), V, slopeZ(i, j), cell);
  const plainCell = (dx, dz, ci) => {
    const i0 = dx * 2, j0 = dz * 2, cell = faceLayers(ci, groundMaterial(ci.cover), ci.tVy, 1, topOf(dx, dz, ci)), edged = cell.over.length > 0 || !!cell.mark;
    const h0 = Y(i0, j0), h1 = Y(i0 + 2, j0), h2 = Y(i0, j0 + 2), h3 = Y(i0 + 2, j0 + 2), mid = Y(i0 + 1, j0 + 1);
    let across = edged ? deeper(cell.over) : null;
    if (across === null) across = Math.abs((h1 + h2) / 2 - mid) < Math.abs((h0 + h3) / 2 - mid) - 1e-9;
    const plain = Math.abs((across ? h1 + h2 : h0 + h3) / 2 - mid) <= BEND && Math.abs(Y(i0, j0 + 1) - (h0 + h2) / 2) <= BEND && Math.abs(Y(i0 + 1, j0 + 2) - (h2 + h3) / 2) <= BEND
      && Math.abs(Y(i0 + 2, j0 + 1) - (h3 + h1) / 2) <= BEND && Math.abs(Y(i0 + 1, j0) - (h1 + h0) / 2) <= BEND
      && !joined(dx, dz, ci, -1, 0) && !joined(dx, dz, ci, 0, 1) && !joined(dx, dz, ci, 1, 0) && !joined(dx, dz, ci, 0, -1);
    if (plain) {
      const at = node(i0, j0, cell); node(i0, j0 + 2, cell); node(i0 + 2, j0 + 2, cell); node(i0 + 2, j0, cell);
      if (edged) { border(at, cell, across, 0, 0); border(at + 1, cell, across, 0, 1); border(at + 2, cell, across, 1, 1); border(at + 3, cell, across, 1, 0); }
      if (across) I.push(at + 1, at + 2, at + 3, at + 1, at + 3, at); else I.push(at, at + 1, at + 2, at, at + 2, at + 3);
      return;
    }
    const add = (i, j, y, ip, jp, t = 0, iq = ip, jq = jp) => {
      const nx = slopeX(ip, jp) + (t ? (slopeX(iq, jq) - slopeX(ip, jp)) * t : 0), nz = slopeZ(ip, jp) + (t ? (slopeZ(iq, jq) - slopeZ(ip, jp)) * t : 0);
      const at = push(X(i), y, Z(j), nx, V, nz, cell);
      border(at, cell, across, (i - i0) / 2, (j - j0) / 2);
      return at;
    };
    const c = add(i0 + 1, j0 + 1, mid, i0 + 1, j0 + 1), first = c + 1;
    for (const [ox, oz, a, b, e, f] of SIDES) {
      const i = i0 + a, j = j0 + b, k = i0 + e, l = j0 + f, all = joined(dx, dz, ci, ox, oz);
      add(i, j, Y(i, j), i, j);
      if (all || Math.abs(Y((i + k) / 2, (j + l) / 2) - (Y(i, j) + Y(k, l)) / 2) > BEND) between(i, j, k, l, all, add);
    }
    for (let k = first, end = P.length / 3; k < end; k++) I.push(c, k, k + 1 < end ? k + 1 : first);
  };

  const wet = (dx, dz) => !!bed && bed((gx0 + dx + 0.5) * V, (gz0 + dz + 0.5) * V) > 0;
  // What a triangle shows: the standing block of the ground next to it, 10 cm in.
  const shown = (dx, dz, ci, x, y, z, up) => {
    const own = Math.floor(y / V);
    if (Math.floor(x / V) === gx0 + dx && Math.floor(z / V) === gz0 + dz && own <= ci.tVy && may(ci, dx, own, dz) && stands(ci, dx, own, dz)) return faceLayers(ci, columnMaterialAt(ci, gx0 + dx, own, gz0 + dz), own, up ? 1 : 0, up && own === ci.tVy ? topOf(dx, dz, ci) : null, wet(dx, dz));
    const a = Math.floor(x / V - 0.5), b = Math.floor(y / V - 0.5), c = Math.floor(z / V - 0.5);
    let best = null, least = Infinity;
    for (let q = 0; q < 8; q++) {
      const ox = a + (q & 1) - gx0, gy = b + ((q >> 1) & 1), oz = c + (q >> 2) - gz0;
      if (ox < -1 || oz < -1 || ox > n || oz > n) continue;
      const d = ((ox + gx0 + 0.5) * V - x) ** 2 + ((gy + 0.5) * V - y) ** 2 + ((oz + gz0 + 0.5) * V - z) ** 2, o = ciAt(ox, oz);
      if (d < least && may(o, ox, gy, oz) && stands(o, ox, gy, oz)) { least = d; best = [ox, gy, oz, o]; }
    }
    if (!best) return only('earth');
    const [ox, gy, oz, o] = best, m = columnMaterialAt(o, gx0 + ox, gy, gz0 + oz);
    const w = wet(ox, oz);
    if (gy === o.tVy) return ox === dx && oz === dz ? faceLayers(o, m, gy, up ? 1 : 0, up ? topOf(dx, dz, ci) : null, w) : only(w && m === 'earth' ? 'mud' : up && !o.cover ? 'grass' : m);
    return faceLayers(o, m, gy, up ? 1 : 0, null, w);
  };
  // which way the field falls at a point of the grid, kept: up to eight cubes ask. Where in `leans` it stands.
  const leans = new Float32Array(points.length * 3), leant = new Uint8Array(points.length);
  const lean = (i, j, k) => {
    const at = ((j + 1) * W + i + 1) * rows * 2 + k - low * 2;
    if (!leant[at]) { leant[at] = 1; leans[at * 3] = S(i - 1, j, k) - S(i + 1, j, k); leans[at * 3 + 1] = S(i, j, k - 1) - S(i, j, k + 1); leans[at * 3 + 2] = S(i, j - 1, k) - S(i, j + 1, k); }
    return at * 3;
  };
  const v8 = new Float64Array(8), ex = new Float64Array(36), en = new Float64Array(36);
  const dugCell = (dx, dz, ci) => {
    const i0 = dx * 2, j0 = dz * 2, across = deeper(topOf(dx, dz, ci).over) || false;
    let hi = -Infinity, lo = Infinity;
    for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) { const y = Y(i0 + i, j0 + j); if (y > hi) hi = y; if (y < lo) lo = y; }
    const k1 = Math.ceil(hi / H) + 1, k0 = Math.max(2 * ci.botVy, Math.min(Math.floor(lo / H) - 1, 2 * lowestNear(vctx, gx0 + dx, gz0 + dz) - 2));
    for (let b = 0; b < 2; b++) for (let a = 0; a < 2; a++) for (let k = k0; k < k1; k++) {
      const i = i0 + a, j = j0 + b;
      if (k === k0) { v8[2] = S(i, j, k); v8[3] = S(i + 1, j, k); v8[6] = S(i, j + 1, k); v8[7] = S(i + 1, j + 1, k); }
      v8[0] = v8[2]; v8[1] = v8[3]; v8[4] = v8[6]; v8[5] = v8[7];
      v8[2] = S(i, j, k + 1); v8[3] = S(i + 1, j, k + 1); v8[6] = S(i, j + 1, k + 1); v8[7] = S(i + 1, j + 1, k + 1);
      const bits = (v8[0] <= 0 ? 1 : 0) | (v8[1] <= 0 ? 2 : 0) | (v8[2] <= 0 ? 8 : 0) | (v8[3] <= 0 ? 4 : 0) | (v8[4] <= 0 ? 16 : 0) | (v8[5] <= 0 ? 32 : 0) | (v8[6] <= 0 ? 128 : 0) | (v8[7] <= 0 ? 64 : 0);
      const edges = edgeTable[bits];
      if (!edges || !may(ci, dx, k >> 1, dz)) continue;
      for (let e = 0; e < 12; e++) {
        if (!(edges & (1 << e))) continue;
        const [p, q] = EDGES[e], c = CORNERS[p], d = CORNERS[q], t = v8[p] / (v8[p] - v8[q]), ip = i0 + a + c[0], jp = j0 + b + c[2], kp = k + c[1], iq = i0 + a + d[0], jq = j0 + b + d[2], kq = k + d[1];
        ex[e * 3] = X(ip + (iq - ip) * t); ex[e * 3 + 1] = iq === ip && jq === jp ? kp * H + v8[p] * (H / (v8[p] - v8[q])) : kp * H; ex[e * 3 + 2] = Z(jp + (jq - jp) * t);
        const f = lean(ip, jp, kp), g = lean(iq, jq, kq);
        for (let w = 0; w < 3; w++) en[e * 3 + w] = leans[f + w] + (leans[g + w] - leans[f + w]) * t;
      }
      for (let t = bits << 4; triTable[t] !== -1; t += 3) corner3(dx, dz, ci, triTable[t] * 3, triTable[t + 1] * 3, triTable[t + 2] * 3, ex, en, across);
    }
  };
  const corner3 = (dx, dz, ci, a, b, c, E, G, across) => {
    const ux = E[b] - E[a], uy = E[b + 1] - E[a + 1], uz = E[b + 2] - E[a + 2], wx = E[c] - E[a], wy = E[c + 1] - E[a + 1], wz = E[c + 2] - E[a + 2];
    const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx, l = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if ((!ux && !uy && !uz) || (!wx && !wy && !wz) || (E[b] === E[c] && E[b + 1] === E[c + 1] && E[b + 2] === E[c + 2])) return; // of no width at all
    const s = l > 1e-9 ? 0.1 / l : 0;
    const cell = shown(dx, dz, ci, (E[a] + E[b] + E[c]) / 3 - nx * s, (E[a + 1] + E[b + 1] + E[c + 1]) / 3 - ny * s, (E[a + 2] + E[b + 2] + E[c + 2]) / 3 - nz * s, ny > FLOOR * l);
    for (const q of [a, b, c]) {
      const at = push(E[q], E[q + 1], E[q + 2], G[q], G[q + 1], G[q + 2], cell);
      border(at, cell, across, E[q] / V - gx0 - dx, E[q + 2] / V - gz0 - dz);
      I.push(at);
    }
  };

  // The piece of a face of the voxel (dx, gy, dz) that lies in the ground; `o`: which way it looks. Four squares of the grid.
  const RING = [[0, 0], [1, 0], [1, 1], [0, 1]];
  const cap = (dx, gy, dz, ci, ox, oy, oz) => {
    const i0 = dx * 2, j0 = dz * 2, k0 = gy * 2, at = (u, w) => (ox ? [i0 + (ox > 0 ? 2 : 0), j0 + (ox > 0 ? 2 - u : u), k0 + w] : oz ? [i0 + (oz > 0 ? u : 2 - u), j0 + (oz > 0 ? 2 : 0), k0 + w] : [i0 + (oy > 0 ? 2 - u : u), j0 + w, k0 + (oy > 0 ? 2 : 0)]);
    const m = columnMaterialAt(ci, gx0 + dx, gy, gz0 + dz) || 'earth', cell = faceLayers(ci, m, gy, 0, null);
    for (let b = 0; b < 2; b++) for (let a = 0; a < 2; a++) {
      const round = RING.map(([u, w]) => { const g = at(a + u, b + w); return { g, v: S(...g) }; }), poly = [];
      for (let q = 0; q < 4; q++) {
        const p = round[q], r = round[(q + 1) % 4];
        if (p.v > 0) poly.push([X(p.g[0]), p.g[2] * H, Z(p.g[1])]);
        if (p.v > 0 === r.v > 0) continue;
        const turn = p.g[0] > r.g[0] || p.g[1] > r.g[1] || p.g[2] > r.g[2], [lo, hi] = turn ? [r, p] : [p, r], t = lo.v / (lo.v - hi.v);
        if (t <= 0 || t >= 1) { if (t >= 1 && hi.v > 0) continue; }
        poly.push([X(lo.g[0] + (hi.g[0] - lo.g[0]) * t), lo.g[2] === hi.g[2] ? lo.g[2] * H : lo.g[2] * H + lo.v * (H / (lo.v - hi.v)), Z(lo.g[1] + (hi.g[1] - lo.g[1]) * t)]);
      }
      if (poly.length < 3) continue;
      const first = P.length / 3;
      for (const [x, y, z] of poly) push(x, y, z, ox, oy, oz, cell);
      for (let q = 1; q < poly.length - 1; q++) I.push(first, first + q, first + q + 1);
    }
  };
  const caps = (dx, dz, ci) => {
    const free = (o, ex2, gy, ez) => !may(o, ex2, gy, ez) && (cut?.(o, gy) || !stands(o, ex2, gy, ez));
    for (const [ox, oz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const o = ciAt(dx + ox, dz + oz);
      if (!o.b) continue;
      for (let gy = Math.max(ci.botVy + 1, o.b.vox.baseVy); gy <= ci.tVy + 1; gy++) if (may(ci, dx, gy, dz) && free(o, dx + ox, gy, dz + oz)) cap(dx, gy, dz, ci, ox, 0, oz);
    }
    if (!ci.b) return;
    const { baseVy, ny, buried } = ci.b.vox;
    if (may(ci, dx, baseVy - 1, dz) && free(ci, dx, baseVy, dz)) cap(dx, baseVy - 1, dz, ci, 0, 1, 0);
    if (buried && may(ci, dx, baseVy + ny, dz) && free(ci, dx, baseVy + ny - 1, dz)) cap(dx, baseVy + ny, dz, ci, 0, -1, 0);
  };

  for (let dz = 0; dz < n; dz++) for (let dx = 0; dx < n; dx++) {
    const ci = ciAt(dx, dz), at = (dz + 1) * D + dx + 1;
    if (near[at]) dugCell(dx, dz, ci);
    else if (may(ci, dx, ci.tVy, dz) && !hidden?.(dx, dz)) plainCell(dx, dz, ci);
    if (ci.b || ciAt(dx + 1, dz).b || ciAt(dx - 1, dz).b || ciAt(dx, dz + 1).b || ciAt(dx, dz - 1).b) caps(dx, dz, ci);
  }
  return out;
}

// Is a face of a building that looks at a ground cell to be drawn? (gx, gz) is that cell, (ox, oz) the way from it back
// to the wall, `top` the height of the upper edge of the face.
export function groundLeaves(vctx, gx, gz, ox, oz, top) {
  if (touchedAt(vctx, gx, gz)) return true;
  const h = (a, b) => (rawHeight(vctx, a, b) + rawHeight(vctx, a + ox, b + oz)) / 2 + LIFT;
  const m = h(gx, gz), a = h(gx - oz, gz - ox), b = h(gx + oz, gz + ox);
  return Math.min(m, (m + a) / 2, (m + b) / 2) < top - 1e-3;
}
