// The generator of the machine hall is the same machine before and after it is mended (#20).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import * as THREE from 'three';

const shared = new URL('../shared/', import.meta.url).href;
register(`data:text/javascript,${encodeURIComponent(`export const resolve = (s, c, next) => s.endsWith('/publicUrl.js')
  ? { url: 'data:text/javascript,export const publicUrl = (p) => p;', shortCircuit: true }
  : next(s.startsWith('@shared/') ? '${shared}' + s.slice(8) : s, c);`)}`);
// no files here: note which models are asked for, the stand-in shapes stay
const asked = [];
THREE.FileLoader.prototype.load = (url) => { asked.push(url); };
const { makeProp } = await import('../client/story/props.js');
const { makeStructure } = await import('../client/render/assets.js');

const shape = (g) => { const out = []; g.updateMatrixWorld(true); g.traverse((o) => { if (o.isMesh) out.push([o.geometry.type, o.matrixWorld.toArray()]); }); return out; };

test('broken and mended generator have one model, place, size and angle', () => {
  const broken = makeProp('generator');
  assert.ok(asked.some((u) => u.includes('generator_diesel')), 'the good model');
  assert.deepEqual(shape(broken), shape(makeStructure('generator')));
});

test('only the mended one has its running light on', () => {
  const broken = makeProp('generator').userData.lampGlow.material, mended = makeStructure('generator').userData.lampGlow.material;
  assert.equal(broken.emissiveIntensity, 0);
  assert.ok(mended.emissiveIntensity > 0);
});

// The gate of the compound fits the gap of a metre in its chain-link fence (#22).
// the net is painted on a canvas: a deaf one will do
const pen = new Proxy({}, { get: () => () => {}, set: () => true });
globalThis.document ??= { createElement: () => ({ getContext: () => pen }) };
const { fence } = await import('../server/story/dressing.js');
const { setContainerOpen, tickContainer } = await import('../client/render/container.js');
const box = (o) => { o.updateMatrixWorld(true); return new THREE.Box3().setFromObject(o, true); };

test('the gate in the yard fills its gap in the fence and stands flush with it', () => {
  const panel = box(makeStructure('wall', { look: 'chainlink' })), shut = box(makeStructure('gate', { look: 'chaingate' })), [gate, ...rest] = fence();
  const near = rest.filter((p) => p.z === gate.z).map((p) => p.x - gate.x), left = Math.max(...near.filter((x) => x < 0)), right = Math.min(...near.filter((x) => x > 0));
  assert.ok(Math.abs(shut.min.x - (left + 0.5)) < 0.06 && Math.abs(shut.max.x - (right - 0.5)) < 0.06, `from ${shut.min.x} to ${shut.max.x}`);
  assert.ok(shut.min.z > -0.08 && shut.max.z < 0.08, `deep ${shut.min.z} to ${shut.max.z}`);
  assert.ok(Math.abs(shut.max.y - panel.max.y) < 0.06, 'as high as the fence');
});

test('its leaf swings out of the way and back', () => {
  const g = makeStructure('gate', { look: 'chaingate' }), { node } = g.userData.parts[0], run = (open) => { setContainerOpen(g, open); for (let i = 0; i < 60; i++) tickContainer(g, 1 / 30); return box(node); };
  const shut = box(node); assert.ok(shut.max.x - shut.min.x > 0.85, 'shut it spans the gap');
  const open = run(true); assert.ok(open.max.x < -0.35, `open it still reaches ${open.max.x}`);
  const again = run(false); assert.ok(Math.abs(again.max.x - shut.max.x) < 1e-6);
});

test('a gate anywhere else keeps its look', () => {
  asked.length = 0; const g = makeStructure('gate', { id: 'g' });
  assert.equal(g.getObjectByName('chaingate'), undefined);
  assert.ok(box(g).max.x > 0.9, 'the wide wooden one');
});
