// Idle crew work at a bench by themselves (server/benchwork.js, #48).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../server/World.js';
import { makeHuman } from '../server/Survivor.js';
import { spawnZombie } from '../server/Zombie.js';
import { fixture } from '../server/furnish.js';
import { inBed } from '../server/seats.js';
import { turnClock } from '../server/night.js';
import { put } from '../server/bench.js';
import { goToBench } from '../server/benchwork.js';
import { generateSurvivorWorld } from '../shared/worldgen.js';

const DT = 1 / 15;
const make = (more = {}) => new World(7, { layout: generateSurvivorWorld(7, 't', false), wanderers: false, migration: false, water: false, populate: false, ...more });
const crew = (w, x, z, more = {}) => { const h = makeHuman(w, { name: `C${w.humans.size}`, x, z, faction: true, hp: 100 }); h.wanderTimer = 99; h.wx = x; h.wz = z; w.groundEntity(h); return Object.assign(h, more); };
const bench = (w, x = 0, z = 0, count = 1, work = 10) => { const s = { id: `b${x},${z}`, type: 'bench', x, z, rot: 0, hp: 150, buildingId: null }; w.structures.set(s.id, s); put(w, s, { what: 'bullets', name: 'Bullets', gives: ['bullet', 12], cost: { metal: 2 }, count, work, by: 'x', paid: { own: {}, stash: { metal: 2 * count } } }); return s; };
const run = (w, s, each) => { for (let t = 0; t < s; t += DT) { w.tick(DT); w.events.length = 0; if (each?.()) return t; } return null; };
const at = (h) => h.mind === 'bench';

test('somebody idle 20 m off comes and finishes it; it lies on the bench', () => {
  const w = make(), s = bench(w), h = crew(w, 20, 0);
  assert.ok(run(w, 40, () => !s.work.jobs.length) !== null);
  assert.deepEqual(s.work, { jobs: [], out: { bullet: 12 } });
  run(w, 1); assert.equal(h.mind, 'idle');
});
test('not from 30 m, not with an order or a post, not a stranger', () => {
  const no = { far: [30], follow: [3, { order: { type: 'follow', leader: 'p' } }], stay: [3, { order: { type: 'stay', x: 3, z: 0 } }], patrol: [3, { order: { type: 'patrol', x: 3, z: 0 } }], loot: [3, { order: { type: 'loot', x: 3, z: 0, skip: [] } }], stranger: [3, { faction: false, wandering: true }] };
  for (const [why, [x, more]] of Object.entries(no)) {
    const w = make(), s = bench(w), h = crew(w, x, 0, more);
    if (why === 'follow') Object.assign(crew(w, 5, 0), { controller: 'c', username: 'p' });
    // whoever has finished looting stays there: an order as well
    run(w, 5, () => { assert.ok(!at(h), why); }); assert.equal(s.work.jobs[0].points, 0, why);
  }
  const w = make(), s = bench(w), h = crew(w, 2, 0); w.structures.set('t', { id: 't', type: 'tower', x: 3, z: 4, rot: 0, hp: 200, garrison: h.id }); h.stationedStructure = 't';
  run(w, 5); assert.equal(s.work.jobs[0].points, 0);
  const v = make({ layout: generateSurvivorWorld(7, 't', true) }), q = bench(v, 0, 12), g = crew(v, 2, 12); g.stationedBuilding = Object.keys(v.buildings)[0];
  run(v, 5); assert.equal(q.work.jobs[0].points, 0);
});
test('two of three work, the nearest; with a player only one', () => {
  const w = make(); bench(w, 0, 0, 1, 500); const hs = [crew(w, 12, 0), crew(w, 4, 0), crew(w, -4, 0)];
  run(w, 12); assert.deepEqual(hs.map(at), [false, true, true]);
  const p = crew(w, 0, 2); p.controller = 'c'; w.handleHold(p, { what: 'bench', id: 'b0,0' });
  run(w, 5); assert.equal(hs.filter(at).length, 1); assert.ok(w.holds.has(p.id));
});
test('they leave it for a zombie, a call for help and a talk, and come back', () => {
  const calls = {
    zombie: (w) => { const z = spawnZombie(w, null, 9, 0); w.groundEntity(z); z.relentless = true; return () => !w.zombies.size; },
    talk: (w, h) => { const p = crew(w, h.x + 1.5, h.z, { controller: 'c' }); h.talkTo = p.id; const t = w.time; return () => { if (w.time - t > 3) w.humans.delete(p.id); return w.time - t > 3; }; },
    help: (w) => { const f = crew(w, 9, 0, { controller: 'c', yaw: -Math.PI / 2 }); f.lastDamage = w.time; const t = w.time; return () => { if (w.time - t > 4) w.humans.delete(f.id); return w.time - t > 4; }; },
  };
  for (const [why, f] of Object.entries(calls)) {
    const w = make(), s = bench(w, 0, 0, 1, 500), h = crew(w, 3, 0); h.belt[0] = { id: 'bat', qty: 1 };
    run(w, 6); assert.ok(at(h) && s.work.jobs[0].points > 1, why);
    const over = f(w, h); assert.ok(run(w, 8, () => !at(h)) !== null, `${why}: leaves`);
    assert.ok(run(w, 40, over) !== null, why);
    const p = s.work.jobs[0].points; assert.ok(run(w, 20, () => s.work.jobs[0].points > p + 1) !== null, `${why}: back`);
  }
});
test('at night the work first, then to bed', () => {
  const w = make({ nights: true }), s = bench(w); turnClock(w, 0.9); fixture(w, 'bed', 6, 0, { id: 'bed' }); const h = crew(w, 3, 0);
  assert.ok(run(w, 20, () => { assert.ok(!inBed(w, h) || !s.work.jobs.length); return !s.work.jobs.length; }) !== null);
  assert.ok(run(w, 30, () => inBed(w, h)) !== null);
});
test('a bench nobody can walk to is left alone for a minute', () => {
  const w = make(), s = bench(w); let n = 0;
  for (let i = -5; i <= 5; i++) for (const [x, z] of [[i, -5], [i, 5], [-5, i], [5, i]]) w.structures.set(`w${x},${z}`, { id: `w${x},${z}`, type: 'gate', x, z, rot: 0, hp: 1e9, long: 1.4 });
  for (const g of w.structures.gates) g.type = 'wall';
  w.structures._cells = null;
  const h = crew(w, 9, 0);
  let left = w.humanPathBudget; Object.defineProperty(w, 'humanPathBudget', { get: () => left, set: (v) => { if (v === left - 1) n++; left = v; } });
  run(w, 10); assert.ok(n >= 1 && n <= 3, `${n} searches`); assert.equal(s.work.jobs[0].points, 0); assert.ok(h.noBench.get(s.id) > w.time + 40);
});
test('not in /longsim and not in the story', () => {
  for (const k of ['sim', 'story']) { const w = make(); bench(w); const h = crew(w, 2, 0); w[k] = {}; assert.equal(goToBench(w, h, DT), false); w[k] = null; }
});
