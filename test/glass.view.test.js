// What one sees of glass (#33): panes, a frame round the outside, shards.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import * as THREE from 'three';
import { houseLayout, allSlots, whole, front } from './glassHelpers.js';

const shared = new URL('../shared/', import.meta.url).href;
register(`data:text/javascript,${encodeURIComponent(`export const resolve = (s, c, next) =>
  next(s.startsWith('@shared/') ? '${shared}' + s.slice(8) : s, c);
export const load = async (u, c, next) => { const r = await next(u, c); return u.includes('/client/') ? { ...r, source: 'import.meta.env ??= { BASE_URL: "/" };' + r.source } : r; };`)}`);
globalThis.self ??= globalThis;
const px = new Proxy({}, { get: (_, k) => (k === 'getImageData' || k === 'createImageData' ? (a, b, w, h) => ({ data: new Uint8ClampedArray(4 * (w || a) * (h || b)) }) : k === 'createLinearGradient' || k === 'createRadialGradient' ? () => ({ addColorStop() {} }) : () => {}), set: () => true });
globalThis.Image ??= class {};
globalThis.document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => px, style: {} }), createElementNS: () => ({ style: {}, addEventListener() {}, removeEventListener() {} }) };
const { makeVoxContext, V, vkey } = await import('../shared/voxel.js');
const { setSlot, slotAt, BROKEN, INTACT, CLEARED } = await import('../shared/glass.js');
const { buildGlass, splinters } = await import('../client/render/glass.js');
const { ChunkedVoxelWorld } = await import('../client/render/voxelworld.js');
const { WorldView } = await import('../client/render/world.js');

const ctx = () => { const L = houseLayout(), c = makeVoxContext({ buildings: L.buildings, seed: 7, destroyed: new Set(), terrain: L.terrain }); whole(c); return c; };
const at = (c) => ({ vctx: c, surfaceY: () => 3 });
const box = (a) => new THREE.Box3().setFromArray(a.p);
const size = (a) => box(a).getSize(new THREE.Vector3()).toArray().map((n) => +n.toFixed(3));
const near = (a, b) => a.forEach((n, i) => assert.ok(Math.abs(n - b[i]) < 0.002, `${a} is not ${b}`));

test('a chunk with a window has one mesh of panes and one of frames, a chunk without glass has neither', () => {
  const scene = new THREE.Scene(), w = new ChunkedVoxelWorld(scene, ctx());
  w.setRenderDistanceMeters(24);
  for (let i = 0; i < 400; i++) w.update(new THREE.Vector3(0, 2, 0));
  let withGlass = 0;
  for (const [k, ch] of w.chunks) {
    const [cx, cz] = k.split(',').map(Number), n = allSlots(w.vctx).filter((s) => Math.floor(s.gx / 16) === cx && Math.floor(s.gz / 16) === cz).length;
    assert.ok(ch.built); assert.equal(!!ch.panes, n > 0); assert.equal(!!ch.frames, n > 0);
    if (n) { withGlass++; assert.ok(scene.children.includes(ch.panes) && !ch.panes.castShadow && ch.panes.renderOrder === 1); }
  }
  assert.ok(withGlass > 1);
  // nothing is left once a chunk is dropped
  let freed = 0; const all = [...w.chunks.values()].flatMap((ch) => [ch.panes, ch.frames]).filter(Boolean);
  for (const m of all) m.geometry.addEventListener('dispose', () => freed++);
  for (let i = 0; i < 400; i++) w.update(new THREE.Vector3(500, 2, 500));
  assert.equal(freed, all.length); assert.ok(all.every((m) => !scene.children.includes(m)));
});

test('frame 5 cm wide, 8 cm deep, pane 2 cm thick in the middle of the cell', () => {
  const c = ctx(); front(at(c), 40, 40, 1, 1);
  const g = buildGlass(c, 40, 40, 1);
  near(size(g.panes), [0.5, 0.5, 0.02]); near(size(g.frames), [0.5, 0.5, 0.08]);
  assert.ok(Math.abs(box(g.panes).getCenter(new THREE.Vector3()).z - 20.25) < 1e-6);
  const inner = Math.min(...g.frames.p.filter((_, i) => i % 3 === 0).filter((x) => x > 20.001 && x < 20.25)); assert.ok(Math.abs(inner - 20.05) < 1e-4);
  const z = ctx(); front(at(z), 40, 40, 1, 1, 'z'); near(size(buildGlass(z, 40, 40, 1).panes), [0.02, 0.5, 0.5]);
});

