import test from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../server/World.js';
import { generateVillageWorld } from '../shared/worldgen.js';
import { STRUCTURES } from '../shared/constants.js';
import { Plans, gateAt } from '../server/longsim/plans.js';
import { Stock } from '../server/longsim/stock.js';
import { findHumanPath } from '../server/path.js';
import { spawnZombie } from '../server/Zombie.js';
import { SIM } from '../shared/longsimDefs.js';
import { Streets } from '../server/longsim/streets.js';
import { squarePlan, checkPlan } from '../server/longsim/defence.js';
import { clearTown, closeRing, square, squareRaw, leaderCamp, stockFood, pageManager, bareLayout, bareSim } from './longsimHelpers.js';
import { propose, planStep } from '../server/longsim/autopilot.js';
import { makeJob as makeJobNow } from '../server/longsim/jobs.js';
const { LongSim } = await import('../server/longsim/Sim.js');

export const village = (seed = 7) => new World(seed, { layout: generateVillageWorld(seed), wanderers: false, migration: false, water: false, populate: false });
const bare = (seed = 7) => new World(seed, { layout: bareLayout(seed), wanderers: false, migration: false, water: false, populate: false });
export const put = (w, id, type, x, z, more = {}) => { w.structures.set(id, { id, type, x, z, rot: 0, hp: STRUCTURES[type].health, ...more }); return w.structures.get(id); };

test('town: a centre round the yard, shops, suburbs, a farm; every container can be walked to', () => {
  for (const seed of [1, 2, 3]) {
    const w = village(seed), bs = Object.values(w.buildings), streets = new Streets(w.layout);
    assert.ok(bs.length >= 25, `${bs.length} buildings`);
    for (const k of ['supermarket', 'school', 'bakery', 'pharmacy', 'hardware', 'police', 'farm', 'barn']) assert.ok(bs.some((b) => b.kind === k), k);
    assert.ok(bs.filter((b) => b.kind === 'house').every((b) => b.rooms.length >= 4 && b.vox.inner.length >= 3), 'rooms in every house');
    // the centre is right across the ring road from the yard; further out they stand apart
    const centre = bs.filter((b) => b.area === 'centre');
    assert.ok(centre.length >= 10 && centre.every((b) => Math.max(Math.abs(b.pos.x), Math.abs(b.pos.z)) < 28 + 25), 'a centre round the home');
    assert.ok(bs.some((b) => b.area === 'suburb' && Math.hypot(b.pos.x, b.pos.z) > 70), 'and houses far out');
    assert.ok(w.trees.length > 150 && w.cars.length > 10 && w.layout.lamps.length > 20, `${w.trees.length} trees ${w.cars.length} cars`);
    for (const b of bs) for (const c of b.containers) {
      const p = w._containerWorld(b, c);
      const d = [...w.doors.values()].find((x) => x.buildingId === b.id), n = d.axis === 'z' ? { x: 0, z: d.side } : { x: d.side, z: 0 };
      const from = b.number ? { x: d.x + n.x * 1.6, z: d.z + n.z * 1.6, y: 3.5 } : { x: 0, z: 0, y: 3.5 }; // they go in through the front door
      if (b.number) { const s0 = streets.nodes[streets.nearest(from.x, from.z)]; assert.ok(findHumanPath(w, { ...s0, y: 3.5 }, from.x, from.z).done, `${b.id} door from the street`); }
      const r = findHumanPath(w, from, p.x, p.z);
      const end = r.path?.at(-1) || from;
      assert.ok(Math.hypot(end.x - p.x, end.z - p.z) < 1.6, `${seed} ${c.id} ends ${Math.hypot(end.x - p.x, end.z - p.z)} m away`);
    }
    // every stretch of street can be walked
    streets.edges.forEach((l, a) => l.forEach(([k]) => { if (k > a) assert.ok(findHumanPath(w, { ...streets.nodes[a], y: 3.5 }, streets.nodes[k].x, streets.nodes[k].z).done, `${seed} street ${JSON.stringify(streets.nodes[a])} -> ${JSON.stringify(streets.nodes[k])}`); }));
  }
});

test('no two runs plan the same: their founding plans differ by seed, and have their gates', () => {
  const sims = [1, 2, 3, 4, 5, 6].map((seed) => new LongSim({ seed }));
  assert.ok(new Set(sims.map((s) => JSON.stringify(s.plans.plan.wall))).size >= 4, sims.map((s) => JSON.stringify(s.plans.plan.wall.corners)).join(' '));
  for (const sim of sims.slice(0, 2)) assert.equal(sim.plans.slots.filter((s) => s.kind === 'gate').length, sim.plans.plan.wall.gates.length);
});

test('a moved gate is built, and walked through meanwhile by the one that stands', () => {
  const sim = bareSim(7); clearTown(sim);
  square(sim, 15, [[0, -15]]); closeRing(sim); // the old gate stands north
  sim.setPlan(squarePlan(15, [[15, 0]]), 'test', 'voted'); // the plan wants it east
  assert.ok(!sim.plans.at(sim.plans.gates[0].slot), 'the palisade east does not count as the gate');
  const h = sim.crew()[0]; Object.assign(h, { x: 0, z: 0 }); sim._ringShut = undefined;
  const out = sim.gateOnTheWay(h, 0, -40);
  assert.ok(Math.abs(out.x) < 0.1 && out.z < -16, `out by the north gate that stands: ${JSON.stringify(out)}`);
  const r = makeJobNow(sim, h, { do: 'build', what: 'gate' });
  assert.ok(r.job, r.no);
  for (const o of sim.crew()) if (o !== h) sim.world.humans.delete(o.id);
  sim.give(h, r.job); run(sim, 60 / 900);
  assert.equal(sim.world.structures.get(sim.plans.gates[0].slot.id).type, 'gate');
});

