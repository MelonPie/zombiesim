// Where the streets and houses of the three places of Survival lie: hamlet, village, town. Each is drawn
// into the level circle the landscape keeps for it (survivalLand.js), from the gates where the roads
// come in. No building is made here; that is shared/survival.js.
//
// Each returns { lanes, lots, greens: [polygon], ponds: [{ x, z, rx, rz }], parks, fields, safe } or null when
// it did not work out. `safe` is the index of the lot nobody dead lives in, for those who arrive.

import { rangeOf } from './townBuildings.js';
import { DEG, stretches, lineDist, gapToLanes, laneGap, inWater, apart, around, lotAt } from './lanes.js';
import { insidePoly } from './poly.js';

const WALK = 2, TRIES = 300;
const SHOPS = ['bakery', 'pharmacy', 'hardware'];

const again = (draw) => (rng, place) => { for (let k = 0; k < TRIES; k++) { const p = draw(rng, place, tools(rng, place)); if (p) return p; } return null; };
export const drawHamlet = again(hamlet), drawVillage = again(village), drawTown = again(town);

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const road = (p, w = 6, name = 'road') => ({ kind: 'asphalt', w, walk: WALK, name, p });

function tools(rng, o) {
  const T = { lanes: [], lots: [], ponds: [], greens: [], parks: [], fields: [] };
  T.int = (a, b) => Math.floor(rangeOf(rng, a, b + 1)); T.even = (a, b) => 2 * T.int(a / 2, b / 2);
  T.pt = (x, z) => [Math.round(o.x + x), Math.round(o.z + z)];
  T.inside = (l, pad = 1) => [[1, 1], [1, -1], [-1, 1], [-1, -1]].every(([a, b]) => Math.hypot(l.x + (a * l.w) / 2 - o.x, l.z + (b * l.d) / 2 - o.z) <= o.r - pad);
  T.free = (l, gap = 2) => T.inside(l) && gapToLanes(l, T.lanes) >= 2.4 && [...T.lots, ...T.parks, ...T.fields].every((q) => apart(q, l) >= gap)
    && !T.ponds.some((w) => inWater(w, l.x, l.z, Math.hypot(l.w, l.d) / 2 + 1)) && !T.greens.some((g) => insidePoly(g, l.x, l.z) || around(l, 2).some(([x, z]) => insidePoly(g, x, z)));
  // The corner of `lane` nearest to a point; where none is near, one is put into it.
  T.join = (lane, [x, z]) => {
    let best = null;
    lane.p.slice(1).forEach((b, i) => { const a = lane.p[i], L2 = dist(a, b) ** 2, t = Math.max(0, Math.min(1, ((x - a[0]) * (b[0] - a[0]) + (z - a[1]) * (b[1] - a[1])) / L2)), q = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], d = dist(q, [x, z]); if (!best || d < best.d) best = { d, q: [Math.round(q[0]), Math.round(q[1])], i }; });
    const near = lane.p.reduce((m, c) => (dist(c, best.q) < dist(m, best.q) ? c : m));
    if (dist(near, best.q) < 7) return near;
    lane.p.splice(best.i + 1, 0, best.q);
    return best.q;
  };
  // Lots along the lanes, most of them near the middle: `n` houses more, or false.
  T.houses = (n, lanes, area, { size = [8, 12], gap = [2, 4], spread = 26 } = {}) => {
    const found = [], walks = [];
    for (const l of lanes) for (const e of stretches(l.p)) for (const s of [1, -1]) walks.push([rng(), l, e, s]);
    for (const [, l, e, s] of walks.sort((a, b) => a[0] - b[0])) {
      const len = dist(...e);
      for (let t = rangeOf(rng, 0, 4); t < len;) {
        const W = T.even(...size), D = T.even(8, 12), lot = t + W / 2 <= len ? lotAt(T.lanes, l, e, t + W / 2, s, W, D) : null;
        if (lot && T.free(lot, 2) && found.every((q) => apart(q, lot) >= 2)) { found.push({ ...lot, W, D, kind: 'house', area, far: Math.hypot(lot.x - o.x, lot.z - o.z) + rng() * spread }); t += W + T.int(...gap); } else t += 2;
      }
    }
    if (found.length < n) return false;
    found.sort((a, b) => a.far - b.far).length = n;
    T.lots.push(...found.map(({ far, ...l }) => l));
    return true;
  };
  // One big building beside one of the lanes, `more(lot)` asked for what belongs to it.
  T.big = (kind, W, D, area, lanes, ok = () => true) => {
    const list = lanes.flatMap((l) => stretches(l.p).map((e) => ({ l, e, len: dist(...e) })));
    for (let k = 0; k < 160; k++) {
      const { l, e, len } = list[T.int(0, list.length - 1)], q = lotAt(T.lanes, l, e, rangeOf(rng, 0, len), rng() < 0.5 ? 1 : -1, W, D);
      if (!q || !T.free({ ...q, w: q.w + 2, d: q.d + 2 }, 2)) continue;
      const lot = { ...q, W, D, kind, area };
      if (!ok(lot)) continue;
      T.lots.push(lot);
      return lot;
    }
    return null;
  };
  // A pasture track from where one comes in to the nearest lane.
  T.track = (g, lanes) => {
    if (!g) return true;
    const l = lanes.reduce((m, q) => (lineDist(q.p, ...g) < lineDist(m.p, ...g) ? q : m)), at = T.join(l, g);
    if (dist(at, g) < 1) return true;
    T.lanes.push({ kind: 'gravel', w: 2.5, walk: 0, name: 'track', track: true, p: [g, at] });
    return true;
  };
  T.done = (more = {}) => {
    const near = T.lots.map((l, i) => [Math.hypot(l.x - o.x, l.z - o.z), i, l.kind]).filter((q) => q[2] === 'house').sort((a, b) => a[0] - b[0])[0];
    if (!near || near[0] > 40) return null;
    const { lanes, lots, ponds, greens, parks, fields } = T;
    return { lanes, lots, ponds, greens, parks, fields, safe: near[1], ...more };
  };
  return T;
}

