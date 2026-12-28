// What the order wheel offers and says somebody is doing (client/ui/wheel.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { optionsFor, doingOf, activeOn } from '../client/ui/wheel.js';

const crew = (more = {}) => ({ faction: true, mind: 'idle', ...more });

test('the slices', () => {
  const plain = ['follow', 'stay', 'patrol', 'loot', 'guard', 'bag'];
  assert.deepEqual(optionsFor(crew(), true).map((o) => o.id), [...plain, 'base'], 'last, so the number keys of the others stay');
  assert.deepEqual(optionsFor(crew(), true).at(-1), { id: 'base', label: 'Work at the base', icon: '🔨' });
  assert.deepEqual(optionsFor(crew(), false).map((o) => o.id), plain);
  assert.deepEqual(optionsFor({ wandering: true }, true).map((o) => o.id), ['join']);
});
test('which slice is lit', () => {
  const lit = (d) => optionsFor(d, true).filter((o) => activeOn(o.id, d)).map((o) => o.id);
  assert.deepEqual(lit(crew({ base: 's1' })), ['base']); assert.deepEqual(lit(crew({ base: 's1', order: 'follow' })), ['follow']);
  assert.deepEqual(lit(crew({ base: 's1', tower: 't' })), [], 'picking it takes them off the tower');
  assert.deepEqual(lit(crew({ stationed: 'b' })), ['guard']); assert.deepEqual(lit(crew()), []);
});
test('what somebody is doing', () => {
  const says = {
    following: { base: 's', order: 'follow', mind: 'follow' }, 'at the base': { base: 's' }, 'on the way home': { base: 's', mind: 'home' }, 'in bed': { base: 's', mind: 'bed' },
    'working at the bench': { base: 's', mind: 'bench' }, fighting: { base: 's', mind: 'fight' }, 'manning a tower': { base: 's', tower: 't', mind: 'tower' },
    repairing: { base: 's', mind: 'mend' }, 'tending the garden': { base: 's', mind: 'garden' },
    'no orders': {}, 'guarding a building': { stationed: 'b', mind: 'guard' }, 'holding here': { order: 'stay', mind: 'fight' },
  };
  for (const [text, d] of Object.entries(says)) assert.equal(doingOf(crew(d)), text, JSON.stringify(d));
  assert.equal(doingOf(crew({ mind: 'bench' })), 'working at the bench'); assert.equal(doingOf(crew({ mind: 'fight' })), 'no orders', 'as before');
  assert.equal(doingOf({ wandering: true }), 'a stranger');
});
