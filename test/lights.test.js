// Which lamps and torches are lit (client/render/lightpick.js), over the plan of the bunker (#10).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeVoxContext, raycastVoxel, computeBuildingVox, solidVoxel, vkey, V as VOXEL } from '../shared/voxel.js';
import { LightRanker, LightSlots, FADE } from '../client/render/lightpick.js';
import { vctx, EMITTERS, squares, eyeAt, missing } from './lightsHelpers.js';

// The halls and the cavern show more than 6 lights at once from many places, so some are always
// left out there: what counts is that they are the ones that give the least.
test('downstairs in the bunker hardly any of the light in view is left out', () => {
  assert.equal(squares(0).length, 2236);
  const { share, of } = missing(0, 11);
  assert.ok(of > 180 && share < 0.2, `${share} of the light in view left out, ${of} squares`);
});

// A house on open ground, a lamp in it and the eye outside behind its back wall.
function house() {
  const b = { id: 'h', pos: { x: 0, z: 0 }, size: { w: 8, d: 8 }, rot: 0, height: 3.5, floors: 1, doors: [{ axis: 'z', side: 1 }], containers: [] };
  b.vox = computeBuildingVox(b, 7, { hill: { x: 0, z: 0, r: 300, h: 3.25, flat: 250 }, sea: false });
  const ctx = makeVoxContext({ buildings: [b], seed: 7, destroyed: new Set(), terrain: { hill: { x: 0, z: 0, r: 300, h: 3.25, flat: 250 }, sea: false } });
  return { b, ctx, y: (b.vox.baseVy + 1) * VOXEL };
}

test('a wall that is dug away lets the light be seen', () => {
  const { b, ctx, y } = house(), r = new LightRanker(ctx), eye = { x: 0.25, y: y + 1.6, z: -9 };
  r.setEmitters([{ id: 'l', x: 0.25, y: y + 2.4, z: 0.25, range: 13, power: 26 }]);
  r.scan(eye, true);
  assert.ok(r.ranked()[0].score < 0, 'hidden behind the wall');
  const keys = [];
  for (let gx = -3; gx <= 3; gx++) for (let gy = b.vox.baseVy + 1; gy < b.vox.baseVy + 6; gy++) if (solidVoxel(ctx, gx, gy, b.vox.gz0)) keys.push(vkey(gx, gy, b.vox.gz0));
  assert.ok(keys.length > 10);
  for (const k of keys) ctx.destroyed.add(k);
  r.voxelsChanged(keys);
  r.scan(eye, true);
  assert.ok(r.ranked()[0].score > 0, 'seen through the hole');
});

test('digging far from a light does not throw its samples away', () => {
  const { ctx, y } = house(); let rays = 0;
  const r = new LightRanker(ctx, { raycast: (...a) => { rays++; return raycastVoxel(...a); } }), eye = { x: 0.25, y: y + 1.6, z: 2 };
  r.setEmitters([{ id: 'l', x: 0.25, y: y + 2.4, z: 0.25, range: 13, power: 26 }]);
  r.scan(eye, true); rays = 0; r.scan(eye, true); const again = rays;
  r.voxelsChanged([vkey(100, 0, 100)]); rays = 0; r.scan(eye, true);
  assert.equal(rays, again);
  r.voxelsChanged([vkey(2, 0, 2)]); rays = 0; r.scan(eye, true);
  assert.ok(rays > again);
});

test('from above the roof the nearest come first', () => {
  const r = new LightRanker(vctx), eye = { x: -20, y: 30, z: 0 }; // away from the two shafts
  r.setEmitters(EMITTERS);
  r.scan(eye, true);
  const ranked = r.ranked(), up = ranked.filter((x) => x.e.floor === 1), d = (e) => Math.hypot(e.x - eye.x, e.y - eye.y, e.z - eye.z);
  assert.ok(ranked.every((x) => x.score < 0));
  for (let i = 1; i < up.length; i++) assert.ok(d(up[i - 1].e) <= d(up[i].e));
});

test('200 emitters cost no more per frame than 24', () => {
  const cost = (n) => {
    let rays = 0, most = 0;
    const r = new LightRanker(vctx, { raycast: (...a) => { rays++; return raycastVoxel(...a); } });
    r.setEmitters(Array.from({ length: n }, (_, i) => ({ id: i, x: 60 + (i % 15) * 3, y: 4, z: 40 + Math.floor(i / 15) * 3, range: 11, power: 14 })));
    for (let i = 0; i < 100; i++) { rays = 0; r.scan({ x: 70, y: 5, z: 45 }); most = Math.max(most, rays); }
    return most;
  };
  assert.ok(cost(200) <= 3 * 200, `${cost(200)} rays`);
  assert.ok(cost(200) <= cost(24) * 1.3);
});

