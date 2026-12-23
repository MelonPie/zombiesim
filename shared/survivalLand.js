// The landscape of Survival: a hamlet and a village on one side of a long ridge, a town on the other,
// a road through the one gap in it and a track over the top. Lakes, hills, woods, meadows and three
// houses far out. Only lines and circles; shared/survivalPlaces.js draws what stands in the places and
// shared/survival.js puts it all together.
//
// Drawn with the town in the south and the hamlet in the west, then turned by the seed. A draw that breaks
// a rule (`landProblems`) is thrown away and drawn again with the next numbers of the same seed.

import { makeRng } from './worldgen.js';
import { landHeight, terrainHeight } from './terrain.js';
import { DEG, stretches, lineDist, inWater } from './lanes.js';

export const EDGE = 320; // m from the middle to the edge of the map
const R = { hamlet: 60, village: 75, town: 125 }; // of the level ground
const OUT = 11; // of the level ground under a house far out
const ROAD = 6, TRACK = 2.5; // m wide
const STEEP = { road: 0.14, track: 0.4 }; // a little under what is allowed (1/6, 1/2): the ground blends where two of them meet
const TRIES = 400;

const r2 = (v) => +v.toFixed(2);
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const mixSeed = (seed) => Math.imul(seed ^ 0x9e3779b9, 2654435761) >>> 0; // close seeds must not begin alike

// `seed` draws the lines, `ground` (the seed of the world) is the one its rolling hills come from.
export function planLand(seed, ground = seed) {
  const rng = makeRng(mixSeed(seed)), why = {};
  for (let k = 0; k < TRIES; k++) {
    const P = drawLand(rng, ground), bad = typeof P === 'string' ? [P] : landProblems(P, ground);
    if (!bad.length) return Object.assign(P, { tries: k + 1, rng });
    why[bad[0]] = (why[bad[0]] || 0) + 1;
  }
  throw new Error(`no landscape for seed ${seed}: ${JSON.stringify(why)}`);
}

