// Survivors who work at a base (#69): server/stationed.js and what it changes elsewhere.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../server/World.js';
import { makeHuman } from '../server/Survivor.js';
import { claimBody, rebindOnDeath, station, assignStructure, unassignStructure } from '../server/Player.js';
import { setOrder } from '../server/survivorAI.js';
import { homeOf, atHome, restoreSurvivors } from '../server/stationed.js';
import { mayStaff, inBase } from '../shared/bases.js';
import { put } from '../server/bench.js';
import { fixture } from '../server/furnish.js';
import { inBed } from '../server/seats.js';
import { turnClock } from '../server/night.js';
import { spawnZombie } from '../server/Zombie.js';
import { generateSurvivorWorld } from '../shared/worldgen.js';

const DT = 1 / 15;
const make = (more = {}) => new World(7, { layout: generateSurvivorWorld(7, 't', !!more.house), wanderers: false, migration: false, water: false, populate: false, bases: true, ...more });
const crew = (w, x, z, more = {}) => { const h = makeHuman(w, { name: `C${w.humans.size}`, x, z, faction: true, hp: 100 }); w.groundEntity(h); return Object.assign(h, more); };
const boss = (w, x, z, more = {}) => crew(w, x, z, { controller: 'c1', username: 'Ann', ...more });
const base = (w, x, z, id = `m${x},${z}`) => { w.structures.set(id, { id, type: 'base', name: id, x, z, rot: 0, hp: 200, buildingId: null }); return w.structures.get(id); };
const run = (w, s, each) => { for (let t = 0; t < s; t += DT) { w.tick(DT); w.events.length = 0; if (each?.(t)) return t; } return null; };
const said = (w, h) => w.events.filter((e) => e.kind === 'say' && e.id === h.id).map((e) => e.text);
const net = (w, h) => w.netState().players.find((p) => p.id === h.id);

// ---- the order ----

test('the slice gives them a base', () => {
  const w = make(), b = base(w, 0, 0), p = boss(w, 3, 0), h = crew(w, 5, 0, { order: { type: 'stay', x: 5, z: 0 } }), other = crew(w, 7, 0);
  assert.equal(setOrder(w, p, h, 'base'), true);
  assert.equal(h.homeBase, b.id); assert.equal(h.order, null);
  assert.deepEqual(said(w, h), ["I'll work at the base."]);
  assert.equal(net(w, h).base, b.id);
  assert.ok(!('base' in net(w, other)) && !('base' in net(w, p)));
  assert.equal(homeOf(w, h), b); assert.equal(atHome(w, h), b);
  setOrder(w, p, h, 'follow'); assert.equal(atHome(w, h), null);
});

test('which base: the one both stand in, else their own, else the nearest', () => {
  const w = make(), a = base(w, -30, 0), b = base(w, 0, 0), p = boss(w, 2, 0), h = crew(w, 4, 0, { homeBase: a.id });
  setOrder(w, p, h, 'base'); assert.equal(h.homeBase, b.id, 'both in B');
  Object.assign(h, { x: 14, homeBase: a.id }); Object.assign(p, { x: 11 });
  setOrder(w, p, h, 'base'); assert.equal(h.homeBase, a.id, 'only the player in B: their own');
  h.homeBase = null; setOrder(w, p, h, 'base'); assert.equal(h.homeBase, b.id, 'none of their own: the nearest');
});

test('without any base they say so and keep their order', () => {
  const w = make(), p = boss(w, 3, 0), order = { type: 'stay', x: 5, z: 0 }, h = crew(w, 5, 0, { order });
  assert.equal(setOrder(w, p, h, 'base'), false);
  assert.deepEqual(said(w, h), ['There is no base to work at.']); assert.equal(h.order, order);
});

test('only where there are bases', () => {
  const w = make({ bases: false }), p = boss(w, 3, 0), h = crew(w, 5, 0);
  assert.equal(setOrder(w, p, h, 'base'), false); assert.deepEqual(said(w, h), []);
});

