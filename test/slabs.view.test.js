// The picture of the pavements (#45): slabs, kerb stones and edging cut along the true lines.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { generateWorld } from '../shared/survival.js';
import { generateVillageWorld, generateHordeWorld } from '../shared/worldgen.js';
import { V, vkey, makeVoxContext, columnInfo, surfaceVyTerrain } from '../shared/voxel.js';
import { SLAB, KERB, slabKey, slabIn, slabTop } from '../shared/slabs.js';

register(`data:text/javascript,${encodeURIComponent(`export const resolve = (s, c, next) =>
  next(s.startsWith('@shared/') ? '${new URL('../shared/', import.meta.url).href}' + s.slice(8) : s, c);
export const load = async (u, c, next) => { const r = await next(u, c); return u.includes('/client/') ? { ...r, source: 'import.meta.env ??= { BASE_URL: "/" };' + r.source } : r; };`)}`);
const px = new Proxy({}, { get: (_, k) => (k === 'getImageData' || k === 'createImageData' ? (a, b, w, h) => ({ data: new Uint8ClampedArray(4 * (w || a) * (h || b)).fill(90) }) : /Gradient/.test(k) ? () => ({ addColorStop() {} }) : () => {}), set: () => true });
globalThis.Image ??= class { set src(_) { queueMicrotask(() => this.onerror?.()); } };
globalThis.document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => px, style: {} }) };
const { buildSlabs } = await import('../client/render/slabMesh.js');
const { ChunkedVoxelWorld } = await import('../client/render/voxelworld.js');
const { layerOf } = await import('../client/render/tiles.js');

const FLAT = { hill: { x: 0, z: 0, r: 300, h: 3.25, flat: 250 }, sea: false };
const ROAD = { kind: 'asphalt', w: 6, walk: 2, p: [[-20, 0.1], [20, 0.1]] };
const g = (surfaceVyTerrain(0, 0, 1, FLAT) + 1) * V;
const flat = (o = {}) => makeVoxContext({ buildings: [], seed: 1, destroyed: new Set(), terrain: FLAT, lanes: [ROAD], ...o });
const of = (v, gx, gz, n, cracked) => buildSlabs(v, (x, z) => columnInfo(v, x, z), gx, gz, n, cracked);
import { openHeight } from '../shared/smooth.js';
const near = (a, b, by, what = '') => assert.ok(Math.abs(a - b) <= by, `${what}: ${a} is not ${b} (+-${by})`);

// triangles of the stones: { P: three points, n: normal }
const trisOf = ({ p, n }) => { const out = []; for (let i = 0; i < p.length; i += 9) out.push({ P: [0, 3, 6].map((k) => p.slice(i + k, i + k + 3)), n: n.slice(i, i + 3) }); return out; };
const flatArea = (P) => { let a = 0; for (let i = 0; i < P.length; i++) { const p = P[i], q = P[(i + 1) % P.length]; a += p[2] * q[0] - p[0] * q[2]; } return a / 2; };
const paved = ({ tops: { p, i } }) => { const out = []; for (let k = 0; k < i.length; k += 3) out.push([0, 1, 2].map((q) => p.slice(i[k + q] * 3, i[k + q] * 3 + 3))); return out; };
const area = (m) => paved(m).reduce((s, P) => s + flatArea(P), 0) + trisOf(m.stones).filter((t) => t.n[1] > 0.5).reduce((s, t) => s + flatArea(t.P), 0);
const upward = (m) => [...paved(m), ...trisOf(m.stones).filter((t) => t.n[1] > 0.5).map((t) => t.P)];

const sum = (a, b) => ({ tops: { p: [...a.tops.p, ...b.tops.p], i: [...a.tops.i, ...b.tops.i.map((k) => k + a.tops.p.length / 3)] }, stones: { p: [...a.stones.p, ...b.stones.p], n: [...a.stones.n, ...b.stones.n], u: [...a.stones.u, ...b.stones.u] } });
const inFour = (v, gx, gz) => [[0, 0], [16, 0], [0, 16], [16, 16]].map(([i, j]) => of(v, gx + i, gz + j, 16)).reduce(sum);

