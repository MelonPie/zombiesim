// The settlers of /longsim hunt, cook and wear leather.
import test from 'node:test';
import assert from 'node:assert/strict';
import { LongSim } from '../server/longsim/Sim.js';
import { makeJob, runJob, DO, kindOf } from '../server/longsim/jobs.js';
import { propose } from '../server/longsim/autopilot.js';
import { huntingPlace, woodsEmpty } from '../server/longsim/hunt.js';
import { foodDays } from '../server/longsim/politics.js';
import { parseLeader, LEADER_SYSTEM, catalogue } from '../server/longsim/prompts.js';
import { Minds } from '../server/longsim/minds.js';
import { SIM, foodPoints, FOOD, dayOf } from '../shared/longsimDefs.js';
import { ANIMAL } from '../shared/constants.js';
import { groundSupportY } from '../shared/voxel.js';
import { spawnZombie } from '../server/Zombie.js';
import { bareLayout, bareSim, clearTown, closeRing, leaderCamp, run } from './longsimHelpers.js';

const DT = 1 / 15, chest = (sim) => sim.stock.chests()[0];
const give = (sim, items) => { for (const [id, n] of Object.entries(items)) sim.stock.put(chest(sim), id, n); };
const none = (sim, ...ids) => { for (const c of sim.stock.chests()) for (const id of ids) delete c.items[id]; };
const at = (sim, phase, day = 1) => { sim.t = (day - 1 + phase - SIM.START) * SIM.DAY; sim.next.t = sim.t + SIM.DAY * 2; sim.next.asked = true; };
const score = (sim, h, key) => propose(sim, h).find((p) => p.key === key)?.score ?? 0;
// one job from start to end with nothing else going on; how it ended and how long it took
function work(sim, h, spec, limit = 300, each = null) {
  const r = makeJob(sim, h, spec); assert.ok(r.job, r.no);
  let end = null, t = 0, still = 0, most = 0;
  sim.jobDone = () => { end = 'done'; h.job = null; }; sim.jobFailed = (o, why) => { end = why; h.job = null; };
  sim.give(h, r.job);
  for (; h.job && t < limit; t += DT) {
    const x = h.x, z = h.z, busy = h.job.steps[h.job.i]?.hunt;
    sim.world.humanPathBudget = 4; sim.t += DT; sim.world.tick(DT); sim.plans.refresh();
    for (const e of sim.world.events) sim._animalDied?.(e);
    if (each?.(t) === false) break;
    sim.world.events.length = 0;
    still = busy && Math.hypot(h.x - x, h.z - z) < 0.001 && !(h.job?.hunt?.cut > 0) ? still + DT : 0; most = Math.max(most, still);
  }
  return { end, t, most };
}
const WOOD = { kind: 'forest', x: 0, z: 75, rx: 20, rz: 15, name: 'the south forest' };
function hunters(areas = [WOOD], kit = { pistol: 1, bullet: 40 }) {
  const layout = { ...bareLayout(7), areas }, sim = new LongSim({ seed: 7, layout });
  clearTown(sim); sim.world.animals.clear(); at(sim, 0.35); give(sim, { bullet: 60 });
  const [h, ...rest] = sim.crew(); for (const o of rest) sim.world.humans.delete(o.id);
  h.belt = h.belt.map(() => null); h.mags = {}; for (const [id, n] of Object.entries(kit)) h.belt[h.belt.findIndex((s) => !s)] = { id, qty: n };
  Object.assign(h, { x: 0, z: 40, hunger: 90, thirst: 90, rest: 90, hp: 100, bleeding: false }); h.y = undefined; sim.world.groundEntity(h);
  return { sim, h };
}
let seq = 0;
const deer = (sim, x, z, more = {}) => { const id = `t${seq++}`, type = more.type || 'deer', hp = ANIMAL[type].health, a = { id, kind: 'animal', type, x, y: groundSupportY(sim.world.vctx, x, z), z, yaw: 0, hp, maxHp: hp, herd: id, home: { x, z }, state: 'graze', ...more }; sim.world.animals.set(id, a); return a; };

