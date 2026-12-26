// Browser and server put things at the same height on the smooth ground (#49), and they go down with it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './viewHelpers.js';
import * as THREE from 'three';
import { V, standsAt, groundOf, groundSupportY, ceilingY, columnInfo } from '../shared/voxel.js';
import { fieldAt } from '../shared/smooth.js';
import { structHalf } from '../shared/constants.js';
import { worldOf, layoutOf, bareWorld, slope } from './smoothHelpers.js';
const { WorldView } = await import('../client/render/world.js');
const { TreeView } = await import('../client/render/trees.js');

const view = (w) => { const v = new WorldView(new THREE.Scene()); v.buildLayout(structuredClone(w.netLayout())); v.applyWorld(JSON.parse(JSON.stringify(w.netWorld()))); return v; };

for (const name of ['survival 7', 'horde 7331', 'survival 31802']) test(`structures stand where the server has them: ${name}`, () => {
  const w = worldOf(name, { water: false }), all = [...w.structures.values()];
  for (const s of all.slice(0, 40)) for (const k of [0, 1]) if (s.y === undefined) w.damageGround(Math.floor(s.x / V), columnInfo(w.vctx, Math.floor(s.x / V), Math.floor(s.z / V)).tVy - k, Math.floor(s.z / V), 500);
  const v = view(w); let n = 0;
  for (const s of w.structures.values()) { const m = v.structures[s.id]; if (!m) continue; n++; assert.ok(Math.abs(m.position.y - w.baseOf(s)) < 1e-6, `${s.id} at ${m.position.y}, not ${w.baseOf(s)}`); }
  assert.ok(n > (name === 'horde 7331' ? 5 : 50), `${n}`);
});

test('what is dug away under something later lets it down', () => {
  const w = bareWorld(); w.structures.set('t', { id: 't', type: 'torch', x: 0.25, z: 0.25, rot: 0, hp: 10, maxHp: 10 });
  const v = view(w), y = v.structures.t.position.y;
  for (const k of [6, 5]) w.damageVoxel(0, k, 0, Infinity);
  v.applyWorld(JSON.parse(JSON.stringify(w.netWorld(true))));
  assert.ok(v.structures.t.position.y < y - 0.8 && Math.abs(v.structures.t.position.y - w.baseOf(w.structures.get('t'))) < 1e-6);
});

test('trees stand in the slope, and at the edge of a hole', () => {
  const L = layoutOf('horde 7331'), w = worldOf('horde 7331', { water: false }), t = new TreeView(new THREE.Scene(), L.seed, [], L.trees, L.terrain, w.vctx);
  for (const q of L.trees) assert.equal(t._groundY(q), standsAt(w.vctx, q.x, q.z, 0.3));
  const [q] = L.trees, before = t._groundY(q), gx = Math.floor(q.x / V), gz = Math.floor(q.z / V), top = columnInfo(w.vctx, gx, gz).tVy;
  for (const k of [0, 1, 2]) w.damageVoxel(gx, top - k, gz, Infinity); // (it stood at the lowest corner of its foot)
  assert.ok(t._groundY(q) < before - 0.6);
});

test('a car comes down when the ground under it goes', () => {
  const w = worldOf('village 5', { water: false }), car = w.cars[0], box = w.carBoxes.get(car), was = box.top(car.x, car.z);
  const c = Math.floor(car.x / V), d = Math.floor(car.z / V), top = columnInfo(w.vctx, c, d).tVy;
  for (let i = -6; i <= 6; i++) for (let j = -6; j <= 6; j++) for (const k of [0, 1]) w.damageVoxel(c + i, top - k, d + j, Infinity);
  w.tick(1 / 15);
  assert.ok(box.top(car.x, car.z) < was - 0.8 && box.y < car.y - 0.8, `${box.top(car.x, car.z)} from ${was}`);
});

test('a lamp under earth hangs at the round of the ceiling', () => {
  const w = bareWorld(slope(0.2)), top = columnInfo(w.vctx, 0, 0).tVy;
  for (const gx of [-1, 0, 1]) for (const gz of [-1, 0, 1]) for (let k = 3; k < 8; k++) w.destroyed.add(`${gx},${top - k},${gz}`);
  const floor = (top - 7) * V, y = ceilingY(w.vctx, 0.25, 0.25, 8, floor + 0.1);
  assert.ok(Math.abs(fieldAt(w.vctx, 0.25, y, 0.25)) < 0.01, `${y}`); assert.ok(Math.abs(y - (top - 2) * V) < 0.3);
  assert.equal(groundOf(w.vctx, { x: 5, z: 5, type: 'lamppost' }), standsAt(w.vctx, 5, 5, structHalf('lamppost')));
  assert.ok(groundSupportY(w.vctx, 5, 5) > 0);
});
