// The settlers work at the same bench as everybody else (server/bench.js, #48).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LongSim } from '../server/longsim/Sim.js';
import { makeJob } from '../server/longsim/jobs.js';
import { propose } from '../server/longsim/autopilot.js';
import { CRAFT, SIM } from '../shared/longsimDefs.js';
import { CRAFT_RECIPES } from '../shared/recipes.js';
import { shapeIdea } from '../server/longsim/ideas.js';
import { bareLayout, bareSim, clearTown } from './longsimHelpers.js';

// n of them in the yard with nothing but what the test gives them to do; the others are gone
function camp(n = 1) {
  const sim = bareSim(); clearTown(sim); sim.t = SIM.DAY * 0.35;
  for (const h of sim.crew().slice(n)) sim.world.humans.delete(h.id);
  const bench = sim.benchFor(sim.crew()[0]) || sim.add('bench', 4, 9);
  const people = sim.crew(); for (const h of people) { h.cargo = {}; h.rest = h.hunger = h.thirst = 100; h.mood = 60; h.skill = null; }
  return { sim, bench, people };
}
const stores = (sim, items) => { for (const c of sim.stock.chests()) c.items = {}; for (const [id, n] of Object.entries(items)) sim.stock.put(sim.stock.chests()[0], id, n); };
// everything of a kind, wherever it is
const all = (sim, id) => sim.stock.count(id) + sim.crew().reduce((n, h) => n + (h.cargo[id] || 0), 0) + [...sim.world.droppedItems.values()].reduce((n, d) => n + (d.itemId === id ? d.qty : 0), 0)
  + [...sim.world.structures.values()].reduce((n, s) => n + (s.work ? (s.work.out[id] || 0) + s.work.jobs.reduce((m, j) => m + (j.cost[id] || 0) * (j.count - j.done), 0) : 0), 0);
const give = (sim, h, spec) => { const r = makeJob(sim, h, spec); assert.ok(r.job, r.no); sim.give(h, r.job); return r.job; };
// only these people's jobs run: nobody thinks of something else
const go = (sim, s, until) => { for (let i = 0; i < s * 15; i++) { sim.world.tick(1 / 15); sim.world.events.length = 0; if (until?.()) return i / 15; } return until ? null : s; };

test('their bench recipes take the work of the game, bandages need no bench', () => {
  for (const [id, r] of Object.entries(CRAFT)) if (r.bench) assert.equal(r.time, Object.values(CRAFT_RECIPES).find((q) => q.output.item === r.gives[0]).work, id);
  assert.deepEqual([CRAFT.bullet.time, CRAFT.rifle.time, CRAFT.bandage.time, CRAFT.bandage.bench], [10, 60, 5, undefined]);
  const { sim } = camp(), d = shapeIdea({ name: 'Sharp hook', effect: 'weapon', amount: 20, cost: { metal: 3, wood: 2 } }); sim.adopt(d);
  const t = sim.craftRecipe(d.id).time; assert.ok(t >= 20 && t <= 60, `${t}`);
});

test('material goes from the chest to the bench and comes back as bullets', () => {
  const { sim, bench, people: [h] } = camp(); stores(sim, { metal: 10 });
  give(sim, h, { do: 'craft', what: 'bullet', count: 3 });
  assert.ok(go(sim, 60, () => bench.work) !== null, 'it lies on the bench'); assert.deepEqual([sim.stock.count('metal'), h.cargo], [4, {}]); assert.equal(all(sim, 'metal'), 10);
  assert.ok(go(sim, 90, () => !h.job) !== null);
  assert.deepEqual([sim.stock.count('bullet'), all(sim, 'metal'), bench.work, sim.tallies['made:bullet']], [36, 4, undefined, 36]);
});

test('dropped halfway it keeps its points, and somebody else ends it', () => {
  const { sim, bench, people: [a, b] } = camp(2); stores(sim, { metal: 30, wood: 30, nails: 30 });
  give(sim, a, { do: 'craft', what: 'rifle' }); assert.ok(go(sim, 120, () => bench.work?.jobs[0].points > 20) !== null);
  sim.drop(a); const p = bench.work.jobs[0].points; go(sim, 5); assert.equal(bench.work.jobs[0].points, p);
  give(sim, b, { do: 'finish' }); assert.ok(go(sim, 120, () => !b.job) !== null);
  assert.deepEqual([all(sim, 'rifle'), sim.tallies['made:rifle'], all(sim, 'metal')], [1, 1, 21]);
});

test('skill counts as craftTime says, and two are twice as fast', () => {
  const rate = (n, skill) => { const { sim, bench, people } = camp(n); stores(sim, { metal: 30, wood: 30, nails: 30 }); people[0].skill = skill;
    give(sim, people[0], { do: 'craft', what: 'rifle' }); go(sim, 120, () => bench.work); if (n > 1) give(sim, people[1], { do: 'finish' });
    go(sim, 60, () => sim.world.benchHands.get(bench.id)?.size === n); const p = bench.work.jobs[0].points, each = people.map((h) => 10 / sim.craftTime(h, 1)); go(sim, 10); return [bench.work.jobs[0].points - p, each.reduce((s, x) => s + x, 0)]; };
  for (const [n, skill] of [[1, null], [1, 'crafter'], [2, null]]) { const [got, want] = rate(n, skill); assert.ok(Math.abs(got - want) < want * 0.03, `${n} ${skill}: ${got} for ${want}`); }
});

