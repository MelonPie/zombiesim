// The people of a base mend what is damaged there and tend its gardens (server/upkeep.js, #70).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../server/World.js';
import { bodyOpenAt } from '../server/combat.js';
import { makeHuman } from '../server/Survivor.js';
import { setOrder } from '../server/survivorAI.js';
import { spawnZombie } from '../server/Zombie.js';
import { put } from '../server/bench.js';
import { fixture } from '../server/furnish.js';
import { inBed } from '../server/seats.js';
import { turnClock } from '../server/night.js';
import { damagedIn, fullHp } from '../server/upkeep.js';
import { V, vkey, columnInfo, solidVoxel, voxelMaterialAt } from '../shared/voxel.js';
import { slabKey } from '../shared/slabs.js';
import { durabilityOf } from '../shared/blocks.js';
import { UPKEEP, inBase } from '../shared/bases.js';
import { generateSurvivorWorld, generateWorld } from '../shared/worldgen.js';

const DT = 1 / 15;
const make = (more = {}) => new World(7, { layout: generateSurvivorWorld(7, 't', !!more.house), wanderers: false, migration: false, water: false, populate: false, bases: true, ...more });
const crew = (w, x, z, more = {}) => { const h = makeHuman(w, { name: `C${w.humans.size}`, x, z, faction: true, hp: 100 }); w.groundEntity(h); return Object.assign(h, more); };
const base = (w, x, z, id = `m${x},${z}`) => { w.structures.set(id, { id, type: 'base', name: id, x, z, rot: 0, hp: 200, buildingId: null }); return w.structures.get(id); };
const thing = (w, type, x, z, hp, more = {}) => { const s = { id: `${type}${x},${z}`, type, x, z, rot: 0, hp, buildingId: null, ...more }; w.structures.set(s.id, s); return s; };
const run = (w, s, each) => { for (let t = 0; t < s; t += DT) { w.tick(DT); w.events.length = 0; if (each?.(t)) return t; } return null; };
const bench = (w, x, z, work = 5) => { const s = thing(w, 'bench', x, z, 150); put(w, s, { what: 'bullets', name: 'Bullets', gives: ['bullet', 12], cost: { metal: 2 }, count: 1, work, by: 'x', paid: { own: {}, stash: { metal: 2 } } }); return s; };
const keys = (w, b) => damagedIn(w, b).map((p) => p.key).sort();
const at = (h) => h.mind === 'mend';
// The test house stands on 14 x 12 m round (0, 0), its door in the wall towards +z.
const house = (w) => Object.values(w.buildings)[0];
const hurt = (w, gx, gy, gz, part = 0.5) => { const k = vkey(gx, gy, gz), ci = columnInfo(w.vctx, gx, gz); assert.ok(ci); w.voxHealth.set(k, durabilityOf('wood') * part); return k; };
// A block of the wall towards -z, `i` columns from its corner and `k` rows over the floor.
const inWall = (w, i, k, part) => { const v = house(w).vox; return hurt(w, v.gx0 + i, v.baseVy + k, v.gz0, part); };
const doorOf = (w) => [...w.doors.values()][0];
// Path searches for a piece, not those for a stroll.
const searches = (w, h) => { const c = { n: 0 }; let left = 0; Object.defineProperty(w, 'humanPathBudget', { get: () => left, set: (v) => { if (v === left - 1 && h.mend) c.n++; left = v; } }); return c; };
// One of the dead that stays where it is, after `target` or idle.
const pinned = (w, x, z, target) => { const q = spawnZombie(w, null, x, z); w.groundEntity(q); for (const [k, v] of Object.entries({ x, z, target, state: target ? 'chase' : 'idle' })) Object.defineProperty(q, k, { get: () => v, set() {} }); return q; };

// ---- what is damaged ----

