// Everything in the world is solid (#24): boxes of any size at any place and angle (shared/solids.js),
// kept by server/solids.js, asked by everybody who walks, shoots or looks for a way.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { solidHit, boxTop, containerBox, containerYaw, SIZES } from '../shared/solids.js';
import { Solids } from '../server/solids.js';
import { settle } from '../shared/settle.js';
import { generateWorld, generateVillageWorld, generateHordeWorld, generateSurvivorWorld } from '../shared/worldgen.js';
import { V } from '../shared/voxel.js';

test('a box at 30 degrees', () => {
  const b = { x: 10, z: 5, y: 0, rot: Math.PI / 6, hw: 0.5, hd: 0.3, h: 0.5, ground: true };
  const at = (along, across) => [10 + Math.sin(b.rot) * along + Math.cos(b.rot) * across, 5 + Math.cos(b.rot) * along - Math.sin(b.rot) * across];
  assert.ok(solidHit(b, ...at(0.29, 0.49)) && !solidHit(b, ...at(0.31, 0)) && !solidHit(b, ...at(0, 0.51)) && solidHit(b, ...at(0.5, 0), 0.25));
  assert.equal(boxTop(b, 10, 5), 0.5);
});
test('move blocks the new place and frees the old one', () => {
  const s = new Solids(), v = s.version;
  s.add({ id: 'a', kind: 'container', x: 3.9, y: 0, z: 0, rot: 0, hw: 0.5, hd: 0.3, h: 1, ground: true });
  assert.equal(s.at(4.2, 0)?.id, 'a'); // over the edge of a bucket
  s.move('a', { x: 40, z: 40, rot: 1 });
  assert.ok(!s.at(4.2, 0) && s.at(40, 40) && s.version > v);
  s.remove('a');
  assert.ok(!s.at(40, 40) && !s.get('a'));
});
test('a fridge upstairs is not in the way downstairs', () => {
  const s = new Solids();
  s.add({ id: 'f', kind: 'container', x: 0, y: 3, z: 0, rot: 0, hw: 0.5, hd: 0.3, h: 1.6, ground: false });
  assert.ok(!s.at(0, 0) && !s.at(0, 0, 0, 0) && s.at(0, 0, 0, 3));
});
test('ways keep their distance from a box, more from a car', () => {
  const s = new Solids(), box = { x: 0, y: 0, z: 0, rot: 0, hw: 1, hd: 1, h: 1, ground: true };
  s.add({ ...box, id: 'a', kind: 'container' }); s.add({ ...box, id: 'c', kind: 'car', x: 20 });
  assert.ok(s.tooNear(1.3, 0, 0, 0.45) && !s.tooNear(1.4, 0, 0, 0.45));
  assert.ok(s.tooNear(21.4, 0, 0, 0.45) && !s.tooNear(21.4, 0, 0, 0.3));
});
test('the box of a container is turned as it is drawn', () => {
  const b = { size: { w: 10, d: 8 }, rot: 0 }, at = { x: 4, y: 1, z: 0 }, box = containerBox(b, { id: 'q', type: 'fridge', lx: 4, lz: 0 }, at);
  assert.equal(containerYaw(b, { lx: 4, lz: 0 }), -Math.PI / 2);
  assert.deepEqual([box.hw * 2, box.hd * 2, box.h], SIZES.fridge);
  assert.deepEqual([box.id, box.kind, box.rot, box.y, box.ground], ['q', 'container', -Math.PI / 2, 1, true]);
  assert.equal(containerBox(b, { type: 'fridge', lx: 4, lz: 0, rot: 1, level: 1 }, at).rot, 1);
  assert.equal(containerBox(b, { type: 'fridge', lx: 4, lz: 0, level: 1 }, at).ground, false);
});

// ---- settle ----
const GENERATORS = { survival: generateWorld, village: generateVillageWorld, horde: generateHordeWorld };
const boxed = (L) => Object.values(L.buildings).flatMap((b) => b.containers.filter((c) => !c.car));
for (const [name, make] of Object.entries(GENERATORS)) {
  for (const half of [0, 1]) test(`settle leaves nothing out of reach and little moved (${name}, seeds ${half * 6 + 1} to ${half * 6 + 6})`, () => {
    for (let seed = half * 6 + 1; seed <= half * 6 + 6; seed++) {
      const L = make(seed), n = boxed(L).length, ids = JSON.stringify(boxed(L).map((c) => c.id));
      assert.deepEqual(L.settled.failed, [], `seed ${seed}`);
      assert.ok(L.settled.moved.length <= n * 0.05, `seed ${seed}: ${L.settled.moved.length} of ${n} moved`);
      const again = settle(L);
      assert.deepEqual([again.moved, again.failed], [[], []], `seed ${seed}, the second time`);
      assert.equal(JSON.stringify(boxed(L).map((c) => c.id)), ids);
    }
  });
}
test('what stands in a doorway is moved within its room', () => {
  const L = generateSurvivorWorld(1, '', true), b = Object.values(L.buildings)[0], v = b.vox;
  // a wall across the house, 7 m from the back, with a doorway of three cells in its middle
  const z = v.gz0 + 14, mid = v.gx0 + (v.nx >> 1);
  v.inner = [[v.gx0 + 1, z, mid - 2, z], [mid + 2, z, v.gx0 + v.nx - 2, z]];
  b.containers = [{ id: 'f', type: 'fridge', lx: 0.25, lz: (z - v.gz0 - 1) * V - b.size.d / 2 + 0.25, rot: Math.PI, searched: false }];
  const before = { ...b.containers[0] }, r = settle(L), c = b.containers[0];
  assert.deepEqual([r.moved, r.failed], [['f'], []]);
  assert.ok(Math.hypot(c.lx - before.lx, c.lz - before.lz) > 0.9, 'out of the doorway');
  assert.ok((c.lz + b.size.d / 2) / V < 14, 'in the same room');
});
