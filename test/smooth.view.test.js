// What one sees of the smooth ground (#49): client/render/groundMesh.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './viewHelpers.js';
import { V, vkey, columnInfo, supportY, footing, isGround, solidVoxel, buildingAtCell } from '../shared/voxel.js';
import { openHeight, touchedAt, fieldAt } from '../shared/smooth.js';
import { coverIndex, coverField, bedOf, withBed } from '../shared/covers.js';
import { slabTop } from '../shared/slabs.js';
import { groundMaterial } from '../shared/blocks.js';
import { World } from '../server/World.js';
import { layoutOf, ctxOf, flatCtx, worldOf, rng } from './smoothHelpers.js';
const { buildGround } = await import('../client/render/groundMesh.js');
const { ChunkedVoxelWorld } = await import('../client/render/voxelworld.js');
const { layerOf } = await import('../client/render/tiles.js');

const N = 16;
const cols = (v) => { const m = new Map(); return (gx, gz) => { const k = gx * 131071 + gz; let c = m.get(k); if (!c) m.set(k, (c = columnInfo(v, gx, gz))); return c; }; };
const ground = (v, cx, cz, o = {}) => { const index = coverIndex((v.paintList || []).filter((r) => r[4] !== 'paving'), (v.lanes || []).map((l) => ({ ...l, walk: 0 }))); return buildGround(v, cols(v), cx * N, cz * N, N, { covers: coverField(index, cx * N, cz * N, N), ...o }); };
const tris = (g) => { const out = []; for (let t = 0; t < g.i.length; t += 3) out.push([0, 1, 2].map((k) => { const at = g.i[t + k] * 3; return [g.p[at], g.p[at + 1], g.p[at + 2]]; })); return out; };
// height of the highest triangle over (x, z)
const over = (list, x, z) => {
  let y = -Infinity;
  for (const [a, b, c] of list) {
    const d = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]); if (Math.abs(d) < 1e-12) continue;
    const s = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / d, t = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / d;
    if (s > -1e-9 && t > -1e-9 && s + t < 1 + 1e-9) y = Math.max(y, a[1] * s + b[1] * t + c[1] * (1 - s - t));
  }
  return y;
};
const MIDDLE = { 'survival 31802': [24, -139], 'horde 7331': [30, 30], 'village 5': [20, 30] };
const chunksRound = ([x, z], n) => { const cx = Math.floor(x / 8), cz = Math.floor(z / 8), out = []; for (let i = 0; i < n; i++) out.push([cx + (i % 4) - 1, cz + Math.floor(i / 4) - 1]); return out; };
const dug = (name) => { // blows and blasts, over the middle and over a border and a corner of chunks
  const w = worldOf(name, { water: false }), [x0, z0] = MIDDLE[name], r = rng(31), bx = Math.floor(x0 / 8) * 8 + 8, bz = Math.floor(z0 / 8) * 8 + 8;
  for (const [x, z] of [[bx, bz], [bx, bz - 4], [x0 - 5, z0 + 1]]) w.explode(x, w.supportHeight(x, z, openHeight(w.vctx, x, z) + 0.7), z);
  for (let i = 0; i < 100; i++) { const x = x0 + (r() - 0.5) * 20, z = z0 + (r() - 0.5) * 20; w._damageAimedBlock({ x, y: w.supportHeight(x, z, openHeight(w.vctx, x, z) + 0.7) + 1.5, z }, { x: r() - 0.5, y: -1, z: r() - 0.5 }, 4, 34); }
  return w.vctx;
};

