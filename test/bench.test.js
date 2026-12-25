// The job on a workbench: what it costs, who works on it, who gets what comes of it, what comes back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { getItem } from '../shared/items.js';
import { World } from '../server/World.js';
import { generateBattleWorld } from '../shared/worldgen.js';
import { CRAFT_RECIPES } from '../shared/recipes.js';
import { install, uninstall } from '../shared/inventions.js';
import { shapeIdea } from '../server/longsim/ideas.js';
import { BENCH, ICONS, splitCost, mostOf, categoryOf } from '../shared/bench.js';
import { work, take, netBenches } from '../server/bench.js';
import { makeHuman, ammoCount } from '../server/Survivor.js';
import { spawnZombie } from '../server/Zombie.js';

const DT = 1 / 15;
const make = (more = {}) => new World(7, { layout: generateBattleWorld(7), wanderers: false, migration: false, water: false, populate: false, ...more });
const player = (w, x = 20, z = 20) => { const h = makeHuman(w, { x, z, faction: true }); h.controller = `c${w.humans.size}`; h.username = `P${w.humans.size}`; h.belt.fill(null); h.inventory = {}; w.groundEntity(h); return h; };
const crew = (w, x = 21, z = 21) => { const h = makeHuman(w, { x, z, faction: true }); w.groundEntity(h); return h; };
const bench = (w, x = 21, z = 20, id = 'b1', more = {}) => { const s = { id, type: 'bench', x, z, rot: 0, hp: 150, buildingId: null, ...more }; w.structures.set(id, s); return s; };
const start = (w, h, recipeId, count = 1, benchId = 'b1') => w.handleCraft(h, { recipeId, count, benchId });
// `n` points by each of them, in ticks as in the game
const toil = (w, s, hs, n) => { const said = hs.map(() => null); for (let i = 0; i < Math.round(n * 15); i++) { w.time += DT; hs.forEach((h, k) => { said[k] = work(w, s, h, DT); }); } return said; };
const said = (w, kind) => w.events.filter((e) => e.kind === kind);
const lying = (w) => { const o = {}; for (const d of w.droppedItems.values()) o[d.itemId] = (o[d.itemId] || 0) + d.qty; return o; };
const rich = { wood: 99, metal: 99, cloth: 99, plastic: 99, electronics: 99, nails: 99, food: 99, hide: 99 };
const points = (s) => Math.round(s.work.jobs[0].points * 100) / 100;

test('every recipe has the agreed work', () => {
  assert.deepEqual(Object.fromEntries(Object.entries(CRAFT_RECIPES).map(([k, r]) => [k, r.work])), {
    knuckles: 15, knife: 15, bat: 20, crossbow: 40, arrows: 10, pickaxe: 20, flashlight: 20, rpg: 120, rockets: 40, pistol: 40,
    rifle: 60, bullets: 10, grenades: 25, medkit: 20, torch: 8, handcart: 45, vest: 30,
  });
  for (const [units, n] of [[3, 20], [8, 40], [30, 60]]) {
    const d = { ...shapeIdea({ name: `Test boots ${units}`, effect: 'armor', amount: 10, cost: { wood: 3 } }), cost: { wood: units } };
    install([d]); assert.equal(CRAFT_RECIPES[d.id].work, n); uninstall(d.id);
  }
});

test('own things first, then the stash, and the job remembers it', () => {
  const w = make(), h = player(w), s = bench(w);
  h.inventory = { metal: 5, nails: 4 }; w.globalInventory = { metal: 14, wood: 4 };
  start(w, h, 'rifle');
  assert.deepEqual([h.inventory, w.globalInventory], [{}, { metal: 10 }]);
  assert.deepEqual(s.work.jobs[0].paid, { own: { metal: 5, nails: 4 }, stash: { metal: 4, wood: 4 } });
});

test('nothing is handed over before the work is done', () => {
  const w = make(), h = player(w), s = bench(w); w.globalInventory = { ...rich };
  start(w, h, 'rifle');
  toil(w, s, [h], 59); assert.equal(ammoCount(h, 'rifle'), 0);
  assert.equal(toil(w, s, [h], 1)[0], 'work'); assert.ok(h.belt.some((b) => b?.id === 'rifle'));
  assert.equal(s.work, undefined); assert.equal(work(w, s, h, 1), 'none');
  const e = said(w, 'craft'); assert.deepEqual([e.length, e[0].target, e[0].item, e[0].n], [1, h.id, 'rifle', 1]);
});