test('it covers what is high, and nothing else', () => {
  for (const [name, L] of [['survival 31802', generateWorld(31802)], ['survival 7', generateWorld(7)], ['village 5', generateVillageWorld(5)], ['horde', generateHordeWorld(7331)]]) {
    const v = makeVoxContext({ buildings: L.buildings, seed: L.seed, destroyed: new Set(), terrain: L.terrain, paint: L.paint, lanes: L.lanes });
    const chunks = new Map();
    for (const [k, c] of v.paint) { if (c !== 'paving') continue; const gx = Math.round(k / 131071), gz = k - gx * 131071, cx = Math.floor(gx / 16), cz = Math.floor(gz / 16), ck = `${cx},${cz}`; chunks.set(ck, (chunks.get(ck) || 0) + 1); }
    const some = [...chunks].filter(([, n]) => n > 40 && n < 200).map(([k]) => k.split(',').map(Number)), step = Math.max(1, Math.floor(some.length / 10));
    let mesh = 0, high = 0;
    for (const [cx, cz] of some.filter((_, i) => i % step === 0).slice(0, 10)) {
      let n = 0;
      for (let i = 0; i < 160; i++) for (let j = 0; j < 160; j++) { const x = cx * 8 + (i + 0.5) * 0.05, z = cz * 8 + (j + 0.5) * 0.05; if (slabTop(v, columnInfo(v, Math.floor(x / V), Math.floor(z / V)), x, z)) n++; }
      const a = area(of(v, cx * 16, cz * 16, 16));
      near(a, n * 0.0025, 0.35, `${name} ${cx},${cz}`); // m2 of 64
      mesh += a; high += n * 0.0025;
    }
    assert.ok(some.length >= 10); near(mesh / high, 1, 0.01, name);
  }
});

test('one field of 32 blocks is as large as four of 16', () => {
  const v = flat({ lanes: [{ ...ROAD, p: [[-20, -7], [20, 9]] }], paint: [[2, 5, 4, 12, 'paving'], [-5, 0, -1, 3, 'asphalt']] });
  near(area(of(v, -16, -16, 32)), area(inFour(v, -16, -16)), 1e-6);
});

test('closed: every edge has a partner or a side under it', () => {
  const v = flat({ lanes: [{ ...ROAD, p: [[-20, -7], [20, 9]] }], paint: [[2, 5, 4, 12, 'paving'], [-5, 0, -1, 3, 'asphalt'], [4, 9, 7, 12, 'paving']] });
  const dug = columnInfo(v, 5, 21); v.destroyed.add(slabKey(dug, 5, 21));
  const m = inFour(v, -16, 0), name = (p) => p.map((q) => q.toFixed(5)).join(','), edges = new Map();
  for (const T of upward(m)) {
    if (Math.abs(flatArea(T)) < 1e-9) continue;
    for (let i = 0; i < 3; i++) { const a = T[i], b = T[(i + 1) % 3]; if (name(a) === name(b)) continue; const k = name(a) + ' ' + name(b), r = name(b) + ' ' + name(a); if (edges.get(r)) edges.set(r, edges.get(r) - 1); else edges.set(k, (edges.get(k) || 0) + 1); }
  }
  const sides = new Set();
  for (const { P, n } of trisOf(m.stones)) if (n[1] === 0) for (let i = 0; i < 3; i++) sides.add(name(P[i]) + ' ' + name(P[(i + 1) % 3])); // the top edge runs the other way round
  // An edging stone may end in the middle of the edge of a path: what has no partner of its own size lies along others.
  const left = [...edges].filter(([, n]) => n > 0).map(([k]) => k.split(' ').map((q) => q.split(',').map(Number)));
  const on = ([a, b], x, z) => { const l = Math.hypot(b[0] - a[0], b[2] - a[2]), t = ((x - a[0]) * (b[0] - a[0]) + (z - a[2]) * (b[2] - a[2])) / l; return Math.abs((x - a[0]) * (b[2] - a[2]) - (z - a[2]) * (b[0] - a[0])) / l < 1e-4 && t > -1e-4 && t < l + 1e-4; };
  let alone = 0; const open = [];
  for (const [a, b] of left) {
    const rim = (f) => f(a) && f(b);
    if (rim((q) => Math.abs(q[0] + 8) < 1e-4) || rim((q) => Math.abs(q[0] - 8) < 1e-4) || rim((q) => Math.abs(q[2]) < 1e-4) || rim((q) => Math.abs(q[2] - 16) < 1e-4)) continue; // goes on outside of the field
    alone++;
    if (sides.has(`${name(b)} ${name(a)}`)) continue;
    for (const t of [0.1, 0.5, 0.9]) {
      const x = a[0] + (b[0] - a[0]) * t, z = a[2] + (b[2] - a[2]) * t;
      if (!left.some(([c, d]) => (d[0] - c[0]) * (b[0] - a[0]) + (d[2] - c[2]) * (b[2] - a[2]) < 0 && on([c, d], x, z))) { open.push(`${name(a)} ${name(b)}`); break; }
    }
  }
  assert.ok(alone > 50, `${alone}`); assert.deepEqual(open, []);
});

