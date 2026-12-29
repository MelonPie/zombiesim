// The relief of the blocks (#81), worked out from their pictures: slopes in red and green, the joints in blue.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RELIEF, WOOD_JOINTS, jointAt, reliefOf } from '../client/render/relief.js';

const S = 512;
const picture = (f) => { const a = new Uint8ClampedArray(S * S * 4).fill(255); for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) a.fill(f(x, y), (y * S + x) * 4, (y * S + x) * 4 + 3); return a; };
const grey = picture(() => 120), at = (a, x, y, c) => a[(((y + S) % S) * S + ((x + S) % S)) * 4 + c];
const steepest = (a) => { let m = 0; for (let i = 0; i < a.length; i += 4) m = Math.max(m, Math.abs(a[i] - 128), Math.abs(a[i + 1] - 128)); return m; };

test('the five that are hard', () => assert.deepEqual(RELIEF, ['wood', 'brick', 'paving', 'concrete', 'rock']));

test('a flat picture has no slope', () => {
  const a = reliefOf('concrete', grey);
  for (let i = 0; i < a.length; i += 4) if (a[i] !== 128 || a[i + 1] !== 128 || a[i + 2] !== 255 || a[i + 3] !== 255) assert.fail(`${a.slice(i, i + 4)}`);
});

test('the joints of the bricks', () => {
  assert.ok(jointAt('brick', 0, 5) < 1); assert.ok(jointAt('brick', 21.33, 5) > 4); assert.ok(jointAt('brick', 21.33, 10.6) > 9);
  assert.ok(jointAt('brick', 21.33, 26) < 1);
  assert.ok(jointAt('paving', 0, 20) < 1); assert.ok(jointAt('paving', 51.2, 25) > 9); assert.ok(jointAt('paving', 51.2, 70) < 1);
  for (const k of ['concrete', 'rock']) assert.equal(jointAt(k, 0, 0), Infinity);
});

test('the boards of the photo', () => {
  WOOD_JOINTS.forEach((x, r) => { for (const k of [0, 1, 2]) assert.ok(jointAt('wood', x + (k * S) / 3, ((r + 0.5) * S) / 14) < 1, `row ${r}, board ${k}`); });
});

test('light mortar lies deep all the same', () => {
  const a = reliefOf('brick', picture((x, y) => (jointAt('brick', x + 0.5, y + 0.5) < 1.2 ? 160 : 80)));
  const y = 64, x = 11; // a joint between two rows, away from the upright ones (512 / 24 * 3)
  assert.ok(at(a, x, y, 2) < 60, `blue ${at(a, x, y, 2)}`);
  assert.ok(at(a, x, y - 3, 1) < 128 && at(a, x, y + 3, 1) > 128, `${at(a, x, y - 3, 1)} ${at(a, x, y + 3, 1)}`);
});

test('wood is shallower than brick', () => {
  const wood = steepest(reliefOf('wood', grey)), brick = steepest(reliefOf('brick', grey));
  assert.ok(wood > 0 && wood < brick / 2, `${wood} ${brick}`);
});

test('rock goes by its height', () => {
  const up = Float32Array.from({ length: S * S }, (_, i) => i % S);
  for (const p of [grey, picture((x, y) => (x * 7 + y * 13) % 256)]) {
    const a = reliefOf('rock', p, up);
    for (const x of [20, 200, 480]) { assert.ok(at(a, x, 100, 0) > 170); assert.equal(at(a, x, 100, 1), 128); }
  }
});

test('it tiles', () => {
  const noise = (x, y) => (((x + S) % S) * 73 + ((y + S) % S) * 151 + ((((x + S) % S) * ((y + S) % S)) % 97)) % 256;
  const height = (o) => Float32Array.from({ length: S * S }, (_, i) => noise((i % S) + o, Math.floor(i / S) + o) / 60);
  const a = reliefOf('rock', grey, height(0)), b = reliefOf('rock', grey, height(100));
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) for (const c of [0, 1, 2]) if (Math.abs(at(b, x, y, c) - at(a, x + 100, y + 100, c)) > 1) assert.fail(`${x} ${y}`);
});
