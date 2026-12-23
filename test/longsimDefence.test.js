import test from 'node:test';
import assert from 'node:assert/strict';
import { checkPlan, perimeterOf, squarePlan, describePlan, footprintsOf } from '../server/longsim/defence.js';
import { squareRaw, bareLayout, clearTown } from './longsimHelpers.js';
import { insidePoly, polyDist, clipToPlot, edgesOf } from '../shared/poly.js';
import { planOf } from '../server/longsim/politics.js';
import { PEOPLE } from '../shared/longsimDefs.js';
import { LongSim } from '../server/longsim/Sim.js';
import { makeJob } from '../server/longsim/jobs.js';
import { pointInBuilding } from '../shared/worldgen.js';

test('defence: the old square is what it was', () => {
  const p = perimeterOf(squarePlan());
  assert.equal(p.slots.length, 120);
  assert.deepEqual(p.gates.map((g) => g.slot.id).sort(), ['ring:north:0_m15', 'ring:south:0_15']);
  assert.ok(p.front.length > 200 && p.outer.length > 140);
  assert.match(describePlan(squarePlan()), /30 by 30 m, 2 gates/);
});

test('defence: an L-shaped wall, gates snapped onto it, spots in front of a gate dropped', () => {
  const r = checkPlan({ wall: { corners: [[-16, -18], [6, -18], [6, -15], [18, -15], [18, 16], [-16, 16]], gates: [[0, -18.6], [18, 3]] }, traps: { sides: ['north'], rows: 1 }, outer: { distance: 4, sides: 'all' }, gardens: [[13, 0], [13, 5]] });
  assert.ok(r.plan && !r.errors, JSON.stringify(r.errors));
  const p = perimeterOf(r.plan);
  assert.equal(p.gates.length, 2);
  assert.equal(p.Y.garden.length, 1, 'the bed in the gate lane is dropped');
  assert.ok(p.outer.every((s) => !p.gates.some((g) => Math.abs((s.x - g.x) * g.al.x + (s.z - g.z) * g.al.z) <= 1.5 && (s.x - g.x) * g.n.x + (s.z - g.z) * g.n.z > 0)), 'a way out of every gate');
});

test('defence: what cannot be built is refused with a reason', () => {
  for (const [raw, says] of [
    [{ wall: { corners: [[0, 0], [5, 5], [0, 5]] } }, /corners/],
    [{ wall: { corners: [[-8, -8], [8, -8], [8, 8], [-8, 8]], gates: [[0, -8]] } }, /house/],
    [{ wall: { corners: [[-16, -16], [16, -16], [16, 16], [-16, 16]] } }, /gate/],
    [{ wall: { corners: [[-22, -22], [22, -22], [22, 22], [-22, 22]], gates: [[0, -22]] } }, /longer than 140/],
  ]) assert.match(checkPlan(raw).errors.join(' '), says);
  assert.ok(checkPlan({ wall: { corners: [[-15, -15], [15, -15], [15, 15], [-15, 15]], gates: [[0, -15]] } }).cost.wood >= 240); // 120 pieces, 2 wood each at least (BUILD)
});

test('defence: nothing of the yard is planned in front of the house doors', () => {
  const p = perimeterOf(squarePlan());
  for (const l of [p.Y.small, p.Y.beside, p.Y.torch, p.Y.tower, p.Y.garden]) for (const s of l) assert.ok(!(Math.abs(s.x) < 1.8 && Math.abs(s.z) > 5.5 && Math.abs(s.z) < 10.5), `${JSON.stringify(s)} is in the way out of the house`);
});

test('a narrow yard still has strawberry beds: north and south of the house when the sides are too tight', () => {
  const r = checkPlan({ wall: { corners: [[-12, -18], [12, -18], [12, 18], [-12, 18]], gates: [[12, 0]], loopholes: 3 }, traps: { sides: ['all'], rows: 1 }, gardens: [[-11, 0], [11, 0]], order: ['gardens', 'wall'] });
  assert.ok(r.plan, r.errors?.join('; '));
  const g = perimeterOf(r.plan).Y.garden;
  assert.ok(g.length >= 4, `${g.length} beds`);
  for (const b of g) assert.ok(Math.abs(b.x) - 1.5 > 1.8 || Math.abs(b.z) < 6, `bed at ${b.x},${b.z} in the way out of a door`);
});