test('what counts as damaged', () => {
  const w = make({ house: true }), b = base(w, 0, 0), v = house(w).vox;
  const wall = inWall(w, 6, 2), floor = hurt(w, v.gx0 + 5, v.baseVy, v.gz0 + 5, 0.3), d = doorOf(w), p = thing(w, 'wall', 3, 9, 100);
  d.hp = 50; b.hp = 100;
  assert.deepEqual(keys(w, b), [`d:${d.id}`, `s:${b.id}`, `s:${p.id}`, `v:${wall}`, `v:${floor}`].sort());
  // none of these
  thing(w, 'wall', 13, 9, 100); thing(w, 'wall', -3, 9, 300); w.destroyed.add(inWall(w, 12, 2)); w.voxHealth.delete(vkey(v.gx0 + 12, v.baseVy + 2, v.gz0));
  hurt(w, 4, columnInfo(w.vctx, 4, 20).tVy, 20); // earth
  w.voxHealth.set(slabKey(columnInfo(w.vctx, 6, 20), 6, 20), 20); // where a slab would be
  for (const [i, type] of ['streetlamp', 'bed', 'prop'].entries()) { fixture(w, type, -8 + i * 2, 9, { id: `f${i}` }); w.structures.get(`f${i}`).hp /= 2; }
  inWall(w, 10, v.ny - 1); // the roof: nobody reaches it
  assert.equal(damagedIn(w, b).length, 5);
  d.broken = true; assert.equal(damagedIn(w, b).length, 4);
  const far = base(w, 40, 0); assert.deepEqual(keys(w, far), []);
});
test('full health', () => {
  const s = (type, more) => fullHp({ type, ...more });
  assert.deepEqual([s('wall'), s('garden'), s('base'), s('wall', { maxHp: 40 })], [300, 100, 200, 40]);
  const w = make(), b = base(w, 0, 0); thing(w, 'garden', 5, 5, 100); assert.deepEqual(keys(w, b), []);
});

// ---- mending ----

