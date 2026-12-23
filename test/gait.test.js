import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import * as THREE from 'three';

// the client's modules use vite's alias
const shared = new URL('../shared/', import.meta.url).href;
register(`data:text/javascript,${encodeURIComponent(`export const resolve = (s, c, next) =>
  next(s.startsWith('@shared/') ? '${shared}' + s.slice(8) : s, c);`)}`);
const { Character } = await import('../client/render/character.js');
const { EntityView } = await import('../client/render/entities.js');

// ---- the legs ----
function walker() {
  const c = new Character(new THREE.Scene(), 'none', 'human', 'survivor');
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.8, 0.5));
  body.name = 'body';
  const clip = (name) => new THREE.AnimationClip(name, 1, [new THREE.VectorKeyframeTrack('body.position', [0, 1], [0, 0, 0, 0, 0, 1])]);
  c._init({ scene: new THREE.Group().add(body), animations: ['Idle', 'Walk', 'Run'].map(clip) });
  c._switchedAt = 0;
  return c;
}
const legs = (c, speed, back) => {
  c.update(0.05, speed, false, false, false, false, back);
  const a = c.actions[c.state], t = a.time;
  c.update(0.05, speed, false, false, false, false, back);
  return { state: c.state, went: ((a.time - t + 1.5) % 1) - 0.5 };
};

test('walking and running backwards plays the clip in reverse', () => {
  for (const [speed, state] of [[1.5, 'walk'], [5, 'run']]) {
    const ahead = legs(walker(), speed, false), back = legs(walker(), speed, true);
    assert.equal(ahead.state, state);
    assert.equal(back.state, state);
    assert.ok(ahead.went > 0, 'forwards');
    assert.ok(Math.abs(back.went + ahead.went) < 1e-6, 'the same pace, backwards');
  }
});

test('turning from backwards to forwards turns the legs at once', () => {
  const c = walker();
  assert.ok(legs(c, 5, true).went < 0);
  assert.ok(legs(c, 5, false).went > 0);
});

test('standing still is never played in reverse', () => {
  assert.ok(legs(walker(), 0, true).went > 0);
});

// ---- telling it from the snapshots ----
// `dirs`: the angle between movement and facing per snapshot, null for standing still.
function snapshots(dirs, { zombie = false, yaw = 0.8, step = 0.3 } = {}) {
  const view = Object.create(EntityView.prototype);
  Object.assign(view, { humans: new Map(), zombies: new Map(), retired: new Map(), localId: 'e' });
  const map = zombie ? view.zombies : view.humans;
  const e = { id: 'e', x: 0, y: 0, z: 0, yaw, hp: 1 };
  map.set('e', { target: { ...e }, data: e, speed: 0 });
  let { x, z } = e;
  return dirs.map((a) => {
    if (a !== null) { x += Math.sin(yaw + a) * step; z += Math.cos(yaw + a) * step; }
    view._sync([{ ...e, x, z }], map);
    return !!map.get('e').back;
  });
}
const times = (n, a) => Array(n).fill(a);

test('moving against the facing counts as backwards, ahead and sideways do not', () => {
  assert.equal(snapshots(times(6, Math.PI)).at(-1), true);
  assert.equal(snapshots(times(6, Math.PI * 0.75)).at(-1), true, 'back and to the side');
  for (const a of [0, 0.7, Math.PI / 2, -Math.PI / 2]) assert.ok(!snapshots(times(6, a)).includes(true), `angle ${a}`);
});

test('it is noticed within two snapshots, both ways', () => {
  const seen = snapshots([...times(6, Math.PI), ...times(6, 0)]);
  assert.equal(seen[1], true);
  assert.equal(seen[7], false);
});

test('one odd snapshot or a direction on the edge does not make the legs flap', () => {
  const changes = (s) => s.filter((b, i) => i && b !== s[i - 1]).length;
  assert.ok(changes(snapshots([...times(6, Math.PI), null, ...times(4, Math.PI), Math.PI / 2, ...times(4, Math.PI)])) <= 1);
  const edge = Array.from({ length: 40 }, (_, i) => 2.0 + (i % 2 ? 0.25 : -0.25));
  assert.ok(changes(snapshots(edge)) <= 1);
});

test('zombies are left alone', () => {
  assert.ok(!snapshots(times(6, Math.PI), { zombie: true }).includes(true));
});