test('a light not looked at yet ranks by distance, another floor last', () => {
  const r = new LightRanker(vctx, { perFrame: 0 }), eye = eyeAt(1, { x: 20.5, z: -21.5 });
  r.setEmitters(EMITTERS);
  r.scan(eye);
  const ranked = r.ranked();
  assert.equal(ranked.length, EMITTERS.length);
  assert.ok(ranked.every((x) => x.score < 0));
  // the hall lamps on their cords hang at the height of the upper floor, one sees them from its window
  const same = ranked.map((x) => { const up = x.e.y - eye.y; return up > -2.2 && up < 2.9; });
  assert.ok(same.indexOf(false) >= EMITTERS.filter((e) => e.floor === 1).length && !same.slice(same.indexOf(false)).includes(true));
});

// ---- slots ----
const em = (id) => ({ id, x: 0, y: 0, z: 0, range: 10, power: 10 });
const list = (...pairs) => pairs.map(([id, score]) => ({ e: em(id), score })).sort((a, b) => b.score - a.score);
const ids = (s) => s.slots.map((x) => x.e?.id ?? null);
const run = (s, ranked, seconds, dt = 0.05) => { for (let t = 0; t < seconds - 1e-9; t += dt) s.step(ranked, dt); };

test('a chosen emitter keeps its slot however the order changes', () => {
  const s = new LightSlots(3);
  s.step(list(['a', 3], ['b', 2], ['c', 1]), 0.05);
  const at = ids(s);
  run(s, list(['c', 9], ['b', 4], ['a', 1], ['d', 0.5]), 2);
  assert.deepEqual(ids(s), at);
  assert.ok(s.slots.every((x) => x.level === 1));
});

test('standing on a border does not alternate', () => {
  for (const [hi, lo] of [[1.1, 1], [-1, -1.1]]) {
    const s = new LightSlots(1);
    s.step(list(['a', hi], ['b', lo]), 0.05);
    for (let i = 0; i < 100; i++) { s.step(i % 2 ? list(['a', hi], ['b', lo]) : list(['a', lo], ['b', hi]), 0.05); assert.deepEqual([ids(s)[0], s.slots[0].level], ['a', 1]); }
  }
});

test('the first step lights everything at once', () => {
  const s = new LightSlots(2), moved = s.step(list(['a', 2], ['b', 1], ['c', 0.5]), 0.016);
  assert.deepEqual(s.slots.map((x) => [x.e.id, x.level]), [['a', 1], ['b', 1]]);
  assert.deepEqual(moved, new Set([0, 1]));
});

test('another place is lit within 2 * FADE', () => {
  const s = new LightSlots(2);
  s.step(list(['a', 2], ['b', 1], ['c', -100], ['d', -200]), 0.05);
  run(s, list(['c', 2], ['d', 1], ['a', -100], ['b', -200]), 2 * FADE + 0.1);
  assert.deepEqual(new Set(ids(s)), new Set(['c', 'd']));
  assert.ok(s.slots.every((x) => x.level > 0.99));
});

test('after clear() the new place is lit in one step', () => {
  const s = new LightSlots(2);
  s.step(list(['a', 2], ['b', 1]), 0.05);
  s.clear();
  s.step(list(['c', 2], ['d', 1], ['a', -9]), 0.05);
  assert.deepEqual(s.slots.map((x) => [x.e.id, x.level]), [['c', 1], ['d', 1]]);
});

test('whoever comes back while fading out goes on from there', () => {
  const s = new LightSlots(1);
  s.step(list(['a', 2], ['b', 0.1]), 0.05);
  run(s, list(['b', 9], ['a', 0.1]), 0.2);
  assert.ok(Math.abs(s.slots[0].level - 0.5) < 0.01);
  s.step(list(['a', 9], ['b', 0.1]), 0.05);
  assert.equal(ids(s)[0], 'a');
  assert.ok(s.slots[0].level > 0.5 && s.slots[0].level < 0.7);
});

test('an emitter that is gone is dark in the same step, and its slot goes to the next best', () => {
  const s = new LightSlots(2);
  s.step(list(['a', 3], ['b', 2], ['c', 1]), 0.05);
  const moved = s.step(list(['b', 2], ['c', 1]), 0.05);
  assert.ok(!ids(s).includes('a'));
  const c = s.slots.find((x) => x.e.id === 'c');
  assert.equal(c.level, 0);
  assert.equal(moved.size, 1);
  run(s, list(['b', 2], ['c', 1]), FADE);
  assert.ok(c.level > 0.99);
});

test('the emitter handed out is the one of this step, not the one the slot began with', () => {
  const s = new LightSlots(1), newer = { ...em('a'), power: 5 };
  s.step(list(['a', 1]), 0.05);
  s.step([{ e: newer, score: 1 }], 0.05);
  assert.equal(s.slots[0].e, newer);
});