// Returns { land, bounds, places, lakes, roads, tracks, woods, meadows, spots }, or in one word what went wrong.
export function drawLand(rng, seed) {
  const range = (a, b) => a + rng() * (b - a), int = (a, b) => Math.floor(range(a, b + 1)), round = ([x, z]) => [Math.round(x), Math.round(z)];
  const polar = (o, a, r) => round([o.x + Math.cos(a) * r, o.z + Math.sin(a) * r]);
  // a line from a to b that swings to both sides
  const bend = (a, b, sway, seg = 46) => {
    const n = Math.max(1, Math.round(dist(a, b) / seg)), L = dist(a, b), n0 = [-(b[1] - a[1]) / L, (b[0] - a[0]) / L], p = [a];
    for (let i = 1; i < n; i++) { const o = range(-sway, sway); p.push(round([a[0] + ((b[0] - a[0]) * i) / n + n0[0] * o, a[1] + ((b[1] - a[1]) * i) / n + n0[1] * o])); }
    return [...p, b];
  };

  // ---- ridge and places ----
  const zr = int(-18, -4), ridge = { p: [], w: int(42, 48), h: r2(range(10.5, 13.8)), gap: null };
  for (let x = -470; x <= 470; x += 94) ridge.p.push([x + int(-14, 14), zr + int(-19, 19)]);
  const line = (x) => { const i = Math.max(1, ridge.p.findIndex((q) => q[0] > x)), [a, b] = [ridge.p[i - 1], ridge.p[i]]; return a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0]); };
  const place = (r, x, z) => ({ x, z, r, y: 0, gates: [] });
  const hamlet = place(R.hamlet, int(-218, -150), int(-222, -165)), village = place(R.village, int(135, 205), int(-215, -158)), town = place(R.town, int(-62, 62), 0);
  town.z = Math.max(...[-120, -60, 0, 60, 120].map((d) => Math.round(line(town.x + d)))) + ridge.w + R.town + int(6, 14);
  if (town.z + R.town > EDGE - 6) return 'the town over the edge';
  const xg = Math.round(town.x + range(-34, 34));
  ridge.gap = [xg, Math.round(line(xg)), int(11, 15)];

  // ---- the main road ----
  const gate = (o, x, z) => { const g = polar(o, Math.atan2(z - o.z, x - o.x), o.r); o.gates.push(g); return g; };
  const fork = round([xg + range(-30, 30), Math.min(-86, ridge.gap[1] - ridge.w - 30) + range(-26, 0)]);
  const west = [-EDGE, Math.round(hamlet.z + range(-26, 34))], east = [EDGE, Math.round(village.z + range(-34, 26))];
  const roads = [
    bend(west, gate(hamlet, west[0], hamlet.z + (west[1] - hamlet.z) * 0.5), 5), bend(gate(hamlet, ...fork), fork, 9), bend(fork, gate(village, ...fork), 9),
    bend(gate(village, east[0], village.z + (east[1] - village.z) * 0.5), east, 5),
    [...bend(fork, [xg, ridge.gap[1]], 5), ...bend([xg, ridge.gap[1]], gate(town, xg, town.z - 200), 4).slice(1)],
  ];
  const side = rng() < 0.5 ? -1 : 1, away = [side * EDGE, Math.round(town.z + range(-46, 46))];
  roads.push(bend(gate(town, away[0], town.z + (away[1] - town.z) * 0.6), away, 6));

  // ---- lakes: one at each place, on a side where no road runs ----
  const lakes = [], pads = [hamlet, village, town];
  const shoreOff = (l, x, z) => (Math.hypot((x - l.x) / l.rx, (z - l.z) / l.rz) - 1) * Math.min(l.rx, l.rz); // at least so many metres from the water
  for (const o of pads) {
    let l = null;
    for (let t = 0; t < 60 && !l; t++) {
      const long = range(24, o === town ? 42 : 36), wide = long * range(0.62, 0.9), a = range(0, 360) * DEG, turned = rng() < 0.5, rx = Math.round(turned ? wide : long), rz = Math.round(turned ? long : wide);
      const reach = 1 / Math.hypot(Math.cos(a) / rx, Math.sin(a) / rz), [x, z] = polar(o, a, o.r + range(18, 30) + reach), q = { x, z, rx, rz };
      if (Math.abs(x) + rx > EDGE - 8 || Math.abs(z) + rz > EDGE - 8 || ridge.p.some((p) => false) || lineDist(ridge.p, x, z) < ridge.w + Math.max(rx, rz) * 1.15) continue;
      if (pads.some((e) => circle(q, 1.42).some((c) => dist(c, [e.x, e.z]) < e.r + 4)) || roads.some((r) => !dry(r, q, 1.42, 12)) || lakes.some((e) => dist([e.x, e.z], [x, z]) < 100)) continue;
      l = q;
    }
    if (!l) return 'no lake';
    lakes.push(l);
  }

  // ---- hills, away from everything ----
  const hills = [];
  for (let t = 0, n = rng() < 0.5 ? 2 : 3; hills.length < n; t++) {
    if (t > 200) { if (hills.length >= 2) break; return 'no hills'; }
    const o = { x: int(-290, 290), z: int(-300, 300), rx: int(46, 72), rz: int(42, 60), h: r2(range(6.2, 8.8)) }, big = Math.max(o.rx, o.rz);
    if (lineDist(ridge.p, o.x, o.z) < ridge.w + big * 0.7 || pads.some((e) => dist([e.x, e.z], [o.x, o.z]) < e.r + big * 0.9) || lakes.some((l) => shoreOff(l, o.x, o.z) < big * 0.95)) continue;
    if (hills.some((e) => dist([e.x, e.z], [o.x, o.z]) < 130) || roads.some((r) => lineDist(r, o.x, o.z) < big * 0.75)) continue;
    hills.push(o);
  }

  // ---- woods and meadows ----
  const woods = [], meadows = [], open = (o, k) => pads.every((e) => dist([e.x, e.z], [o.x, o.z]) > e.r + Math.max(o.rx, o.rz) * k) && lakes.every((l) => shoreOff(l, o.x, o.z) > Math.max(o.rx, o.rz) * 0.6)
    && [...woods, ...meadows].every((e) => dist([e.x, e.z], [o.x, o.z]) > (Math.max(e.rx, e.rz) + Math.max(o.rx, o.rz)) * 0.85) && roads.every((r) => lineDist(r, o.x, o.z) > 14);
  const some = (list, n, size, k) => { for (let t = 0; t < 500 && list.length < n; t++) { const o = { x: int(-280, 280), z: int(-285, 285), rx: int(...size), rz: int(...size) }; if (Math.abs(o.x) + o.rx < EDGE - 4 && Math.abs(o.z) + o.rz < EDGE - 4 && open(o, k)) list.push(o); } };
  some(woods, int(4, 6), [34, 58], 0.72); some(meadows, int(3, 4), [26, 40], 0.95);
  if (woods.length < 4) return 'no woods';
  if (meadows.length < 3) return 'no meadows';

  // ---- the track over the ridge, and one to each of the three houses far out ----
  const tracks = [], spots = {};
  {
    const x = Math.round((hamlet.x + town.x) / 2 + range(-26, 26)), top = [x, Math.round(line(x))];
    if (Math.abs(x - xg) < 46) return 'the track in the gap';
    const p = [...bend(gate(hamlet, ...top), top, 6), ...bend(top, gate(town, ...top), 5).slice(1)];
    if (lakes.some((l) => !dry(p, l, 1.42, 10))) return 'the track in a lake';
    if (roads.some((r) => crossing(p, r) || lineDist(r, ...top) < 24)) return 'the track across a road';
    tracks.push(p);
  }
  const corners = roads.flatMap((r) => r.slice(1, -1)); // where a track may leave the road
  const far = { // where each of them would like to stand
    lookout: () => { const h = hills[int(0, hills.length - 1)]; return [h.x, h.z]; },
    lodge: () => { const w = woods[int(0, woods.length - 1)], a = range(0, 360) * DEG; return [w.x + Math.cos(a) * w.rx * 0.9, w.z + Math.sin(a) * w.rz * 0.9]; },
    lonely: () => [range(-280, 280), range(-285, 285)],
  };
  for (const [name, at] of Object.entries(far)) {
    let found = null;
    for (let t = 0; t < 90 && !found; t++) {
      const [x, z] = round(at()), o = { x, z };
      if (Math.abs(x) > EDGE - 24 || Math.abs(z) > EDGE - 24 || pads.some((e) => dist([e.x, e.z], [x, z]) < e.r + 44) || lakes.some((l) => Math.hypot((x - l.x) / l.rx, (z - l.z) / l.rz) < 1.42 + 18 / Math.min(l.rx, l.rz))) continue;
      if ([...roads, ...tracks].some((r) => lineDist(r, x, z) < 34) || Object.values(spots).some((s) => dist([s.x, s.z], [x, z]) < 90) || (name !== 'lookout' && lineDist(ridge.p, x, z) < ridge.w - 6)) continue;
      const from = corners.map((c) => [dist(c, [x, z]), c]).sort((a, b) => a[0] - b[0]).slice(0, 4);
      for (const [d, c] of from) {
        if (d > 210 || found) break;
        const foot = polar(o, Math.atan2(c[1] - z, c[0] - x), OUT - 2), p = bend(c, foot, 7, 40);
        if (lakes.some((l) => !dry(p, l, 1.42, 9)) || pads.some((e) => !far2(p, e, e.r + 6)) || [...roads, ...tracks].some((r) => crossing(p.map((q, i) => (i ? q : along(p[0], p[1], 9))), r) || !clearOf(p, r, 9))) continue;
        found = { x, z, track: p };
      }
    }
    if (!found) return `no place for the ${name}`;
    spots[name] = found; tracks.push(found.track);
  }

  // ---- turned by the seed ----
  const mx = rng() < 0.5 ? -1 : 1, mz = rng() < 0.5 ? -1 : 1, turn = ([x, z]) => [x * mx, z * mz], spin = (o) => { o.x *= mx; o.z *= mz; };
  for (const o of [...pads, ...lakes, ...hills, ...woods, ...meadows, ...Object.values(spots)]) spin(o);
  for (const o of pads) o.gates = o.gates.map(turn);
  ridge.p = ridge.p.map(turn); if (mx < 0) ridge.p.reverse();
  ridge.gap = [...turn(ridge.gap), ridge.gap[2]];
  const lines = { roads: roads.map((p) => p.map(turn)), tracks: tracks.map((p) => p.map(turn)) };
  for (const s of Object.values(spots)) s.track = s.track.map(turn);

  // ---- heights ----
  const bounds = { x0: -EDGE, z0: -EDGE, x1: EDGE, z1: EDGE }, land = { base: 1.2, amp: 3.8, bounds, ridge, hills, lakes, pads: [], roads: [] };
  const wild = (x, z) => landHeight(x, z, seed, { ...land, lakes: [], roads: [] });
  const level = (o) => Math.max(0.75, Math.round((wild(o.x, o.z) - 0.25) * 2) / 2 + 0.25); // so that rounding to voxels never flickers
  const all = [...pads.map((o) => ({ o, r: o.r })), ...Object.values(spots).map((o) => ({ o, r: OUT }))];
  for (const { o } of all) o.y = level(o);
  land.pads = all.map(({ o, r }) => ({ x: o.x, z: o.z, r, y: o.y }));
  land.roads = heights(lines, land.pads, wild);
  if (!land.roads) return 'too steep';
  return { land, bounds, places: { hamlet, village, town }, lakes, roads: lines.roads, tracks: lines.tracks, woods, meadows, spots };
}