test('no side where two paved squares meet', () => {
  const v = flat({ lanes: undefined, paint: [[0, 0, 4, 2, 'paving'], [0, 2, 4, 4, 'paving']] }), m = of(v, -2, -2, 16);
  near(area(m), 16, 1e-9);
  const S = trisOf(m.stones).filter((t) => t.n[1] === 0);
  for (const { P } of S) assert.ok(!P.every((p) => Math.abs(p[2] - 2) < 1e-6), 'a side along the seam');
  assert.equal(trisOf(m.stones).filter((t) => t.n[1] === 1).length, 0, 'and no kerb nor edging, there is no road');
  near(S.reduce((s, { P: [a, b, c] }) => s + Math.hypot(...[0, 1, 2].map((i) => { const j = (i + 1) % 3, k = (i + 2) % 3; return (b[j] - a[j]) * (c[k] - a[k]) - (b[k] - a[k]) * (c[j] - a[j]); })) / 2, 0), 16 * (SLAB + SINK), 1e-6, 'sides all round');
});

test('the kerb: 15 cm along the road, its front on the line', () => {
  const m = of(flat(), -16, 0, 16), T = trisOf(m.stones); // the road ends at z 3.1, the grass begins at 5.1
  const tops = T.filter((t) => t.n[1] === 1), kerb = tops.filter((t) => t.P.every((p) => p[2] < 4)), edging = tops.filter((t) => t.P.every((p) => p[2] > 4));
  assert.equal(kerb.length + edging.length, tops.length);
  near(Math.min(...kerb.flatMap((t) => t.P.map((p) => p[2]))), 3.1, 0.01); near(Math.max(...kerb.flatMap((t) => t.P.map((p) => p[2]))), 3.1 + KERB, 0.01);
  near(kerb.reduce((s, t) => s + flatArea(t.P), 0), 8 * KERB, 0.01); near(edging.reduce((s, t) => s + flatArea(t.P), 0), 8 * 0.07, 0.01);
  const front = T.filter((t) => t.n[2] < -0.9);
  near(front.reduce((s, t) => s + (Math.max(...t.P.map((p) => p[0])) - Math.min(...t.P.map((p) => p[0]))), 0) / 2, 8, 0.01, 'all along');
  for (const { P } of front) for (const p of P) { near(p[2], 3.1, 0.01); assert.ok(p[1] > g - SINK - 1e-9 && p[1] < g + SLAB + 1e-9); }
});

test('no stones along a track or a country road', () => {
  for (const o of [{ lanes: [{ ...ROAD, walk: 0 }] }, { lanes: [{ kind: 'gravel', w: 3, walk: 0, p: ROAD.p }] }]) {
    const m = of(flat(o), -16, 0, 16); assert.deepEqual([m.tops.p.length, m.stones.p.length], [0, 0]);
  }
  // a gravel way through a pavement cuts the slab, without a kerb
  const m = of(flat({ paint: [[-5, 0, -2, 8, 'gravel']] }), -10, 8, 5), at = trisOf(m.stones).filter((t) => t.n[1] === 1 && t.P.every((p) => p[2] > 3.3 && p[2] < 5));
  assert.equal(at.length, 0);
});

