// The lamp shadows are softened with 4 lookups instead of three's 9 (client/render/world.js). After an
// update of three the pattern may no longer fit, and lamps would silently cost twice as much again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ShaderChunk } from 'three';

test('the shadow lookup of point lights is still where world.js replaces it', () => {
  const src = readFileSync(new URL('../client/render/world.js', import.meta.url), 'utf8');
  const nine = new RegExp(src.match(/const NINE = \/(.*)\/;/)[1]), hit = ShaderChunk.shadowmap_pars_fragment.match(nine);
  assert.ok(hit);
  assert.equal(hit[0].match(/texture2DCompare/g).length, 9);
});