test('more slots than emitters leaves the rest empty', () => {
  const s = new LightSlots(3);
  s.step(list(['a', 1]), 0.05);
  assert.deepEqual(s.slots.map((x) => [x.e?.id ?? null, x.level]), [['a', 1], [null, 0], [null, 0]]);
  s.step([], 0.05);
  assert.deepEqual(s.slots.map((x) => [x.e, x.level]), [[null, 0], [null, 0], [null, 0]]);
});

test('a floodlight whose beam ends in view is seen although its mast is not', () => {
  const { ctx, y } = house(), r = new LightRanker(ctx), eye = { x: 8, y: y + 1.6, z: 3 };
  // the mast stands behind the house, on the far side, and shines past its corner
  const mast = { id: 'f', x: -8, y: y + 3, z: -9, range: 34, power: 90 }, down = 0.2;
  const ray = (yaw) => [Math.sin(yaw) * Math.cos(down), -Math.sin(down), Math.cos(yaw) * Math.cos(down)];
  const rate = (rays) => { r.setEmitters([]); r.setEmitters([{ ...mast, rays }]); r.scan(eye, true); return r.ranked()[0].score; };
  assert.ok(rate([[-1, 0, 0]]) < 0, 'neither mast nor light in view');
  assert.ok(rate([ray(Math.PI / 2)]) > 0, 'the end of the beam in view');
});

test('from above open roofs the nearest are lit, and nothing is looked at', () => {
  let rays = 0;
  const r = new LightRanker(vctx, { raycast: (...a) => { rays++; return raycastVoxel(...a); } });
  r.setEmitters(EMITTERS); r.sight = false;
  r.scan(eyeAt(0, { x: 36.5, z: -5.5 }), true); // in the medbay
  assert.equal(rays, 0);
  assert.equal(r.ranked()[0].e.id, 'lamp0-13');
});

test('a carried light is followed anew only after a metre, and keeps its rating until then', () => {
  const { ctx, y } = house(); let rays = 0;
  const r = new LightRanker(ctx, { raycast: (...a) => { rays++; return raycastVoxel(...a); } });
  const eye = { x: 12, y: y + 1.6, z: 12 }, e = { id: 't', x: 10, y: y + 1.5, z: 10, range: 11, power: 14, moves: true };
  r.setEmitters([e]); r.scan(eye, true);
  const samples = r.known.get('t').samples;
  e.x += 0.6; r.setEmitters([e]);
  assert.equal(r.known.get('t').samples, samples);
  e.x += 0.6; r.setEmitters([e]);
  assert.equal(r.known.get('t').samples, null);
  assert.ok(r.ranked()[0].score > 0, 'still counts as seen');
  rays = 0; r.scan(eye); assert.ok(rays > 0);
  assert.ok(r.known.get('t').samples);
});

test('the own torch is lit at once and keeps its slot against anything', () => {
  const s = new LightSlots(2), own = em('own');
  s.step(list(['a', 2], ['b', 1]), 0.05);
  const moved = s.step(list(['a', 2], ['b', 1]), 0.05, own);
  assert.deepEqual(s.slots.map((x) => [x.e.id, x.level]), [['a', 1], ['own', 1]]);
  assert.deepEqual(moved, new Set([1]));
  run({ step: (l, dt) => s.step(l, dt, own) }, list(['c', 99], ['d', 98], ['e', 97]), 2);
  assert.ok(ids(s).includes('own') && ids(s).includes('c'));
  assert.equal(s.slots.find((x) => x.e.id === 'own').level, 1);
});

test('an empty slot is taken before a lamp goes out', () => {
  const s = new LightSlots(2);
  s.step(list(['a', 1]), 0.05);
  s.step(list(['a', 1]), 0.05, em('own'));
  assert.deepEqual(ids(s), ['a', 'own']);
});

test('the own torch put away: dark at once, the lamp fades back in', () => {
  const s = new LightSlots(2), l = list(['a', 2], ['b', 1]);
  s.step(l, 0.05, em('own'));
  s.step(l, 0.05);
  assert.ok(!ids(s).includes('own'));
  assert.ok(s.slots.find((x) => x.e?.id === 'b').level < 0.2);
  run(s, l, FADE);
  assert.ok(s.slots.every((x) => x.level > 0.99));
});

test('after a jump the own torch burns in the first step', () => {
  const s = new LightSlots(2), own = em('own');
  s.step(list(['a', 2], ['b', 1]), 0.05, own);
  s.clear();
  s.step(list(['c', 2], ['d', 1]), 0.05, own);
  assert.deepEqual(new Set(ids(s)), new Set(['c', 'own']));
  assert.ok(s.slots.every((x) => x.level === 1));
});