// ---- cooking, eating, vests ----

test('meat counts as food once it is cooked', () => {
  const sim = bareSim(), base = foodPoints(sim.stock.total()), days = foodDays(sim);
  give(sim, { rawmeat: 10 }); assert.equal(foodPoints(sim.stock.total()), base); assert.equal(foodDays(sim), days);
  give(sim, { meat: 10 }); assert.equal(foodPoints(sim.stock.total()), base + 450); assert.ok(foodDays(sim) > days);
  const h = sim.crew()[0]; clearTown(sim); at(sim, 0.35); none(sim, 'food', 'strawberry', 'meat', 'rawmeat');
  const why = () => propose(sim, h).find((p) => p.key === 'loot' && p.spec.where !== 'home')?.spec.why;
  h.x = 0; h.z = 1; assert.match(why(), /running out of food/); give(sim, { meat: 40 }); assert.doesNotMatch(why() || '', /running out/);
  assert.equal(FOOD.meat, 45);
});
test('cooking', () => {
  const { sim, h } = hunters(); h.x = 0; h.z = 1; none(sim, 'wood');
  assert.match(makeJob(sim, h, { do: 'cook' }).no, /campfire/);
  sim.add('campfire', 4, 9); assert.match(makeJob(sim, h, { do: 'cook' }).no, /raw meat/);
  give(sim, { rawmeat: 4 }); assert.match(makeJob(sim, h, { do: 'cook' }).no, /wood/);
  give(sim, { wood: 5 });
  assert.equal(work(sim, h, { do: 'cook' }).end, 'done');
  assert.deepEqual([sim.stock.count('meat'), sim.stock.count('rawmeat'), sim.stock.count('wood')], [4, 0, 3]);
  assert.equal(kindOf('roast'), 'cook'); assert.equal(sim.buildRecipe('fireplace').key, 'campfire'); assert.equal(sim.craftRecipe('leather armour').key, 'vest');
});
test('a fire is wanted when there is raw meat', () => {
  const sim = leaderCamp(bareSim(), 4), h = sim.crew()[1]; at(sim, 0.35); give(sim, { wood: 30, metal: 30 });
  assert.equal(score(sim, h, 'build:campfire'), 0); assert.equal(score(sim, h, 'cook'), 0);
  give(sim, { rawmeat: 3 }); assert.ok(score(sim, h, 'build:campfire') >= 60);
  none(sim, 'wood', 'metal'); give(sim, { wood: 7, metal: 3 }); assert.equal(score(sim, h, 'craft:bullet'), 0, 'the metal is for the fire'); assert.ok(!propose(sim, h).some((q) => q.key === 'build:palisade' && q.score < 78), 'and the wood'); give(sim, { wood: 30, metal: 30 }); assert.ok(score(sim, h, 'craft:bullet') > 0);
  const p = sim.plans.place('campfire', null, sim); assert.ok(p && sim.plans.inside(p.x, p.z) && !sim.plans.indoors(p.x, p.z)); assert.match(p.why, /kitchen/);
  sim.add('campfire', p.x, p.z); assert.equal(score(sim, h, 'build:campfire'), 0); assert.ok(score(sim, h, 'cook') >= 50);
  leaderCamp(sim, 8); assert.ok(score(sim, h, 'build:campfire') > 0, 'a second one for eight');
});
test('eating: meat before cans, berries for a small hunger, never raw', () => {
  const { sim, h } = hunters(); h.x = 0; h.z = 1; h.hunger = 40; none(sim, 'food', 'strawberry', 'meat');
  give(sim, { rawmeat: 5 }); assert.match(makeJob(sim, h, { do: 'eat' }).no, /nothing to eat/);
  give(sim, { food: 5, meat: 5 }); const id = () => makeJob(sim, h, { do: 'eat' }).job.steps.at(-1).id;
  assert.equal(id(), 'meat'); give(sim, { strawberry: 5 }); assert.equal(id(), 'meat'); h.hunger = 60; assert.equal(id(), 'strawberry'); h.hunger = 40; none(sim, 'strawberry');
  work(sim, h, { do: 'eat' }); assert.ok(h.hunger > 80 && sim.stock.count('meat') === 4);
});
test('the vest goes to guards and scouts first', () => {
  const sim = leaderCamp(bareSim(), 4), [a, b, c] = sim.crew(); for (const o of sim.crew()) o.role = 'farmer'; b.role = 'guard';
  give(sim, { vest: 1 }); const wants = (h) => sim.gearFor(h).some(([id]) => id === 'vest');
  assert.deepEqual([wants(a), wants(b), wants(c)], [false, true, false]);
  b.cargo.vest = 1; none(sim, 'vest'); DO.equip(sim, b, { want: [['vest', 1]] });
  assert.equal(b.worn.vest, 20); assert.equal(b.cargo.vest, undefined); assert.equal(sim.armorOf(b), 20); assert.equal(sim.armorOf(a), 0);
  give(sim, { vest: 1 }); assert.deepEqual([wants(a), wants(b)], [true, false]);
  sim.ideas.set('idea_plate', { id: 'idea_plate', slug: 'plate', name: 'Plate', effect: 'armor', num: 30, kind: 'item', cost: { metal: 1 } });
  b.worn.idea_plate = 30; assert.equal(sim.armorOf(b), 30); b.worn.idea_plate = 10; assert.equal(sim.armorOf(b), 20);
  const two = new LongSim({ saved: JSON.parse(JSON.stringify(sim.snapshot())), layout: bareLayout(7) }); assert.equal(two.byName(b.name).worn.vest, 20);
  at(sim, 0.35); give(sim, { hide: 6, cloth: 6 }); assert.ok(score(sim, a, 'craft:vest') > 0);
});

