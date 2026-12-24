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
