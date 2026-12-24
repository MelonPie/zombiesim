// The crew go to bed at night (server/bedtime.js, #27), in Survival only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../server/World.js';
import { makeHuman } from '../server/Survivor.js';
import { leaveBody, claimBody } from '../server/Player.js';
import { spawnZombie } from '../server/Zombie.js';
import { bodyOpenAt } from '../server/combat.js';
import { fixture } from '../server/furnish.js';
import { inBed } from '../server/seats.js';
import { turnClock } from '../server/night.js';
import { setOrder } from '../server/survivorAI.js';
import { generateSurvivorWorld } from '../shared/worldgen.js';

const DT = 1 / 15;
const quiet = { wanderers: false, migration: false, water: false, populate: false, nights: true };
const layout = () => { const L = generateSurvivorWorld(7, 't', true); Object.values(L.buildings)[0].containers = []; return L; };
const house = (more = {}, phase = 0.9) => { const w = new World(7, { ...quiet, ...more, layout: layout() }); turnClock(w, phase); return w; };
const bed = (w, x = 0, z = 0, id = `b${x},${z}`) => { fixture(w, 'bed', x, z, { id }); return w.structures.get(id); };
const crew = (w, x, z, more = {}) => { const h = makeHuman(w, { name: `C${w.humans.size}`, x, z, faction: true, hp: 100 }); w.groundEntity(h); return Object.assign(h, more); };
const run = (w, s, each) => { for (let t = 0; t < s; t += DT) { w.tick(DT); w.events.length = 0; if (each?.()) return t; } return null; };
const free = (w, h) => bodyOpenAt(w, h.x, h.z, false, h.y) && !w.solids.at(h.x, h.z, 0, h.y);
const asleep = (w, x = 2, more) => { const s = bed(w), h = crew(w, x, 0, more); assert.ok(run(w, 30, () => inBed(w, h)) !== null, 'goes to bed'); return { s, h }; };

