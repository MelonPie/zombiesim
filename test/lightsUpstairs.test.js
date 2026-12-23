// As lights.test.js, for the upper floor of the silo: a file of its own, so that both run at once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { missing, squares } from './lightsHelpers.js';

test('upstairs only where more than 8 are in view', () => {
  assert.equal(squares(1).length, 630);
  const { all, withRoom } = missing(1);
  assert.ok(all <= 95, `${all} squares miss one`); // 456 before
  assert.ok(withRoom <= 6, `${withRoom} of them had room`);
});