for (const name of Object.keys(MIDDLE)) test(`it is what one stands on: ${name}`, () => {
  for (const [what, v] of [['new', ctxOf(layoutOf(name))], ['dug', dug(name)]]) {
    const r = rng(17); let plain = 0, holes = 0;
    for (const [cx, cz] of chunksRound(MIDDLE[name], 10)) {
      const list = tris(ground(v, cx, cz));
      for (let i = 0; i < 200; i++) {
        const x = (cx + r()) * 8, z = (cz + r()) * 8, gx = Math.floor(x / V), gz = Math.floor(z / V), ci = columnInfo(v, gx, gz);
        if (ci.b) continue;
        const y = over(list, x, z), at = `${what} ${x},${z}: drawn at ${y}`;
        if (!touchedAt(v, gx, gz)) { plain++; assert.ok(Math.abs(y - openHeight(v, x, z)) < 0.02, `${at}, open ${openHeight(v, x, z)}`); continue; }
        const f = footing(v, x, z, openHeight(v, x, z) + 0.1);
        if (Math.abs(fieldAt(v, x, f.y, z)) > 0.02 || (f.y < y - 0.3)) continue; // held back from the wall of a hole on purpose
        holes++; assert.ok(Math.abs(y - (f.y - (v.slabs ? slabTop(v, ci, x, z) : 0))) < 0.06, `${at}, support ${f.y}`);
      }
    }
    assert.ok(plain > 500 && (what === 'new' || holes > 150), `${what}: ${plain} ${holes}`);
  }
});

// Every edge of a triangle has one partner, but for those on the outer border and on the footprint of a building.
const key = (p) => p.map((v) => Math.round(v * 2e4)).join();
function loose(v, list) {
  const n = new Map();
  for (const t of list) { const k = t.map(key); if (new Set(k).size < 3) continue; for (let i = 0; i < 3; i++) { const a = k[i], b = k[(i + 1) % 3], back = `${b}|${a}`; if (n.get(back)) n.set(back, n.get(back) - 1); else n.set(`${a}|${b}`, (n.get(`${a}|${b}`) || 0) + 1); } }
  return [...n].filter(([, c]) => c > 0).map(([k]) => k.split('|').map((p) => p.split(',').map((q) => q / 2e4)));
}
const onHouse = (v, [a, b]) => { const x = (a[0] + b[0]) / 2, z = (a[2] + b[2]) / 2, cells = new Set([[1e-3, 1e-3], [-1e-3, 1e-3], [1e-3, -1e-3], [-1e-3, -1e-3]].map(([i, j]) => !!buildingAtCell(v, Math.floor((x + i) / V), Math.floor((z + j) / V)))); return cells.has(true); };
test('closed: over cells, chunks and holes', () => {
  { const v = flatCtx(), list = tris(ground(v, 0, 0)); assert.equal(loose(v, list).length, 4 * N); assert.equal(loose(v, list.slice(1)).length, 4 * N + 3 - 2, 'a missing triangle is noticed'); }
  for (const name of Object.keys(MIDDLE)) for (const [what, v] of [['new', ctxOf(layoutOf(name))], ['dug', dug(name)]]) {
    const all = chunksRound(MIDDLE[name], 16), xs = all.map((c) => c[0]), zs = all.map((c) => c[1]), box = [Math.min(...xs) * 8, Math.min(...zs) * 8, Math.max(...xs) * 8 + 8, Math.max(...zs) * 8 + 8];
    const rim = ([a, b]) => [0, 2].some((k) => a[k] === b[k] && (a[k] === box[k === 0 ? 0 : 1] || a[k] === box[k === 0 ? 2 : 3]));
    const open = loose(v, all.flatMap(([cx, cz]) => tris(ground(v, cx, cz)))).filter((e) => !rim(e) && !onHouse(v, e));
    assert.equal(open.length, 0, `${name}, ${what}: ${open.length} open, such as ${JSON.stringify(open.slice(0, 3))}`);
  }
});

test('triangles look outwards', () => {
  const v = dug('horde 7331');
  for (const [cx, cz] of chunksRound(MIDDLE['horde 7331'], 8)) for (const [a, b, c] of tris(ground(v, cx, cz))) {
    const n = [(b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]), (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]), (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])], l = Math.hypot(...n);
    if (l < 1e-3) continue;
    const m = [0, 1, 2].map((k) => (a[k] + b[k] + c[k]) / 3), at = (s) => fieldAt(v, m[0] + (n[0] / l) * s, m[1] + (n[1] / l) * s, m[2] + (n[2] / l) * s);
    if (buildingAtCell(v, Math.floor(m[0] / V), Math.floor(m[2] / V))) continue;
    assert.ok(at(0.06) < at(-0.06) + 1e-6, `${m}`);
  }
});

