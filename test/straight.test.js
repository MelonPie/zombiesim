// What one sees of a jump (#47): the height the server sent, in a straight line from one update to the next. The
// gliding of client/render/entities.js swallowed the push off the ground.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import * as THREE from 'three';
import { NET } from '../shared/constants.js';

const shared = new URL('../shared/', import.meta.url).href;
register(`data:text/javascript,${encodeURIComponent(`export const resolve = (s, c, next) => s.endsWith('/publicUrl.js')
  ? { url: 'data:text/javascript,export const publicUrl = (p) => p;', shortCircuit: true }
  : next(s.startsWith('@shared/') ? '${shared}' + s.slice(8) : s, c);`)}`);
const { Straight } = await import('../client/render/straight.js');
const { EntityView } = await import('../client/render/entities.js');

const JUMP = [0.19, 0.34, 0.44, 0.5, 0.51, 0.49, 0.41, 0.3, 0.14, 0], TICK = 1 / NET.TICK_HZ, FRAME = 1 / 60;

test('from the shown value to the target evenly in one tick, then it waits', () => {
  const s = new Straight();
  assert.equal(s.running, false);
  s.to(1, 2);
  assert.ok(Math.abs(s.step(TICK / 2) - 1.5) < 1e-9 && s.running);
  assert.equal(s.step(TICK), 2); assert.equal(s.running, false); assert.equal(s.step(1), 2);
});

// The local player's entry of an EntityView, fed with updates as they come in
function seen(updates, frames, at = {}) {
  const view = new EntityView({ add() {}, remove() {} }), group = new THREE.Group(), me = { id: 'h1', x: 0, y: 0, z: 0, yaw: 0, hp: 100, maxHp: 100 };
  view.setLocalId('h1'); group.position.set(0, 0, 0);
  view.humans.set('h1', { group, character: { hold() {}, setShadow() {}, update() {}, stand() {}, flinch() {} }, bar: new THREE.Object3D(), target: { x: 0, y: 0, z: 0, yaw: 0 }, data: me, speed: 0 });
  const out = []; let next = 0;
  for (let i = 0; i < frames; i++) {
    while (next < updates.length && updates[next].t <= i * FRAME + 1e-9) view._sync([{ ...me, ...at, ...updates[next++].e }], view.humans, null);
    view.interpolate(FRAME, null);
    out.push(group.position.clone());
  }
  return out;
}
const jump = (when) => JUMP.map((y, i) => ({ t: when(i), e: { y, ...(y ? { air: 1 } : {}) } }));

test('the push off the ground is seen', () => {
  const ys = seen(jump((i) => i * TICK), 60).map((p) => p.y);
  assert.ok(ys[5] >= 0.25, `${ys[5]} m after 0.1 s`);
  assert.ok(Math.max(...ys) <= 0.51 + 1e-9);
  assert.ok(Math.abs(ys.at(-1)) < 1e-3, 'back on the ground');
});

test('late and doubled updates: it waits, and never overshoots', () => {
  const when = (i) => (i < 4 ? i * TICK : i < 7 ? 6 * TICK : i * TICK), ups = jump(when), ys = seen(ups, 60).map((p) => p.y);
  ys.forEach((y, i) => {
    const sent = [0, ...ups.filter((u) => u.t <= i * FRAME + 1e-9).map((u) => u.e.y)], near = sent.slice(-5);
    assert.ok(y >= Math.min(...near) - 1e-9 && y <= Math.max(...near) + 1e-9, `${y} at frame ${i}`);
  });
  assert.ok(Math.abs(ys[23] - 0.5) < 1e-9, 'it waits at the last one');
});

test('a climb goes in straight lines in every direction, walking glides as ever', () => {
  const climbing = [0.2, 0.4, 0.6].map((d, i) => ({ t: i * TICK, e: { x: d, y: d, mantle: [1, 1, 0, 0, d] } }));
  const p = seen([...climbing, { t: 3 * TICK, e: { x: 0.8, y: 0.8 } }], 30);
  assert.ok(Math.abs(p[3].x - 0.2) < 1e-6 && Math.abs(p[7].x - 0.4) < 1e-6 && Math.abs(p[15].x - 0.8) < 1e-6, `${p[3].x} ${p[7].x} ${p[15].x}`);
  const walk = seen([{ t: 0, e: { x: 0.2, y: 0.5 } }], 5);
  assert.ok(walk[3].y > 0.25 && walk[3].y < 0.49, 'a step up glides');
});

test('a new place far away is no line', () => {
  const p = seen([{ t: 0, e: { y: 0.2, air: 1 } }, { t: TICK, e: { x: 40, y: 12, air: 1 } }], 60);
  assert.ok(Math.abs(p.at(-1).y - 12) < 0.05 && Math.abs(p.at(-1).x - 40) < 0.05);
});

test('whoever flies moves in straight lines too, as fast as that is', () => {
  const p = seen([1, 2, 3, 4].map((n, i) => ({ t: i * TICK, e: { x: n * 1.67, y: n, z: n * 1.67, air: 1, fly: 1 } })), 30);
  assert.ok(Math.abs(p[3].x - 1.67) < 1e-6 && Math.abs(p[11].z - 5.01) < 1e-6 && Math.abs(p[15].x - 6.68) < 1e-6, `${p[3].x} ${p[11].z} ${p[15].x}`);
});