test('two count, a third does not', () => {
  const w = make(), s = bench(w), hs = [player(w), player(w, 22), player(w, 21, 21)]; w.globalInventory = { ...rich };
  start(w, hs[0], 'rifle');
  assert.equal(toil(w, s, hs, 10)[2], 'full'); assert.equal(points(s), 20);
  assert.deepEqual(netBenches(w)[0].by, [hs[0].username, hs[1].username]);
});

test('a player takes the place of the crew member who came last', () => {
  const w = make(), s = bench(w), a = crew(w), b = crew(w, 20, 21), h = player(w); w.globalInventory = { ...rich };
  start(w, h, 'rifle'); toil(w, s, [a], 1); toil(w, s, [a, b], 1);
  assert.deepEqual(toil(w, s, [a, b, h], 1), ['work', 'full', 'work']);
});

test('the progress stays, also over a restart', () => {
  const w = make(), h = player(w), s = bench(w); w.globalInventory = { ...rich };
  start(w, h, 'rifle'); toil(w, s, [h], 30); w.time += 60;
  assert.equal(points(s), 30); assert.deepEqual(netBenches(w)[0].by, []);
  const again = make(); again.applySnapshot(JSON.parse(JSON.stringify(w.snapshot())));
  assert.equal(points(again.structures.get('b1')), 30);
  const p = player(again); toil(again, again.structures.get('b1'), [p], 30); assert.ok(p.belt.some((b) => b?.id === 'rifle'));
});

test('pieces come one by one', () => {
  const w = make(), h = player(w), s = bench(w); w.globalInventory = { ...rich };
  start(w, h, 'bullets', 3); assert.equal(w.globalInventory.metal, 93);
  toil(w, s, [h], 10); assert.equal(ammoCount(h, 'bullet'), 12); assert.equal(s.work.jobs[0].done, 1);
  const n = netBenches(w)[0]; assert.deepEqual([n.id, n.item, n.n, n.count, n.work], ['b1', 'bullet', 2, 3, 10]);
});

test('who gets it: a player who works, of two the one who began first, else it lies on the bench', () => {
  const w = make(), a = player(w), b = player(w, 22), c = crew(w), s = bench(w); w.globalInventory = { ...rich };
  start(w, a, 'bat'); toil(w, s, [c], 5); toil(w, s, [c, a], 8); assert.ok(a.belt.some((q) => q?.id === 'bat'));
  a.belt.fill(null); w.time += 2;
  start(w, a, 'bat'); toil(w, s, [b], 2); toil(w, s, [a, b], 10); assert.ok(b.belt.some((q) => q?.id === 'bat')); assert.ok(!a.belt.some(Boolean));
  w.time += 2;
  start(w, a, 'bullets'); toil(w, s, [c], 10); assert.deepEqual(s.work, { jobs: [], out: { bullet: 12 } });
  assert.deepEqual(netBenches(w)[0].out, [['bullet', 12]]);
  a.x += 9; w.handleBenchTake(a, { id: 'b1' }); assert.equal(ammoCount(a, 'bullet'), 0, 'not from over there'); a.x -= 9;
  w.handleBenchTake(a, { id: 'b1' }); assert.equal(ammoCount(a, 'bullet'), 12); assert.equal(s.work, undefined);
  take(w, a, s); assert.equal(ammoCount(a, 'bullet'), 12);
});

test('cancel gives back what is not finished, to whom it came from', () => {
  const go = (gone) => {
    const w = make(), h = player(w), o = player(w, 22), s = bench(w);
    h.inventory = { wood: 7, metal: 1 }; w.globalInventory = { wood: 20, metal: 20, nails: 20 };
    start(w, h, 'bat', 3); // 15 wood, 6 metal, 12 nails
    toil(w, s, [h], 25); assert.equal(s.work.jobs[0].done, 1);
    if (gone) { h.controller = null; }
    w.handleBenchCancel(o, { id: 'b1' });
    assert.equal(s.work, undefined); assert.deepEqual(o.inventory, {}); assert.equal(w.droppedItems.size, 0);
    return [h.inventory, w.globalInventory];
  };
  // stash paid 8 wood, 5 metal, 12 nails; two bats are 10 wood, 4 metal, 8 nails
  assert.deepEqual(go(false), [{ wood: 2 }, { wood: 20, metal: 19, nails: 16 }]);
  assert.deepEqual(go(true), [{}, { wood: 22, metal: 19, nails: 16 }]);
});