test('dug up: four sides, nothing in it, the others as they were', () => {
  const v = flat({ lanes: undefined, paint: [[0, 0, 6, 6, 'paving']] }), before = of(v, 0, 0, 12), ci = columnInfo(v, 5, 5);
  v.destroyed.add(slabKey(ci, 5, 5));
  const m = of(v, 0, 0, 12), inside = (P) => P.every((p) => p[0] >= 2.5 && p[0] <= 3 && p[2] >= 2.5 && p[2] <= 3);
  near(area(before) - area(m), 0.25, 1e-9); assert.equal(paved(m).filter(inside).length, 0);
  const sides = trisOf(m.stones).filter((t) => t.n[1] === 0 && inside(t.P));
  assert.deepEqual([...new Set(sides.map((t) => t.n.map((x) => Math.round(x)).join()))].sort(), ['-1,0,0', '0,0,-1', '0,0,1', '1,0,0']);
  v.destroyed.clear(); v.destroyed.add(vkey(5, ci.tVy, 5));
  near(area(of(v, 0, 0, 12)), 36 - 0.25, 1e-9, 'the same without the block');
});

const SINK = 0.05; // the sides reach that far into the ground
test('slabs lie on the smooth ground, everywhere 10 cm over it', () => {
  for (const [name, L] of [['survival 31802', generateWorld(31802)], ['survival 7', generateWorld(7)], ['horde', generateHordeWorld(7331)]]) {
    const v = makeVoxContext({ buildings: L.buildings, seed: L.seed, destroyed: new Set(), terrain: L.terrain, paint: L.paint, lanes: L.lanes }), chunks = new Set();
    for (const [k, c] of v.paint) if (c === 'paving') { const gx = Math.round(k / 131071), gz = k - gx * 131071; chunks.add(`${Math.floor(gx / 16)},${Math.floor(gz / 16)}`); }
    const all = [...chunks].map((k) => k.split(',').map(Number)); let n = 0, steep = 0;
    for (const [cx, cz] of all.filter((_, i) => i % Math.ceil(all.length / 60) === 0)) {
      const m = of(v, cx * 16, cz * 16, 16);
      for (const P of upward(m)) {
        for (const p of P) { n++; near(p[1], openHeight(v, p[0], p[2]) + SLAB, 1e-6, `${name} ${p}`); }
        const x = (P[0][0] + P[1][0] + P[2][0]) / 3, z = (P[0][2] + P[1][2] + P[2][2]) / 3;
        near((P[0][1] + P[1][1] + P[2][1]) / 3, openHeight(v, x, z) + SLAB, 0.03, `${name}, between the corners at ${x},${z}`);
        if (Math.max(...P.map((p) => p[1])) - Math.min(...P.map((p) => p[1])) > 0.02) steep++;
      }
      for (const { P, n: q } of trisOf(m.stones)) if (Math.abs(q[1]) < 1e-9) for (const p of P) { const h = p[1] - openHeight(v, p[0], p[2]); assert.ok(Math.abs(h - SLAB) < 1e-6 || Math.abs(h + SINK) < 1e-6, `${name} side at ${h}`); }
    }
    assert.ok(n > 2000, `${n}`); if (name === 'horde') assert.ok(steep > 20, `${name}: ${steep} on a slope`);
  }
});

test('no slab over a gone block, one over a worn block stays, with an underside', () => {
  const v = flat({ lanes: undefined, paint: [[0, 0, 6, 6, 'paving']] }), ci = columnInfo(v, 5, 5), over = (m) => upward(m).some((P) => P.every((p) => p[0] >= 2.5 && p[0] <= 3 && p[2] >= 2.5 && p[2] <= 3));
  assert.ok(over(of(v, 0, 0, 12)));
  v.health.set(vkey(5, ci.tVy, 5), 0.3);
  const m = of(v, 0, 0, 12); assert.ok(over(m));
  near(trisOf(m.stones).filter((t) => t.n[1] === -1).reduce((s, t) => s - flatArea(t.P), 0), 9 * 0.25, 1e-6);
  v.destroyed.add(vkey(5, ci.tVy, 5)); assert.ok(!over(of(v, 0, 0, 12)));
});