test('no place at the foot of a wall where one looks through', () => {
  // from outside, slantwise down at the foot of the wall: ground or building, dug or not
  const L = layoutOf('survival 7');
  const w = worldOf('survival 7', { water: false }), houses = Object.values(L.buildings).slice(0, 5), r = rng(3);
  for (const b of houses) for (let i = 0; i < 8; i++) { const v = b.vox, gx = v.gx0 + Math.floor(r() * v.nx), gz = i % 2 ? v.gz0 - 1 : v.gz0 + v.nz; for (let k = 0; k < 1 + r() * 3; k++) w.damageGround(gx, v.baseVy - k, gz, 20 + r() * 300); }
  for (const v of [ctxOf(L), w.vctx]) for (const b of houses) {
    const q = b.vox, meshes = new Map();
    const scene = { add() {}, remove() {} }, W = new ChunkedVoxelWorld(scene, v);
    if (v.destroyed.size) W.markDirtyByKeys(v.destroyed);
    const chunk = (x, z) => { const k = [Math.floor(x / 8), Math.floor(z / 8)], id = k.join(); if (!meshes.has(id)) { const ch = {}; W._buildChunk(ch, ...k); const list = []; for (const m of [ch.earth, ch.wood, ch.slabs]) if (m) { const p = m.geometry.attributes.position.array, ix = m.geometry.index?.array || Array.from({ length: p.length / 3 }, (_, i) => i); for (let t = 0; t < ix.length; t += 3) list.push([0, 1, 2].map((e) => [p[ix[t + e] * 3], p[ix[t + e] * 3 + 1], p[ix[t + e] * 3 + 2]])); } meshes.set(id, list); } return meshes.get(id); };
    for (let i = 0; i < 40; i++) {
      const x = (q.gx0 + r() * q.nx) * V, side = i % 2 ? 1 : -1, z = (side > 0 ? q.gz0 + q.nz : q.gz0) * V, y = (q.baseVy + 1) * V;
      const o = [x, y + 1, z + side * 1.2], d = [(r() - 0.5) * 0.2, -1 - r() * 0.3, -side * 1.2];
      const hits = [[x, z - 1], [x, z + 1], [x, z], [x - 0.6, z], [x + 0.6, z]].flatMap(([a, c]) => chunk(a, c)).some((t) => meets(o, d, t));
      assert.ok(hits, `${b.id} at ${x},${z}`);
    }
  }
});
function meets(o, d, [a, b, c]) { // Moeller and Trumbore, front faces only
  const e = [0, 1, 2].map((k) => b[k] - a[k]), f = [0, 1, 2].map((k) => c[k] - a[k]), X = (p, q) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]], D = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
  const p = X(d, f), det = D(e, p); if (det < 1e-12) return false;
  const s = [0, 1, 2].map((k) => o[k] - a[k]), u = D(s, p) / det; if (u < -1e-6 || u > 1 + 1e-6) return false;
  const q = X(s, e), v = D(d, q) / det; return v >= -1e-6 && u + v <= 1 + 1e-6 && D(f, q) / det > 0;
}

