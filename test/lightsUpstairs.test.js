// As lights.test.js, for the upper floor of the silo: a file of its own, so that both run at once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { missing, squares } from './lightsHelpers.js';

test('upstairs next to every light one can see the effect of is among the first 6', () => {
  assert.equal(squares(1).length, 339);
  const { withRoom, share } = missing(1, 2);
  assert.ok(share < 0.1, `${share} of the light in view left out`);
  assert.equal(withRoom, 0);
});
