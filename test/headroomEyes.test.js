// The camera stays out of what is above it, and C is a held key (#46): client/controls/fpsControls.js, roofOver.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { World } from '../server/World.js';
import { generateSurvivorWorld } from '../shared/worldgen.js';
import { V, vkey, groundSupportY, supportY, roofOver } from '../shared/voxel.js';
import { fieldAt } from '../shared/smooth.js';
import { bareWorld } from './smoothHelpers.js';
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
const groundSupportYIn = (w, x, y) => supportY(w.vctx, x, 0.25, y + 0.3);
const roofIn = (w, x) => { let y = groundSupportYIn(w, x, 3.5 - 1.5) + 0.3; while (fieldAt(w.vctx, x, y, 0.25) < 0) y += 0.001; return y; };
test('in a tunnel 1 m high and wide the eye never gets into the earth, and does not jump about', () => { // the last four: the corners of the near plane, 16:9, looking along the tunnel
  const w = bareWorld(); // 2 blocks high and wide, along x, 1.5 m under the grass
  for (let gx = -12; gx < 12; gx++) for (const gz of [0, 1]) for (const gy of [2, 3]) w.destroyed.add(vkey(gx, gy, gz));
  const v = w.vctx, fps = make(); fps.roofOver = (x, z, y, to) => roofOver(v, x, z, y, to); fps.keepOut = (x, y, z) => fieldAt(v, x, y, z);
  const at = {}; fps.camera.position.set = (x, y, z) => Object.assign(at, { x, y, z });
  fps.stance({ crouch: 1 });
  for (let off = 0.1; off <= 0.91; off += 0.05) {
    let last = null;
    for (let i = 0; i < 160; i++) { // at walking pace along the tunnel
      const x = -2 + i * 0.02, y = supportY(v, x, off, 1.5);
      fps.updateCamera({ x, y, z: off });
      if (i > 40) { const f = Math.max(...[[0, 0, 0], [0.1, 0, 0], [-0.1, 0, 0], [0, 0.1, 0], [0, -0.1, 0], [0, 0, 0.1], [0, 0, -0.1], ...[-1, 1].flatMap((i) => [-1, 1].map((j) => [0.1, 0.073 * i, 0.129 * j]))].map(([a, b, c]) => fieldAt(v, at.x + a, at.y + b, at.z + c))); assert.ok(f < 0.005, `${off}: ${f} at ${at.x},${at.y},${at.z}`); assert.ok(Math.abs(at.y - last.y) < 0.02 && Math.abs(at.z - last.z) < 0.02, `${off}: a jump`); }
      last = { ...at };
    }
  }
});
test('the block above: a ceiling of earth or stone, not the slope one is walking up', () => {
  const w = new World(7, { wanderers: false, migration: false, water: false, populate: false, layout: generateSurvivorWorld(7) });
  const top = Math.round(groundSupportY(w.vctx, 0, 0) / V) - 1, over = (x, y) => roofOver(w.vctx, x, 0.25, y, y + 1.9);
  assert.equal(over(0.25, (top + 1) * V), null, 'open sky');
  for (const gx of [0, 1]) for (let gy = top - 4; gy < top - 2; gy++) w.destroyed.add(vkey(gx, gy, 0));
  near(over(0.25, groundSupportYIn(w, 0.25, (top - 4) * V)), roofIn(w, 0.25), 'a tunnel 1 m high, round at its top');
  assert.equal(over(0.25, (top + 1 - 2) * V), null, 'climbing a step of two blocks, the body is still in the earth');
});