// The road through, one lane, and the farm with its field at the end of that.
function hamlet(rng, o, T) {
  const [a, b, foot] = o.gates, n = [-(b[1] - a[1]), b[0] - a[0]].map((v) => v / dist(a, b));
  const c = T.pt(rangeOf(rng, -9, 9), rangeOf(rng, -9, 9)), main = road([a, c, b]);
  const s = foot && (foot[0] - o.x) * n[0] + (foot[1] - o.z) * n[1] > 0 ? -1 : 1; // the lane to the side the track does not take
  const m1 = T.pt(c[0] - o.x + n[0] * s * 22 + rangeOf(rng, -6, 6), c[1] - o.z + n[1] * s * 22 + rangeOf(rng, -6, 6)), end = T.pt(n[0] * s * 40 + rangeOf(rng, -9, 9), n[1] * s * 40 + rangeOf(rng, -9, 9));
  const lane = road([c, m1, end], 4, 'lane');
  T.lanes.push(main, lane);
  T.track(foot, [main]);
  // the farm: two buildings side by side, the field where there is room beside them
  const farm = T.big('farm', 12, 10, 'hamlet', [lane], (l) => Math.hypot(l.x - end[0], l.z - end[1]) < 24);
  if (!farm) return null;
  const barn = T.big('barn', 16, 12, 'hamlet', [lane, main], (l) => Math.hypot(l.x - farm.x, l.z - farm.z) < 34);
  if (!barn) return null;
  for (let k = 0; k < 120 && !T.fields.length; k++) {
    const rx = T.int(9, 15), rz = T.int(9, 15), f = { x: Math.round(farm.x + rangeOf(rng, -36, 36)), z: Math.round(farm.z + rangeOf(rng, -36, 36)), rx, rz, w: 2 * rx, d: 2 * rz };
    if (rx * rz >= 120 && T.inside(f) && gapToLanes(f, T.lanes) >= 3 && T.lots.every((q) => apart(q, f) >= 3)) T.fields.push(f);
  }
  if (!T.fields.length || !T.houses(T.int(6, 10), [main, lane], 'hamlet', { gap: [3, 8] })) return null;
  return T.done();
}