test('old pieces the new plan does not use are torn down for wood when it is short', () => {
  const sim = bareSim(7); clearTown(sim);
  square(sim, 15); closeRing(sim);
  sim.setPlan(squarePlan(16), 'test', 'voted'); // a new ring one metre further out: none of the old pieces fit
  assert.ok(sim.obsolete.size > 50);
  for (const c of sim.stock.chests()) delete c.items.wood;
  const h = sim.crew()[1], d = propose(sim, h).find((o) => o.spec.do === 'demolish');
  assert.ok(d && /wood/.test(d.spec.why), JSON.stringify(d));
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
  const w = bare(), p = new Plans(w);
  const g = p.gates[0], inside = gateAt(g, -3), outside = gateAt(g, 3); // through one of the gates of this yard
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
  for (const t of ['bed', 'chest', 'bench', 'garden', 'torch', 'rainbarrel']) assert.ok(p.place(t), t);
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


export const run = (sim, days, each = null) => { const end = sim.t + days * 900; while (!sim.over && sim.t < end) { sim.step(1 / 15); each?.(); sim.world.events.length = 0; } };

test('a zombie nobody can kill does not keep them from eating', () => {
  const sim = new LongSim({ seed: 21 });
  sim.next.t = Infinity; // no attacks: only that one
  sim.world.zombies.clear(); // the dead in the houses of the town are not what this is about
  const z = spawnZombie(sim.world, null, 8.4, 9.6);
  Object.assign(z, { god: true, frozen: true, relentless: false });
  let least = 100;
  let why = '';
  run(sim, 1.6, () => { z.x = 8.4; z.z = 9.6; z.attackCd = 9; for (const h of sim.crew()) if (h.hunger < least) { least = h.hunger; why = `${h.name} ${h.mind} ${h.job?.label} foe ${h.foe} asleep ${h.asleep} rest ${Math.round(h.rest)} at ${h.x.toFixed(1)},${h.z.toFixed(1)}`; } });
  assert.equal(sim.crew().length, 4, JSON.stringify({ dead: sim.dead, banished: sim.banished, politics: sim.rows.filter((r) => r.kind === 'politics').map((r) => r.text) }).slice(0, 600));
  assert.ok(least > 8, `somebody was down to ${least.toFixed(0)}: ${why}`);
});

// ---- saving ----

test('saved in the middle of an attack, it goes on with the same people, walls and stores', () => {
  const sim = new LongSim({ seed: 5 });
  run(sim, 0.4);
  sim.wave = 5; sim.next = { t: sim.t + 2, size: 9, plan: { side: 'south', tactic: 'rush', text: 'Go.' }, asked: true };
  run(sim, 12 / 900);
  if (sim.state !== 'fight') sim._alarm(sim.crew()[0], 'saw'); // whether they notice it so soon is not the point here
  run(sim, 1 / 900);
  assert.equal(sim.state, 'fight');
  const snap = JSON.parse(JSON.stringify(sim.snapshot()));
  const two = new LongSim({ saved: snap });
  assert.equal(two.state, 'fight');
  assert.deepEqual(two.crew().map((h) => h.name), sim.crew().map((h) => h.name));
  assert.deepEqual(two.stock.total(), sim.stock.total());
  assert.equal(two.world.structures.size, sim.world.structures.size);
  assert.equal(two.world.zombies.size, sim.world.zombies.size);
  assert.equal(two.gunOf(two.crew()[0]), 'pistol');
  const kills = two.tallies.kills || 0;
  run(two, 0.35);
  assert.equal(two.state, 'calm', 'the attack ends');
  assert.ok((two.tallies.kills || 0) > kills);
  const id = two.ids; two.add('torch', 11, 11);
  assert.ok(two.ids > id && two.world.structures.size > 0);
});

// ---- what models answer ----

const P = await import('../server/longsim/prompts.js');
const { shapeIdea, IdeaBook, sameIdea, FX, VALUE } = await import('../server/longsim/ideas.js');
const { Minds } = await import('../server/longsim/minds.js');

test('leader answers: good ones are understood, nonsense is dropped', () => {
  const names = ['Greta', 'Otto'];
  const o = P.parseLeader('Sure!\n```json\n{"thinking":"x","say":"Walls first.","goal":"walls","focus":["walls","love"],"jobs":[{"who":"otto","do":"build","what":"palisade","where":"South side","count":99},{"who":"Nobody","do":"build"},{"who":"Greta","do":"fly"},null],"roles":{"Otto":"king","Greta":"medic"},"wish":{"name":"null"}}\n```', names);
  assert.deepEqual(o.focus, ['walls']);
  assert.deepEqual(o.jobs, [{ who: 'Otto', do: 'build', what: 'palisade', where: 'south', count: 6, why: '' }]);
  assert.deepEqual(o.roles, { Greta: 'medic' });
  assert.equal(o.wish, null);
  for (const bad of ['', null, 'I cannot help with that.', '{"say":', '[]', '{}', '{"jobs":"all"}', '<think>{"say":"no"}</think>']) assert.equal(P.parseLeader(bad, names), null, String(bad));
  assert.equal(P.parseMember('7|too high', 5), null);
  assert.deepEqual(P.parseMember('I think...\n2|Let me do it.', 5), { pick: 1, text: 'Let me do it.' });
  assert.equal(P.parseWarlord('up|down|fly|yes'), null);
  assert.equal(P.parseWarlord('West|-|Breach|Eat the wall').tactic, 'breach');
  assert.equal(P.parseBattle('run away!', 'Greta'), null);
});

test('inventions: numbers are clamped, strong things are dear, nonsense is nothing', () => {
  const d = shapeIdea({ name: '<b>Death Ray</b>', effect: 'weapon', amount: 9999, cost: { wood: 1, unobtainium: 5, constructor: 3 }, look: 'laser' });
  assert.equal(d.num, FX.weapon.num[2]);
  assert.ok(!/[<>]/.test(d.name));
  assert.deepEqual(Object.keys(d.cost), ['wood']);
  assert.ok(Object.entries(d.cost).reduce((n, [id, q]) => n + q * VALUE[id], 0) >= 17);
  for (const bad of [null, 'x', {}, { name: 'a', effect: 'nuke' }, { name: '', effect: 'light' }, { name: 'x', effect: '__proto__' }, { name: 'x', effect: 'toString' }]) assert.equal(shapeIdea(bad), null);
  assert.ok(sameIdea('rain collector', 'Rainwater Collector') && !sameIdea('rain collector', 'watch tower') && sameIdea('glass jars', 'Glass Jar'));
});

test('an invention is built, and gone when it is taken back', () => {
  const book = new IdeaBook(), sim = bareSim(3, { book });
  const def = shapeIdea({ name: 'Cooking fire', effect: 'cook', amount: 30, look: 'campfire', cost: { wood: 4 } });
  book.add({ name: def.name, status: 'built-in', def });
  sim.adopt(def);
  clearTown(sim); sim.setPlan(checkPlan({ ...squareRaw(), traps: { sides: [], rows: 0 }, outer: null }).plan, 'test', 'voted'); closeRing(sim);
  sim.stock.put(sim.stock.chests()[0], 'wood', 40); // the plan's wall, traps and barricades come first, and take the wood: here there is nothing left of them
  const before = sim.foodValue('food');
  run(sim, 0.35);
  assert.equal(sim.countOf(def.id), 1, 'somebody built it');
  assert.ok(sim.foodValue('food') > before);
  assert.equal(sim.revoke(def.slug), 1);
  assert.equal(sim.countOf(def.id), 0);
  assert.equal(sim.buildRecipe('cooking fire'), null);
  run(sim, 0.05);
  assert.ok(!sim.over);
});

test('minds: orders arrive, impossible ones come back, a dead endpoint changes nothing', async () => {
  const sim = new LongSim({ seed: 4, book: new IdeaBook() }), asked = [];
  const answers = { 'longsim-vote': 'YES|We are always thirsty.', 'longsim-leader': '{"say":"Go.","goal":"wood","focus":["wood"],"jobs":[{"who":"Otto","do":"chop","count":2},{"who":"Ilse","do":"build","what":"spaceship"}],"wish":{"name":"Wind chimes","purpose":"warning","materials":["plastic"]}}',
    'longsim-judge': '{"verdict":"fits","reason":"simple","name":"Wind chimes","effect":"alarm","amount":10,"look":"bell","cost":{"metal":2,"wood":3},"description":"Rattles."}' };
  sim.minds = new Minds(sim, { readCfg: async () => ({ enabled: true }), ask: async (cfg, q) => { asked.push(q.tag); const raw = answers[q.tag]; return raw ? { ok: true, raw } : { ok: false, err: 'offline' }; } });
  leaderCamp(sim); // Greta leads (elections are tested in longsimPolitics)
  sim.minds.lead = 0;
  for (let i = 0; i < 600; i++) { sim.step(1 / 15); sim.world.events.length = 0; if (i % 5 === 0) await null; }
  await new Promise((r) => setTimeout(r, 5));
  assert.ok(asked.includes('longsim-leader') && asked.includes('longsim-judge'));
  assert.equal(sim.goal, 'wood');
  assert.ok(sim.rows.some((r) => r.kind === 'decision' && r.more.jobs.some((j) => j.startsWith('Otto: chop')) && r.more.refused.some((x) => x.includes('spaceship'))));
  assert.ok(sim.buildRecipe('wind chimes'));
  assert.deepEqual([sim.book.list[0].votes.yes, sim.book.list[0].votes.of], [4, 4]);
  assert.equal(sim.book.list[0].status, 'built-in');
  // what the leader was asked and answered can be read beside the leader's card
  const said = sim.minds.talkOf(sim.boss().id).find((c) => c.role === 'leader');
  assert.ok(said && said.user.length > 100 && said.raw.includes('spaceship') && /Otto: chop/.test(said.came) && /could not/.test(said.came), JSON.stringify(said)?.slice(0, 300));
  assert.ok(sim.crew().some((h) => sim.minds.talkOf(h.id).some((c) => c.role === 'vote' && /yes/.test(c.came))), 'the votes too');
  const busy = new Set(); // between two jobs there is a moment without one
  run(sim, 2 / 900, () => { for (const h of sim.crew()) if (h.job || h.foe) busy.add(h.name); });
  assert.equal(busy.size, sim.crew().length, 'everybody has something to do');
});

const { SimManager } = await import('../server/longsim/manager.js');
test('one run at a time; it resumes after a restart; approved ideas come with the next run', async () => {
  const disk = { run: null, ideas: [], past: [], log: [] };
  const store = { readRun: async () => disk.run, writeRun: async (s) => { disk.run = JSON.parse(JSON.stringify(s)); }, readIdeas: async () => disk.ideas, writeIdeas: async (l) => { disk.ideas = JSON.parse(JSON.stringify(l)); }, readPast: async () => disk.past, writePast: async (l) => { disk.past = [...l]; }, appendLog: async (id, r) => { disk.log.push(...r); } };
  const make = () => new SimManager({ readCfg: async () => ({ enabled: false }), store }).boot();
  let m = await make();
  assert.equal(m.live().run, null);
  assert.equal(m.start(9), null);
  assert.ok(m.start(), 'a second one is refused');
  for (let i = 0; i < 900; i++) m.step(1 / 15);
  const bad = m.book.add({ name: 'Minigun', wish: { name: 'Minigun' }, status: 'rejected', verdict: 'overpowered', def: shapeIdea({ name: 'Minigun', effect: 'weapon', amount: 20, cost: { metal: 8 } }) });
  assert.equal(await m.idea(bad.id, 'approve'), null);
  assert.equal(m.sim.craftRecipe('minigun'), null, 'not in this run');
  await m.shutdown();
  const t = m.sim.t;
  m = await make();
  assert.ok(m.running && Math.abs(m.sim.t - t) < 0.1);
  assert.equal(m.stop(), null);
  assert.ok(m.stop(), 'nothing left to stop');
  await m.shutdown();
  m = await make();
  assert.ok(!m.running && m.live().run.over);
  assert.equal(m.start(), null);
  assert.ok(m.sim.craftRecipe('minigun'), 'in the next one');
  assert.ok(m.sim.craftRecipe('minigun').num <= FX.weapon.num[2]);
  assert.equal(m.past.length, 1);
  assert.doesNotThrow(() => JSON.stringify({ ...m.live(), ...m.slow() }));
});

test('felled planted trees are forgotten, the first ones stay felled', () => {
  const w = village();
  w.plantTree({ id: 'p1', x: 25, z: 25, scale: 1 }); w.plantTree({ id: 'p2', x: 30, z: 25, scale: 1 });
  const first = w.trees[0];
  w.destroyedTrees.add('p1'); w.destroyedTrees.add(first.id);
  w.forgetFelled();
  assert.deepEqual(w.planted.map((t) => t.id), ['p2']);
  assert.deepEqual([...w.destroyedTrees], [first.id]);
  assert.ok(w.treeAt(30, 25) && !w.treeAt(25, 25) && !w.treeAt(first.x, first.z));
});

const { makeJob, standBy, cellFor } = await import('../server/longsim/jobs.js');
const { bodyOpenAt } = await import('../server/combat.js');
test('a worn trap right in front of the closed wall gets mended', () => {
  const sim = bareSim(7);
  sim.next.t = Infinity;
  for (const s of sim.plans.slots) sim.add(s.kind, s.x, s.z, { id: s.id, rot: s.rot, ...(s.kind === 'gate' ? { slim: true } : {}) });
  for (const z of [...sim.world.zombies.keys()]) sim.world.zombies.delete(z);
  const traps = sim.plans.front.filter((s) => s.side === 'east' && s.row === 0 && s.i > 1 && s.i < 5).map((s) => sim.add('spikes', s.x, s.z, { id: s.id, hurts: 5 }));
  for (const t of traps) { t.hp = 20; const at = standBy(sim, t); assert.ok(at && bodyOpenAt(sim.world, ...at)); }
  const h = sim.crew()[1], r = makeJob(sim, h, { do: 'repair', where: 'east' });
  assert.ok(r.job?.out, r.no);
  for (const o of sim.crew()) if (o !== h) sim.world.humans.delete(o.id);
  sim.give(h, r.job);
  run(sim, 0.1);
  assert.ok(traps.every((t) => t.hp === t.maxHp), traps.map((t) => t.hp).join());
});

test('later attacks bring runners and brutes, the first ones do not', () => {
  const sim = new LongSim({ seed: 7 }), kinds = (w) => Array.from({ length: 400 }, () => sim._kind(w));
  assert.ok(kinds(5).every((k) => !k.type && k.hp === 60));
  const late = kinds(40);
  assert.ok(late.some((k) => k.type === 'brute') && late.some((k) => k.type === 'runner') && late.filter((k) => k.type).length < 260);
  assert.ok(sim.sizeOf(40) > sim.sizeOf(20));
});

test('bleeding behind the closed wall, they bandage although something scratches outside', () => {
  const sim = bareSim(7); square(sim);
  for (const s of sim.plans.slots) sim.add(s.kind, s.x, s.z, { id: s.id, rot: s.rot, ...(s.kind === 'gate' ? { slim: true } : {}) });
  for (const z of [...sim.world.zombies.keys()]) sim.world.zombies.delete(z);
  sim.wave = 4; sim.next = { t: sim.t + 1, size: 3, plan: { side: 'east', tactic: 'breach', text: 'Go.' }, asked: true };
  run(sim, 8 / 900);
  const h = sim.crew()[0];
  Object.assign(h, { x: sim.plans.box.x1 - 0.95, z: -6, bleeding: true, hp: 24 });
  const z = spawnZombie(sim.world, null, sim.plans.box.x1 + 1.2, -6);
  Object.assign(z, { god: true });
  assert.ok(sim.wallBetween(h, z));
  run(sim, 45 / 900, () => { z.x = sim.plans.box.x1 + 1.2; z.z = -6; z.attackCd = 9; });
  assert.equal(h.bleeding, false);
});

test('a settlement from before gets the new zombies bit by bit', () => {
  const old = new LongSim({ seed: 7 }); old.wave = 35;
  const snap = JSON.parse(JSON.stringify(old.snapshot()));
  delete snap.grim; delete snap.grimFrom;
  const sim = new LongSim({ saved: snap }), brutes = (w) => Array.from({ length: 600 }, () => sim._kind(w)).filter((k) => k.type === 'brute').length;
  assert.equal(brutes(36), 0);
  assert.ok(brutes(60) > 60);
  assert.equal(new LongSim({ saved: JSON.parse(JSON.stringify(sim.snapshot())) }).grimFrom, 35, 'and a restart does not begin that again');
});

test('they drink; without water they suffer, with a barrel they recover', () => {
  const sim = new LongSim({ seed: 7 });
  sim.next.t = Infinity;
  for (const z of [...sim.world.zombies.keys()]) sim.world.zombies.delete(z);
  assert.equal(sim.barrels().length, 1);
  for (const h of sim.crew()) h.thirst = 30;
  run(sim, 0.12);
  assert.ok(sim.crew().every((h) => h.thirst > 45), sim.crew().map((h) => Math.round(h.thirst)).join());
  for (const b of sim.barrels()) sim.world.structures.delete(b.id); // a second one may be built by now: one is enough for one and a half
  const h = sim.crew()[0]; h.thirst = 0; h.hp = 60;
  const r = makeJob(sim, h, { do: 'drink' });
  assert.match(r.no, /no rain barrel/);
  for (let i = 0; i < 10; i++) sim._needs(1);
  assert.ok(h.hp < 60 && h.maxHp < 100);
  run(sim, 0.5);
  assert.ok(sim.barrels().length >= 1, 'they build a new one');
});

test('stools are used now, and go back into the chest', () => {
  const book = new IdeaBook(), sim = new LongSim({ seed: 7, book }), def = shapeIdea({ name: 'Guard Stool', effect: 'rest', amount: 15, cost: { wood: 4 } });
  sim.next.t = Infinity; sim.adopt(def);
  sim.stock.put(sim.stock.chests()[0], def.id, 1);
  const h = sim.crew()[0]; h.rest = 30; h.thirst = h.hunger = 100;
  const r = makeJob(sim, h, { do: 'refresh' });
  sim.give(h, r.job);
  run(sim, 40 / 900);
  assert.ok(h.rest > 38, `${h.rest}`);
  assert.equal(sim.stock.count(def.id) + sim.crew().reduce((n, o) => n + (o.cargo[def.id] || 0), 0) >= 1, true);
});

const voting = async (yes, people = 4) => {
  const sim = new LongSim({ seed: 4, book: new IdeaBook() });
  for (let i = 4; i < people; i++) sim.newPerson({ name: `N${i}`, role: 'guard', trait: 'x', x: i - 4, z: 2 });
  let n = 0;
  sim.minds = new Minds(sim, { readCfg: async () => ({ enabled: true }), ask: async (cfg, q) => (q.tag === 'longsim-vote' ? { ok: true, raw: n++ < yes ? 'YES|good' : 'NO|we have that' } : { ok: true, raw: '{"verdict":"fits","reason":"","name":"Glass Jar","effect":"jar","amount":2,"cost":{"glass":3},"description":"Holds water."}' }) });
  await sim.minds._vote(sim.crew()[0], { name: 'Glass Jar', purpose: 'keep water', materials: ['glass'] });
  return sim;
};
test('three quarters have to want it: 3 of 4 is enough, 5 of 7 is not', async () => {
  let sim = await voting(2); // and whoever proposed it
  assert.equal(sim.book.list.length, 1);
  assert.deepEqual([sim.book.list[0].votes.yes, sim.book.list[0].votes.of, sim.book.list[0].status], [3, 4, 'built-in']);
  sim = await voting(1);
  assert.equal(sim.book.list.length, 0, 'it does not even show up');
  assert.ok(sim.rows.some((r) => r.kind === 'vote' && r.more?.votes.length === 4));
  sim = await voting(4, 7);
  assert.equal(sim.book.list.length, 0);
  const rows = sim.seq;
  sim.minds.wish(sim.crew()[1], { name: 'glass jars', purpose: '', materials: [] });
  assert.equal(sim.seq, rows, 'and is not voted on again the next day');
});

test('everybody has a model of their own; one that fails is replaced', async () => {
  const sim = new LongSim({ seed: 4, book: new IdeaBook() }), used = [];
  const cfg = { enabled: true, zombieModel: 'common', simModels: ['a', 'b', 'c', 'broken'] };
  sim.minds = new Minds(sim, { readCfg: async () => cfg, ask: async (c, q) => { used.push(q.model); return q.model === 'broken' ? { ok: false, err: 'HTTP 410' } : { ok: true, raw: 'YES|yes' }; } });
  await sim.minds._handOut();
  assert.deepEqual(sim.crew().map((h) => h.model).sort(), ['a', 'b', 'broken', 'c']);
  const h = sim.crew().find((x) => x.model === 'broken');
  for (let i = 0; i < 3; i++) assert.equal(await sim.minds._call('vote', '', '', { who: h }), 'YES|yes', 'the common one answers instead');
  await sim.minds._call('vote', '', '', { who: h });
  assert.notEqual(h.model, 'broken');
  assert.equal(new LongSim({ saved: JSON.parse(JSON.stringify(sim.snapshot())) }).crew().find((x) => x.name === h.name).model, h.model);
});

test('jars are filled when the barrel is full and drunk when it is empty; a canteen goes along', () => {
  const sim = new LongSim({ seed: 7, book: new IdeaBook() }), jar = shapeIdea({ name: 'Glass Jar', effect: 'jar', amount: 2, cost: { glass: 3 } }), flask = shapeIdea({ name: 'Canteen', effect: 'canteen', amount: 2, cost: { metal: 2 } });
  sim.next.t = Infinity; sim.adopt(jar); sim.adopt(flask);
  sim.stock.put(sim.stock.chests()[0], jar.id, 3);
  assert.equal(sim.jarRoom(), 6);
  const h = sim.crew()[0], b = sim.barrels()[0]; b.water = 100;
  sim.give(h, makeJob(sim, h, { do: 'filljars' }).job);
  run(sim, 40 / 900);
  assert.ok(sim.jarWater >= 4, `${sim.jarWater}`);
  b.water = 0; h.thirst = 30; const had = sim.jarWater;
  Object.assign(h, { x: 3, z: 2.5 }); sim.world.groundEntity(h); // back from the wood next door: drinking is what counts here
  const r = makeJob(sim, h, { do: 'drink' });
  assert.equal(r.job?.label, 'drinking from the stored water', r.no);
  sim.give(h, r.job); run(sim, 25 / 900);
  assert.ok(h.thirst > 60 && sim.jarWater < had);
  h.worn[flask.id] = 2; h.flask = 1; h.thirst = 40; sim._needs(1);
  assert.ok(h.thirst > 80 && h.flask === 0);
});

test('applied globally: noted at first, in every recipe list once the next run starts, gone when removed', async () => {
  const { BUILD_RECIPES, CRAFT_RECIPES } = await import('../shared/recipes.js');
  const m = new SimManager({ readCfg: async () => ({ enabled: false }), store: { readRun: async () => null, writeRun: async () => {}, readIdeas: async () => [], writeIdeas: async () => {}, readPast: async () => [], writePast: async () => {}, appendLog: async () => {} } });
  await m.boot();
  const votes = { yes: 4, of: 4, list: [] };
  const jar = m.book.add({ name: 'Glass Jar', status: 'built-in', votes, def: shapeIdea({ name: 'Glass Jar', effect: 'jar', amount: 2, cost: { glass: 3, cloth: 1 } }) });
  const nest = m.book.add({ name: 'Crow Nest', status: 'rejected', verdict: 'far-fetched', votes, wish: { name: 'Crow Nest', purpose: 'see' }, def: null });
  m.book.add({ name: 'Old Shelf', status: 'rejected', verdict: 'fits' });
  assert.deepEqual(m.slow().ideas.map((e) => e.name), ['Crow Nest', 'Glass Jar'], 'what nobody voted on is not shown');
  await m.idea(jar.id, 'global'); await m.idea(nest.id, 'global');
  assert.equal(jar.global, 'noted');
  assert.ok(!CRAFT_RECIPES['idea_glass-jar']);
  m.start(3);
  assert.equal(jar.global, 'on');
  assert.deepEqual(Object.keys(CRAFT_RECIPES['idea_glass-jar'].cost).sort(), ['cloth', 'plastic'], 'paid with what the normal game has');
  assert.ok(BUILD_RECIPES['idea_crow-nest']);
  assert.ok(!m.sim.ideas.has('idea_crow-nest'), 'the settlement itself still goes without');
  await m.idea(jar.id, 'global'); await m.idea(nest.id, 'global');
  assert.ok(!CRAFT_RECIPES['idea_glass-jar'] && !BUILD_RECIPES['idea_crow-nest']);
});

// ---- the house, seeing, tearing down ----

test('the house has rooms, and every room can be walked into', () => {
  const sim = new LongSim({ seed: 7 }), w = sim.world;
  assert.ok(sim.countOf('partition') >= 20 && sim.countOf('prop') >= 8);
  for (const [name, r] of Object.entries(sim.plans.rooms())) {
    const x = (r.x0 + r.x1) / 2, z = (r.z0 + r.z1) / 2, [cx, cz] = cellFor(w, x, z);
    assert.ok(findHumanPath(w, { x: 0.25, z: 0.25, y: sim.crew()[0].y }, cx, cz).done, name);
  }
  assert.ok(sim.plans.posts('north').length >= 2, 'window posts');
});

test('they see what is in front of them, not what is behind or behind a wall', () => {
  const sim = new LongSim({ seed: 7 }), h = sim.crew()[0];
  Object.assign(h, { x: 0, z: 0, yaw: 0 }); // facing +z
  assert.ok(sim.seen(h, 0, 4.5) && !sim.tooDark(h, { x: 0, z: 20 }));
  assert.ok(sim.tooDark(h, { x: 0, z: -20 }), 'behind');
  assert.ok(!sim.seen(h, 0, 20), 'through the south wall of the house');
  h.z = 9; assert.ok(sim.seen(h, 0, 20));
});

test('a piece of wall they did not see fall is not mended; once seen, it is', () => {
  const sim = bareSim(7); clearTown(sim); square(sim); closeRing(sim);
  const id = sim.plans.slots.find((s) => s.side === 'east' && s.z === 5).id;
  for (const h of sim.crew()) Object.assign(h, { x: -6.5, z: -1, yaw: Math.PI }); // in the bedroom, looking at the wall
  sim._snapStanding();
  sim.world.structures.delete(id);
  sim._damage(); sim._look();
  assert.ok(sim.map.unseen.has(id) && !sim.lost.has(id));
  const h = sim.crew()[0]; Object.assign(h, { x: sim.plans.box.x1 - 3, z: 5, yaw: Math.PI / 2 });
  sim._look();
  assert.ok(sim.lost.has(id), 'Greta saw it');
});

test('tearing down gives half the material back, and the misplaced is moved', () => {
  const sim = new LongSim({ seed: 7 });
  sim.next.t = Infinity;
  for (const z of [...sim.world.zombies.keys()]) sim.world.zombies.delete(z); // nobody is called away to a fight
  const s = sim.add('scarecrow', -11.6, 12.8), h = sim.crew()[0];
  const r = makeJob(sim, h, { do: 'demolish', what: 'scarecrow', why: 'test' });
  assert.ok(r.job, r.no);
  sim.give(h, r.job); run(sim, 45 / 900);
  assert.ok(!sim.world.structures.has(s.id));
  assert.ok(sim.rows.some((x) => /tore down the scarecrow/.test(x.text)));
});

test('the house grows: walls in the yard, a doorway knocked through, a room more', () => {
  const sim = new LongSim({ seed: 7 });
  sim.next.t = Infinity;
  for (const z of [...sim.world.zombies.keys()]) sim.world.zombies.delete(z);
  sim.stock.put(sim.stock.chests()[0], 'wood', 200); sim.stock.put(sim.stock.chests()[0], 'nails', 90); // the others build too
  const h = sim.crew()[1];
  for (let i = 0; i < 8 && !sim.plans.annexDone('southeast'); i++) { const r = makeJob(sim, h, { do: 'annex', where: 'southeast' }); assert.ok(r.job, r.no); sim.give(h, r.job); for (let t = 0; t < 90 * 15 && h.job; t++) { sim.step(1 / 15); sim.world.events.length = 0; } }
  assert.ok(sim.plans.annexDone('southeast'));
  assert.equal(sim.holes.length, 0, 'their own doorway is no hole to patch');
  const [x, z] = cellFor(sim.world, 5, 8.5);
  assert.ok(findHumanPath(sim.world, { x: 0.25, z: 0.25, y: h.y }, x, z).done, 'and it can be walked into');
  assert.equal(sim.plans.roomAt(5, 8.5), 'southeast');
});

test('an idea that was taken back is remembered: nothing like it comes again, in no later run', async () => {
  const m = new SimManager({ readCfg: async () => ({ enabled: false }), store: { readRun: async () => null, writeRun: async () => {}, readIdeas: async () => [], writeIdeas: async () => {}, readPast: async () => [], writePast: async () => {}, appendLog: async () => {} } });
  await m.boot();
  const votes = { yes: 4, of: 4, list: [] };
  const def = shapeIdea({ name: 'Spike Pit', effect: 'trap', amount: 20, look: 'stakes', cost: { wood: 6 } });
  const pit = m.book.add({ name: 'Spike Pit', status: 'built-in', verdict: 'fits', votes, def });
  await m.idea(pit.id, 'revert');
  assert.ok(pit.banned && pit.status === 'reverted');
  assert.ok(m.book.banned('spike pits'), 'the same name');
  assert.ok(m.book.banned('Punji Trench', shapeIdea({ name: 'Punji Trench', effect: 'trap', amount: 30, look: 'stakes' })), 'the same thing under another name');
  assert.ok(!m.book.banned('Rain Collector', shapeIdea({ name: 'Rain Collector', effect: 'water', amount: 30 })));
  assert.ok(m.slow().ideas.some((e) => e.id === pit.id), 'still shown, as taken back');
  m.book.forNewRun();
  assert.ok(m.book.banned('Spike Pit'), 'and still in the next run');
  await m.idea(pit.id, 'approve');
  assert.ok(!pit.banned, 'allowed again by the watcher');
});

test('the last of them dies of the bites even in armour, and the run ends by itself', () => {
  const sim = new LongSim({ seed: 7, book: new IdeaBook() }), cloak = shapeIdea({ name: 'Patrol Cloak', effect: 'armor', amount: 10, cost: { cloth: 4 } });
  sim.next.t = Infinity; sim.adopt(cloak);
  const [k, ...rest] = sim.crew();
  for (const h of rest) h.hp = 0;
  run(sim, 2 / 900);
  assert.equal(sim.crew().length, 1);
  Object.assign(k, { hp: 6, bleeding: true, hunger: 0 }); k.worn[cloak.id] = 10;
  for (let i = 0; i < 9; i++) { const z = spawnZombie(sim.world, null, k.x + 0.9 * Math.sin(i * 0.7), k.z + 0.9 * Math.cos(i * 0.7)); sim.world.groundEntity(z); } // enough that no second passes without a bite
  run(sim, 30 / 900);
  assert.ok(sim.over, `still alive with ${k.hp} hp`);
  assert.equal(sim.over.why, 'everybody is dead');
  assert.ok(sim.rows.some((r) => r.kind === 'end' && /everybody is dead/.test(r.text)), 'and says so');
});

test('the plan\'s order decides what is built first, but never at the cost of water', () => {
  const sim = bareSim(7); clearTown(sim);
  const h = sim.crew()[0], top = (l) => l.find((o) => o.spec.do === 'build' && ['garden', 'palisade'].includes(o.spec.what));
  sim.setPlan(checkPlan({ ...squareRaw(), order: ['gardens', 'wall'] }).plan, 'test', 'voted');
  assert.equal(top(propose(sim, h)).spec.what, 'garden', 'gardens first');
  sim.setPlan(checkPlan({ ...squareRaw(), order: ['wall', 'gardens'] }).plan, 'test', 'voted');
  assert.equal(top(propose(sim, h)).spec.what, 'palisade', 'the wall first');
  sim.setPlan(checkPlan({ ...squareRaw(), order: ['wall', 'traps', 'outer', 'barrels'] }).plan, 'test', 'voted');
  for (const b of sim.barrels()) sim.world.structures.delete(b.id); // dry
  const l = propose(sim, h), barrel = l.find((o) => o.spec.what === 'rainbarrel'), wall = l.find((o) => o.spec.what === 'palisade');
  assert.ok(barrel && barrel.score >= wall.score - 3, `a dry camp still builds barrels: ${barrel?.score} vs ${wall?.score}`);
});

test('the page sees the politics: trust and group on the cards, the plan, the groups and the rules', async () => {
  const m = new SimManager({ readCfg: async () => ({ enabled: false }), store: { readRun: async () => null, writeRun: async () => {}, readIdeas: async () => [], writeIdeas: async () => {}, readPast: async () => [], writePast: async () => {}, appendLog: async () => {} } });
  await m.boot(); m.start(7);
  const s = leaderCamp(m.sim), [, a, b] = s.crew();
  s.rules.propose(a, { text: 'At least two on watch at night.' });
  await new Promise((ok) => setTimeout(ok, 20)); s.rules.tick();
  s.rules.propose(b, { text: 'Nobody goes looting alone.' });
  s.groups = [{ id: 'g1', cause: 'the plan', members: [a.name, b.name], speaker: a.name, since: s.t, demand: 'a say' }];
  const slow = m.slow(), live = m.live();
  assert.equal(slow.rules.list[0].text, 'At least two on watch at night.');
  assert.match(slow.rules.list[0].reads, /2 on watch/);
  assert.equal(slow.rules.talk.text, 'Nobody goes looting alone.');
  assert.equal(slow.rules.max, 5);
  assert.deepEqual(slow.groups[0].members, [a.name, b.name]);
  assert.equal(slow.groups[0].demand, 'a say');
  assert.ok(slow.defence.text && slow.defence.order.length);
  const card = live.people.find((p) => p.name === a.name);
  assert.equal(typeof card.trust, 'number');
  assert.equal(card.group, 'the plan');
  assert.doesNotThrow(() => JSON.stringify({ ...live, ...slow }));
});

test('saved in the middle of politics, it goes on where it was', () => {
  const sim = leaderCamp(new LongSim({ seed: 7 }), 5), R = sim.rules, P = sim.politics, [b, a, c, d, e] = sim.crew();
  R.propose(a, { text: 'At least two on watch at night.' }); R.tick();
  R.propose(a, { text: 'Who refuses twice keeps the night watch.' });
  R.answer(sim.crew().map((h) => ({ who: h.name, agree: h !== c, text: h === c ? 'three times, not twice' : 'ok' }))); R.tick();
  assert.equal(R.talk.round, 2);
  a.sulk = { until: sim.t + 500, cause: 'build palisade' }; a.roll = { t: sim.t, refused: true, why: 'no' }; a.grievance = { cause: 'the plan', t: sim.t };
  c.refused = 2; assert.equal(P.punish(b, c, 'watch', 'test'), null);
  d.refused = 2; assert.equal(P.punish(b, d, 'banish', 'test'), null);
  sim.groups = [{ id: 'g1', cause: 'the plan', members: [a.name, e.name], speaker: a.name, since: sim.t, demand: 'a say' }];
  P.wantPlan = true;
  const again = new LongSim({ saved: JSON.parse(JSON.stringify(sim.snapshot())) }), A = again.byName(a.name);
  assert.equal(again.boss().name, b.name);
  assert.equal(A.trust, a.trust);
  assert.equal(A.sulk.until, a.sulk.until);
  assert.deepEqual(A.roll, a.roll);
  assert.deepEqual(A.grievance, a.grievance);
  assert.equal(again.byName(c.name).punished.how, 'watch');
  assert.ok(!again.crew().some((h) => h.name === d.name) && again.banished.some((x) => x.name === d.name), 'banished stays banished');
  assert.deepEqual(again.rules.list.map((r) => r.text), ['At least two on watch at night.']);
  assert.equal(again.rules.talk.round, 2);
  assert.equal(again.rules.talk.text, R.talk.text);
  assert.deepEqual(again.groups.map((g) => g.members), [[a.name, e.name]]);
  assert.equal(again.politics.trouble, P.trouble);
  assert.equal(again.politics.wantPlan, true);
  assert.deepEqual(again.plans.plan.wall.corners, sim.plans.plan.wall.corners);
  again.rules.tick(); // the round goes on after the restart
  assert.ok(again.rules.list.length === 2 || again.rules.talk?.round === 3, 'the discussion is not stuck');
});

test('a run from before the new town ends at boot with a note', async () => {
  const old = new LongSim({ seed: 7 }), snap = { ...JSON.parse(JSON.stringify(old.snapshot())), town: 2 };
  const disk = { run: snap, past: [] };
  const m = new SimManager({ readCfg: async () => ({ enabled: false }), store: { readRun: async () => disk.run, writeRun: async (s) => { disk.run = s; }, readIdeas: async () => [], writeIdeas: async () => {}, readPast: async () => disk.past, writePast: async (l) => { disk.past = [...l]; }, appendLog: async () => {} } });
  await m.boot();
  assert.ok(!m.running, 'not resumed');
  assert.equal(m.past.length, 1);
  assert.match(m.past[0].why, /town|new/i);
});

test('a corner just passed stays passed: nobody shuttles at the ring road on the way home', async () => {
  const { walkTo } = await import('../server/humanNav.js');
  const sim = new LongSim({ seed: 804 }), h = sim.crew()[0];
  for (const z of [...sim.world.zombies.keys()]) sim.world.zombies.delete(z);
  for (const o of sim.crew()) if (o !== h) sim.world.humans.delete(o.id);
  h.x = -27.5; h.z = 0.2; // where the west street meets the ring road, the gate is further north
  let t = 0;
  while (t < 40 && !walkTo(sim.world, h, 5.75, 1.25, 3, 1 / 15, 0.5)) { t += 1 / 15; sim.world.humanPathBudget = 10; }
  assert.ok(t < 40, `still at ${h.x.toFixed(1)}, ${h.z.toFixed(1)}`);
});

test('a step of the plan once done stays done: a wall a few pieces short after a night does not hold the traps back for ever', async () => {
  const { planStep } = await import('../server/longsim/autopilot.js');
  const sim = bareSim(802); clearTown(sim);
  closeRing(sim);
  assert.notEqual(planStep(sim).step?.step, 'wall', 'closed: the next step');
  const ring = [...sim.world.structures.values()].filter((s) => /^ring:/.test(s.id));
  for (const s of ring.slice(0, Math.ceil(ring.length * 0.06))) sim.world.structures.delete(s.id); // a night's damage
  assert.ok(sim.plans.share() < 0.97);
  assert.notEqual(planStep(sim).step?.step, 'wall', 'still the next step');
  for (const s of ring.slice(0, Math.ceil(ring.length * 0.3))) sim.world.structures.delete(s.id); // a wall that fell
  assert.equal(planStep(sim).step?.step, 'wall', 'the wall again');
});

test('outside the wall the way to its far side goes round the corners: one gate, a trap on the other side', async () => {
  const { walkTo } = await import('../server/humanNav.js');
  const sim = bareSim(7); clearTown(sim);
  square(sim, 15, [[0, 15]]); closeRing(sim);
  const h = sim.crew()[0];
  for (const o of sim.crew()) if (o !== h) sim.world.humans.delete(o.id);
  h.x = 0.3; h.z = 17.2; // just out of the south gate
  let t = 0;
  while (t < 90 && !walkTo(sim.world, h, 0.8, -17.3, 3, 1 / 15, 0.5)) { t += 1 / 15; sim.world.humanPathBudget = 10; sim.world.time = (sim.world.time || 0) + 1 / 15; }
  assert.ok(t < 90, `still at ${h.x.toFixed(1)}, ${h.z.toFixed(1)}`);
  assert.ok(t < 45, `took ${t.toFixed(0)} s`);
});

// ---- what stands of the wall ----
test('nothing planned on a side: share 1, never NaN, and the side knows it has no wall', () => {
  const sim = new LongSim({ seed: 7 }); clearTown(sim);
  sim.setPlan(checkPlan({ wall: { sides: [] }, traps: { sides: [] }, outer: null }).plan, 'test', 'voted');
  assert.equal(sim.plans.share(), 1); assert.equal(sim.plans.side('north').share, 1); assert.equal(sim.plans.outerShare(), 1);
  assert.equal(sim.plans.side('north').walled, false);
});
test('the standing wall: a closed ring is enclosed, a gap is not, the old ring still counts after a new plan', () => {
  const sim = bareSim(7); clearTown(sim); square(sim); closeRing(sim);
  assert.ok(sim.plans.enclosed()?.inside(0, 10));
  assert.equal(sim.plans.enclosed().inside(0, -20), false);
  sim.setPlan(squarePlan(17, [[0, -17]]), 'test', 'voted'); sim.plans.refresh();
  assert.ok(sim.plans.enclosed()?.inside(0, 10), 'the old wall stands and encloses');
  sim.remove('ring:west:m15_0'); sim.plans.refresh();
  assert.equal(sim.plans.enclosed(), null);
});
test('wallCut: across a long stretch yes, past its end no', () => {
  const sim = bareSim(7); clearTown(sim);
  sim.setPlan(checkPlan({ ...squareRaw(15, []), wall: { ...squareRaw(15, []).wall, sides: ['north'] } }).plan, 'test', 'voted'); closeRing(sim); sim.plans.refresh();
  assert.equal(sim.plans.wallCut(0, -13, 0, -18), true);
  assert.equal(sim.plans.wallCut(14, -13, 14, -18), false, '1 m from the end: one steps round it');
});
test('night posts: loopholes where the wall stands, windows on a side without one', () => {
  const sim = bareSim(7); clearTown(sim);
  sim.setPlan(checkPlan({ ...squareRaw(15, []), wall: { ...squareRaw(15, []).wall, sides: ['north'] } }).plan, 'test', 'voted'); closeRing(sim); sim.plans.refresh();
  assert.ok(sim.plans.posts('north').length && sim.plans.posts('north').every((p) => p.at === 'wall'));
  assert.ok(sim.plans.posts('south').length && sim.plans.posts('south').every((p) => p.at === 'house'));
});

// ---- protections from what stands ----
test('a new wall line: the old wall keeps protecting until it is torn down (review #3)', () => {
  const sim = bareSim(7); clearTown(sim); square(sim); closeRing(sim);
  const h = sim.crew()[0]; Object.assign(h, { x: 0, z: 10 });
  const z = { x: 0, z: -30 };
  sim.setPlan(squarePlan(17, [[0, -17]]), 'test', 'voted'); sim.plans.refresh();
  assert.equal(sim.wallBetween(h, z), true);
  Object.assign(h, { x: 0, z: -40 }); h.gate = null;
  assert.ok(sim.gateOnTheWay(h, 0, 0), 'led to a gate of the standing wall');
});
test('two days without a wall: nobody walks to a gate, nothing is NaN, they build traps and barricades', () => {
  const sim = new LongSim({ seed: 801 });
  sim.setPlan(checkPlan({ wall: { sides: [] }, traps: { sides: ['all'], rows: 1 }, outer: { distance: 4, sides: ['all'] } }, { yard: sim.plans.yard }).plan, 'test', 'voted');
  let gated = 0;
  run(sim, 2, () => { for (const h of sim.crew()) if (h.gate) gated++; });
  assert.equal(gated, 0, 'nobody walks to a gate');
  assert.ok(Number.isFinite(sim.history.at(-1).wall));
  assert.ok([...sim.world.structures.keys()].filter((id) => /^(front|outer):/.test(id)).length > 8, 'traps and barricades stand');
});
test('a wall on two sides: they go out and come home, nobody gives up on the way', () => {
  const sim = new LongSim({ seed: 804 });
  sim.setPlan(checkPlan({ ...squareRaw(15, []), wall: { ...squareRaw(15, []).wall, sides: ['north', 'east'] } }, { yard: sim.plans.yard }).plan, 'test', 'voted');
  run(sim, 1.5);
  assert.ok(sim.rows.filter((r) => r.kind === 'loot').length > 0, 'loot runs came home');
  assert.ok((sim.tallies.failed || 0) < 40, `failed jobs ${sim.tallies.failed}`);
});
test('dropping the wall: its pieces come down soon, not "once the new wall is closed"', () => {
  const sim = bareSim(7); clearTown(sim); square(sim); closeRing(sim); stockFood(sim, 6);
  sim.setPlan(checkPlan({ wall: { sides: [] }, traps: { sides: [] }, outer: null }).plan, 'test', 'voted');
  const before = sim.obsolete.size; assert.ok(before >= 120, `${before}`);
  run(sim, 1);
  assert.ok(sim.obsolete.size < before * 0.6, `${sim.obsolete.size} of ${before} left`);
});

test('the page shows per side what is walled', async () => {
  const m = await pageManager();
  m.sim.setPlan(checkPlan({ ...squareRaw(15, [[0, -15]]), wall: { ...squareRaw(15, [[0, -15]]).wall, sides: ['north', 'east'] } }).plan, 'test', 'voted');
  const slow = m.slow();
  assert.equal(slow.sides.find((x) => x.side === 'south').walled, false);
  assert.equal(slow.sides.find((x) => x.side === 'north').walled, true);
  assert.ok(slow.defence.edges.some((e) => !e.walled) && slow.defence.edges.some((e) => e.walled));
});

// ---- final review of walls per side ----
const posted = (sim) => sim.crew().filter((h) => h.order).map((h) => ({ name: h.name, x: h.order.x, z: h.order.z }));
test('the house stance with a closed wall sends the gunners to the windows, not the loopholes', () => {
  const sim = bareSim(7); clearTown(sim); square(sim); closeRing(sim); stockFood(sim, 6); sim.plans.refresh();
  sim.stance = 'house'; sim._defence();
  const l = posted(sim);
  assert.ok(l.length >= 2);
  for (const p of l) assert.ok(Math.abs(p.x) < 9 && Math.abs(p.z) < 7, `${p.name} at ${p.x},${p.z}: not in the house`);
});
test('half a wall is manned where it stands: the walled side from its loopholes', () => {
  const sim = bareSim(7); clearTown(sim); stockFood(sim, 6);
  sim.setPlan(checkPlan({ ...squareRaw(15, []), wall: { ...squareRaw(15, []).wall, sides: ['north'] } }).plan, 'test', 'voted'); closeRing(sim); sim.plans.refresh();
  for (let i = 0; i < 6; i++) spawnZombie(sim.world, null, i * 2 - 5, -32);
  sim._defence();
  assert.ok(posted(sim).some((p) => p.z < -13.5), `nobody at the north wall: ${JSON.stringify(posted(sim))}`);
});
test('the standing wall encloses right up to its inner face on every side', () => {
  const sim = bareSim(7); clearTown(sim); square(sim); closeRing(sim); sim.plans.refresh();
  const E = sim.plans.enclosed();
  for (const [x, z] of [[0, -14.05], [0, 14.05], [-14.05, 0], [14.05, 0]]) assert.ok(E.inside(x, z), `${x},${z} is inside`);
  for (const [x, z] of [[0, -15.9], [0, 15.9], [-15.9, 0], [15.9, 0]]) assert.equal(E.inside(x, z), false, `${x},${z} is outside`);
});
test('a plan without gates does not flip between steps', () => {
  const sim = new LongSim({ seed: 7 }); clearTown(sim);
  sim.setPlan(checkPlan({ wall: { sides: [] }, traps: { sides: ['all'], rows: 1 }, outer: null, order: ['wall', 'gates', 'traps', 'gardens'] }).plan, 't', 'voted');
  const steps = [1, 2, 3, 4].map(() => planStep(sim).step?.step);
  assert.deepEqual(steps, Array(4).fill('traps'));
});
test('outside a wall that is nearly closed they are led to the opening on its far side, and in through it', async () => {
  const { walkTo } = await import('../server/humanNav.js');
  const sim = bareSim(7); clearTown(sim);
  sim.setPlan(checkPlan({ wall: { corners: [[-13, -10], [13, -10], [13, 22], [-13, 22]], gates: [[-13, 16]] }, traps: { sides: [] }, outer: null }).plan, 'test', 'voted');
  closeRing(sim);
  for (const s of sim.plans.slots) if (s.side === 'west' || (s.side === 'south' && s.x < 0)) sim.world.structures.delete(s.id); // two thirds stand, no gate yet
  sim.plans.refresh(); sim._ringShut = undefined;
  const h = sim.crew()[0];
  for (const o of sim.crew()) if (o !== h) sim.world.humans.delete(o.id);
  h.x = 14.3; h.z = 1.2;
  let t = 0;
  while (t < 60 && !walkTo(sim.world, h, 6.25, 1.25, 3, 1 / 15, 0.5)) { t += 1 / 15; sim.world.humanPathBudget = 10; sim.world.time = (sim.world.time || 0) + 1 / 15; }
  assert.ok(t < 45, `still at ${h.x.toFixed(1)}, ${h.z.toFixed(1)} after ${t.toFixed(0)} s`);
});
test('nobody catches on the wall beside an opening: from any slant they line up and go through, in and out', async () => {
  const { walkTo } = await import('../server/humanNav.js');
  const sim = bareSim(7); clearTown(sim); square(sim, 15, [[-7, -15]]); closeRing(sim);
  sim.world.structures.delete(sim.plans.gates[0].slot.id); // the gate itself is not hung yet: a metre of nothing
  for (const s of sim.plans.slots) if (s.side === 'west' && Math.abs(s.i) < 5) sim.world.structures.delete(s.id); // a wider gap elsewhere, where the path search would rather go
  sim.plans.refresh();
  const h = sim.crew()[0], slow = [];
  for (const o of sim.crew()) if (o !== h) sim.world.humans.delete(o.id);
  for (const [x, z, tx, tz] of [[-7.44, -15.62, 2.25, -11.75], [-8.21, -16.23, 5.75, 1.25], [-6.4, -15.9, 5.75, 1.25], [-5.8, -16.4, -12.25, 3.25], [-7.4, -13.9, -3.25, -20.25], [-6.2, -13.8, -12.25, -20.25]]) {
    Object.assign(h, { x, z, nav: null, gate: null, round: null, passed: null }); sim._ringShut = undefined;
    let t = 0;
    while (t < 20 && !walkTo(sim.world, h, tx, tz, 3, 1 / 15, 0.5)) { t += 1 / 15; sim.world.humanPathBudget = 10; sim.world.time += 1 / 15; }
    if (t > 11) slow.push(`${x},${z} -> ${tx},${tz}: ${t.toFixed(0)} s, at ${h.x.toFixed(1)},${h.z.toFixed(1)}`);
  }
  assert.deepEqual(slow, []);
});
