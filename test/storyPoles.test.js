// Collar, poles and chain of the caught zombie follow who holds it (#38). How it looks is not in here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { story } from './storySpeaker.js';

const at = { z: [5, 0, 5], front: [3.5, 0, 5], back: [6.5, 0, 5] };
const reached = new Map();
const s = story({ x: 0, y: 0, z: 0 }, {
  zombie: (id) => (at[id] ? new THREE.Vector3(...at[id]) : undefined),
  bone: (id, name) => (at[id] ? new THREE.Vector3(at[id][0], name === 'Neck' ? 1.5 : 1.2, at[id][2]) : null),
  reach: (id, to) => reached.set(id, to && to.clone()),
});
const { poles } = s.ui, shown = () => [poles.front.visible, poles.back.visible, poles.collar.visible, poles.chain.visible];
const show = (v) => { s.ui.view = v; s.frame(); };
// both ends of a cylinder in the world
const ends = (m) => [-0.5, 0.5].map((y) => { m.updateMatrixWorld(true); return new THREE.Vector3(0, y, 0).applyMatrix4(m.matrixWorld); });

test('nothing is drawn until somebody holds it', () => {
  show({}); assert.deepEqual(shown(), [false, false, false, false]);
  show({ lead: { zombie: 'z', front: null, back: null } }); assert.deepEqual(shown(), [false, false, false, false]);
});

test('each pole goes from a hand to the collar, and the arm reaches for it', () => {
  show({ lead: { zombie: 'z', front: 'front', back: null } });
  assert.deepEqual(shown(), [true, false, true, false]);
  assert.ok(reached.get('front') && !reached.get('back'));
  show({ lead: { zombie: 'z', front: 'front', back: 'back' } });
  assert.deepEqual(shown(), [true, true, true, false]);
  for (const who of ['front', 'back']) {
    const e = ends(poles[who]), neck = new THREE.Vector3(5, 1.5, 5), hand = new THREE.Vector3(at[who][0], 1.2, 5);
    assert.ok(Math.min(...e.map((p) => p.distanceTo(hand))) < 0.35 && Math.min(...e.map((p) => p.distanceTo(neck))) < 0.2, who);
  }
});

test('in the cell the poles are gone, the arms down, collar and chain stay', () => {
  show({ subject: 'z' });
  assert.deepEqual(shown(), [false, false, true, true]);
  assert.equal(reached.get('front'), null); assert.equal(reached.get('back'), null);
  assert.ok(ends(poles.chain).some((p) => p.distanceTo(new THREE.Vector3(5, 1.5, 5)) < 0.2));
});

test('no more things in the scene after many frames, and gone with the zombie', () => {
  const n = s.ui.scene.children.length;
  for (let i = 0; i < 50; i++) show(i % 2 ? { subject: 'z' } : { lead: { zombie: 'z', front: 'front', back: 'back' } });
  assert.equal(s.ui.scene.children.length, n);
  show({ subject: 'nobody' }); assert.deepEqual(shown(), [false, false, false, false]);
});
