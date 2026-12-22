import test from 'node:test';
import assert from 'node:assert/strict';
import { checkPlan, perimeterOf, squarePlan, describePlan } from '../server/longsim/defence.js';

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