test('follow keeps it, the others end it', () => {
  for (const [type, stays] of Object.entries({ follow: true, stay: false, patrol: false, loot: false, guard: false, station: false })) {
    const w = make({ house: true }), b = base(w, 0, 12), p = boss(w, 0, 10), h = crew(w, 2, 10, { homeBase: b.id });
    if (type === 'station') assert.ok(station(w, p, h.id, Object.keys(w.buildings)[0])); else assert.ok(setOrder(w, p, h, type), type);
    assert.equal(h.homeBase, stays ? b.id : null, type);
  }
});

test('the leader has left: home with a base, else they wait there', () => {
  for (const has of [true, false]) {
    const w = make(), b = base(w, 0, 0), p = boss(w, 3, 0), h = crew(w, 5, 0, { homeBase: has ? b.id : null });
    setOrder(w, p, h, 'follow'); run(w, 1); assert.equal(h.order.type, 'follow');
    p.controller = null; run(w, 0.2);
    assert.equal(h.order?.type, has ? undefined : 'stay'); assert.equal(h.homeBase, has ? b.id : null);
  }
});

test('the marker is gone', () => {
  const w = make(), b = base(w, 0, 0), p = boss(w, 3, 0), h = crew(w, 5, 0, { homeBase: b.id }), f = crew(w, 6, 2, { homeBase: b.id });
  setOrder(w, p, f, 'follow');
  w.structures.delete(b.id);
  assert.ok(!('base' in net(w, h)));
  assert.equal(homeOf(w, h), null); assert.equal(h.homeBase, null); assert.equal(f.homeBase, null);
  assert.equal(f.order.type, 'follow');
  // something else gets the same id
  h.homeBase = b.id; w.structures.set(b.id, { id: b.id, type: 'bench', x: 0, z: 0, rot: 0, hp: 9 }); assert.equal(homeOf(w, h), null);
});

test('nobody of a base is taken over', () => {
  for (const second of [true, false]) for (const how of ['claim', 'death']) {
    const w = make({ house: true }), b = base(w, 0, 12), h = crew(w, 0, 10, { homeBase: b.id }), o = second && crew(w, 2, 10);
    const dead = how === 'death' && boss(w, 4, 10), body = dead ? rebindOnDeath(w, 'c2', dead) : claimBody(w, 'c2');
    assert.notEqual(body, h); if (o) assert.equal(body, o);
    assert.equal(body.controller, 'c2'); assert.equal(h.controller, null); assert.equal(h.homeBase, b.id); assert.equal(body.homeBase, null);
  }
});

// ---- posts and saves ----

const tower = (w, x, z, type = 'tower') => { const s = { id: `t${x},${z}`, type, x, z, rot: 0, hp: 200, buildingId: null }; w.structures.set(s.id, s); return s; };

test('whose people may be put on a post', () => {
  const b = { id: 'a' };
  assert.deepEqual([mayStaff(b, 'a'), mayStaff(b, 'b'), mayStaff(b, null), mayStaff(null, 'a'), mayStaff(null, undefined)], [true, false, true, false, true]);
});

test('who is put on a post', () => {
  const w = make(), a = base(w, 0, 0), b = base(w, 40, 0), p = boss(w, 3, 0), t = tower(w, 5, 5);
  const ofB = crew(w, 6, 5, { homeBase: b.id }), free = crew(w, 7, 5), away = crew(w, 8, 5, { homeBase: a.id, order: { type: 'follow', leader: 'Ann' } }), home = crew(w, 9, 5, { homeBase: a.id });
  for (const who of [home, free, away]) {
    assert.ok(assignStructure(w, p, t.id)); assert.equal(t.garrison, who.id); assert.equal(who.homeBase, a.id); assert.equal(who.stationedStructure, t.id); assert.equal(who.order, null);
    unassignStructure(w, t.id); assert.equal(who.homeBase, a.id, 'taken off the post they stay'); w.humans.delete(who.id);
  }
  assert.equal(assignStructure(w, p, t.id), false); assert.equal(ofB.stationedStructure ?? null, null);
  const out = tower(w, 20, 20); assert.equal(assignStructure(w, p, out.id), false, 'outside nobody of a base');
  const one = crew(w, 19, 20); assert.ok(assignStructure(w, p, out.id)); assert.equal(out.garrison, one.id); assert.equal(one.homeBase, null);
});

