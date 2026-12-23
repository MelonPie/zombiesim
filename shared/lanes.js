// Lanes, the lots beside them and what is planted between: shared by the village of /longsim (town.js,
// country.js), the map of Survival (survivalPlaces.js) and the hill of the horde (hordeHill.js).
// A lane is { kind, w, walk, name, p: [[x, z], ...] }, the kind 'line' being only paint on another one.
// The layouts of /longsim hang on the order in which `rng` is asked: do not touch it in here.

import { rangeOf } from './townBuildings.js';
import { segDist } from './poly.js';

// The corners walkers go by along `streets`: the ends of every line and points on it at most
// 12 m apart. server/longsim/streets.js links them.
export const STEP = 12;
export function streetNodes(streets) {
  const out = new Map();
  for (const [x0, z0, x1, z1] of streets) {
    const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / STEP));
    for (let k = 0; k <= n; k++) { const x = +(x0 + ((x1 - x0) * k) / n).toFixed(2), z = +(z0 + ((z1 - z0) * k) / n).toFixed(2); out.set(`${x},${z}`, [x, z]); }
  }
  return [...out.values()];
}

// ---- lines ----

export const stretches = (p) => p.slice(1).map((b, i) => [p[i], b]);
export const lineDist = (p, x, z) => { let d = Infinity; for (let i = 1; i < p.length; i++) d = Math.min(d, segDist(x, z, p[i - 1], p[i])); return d; };
// How near the edge of any lane is to a point (below 0: on it).
export const laneGap = (lanes, x, z) => { let d = Infinity; for (const l of lanes) if (l.kind !== 'line') d = Math.min(d, lineDist(l.p, x, z) - l.w / 2); return d; };
export const around = (b, step = 1) => { // points along the walls of a building { x, z, w, d }
  const out = [];
  for (let u = -b.w / 2; u <= b.w / 2; u += step) out.push([b.x + u, b.z - b.d / 2], [b.x + u, b.z + b.d / 2]);
  for (let v = -b.d / 2; v <= b.d / 2; v += step) out.push([b.x - b.w / 2, b.z + v], [b.x + b.w / 2, b.z + v]);
  return out;
};
// How far a building { x, z, w, d } stays off the edge of the nearest lane; below 0 it stands on one.
export const gapToLanes = (b, lanes) => {
  const x0 = b.x - b.w / 2, x1 = b.x + b.w / 2, z0 = b.z - b.d / 2, z1 = b.z + b.d / 2;
  const toBox = ([x, z]) => Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(z0 - z, 0, z - z1));
  let best = Infinity;
  for (const l of lanes) {
    if (l.kind === 'line') continue;
    for (let i = 1; i < l.p.length; i++) {
      const a = l.p[i - 1], c = l.p[i], far = Math.max(Math.min(a[0], c[0]) - x1, x0 - Math.max(a[0], c[0]), Math.min(a[1], c[1]) - z1, z0 - Math.max(a[1], c[1])) - l.w / 2;
      if (far >= best) continue;
      let d = crossesBox(a, c, x0, x1, z0, z1) ? 0 : Math.min(toBox(a), toBox(c));
      if (d > 0) for (const x of [x0, x1]) for (const z of [z0, z1]) d = Math.min(d, segDist(x, z, a, c));
      best = Math.min(best, d - l.w / 2);
    }
  }
  return best;
};
function crossesBox([ax, az], [bx, bz], x0, x1, z0, z1) {
  let t0 = 0, t1 = 1;
  for (const [a, d, lo, hi] of [[ax, bx - ax, x0, x1], [az, bz - az, z0, z1]]) {
    if (Math.abs(d) < 1e-9) { if (a < lo || a > hi) return false; continue; }
    const u = (lo - a) / d, v = (hi - a) / d;
    t0 = Math.max(t0, Math.min(u, v)); t1 = Math.min(t1, Math.max(u, v));
  }
  return t0 <= t1;
}
export const apart = (a, b) => Math.max(Math.abs(a.x - b.x) - (a.w + b.w) / 2, Math.abs(a.z - b.z) - (a.d + b.d) / 2);
export const inWater = (w, x, z, pad = 0) => ((x - w.x) / (w.rx + pad)) ** 2 + ((z - w.z) / (w.rz + pad)) ** 2 < 1;
export const DEG = Math.PI / 180;

// An open lane from `from`, heading `a` (0 east, 90 south), `length` metres in stretches of `seg`,
// never turning more than 50 degrees and always back towards its heading.
export function wander(rng, from, a, length, seg, sway) {
  const p = [from];
  let dir = a + rangeOf(rng, -sway, sway) * 0.5, left = length;
  while (left > 0) {
    const L = Math.min(left, rangeOf(rng, ...seg)), q = p.at(-1);
    p.push([Math.round(q[0] + Math.cos(dir) * L), Math.round(q[1] + Math.sin(dir) * L)]);
    left -= L;
    const next = a + rangeOf(rng, -sway, sway);
    dir += Math.max(-45 * DEG, Math.min(45 * DEG, next - dir));
  }
  return p;
}