test('whoever paid and lives on in another body still gets it back', () => {
  const w = make(), h = player(w), s = bench(w); h.inventory = { metal: 2 };
  start(w, h, 'bullets'); h.controller = null; const next = player(w, 22); next.username = h.username; h.username = null;
  w.handleBenchCancel(next, { id: 'b1' }); assert.deepEqual([next.inventory, s.work], [{ metal: 2 }, undefined]);
});

test('the bench falls: material and what is finished lie on the ground, once', () => {
  const fall = {
    explosion: (w, s) => { for (let i = 0; i < 20 && w.structures.has(s.id); i++) w.explode(s.x, w.baseOf(s) + 0.5, s.z); },
    bite: (w, s) => { const z = spawnZombie(w, null, s.x + 1, s.z); w.groundEntity(z); for (let i = 0; i < 60 && w.structures.has(s.id); i++) w.zombieChew(z, { x: s.x - 2, y: z.y, z: s.z }); },
    delete: (w, s) => { w.structures.delete(s.id); w.structures.delete(s.id); },
  };
  for (const [how, f] of Object.entries(fall)) {
    const w = make(), h = player(w), a = crew(w), b = crew(w, 20, 21), s = bench(w, 21, 20, 'b1', how === 'bite' ? { type: 'toolshed' } : {}); w.globalInventory = { ...rich }; // (a bench is lower than a bite)
    start(w, h, 'rifle', 5); toil(w, s, [a, b], 35); assert.deepEqual(s.work.out, { rifle: 1 });
    for (const q of [h, a, b]) { q.x += 30; }
    f(w, s);
    assert.ok(!w.structures.has('b1'), how); assert.deepEqual(lying(w), how === 'bite' ? { metal: 32, wood: 12, nails: 12, rifle: 1 } : { metal: 36, wood: 16, nails: 16, rifle: 1 }, how); // a shed saves some
    assert.equal(work(w, s, a, 1), 'none', how);
  }
  const w = make(), h = player(w); bench(w); w.globalInventory = { ...rich }; start(w, h, 'rifle');
  const snap = JSON.parse(JSON.stringify(w.snapshot()));
  w.applySnapshot(snap); w.structures.clear(); assert.equal(w.droppedItems.size, 0);
});

test('the second one is told that it is taken, and pays nothing', () => {
  const w = make(), a = player(w), b = player(w, 22), s = bench(w); w.globalInventory = { ...rich }; b.inventory = { metal: 9 };
  start(w, a, 'bat'); const stash = { ...w.globalInventory };
  start(w, b, 'bullets');
  assert.equal(said(w, 'benchBusy')[0].target, b.id); assert.deepEqual([w.globalInventory, b.inventory, s.work.jobs.length], [stash, { metal: 9 }, 1]);
  bench(w, 20, 21, 'b2'); start(w, b, 'bullets', 1, 'b2'); assert.equal(w.structures.get('b2').work.jobs[0].name, 'Bullets (x12)');
});

test('nonsense changes nothing', () => {
  const w = make(), h = player(w), s = bench(w); w.globalInventory = { ...rich };
  bench(w, 26, 20, 'far'); bench(w, 20.5, 21, 'up', { y: h.y + 3 }); w.structures.set('wall', { id: 'wall', type: 'wall', x: 20, z: 21.5, rot: 0, hp: 100 });
  for (const count of [0, -1, 11, 1.5, 'x', undefined, null, NaN]) start(w, h, 'bat', count === undefined ? null : count);
  w.handleCraft(h, { recipeId: 'bat', benchId: 'b1' });
  for (const id of ['nothing', 'constructor', undefined, {}]) start(w, h, id);
  for (const id of ['far', 'up', 'wall', 'none', 'constructor']) { start(w, h, 'bat', 1, id); w.handleBenchCancel(h, { id }); w.handleBenchTake(h, { id }); }
  h.dead = true; start(w, h, 'bat'); h.dead = false;
  assert.deepEqual(w.globalInventory, rich); assert.equal(s.work, undefined); assert.ok(said(w, 'needBench').length);
  w.globalInventory = { metal: 5 }; start(w, h, 'bullets', 3); assert.ok(said(w, 'cantAfford').length); assert.deepEqual(w.globalInventory, { metal: 5 });
});

test('in the horde it is there at once', () => {
  const w = make({ instantCraft: true }), h = player(w), s = bench(w); w.globalInventory = { ...rich };
  start(w, h, 'bullets', 4); assert.equal(ammoCount(h, 'bullet'), 48); assert.equal(s.work, undefined); assert.equal(w.globalInventory.metal, 91);
  assert.equal(said(w, 'craft')[0].n, 48); assert.equal('benches' in w.netState(), false);
});