// ---- small geometry ----

const circle = (l, k) => Array.from({ length: 32 }, (_, i) => [l.x + Math.cos((i * Math.PI) / 16) * l.rx * k, l.z + Math.sin((i * Math.PI) / 16) * l.rz * k]);
const walk = (p, f, step = 4) => stretches(p).every(([a, b]) => { const n = Math.max(1, Math.ceil(dist(a, b) / step)); for (let k = 0; k <= n; k++) if (!f(a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n)) return false; return true; });
// Does the line stay out of the lake: where its shore has become the land around (k), and `m` metres off the water?
const dry = (p, l, k, m) => walk(p, (x, z) => Math.hypot((x - l.x) / l.rx, (z - l.z) / l.rz) > k && !inWater(l, x, z, m));
const far2 = (p, o, r) => walk(p, (x, z) => Math.hypot(x - o.x, z - o.z) > r);
const along = (a, b, m) => { const L = dist(a, b); return [a[0] + ((b[0] - a[0]) * m) / L, a[1] + ((b[1] - a[1]) * m) / L]; };
// A track keeps off another line except where it leaves it.
const clearOf = (p, r, m) => walk(p, (x, z) => { const d = Math.hypot(x - p[0][0], z - p[0][1]); return lineDist(r, x, z) > Math.min(m, d * 0.45 - 1); });
function crossing(p, r) {
  const turn = (a, b, c) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
  return stretches(p).some(([a, b]) => stretches(r).some(([c, d]) => turn(a, b, c) * turn(a, b, d) < 0 && turn(c, d, a) * turn(c, d, b) < 0));
}