test('a wall, a door and a placed wall are whole again', () => {
  const w = make({ house: true }), b = base(w, 0, 0), h = crew(w, 2, 2, { homeBase: b.id, inventory: { wood: 7 } });
  const k = inWall(w, 6, 2), hole = inWall(w, 8, 2), d = doorOf(w), p = thing(w, 'wall', 3, 9, 150);
  w.voxHealth.delete(hole); w.destroyed.add(hole); d.hp = 50; w.globalInventory.wood = 9;
  assert.ok(run(w, 180, () => !damagedIn(w, b).length) !== null, JSON.stringify(keys(w, b)));
  assert.ok(!w.voxHealth.has(k)); assert.equal(d.hp, 150); assert.equal(p.hp, 300); assert.ok(w.destroyed.has(hole));
  assert.equal(h.inventory.wood, 7); assert.equal(w.globalInventory.wood, 9);
});
test('5 hp a second', () => {
  const w = make(), b = base(w, 0, 0), p = thing(w, 'wall', 5, 0, 200); crew(w, 4, 0, { homeBase: b.id });
  run(w, 5, () => p.hp > 200); const t = run(w, 40, () => p.hp >= 300) + 2; // the first ten have taken two seconds
  assert.ok(t > 18 && t < 22, `${t} s`); assert.equal(p.hp, 300);
});
test('one person per piece', () => {
  const w = make(), b = base(w, 0, 0), one = thing(w, 'wall', 5, 0, 100), hs = [crew(w, 3, 2, { homeBase: b.id }), crew(w, 3, -2, { homeBase: b.id })];
  let most = 0; run(w, 10, () => { most = Math.max(most, hs.filter(at).length); }); assert.equal(most, 1);
  const two = thing(w, 'wall', 5, 6, 100), first = [];
  run(w, 25, (t) => { if (t < 4) return; assert.deepEqual(hs.map(at), [true, true]); const now = hs.map((h) => h.mend.key); if (!first.length) first.push(...now); assert.deepEqual(now, first); });
  assert.deepEqual([...first].sort(), [`s:${one.id}`, `s:${two.id}`]);
});
test('two blocks side by side: they do not stand in each other', () => {
  const w = make({ house: true }), b = base(w, 0, 0), hs = [crew(w, 0, -3, { homeBase: b.id }), crew(w, 1, -3, { homeBase: b.id })];
  inWall(w, 12, 2, 0.05); inWall(w, 13, 2, 0.05);
  run(w, 14, (t) => { if (t > 6) { assert.ok(hs.every(at)); assert.ok(Math.hypot(hs[0].x - hs[1].x, hs[0].z - hs[1].z) > 0.6); } });
});
test('a piece whose only place is taken is not given up for everybody', () => {
  // two damaged walls at the end of a lane one body wide: whoever is second waits for the first, and then does the other
  const w = make(), b = base(w, 0, 0), one = thing(w, 'wall', 5, 0, 250), two = thing(w, 'wall', 5, 0.7, 250), hs = [crew(w, 3, 0.3, { homeBase: b.id }), crew(w, 1, 0.3, { homeBase: b.id })];
  for (let x = 1.5; x <= 7; x += 0.5) for (const z of [-1, 1.75]) thing(w, 'wall', x, z, 300);
  for (const z of [-1, -0.4, 0.3, 1, 1.75]) thing(w, 'wall', 6, z, 300);
  assert.ok(run(w, 45, () => one.hp === 300 && two.hp === 300) !== null, `${one.hp} ${two.hp} ${hs.map((h) => h.mind)}`);
});
test('not under the teeth', () => {
  for (const awake of [true, false]) {
    const w = make({ house: true }), b = base(w, 0, 0), h = crew(w, 0, -3, { homeBase: b.id }), k = inWall(w, 12, 2, 0.1), hp = w.voxHealth.get(k);
    const z = pinned(w, -1, -8.5, awake ? h.id : null);
    run(w, 10, () => { assert.ok(!h.seen?.length); if (awake) assert.ok(!at(h)); });
    if (!awake) { assert.ok(w.voxHealth.get(k) > hp, 'one that stands idle does not count'); continue; }
    assert.equal(w.voxHealth.get(k), hp);
    w.zombies.delete(z.id); assert.ok(run(w, 5, () => at(h)) !== null);
  }
});
test('they rest while they see one', () => {
  const w = make(), b = base(w, 0, 0), h = crew(w, 5.5, 0, { homeBase: b.id }), p = thing(w, 'wall', 4, 0, 100), saw = [];
  pinned(w, 20.8, 0, null);
  run(w, 12, () => { assert.notEqual(h.mind, 'fight'); if (h.seen?.length) { saw.push(p.hp); assert.ok(!at(h)); } });
  assert.ok(saw.length > 3 && saw[0] === 100, `${saw.length}`);
});
test('gone meanwhile', () => {
  const w = make({ house: true }), b = base(w, 0, 0), h = crew(w, 0, -3, { homeBase: b.id }), k = inWall(w, 12, 2, 0.05);
  run(w, 6); assert.ok(at(h)); const [x, y, z] = k.split(',').map(Number); w.damageVoxel(x, y, z, 1e9);
  assert.ok(run(w, 1, () => !at(h)) !== null); run(w, 5); assert.ok(w.destroyed.has(k) && !w.voxHealth.has(k));
  const v = make(), c = base(v, 0, 0), g = crew(v, 4, 0, { homeBase: c.id }), p = thing(v, 'wall', 5, 0, 50);
  run(v, 4); assert.ok(at(g)); v.structures.delete(p.id);
  assert.ok(run(v, 1, () => !at(g)) !== null); run(v, 3); assert.ok(!v.structures.has(p.id));
});
test('the roof', () => {
  const w = make({ house: true }), b = base(w, 0, 9), v = house(w).vox, s = bench(w, 5, 9, 5), h = crew(w, 3, 9, { homeBase: b.id }), c = searches(w, h);
  for (let i = 0; i < 60; i++) hurt(w, v.gx0 + 2 + (i % 20), v.baseVy + v.ny - 1, v.gz0 + v.nz - 3 - Math.floor(i / 20));
  assert.ok(run(w, 20, () => { assert.ok(!at(h)); return !s.work.jobs.length; }) !== null); assert.equal(c.n, 0);
});
test('shut in', () => {
  const w = make(), b = base(w, 0, 0), h = crew(w, -5, 0, { homeBase: b.id }), p = thing(w, 'wall', 6, 0, 100), c = searches(w, h);
  for (let i = -4; i <= 4; i++) for (const [x, z] of [[6 + i, -4], [6 + i, 4], [2, i], [10, i]]) if (!w.structures.has(`wall${x},${z}`)) thing(w, 'wall', x, z, 300, { long: 1 });
  const until = () => h.noMend?.get(`s:${p.id}`) ?? 0;
  assert.ok(run(w, 45, () => until() > 0) !== null); const first = until();
  assert.ok(c.n >= 1 && c.n <= 3, `${c.n} searches`); assert.ok(first > w.time + 59);
  run(w, 58, () => assert.ok(!at(h))); assert.equal(p.hp, 100);
  assert.ok(run(w, 45, () => until() > first) !== null, 'tried once more');
});
test('few messages', () => {
  const w = make(), b = base(w, 0, 0); thing(w, 'wall', 5, 0, 10); crew(w, 4, 0, { homeBase: b.id });
  run(w, 2); let n = 0; run(w, 20, () => { if (w.dirty) n++; w.dirty = false; });
  assert.ok(n >= 8 && n <= 12, `${n}`);
});
test('only at home', () => {
  const cases = { 'no base': {}, stay: { order: { type: 'stay', x: 4, z: 0 } }, post: { post: true }, 'no bases here': { opts: { bases: false }, out: true } };
  for (const [why, { order, post, out }] of Object.entries(cases)) {
    const w = make(out ? { bases: false } : {}), b = out ? null : base(w, 0, 0), p = thing(w, 'wall', 5, 0, 100), h = crew(w, 4, 0, { homeBase: why === 'no base' || out ? null : b.id, ...(order ? { order } : {}) });
    if (post) { const t = thing(w, 'tower', 3, 4, 200, { garrison: h.id }); h.stationedStructure = t.id; }
    run(w, 8, () => assert.ok(!at(h), why)); assert.equal(p.hp, 100, why);
  }
});
test('called away', () => {
  const w = make(), b = base(w, 0, 0), h = crew(w, 4, 0, { homeBase: b.id }), p = thing(w, 'wall', 5, 0, 100), boss = crew(w, 3, 2, { controller: 'c1', username: 'Ann', homeBase: null });
  h.greetAt = 1e9; run(w, 6); assert.ok(at(h) && p.hp > 100); const hp = p.hp;
  assert.ok(setOrder(w, boss, h, 'follow')); run(w, DT / 2); assert.equal(h.mind, 'follow'); run(w, 5); assert.equal(p.hp, hp);
});
test('a way that leads far out of the area is not begun over and over', () => {
  // the wall of the house towards -z lies on the edge, a row of placed walls forces them round the outside
  const w = make({ house: true }), b = base(w, 0, 6.2), h = crew(w, 0, 8, { homeBase: b.id }), k = inWall(w, 14, 2);
  for (let x = -6; x <= 6; x++) thing(w, 'wall', x, -3.4, 300, { long: 1 });
  let begun = 0, was = false; run(w, 90, () => { if (at(h) && !was) begun++; was = at(h); });
  assert.ok(begun <= 3 || !w.voxHealth.has(k), `${begun} times`);
});