test('the sums of the menu', () => {
  assert.deepEqual(splitCost({ metal: 9 }, { metal: 5 }, { metal: 14 }), { metal: { need: 9, own: 5, stash: 14, takeOwn: 5, takeStash: 4, short: 0 } });
  assert.equal(splitCost({ metal: 9 }, { metal: 5 }, { metal: 1 }).metal.short, 3);
  assert.deepEqual([mostOf({ metal: 9 }, { metal: 5 }, { metal: 1 }), mostOf({ metal: 9 }, { metal: 5 }, { metal: 5 }), mostOf({ metal: 1 }, {}, { metal: 500 })], [0, 1, BENCH.MAX]);
  for (const r of Object.values(CRAFT_RECIPES)) assert.ok(['weapons', 'ammo', 'tools', 'medicine'].includes(categoryOf(r.output.item)), r.output.item);
  assert.deepEqual(['rifle', 'grenade', 'bullet', 'rocket', 'torch', 'vest', 'medkit'].map(categoryOf), ['weapons', 'weapons', 'ammo', 'ammo', 'tools', 'tools', 'medicine']);
});

// ---- a player holds E ----
const go = (w, s) => { for (let i = 0; i < Math.round(s * 15); i++) w.tick(DT); };
const hold = (w, h, id = 'b1') => w.handleHold(h, { what: 'bench', id });

test('five seconds of holding are five points, and others hear it', () => {
  const w = make(), h = player(w), s = bench(w); w.globalInventory = { ...rich };
  start(w, h, 'rifle'); hold(w, h); go(w, 5); assert.equal(points(s), 5);
  const e = said(w, 'hammer'); assert.ok(e.length >= 4 && e.length <= 6); assert.deepEqual([e[0].x, e[0].z], [21, 20]);
});

test('whoever leaves stops, and the progress stays', () => {
  const leave = {
    'lets go': (w, h) => w.handleHoldStop(h), 'walks off': (w, h) => { h.x -= 5; }, dies: (w, h) => { h.hp = 0; }, disconnects: (w, h) => w.leaveContainers(h),
    'is thrown over': (w, h) => { h.downUntil = w.time + 2; }, 'is gone': (w, h) => w.humans.delete(h.id),
  };
  for (const [how, f] of Object.entries(leave)) {
    const w = make(), h = player(w), s = bench(w); w.globalInventory = { ...rich };
    start(w, h, 'rifle'); hold(w, h); go(w, 5); f(w, h); w.tick(DT); go(w, 1);
    assert.equal(points(s), 5, how); assert.equal(w.holds.size, 0, how); assert.deepEqual(netBenches(w)[0].by, [], how);
  }
});

test('nothing to do, or done: the hold ends', () => {
  const w = make(), h = player(w); bench(w); w.globalInventory = { ...rich };
  hold(w, h); assert.equal(w.holds.size, 0); assert.equal(said(w, 'holdEnd')[0].target, h.id);
  w.events.length = 0; start(w, h, 'torch'); hold(w, h); go(w, 7.8); assert.equal(said(w, 'holdEnd').length, 0);
  go(w, 0.4); assert.equal(ammoCount(h, 'torch'), 3); assert.equal(said(w, 'holdEnd').length, 1); assert.equal(w.holds.size, 0);
});

test('a third player waits for a place', () => {
  const w = make(), hs = [player(w), player(w, 22), player(w, 21, 21)], s = bench(w); w.globalInventory = { ...rich };
  start(w, hs[0], 'rifle'); for (const h of hs) hold(w, h);
  go(w, 5); assert.equal(points(s), 10); assert.equal(said(w, 'holdEnd').length, 0); assert.equal(w.holds.size, 3);
  w.handleHoldStop(hs[0]); go(w, 5); assert.equal(points(s), 20);
});

test('every item one can craft has a picture or a colour', () => {
  const items = Object.values(CRAFT_RECIPES).map((r) => r.output.item), file = (id) => new URL(`../client/public/icons/${id}.webp`, import.meta.url);
  for (const id of items) assert.ok(existsSync(file(id)) || getItem(id).color !== undefined, id);
  const with_ = items.filter((id) => existsSync(file(id)));
  assert.ok(with_.length >= 12, `${with_.length} pictures`);
  assert.deepEqual(readdirSync(new URL('../client/public/icons', import.meta.url)).map((f) => f.replace('.webp', '')).sort(), [...ICONS].sort());
  for (const id of with_) assert.ok(statSync(file(id)).size <= 12288, id);
});