// ---- walls per side or none ----
test('defence: a wall on two sides only — slots on those runs, no gate needed, traps and barricades all round', () => {
  const r = checkPlan({ ...squareRaw(15, []), wall: { corners: squareRaw().wall.corners, sides: ['north', 'east'], gates: [] } });
  assert.ok(r.plan, r.errors?.join());
  const p = perimeterOf(r.plan);
  assert.deepEqual([...new Set(p.slots.map((s) => s.side))].sort(), ['east', 'north']);
  assert.equal(p.gates.length, 0);
  assert.ok(new Set(p.front.map((s) => s.side)).size === 4 && new Set(p.outer.map((s) => s.side)).size === 4);
});
test('defence: no wall at all is a plan; without corners the outline goes round the footprints', () => {
  const r = checkPlan({ wall: { sides: [] }, traps: { sides: [] }, outer: null });
  assert.ok(r.plan, r.errors?.join());
  assert.equal(perimeterOf(r.plan).slots.length, 0);
  for (const f of footprintsOf()) for (const [x, z] of [[f.x0, f.z0], [f.x1, f.z1]]) assert.ok(perimeterOf(r.plan).inside(x, z));
  assert.match(describePlan(r.plan), /no wall/);
});
test('defence: a closed wall still needs a gate; a gate on an unwalled run is dropped with a note', () => {
  assert.match(checkPlan({ ...squareRaw(15, []), wall: { ...squareRaw().wall, gates: [] } }).errors.join(), /gate/);
  const r = checkPlan({ ...squareRaw(), wall: { ...squareRaw().wall, sides: ['north'] } }); // gates north and south
  assert.deepEqual(r.plan.wall.gates, [[0, -15]]);
  assert.ok(r.notes.some((n) => /no wall/.test(n)));
});
test('defence: an old plan without sides is a closed wall; MAX_WALL counts walled runs only', () => {
  assert.equal(perimeterOf(squarePlan()).slots.length, 120);
  const big = { ...squareRaw(21), wall: { ...squareRaw(21).wall } }; // 168 m round
  assert.match(checkPlan(big).errors.join(), /longer than 140/);
  assert.ok(checkPlan({ ...big, wall: { ...big.wall, sides: ['north', 'south'] } }).plan, 'two sides of 42 m');
});
test('defence: a ring of barricades never seals them in: a way open in the middle of a gateless side', () => {
  const p = perimeterOf(checkPlan({ ...squareRaw(15, [[0, -15]]), wall: { ...squareRaw(15, [[0, -15]]).wall, sides: ['north'] } }).plan);
  for (const side of ['east', 'south', 'west']) assert.ok(!p.outer.some((s) => s.side === side && Math.abs(s.i) < 1.5), side);
});
test('defence: every footprint must lie inside the outline', () => {
  assert.match(checkPlan({ ...squareRaw(10) }).errors.join(), /inside/);
});
test('defence: an outline drawn right on the line the prompt names (x ±11, z ±14) is inside enough (real models do that)', () => {
  const r = checkPlan({ wall: { corners: [[-11, -14], [-11, 14], [11, 14], [11, -14]], sides: ['north', 'west'], gates: [[0, -14]], loopholes: 6 }, traps: { sides: ['south', 'east'], rows: 1 }, outer: null });
  assert.ok(r.plan, r.errors?.join());
  assert.match(checkPlan({ ...squareRaw(10) }).errors.join(), /inside/, 'smaller still is refused');
});