// ---- how high the roads lie ----

// All of them as one net of corners 12 m apart: first as high as the ground, those at a place fixed to
// its height; then every piece that is too steep pulls its two ends together, until none is.
function heights({ roads, tracks }, pads, wild) {
  const nodes = new Map(), edges = [], out = [];
  const node = (x, z) => {
    const k = `${x},${z}`;
    if (!nodes.has(k)) { const o = pads.find((q) => Math.hypot(x - q.x, z - q.z) < q.r + 6); nodes.set(k, { y: o ? o.y : wild(x, z), fixed: !!o }); }
    return nodes.get(k);
  };
  for (const [list, w, steep] of [[roads, ROAD, STEEP.road], [tracks, TRACK, STEEP.track]]) for (const line of list) {
    const p = [];
    for (const [a, b] of stretches(line)) { const n = Math.max(1, Math.ceil(dist(a, b) / 12)); for (let k = p.length ? 1 : 0; k <= n; k++) p.push(k === n ? b : k ? [r2(a[0] + ((b[0] - a[0]) * k) / n), r2(a[1] + ((b[1] - a[1]) * k) / n)] : a); }
    const ends = p.map(([x, z]) => node(x, z));
    for (let i = 1; i < p.length; i++) edges.push([ends[i - 1], ends[i], dist(p[i - 1], p[i]) * steep]);
    out.push({ p, w, ends });
  }
  for (let k = 0, wrong = true; wrong; k++) {
    if (k > 1500) return null;
    wrong = false;
    for (const [a, b, most] of edges) {
      const over = Math.abs(b.y - a.y) - most;
      if (over < 0.003) continue;
      wrong = true;
      if (a.fixed && b.fixed) return null;
      const s = Math.sign(b.y - a.y), pa = a.fixed ? 0 : b.fixed ? 1 : 0.5;
      a.y += s * over * pa; b.y -= s * over * (1 - pa);
    }
  }
  return out.map(({ p, w, ends }) => ({ p, w, y: ends.map((e) => r2(e.y)) }));
}