// A green with church and pond in a ring of road, shops round it, two lanes.
function village(rng, o, T) {
  const [a, b] = o.gates, A = rangeOf(rng, 31, 38), B = rangeOf(rng, 21, 27), turned = Math.abs(b[1] - a[1]) > Math.abs(b[0] - a[0]) || rng() < 0.25, [ex, ez] = turned ? [B, A] : [A, B];
  const cx = rangeOf(rng, -9, 9), cz = rangeOf(rng, -9, 9), n = T.int(5, 8), t0 = rng() * 6.28, ring = [];
  for (let i = 0; i < n; i++) { const t = t0 + ((i + rangeOf(rng, -0.16, 0.16)) * 2 * Math.PI) / n, r = rangeOf(rng, 0.94, 1.12); ring.push(T.pt(cx + Math.cos(t) * ex * r, cz + Math.sin(t) * ez * r)); }
  const common = road([...ring, ring[0]], 6, 'common'), at = (g) => ring.reduce((m, c) => (dist(c, g) < dist(m, g) ? c : m));
  const [ca, cb] = [at(a), at(b)];
  if (ca === cb) return null;
  T.lanes.push(common, road([a, ca]), road([cb, b]));
  const rest = ring.filter((c) => c !== ca && c !== cb);
  for (let k = 0; k < 2; k++) {
    const c = rest.splice(T.int(0, rest.length - 1), 1)[0], d = Math.atan2(c[1] - o.z - cz, c[0] - o.x - cx), len = rangeOf(rng, 24, 36), m = [Math.round(c[0] + Math.cos(d) * len * 0.5 + rangeOf(rng, -4, 4)), Math.round(c[1] + Math.sin(d) * len * 0.5 + rangeOf(rng, -4, 4))];
    const e = [Math.round(c[0] + Math.cos(d) * len), Math.round(c[1] + Math.sin(d) * len)], p = [c, m, e];
    if (T.lanes.slice(1).some((l) => [m, e].some((q) => lineDist(l.p, ...q) < 17)) || Math.hypot(e[0] - o.x, e[1] - o.z) > o.r - 5) return null;
    T.lanes.push(road(p, 4, 'lane'));
  }
  // church and pond on the green
  const long = rng() < 0.5, side = rng() < 0.5 ? 1 : -1, off = Math.max(ex, ez) * 0.34, mid = [cx, cz].map(Math.round), ax = turned ? [0, 1] : [1, 0];
  const church = { kind: 'church', area: 'village', W: 12, D: 22, x: Math.round(o.x) + mid[0] + Math.round(ax[0] * side * off), z: Math.round(o.z) + mid[1] + Math.round(ax[1] * side * off), ...(long ? { w: 12, d: 22, door: { axis: 'z', side: rng() < 0.5 ? 1 : -1 } } : { w: 22, d: 12, door: { axis: 'x', side: turned ? 1 : -side } }) };
  if (gapToLanes(church, T.lanes) < 4 || !insidePoly(ring, church.x, church.z)) return null;
  const pond = { x: Math.round(o.x + cx - ax[0] * side * off * 1.1), z: Math.round(o.z + cz - ax[1] * side * off * 1.1), rx: T.int(6, 10), rz: T.int(5, 8) };
  if (laneGap(T.lanes, pond.x, pond.z) < Math.max(pond.rx, pond.rz) + 3.5 || inWater(pond, church.x, church.z, Math.hypot(6, 11) + 3)) return null;
  T.lots.push(church); T.ponds.push(pond); T.greens.push(ring);
  // what is sold is sold at the green
  for (const k of SHOPS) if (!T.big(k, T.even(10, 12), T.even(8, 12), 'village', [common])) return null;
  if (!T.houses(T.int(14, 20), T.lanes.filter((l) => l.kind === 'asphalt'), 'village', { spread: 34 })) return null;
  return T.done();
}

