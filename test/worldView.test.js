import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import * as THREE from 'three';

const shared = new URL('../shared/', import.meta.url).href;
register(`data:text/javascript,${encodeURIComponent(`export const resolve = (s, c, next) =>
  next(s.startsWith('@shared/') ? '${shared}' + s.slice(8) : s, c);`)}`);
const { WorldView } = await import('../client/render/world.js');

// Every page draws from its first frame on, the layout only comes with WELCOME. An error in here
// ends the page's loop for good: nothing but loose objects is shown (#26).
test('the world can be updated before the server has sent its layout', () => {
  const view = new WorldView(new THREE.Scene());
  for (let i = 0; i < 40; i++) view.update(new THREE.Vector3(0, 2, 0), 0.05);
  assert.equal(view.layout, undefined);
});
