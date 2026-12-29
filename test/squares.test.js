// The order of one's own things in the grid (#80): for the picture only, never an amount.
import test from 'node:test';
import assert from 'node:assert/strict';
import { arrange, moveTo } from '../shared/squares.js';
import { makeRng } from '../shared/worldgen.js';

const at = (list) => Object.fromEntries(list.flatMap((id, i) => (id ? [[id, i]] : [])));

test('without an order things lie as they did before', () => {
  for (const old of [undefined, null, 'x', {}, [7, {}, 'gone']]) {
    const l = arrange(old, { wood: 5, nails: 2, glass: 0 });
    assert.equal(l.length, 40); assert.deepEqual(at(l), { wood: 0, nails: 1 });
  }
  assert.deepEqual(at(arrange([], undefined)), {});
});

test('a find takes the first gap, nothing else moves, what is gone frees its square', () => {
  const l = arrange([null, 'wood', null, 'nails', 'wood'], { nails: 1, wood: 1, cloth: 1 });
  assert.deepEqual(at(l), { cloth: 0, wood: 1, nails: 3 });
  assert.deepEqual(at(arrange(l, { nails: 1, cloth: 1 })), { cloth: 0, nails: 3 });
});

test('move and swap', () => {
  const l = arrange([], { wood: 1, nails: 1 });
  assert.ok(moveTo(l, 'wood', 39)); assert.deepEqual(at(l), { nails: 1, wood: 39 });
  assert.ok(moveTo(l, 'wood', 1)); assert.deepEqual(at(l), { wood: 1, nails: 39 });
  for (const i of [-1, 1.5, '3', 1e9, NaN, undefined, 40]) assert.equal(moveTo(l, 'wood', i), false);
  for (const id of ['gone', null, undefined]) assert.equal(moveTo(l, id, 1), false);
  assert.deepEqual(at(l), { wood: 1, nails: 39 });
});

test('41 kinds make a sixth row, which goes again', () => {
  const inv = Object.fromEntries(Array.from({ length: 41 }, (_, i) => [`k${i}`, 1])), l = arrange([], inv);
  assert.equal(l.length, 48); delete inv.k40; assert.equal(arrange(l, inv).length, 40);
});

test('500 finds, losses and moves: each kind has one square and keeps it', () => {
  const rng = makeRng(80), pick = (n) => Math.floor(rng() * n), inv = {};
  let l = arrange([], inv);
  for (let i = 0; i < 500; i++) {
    const id = `k${pick(50)}`, what = pick(3);
    if (what === 0) inv[id] = 1 + pick(9);
    else if (what === 1) delete inv[id];
    else moveTo(l, id, pick(l.length));
    const before = at(l), amounts = { ...inv };
    l = arrange(l, inv);
    const after = at(l);
    assert.deepEqual(inv, amounts);
    assert.deepEqual(l.filter(Boolean).sort(), Object.keys(inv).sort());
    for (const k of Object.keys(before)) if (inv[k]) assert.equal(after[k], before[k]);
  }
});