test('what is urgent goes first, the rifle goes on afterwards', () => {
  const { sim, bench, people: [a, b] } = camp(2); stores(sim, { metal: 30, wood: 30, nails: 30, cloth: 20, plastic: 20, food: 20 });
  give(sim, a, { do: 'craft', what: 'rifle' }); go(sim, 120, () => bench.work?.jobs[0].points > 5); sim.drop(a); const p = bench.work.jobs[0].points;
  give(sim, b, { do: 'craft', what: 'medkit', force: true }); assert.ok(go(sim, 60, () => bench.work.jobs.length === 2) !== null);
  assert.deepEqual(bench.work.jobs.map((j) => j.what), ['medkit', 'rifle']);
  go(sim, 60, () => bench.work.jobs.length === 1); assert.ok(all(sim, 'medkit') === 1 && Math.abs(bench.work.jobs[0].points - p) < 0.2);
});

test('three jobs at most, and the same thing again joins what is there', () => {
  const { sim, bench, people: [a, b] } = camp(2); stores(sim, { metal: 90, wood: 90, nails: 90, cloth: 90, plastic: 90, food: 90, electronics: 90, hide: 9 });
  for (const what of ['rifle', 'pistol', 'bat']) { give(sim, a, { do: 'craft', what }); go(sim, 60, () => (bench.work?.jobs || []).some((j) => j.what === what)); sim.drop(a); }
  assert.match(makeJob(sim, a, { do: 'craft', what: 'knife' }).no, /bench/);
  const order = () => bench.work.jobs.map((q) => q.what).join(); makeJob(sim, b, { do: 'craft', what: 'bat', force: true }); assert.equal(order(), 'rifle,pistol,bat', 'asking changes nothing');
  give(sim, a, { do: 'craft', what: 'bat', force: true }); assert.ok(go(sim, 60, () => order() === 'bat,rifle,pistol') !== null, 'what cannot wait comes to the front'); sim.drop(a);
  const j = give(sim, b, { do: 'craft', what: 'pistol' }); assert.ok(!j.steps.some((s) => s.fetch)); assert.equal(bench.work.jobs.length, 3);
});

test('the bench is torn down: nothing is lost', () => {
  const { sim, bench, people: [a] } = camp(); stores(sim, { metal: 20 });
  give(sim, a, { do: 'craft', what: 'bullet', count: 3 }); go(sim, 90, () => bench.work?.jobs[0].done === 1);
  sim.remove(bench.id); assert.deepEqual([all(sim, 'metal'), all(sim, 'bullet')], [18, 12]); go(sim, 5); assert.equal(a.job, null);
});

test('an invention taken back while it is being made goes, the others stay', () => {
  const { sim, bench, people: [a] } = camp(), d = shapeIdea({ name: 'Sharp hook', effect: 'weapon', amount: 20, cost: { metal: 3, wood: 2 } }); sim.adopt(d); stores(sim, { metal: 30, wood: 30, nails: 30 });
  for (const what of [d.id, 'rifle']) { give(sim, a, { do: 'craft', what }); go(sim, 60, () => bench.work?.jobs.some((j) => j.what === what)); sim.drop(a); }
  sim.revoke(d.slug); assert.deepEqual(bench.work.jobs.map((j) => j.what), ['rifle']); assert.deepEqual([all(sim, 'metal'), all(sim, 'wood')], [30, 30]);
});

test('a save keeps what lies on the bench; one from before goes on with what they carried', () => {
  const { sim, bench, people: [a] } = camp(); stores(sim, { metal: 20, wood: 9, nails: 9 });
  give(sim, a, { do: 'craft', what: 'rifle' }); go(sim, 120, () => bench.work?.jobs[0].points > 5);
  const layout = bareLayout(7), again = new LongSim({ seed: 7, layout, saved: JSON.parse(JSON.stringify(sim.snapshot())) }), s = again.world.structures.get(bench.id);
  assert.equal(s.work.jobs[0].points, bench.work.jobs[0].points);
  const old = JSON.parse(JSON.stringify(sim.snapshot())); for (const x of old.structures) delete x.work; old.people[0].cargo = { metal: 4 };
  const from = new LongSim({ seed: 7, layout: bareLayout(7), saved: old }); assert.equal(from.crew()[0].cargo.metal, 4); from.step(1 / 15);
});

test('the autopilot: unfinished work is worth finishing, one may help, and it is not begun twice', () => {
  const { sim, bench, people: [a, b, c] } = camp(3); stores(sim, { metal: 30, wood: 30, nails: 30 });
  const has = (h, key) => propose(sim, h).find((p) => p.key === key)?.score || 0, before = has(b, 'craft:bullet');
  give(sim, a, { do: 'craft', what: 'bullet', count: 5 }); go(sim, 90, () => bench.work?.jobs[0].points > 1);
  assert.equal(has(b, 'craft:bullet'), Math.max(0, before - 25)); assert.ok(has(b, 'finish') >= 45 && has(b, 'finish') < 66, 'as a helper');
  give(sim, b, { do: 'finish' }); assert.equal(has(c, 'finish'), 0, 'two are enough');
  sim.drop(a); sim.drop(b); assert.ok(has(b, 'finish') >= 72); assert.equal(has(b, 'craft:bullet'), Math.max(0, before - 25), 'it waits there');
});
