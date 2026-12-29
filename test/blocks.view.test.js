// What one sees of a block (#34): which pictures lie on a face, and how deep the borders are in it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import * as THREE from 'three';

const shared = new URL('../shared/', import.meta.url).href;
register(`data:text/javascript,${encodeURIComponent(`export const resolve = (s, c, next) =>
  next(s.startsWith('@shared/') ? '${shared}' + s.slice(8) : s, c);
export const load = async (u, c, next) => { const r = await next(u, c); return u.includes('/client/') ? { ...r, source: 'import.meta.env ??= { BASE_URL: "/" };' + r.source } : r; };`)}`);
const { LAYERS, layerOf, reliefTexture, tileTexture, tilesReady } = await import('../client/render/tiles.js');
const { faceLayers, ChunkedVoxelWorld } = await import('../client/render/voxelworld.js');
const { BLOCK_MATERIALS, GROUND_TOPS } = await import('../shared/blocks.js');
const { makeVoxContext, columnInfo, columnMaterialAt, surfaceVyTerrain, vkey, V } = await import('../shared/voxel.js');
const { coverIndex, coverField } = await import('../shared/covers.js');
const { generateStoryWorld } = await import('../shared/worldgen.js');

// the pictures need a canvas from here on, and photos that never come
const px = new Proxy({}, { get: (_, k) => (k === 'getImageData' || k === 'createImageData' ? (a, b, w, h) => ({ data: new Uint8ClampedArray(4 * (w || a) * (h || b)).fill(90) }) : /Gradient/.test(k) ? () => ({ addColorStop() {} }) : () => {}), set: () => true });
globalThis.Image ??= class { set src(_) { queueMicrotask(() => this.onerror?.()); } };
globalThis.document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => px, style: {} }) };

const L = Object.fromEntries(LAYERS.map((k) => [k, layerOf(k)]));
const FLAT = { hill: { x: 0, z: 0, r: 300, h: 3.25, flat: 250 }, sea: false };
const ROAD = [{ kind: 'asphalt', w: 6, walk: 2, p: [[-30, -21], [30, 22]] }, { kind: 'line', w: 0.5, walk: 0, p: [[-1, -0.7], [2, 1.5]] }];
const ground = (o = {}) => makeVoxContext({ buildings: [], seed: 1, destroyed: new Set(), terrain: FLAT, ...o });

test('every material has a layer', () => {
  for (const k of [...Object.keys(BLOCK_MATERIALS), ...Object.keys(GROUND_TOPS), 'grass', 'cracks']) assert.ok(layerOf(k) >= 0, k);
  assert.equal(new Set(LAYERS).size, LAYERS.length);
});

test('the relief waits for the photos', async () => {
  const t = reliefTexture(), { data, width, height, depth } = t.image, layer = width * height * 4;
  assert.equal(depth, 5); assert.equal(t.colorSpace, THREE.NoColorSpace);
  for (let i = 0; i < data.length; i += 4) if (data[i] !== 128 || data[i + 1] !== 128 || data[i + 2] !== 255 || data[i + 3] !== 255) assert.fail(`not flat at ${i}`);
  const before = t.version;
  await tilesReady();
  assert.ok(data.subarray(layer, 2 * layer).some((v, i) => i % 4 < 2 && v !== 128), 'the bricks stayed flat');
  assert.equal(t.version, before + 1, 'sent once more');
});

test('photos that do not load leave a drawn picture behind', async () => {
  const t = tileTexture();
  await tilesReady();
  const { data, width, height, depth } = t.image;
  assert.equal(depth, LAYERS.length);
  for (let i = 0; i < depth; i++) assert.ok(data[i * width * height * 4] > 0, `${LAYERS[i]} is black`);
  assert.equal(t.colorSpace, THREE.NoColorSpace);
});

test('the layers of a face', () => {
  const v = ground({ lanes: ROAD }), index = coverIndex(v.paintList, v.lanes);
  const cell = { base: 'paving', over: [{ kind: 'asphalt', d: [0.1, 0.2, -0.1, 0] }], mark: null };
  const road = columnInfo(v, 0, 0), grass = columnInfo(v, 0, 60);
  assert.equal(road.cover, 'line');
  const top = faceLayers(road, 'asphalt', road.tVy, 1, cell);
  assert.deepEqual(top.lay, [L.paving, L.asphalt, -1]); assert.deepEqual(top.over, cell.over);
  for (const n of [0, -1]) assert.deepEqual(faceLayers(road, 'asphalt', road.tVy, n, cell).lay, [L.asphalt, -1, -1]);
  assert.deepEqual(faceLayers(road, 'earth', road.tVy - 1, 1, cell).lay, [L.earth, -1, -1], 'dug up road');
  const open = coverField(index, 0, 60, 1)(0, 0);
  for (const down of [0, 1]) assert.deepEqual(faceLayers(grass, 'earth', grass.tVy - down, 1, open).lay, [L.grass, -1, -1]);
  assert.deepEqual(faceLayers(grass, 'earth', grass.tVy - 2, 1, open).lay, [L.earth, -1, -1]);
  assert.ok(faceLayers(road, 'asphalt', road.tVy, 1, coverField(index, 0, 0, 1)(0, 0)).mark, 'the marking');
});

