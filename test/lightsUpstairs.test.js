// As lights.test.js, for the upper floor of the silo: a file of its own, so that both run at once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { missing, squares } from './lightsHelpers.js';

test('upstairs one is left out only where more than 6 are in view, and hardly any of the light', () => {
  assert.equal(squares(1).length, 630);
  const { all, withRoom, share } = missing(1);
  assert.ok(share < 0.1, `${share} of the light in view left out`);
  assert.ok(all <= 280, `${all} squares miss one`); // 456 before
  assert.ok(withRoom <= 6, `${withRoom} of them had room`);
});