test('stones have joints every half a metre, along the whole lane', () => {
  const m = of(flat({ lanes: [{ ...ROAD, p: [[-20, 0.1], [-3.3, 0.1], [20, 0.1]] }] }), -16, 0, 32), { p, u } = m.stones;
  for (let i = 0; i < p.length / 3; i++) if (p[i * 3 + 2] < 4) near(u[i * 2] * 2, p[i * 3] + 20, 1e-6, 'the place along the kerb, over a bend too');
});

test('cracks lie on what is left of a cell at the border', () => {
  const v = flat(), m = of(v, 0, 0, 16, (gx, gz) => gx === 3 && gz === 6); // paved, but its first 10 cm are road
  assert.equal(m.cracks.length, 1); const [{ gx, gz, polys: seen }] = m.cracks, polys = seen.map((P) => P.map((q) => [q.x, q.y, q.z]));
  assert.deepEqual([gx, gz], [3, 6]); near(polys.reduce((s, P) => s + flatArea(P), 0), 0.5 * 0.4, 1e-3);
  assert.equal(polys.flat().every((q) => Math.abs(q[1] - g - SLAB) < 1e-9), true);
});

// ---- in the chunk ----
const chunk = (v, health) => { const w = new ChunkedVoxelWorld({ add() {}, remove() {} }, v), ch = {}; if (health) w.setHealth(health); w._buildChunk(ch, 0, 0); return ch; };
const topsAt = (ch, x, z, y) => { // the layers of the upward faces over a point
  const P = ch.earth.geometry.attributes.position, L = ch.earth.geometry.attributes.lay, I = ch.earth.geometry.index, N = ch.earth.geometry.attributes.normal, out = [];
  for (let i = 0; i < I.count; i += 3) {
    const t = [0, 1, 2].map((k) => I.getX(i + k)); if (N.getY(t[0]) < 0.99 || Math.abs(P.getY(t[0]) - y) > 1e-4) continue;
    const s = t.map((a, k) => { const b = t[(k + 1) % 3]; return (P.getX(b) - P.getX(a)) * (z - P.getZ(a)) - (P.getZ(b) - P.getZ(a)) * (x - P.getX(a)); });
    if (s.every((q) => q <= 0) || s.every((q) => q >= 0)) out.push([0, 1, 2, 3].map((c) => L.array[t[0] * 4 + c]));
  }
  return out;
};
test('the chunk: paving on the slab, bare earth where it is gone, a crisp road beside it', () => {
  const v = flat(), L = layerOf, at = [2.27, 4.26];
  let ch = chunk(v);
  assert.deepEqual(topsAt(ch, ...at, g + SLAB), [[L('paving'), -1, -1, 0]]);
  assert.ok(ch.slabs.castShadow && ch.slabs.receiveShadow);
  const [edge] = topsAt(ch, 2.26, 3.05, g);
  assert.deepEqual(edge, [L('paving'), L('asphalt'), -1, 1], 'nothing frays under the kerb');
  assert.deepEqual(topsAt(ch, 2.26, 5.45, g), [[L('grass'), -1, -1, 0]], 'grass beyond the edging');
  const ci = columnInfo(v, 4, 8); v.destroyed.add(slabKey(ci, 4, 8));
  ch = chunk(v);
  assert.deepEqual(topsAt(ch, ...at, g + SLAB), []); assert.deepEqual(topsAt(ch, ...at, g), [[L('earth'), -1, -1, 0]]);
  v.destroyed.add(slabKey(ci, 4, 6)); ch = chunk(v);
  assert.deepEqual(topsAt(ch, 2.26, 3.05, g)[0], [L('earth'), L('asphalt'), -1, 1], 'the part of the road stays');
  assert.ok(slabIn(v, columnInfo(v, 5, 6), 5, 6));
});
test('the chunk: a damaged slab has cracks on top', () => {
  const v = flat(), ci = columnInfo(v, 4, 8);
  assert.ok(!chunk(v).crack);
  const ch = chunk(v, new Map([[slabKey(ci, 4, 8), 0.5]])), p = ch.crack.geometry.attributes.position;
  for (let i = 0; i < p.count; i++) near(p.getY(i), g + SLAB, 0.02);
  assert.ok(p.count >= 6);
});