test('in a house the block shows what it is, over a buried one the ground goes on', () => {
  const S = generateStoryWorld(), v = makeVoxContext({ buildings: S.buildings, seed: S.seed, destroyed: new Set(), terrain: S.terrain, paint: S.paint, lanes: S.lanes });
  const cell = { base: 'grass', over: [{ kind: 'asphalt', d: [1, 1, -1, -1] }], mark: null };
  const buried = v.buildings.find((b) => b.vox.buried), house = v.buildings.find((b) => !b.vox.buried);
  const h = columnInfo(v, house.vox.gx0 + 3, house.vox.gz0 + 3);
  assert.deepEqual(faceLayers(h, 'earth', h.tVy, 1, cell).lay, [L.earth, -1, -1]);
  let over = 0;
  for (let gx = buried.vox.gx0; gx < buried.vox.gx0 + buried.vox.nx; gx++) for (let gz = buried.vox.gz0; gz < buried.vox.gz0 + buried.vox.nz; gz++) {
    const ci = columnInfo(v, gx, gz), m = columnMaterialAt(ci, gx, ci.tVy, gz);
    if (ci.b !== buried || m !== 'earth') continue;
    over++; assert.deepEqual(faceLayers(ci, m, ci.tVy, 1, cell).lay, [L.grass, L.asphalt, -1]);
  }
  assert.ok(over > 100, `${over} columns`);
});

// all top faces of the surface as 'x,z' -> what is in the attributes of their corners
function tops(vctx, dug = []) {
  const w = new ChunkedVoxelWorld(new THREE.Scene(), vctx), out = new Map();
  for (const k of dug) vctx.destroyed.add(k);
  w.markDirtyByKeys(dug);
  w.setRenderDistanceMeters(16);
  for (let i = 0; i < 60; i++) w.update(new THREE.Vector3(0, 3, 0));
  for (const ch of w.chunks.values()) {
    const g = ch.earth?.geometry; if (!g) continue;
    const { position: p, normal: n, lay, edge, mark } = g.attributes;
    assert.ok(!g.attributes.uv);
    const cells = new Map(), ix = g.index.array; // by the cell a triangle lies in
    for (let t = 0; t < ix.length; t += 3) {
      const c = [ix[t], ix[t + 1], ix[t + 2]]; if (c.some((i) => n.getY(i) < 0.9)) continue;
      const mid = (f) => Math.floor((f(c[0]) + f(c[1]) + f(c[2])) / 3 / V) * V, k = `${mid((i) => p.getX(i))},${mid((i) => p.getZ(i))}`;
      if (!cells.has(k)) cells.set(k, new Set()); for (const i of c) cells.get(k).add(i);
    }
    for (const [k, set] of cells) {
      const all = [...set].sort((i, j) => i - j);
      out.set(`${k},${p.getY(all[0])}`, all.map((i) => [p.getX(i), p.getZ(i), lay.getX(i), lay.getY(i), lay.getZ(i), edge.getX(i), edge.getY(i), mark.getX(i), mark.getY(i), mark.getZ(i), mark.getW(i)]));
    }
  }
  return out;
}

test('every corner of the ground carries the depth at its own place', () => {
  const v = ground({ lanes: ROAD.map((l) => ({ ...l, walk: 0 })) }), index = coverIndex(v.paintList, v.lanes); // (pavements: slabs.view.test.js)
  let borders = 0, marks = 0;
  for (const q of tops(v).values()) {
    const x0 = Math.min(...q.map((c) => c[0])), z0 = Math.min(...q.map((c) => c[1])), cell = coverField(index, Math.round(x0 / V), Math.round(z0 / V), 1)(0, 0);
    for (const c of q) {
      const i = (c[0] > x0 ? 1 : 0) + (c[1] > z0 ? 2 : 0), near = (a, b) => assert.ok(Math.abs(a - b) < 1e-4, `${a} ${b}`);
      assert.equal(c[2], L[cell.base]);
      cell.over.forEach((o, n) => { borders++; assert.equal(c[3 + n], L[o.kind]); near(c[5 + n], o.d[i]); });
      if (cell.mark) { marks++; near(c[7], cell.mark.across[i]); near(c[8], cell.mark.along[i]); near(c[9], 0.25); } else assert.equal(c[9], 0);
    }
  }
  assert.ok(borders > 100 && marks > 20, `${borders} ${marks}`);
});

test('digging moves no border', () => {
  const v = ground({ lanes: ROAD }), before = tops(v), index = coverIndex([], ROAD);
  let gx = 0, gz = 0;
  while (!coverField(index, gx, gz, 1)(0, 0).over.length) gz++;
  const gy = surfaceVyTerrain(gx, gz, 1, FLAT), after = tops(ground({ lanes: ROAD }), [vkey(gx, gy, gz)]);
  const hole = `${gx * V},${gz * V},${(gy + 1) * V}`;
  assert.ok(before.has(hole) && !after.has(hole));
  // the ground sinks round the hole, one block far, and the next cell has more points on their edge; everywhere else nothing changes (the hole itself: smooth.view.test.js)
  const next = (k) => { const [x, z] = k.split(',').map(Number); return Math.abs(x - gx * V) <= 2 * V && Math.abs(z - gz * V) <= 2 * V; };
  let n = 0;
  for (const [k, q] of before) if (!next(k)) { n++; assert.deepEqual(after.get(k), q, k); }
  assert.ok(n > 1000, `${n}`);
});