// A lot at distance t along a stretch, on one side of it: squared to the axis the stretch mostly
// follows, its front 3 m from the pavement's lane, moved back until it is clear of every lane.
export const lotAt = (lanes, lane, [a, b], t, s, W, D) => {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]), dx = (b[0] - a[0]) / L, dz = (b[1] - a[1]) / L, x = a[0] + dx * t, z = a[1] + dz * t;
  const nx = -dz * s, nz = dx * s, alongX = Math.abs(dx) >= Math.abs(dz), out = Math.sign(alongX ? nz : nx) || s;
  for (let off = 3; off <= 9; off++) {
    const c = lane.w / 2 + off + D / 2;
    const l = alongX ? { x: Math.round(x), z: Math.round(z + out * c), w: W, d: D, door: { axis: 'z', side: -out } } : { x: Math.round(x + out * c), z: Math.round(z), w: D, d: W, door: { axis: 'x', side: -out } };
    if (gapToLanes(l, lanes) >= 2.9) return l;
  }
  return null;
};

// The places between two corners walkers turn at, with the way the lane runs there: { l, x, z, d, r },
// r from the middle of the map.
export function kerbsOf(lanes) {
  const kerbs = [];
  for (const l of lanes) for (const [a, b] of stretches(l.p)) {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.ceil(L / STEP)), d = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
    if (L / n > 8) for (let k = 0; k < n; k++) { const t = (L * (k + 0.5)) / n; kerbs.push({ l, x: a[0] + d[0] * t, z: a[1] + d[1] * t, d, r: Math.hypot(a[0] + d[0] * t, a[1] + d[1] * t) }); }
  }
  return kerbs;
}
// The dashes down the middle of the wide ones.
export function middleLines(lanes) {
  const lines = [];
  for (const l of lanes) if (l.w >= 6) for (const [a, b] of stretches(l.p)) { const L = Math.hypot(b[0] - a[0], b[1] - a[1]), d = [(b[0] - a[0]) / L, (b[1] - a[1]) / L]; for (let t = 2; t + 3 < L; t += 6) lines.push({ kind: 'line', w: 0.5, walk: 0, p: [[+(a[0] + d[0] * t).toFixed(1), +(a[1] + d[1] * t).toFixed(1)], [+(a[0] + d[0] * (t + 3)).toFixed(1), +(a[1] + d[1] * (t + 3)).toFixed(1)]] }); }
  return lines;
}
// The paved way from the front door of b to its lane: { rect: [x0, z0, x1, z1], steps: points along it }.
export function doorPath(b, lanes) {
  const d = b.vox.doors[0], n = d.axis === 'z' ? [0, d.side] : [d.side, 0], half = d.axis === 'z' ? b.size.d / 2 : b.size.w / 2, fx = b.pos.x + n[0] * half, fz = b.pos.z + n[1] * half, steps = [];
  let t = 1;
  while (t < 14 && laneGap(lanes, fx + n[0] * t, fz + n[1] * t) > 1.8) t += 0.5;
  if (t >= 14) t = 3;
  for (let k = 0.5; k <= t; k += 1) steps.push([fx + n[0] * k, fz + n[1] * k]);
  return { rect: [fx - 0.75 * Math.abs(n[1]), fz - 0.75 * Math.abs(n[0]), fx + n[0] * t + 0.75 * Math.abs(n[1]), fz + n[1] * t + 0.75 * Math.abs(n[0])], steps };
}

// ---- planting ----

// Trees one after the other: `free(x, z)` says where one may stand, `gap` how far from the next.
export function planter(rng, free) {
  const trees = [], near = new Map(), cell = (x, z) => `${Math.floor(x / 6)},${Math.floor(z / 6)}`;
  const close = (x, z, gap) => { for (let i = -1; i <= 1; i++) for (let k = -1; k <= 1; k++) for (const t of near.get(cell(x + i * 6, z + k * 6)) || []) if (Math.hypot(t.x - x, t.z - z) < gap) return true; return false; };
  const note = (t) => { const k = cell(t.x, t.z); if (near.has(k)) near.get(k).push(t); else near.set(k, [t]); }; // one that stands already
  const plant = (n, at, gap, more = {}, tries = n * 14) => { for (let k = 0, t = 0; k < n && t < tries; t++) { const [x, z] = at(); if (close(x, z, gap) || !free(x, z)) continue; const tree = { x: +x.toFixed(2), z: +z.toFixed(2), scale: +rangeOf(rng, 0.65, 1.15).toFixed(2), ...more }; trees.push(tree); note(tree); k++; } };
  return { trees, plant, note };
}
// Points in a wood { x, z, rx, rz }. It has no smooth edge: bays and tongues, and it thins out towards the outside.
export const woodShape = (rng, o) => { const [p, q] = [rng() * 6.3, rng() * 6.3]; return () => { const a = rng() * Math.PI * 2, r = rng() ** 0.62 * (0.86 + 0.16 * Math.sin(2 * a + p) + 0.12 * Math.sin(5 * a + q)); return [o.x + Math.cos(a) * r * o.rx, o.z + Math.sin(a) * r * o.rz]; }; };
