// The pooled lights on a walk through the silo: a file of its own, so that it runs beside the others.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LightRanker, LightSlots, FADE } from '../client/render/lightpick.js';
import { POOL, vctx, EMITTERS, squares, eyeAt } from './lightsHelpers.js';

// A walk at 3 m/s over neighbouring squares of a floor, as WorldView does it frame by frame.
function walk(f, step, metres = 90) {
  const open = new Set(squares(f).map((s) => `${s.x},${s.z}`)), dt = 1 / 60;
  const r = new LightRanker(vctx), slots = new LightSlots(POOL), first = squares(f)[0];
  r.setEmitters(EMITTERS); r.scan(eyeAt(f, first), true); slots.step(r.ranked(), dt);
  // depth first over the floor: only ever from a square to its neighbour, so through every room it reaches
  const way = [], seen = new Set(), go = (s) => {
    seen.add(`${s.x},${s.z}`); way.push(s);
    for (const [a, b] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
      const n = { x: s.x + a, z: s.z + b }, k = `${n.x},${n.z}`;
      if (way.length < metres && open.has(k) && !seen.has(k)) { go(n); way.push(s); }
    }
  };
  go(first);
  for (let i = 1; i < way.length; i++) for (let k = 1; k <= 20; k++) {
    const a = way[i - 1], b = way[i], t = k / 20;
    r.scan(eyeAt(f, { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t }));
    const before = slots.slots.map((s) => ({ ...s })), moved = slots.step(r.ranked(), dt);
    step(before, slots.slots, moved, dt);
  }
}

test('nothing jumps on a walk: a level moves by at most dt / FADE, a slot only changes hands in the dark', () => {
  let changes = 0;
  for (const f of [0, 1]) walk(f, (before, after, moved, dt) => after.forEach((s, i) => {
    assert.ok(s.e && after.every((o, k) => k === i || o.e.id !== s.e.id), 'one slot each');
    if (s.e?.id === before[i].e?.id) { assert.ok(Math.abs(s.level - before[i].level) <= dt / FADE + 1e-9); assert.ok(!moved.has(i)); return; }
    changes++;
    assert.ok(moved.has(i));
    assert.ok(before[i].level <= dt / FADE + 1e-9 && s.level === 0, `slot ${i} changed at ${before[i].level}`);
  }));
  assert.ok(changes > 5, 'the walk did change lights');
});