test('what it looks like: a road as before, a hole in it shows its layers', () => {
  const ROAD = [{ kind: 'asphalt', w: 6, walk: 0, p: [[-30, -21], [30, 22]] }, { kind: 'line', w: 0.5, walk: 0, p: [[-1, -0.7], [2, 1.5]] }];
  const v = flatCtx({ lanes: ROAD }), g = ground(v, 0, 0), field = coverField(coverIndex([], ROAD), 0, 0, N);
  const edge = new Map(g.borders.map((b) => [b[0], b]));
  assert.equal(g.i.length / 3, 2 * N * N);
  for (let c = 0; c < N * N; c++) {
    const at = c * 4, dx = Math.floor(g.p[at * 3] / V + 1e-6), dz = Math.floor(g.p[at * 3 + 2] / V + 1e-6), cell = field(dx, dz), d = cell.over.at(-1)?.d;
    assert.deepEqual(g.lay.slice(at * 4, at * 4 + 3), [layerOf(cell.base), cell.over[0] ? layerOf(cell.over[0].kind) : -1, cell.over[1] ? layerOf(cell.over[1].kind) : -1]);
    if (!d && !cell.mark) { assert.ok(!edge.has(at)); continue; }
    for (const [m, k] of [0, 2, 3, 1].entries()) { const e = edge.get(at + m); cell.over.forEach((o, i) => assert.equal(e[1 + i], o.d[k])); if (cell.mark) assert.deepEqual(e.slice(3), [cell.mark.across[k], cell.mark.along[k], cell.mark.halfW, cell.mark.halfLen]); }
  }
  for (const k of [6, 5]) v.destroyed.add(vkey(4, k, 4));
  const h = ground(v, 0, 0), seen = { high: new Set(), low: new Set() };
  for (let t = 0; t < h.i.length; t += 3) {
    const p = [0, 1, 2].map((k) => h.i[t + k]), y = p.reduce((s, q) => s + h.p[q * 3 + 1], 0) / 3, up = p.reduce((s, q) => s + h.n[q * 4 + 1], 0) / 3;
    if (up < 40 && y > 3.05 && y < 3.4) seen.high.add(h.lay[p[2] * 4]); else if (y < 2.9) seen.low.add(h.lay[p[2] * 4]);
  }
  assert.deepEqual([...seen.high], [layerOf('asphalt')]); assert.deepEqual([...seen.low], [layerOf('earth')]);
  assert.equal(groundMaterial('line'), 'asphalt');
});

test('no more triangles than it takes', () => {
  const g = ground(flatCtx(), 2, 3);
  assert.equal(g.i.length / 3, 2 * N * N); assert.equal(g.p.length / 3, 4 * N * N);
});

test('ponds and lakes show no grass', () => {
  for (const name of ['survival 31802', 'village 5']) {
    const L = layoutOf(name), bed = bedOf(L.terrain), [grass, earth] = [layerOf('grass'), layerOf('earth')];
    const index = coverIndex((L.paint || []).filter((r) => r[4] !== 'paving'), (L.lanes || []).map((l) => ({ ...l, walk: 0 })));
    for (const o of [L.terrain.basins[0], L.terrain.land?.lakes[0]].filter(Boolean)) {
      const mid = [Math.floor(o.x / V), Math.floor(o.z / V)], strip = [Math.floor((o.x + o.rx + 0.05) / V), mid[1]], x0 = Math.floor(o.x / 8) - 1, z0 = Math.floor(o.z / 8) - 1, sx = Math.floor((strip[0] * V) / 8);
      const chunks = [...new Set([[x0, z0], [x0 + 1, z0], [x0, z0 + 1], [x0 + 1, z0 + 1], [sx, z0], [sx, z0 + 1], [sx + 1, z0 + 1]].map(String))].map((s) => s.split(',').map(Number));
      for (const deep of [0, 1, 2]) {
        const v = ctxOf(L);
        for (const [gx, gz] of [mid, strip]) for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) { const top = columnInfo(v, gx + i, gz + j).tVy; for (let k = 0; k < deep; k++) v.destroyed.add(vkey(gx + i, top - k, gz + j)); }
        let n = 0;
        for (const [cx, cz] of chunks) {
          const g = ground(v, cx, cz, { covers: withBed(coverField(index, cx * N, cz * N, N), bed, cx * N, cz * N), bed });
          for (let t = 0; t < g.i.length; t += 3) {
            const p = [0, 1, 2].map((k) => g.i[t + k]); if (!p.every((q) => bed(g.p[q * 3], g.p[q * 3 + 2]) > 0.3)) continue;
            n++; const l = g.lay.slice(p[0] * 4, p[0] * 4 + 3);
            assert.ok(l[0] !== grass || l[1] === earth || l[2] === earth, `${name}, ${deep} deep, at ${g.p.slice(p[0] * 3, p[0] * 3 + 3)}`);
          }
        }
        assert.ok(n > 300, `${name}: ${n}`);
      }
    }
  }
});
test('the browser lays the bed itself, dug or not', () => {
  const L = layoutOf('survival 31802'), b = L.terrain.basins[0], v = ctxOf(L), gx = Math.floor(b.x / V), gz = Math.floor(b.z / V), W = new ChunkedVoxelWorld({ add() {}, remove() {} }, v);
  for (const deep of [0, 1]) {
    if (deep) { const k = vkey(gx, columnInfo(v, gx, gz).tVy, gz); v.destroyed.add(k); W.markDirtyByKeys([k]); }
    const ch = {}; W._buildChunk(ch, Math.floor(gx / N), Math.floor(gz / N));
    const { position: p, lay } = ch.earth.geometry.attributes; let n = 0;
    for (let i = 0; i < p.count; i++) if (W.bed(p.getX(i), p.getZ(i)) > 1) { n++; assert.equal(lay.getX(i), layerOf('earth')); }
    assert.ok(n > 100, `${n}`);
  }
});

