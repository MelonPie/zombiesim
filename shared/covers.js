// What covers the ground, from the true lines (#34). A block is one thing as a whole (paintLanes in
// voxel.js); the picture on it follows the edge of the road, so every cell near one carries how deep its
// corners lie inside what covers it. Only for looks. The strokes and their order are those of `paintLanes`
// and `paintCells`: change one and the other has to follow, or the picture shows what the block is not.

import { VOXEL as V } from './constants.js';

const BUCKET = 8; // metres, a chunk of the client
const REACH = 0.2; // a border frays no further than this
const MARGIN = 1; // beyond the field: what decides a corner of a cell must be found from both sides
const key = (bx, bz) => bx * 131071 + bz;
const AROUND = [[-V / 2, -V / 2], [V / 2, -V / 2], [-V / 2, V / 2], [V / 2, V / 2]]; // the cells that meet in a corner
const GRASS = Object.freeze({ base: 'grass', over: Object.freeze([]), mark: null });
const MUD = Object.freeze({ base: 'mud', over: Object.freeze([]), mark: null });
const STRIP = 0.5; // metres of dirt on the shore
const BRIM = 1.08; // the water of a lake stands so much further out than its ellipse (landHeight in terrain.js)

// strokes: { kind, r, p: [[ax, az, bx, bz]] } or { kind, rect: [x0, z0, x1, z1] }, in painter's order.
// Each bucket holds [stroke, stretch] pairs, by the order of the strokes.
export function coverIndex(paint, lanes) {
  const strokes = [], buckets = new Map();
  const put = (x0, z0, x1, z1, item) => {
    for (let bx = Math.floor((x0 - MARGIN) / BUCKET); bx <= Math.floor((x1 + MARGIN) / BUCKET); bx++) for (let bz = Math.floor((z0 - MARGIN) / BUCKET); bz <= Math.floor((z1 + MARGIN) / BUCKET); bz++) {
      const k = key(bx, bz), b = buckets.get(k);
      if (b) b.push(item); else buckets.set(k, [item]);
    }
  };
  const band = (l, r, kind) => {
    const n = strokes.push({ kind, r }) - 1;
    for (let i = 1, at = 0; i < l.p.length; i++) { // `at`: metres from the start of the lane
      const [ax, az] = l.p[i - 1], [bx, bz] = l.p[i];
      put(Math.min(ax, bx) - r, Math.min(az, bz) - r, Math.max(ax, bx) + r, Math.max(az, bz) + r, { n, e: [ax, az, bx, bz], at });
      at += Math.sqrt((bx - ax) ** 2 + (bz - az) ** 2);
    }
  };
  for (const l of lanes || []) if (l.walk) band(l, l.w / 2 + l.walk, 'paving');
  for (const l of lanes || []) if (l.kind !== 'line') band(l, l.w / 2, l.kind);
  for (const l of lanes || []) if (l.kind === 'line') { band(l, l.w / 2, l.kind); strokes.at(-1).mark = true; }
  for (const [a, b, c, d, kind] of paint || []) {
    const rect = [Math.floor(a / V) * V, Math.floor(b / V) * V, Math.ceil(c / V) * V, Math.ceil(d / V) * V];
    if (rect[0] >= rect[2] || rect[1] >= rect[3]) continue; // covers no block
    put(...rect, { n: strokes.push({ kind, rect }) - 1 });
  }
  return { strokes, buckets };
}

