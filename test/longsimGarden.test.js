import test from 'node:test';
import assert from 'node:assert/strict';
import { LongSim } from '../server/longsim/Sim.js';
import { makeJob } from '../server/longsim/jobs.js';
import { propose, pickJob } from '../server/longsim/autopilot.js';
import { checkPlan } from '../server/longsim/defence.js';
import { spawnZombie } from '../server/Zombie.js';
import { SIM } from '../shared/longsimDefs.js';
import { findHumanPath } from '../server/path.js';
import { planOf } from '../server/longsim/politics.js';
import { bareLayout, clearTown, closeRing } from './longsimHelpers.js';

const BIG = { garden: 'south', centre: [0, 10], plot: [[-22, -14], [22, -14], [22, 34], [-22, 34]] };
const hedge = (x, z, i) => ({ type: 'hedge', x, z, rot: 0, id: `garden:hedge:${i}` });
// open ground with the given things in the gardens, one builder with all the material
function garden(fixtures, trees = [], corners = [[-14, -10], [14, -10], [14, 22], [-14, 22]]) {
  const sim = new LongSim({ seed: 7, layout: { ...bareLayout(7, BIG), fixtures, trees: trees.map((t, i) => ({ id: `t${i}`, scale: 0.6, look: 'fruit', ...t })) } }); clearTown(sim);
  sim.setPlan(checkPlan({ wall: { corners, gates: [[0, -10]] }, traps: { sides: [] }, outer: null }, { yard: BIG }).plan, 'test', 'voted');
  const c = sim.stock.chests()[0]; for (const [id, n] of [['wood', 200], ['nails', 60], ['cloth', 20]]) sim.stock.put(c, id, n);
  const h = sim.crew()[1]; for (const o of sim.crew()) if (o !== h) sim.world.humans.delete(o.id);
  sim._nextJob = () => {};
  return { sim, h };
}
function work(sim, h, spec, limit = 150) {
  const r = makeJob(sim, h, spec);
  assert.ok(r.job, r.no);
  sim.give(h, r.job);
  for (let t = 0; h.job && t < limit; t += 1 / 15) { Object.assign(h, { hunger: 90, thirst: 90, rest: 90 }); sim.step(1 / 15); sim.world.events.length = 0; }
  assert.ok(!h.job, `not finished: ${h.job?.label}, at ${h.x.toFixed(0)},${h.z.toFixed(0)}`);
  assert.deepEqual(Object.keys(sim.tallies).filter((k) => k.startsWith('failed:')), []);
  return r.job;
}

