// Which board, brick or slab a place belongs to (#81). The shader counts the same way, by the same numbers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PATTERN, pieceAt } from '../client/render/pieces.js';
import { jointAt } from '../client/render/relief.js';

test('a brick is one piece, its neighbour another', () => {
  const a = pieceAt('brick', 0.01, 0.01);
  assert.deepEqual(pieceAt('brick', 0.15, 0.07), a);
  assert.notDeepEqual(pieceAt('brick', 0.18, 0.01), a); assert.notDeepEqual(pieceAt('brick', 0.01, 0.09), a);
});

test('every other row is shifted by half', () => {
  const y = 0.12; // row 1
  assert.notDeepEqual(pieceAt('brick', 1 / 12 - 0.001, y), pieceAt('brick', 1 / 12 + 0.001, y));
  assert.deepEqual(pieceAt('brick', 1 / 12 + 0.001, y), pieceAt('brick', 3 / 12 - 0.001, y));
});

test('past zero it goes on', () => {
  for (const [name, { rows, wide }] of Object.entries(PATTERN)) for (const y of [-2.9, -1.01, -0.03, 0.03, 1.7]) {
    const borders = [];
    for (let i = -300; i < 300; i++) {
      const step = pieceAt(name, (i + 1) / 100 + 0.0003, y)[0] - pieceAt(name, i / 100 + 0.0003, y)[0];
      assert.ok(step === 0 || step === 1, `${name} at ${i / 100}: ${step}`);
      if (step) borders.push(i);
    }
    assert.ok(borders.length >= 8);
    for (let k = 1; k < borders.length; k++) assert.ok(Math.abs((borders[k] - borders[k - 1]) / 100 - wide) <= 0.0101, name);
    let up = 0;
    for (let i = -300; i < 300; i++) { const s = pieceAt(name, 0.4, (i + 1) / 100 + 0.0003)[1] - pieceAt(name, 0.4, i / 100 + 0.0003)[1]; assert.ok(s === 0 || s === 1); up += s; }
    assert.ok(Math.abs(up - rows * 6) <= 1, `${name}: ${up} rows in 6 m`);
  }
});

test('borders of pieces are the joints of the relief', () => {
  let n = 0;
  for (const name of Object.keys(PATTERN)) for (let y = -2.013; y < 2; y += 0.0371) for (let x = -3; x < 3; x += 0.005) {
    if (String(pieceAt(name, x, y)) === String(pieceAt(name, x + 0.005, y))) continue;
    n++; assert.ok(jointAt(name, x * 256, y * 256) < 3, `${name} at ${x} ${y}`);
  }
  assert.ok(n > 1000, `${n}`);
});
