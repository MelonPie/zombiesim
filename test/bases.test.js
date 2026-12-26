import test from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../server/World.js';
import { generateBattleWorld } from '../shared/worldgen.js';
import { BUILD_RECIPES } from '../shared/recipes.js';
import { BASE, baseAt, basesOverlap } from '../shared/bases.js';
import { renameBase } from '../server/bases.js';
import { makeHuman } from '../server/Survivor.js';

const make = (more = {}) => new World(7, { layout: generateBattleWorld(7), wanderers: false, migration: false, water: false, populate: false, bases: true, ...more });
const player = (w, x = 20, z = 20) => { const h = makeHuman(w, { x, z, faction: true }); h.controller = 'c1'; w.groundEntity(h); return h; };
const stand = (w, h, x, z) => { h.x = x; h.z = z; h.y = undefined; w.groundEntity(h); };
const build = (w, h, id, x, z) => {
  for (const [m, n] of Object.entries(BUILD_RECIPES[id].cost)) w.globalInventory[m] = (w.globalInventory[m] || 0) + n;
  const had = new Set(w.structures.keys());
  w.handlePlace(h, { recipeId: id, x, z });
  return [...w.structures.values()].find((s) => !had.has(s.id));
};
const all = (w) => w.structures.values();

test('a marker makes a base', () => {
  const w = make(), h = player(w);
  w.globalInventory = {};
  const b = build(w, h, 'base', 24, 20);
  assert.equal(b.type, 'base'); assert.equal(b.name, 'Base 1'); assert.equal(b.hp, 200);
  assert.ok(!w.globalInventory.wood && !w.globalInventory.cloth, 'paid');
  assert.deepEqual(BUILD_RECIPES.base.cost, { wood: 5, cloth: 2 });
  assert.equal(baseAt(all(w), b.x + 12.4, b.z), b);
  assert.equal(baseAt(all(w), b.x + 12.4, b.z + 12.4), b, 'a square, not a circle');
  assert.equal(baseAt(all(w), b.x + 12.6, b.z), null);
});

test('areas may touch, not overlap', () => {
  assert.ok(!basesOverlap({ x: 0, z: 0 }, { x: 25, z: 0 }) && basesOverlap({ x: 0, z: 0 }, { x: 24.5, z: 24.5 }));
  const w = make(), h = player(w), a = build(w, h, 'base', 24, 20);
  stand(w, h, a.x + 24.5, a.z + 2); w.globalInventory = {};
  assert.equal(build(w, h, 'base', a.x + 24.5, a.z), undefined);
  assert.deepEqual(w.globalInventory, { wood: 5, cloth: 2 }, 'nothing paid');
  assert.ok(w.events.some((e) => e.kind === 'placeBlocked' && e.target === h.id && e.reason === 'Too close to another base'));
  assert.equal(build(w, h, 'base', a.x + 25, a.z)?.name, 'Base 2');
});

test('names are never given twice', () => {
  const w = make(), h = player(w), made = [];
  for (const x of [-20, 10, 40]) { stand(w, h, x, 32); made.push(build(w, h, 'base', x, 30)); }
  assert.deepEqual(made.map((b) => b?.name), ['Base 1', 'Base 2', 'Base 3']);
  w.structures.delete(made[1].id); stand(w, h, 10, 32);
  assert.equal(build(w, h, 'base', 10, 30).name, 'Base 2');
});

test('renaming', () => {
  const w = make(), h = player(w), b = build(w, h, 'base', 21, 20), bench = build(w, h, 'bench', 19, 21);
  const name = (n, id = b.id) => renameBase(w, h, { id, name: n });
  w.dirty = false;
  for (const bad of ['', '   ', '\n\u0007', 5, null, {}, undefined]) assert.equal(name(bad), false);
  assert.ok(b.name === 'Base 1' && !w.dirty);
  assert.equal(name('  Mill \n\u0007  Lane '), true);
  assert.equal(b.name, 'Mill Lane'); assert.ok(w.dirty);
  assert.ok(name('x'.repeat(500))); assert.equal(b.name, 'x'.repeat(BASE.NAME));
  assert.ok(name('x'.repeat(23) + '😀')); assert.equal(b.name, 'x'.repeat(23), 'no half of a character');
  assert.ok(name('<img src=x onerror=1>')); assert.equal(b.name, '<img src=x onerror=1>', 'kept as it is, the page shows it as text');
  assert.equal(name('Bench', bench.id), false); assert.equal(name('Nothing', 'nope'), false); assert.ok(!bench.name);
  stand(w, h, b.x + 10, b.z); assert.equal(name('Far'), false);
  stand(w, h, b.x - 1.5, b.z); h.dead = true; assert.equal(name('Dead'), false);
  assert.equal(renameBase(w, h, undefined), false);
});

test('only where there are bases', () => {
  const w = make({ bases: false }), h = player(w);
  w.globalInventory = {};
  assert.equal(build(w, h, 'base', 24, 20), undefined);
  assert.deepEqual(w.globalInventory, { wood: 5, cloth: 2 });
});

test('it survives a save', () => {
  const w = make(), h = player(w), b = build(w, h, 'base', 21, 20);
  renameBase(w, h, { id: b.id, name: 'Home' });
  const v = make(); v.applySnapshot(JSON.parse(JSON.stringify(w.snapshot())));
  const s = v.structures.get(b.id);
  assert.deepEqual([s.name, s.x, s.z, s.type], ['Home', b.x, b.z, 'base']);
  assert.equal(v.netWorld().structures.find((q) => q.id === b.id).name, 'Home');
});
