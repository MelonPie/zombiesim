// A body that is put somewhere else is drawn there at once and does not glide through the walls (#71).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import * as THREE from 'three';

const shared = new URL('../shared/', import.meta.url).href;
register(`data:text/javascript,${encodeURIComponent(`export const resolve = (s, c, next) => s.endsWith('/publicUrl.js')
  ? { url: 'data:text/javascript,export const publicUrl = (p) => p;', shortCircuit: true }
  : next(s.startsWith('@shared/') ? '${shared}' + s.slice(8) : s, c);`)}`);
const { EntityView } = await import('../client/render/entities.js');

// where a human that stood at 0, 0 is drawn one frame after the update `to`
function drawn(to, pace = 1) {
  const view = Object.assign(new EntityView({ add() {}, remove() {} }), { pace }), group = new THREE.Group(), e = { id: 'h1', x: 0, y: 0, z: 0, yaw: 0, hp: 100, maxHp: 100 };
  view.setLocalId('h1');
  view.humans.set('h1', { group, character: { hold() {}, setShadow() {}, update() {}, stand() {}, flinch() {} }, bar: new THREE.Object3D(), target: { x: 0, y: 0, z: 0, yaw: 0 }, data: e, speed: 0 });
  view._sync([{ ...e, ...to }], view.humans, null);
  view.interpolate(1 / 60, null);
  return group.position;
}

test('put 20 m away, or onto another floor: there at once', () => {
  assert.ok(Math.abs(drawn({ x: 20 }).x - 20) < 1e-6);
  assert.ok(Math.abs(drawn({ y: -4 }).y + 4) < 1e-6);
});

test('a step still glides', () => {
  const { x } = drawn({ x: 0.2 });
  assert.ok(x > 0 && x < 0.2, `${x}`);
});

test('fast forward in /longsim: a runner covers 4 m between two updates and still glides', () => {
  const { x } = drawn({ x: 4 }, 16);
  assert.ok(x > 0 && x < 4, `${x}`);
  assert.ok(Math.abs(drawn({ x: 20 }, 16).x - 20) < 1e-6);
});