// ---- a plot of any shape ----
const TEE = { garden: 'south', centre: [0, 12], plot: [[-11, -12], [11, -12], [11, 8], [24, 8], [24, 38], [-20, 38], [-20, 8], [-11, 8]] };
const TEE_N = { garden: 'north', centre: [0, -12], plot: TEE.plot.map(([x, z]) => [x, -z]).reverse() };
const within = (plot, x, z) => insidePoly(plot, x, z) || polyDist(plot, x, z) < 0.01;
test('defence: what is trimmed to a plot stays in it, has no short runs and goes round the home', () => {
  assert.deepEqual(clipToPlot(TEE.plot, [[-18, -10], [18, -10], [18, 9], [-18, 9]]), [[-11, -10], [11, -10], [11, 9], [-11, 9]], 'a shoulder of one metre is cut back');
  assert.equal(clipToPlot(TEE.plot, [[12, 10], [20, 10], [20, 20], [12, 20]]), null, 'not round the home');
  const r = clipToPlot(TEE.plot, [[-40, -40], [40, -40], [40, 60], [-40, 60]]);
  assert.ok(r.every(([x, z]) => within(TEE.plot, x, z)) && edgesOf(r).every(([a, b]) => Math.hypot(a[0] - b[0], a[1] - b[1]) >= 3));
});
test('defence: a rectangle through the neighbours is trimmed to the plot, with a note', () => {
  const r = checkPlan({ wall: { corners: [[-18, -10], [18, -10], [18, 20], [-18, 20]], gates: [[18, 0], [0, 20]] }, traps: { sides: [] }, outer: null }, { yard: TEE });
  assert.ok(r.plan, r.errors?.join());
  assert.ok(r.notes.some((n) => /neighbours/.test(n)));
  for (const [x, z] of r.plan.wall.corners) assert.ok(within(TEE.plot, x, z), `${x},${z}`);
  assert.equal(r.plan.wall.gates.length, 2, 'the gate east moved onto the trimmed wall');
});
test('defence: an outline that leaves the house out is refused, with the corners of the plot', () => {
  assert.match(checkPlan({ wall: { corners: [[-18, 10], [18, 10], [18, 30], [-18, 30]], gates: [[0, 30]] } }, { yard: TEE }).errors.join(), /house.*\[24,38\]/);
});
test('defence: every character draws a plan that fits a plot, garden south or north', () => {
  for (const yard of [TEE, TEE_N]) for (const [name, role] of PEOPLE) for (const people of [2, 4, 9]) {
    const plan = planOf({ name, role }, { seed: 3, crew: () => Array(people).fill({}), plans: { yard } });
    assert.ok(plan, `${name} ${yard.garden} ${people}`);
    assert.equal(plan.garden, yard.garden);
    assert.ok(perimeterOf(plan).Y.garden.length >= 2, `${name} ${yard.garden} ${people}: beds`);
  }
});
test('sides count from the middle of the yard', () => {
  const sim = new LongSim({ seed: 7, layout: bareLayout(7, TEE) });
  assert.equal(sim.plans.sideAt(20, 14), 'east'); // from the house this was the south
});
test('traps and barricades never stand in a house or a car: for every founding plan', () => {
  for (const seed of [1, 2, 3]) {
    const { plans: P, world: w } = new LongSim({ seed });
    for (const s of [...P.front, ...P.outer]) assert.ok(!Object.values(w.buildings).some((b) => pointInBuilding(b, s.x, s.z)) && !w.carAt(s.x, s.z), `${seed} ${s.id}`);
  }
});
for (const yard of [TEE, TEE_N]) test(`all four rooms get built, the back ones after the front ones (garden ${yard.garden})`, () => {
  const sim = new LongSim({ seed: 7, layout: bareLayout(7, yard) }); clearTown(sim);
  const s = yard.garden === 'south' ? 1 : -1;
  sim.setPlan(checkPlan({ wall: { corners: [[-14, -10], [14, -10], [14, 22], [-14, 22]].map(([x, z]) => [x, z * s]), sides: [] }, traps: { sides: [] }, outer: null }, { yard }).plan, 'test', 'voted');
  for (const [id, n] of [['wood', 400], ['nails', 200]]) sim.stock.put(sim.stock.chests()[0], id, n);
  const h = sim.crew()[1], first = [];
  for (const o of sim.crew()) if (o !== h) sim.world.humans.delete(o.id);
  assert.match(makeJob(sim, h, { do: 'annex', where: `far${yard.garden}west` }).no || '', /first/);
  for (let i = 0; i < 60; i++) {
    const r = makeJob(sim, h, { do: 'annex' });
    if (r.no) break;
    Object.assign(h, { hunger: 100, thirst: 100, rest: 100 });
    sim.give(h, r.job); for (let t = 0; t < 100 * 15 && h.job; t++) { sim.step(1 / 15); sim.world.events.length = 0; }
    for (const k of Object.keys(sim.plans.annexes)) if (sim.plans.annexDone(k) && !first.includes(k)) first.push(k);
  }
  assert.deepEqual(Object.keys(sim.plans.rooms()).sort(), ['bathroom', 'bedroom', 'hall', 'kitchen', 'living', ...['east', 'west'].flatMap((e) => [`${yard.garden}${e}`, `far${yard.garden}${e}`])].sort());
  for (const e of ['east', 'west']) assert.ok(first.indexOf(`${yard.garden}${e}`) < first.indexOf(`far${yard.garden}${e}`), first.join());
});
test('a back room that does not fit inside the outline is refused', () => {
  const sim = new LongSim({ seed: 7, layout: bareLayout(7, TEE) }); clearTown(sim);
  sim.setPlan(checkPlan({ wall: { corners: [[-11, -10], [11, -10], [11, 15], [-11, 15]], sides: [] }, traps: { sides: [] }, outer: null }, { yard: TEE }).plan, 'test', 'voted');
  sim.plans.annexDone = (k) => k === 'southwest'; // as if the first room stood
  assert.match(makeJob(sim, sim.crew()[1], { do: 'annex', where: 'farsouthwest' }).no || '', /no room for it inside/);
});