test('no rim of air along a shore', () => {
  const w = worldOf('survival 31802'), v = w.vctx, L = w.layout;
  for (const [what, at] of [['lake', L.terrain.land.lakes[0]], ['pond', L.terrain.basins[0]]]) {
    const W = new ChunkedVoxelWorld({ add() {}, remove() {} }, v, w.water), sheets = new Map(), cs = new Set();
    for (let a = 0; a < 6.28; a += 0.05) cs.add(`${Math.floor((at.x + Math.cos(a) * at.rx) / 8)},${Math.floor((at.z + Math.sin(a) * at.rz) / 8)}`);
    for (const k of [...cs]) { const ch = {}, [cx, cz] = k.split(',').map(Number); W._buildChunk(ch, cx, cz); const p = ch.water?.geometry.attributes.position, n = ch.water?.geometry.attributes.normal; for (let i = 0; i < (p?.count || 0); i += 6) if (n.getY(i) > 0.5) { const id = [Math.floor((p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3 / V), Math.floor((p.getZ(i) + p.getZ(i + 1) + p.getZ(i + 2)) / 3 / V)].join(); assert.ok(!sheets.has(id), `${what}: two sheets over ${id}`); sheets.set(id, p.getY(i)); } }
    let shore = 0;
    for (const [k, fill] of w.water) {
      const [gx, gy, gz] = k.split(',').map(Number); if (w.water.has(vkey(gx, gy + 1, gz))) continue;
      for (const [i, j] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const x = gx + i, z = gz + j; if (!cs.has(`${Math.floor(x / N)},${Math.floor(z / N)}`) || w.water.has(vkey(x, gy, z))) continue;
        if (buildingAtCell(v, x, z)) { assert.ok(!sheets.has(`${x},${z}`)); continue; }
        if (!solidVoxel(v, x, gy, z)) continue;
        shore++; assert.ok(Math.abs(sheets.get(`${x},${z}`) - (gy + fill / 8) * V) < 1e-4, `${what}: no water under the bank at ${x},${z}`);
      }
    }
    assert.ok(shore > 40, `${what}: ${shore}`);
    for (const [k, y] of sheets) { const [gx, gz] = k.split(',').map(Number); assert.ok(solidVoxel(v, gx, Math.floor(y / V - 1e-6), gz) || w.water.has(vkey(gx, Math.floor(y / V - 1e-6), gz)), `${what}: water over nothing at ${k}`); }
  }
});

test('water that comes later is seen, whatever the keys come in', () => {
  const v = flatCtx(), water = new Map(), W = new ChunkedVoxelWorld({ add() {}, remove() {} }, v, water), ch = {};
  for (const k of [6, 5]) v.destroyed.add(vkey(4, k, 4));
  W.chunks.set('0,0', { dirty: false }); water.set(vkey(4, 5, 4), 8); W.markDirtyByKeys(water.keys());
  assert.ok(W.chunks.get('0,0').dirty); W._buildChunk(ch, 0, 0); assert.ok(ch.water);
});

test('a block dug in a corner of four chunks makes all of them anew', () => {
  const v = flatCtx(), W = new ChunkedVoxelWorld({ add() {}, remove() {} }, v);
  for (const k of ['-1,-1', '0,-1', '-1,0', '0,0', '1,0']) W.chunks.set(k, { dirty: false });
  W.markDirtyByKeys(['0,6,0']);
  assert.deepEqual([...W.chunks].filter(([, c]) => c.dirty).map(([k]) => k).sort(), ['-1,-1', '-1,0', '0,-1', '0,0']);
  assert.ok(supportY && isGround && solidVoxel && World);
});
