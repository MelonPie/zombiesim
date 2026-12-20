import test from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../server/World.js';
import { generateVillageWorld } from '../shared/worldgen.js';
import { STRUCTURES } from '../shared/constants.js';
import { Plans } from '../server/longsim/plans.js';
import { Stock } from '../server/longsim/stock.js';
import { findHumanPath } from '../server/path.js';
import { spawnZombie } from '../server/Zombie.js';
import '../shared/longsimDefs.js';

export const village = (seed = 7) => new World(seed, { layout: generateVillageWorld(seed), wanderers: false, migration: false, water: false, populate: false });
export const put = (w, id, type, x, z, more = {}) => { w.structures.set(id, { id, type, x, z, rot: 0, hp: STRUCTURES[type].health, ...more }); return w.structures.get(id); };

test('village: seven houses, every container can be walked to from home', () => {
  for (const seed of [1, 2, 3]) {
    const w = village(seed);
    assert.equal(Object.keys(w.buildings).length, 7);
    assert.ok(w.trees.length > 70);
    for (const b of Object.values(w.buildings)) for (const c of b.containers) {
      const p = w._containerWorld(b, c);
      const r = findHumanPath(w, { x: 0, z: 0, y: 3 }, p.x, p.z);
      const end = r.path?.at(-1) || { x: 0, z: 0 };
      assert.ok(Math.hypot(end.x - p.x, end.z - p.z) < 1.6, `${seed} ${c.id} ends ${Math.hypot(end.x - p.x, end.z - p.z)} m away`);
    }
  }
});

test('a palisade blocks sight and shots, a loophole lets both through', () => {
  const w = village();
  const y = w.surfaceY(0, 14);
  const see = () => !w.losBlocked(0, y + 1.5, 11, 0, y + 1.2, 18);
  assert.ok(see());
  put(w, 'a', 'palisade', 0, 14);
  assert.ok(!see()); assert.ok(w.solidPointAt(0, y + 1.4, 14)); assert.ok(w.isSolid(0, 14));
  w.structures.delete('a');
  put(w, 'b', 'loophole', 0, 14);
  assert.ok(see()); assert.ok(!w.solidPointAt(0, y + 1.4, 14)); assert.ok(w.solidPointAt(0, y + 0.5, 14)); assert.ok(w.isSolid(0, 14));
});

test('a finished ring leaves no way in but the gates', () => {
  const w = village(), p = new Plans(w);
  const inside = { x: 8, z: 11 }, outside = { x: 8, z: 17 };
  for (const s of p.slots) put(w, s.id, s.kind, s.x, s.z);
  assert.ok(p.closed());
  assert.equal(p.posts('east')[0].at, 'wall');
  assert.ok(findHumanPath(w, { ...inside, y: 3 }, outside.x, outside.z).done, 'people use the gate');
  for (const s of p.slots) if (s.kind === 'gate') put(w, s.id, 'palisade', s.x, s.z);
  assert.ok(!findHumanPath(w, { ...inside, y: 3 }, outside.x, outside.z).done, 'no other way');
});

test('every post and every spot is somewhere a person can stand', () => {
  const w = village(), p = new Plans(w);
  for (const s of ['north', 'east', 'south', 'west']) { const l = p.posts(s); assert.ok(l.length >= 2, `${s} windows ${l.length}`); for (const q of l) assert.equal(q.at, 'house'); }
  for (const t of ['bed', 'chest', 'bench', 'garden', 'torch']) assert.ok(p.spotFor(t), t);
});

test('stores: nothing is lost, things go where they belong', () => {
  const w = village(), st = new Stock(w);
  const a = put(w, 'c1', 'chest', 4, 3, { items: { wood: 10, food: 3 }, label: 'building' });
  const b = put(w, 'c2', 'chest', 4, 1, { items: {}, label: 'food' });
  assert.equal(st.chestFor('strawberry'), b);
  assert.equal(st.chestFor('wood'), a);
  assert.deepEqual(st.misplaced().map((m) => m.id), ['food']);
  assert.equal(st.take(a, 'wood', 99), 10);
  st.put(b, 'wood', 10);
  assert.equal(st.count('wood'), 10);
});