// ---- in the houses of Survival ----

// A free place for the marker beside the house, or null.
function marker(w, b) {
  const hx = b.vox.nx * V / 2, hz = b.vox.nz * V / 2, cx = (b.vox.gx0 * V) + hx, cz = b.vox.gz0 * V + hz;
  for (const off of [2, 3]) for (const [x, z] of [[cx + hx + off, cz], [cx - hx - off, cz], [cx, cz + hz + off], [cx, cz - hz - off]]) if (bodyOpenAt(w, x, z) && bodyOpenAt(w, x + 1, z + 1.5) && !w.solids.tooNear(x, z, undefined, 1)) return [x, z];
  return null;
}
for (const seed of [7, 21, 58]) test(`a real house: seed ${seed}`, () => {
  const layout = generateWorld(seed), w = new World(seed, { layout, wanderers: false, migration: false, populate: false, bases: true, water: false });
  const b = Object.values(w.buildings).find((q) => q.kind === 'house' && q.area === 'village' && marker(w, q)), m = base(w, ...marker(w, b)), v = b.vox;
  // the wall that lies deepest in the area, its lower two metres at half their health
  const lines = [[1, 0, v.gx0, v.gz0], [1, 0, v.gx0, v.gz0 + v.nz - 1], [0, 1, v.gx0, v.gz0], [0, 1, v.gx0 + v.nx - 1, v.gz0]].map(([i, j, x, z]) => Array.from({ length: i ? v.nx : v.nz }, (_, n) => [x + i * n, z + j * n]));
  const deep = (l) => l.filter(([x, z]) => inBase(m, (x + 0.5) * V, (z + 0.5) * V)).length, side = lines.reduce((a, l) => (deep(l) / l.length > deep(a) / a.length ? l : a));
  for (const [gx, gz] of side) for (let k = 1; k <= 4; k++) { const mat = voxelMaterialAt(w.vctx, gx, v.baseVy + k, gz); if (mat && solidVoxel(w.vctx, gx, v.baseVy + k, gz)) w.voxHealth.set(vkey(gx, v.baseVy + k, gz), durabilityOf(mat) / 2); }
  for (const d of w.doors.values()) if (d.buildingId === b.id) d.hp = 75;
  const hs = [0, 1].map((i) => crew(w, m.x + i, m.z + 1.5, { homeBase: m.id })), before = damagedIn(w, m).length, still = new Map();
  assert.ok(before > 20, `${before}`);
  run(w, 900, () => {
    for (const h of hs) { const s = still.get(h); if (!s || Math.hypot(h.x - s.x, h.z - s.z) > 0.5 || ['mend', 'bed', 'idle'].includes(h.mind)) still.set(h, { x: h.x, z: h.z, t: w.time }); else assert.ok(w.time - s.t < 40, `${h.mind} at ${h.x}, ${h.z}`); }
    return !(Math.floor(w.time) % 5) && !damagedIn(w, m).length;
  });
  const left = damagedIn(w, m); assert.ok(left.length <= before / 10, `${left.length} of ${before}: ${left.map((p) => p.key).join(' ')}`);
});