test('a marker built round a manned tower', () => {
  const w = make(), p = boss(w, 3, 0, { inventory: { wood: 50, cloth: 50 } }), t = tower(w, 8, 0), far = tower(w, 30, 0), g = crew(w, 8, 0), f = crew(w, 30, 0);
  assert.ok(assignStructure(w, p, t.id) && assignStructure(w, p, far.id));
  w.handlePlace(p, { recipeId: 'base', x: 5, z: 0 });
  const b = [...w.structures.values()].find((s) => s.type === 'base');
  assert.equal(g.homeBase, b.id); assert.equal(f.homeBase, null);
});

const reload = (w) => {
  const v = make(); v.applySnapshot(JSON.parse(JSON.stringify(w.snapshot())));
  const had = new Set(v.humans.keys()); makeHuman(v, { x: 30, z: 30 }); restoreSurvivors(v);
  return { v, by: (name) => [...v.humans.values()].find((h) => !had.has(h.id) && h.name === name) };
};
test('saved and loaded', () => {
  const w = make(), a = base(w, 0, 0), p = boss(w, 3, 0), t = tower(w, 5, 5), gone = base(w, 60, 0);
  crew(w, 9, 5, { name: 'Gun', homeBase: a.id, mags: { pistol: 4 } }); assert.ok(assignStructure(w, p, t.id));
  crew(w, 2, 2, { name: 'Fol', homeBase: a.id, order: { type: 'follow', x: 1, z: 1, leader: 'Ann' } });
  crew(w, 2, 4, { name: 'None' }); crew(w, 2, 6, { name: 'Lost', homeBase: gone.id }); w.structures.delete(gone.id);
  const { v, by } = reload(w), gun = by('Gun');
  assert.equal(gun.homeBase, a.id); assert.equal(gun.stationedStructure, t.id); assert.deepEqual(gun.mags, { pistol: 4 });
  assert.equal(v.structures.get(t.id).garrison, gun.id); assert.notEqual(gun.id, t.garrison, 'the ids are new ones');
  assert.equal(by('Fol').homeBase, a.id); assert.equal(by('Fol').order.leader, 'Ann');
  assert.equal(by('None').homeBase, null); assert.equal(by('Lost').homeBase, null);
  run(v, 1); assert.equal(v.structures.get(t.id).garrison, gun.id);
});
test('a post from an old save: free, and nobody wrong on it', () => {
  const w = make(), t = tower(w, 5, 5), h = crew(w, 2, 2, { name: 'Old' });
  for (const id of ['h3', h.id]) { t.garrison = id; const { v, by } = reload(w); assert.equal(v.structures.get(t.id).garrison, null); assert.equal(by('Old').stationedStructure ?? null, null); }
});

// ---- life in the area ----

const bench = (w, x, z, work = 5) => { const s = { id: `b${x},${z}`, type: 'bench', x, z, rot: 0, hp: 150, buildingId: null }; w.structures.set(s.id, s); put(w, s, { what: 'bullets', name: 'Bullets', gives: ['bullet', 12], cost: { metal: 2 }, count: 1, work, by: 'x', paid: { own: {}, stash: { metal: 2 } } }); return s; };
const done = (s) => !s.work.jobs.length;
const zombie = (w, x, z, more = {}) => { const q = spawnZombie(w, null, x, z); w.groundEntity(q); return Object.assign(q, more); };
const armed = { belt: [{ id: 'bat', qty: 1 }, null, null, null, null, null, null, null] };