// ---- what they know ----

test('they only know animals they have seen', () => {
  const { sim, h } = hunters(); const near = deer(sim, 0, 62), far = deer(sim, 0, 100); h.yaw = 0; h.mind = 'work';
  sim._look(); assert.deepEqual(Object.keys(sim.map.animals), [near.id]); assert.ok(sim.map.lastAnimal > 0);
  assert.ok(!sim.map.animals[far.id]);
  near.x = 200; sim._look(); assert.deepEqual(sim.map.animals, {}, 'it is not there any more');
  near.x = 0; sim._look(); near.dead = true; sim._look(); assert.deepEqual(sim.map.animals, {});
  const saved = JSON.parse(JSON.stringify({ ...sim.snapshot(), map: { ...sim.snapshot().map, animals: { q: { type: 'deer', x: 1, z: 2, t: 3 } }, grounds: { x: 1 }, lastAnimal: 77 } }));
  const two = new LongSim({ saved, layout: bareLayout(7) }); assert.equal(two.map.animals.q.x, 1); assert.equal(two.map.lastAnimal, 77); assert.equal(two.map.grounds.x, 1);
});
test('where to hunt', () => {
  const A = { ...WOOD }, B = { kind: 'meadow', x: 0, z: -120, rx: 30, rz: 30, name: 'the meadow in the north' }, { sim, h } = hunters([A, B]);
  assert.equal(huntingPlace(sim, h).name, A.name); assert.equal(huntingPlace(sim, h, 'north').name, B.name);
  sim.map.animals.z = { type: 'deer', x: 4, z: -100, t: sim.t }; const p = huntingPlace(sim, h); assert.equal(p.name, B.name); assert.ok(Math.hypot(p.x - 4, p.z + 100) < 3); sim.map.animals = {};
  sim.map.grounds[A.name] = dayOf(sim.t); assert.equal(huntingPlace(sim, h).name, B.name);
  sim.map.grounds[B.name] = dayOf(sim.t); assert.equal(huntingPlace(sim, h), null); assert.match(makeJob(sim, h, { do: 'hunt' }).no, /nobody knows where animals are/);
  sim.map.grounds[A.name] -= 1; assert.equal(huntingPlace(sim, h).name, A.name);
});

// ---- the hunt ----