test('a broken pane has no pane, its frame and shards only on sides with a frame', () => {
  const c = ctx(), [a, b] = front(at(c), 40, 40, 2, 1);
  setSlot(c, a.gx, a.gy, a.gz, 'x', BROKEN);
  const g = buildGlass(c, 40, 40, 1), xs = (p) => p.filter((_, i) => i % 3 === 0), ys = g.panes.p.filter((_, i) => i % 3 === 1).map((y) => y - a.gy * V);
  assert.ok(g.panes.p.length > 0 && g.panes.p.length % 18 === 0);
  // every shard sits at the left, the bottom or the top; none grows from the side of the neighbour
  for (let i = 0; i < g.panes.p.length; i += 9) {
    const x = [0, 3, 6].map((k) => g.panes.p[i + k] - 20), y = [0, 1, 2].map((k) => ys[i / 3 + k]);
    assert.ok(Math.min(...x) < 0.001 || Math.min(...y) < 0.001 || Math.max(...y) > 0.499);
    assert.ok(x.filter((v) => v > 0.499).length < 2, 'none on the open side');
  }
  assert.ok(Math.max(...xs(g.frames.p)) <= 20.5 + 1e-6);
  setSlot(c, a.gx, a.gy, a.gz, 'x', CLEARED); setSlot(c, b.gx, b.gy, b.gz, 'x', CLEARED);
  assert.deepEqual(buildGlass(c, 40, 40, 2), { panes: null, frames: null });
});

test('a window across the border of two chunks has no frame between them, and breaking one side rebuilds both', () => {
  const c = ctx(), [, b] = front(at(c), 47, 40, 2, 1); // 48 is a border
  const left = buildGlass(c, 32, 32, 16), xs = left.frames.p.filter((_, i) => i % 3 === 0);
  assert.equal(xs.filter((x) => x > 23.56 && x < 23.99).length, 0, 'nothing but the long bars');
  const scene = new THREE.Scene(), w = new ChunkedVoxelWorld(scene, c);
  for (const k of ['2,2', '3,2']) w.chunks.set(k, { dirty: false, built: true });
  w.markDirtyByKeys([vkey(b.gx, b.gy, b.gz)]);
  assert.ok(w.chunks.get('2,2').dirty && w.chunks.get('3,2').dirty);
});

test('the cutaway leaves out the glass of the rows it leaves out', () => {
  const c = ctx(), all = buildGlass(c, -16, -16, 32), v = Object.values(c.buildings)[0].vox, cut = v.baseVy + 5;
  const some = buildGlass(c, -16, -16, 32, (gx, gy) => gy >= cut);
  assert.ok(some.panes.p.length < all.panes.p.length);
  assert.ok(box(some.panes).max.y <= cut * V + 1e-6);
});

test('an update of the server changes the glass, and only what changed is built again', () => {
  THREE.FileLoader.prototype.load = () => {};
  const L = houseLayout(), view = new WorldView(new THREE.Scene()); view.buildLayout({ ...L, trees: false });
  const s = allSlots(view.vctx).find((q) => q.state === INTACT), dirty = [];
  view.voxelWorld.markDirtyByKeys = (k) => dirty.push(...k);
  const send = { vox: { destroyed: [], health: [], glass: [[vkey(s.gx, s.gy, s.gz), s.axis, BROKEN]] } };
  view.applyWorld(send);
  assert.equal(slotAt(view.vctx, s.gx, s.gy, s.gz).state, BROKEN);
  assert.deepEqual(dirty, [vkey(s.gx, s.gy, s.gz)]);
  view.applyWorld(send); assert.equal(dirty.length, 1);
});

test('splinters fall and are gone after 0.8 s', () => {
  const scene = new THREE.Scene(), s = splinters(scene), mesh = scene.children[0];
  assert.equal(mesh.visible, false);
  s.burst([[20.25, 3.25, 20.25, 'x']]); s.update(0.05);
  assert.ok(mesh.visible && mesh.count === 48);
  for (let i = 0; i < 20; i++) s.burst([[1, 2, 3, 'z']]);
  assert.equal(scene.children.length, 1);
  for (let i = 0; i < 20; i++) s.update(0.05);
  assert.equal(mesh.visible, false);
});
