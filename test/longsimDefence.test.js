import test from 'node:test';
import assert from 'node:assert/strict';
import { checkPlan, perimeterOf, squarePlan, describePlan, footprintsOf } from '../server/longsim/defence.js';
import { squareRaw } from './longsimHelpers.js';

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