test('they work at every bench of the area, at none outside', () => {
  const w = make(), b = base(w, 0, 0), one = bench(w, -11, -11), two = bench(w, 11, 11), out = bench(w, 14, 0);
  crew(w, 10, 0, { homeBase: b.id });
  assert.ok(run(w, 90, () => done(one) && done(two)) !== null, 'both are done');
  run(w, 20); assert.equal(out.work.jobs[0].points, 0);
});
test('a bench at the very edge is no reason to walk to and fro', () => {
  const w = make(), b = base(w, 0, 0), s = bench(w, 12.4, 0, 20), h = crew(w, 5, 0, { homeBase: b.id });
  for (const [x, z] of [[11.2, 0], [12.4, 1.2], [12.4, -1.2], [11.2, 1], [11.2, -1]]) w.structures.set(`w${x},${z}`, { id: `w${x},${z}`, type: 'wall', x, z, rot: 0, hp: 1e9 });
  assert.ok(run(w, 45, () => done(s)) !== null, `${h.mind} at ${h.x}, ${h.z}`);
});
test('somebody of another base nearby does not keep them from it', () => {
  const w = make(), a = base(w, 0, 0), b = base(w, 25, 0), s = bench(w, 12, 0);
  for (const z of [-1, 0, 1]) crew(w, 14, z, { homeBase: b.id });
  const h = crew(w, -11, 0, { homeBase: a.id }); let came = false;
  assert.ok(run(w, 60, () => { came ||= h.mind === 'bench'; return done(s); }) !== null); assert.ok(came, 'their own worker did it');
});
test('without a base they still go to the benches of one', () => {
  const w = make(); base(w, 0, 0); const s = bench(w, 0, 5); crew(w, 18, 0);
  assert.ok(run(w, 40, () => done(s)) !== null);
});
test('a bed of the area', () => {
  const w = make({ nights: true }), b = base(w, 0, 0); turnClock(w, 0.9);
  fixture(w, 'bed', 11, 10, { id: 'in' }); fixture(w, 'bed', -14, -11, { id: 'out' });
  const h = crew(w, -11, -11, { homeBase: b.id });
  assert.ok(Math.hypot(11 - h.x, 10 - h.z) > 30);
  assert.ok(run(w, 60, () => inBed(w, h)) !== null); assert.equal(h.seat.id, 'in');
  run(w, 5); assert.ok(inBed(w, h));
});
test('they stroll inside, and get about', () => {
  const w = make(), b = base(w, 0, 0), h = crew(w, 11, 11, { homeBase: b.id }); let far = 0;
  run(w, 120, () => { assert.ok(inBase(b, h.x, h.z), `${h.x}, ${h.z}`); assert.equal(h.mind, 'idle'); far = Math.max(far, Math.hypot(h.x - 11, h.z - 11)); });
  assert.ok(far > 8, `${far} m`);
});
test('they come back from a fight', () => {
  const w = make(), b = base(w, 0, 0), h = crew(w, 12, 0, { homeBase: b.id, ...armed }), z = zombie(w, 20.5, 0);
  assert.ok(run(w, 40, () => !w.zombies.has(z.id) || z.hp <= 0) !== null, 'it is fought');
  assert.ok(run(w, 30, () => inBase(b, h.x, h.z) && h.mind === 'idle') !== null);
});
test('nobody is charged at far out', () => {
  for (const [x, charged] of [[25, true], [28, false]]) { // the edge is at 12.5, the leash 14
    const w = make(), b = base(w, 0, 0), h = crew(w, x - 6, 0, { homeBase: b.id, ...armed }), z = zombie(w, x, 0);
    Object.defineProperty(z, 'target', { get: () => null, set() {} }); // after nobody
    let went = false;
    run(w, 1.5, () => { Object.assign(z, { x, z: 0 }); if (h.mind === 'fight') went = true; });
    assert.equal(went, charged, `zombie at ${x}`);
  }
});
test('the marker goes', () => {
  const w = make({ nights: true }), b = base(w, 0, 0); turnClock(w, 0.9);
  fixture(w, 'bed', 5, 5, { id: 'bed' });
  const s = bench(w, -5, 0, 500), p = boss(w, 0, 9), hs = [crew(w, 6, 3, { homeBase: b.id }), crew(w, -6, 1, { homeBase: b.id }), crew(w, 1, 9, { homeBase: b.id, order: { type: 'follow', leader: 'Ann' } })];
  hs[0].noBench = new Map([[s.id, 1e12]]);
  assert.ok(run(w, 30, () => inBed(w, hs[0]) && hs[1].mind === 'bench') !== null);
  w.structures.delete(b.id);
  run(w, 30);
  assert.deepEqual(hs.map((h) => h.homeBase), [null, null, null]);
  assert.ok(['idle', 'bench', 'bed'].includes(hs[0].mind) && ['idle', 'bench', 'bed'].includes(hs[1].mind)); assert.equal(hs[2].order.type, 'follow'); assert.ok(p.hp > 0);
});