// ---- what the models are told about the place ----
import { defenceSystem, LEADER_SYSTEM, MEMBER_SYSTEM, FIRE_SYSTEM, readJson } from '../server/longsim/prompts.js';
import { aroundText } from '../server/longsim/minds.js';
test('the defence prompt describes this village: the plot, the lane, the neighbours, what still stands in the gardens', () => {
  const seen = new Set();
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const sim = new LongSim({ seed }), yard = sim.plans.yard, text = `${defenceSystem(yard)}\n${aroundText(sim)}`, lane = yard.garden === 'south' ? 'north' : 'south';
    seen.add(yard.garden);
    assert.ok(text.includes(JSON.stringify(yard.plot)), 'the corners of the plot');
    assert.ok(text.includes(`the lane is on the ${lane} side`) && text.includes(`the gardens are on the ${yard.garden} side`), text);
    for (const b of Object.values(sim.world.buildings).filter((x) => x.area === 'next')) assert.ok(text.includes(`x ${b.pos.x - b.size.w / 2} to ${b.pos.x + b.size.w / 2}, z ${b.pos.z - b.size.d / 2} to ${b.pos.z + b.size.d / 2}`), b.name);
    const n = (t) => [...sim.world.structures.values()].filter((s) => s.clear && s.type === t).length;
    assert.ok(text.includes(`${n('hedge')} metres of hedge`) && new RegExp(`${n('oldshed')} old shed`).test(text));
    assert.doesNotMatch(text, /begins at 28|28 m from|ring road|AREA|undefined|NaN/);
    const example = readJson(/EXAMPLE[^{]*(\{.*\})/.exec(defenceSystem(yard))[1]), r = checkPlan(example, { yard });
    assert.ok(r.plan, r.errors?.join());
    assert.ok(!r.notes.some((q) => /gate/.test(q)), r.notes.join());
  }
  assert.equal(seen.size, 2, 'both ways round');
  for (const s of [LEADER_SYSTEM, MEMBER_SYSTEM, FIRE_SYSTEM]) assert.match(s, /village|common/);
  assert.match(LEADER_SYSTEM, /church/); assert.match(LEADER_SYSTEM, /forest|lake/);
});
test('a line about old hedges once they are gone', () => {
  const sim = new LongSim({ seed: 3 });
  for (const s of [...sim.world.structures.values()]) if (s.clear) sim.remove(s.id);
  assert.match(aroundText(sim), /gardens have been cleared/);
});
