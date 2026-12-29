// Concrete and rock, drawn in numbers (#81): the pictures and the height of the rock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drawConcrete, drawRock } from '../client/render/stoneDrawing.js';

const S = 512, concrete = drawConcrete(), rock = drawRock();
const at = (a, x, y) => a[(((y + S) % S) * S + ((x + S) % S)) * 4];
const high = (x, y) => rock.height[((y + S) % S) * S + ((x + S) % S)];
const mean = (f) => { let s = 0; for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) s += f(x, y); return s / S / S; };

test('they are the same every time', () => {
  assert.deepEqual(drawConcrete().rgba, concrete.rgba);
  const again = drawRock();
  assert.deepEqual(again.rgba, rock.rgba); assert.deepEqual(again.height, rock.height);
});

test('they tile', () => {
  for (const [name, f] of [['concrete', (x, y) => at(concrete.rgba, x, y)], ['rock', (x, y) => at(rock.rgba, x, y)], ['height', high]]) {
    const across = (x) => { let s = 0; for (let y = 0; y < S; y++) s += Math.abs(f(x + 1, y) - f(x, y)); return s / S; };
    const down = (y) => { let s = 0; for (let x = 0; x < S; x++) s += Math.abs(f(x, y + 1) - f(x, y)); return s / S; };
    for (const step of [across, down]) {
      let inside = 0; for (let i = 0; i < S - 1; i++) inside += step(i) / (S - 1);
      assert.ok(step(S - 1) <= inside * 1.5, `${name}: ${step(S - 1)} at the seam, ${inside} inside`);
    }
  }
});

test('the grey of before', () => {
  const c = mean((x, y) => at(concrete.rgba, x, y)), r = mean((x, y) => at(rock.rgba, x, y));
  assert.ok(Math.abs(c - 131) <= 4, `concrete ${c}`); assert.ok(Math.abs(r - 109) <= 6, `rock ${r}`);
  for (const { rgba } of [concrete, rock]) for (let i = 3; i < rgba.length; i += 4) if (rgba[i] !== 255) assert.fail(`alpha ${rgba[i]}`);
});

test('no lines across the concrete', () => {
  const rows = Array.from({ length: S }, (_, y) => { let s = 0; for (let x = 0; x < S; x++) s += at(concrete.rgba, x, y); return s / S; });
  for (let y = 0; y < S; y++) {
    let s = 0; for (let k = 1; k <= 10; k++) s += rows[(y + k) % S] + rows[(y - k + S) % S];
    assert.ok(Math.abs(rows[y] - s / 20) < 4, `row ${y}: ${rows[y]} beside ${s / 20}`);
  }
});

test('concrete has holes', () => {
  const m = mean((x, y) => at(concrete.rgba, x, y)), dark = mean((x, y) => (at(concrete.rgba, x, y) < m - 25 ? 1 : 0));
  assert.ok(dark > 0.001 && dark < 0.03, `${dark * 100}%`);
});

test('rock has edges and no steps', () => {
  let lo = Infinity, hi = -Infinity, step = 0;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const h = high(x, y); lo = Math.min(lo, h); hi = Math.max(hi, h);
    step = Math.max(step, Math.abs(h - high(x + 1, y)), Math.abs(h - high(x, y + 1)));
  }
  assert.ok(hi - lo >= 25 && hi - lo <= 60, `${hi - lo} high`); assert.ok(step <= 8, `a step of ${step}`);
});
