import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Explored, mapBounds, CELL, SIGHT } from '../client/ui/explored.js';
import { generateWorld, generateHordeWorld } from '../shared/worldgen.js';
import { World } from '../server/World.js';
import { generateTrees } from '../shared/trees.js';

const store = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), m }; };

test('the map knows where you have been, and nothing else', () => {
  const e = new Explored(store(), 'a', 1);
  assert.equal(e.knows(0, 0), false);
  assert.equal(e.visit(-45.3, -32.2), true);
  assert.equal(e.visit(-45.4, -32.1), false, 'the same spot uncovers nothing new');
  assert.ok(e.knows(-45.3, -32.2) && e.knows(-45.3 + SIGHT / 2, -32.2));
  assert.ok(!e.knows(-45.3 + SIGHT * 2, -32.2));
  const [p] = e.points();
  assert.ok(Math.abs(p.x + 45.3) <= CELL && Math.abs(p.z + 32.2) <= CELL, 'negative coordinates come back right');
  for (const bad of [NaN, Infinity, 1e9]) assert.equal(e.visit(bad, 0), false);
});

test('it survives a reload, but not another world or another player', () => {
  const s = store(), a = new Explored(s, 'a', 1);
  for (let x = -200; x < 200; x += 5) a.visit(x, x / 2);
  a.save();
  const again = new Explored(s, 'a', 1);
  assert.deepEqual([...again.cells], [...a.cells]);
  assert.equal(new Explored(s, 'a', 2).cells.size, 0);
  assert.equal(new Explored(s, 'b', 1).cells.size, 0);
});

test('the same map started over is unknown again, and a map from before there were numbers is kept', () => {
  const s = store(), a = new Explored(s, 'a', 1);
  a.visit(0, 0); a.save();
  assert.equal(new Explored(s, 'a', 1, 0).cells.size, 1);
  const b = new Explored(s, 'a', 1, 77);
  assert.equal(b.cells.size, 0);
  b.visit(50, 50); b.save();
  assert.equal(new Explored(s, 'a', 1, 77).cells.size, 1);
  assert.equal(new Explored(s, 'a', 1, 78).cells.size, 0);
});

test('broken or blocked storage only means an empty map', () => {
  for (const junk of ['{', '[]', '{"seed":1,"cells":[null,-5,"x",1.5]}', '{"seed":1}']) {
    const s = store(); s.setItem('a', junk);
    assert.equal(new Explored(s, 'a', 1).cells.size, 0, junk);
  }
  const e = new Explored({ getItem() { throw new Error('no'); }, setItem() { throw new Error('full'); } }, 'a', 1);
  e.visit(1, 1); e.save();
  assert.equal(e.cells.size, 1);
});

test('the sheet covers every house and the woods, in both worlds', () => {
  const w = generateWorld(23959), b = Object.values(w.buildings), t = generateTrees(23959, w.buildings);
  for (const [houses, trees, ring] of [[b, t, null], [Object.values(generateHordeWorld(5).buildings), [], 90]]) {
    const m = mapBounds(houses, trees, ring);
    for (const p of [...houses.map((h) => h.pos), ...trees]) {
      assert.ok(p.x > m.x && p.x < m.x + m.size && p.z > m.z && p.z < m.z + m.size);
    }
    assert.ok(m.size > 150 && m.size < 800, `${m.size}`);
  }
  assert.ok(Number.isFinite(mapBounds([], []).size));
});
test('a world that knows its bounds is on the sheet as far as they go', () => {
  for (const seed of [3, 8]) {
    const w = generateWorld(seed), m = mapBounds(Object.values(w.buildings), w.trees, null, 24, w.bounds), { x0, z0, x1, z1 } = w.bounds;
    assert.ok(m.x <= x0 && m.z <= z0 && m.x + m.size >= x1 && m.z + m.size >= z1);
    assert.ok(m.size <= (x1 - x0) * 1.1 && m.size < 800, `${m.size}`);
  }
});
test('the sheet is sent everything it draws', () => {
  const w = new World(3, { water: false, populate: false }), l = w.netLayout();
  assert.deepEqual(l.bounds, w.layout.bounds); assert.equal(l.lanes, w.layout.lanes); assert.ok(l.waters && l.areas && l.terrain.land);
  assert.ok(w.netWorld().structures.filter((s) => s.type === 'prop').every((s) => s.town));
});