// ---- gardens ----

const garden = (w, x, z, more = {}) => thing(w, 'garden', x, z, 100, more);
const tends = (h) => h.mind === 'garden';

test('a round', () => {
  const w = make(), b = base(w, 0, 0), g = garden(w, 5, 5), h = crew(w, 3, 1, { homeBase: b.id });
  let spent = 0, began = null, done = null, again = null;
  run(w, 600, (t) => {
    if (tends(h) && h.mend?.there && done === null) spent += DT;
    if (tends(h)) began ??= t;
    if (done === null && g.care) { done = t; assert.ok(g.care > UPKEEP.CARE - 1); }
    else if (done !== null) { if (tends(h) && t > done + 1) again ??= t - done; assert.ok(g.care > 0, `ran out at ${t}`); }
  });
  assert.ok(began < 3); assert.ok(spent > 9 && spent < 11, `${spent} s`); assert.ok(again >= UPKEEP.ROUND && again < UPKEEP.CARE, `again after ${again} s`);
});
test('as with a gardener', () => {
  const cans = (how, s) => {
    const w = make({ hunger: true }), b = base(w, 0, 0), g = garden(w, 5, 5), c = thing(w, 'chest', -5, -5, 120, { items: [] });
    crew(w, 20, 20, { controller: 'c1', username: 'Ann', god: true });
    if (how.includes('people')) crew(w, 3, 1, { homeBase: b.id });
    if (how.includes('post')) { const k = crew(w, 5, 7.5, { homeBase: b.id, stationedStructure: g.id }); g.garrison = k.id; }
    if (how.includes('care')) g.care = 1e9;
    run(w, s); return [(c.items.find((i) => i?.[0] === 'food') || [0, 0])[1], g.growth];
  };
  assert.equal(cans('people', 310)[0], 3); assert.equal(cans('post', 310)[0], 3); assert.equal(cans('post people care', 310)[0], 3); assert.equal(cans('', 210)[0], 1);
  const slow = cans('', 40)[1]; for (const how of ['care', 'post', 'post care']) assert.ok(Math.abs(cans(how, 40)[1] - 2 * slow) < 0.5, how);
});
test('not where a gardener is posted', () => {
  const w = make(), b = base(w, 0, 0), g = garden(w, 5, 5), h = crew(w, 3, 1, { homeBase: b.id }), k = crew(w, 5, 7.5, { homeBase: b.id, stationedStructure: g.id }); g.garrison = k.id;
  run(w, 20, () => assert.ok(!tends(h))); assert.equal(g.care, undefined);
});
test('gardens before the bench', () => {
  const w = make(), b = base(w, 0, 0), s = bench(w, -5, 0, 500), h = crew(w, -3, 0, { homeBase: b.id }); run(w, 5); assert.equal(h.mind, 'bench');
  const g = garden(w, 5, 5); assert.ok(run(w, 30, () => g.care > 0) !== null); const p = s.work.jobs[0].points; run(w, 20); assert.ok(s.work.jobs[0].points > p + 5);
});
test('repairs before gardens, but what was begun is finished', () => {
  const w = make(), b = base(w, 0, 0), g = garden(w, 5, 5), p = thing(w, 'wall', -5, 0, 280), h = crew(w, 3, 1, { homeBase: b.id });
  run(w, 60, () => { assert.ok(!tends(h) || p.hp === 300); return g.care > 0; }); assert.ok(g.care > 0);
  const v = make(), c = base(v, 0, 0), f = garden(v, 5, 5), e = crew(v, 3, 1, { homeBase: c.id }); run(v, 6); assert.ok(tends(e) && e.mend.there);
  const q = thing(v, 'wall', -5, 0, 200); run(v, 20, () => { if (!f.care) assert.ok(tends(e)); return f.care > 0; }); assert.ok(f.care > 0); assert.equal(q.hp, 200); assert.ok(run(v, 5, () => at(e)) !== null);
});
test('two people, two gardens', () => {
  const w = make(), b = base(w, 0, 0), a = garden(w, 5, 5), c = garden(w, -5, 5); for (const x of [-1, 1]) crew(w, x, 0, { homeBase: b.id });
  run(w, 20); assert.ok(a.care > 0 && c.care > 0);
});
test('the strawberries stay', () => {
  const w = make(), b = base(w, 0, 0), g = garden(w, 5, 5, { crop: 3, growth: 150 }); crew(w, 3, 1, { homeBase: b.id });
  run(w, 30); assert.ok(g.care > 0); assert.equal(g.crop, 3);
});
test('after a restart', () => {
  const w = make(); base(w, 0, 0); garden(w, 5, 5, { care: 150 }); w.time = 5000;
  const v = make(); v.applySnapshot(JSON.parse(JSON.stringify(w.snapshot()))); const g = [...v.structures.values()].find((s) => s.type === 'garden');
  run(v, 148); assert.ok(g.care > 0); run(v, 4); assert.ok(!('care' in g));
});
test('outside a base, and among the settlers of /longsim', () => {
  const w = make(), b = base(w, 0, 0), g = garden(w, 16, 0); crew(w, 5, 0, { homeBase: b.id }); crew(w, 18, 3); run(w, 30); assert.ok(!('care' in g));
  const v = make(), f = garden(v, 5, 5); v.sim = { tickGarden() {} }; v.tickStructures(1); v.sim = null; assert.ok(!('care' in f));
});
test('at night', () => {
  const w = make({ nights: true }), b = base(w, 0, 0); turnClock(w, 0.9); fixture(w, 'bed', 0, -5, { id: 'bed' }); const h = crew(w, 2, -4, { homeBase: b.id });
  assert.ok(run(w, 30, () => inBed(w, h)) !== null); const g = garden(w, 5, 5); run(w, 20, () => assert.ok(inBed(w, h))); assert.ok(!g.care);
});