for (const [kit, how] of [[{ pistol: 1, bullet: 40 }, 'pistol'], [{ crossbow: 1, arrow: 40 }, 'crossbow']]) test(`a hunt with the ${how}`, () => {
  let ok = 0, last;
  for (let i = 0; i < 5; i++) { // luck is part of it: most hunts succeed
    const { sim, h } = hunters([WOOD], kit), a = deer(sim, 0, 80); none(sim, 'rawmeat', 'hide');
    let from = null; const r = work(sim, h, { do: 'hunt' }, 300, () => { if (from === null && sim.world.projectiles.size) from = Math.hypot(h.x - a.x, h.z - a.z); });
    last = [r.end, r.t.toFixed(0), sim.stock.count('rawmeat'), from?.toFixed(1)].join(' ');
    assert.equal(r.end, 'done', last); assert.equal(h.sneak || false, false);
    if (from !== null) assert.ok(from <= (how === 'crossbow' ? 15.2 : 22.2), `shot from ${from}`);
    if (sim.stock.count('rawmeat') === 6 && sim.stock.count('hide') === 2 && r.t < 180) { ok++; assert.equal(sim.tallies['shot:deer'], 1); assert.ok(sim.rows.some((q) => q.kind === 'hunt' && q.text === `${h.name} shot a deer at the south forest`), JSON.stringify(sim.rows.slice(-3))); }
  }
  assert.ok(ok >= 3, `${ok} of 5, the last: ${last}`);
});
test('a hunt that finds nothing looks at two places and comes home', () => {
  const { sim, h } = hunters([WOOD, { ...WOOD, x: 60, name: 'the southeast forest' }, { ...WOOD, x: -90, name: 'the southwest forest' }]);
  const r = work(sim, h, { do: 'hunt' }); assert.equal(r.end, 'done', `${r.t}`); assert.equal(Object.keys(sim.map.grounds).length, 2); assert.ok(sim.plans.inside(h.x, h.z) || Math.hypot(h.x, h.z) < 60); assert.ok(r.most < 10, `stood ${r.most} s`);
});
test('an animal that runs off, dies out of reach or is cut up by somebody else: they come home', () => {
  const ways = {
    'runs off': (sim, a, t) => { if (t > 6) { a.x = 180; a.home = { x: 180, z: 80 }; } },
    'is gone': (sim, a, t) => { if (t > 6) sim.world.animals.delete(a.id); },
    'out of reach': (sim, a) => { if (!a.dead) { Object.assign(a, { dead: true, state: 'dead', rot: 900, hp: 0 }); for (let i = -2; i <= 2; i++) for (const [x, z] of [[i, -2], [i, 2], [-2, i], [2, i]]) sim.world.structures.set(`c${x},${z}`, { id: `c${x},${z}`, type: 'barricade', x: Math.round(a.x) + x, z: Math.round(a.z) + z, rot: 0, hp: 1e7, town: true }); } },
  };
  for (const [how, f] of Object.entries(ways)) {
    const { sim, h } = hunters(), a = deer(sim, 0, 64); let hunted = 0;
    const r = work(sim, h, { do: 'hunt' }, 300, (t) => { if (h.job?.steps[h.job.i]?.hunt) hunted += DT; f(sim, a, t); });
    assert.equal(r.end, 'done', how); assert.ok(hunted < 95, `${how}: ${hunted.toFixed(0)} s`); assert.ok(r.most < 10, `${how}: stood ${r.most.toFixed(0)} s`);
  }
});
test('who may go', () => {
  const no = (f, kit, areas = [WOOD]) => { const { sim, h } = hunters(areas, kit); f(sim, h); return makeJob(sim, h, { do: 'hunt' }).no || ''; };
  assert.equal(no(() => {}), ''); assert.match(no(() => {}, { bat: 1 }), /gun/); assert.match(no(() => {}, { pistol: 1, bullet: 5 }), /rounds/);
  assert.match(no((sim) => none(sim, 'bullet')), /defence/); assert.match(no((sim) => at(sim, 0.9)), /dark/); assert.match(no((sim) => { sim.state = 'alarm'; }), /attack/); assert.match(no((sim) => at(sim, 0.7), undefined, [{ ...WOOD, z: -200 }]), /too far/);
  const sim = leaderCamp(new LongSim({ seed: 7, layout: { ...bareLayout(7), areas: [WOOD] } }), 6); at(sim, 0.35); give(sim, { bullet: 200 }); sim.world.animals.clear();
  for (const h of sim.crew()) { h.belt = h.belt.map(() => null); h.belt[0] = { id: 'pistol', qty: 1 }; h.belt[1] = { id: 'bullet', qty: 30 }; h.mags = {}; }
  const [a] = sim.crew(); sim.give(a, makeJob(sim, a, { do: 'hunt' }).job);
  const mate = sim.crew().find((o) => o.todo.some((t) => t.do === 'hunt')); assert.ok(mate, 'two go together');
  mate.todo = []; sim.give(mate, makeJob(sim, mate, { do: 'hunt' }).job); const third = sim.crew().find((o) => o !== a && o !== mate); assert.match(makeJob(sim, third, { do: 'hunt' }).no, /two/);
  assert.equal(sim.crew().filter((o) => o.todo.length).length, 0, 'and not a chain of them');
});
test('how much they want to', () => {
  const sim = leaderCamp(new LongSim({ seed: 7, layout: { ...bareLayout(7), areas: [WOOD] } }), 4), h = sim.crew()[1]; at(sim, 0.35); give(sim, { bullet: 200, food: 60 }); h.role = 'crafter'; closeRing(sim); sim.plans.refresh();
  h.belt = h.belt.map(() => null); h.belt[0] = { id: 'pistol', qty: 1 }; h.belt[1] = { id: 'bullet', qty: 30 };
  const calm = score(sim, h, 'hunt'); assert.ok(calm > 30, `${calm}`); none(sim, 'food', 'strawberry'); assert.ok(score(sim, h, 'hunt') > calm);
  sim.map.animals.q = { type: 'deer', x: 0, z: 60, t: sim.t }; assert.ok(score(sim, h, 'hunt') < 78, 'never urgent'); sim.map.animals = {};
  sim.map.grounds[WOOD.name] = dayOf(sim.t); assert.ok(score(sim, h, 'hunt') < calm + 14, 'once a day is enough'); sim.map.grounds = {};
  { const all = sim.plans.share, was = score(sim, h, 'hunt'); sim.plans.share = () => 0.5; assert.ok(score(sim, h, 'hunt') <= was - 5, 'the wall comes first'); sim.plans.share = all; }
  sim.map.lastAnimal = 0; at(sim, 0.35, 5); sim.map.lastAnimal = 1; assert.ok(woodsEmpty(sim)); assert.ok(score(sim, h, 'hunt') < 10);
  assert.match(new Minds(sim, { readCfg: async () => ({}) }).report(), /woods seem empty/); sim.map.lastAnimal = sim.t; assert.ok(!woodsEmpty(sim));
  at(sim, 0.9); assert.equal(score(sim, h, 'hunt'), 0);
});
test('the zombies come first', () => {
  const { sim, h } = hunters(); deer(sim, 0, 85); let fought = false;
  const r = work(sim, h, { do: 'hunt' }, 300, (t) => { if (t > 2 && !sim.world.zombies.size && !fought) { const z = spawnZombie(sim.world, null, h.x + 6, h.z); z.relentless = true; sim.world.groundEntity(z); } if (['fight', 'flee'].includes(h.mind)) fought = true; h.hp = 100; h.bleeding = false; });
  assert.ok(fought); assert.equal(r.end, 'done'); assert.equal(sim.world.zombies.size, 0);
});
test('models can ask for it, and are told of it', () => {
  const o = parseLeader('{"say":"go","jobs":[{"who":"Greta","do":"hunt","where":"south forest"},{"who":"Otto","do":"cook"}]}', ['Greta', 'Otto']);
  assert.deepEqual(o.jobs.map((j) => j.do), ['hunt', 'cook']); assert.match(LEADER_SYSTEM, /hunt\|/); assert.match(LEADER_SYSTEM, /cook/); assert.match(catalogue(), /campfire/); assert.match(catalogue(), /vest/);
});
test('a run saved before this goes on, with animals from then on', () => {
  const sim = new LongSim({ seed: 7 }); run(sim, 0.02); const snap = JSON.parse(JSON.stringify(sim.snapshot()));
  delete snap.animals; delete snap.map.animals; delete snap.map.grounds; delete snap.map.lastAnimal;
  const two = new LongSim({ saved: snap }); assert.ok(two.world.animals.size > 15); assert.deepEqual(two.map.animals, {}); run(two, 0.1); assert.ok(two.crew().length);
  assert.ok(typeof runJob === 'function');
});
test('rounds are not wasted on rabbits, and not on hunting while they are short', () => {
  let shots = 0, got = 0;
  for (let i = 0; i < 6; i++) { const { sim, h } = hunters(); deer(sim, 0, 80, { type: 'rabbit' }); const n = sim._rounds(); work(sim, h, { do: 'hunt' }, 200, () => { const a = [...sim.world.animals.values()][0]; if (a && sim.world.projectiles.size) assert.ok(Math.hypot(h.x - a.x, h.z - a.z) < 16 || a.state === 'run'); }); shots += n - sim._rounds(); got += sim.tallies['shot:rabbit'] || 0; }
  assert.ok(got >= 3, `${got} of 6`); assert.ok(shots / got < 7, `${shots} rounds for ${got}`);
  const sim = leaderCamp(new LongSim({ seed: 7, layout: { ...bareLayout(7), areas: [WOOD] } }), 4), h = sim.crew()[1]; at(sim, 0.35); closeRing(sim); sim.plans.refresh();
  for (const o of sim.crew()) { o.belt = o.belt.map(() => null); o.mags = {}; o.belt[0] = { id: 'pistol', qty: 1 }; o.belt[1] = { id: 'bullet', qty: 20 }; } none(sim, 'bullet');
  const few = score(sim, h, 'hunt'); give(sim, { bullet: 200 }); assert.ok(score(sim, h, 'hunt') >= few + 15, `${few}`);
});
test('with food for days and rounds for a few attacks, bullets come before a hunt', () => {
  const sim = leaderCamp(new LongSim({ seed: 7, layout: { ...bareLayout(7), areas: [WOOD] } }), 4), h = sim.crew()[1]; at(sim, 0.35); closeRing(sim); sim.plans.refresh(); h.role = 'crafter';
  for (const o of sim.crew()) { o.belt = o.belt.map(() => null); o.mags = {}; o.belt[0] = { id: 'pistol', qty: 1 }; o.belt[1] = { id: 'bullet', qty: 20 }; }
  none(sim, 'bullet', 'food', 'strawberry', 'meat'); give(sim, { bullet: 160, metal: 60, food: 20 }); sim.map.animals.q = { type: 'deer', x: 0, z: 60, t: sim.t }; // 60 rounds a head
  assert.ok(score(sim, h, 'hunt') > score(sim, h, 'craft:bullet'), 'the first hunt of a day, with food for two and a half days');
  sim.map.grounds[WOOD.name] = dayOf(sim.t); assert.ok(score(sim, h, 'hunt') > score(sim, h, 'craft:bullet'), 'as long as nobody ever cooked meat, they try again');
  sim.tallies.cooked = 3; assert.ok(score(sim, h, 'hunt') < score(sim, h, 'craft:bullet'), 'later not a second one'); sim.map.grounds = {};
  const daily = score(sim, h, 'hunt'); give(sim, { food: 60 }); assert.ok(score(sim, h, 'hunt') <= daily - 20, 'food for ten days');
  sim.map.grounds[WOOD.name] = dayOf(sim.t); none(sim, 'food'); assert.ok(score(sim, h, 'hunt') > score(sim, h, 'craft:bullet'), 'hungry, they go again');
});