test('at night idle crew lie down in a bed ten metres off, and are up in the morning', () => {
  const w = house(), { h } = asleep(w, 10);
  run(w, 20);
  assert.ok(inBed(w, h) && h.mind === 'bed' && Math.hypot(h.x, h.z) < 0.01, 'and stay');
  assert.equal(w.netState().players[0].sit[0], 'b0,0');
  turnClock(w, 0.28);
  assert.ok(run(w, 2, () => !h.seat) !== null && free(w, h));
});
test('two of them, one bed: the other strolls about', () => {
  const w = house(); bed(w);
  const [a, b] = [crew(w, 3, 0), crew(w, -3, 1)];
  run(w, 30);
  assert.equal([a, b].filter((h) => inBed(w, h)).length, 1);
  assert.equal([a, b].find((h) => !inBed(w, h)).mind, 'idle');
});
const NOT = {
  'by day': [{}, 0.5], 'with an order': [{ order: { type: 'stay', x: 2, z: 0 } }], 'at a post': [{ stationedBuilding: 'home' }],
  strangers: [{ faction: false, wandering: true }], 'in the other modes': [{}, 0.9, { nights: false }], 'too far off': [{}, 0.9, {}, 30],
};
for (const [why, [more, phase, opts, x = 2]] of Object.entries(NOT)) test(`not: ${why}`, () => {
  const w = house(opts, phase), h = crew(w, x, 0, { ...more }); bed(w);
  if (more.stationedBuilding) h.stationedBuilding = Object.keys(w.buildings)[0];
  if (x > 25) h.nav = null;
  assert.equal(run(w, x > 25 ? 4 : 15, () => h.seat), null);
});
test('not from a tower', () => {
  const w = house(), h = crew(w, 2, 0); bed(w);
  w.structures.set('t', { id: 't', type: 'tower', x: 2, z: 8, rot: 0, hp: 100, garrison: h.id });
  h.stationedStructure = 't';
  assert.equal(run(w, 15, () => h.seat), null);
});
const UP = {
  'a zombie in sight': (w) => { const z = spawnZombie(w, null, 3, 3); w.groundEntity(z); },
  'a call for help': (w) => { const f = crew(w, 4, 0, { controller: 'c', yaw: 0 }); f.lastDamage = w.time; },
  'an order': (w, h) => { const p = crew(w, 1.5, 0, { controller: 'c', yaw: 0 }); h.talkTo = p.id; assert.ok(setOrder(w, p, h, 'stay')); },
  'somebody talking to them': (w, h) => { h.talkTo = crew(w, 1.5, 0, { controller: 'c', yaw: 0 }).id; },
  'a blow': (w, h) => { h.hp -= 5; h.lastDamage = w.time; },
  'the bed breaking': (w, h, s) => w.structures.delete(s.id),
};
for (const [why, act] of Object.entries(UP)) test(`up again: ${why}`, () => {
  const w = house(), { h, s } = asleep(w);
  act(w, h, s);
  assert.ok(run(w, 1, () => !h.seat) !== null);
  assert.ok(!w.solids.at(h.x, h.z, 0, h.y), 'beside it');
  assert.ok(!(h.pitch > 0.1), 'looking ahead');
});
test('somebody walking past wakes nobody', () => {
  const w = house(), { h } = asleep(w), p = crew(w, 1.2, -3, { controller: 'c', yaw: 0 });
  assert.equal(run(w, 6, () => { p.input = { x: 0, z: 0.6 }; return !h.seat; }), null);
});
test('a bed nobody can get to is tried once a night', () => {
  const w = house(), h = crew(w, 4, 0); bed(w);
  for (let i = -2; i <= 2; i += 0.8) for (const [x, z] of [[i, -2], [i, 2], [-2, i], [2, i]]) { const id = `w${x},${z}`; w.structures.set(id, { id, type: 'wall', x, z, rot: 0, hp: 1e9, maxHp: 1e9 }); }
  let tries = 0, on = false;
  run(w, 60, () => { const now = !!h.bed; if (now && !on) tries++; on = now; });
  assert.ok(!h.seat && !h.bed && h.mind === 'idle');
  assert.equal(tries, 1);
});
test('a player who takes over somebody in bed gets up at once', () => {
  for (const act of [(w, h) => w.handleSit(h, {}), (w, h) => w.handleInput(h, { move: { x: 0, z: 1 } })]) {
    const w = house(), { h } = asleep(w);
    assert.equal(claimBody(w, 'c1'), h);
    w.tick(DT);
    act(w, h); w.tick(DT);
    assert.ok(!h.seat && free(w, h));
  }
});
test('a player who leaves gets up, bed or not', () => {
  const w = house({ nights: false }), s = bed(w), h = crew(w, 1.1, 0, { controller: 'c', yaw: 0 });
  w.handleSit(h, { structureId: s.id });
  assert.ok(h.seat);
  leaveBody(h); w.tick(DT);
  assert.ok(!h.seat);
});
test('saved at night, they stand beside the bed after loading', () => {
  const w = house(); asleep(w);
  const snap = JSON.parse(JSON.stringify(w.snapshot())), v = new World(7, { ...quiet, layout: layout() });
  v.applySnapshot(snap);
  const [s] = v._restoreSurvivors, h = makeHuman(v, { x: s.x, z: s.z, faction: true, hp: s.hp, name: s.name, belt: s.belt });
  assert.ok(!v.solids.at(h.x, h.z, 0));
  run(v, 0.2);
  assert.ok(h.seat || free(v, h));
});
test('called away on the way there: the bed is free for others, and theirs again afterwards', () => {
  const w = house(), s = bed(w), a = crew(w, 9, 0);
  assert.ok(run(w, 5, () => a.bed) !== null);
  a.order = { type: 'stay', x: a.x, z: a.z };
  run(w, 45);
  a.order = null;
  assert.ok(run(w, 30, () => inBed(w, a)) !== null, 'not written off');
  w.handleSit(a, {}); a.order = { type: 'stay', x: a.x, z: a.z };
  a.bed = { id: s.id, x: 1, z: 0, since: w.time, at: w.time };
  const b = crew(w, -4, 0);
  assert.ok(run(w, 30, () => inBed(w, b)) !== null, 'not kept for somebody who does not come');
});
