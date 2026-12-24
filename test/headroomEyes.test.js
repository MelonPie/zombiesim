// The camera stays out of what is above it, and C is a held key (#46): client/controls/fpsControls.js, roofOver.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { World } from '../server/World.js';
import { generateSurvivorWorld } from '../shared/worldgen.js';
import { V, vkey, groundSupportY, roofOver } from '../shared/voxel.js';
import { PLAYER } from '../shared/constants.js';

register(`data:text/javascript,${encodeURIComponent(`export const resolve = (s, c, next) => next(s.startsWith('@shared/') ? '${new URL('../shared/', import.meta.url).href}' + s.slice(8) : s, c);`)}`);
const on = {}; globalThis.window = globalThis.document = { addEventListener: (k, f) => { (on[k] ||= []).push(f); } };
const { FpsControls } = await import('../client/controls/fpsControls.js');
const fire = (kind, e = {}) => { for (const f of on[kind] || []) f(e); };
const key = (kind, code, tagName = 'BODY') => fire(kind, { code, target: { tagName } });
const make = () => new FpsControls({ addEventListener() {} }, { position: { set(x, y) { this.y = y; } }, lookAt() {} });
const eyes = (fps, y = 0, n = 60) => { for (let i = 0; i < n; i++) fps.updateCamera({ x: 0.25, y, z: 0.25 }); return fps.camera.position.y; };
const near = (a, b, what) => assert.ok(Math.abs(a - b) < 0.01, `${what || ''} ${a} is not ${b}`);
const { EYE_HEIGHT: HIGH, CROUCH_EYE_HEIGHT: LOW } = PLAYER;

test('one crouches as long as C is held; down at once, up when the server says so', () => {
  const fps = make(); fps.stance({}); near(eyes(fps), HIGH);
  key('keydown', 'KeyC'); assert.equal(fps.low, true); near(eyes(fps), LOW, 'before the server knows');
  fps.stance({ crouch: 1 }); key('keyup', 'KeyC');
  assert.equal(fps.low, false); assert.equal(fps.getMoveIntent().crouch, false); near(eyes(fps), LOW, 'no room yet');
  fps.stance({}); near(eyes(fps), HIGH);
});
test('no key hangs when the window loses the focus or the chat takes the keyboard', () => {
  const fps = make();
  key('keydown', 'KeyC'); key('keydown', 'KeyW'); assert.ok(fps.getMoveIntent().z);
  fire('blur'); assert.equal(fps.low, false); assert.equal(fps.getMoveIntent().z, 0);
  key('keydown', 'KeyC'); fps.releaseKeys(); assert.equal(fps.low, false);
});
test('what is typed into a field is no key of the game', () => {
  const fps = make();
  for (const tag of ['TEXTAREA', 'INPUT']) { key('keydown', 'KeyC', tag); assert.equal(fps.low, false); }
  key('keydown', 'KeyC'); key('keyup', 'KeyC', 'INPUT'); assert.equal(fps.low, false, 'but letting go counts anywhere');
});
test('in first person the camera stays below a block above it', () => {
  const fps = make(); let roof = null; fps.roofOver = () => roof; fps.stance({}); near(eyes(fps), HIGH);
  roof = 1; assert.ok(eyes(fps, 0, 1) < 0.88, 'at once'); assert.ok(eyes(fps) > 0.8);
  roof = 2; near(eyes(fps), HIGH, 'high enough');
  roof = 1; fps.thirdPerson = true; assert.ok(eyes(fps) > HIGH, 'not in third person');
});
test('the block above: a ceiling of earth or stone, not the slope one is walking up', () => {
  const w = new World(7, { wanderers: false, migration: false, water: false, populate: false, layout: generateSurvivorWorld(7) });
  const top = Math.round(groundSupportY(w.vctx, 0, 0) / V) - 1, over = (x, y) => roofOver(w.vctx, x, 0.25, y, y + 1.9);
  assert.equal(over(0.25, (top + 1) * V), null, 'open sky');
  for (const gx of [0, 1]) for (let gy = top - 4; gy < top - 2; gy++) w.destroyed.add(vkey(gx, gy, 0));
  assert.equal(over(0.25, (top - 4) * V), (top - 2) * V, 'a tunnel 1 m high');
  assert.equal(over(0.25, (top + 1 - 2) * V), null, 'climbing a step of two blocks, the body is still in the earth');
});
