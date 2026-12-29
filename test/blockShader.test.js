// What blockMaterial.js puts into the shader of three (#81). After an update of three a piece it replaces may be
// gone, and the walls would be flat or shine again without an error.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ShaderChunk, ShaderLib } from 'three';
import { blockMaterial, setBlockRelief, shaderOf } from '../client/render/blockMaterial.js';

const made = () => { const sh = { vertexShader: ShaderLib.standard.vertexShader, fragmentShader: ShaderLib.standard.fragmentShader, uniforms: {} }; shaderOf(sh); return sh; };
const count = (s, p) => s.split(p).length - 1;

test('everything it replaces is still in three', () => {
  for (const k of ['common', 'map_fragment', 'normal_fragment_maps', 'lights_physical_fragment', 'lights_fragment_begin']) assert.equal(count(ShaderLib.standard.fragmentShader, `#include <${k}>`), 1, k);
  for (const k of ['common', 'begin_vertex']) assert.equal(count(ShaderLib.standard.vertexShader, `#include <${k}>`), 1, k);
  assert.equal(count(ShaderChunk.lights_fragment_begin, 'RE_Direct( directLight,'), 3);
  assert.ok(ShaderChunk.normal_fragment_begin.includes('vec3 nonPerturbedNormal = normal;'));
  for (const k of ['vec3 specularColor;', 'float specularF90;']) assert.ok(ShaderChunk.lights_physical_pars_fragment.includes(k), k);
});

test('each light asks the flat face first', () => {
  const lines = made().fragmentShader.split('\n').map((l) => l.trim()).filter(Boolean);
  const calls = lines.flatMap((l, i) => (l.startsWith('RE_Direct( directLight,') ? [i] : []));
  assert.equal(calls.length, 3);
  for (const i of calls) { assert.equal(lines[i - 1], '#endif'); assert.match(lines[i - 2], /^directLight\.color \*= .*nonPerturbedNormal/); assert.equal(lines[i - 3], '#ifdef RELIEF'); }
});

test('without RELIEF nothing looks it up', () => {
  const src = made().fragmentShader, open = []; let on = 0, off = 0;
  assert.ok(src.includes('uniform sampler2DArray bumps') && src.includes('textureGrad(bumps'));
  for (const l of src.split('\n')) {
    const t = l.trim();
    if (/^#if/.test(t)) open.push(t); else if (t === '#endif') open.pop();
    if (/\bbumps\b/.test(t)) (open.includes('#ifdef RELIEF') ? on++ : off++);
  }
  assert.ok(on >= 2); assert.equal(off, 0);
});

test('nothing shines', () => assert.match(made().fragmentShader, /#include <lights_physical_fragment>\s*material\.specularColor = vec3\( 0\. \); material\.specularF90 = 0\.;/));

test('relief goes and comes', () => {
  const a = blockMaterial({}), b = blockMaterial({ roughness: 1 }), has = (m) => 'RELIEF' in m.defines;
  assert.ok(has(a) && has(b));
  const v = [a.version, b.version];
  setBlockRelief(false);
  assert.ok(!has(a) && !has(b)); assert.deepEqual([a.version, b.version], v.map((n) => n + 1));
  setBlockRelief(false);
  assert.deepEqual([a.version, b.version], v.map((n) => n + 1), 'compiled again for nothing');
  const c = blockMaterial({}); assert.ok(!has(c));
  setBlockRelief(true);
  assert.ok(has(a) && has(b) && has(c));
});