// The cells of the n x n field from (gx0, gz0): (dx, dz) => { base, over, mark }. `over` lies on `base`, the
// topmost last, `d` the depth of the corners (x0,z0) (x1,z0) (x0,z1) (x1,z1) in metres. All of what is over it.
export function cellStrokes(index, gx0, gz0, n) {
  const x0 = gx0 * V, z0 = gz0 * V, size = n * V, found = new Map();
  for (let bx = Math.floor(x0 / BUCKET); bx * BUCKET < x0 + size; bx++) for (let bz = Math.floor(z0 / BUCKET); bz * BUCKET < z0 + size; bz++) {
    for (const it of index.buckets.get(key(bx, bz)) || []) { const f = found.get(it.n); if (f) f.add(it); else found.set(it.n, new Set([it])); }
  }
  if (!found.size) return () => GRASS;
  const rects = [...found.keys()].map((i) => index.strokes[i]).filter((s) => s.rect);
  const covered = (kind, x, z) => rects.some(({ kind: k, rect: r }) => k === kind && x > r[0] && x < r[2] && z > r[1] && z < r[3]);
  const W = n + 1, layers = [], marks = [], mx = x0 + size / 2, mz = z0 + size / 2, half = size * Math.SQRT1_2 + MARGIN;
  for (const i of [...found.keys()].sort((a, b) => a - b)) {
    const s = index.strokes[i];
    if (s.mark) { for (const { e } of found.get(i)) marks.push(markOf(e, s.r)); continue; }
    // lanes of one kind in a row are one surface
    const last = layers.at(-1), same = !s.rect && last && !last.paint && last.kind === s.kind;
    const d = same ? last.d : new Float64Array(W * W).fill(-Infinity);
    let any = false;
    if (s.rect) {
      const [a, b, c, e] = s.rect;
      any = true;
      for (let j = 0, at = 0; j < W; j++) for (let k = 0; k < W; k++, at++) {
        const x = x0 + k * V, z = z0 + j * V, q = Math.min(x - a, c - x, z - b, e - z);
        // where another of its kind goes on, its edge is none
        d[at] = Math.abs(q) < 1e-6 && AROUND.every(([u, v]) => covered(s.kind, x + u, z + v)) ? V / 2 : q;
      }
    } else for (const { e: [ax, az, bx, bz] } of found.get(i)) {
      const dx = bx - ax, dz = bz - az, len = dx * dx + dz * dz || 1;
      const from = (x, z) => { const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len)), u = x - ax - dx * t, v = z - az - dz * t; return s.r - Math.sqrt(u * u + v * v); };
      if (from(mx, mz) < -half) continue;
      any = true;
      for (let j = 0, at = 0; j < W; j++) for (let k = 0; k < W; k++, at++) { const q = from(x0 + k * V, z0 + j * V); if (q > d[at]) d[at] = q; }
    }
    if (any && !same) layers.push({ kind: s.kind, d, paint: !!s.rect });
  }
  if (!layers.length && !marks.length) return () => GRASS;
  // A stroke too far away to be seen in this cell may be seen next door and joined there with one of its
  // kind: the depth of the corners they share has to be the same in both.
  const join = (o, at) => {
    for (const { kind, d } of layers) {
      if (kind !== o.kind) continue;
      const q = [d[at], d[at + 1], d[at + W], d[at + W + 1]];
      if (Math.max(...q) < -REACH) o.d = o.d.map((v, i) => Math.max(v, q[i]));
    }
  };
  return (cx, cz) => {
    let base = 'grass', over = [], painted = false;
    const at = cz * W + cx;
    for (const { kind, d, paint } of layers) {
      const a = d[at], b = d[at + 1], c = d[at + W], e = d[at + W + 1], hi = Math.max(a, b, c, e), lo = Math.min(a, b, c, e);
      if (hi < -REACH) continue; // see `join`
      // a painted strip one block wide has no corner inside it, but the whole block is covered
      if (lo > REACH || (paint && lo > -1e-6 && hi < 1e-6)) { base = kind; over = []; painted = paint; continue; }
      const below = over.at(-1);
      if ((below?.kind || base) === kind) { if (below) below.d = [Math.max(below.d[0], a), Math.max(below.d[1], b), Math.max(below.d[2], c), Math.max(below.d[3], e)]; } else over.push({ kind, d: [a, b, c, e] });
      painted ||= paint;
    }
    if (layers.length > 1 && over.length) {
      for (const o of over) join(o, at);
      over = over.filter((o) => o.d.some((v) => Math.abs(v) > 1e-6)); // a gap one block wide between two of them, not covered
    }
    return { base, over, mark: painted || !marks.length ? null : nearest(marks, x0 + cx * V, z0 + cz * V) };
  };
}

// As above, cut to what the shader can draw: two layers over the bottom one.
export function coverField(index, gx0, gz0, n) {
  const f = cellStrokes(index, gx0, gz0, n);
  return (dx, dz) => { const c = f(dx, dz); return c.over.length > 2 ? { ...c, over: c.over.slice(-2) } : c; };
}

// The bed of ponds and lakes (#73) is dirt (`mud`), in the picture only: metres inside of it at (x, z), negative outside, a
// strip on the shore included. From the ellipses the ground is hollowed by; null without any.
export function bedOf(terrain) {
  const all = [...(terrain?.basins || []).map((b) => ({ ...b, brim: 1 })), ...(terrain?.land?.lakes || []).map((l) => ({ ...l, brim: BRIM }))];
  if (!all.length) return null;
  return (x, z) => {
    let most = -Infinity;
    for (const b of all) {
      const u = (x - b.x) / b.rx, v = (z - b.z) / b.rz, d = (b.brim - Math.sqrt(u * u + v * v)) * Math.min(b.rx, b.rz) + STRIP;
      if (d > most) most = d;
    }
    return most;
  };
}
// The field `cells` (coverField) with the bed in place of its grass, under whatever else lies there.
export function withBed(cells, bed, gx0, gz0) {
  if (!bed) return cells;
  return (dx, dz) => {
    const c = cells(dx, dz);
    if (c.base !== 'grass') return c;
    const x = (gx0 + dx) * V, z = (gz0 + dz) * V, d = [bed(x, z), bed(x + V, z), bed(x, z + V), bed(x + V, z + V)];
    if (Math.max(...d) < -REACH) return c;
    if (Math.min(...d) > REACH) return c === GRASS ? MUD : { ...c, base: 'mud' };
    return { ...c, over: [{ kind: 'mud', d }, ...c.over].slice(-2) };
  };
}

// Road markings are narrower than a cell can tell from the depth of its corners. The distances across and
// along the middle line are linear, so what lies between the corners is exact.
function markOf([ax, az, bx, bz], halfW) {
  const len = Math.hypot(bx - ax, bz - az) || 1;
  return { x: (ax + bx) / 2, z: (az + bz) / 2, ux: (bx - ax) / len, uz: (bz - az) / len, halfW, halfLen: len / 2 };
}
function nearest(marks, x, z) {
  let best = null, least = V * Math.SQRT1_2 + 0.1; // half a cell across the corners, and a little for the soft edge
  for (const m of marks) {
    const u = x + V / 2 - m.x, v = z + V / 2 - m.z;
    const gap = Math.max(Math.abs(v * m.ux - u * m.uz) - m.halfW, Math.abs(u * m.ux + v * m.uz) - m.halfLen);
    if (gap < least) { least = gap; best = m; }
  }
  if (!best) return null;
  const { ux, uz, halfW, halfLen } = best, across = [], along = [];
  for (const [i, j] of [[0, 0], [1, 0], [0, 1], [1, 1]]) { const u = x + i * V - best.x, v = z + j * V - best.z; across.push(v * ux - u * uz); along.push(u * ux + v * uz); }
  return { across, along, halfW, halfLen };
}