test('a wall planned through a hedge gets built, the hedge on it is gone and its wood used', () => {
  const { sim, h } = garden([17, 18, 19, 20, 21, 22, 23, 24].map((z, i) => hedge(3, z, i)));
  let first = null;
  for (const s of sim.plans.slots) if (!(s.side === 'south' && Math.abs(s.x - 3) < 2.5)) sim.add(s.kind, s.x, s.z, { id: s.id, rot: s.rot });
  while (sim.plans.openSlots('south').length) first ??= work(sim, h, { do: 'build', what: sim.plans.openSlots('south')[0].kind, where: 'south', count: 5 }), sim.plans.openSlots('south').length && work(sim, h, { do: 'build', what: 'palisade', where: 'south', count: 5 });
  assert.ok(!sim.world.structures.has('garden:hedge:5'), 'the piece on the wall line');
  assert.ok(sim.world.structures.has('garden:hedge:0'), 'one not in the way stays');
  assert.ok(sim.tallies['cleared:hedge'] >= 1);
});
test('a bed planned on an old shed, a tree on a slot: cleared and felled first', () => {
  const { sim, h } = garden([{ type: 'oldshed', x: -11, z: 0, rot: 0, id: 'garden:shed:0' }], [{ x: 14, z: 5 }], [[-16, -10], [14, -10], [14, 22], [-16, 22]]);
  sim.plans.Y.garden = [{ x: -11, z: 0, rot: 0 }];
  work(sim, h, { do: 'build', what: 'garden' });
  assert.ok(!sim.world.structures.has('garden:shed:0') && sim.gardens().some((g) => g.x === -11 && g.z === 0));
  for (const s of sim.plans.slots) if (s.id !== 'ring:east:14_5') sim.add(s.kind, s.x, s.z, { id: s.id, rot: s.rot });
  work(sim, h, { do: 'build', what: sim.plans.openSlots('east')[0].kind, where: 'east' });
  assert.ok(sim.world.destroyedTrees.has('t0') && sim.plans.closed());
});
test('a room on a hedge gets built', () => {
  const { sim, h } = garden([8, 9, 10, 11, 12].map((z, i) => hedge(-5, z, i)), [{ x: -5, z: 14 }]);
  for (let i = 0; i < 20 && !(sim.plans.annexDone('southwest') && sim.plans.annexDone('farsouthwest')); i++) work(sim, h, { do: 'annex', where: sim.plans.annexDone('southwest') ? 'farsouthwest' : 'southwest' });
  assert.ok(sim.plans.annexDone('southwest') && sim.plans.annexDone('farsouthwest'));
});
test('the job itself: four pieces side by side, a shed gives more', () => {
  const { sim, h } = garden([...[12, 13, 14, 15, 16, 17].map((z, i) => hedge(6, z, i)), { type: 'oldshed', x: -8, z: 16, rot: 0, id: 'garden:shed:0' }]);
  const wood = sim.stock.count('wood');
  work(sim, h, { do: 'clear the garden', what: 'hedge' });
  assert.equal([...sim.world.structures.values()].filter((s) => s.type === 'hedge').length, 2);
  assert.equal(sim.stock.count('wood'), wood + 4);
  work(sim, h, { do: 'cut the hedge', what: 'shed' });
  assert.equal(sim.stock.count('wood'), wood + 10);
  work(sim, h, { do: 'demolish', what: 'hedge' });
  assert.ok(makeJob(sim, h, { do: 'clear' }).no, 'nothing left');
});
test('cleared pieces are still gone after a restart, and the plan still works', () => {
  const sim = new LongSim({ seed: 5 }), all = () => [...sim.world.structures.values()].filter((s) => s.clear);
  assert.ok(all().length > 15);
  const gone = all().slice(0, 5).map((s) => s.id);
  for (const id of gone) sim.remove(id);
  const again = new LongSim({ saved: JSON.parse(JSON.stringify(sim.snapshot())) });
  for (const id of gone) assert.ok(!again.world.structures.has(id), id);
  assert.equal([...again.world.structures.values()].filter((s) => s.clear).length, all().length);
  assert.deepEqual(again.plans.plan.wall.corners, sim.plans.plan.wall.corners);
});
test('short of wood they clear the garden before they go to the forest', () => {
  const sim = new LongSim({ seed: 5 }); clearTown(sim); sim.t = (0.35 - SIM.START) * SIM.DAY;
  for (const c of sim.stock.chests()) delete c.items.wood;
  const l = propose(sim, sim.crew()[1]), at = (k) => l.findIndex((o) => o.spec.do === k);
  assert.ok(at('clear') >= 0 && at('clear') < at('chop'), l.map((o) => `${o.key} ${o.score.toFixed(0)}`).join(', '));
  assert.ok(pickJob(sim, sim.crew()[1]));
});
test('a hedge is looked over and chewed through', () => {
  const { sim } = garden([]), w = sim.world, y = w.surfaceY(0, 18);
  for (let x = -21; x <= 21; x++) w.structures.set(`hh${x}`, { id: `hh${x}`, type: 'hedge', x, z: 24, rot: 0, hp: 60, maxHp: 60, town: true, clear: true });
  assert.ok(!w.losBlocked(0, y + 1.5, 20, 0, y + 1.5, 28));
  assert.ok(w.isSolid(0, 24));
  // a pen of hedges round it: the only way out is through one
  const pen = []; for (let k = -2; k <= 2; k++) for (const [x, z] of [[k, 26], [k, 30], [-2, 28 + k], [2, 28 + k]]) pen.push([x, z]);
  for (const [x, z] of pen) w.structures.set(`pen${x},${z}`, { id: `pen${x},${z}`, type: 'hedge', x, z, rot: 0, hp: 60, maxHp: 60, town: true, clear: true });
  const h = sim.crew()[0], z = spawnZombie(w, null, 0.25, 28.25); Object.assign(z, { relentless: true, zside: 'south' });
  let t = 0;
  for (; t < 150 && z.z > 8; t += 1 / 15) { Object.assign(h, { x: 0.25, z: 0.25, hp: 100, god: true }); w.tick(1 / 15); w.events.length = 0; }
  assert.ok(z.z <= 8, `still at ${z.x.toFixed(1)},${z.z.toFixed(1)}`);
});
test('hedges and sheds are nobody\'s loss and nobody mends them', () => {
  const sim = new LongSim({ seed: 5 }); clearTown(sim);
  for (const s of sim.world.structures.values()) if (s.clear) s.hp = 5;
  assert.match(makeJob(sim, sim.crew()[0], { do: 'repair' }).no || '', /nothing is damaged/);
  const one = [...sim.world.structures.values()].find((s) => s.clear); sim.world.structures.delete(one.id);
  sim._damage(); for (const n of sim._lossNotes.values()) n.t = -99; sim._damage();
  assert.ok(!sim.rows.some((r) => /hedge|shed/.test(r.text)), sim.rows.at(-1).text);
});
test('a hedge stops nobody\'s bullet, and is no reason not to shoot', () => {
  const { sim, h } = garden([]), w = sim.world, y = w.surfaceY(0, 18);
  for (const z of [16, 23]) w.structures.set(`hg${z}`, { id: `hg${z}`, type: 'hedge', x: 0, z, rot: 0, hp: 60, maxHp: 60, town: true, clear: true });
  Object.assign(h, { x: 0, z: 14, y });
  assert.equal(sim.shotBlocked(h, { x: 0, z: 24, y }, 10), false);
  assert.ok(!w.solidPointAt(0, y + 0.6, 16) && w.isSolid(0, 16));
});
test('the middle of a side is where it is open, not beside the neighbour\'s house: posts and attackers meet there', () => {
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const sim = new LongSim({ seed }), P = sim.plans, next = Object.values(sim.world.buildings).filter((b) => b.area === 'next');
    for (const side of ['east', 'west']) {
      const a = P.sideAnchor(side), out = { x: a.x + a.n.x * 3, z: a.z + a.n.z * 3 };
      assert.ok(P.inside(a.x - a.n.x * 0.5, a.z - a.n.z * 0.5) && !P.inside(out.x, out.z), `${seed} ${side} on the wall`);
      assert.ok(!next.some((b) => Math.abs(out.x - b.pos.x) < b.size.w / 2 + 0.5 && Math.abs(out.z - b.pos.z) < b.size.d / 2 + 0.5), `${seed} ${side} at ${a.x},${a.z}`);
    }
  }
});
test('no hedge seals a corner of the yard off: along the inside of the wall there is always a way', () => {
  // a hedge from wall to wall, across the whole yard behind the house
  const { sim, h } = garden(Array.from({ length: 27 }, (_, i) => hedge(i - 13, 18, i)));
  for (const s of sim.plans.slots) if (!(s.side === 'east' && Math.abs(s.z - 18) < 1.5)) { for (const b of sim.plans.blockersOf(s)) sim.remove(b.id); sim.add(s.kind, s.x, s.z, { id: s.id, rot: s.rot }); }
  while (sim.plans.openSlots('east').length) work(sim, h, { do: 'build', what: sim.plans.openSlots('east')[0].kind, where: 'east', count: 5 });
  assert.ok(sim.plans.closed());
  const r = findHumanPath(sim.world, { x: 0.25, y: 3.5, z: 9.75 }, 0.25, 20.75);
  assert.ok(r.done, 'from the house to the back of the yard');
  assert.ok([...sim.world.structures.values()].filter((s) => s.type === 'hedge').length > 15, 'the rest of it still stands');
});
test('beds, rooms and wall all built: every bed can be tended from somewhere one gets to', () => {
  const bad = [];
  for (const seed of [1, 5, 9, 13]) for (const k of [0, 1, 2]) {
    const sim = new LongSim({ seed }); clearTown(sim); sim.setPlan(planOf(sim.crew()[k], sim, true), 'test', 'voted'); closeRing(sim);
    for (let i = 0; i < 8; i++) { const p = sim.plans.place('garden', null, sim); if (!p) break; for (const b of sim.plans.blockersOf(p, 1.5)) if (b.scale) sim.world.destroyedTrees.add(b.id); else sim.remove(b.id); sim.add('garden', p.x, p.z, { sown: false }); sim.plans.forget(); }
    for (const a of Object.keys(sim.plans.annexes)) if (sim.plans.annexFits(a) && !sim.plans.annexBlockers(a).length) for (const s of sim.plans.annexWalls(a)) sim.add('partition', s.x, s.z, { id: s.id, rot: s.rot });
    sim.stock.put(sim.stock.chests()[0], 'seed', 20); sim.world.time += 6;
    const h = sim.crew()[0], from = { x: 0.25, y: 3.5, z: 0.25 }; Object.assign(h, from);
    for (const g of sim.gardens()) {
      const r = makeJob(sim, h, { do: 'plant' }), go = r.job?.steps.find((s) => s.go)?.go;
      assert.ok(go, r.no);
      if (!findHumanPath(sim.world, from, ...go).done) bad.push(`${seed}/${k} bed ${g.x},${g.z} from ${go}`);
      g.sown = true;
    }
  }
  assert.deepEqual(bad, []);
});
test('somebody else is at the last boards of a back room: nothing to do there, and nothing breaks', () => {
  const { sim, h } = garden([]), P = sim.plans, other = sim.newPerson({ name: 'Greta', role: 'guard', trait: 'x', x: 0, z: 0 });
  for (const s of P.annexWalls('southwest')) sim.add('partition', s.x, s.z, { id: s.id, rot: s.rot });
  for (const c of P.doorCells('southwest')) sim.world.destroyed.add(c);
  const back = P.annexWalls('farsouthwest'); for (const s of back.slice(2)) sim.add('partition', s.x, s.z, { id: s.id, rot: s.rot });
  other.job = { do: 'annex', claims: back.slice(0, 2).map((s) => s.id), needs: {}, steps: [] };
  assert.ok(P.annexDone('southwest') && !P.annexDone('farsouthwest'));
  assert.match(makeJob(sim, h, { do: 'annex', where: 'farsouthwest' }).no || '', /at it already/);
  assert.doesNotThrow(() => makeJob(sim, h, { do: 'annex' }));
});