// Two long streets, slightly bent, joined by three or four others at uneven distances, the way in from
// the ridge, and a slanted one out to the other road. One block is the market place with the church.
function town(rng, o, T) {
  const [north, away, foot] = o.gates, up = Math.sign(north[1] - o.z), out = Math.sign(away[0] - o.x); // in which half the way over the ridge comes in, on which side the other road leaves
  const wide = rangeOf(rng, 58, 74), shift = rangeOf(rng, -9, 5), zs = [up * (wide / 2 + shift), -up * (wide / 2 - shift)];
  const n = T.int(3, 4), gaps = Array.from({ length: n - 1 }, () => rangeOf(rng, 42, 80)), sum = gaps.reduce((p, q) => p + q, 0);
  if (sum < 118 || sum > 172 || Math.max(...gaps) < Math.min(...gaps) * 1.42) return null;
  const xs = [rangeOf(rng, -6, 6) - sum / 2]; for (const g of gaps) xs.push(xs.at(-1) + g);
  const rows = zs.map((z) => xs.map((x) => T.pt(x + rangeOf(rng, -4, 4), z + rangeOf(rng, -4.5, 4.5))));
  const past = (row, s) => { const c = s < 0 ? row[0] : row.at(-1); return [Math.round(c[0] + s * rangeOf(rng, 12, 22)), Math.round(c[1] + rangeOf(rng, -3, 3))]; }; // a little further than the last corner
  const long = rows.map((row, i) => road([...(i === 1 || out > 0 ? [past(row, -1)] : []), ...row, ...(i === 1 || out < 0 ? [past(row, 1)] : [])]));
  const cross = xs.map((_, i) => road([rows[0][i], rows[1][i]], 5, 'street'));
  T.lanes.push(...long, ...cross);
  T.lanes.push(road([north, T.join(long[0], north)]));
  // the slanted one: from the last corner of the street the way in belongs to
  const last = out > 0 ? rows[0].at(-1) : rows[0][0];
  T.lanes.push(road([last, away]));
  if (Math.abs(away[1] - last[1]) < 0.3 * Math.abs(away[0] - last[0]) || Math.abs(away[0] - last[0]) < 0.3 * Math.abs(away[1] - last[1])) return null;
  if (T.lanes.some((l) => l.p.some((c) => Math.hypot(c[0] - o.x, c[1] - o.z) > o.r + 1))) return null;
  T.track(foot, long.slice(0, 1).concat(T.lanes.filter((l) => l.name === 'road').slice(2)));
  const blocks = gaps.map((g) => Math.round(g * wide));

  // the market place: a block of its own, nothing but the church in it
  const i = T.int(0, gaps.length - 1), box = [rows[0][i], rows[0][i + 1], rows[1][i + 1], rows[1][i]], bx = box.map((c) => c[0]).sort((p, q) => p - q), bz = box.map((c) => c[1]).sort((p, q) => p - q);
  const market = { x0: bx[1] + 6, x1: bx[2] - 6, z0: bz[1] + 6, z1: bz[2] - 6 };
  if (market.x1 - market.x0 < 30 || market.z1 - market.z0 < 34 || market.x1 - market.x0 > 56) return null;
  const c = { kind: 'church', area: 'town', W: 12, D: 22, x: Math.round((market.x0 + market.x1) / 2 + rangeOf(rng, -4, 4)), z: Math.round((market.z0 + market.z1) / 2 + rangeOf(rng, -4, 4)), w: 12, d: 22, door: { axis: 'z', side: rng() < 0.5 ? 1 : -1 } };
  if (gapToLanes(c, T.lanes) < 6) return null;
  T.lots.push(c);
  T.greens.push([[market.x0, market.z0], [market.x1, market.z0], [market.x1, market.z1], [market.x0, market.z1]]);
  const round = [...long, ...cross], mid = [(market.x0 + market.x1) / 2, (market.z0 + market.z1) / 2];

  // supermarket with its car park, school, police
  const market2 = T.big('supermarket', 30, 20, 'town', round, (l) => {
    for (const g of rng() < 0.5 ? [1, -1] : [-1, 1]) { // 14 m of asphalt with bays, at one end of it
      const z = l.door.axis === 'z', p = z ? { x: l.x + g * 24, z: l.z, w: 14, d: 20 } : { x: l.x, z: l.z + g * 24, w: 20, d: 14 };
      if (!T.free(p, 2) || apart(p, l) < 1.5) continue;
      const m = z ? [0, l.door.side] : [l.door.side, 0];
      let len = 1;
      while (len < 14 && laneGap(T.lanes, p.x + m[0] * (10 + len), p.z + m[1] * (10 + len)) > 0) len++;
      const drive = { x: p.x + m[0] * (10 + len / 2), z: p.z + m[1] * (10 + len / 2), w: m[0] ? len : 6, d: m[0] ? 6 : len };
      if (len >= 14 || !T.lots.every((q) => apart(q, drive) >= 1)) continue;
      T.parks.push({ ...p, door: l.door }, drive);
      return true;
    }
    return false;
  });
  if (!market2 || !T.big('school', 34, 22, 'town', round) || !T.big('police', 12, 12, 'town', round, (l) => dist([l.x, l.z], mid) < 90)) return null;
  // shops round the market place first
  for (let k = T.int(5, 8), j = 0; j < k; j++) if (!T.big(SHOPS[j % 3], T.even(8, 12), T.even(8, 12), 'town', round, (l) => dist([l.x, l.z], mid) < 46 + j * 4)) return null;
  const left = T.int(40, 50) - T.lots.length;
  if (!T.houses(left, T.lanes.filter((l) => l.kind === 'asphalt'), 'town', { spread: 30, gap: [2, 3] })) return null;
  return T.done({ blocks, market });
}