// What is wrong with a landscape: empty when all rules hold.
export function landProblems(P, seed) {
  const out = [], { land, places, lakes } = P, h = (x, z) => landHeight(x, z, seed, land), steep = (p) => { let last = null, worst = 0; walk(p, (x, z) => { const y = h(x, z); if (last) { const d = Math.hypot(x - last[0], z - last[1]); if (d > 1) worst = Math.max(worst, Math.abs(y - last[2]) / d); } last = [x, z, y]; return true; }, 2); return worst; };
  for (const r of P.roads) if (steep(r) > 0.16) out.push('a steep road');
  for (const r of P.tracks) if (steep(r) > 0.47) out.push('a steep track');
  for (const r of P.roads) for (let i = 2; i < r.length; i++) { const t = Math.abs(Math.atan2(r[i][1] - r[i - 1][1], r[i][0] - r[i - 1][0]) - Math.atan2(r[i - 1][1] - r[i - 2][1], r[i - 1][0] - r[i - 2][0])); if (Math.min(t, 2 * Math.PI - t) > 50 * DEG) out.push('a sharp turn'); }
  for (const l of lakes) if (h(l.x, l.z) > -4.5) out.push('a shallow lake');
  for (const o of Object.values(places)) if (Math.abs(h(o.x, o.z) - o.y) > 1e-6) out.push('a place that is not level');
  if (h(...land.ridge.gap) > 3.4) out.push('no gap');
  if (out.length) return out;
  const t = { sea: false, land }, g = (x, z) => terrainHeight(x, z, seed, t);
  // no slope anybody would have to jump, and no hollow outside the lakes deep enough for water
  for (let x = land.bounds.x0 - 20; x <= land.bounds.x1 + 20; x += 4) {
    for (let z = land.bounds.z0 - 20; z <= land.bounds.z1 + 20; z += 4) {
      const y = g(x, z);
      if (Math.abs(g(x + 1, z) - y) > 0.96 || Math.abs(g(x, z + 1) - y) > 0.96) return ['a cliff'];
      if (y < -1.6 && !lakes.some((l) => inWater(l, x, z, 8))) return ['a puddle'];
    }
  }
  return out;
}
