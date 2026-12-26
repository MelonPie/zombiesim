// The field of the smooth ground (#49), and floors level with it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { V, vkey, parseVkey, columnInfo, buildingAtCell, solidVoxel, makeVoxContext } from '../shared/voxel.js';
import { valueAt, fieldAt, openHeight, touchedAt, rawHeight, GONE } from '../shared/smooth.js';
import { WORLDS, layoutOf, ctxOf, flatCtx, worldOf, places, rng } from './smoothHelpers.js';

const cell = (v) => Math.floor(v / V);

test('the sign is the block, and the surface is near its top', () => {
  for (const name of WORLDS) {
    const L = layoutOf(name), v = ctxOf(L);
    let n = 0;
    for (const [x, z] of places(L, 20000)) {
      const gx = cell(x), gz = cell(z), ci = columnInfo(v, gx, gz);
      if (ci.b) continue;
      n++;
      for (let gy = ci.tVy - 2; gy <= ci.tVy + 2; gy++) if ((valueAt(v, gx, gy, gz) >= 0) !== solidVoxel(v, gx, gy, gz)) assert.fail(`${name} ${gx},${gy},${gz}`);
      const top = (ci.tVy + 1) * V;
      assert.ok(Math.abs(openHeight(v, (gx + 0.5) * V, (gz + 0.5) * V) - top) <= 0.25 + 1e-9, `${name} middle of ${gx},${gz}`);
      const off = Math.abs(openHeight(v, x, z) - top);
      assert.ok(off <= 0.45, `${name} ${x},${z}: ${off}`);
    }
    assert.ok(n > 5000, name);
  }
});

test('level with the floors: every ground cell beside a wall', () => {
  for (const name of WORLDS) {
    const L = layoutOf(name), v = ctxOf(L);
    for (const b of Object.values(L.buildings)) {
      const q = b.vox, floor = (q.baseVy + 1) * V;
      if (q.buried) continue;
      for (let gx = q.gx0 - 1; gx <= q.gx0 + q.nx; gx++) for (let gz = q.gz0 - 1; gz <= q.gz0 + q.nz; gz++) {
        if (buildingAtCell(v, gx, gz)) continue;
        for (const [i, j] of [[0, 0], [1, 0], [0, 1], [1, 1], [0.5, 0.5]]) { const h = openHeight(v, (gx + i) * V, (gz + j) * V); assert.ok(Math.abs(h - floor) <= 0.02, `${name} ${b.id} ${gx},${gz}: ${h} at a floor of ${floor}`); }
      }
    }
  }
});

test('nothing moved but heights', () => { // from the code before #49, all of a layout without `y`, `wy` and `terrain`
  const BEFORE = {
    'survival 31802': '309ba22a583a18a1', 'survival 7': 'a9d42a3243be32af', 'village 5': 'c737da756c90e6db', 'battle 1': '44a84664ea69a073',
    story: 'b43caee272baf6c7', 'horde 7331': '1d3293b4ba7fe200', 'horde 1': '6d964a68da7b5386', 'horde 4': '8740ec1c5dfe82df',
  };
  for (const name of WORLDS) assert.equal(createHash('sha256').update(JSON.stringify(layoutOf(name), (k, v) => (k === 'y' || k === 'wy' || k === 'terrain' ? undefined : v))).digest('hex').slice(0, 16), BEFORE[name], name);
});

// the surface over a point, looked for from above
const top = (v, x, z, from) => { let lo = from, hi = from; while (fieldAt(v, x, lo, z) <= 0) { hi = lo; lo -= 0.01; } for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (fieldAt(v, x, m, z) > 0) lo = m; else hi = m; } return lo; };

test('level ground, one block: it sinks as the block empties', () => {
  const v = flatCtx();
  const near = (a, b) => assert.ok(Math.abs(a - b) <= 0.005, `${a}, not ${b}`);
  for (const [f, y] of [[1, 3.5], [0.75, 3.417], [0.5, 3.25], [0.25, 3.15]]) { v.health.set('0,6,0', f); near(top(v, 0.25, 0.25, 4), y); }
  v.health.delete('0,6,0'); v.destroyed.add('0,6,0');
  near(top(v, 0.25, 0.25, 4), 3.083);
  assert.equal(valueAt(v, 0, 6, 0), GONE);
  near(top(v, 2.25, 0.25, 4), 3.5);
});

test('the record of touched columns keeps itself', () => {
  const r = rng(3), key = () => vkey(Math.floor(r() * 12), Math.floor(r() * 5) + 3, Math.floor(r() * 12)); // rows 7 is the air over the ground
  const destroyed = new Set([key(), key(), key()]), v = flatCtx({ destroyed });
  const same = (what) => {
    const all = [...v.destroyed, ...v.health.keys()].map(parseVkey).filter((c) => c[1] <= 6);
    for (let gx = -2; gx < 14; gx++) for (let gz = -2; gz < 14; gz++) assert.equal(touchedAt(v, gx, gz), all.some((c) => Math.abs(c[0] - gx) <= 1 && Math.abs(c[2] - gz) <= 1), `${what} ${gx},${gz}`);
  };
  same('filled before');
  let last = v.smooth.version;
  for (let i = 0; i < 400; i++) {
    const k = r() < 0.5 && v.destroyed.size ? [...v.destroyed][0] : key(), how = r();
    if (how < 0.35) v.destroyed.add(k); else if (how < 0.55) v.destroyed.delete(k); else if (how < 0.9) v.health.set(k, r()); else v.health.delete(k);
    if (i % 20 === 0) same(i);
  }
  assert.ok(v.smooth.version > last + 100);
  last = v.smooth.version; v.destroyed.clear(); same('cleared'); v.health.clear(); same('all cleared');
  assert.ok(v.smooth.version > last && !v.smooth.near.size && !v.smooth.own.size);
  for (const k of ['1,6,1', '1,6,1', '4,2,4']) v.destroyed.add(k); // as applySnapshot does it
  same('refilled');
});

test('server and browser work out the same ground', () => {
  const w = worldOf('survival 7'), L = w.layout, c = w.cities[0].center, r = rng(9);
  for (let i = 0; i < 200; i++) {
    const x = c.x + (r() - 0.5) * 60, z = c.z + (r() - 0.5) * 60, ci = columnInfo(w.vctx, cell(x), cell(z));
    w.damageGround(cell(x), ci.tVy - Math.floor(r() * 2), cell(z), 10 + r() * 60);
  }
  const net = JSON.parse(JSON.stringify(w.netWorld().vox)), b = ctxOf(L);
  for (const k of net.destroyed) b.destroyed.add(k);
  for (const [k, f] of net.health) b.health.set(k, f);
  assert.ok(net.health.length > 50);
  for (let i = 0; i < 2000; i++) {
    const x = c.x + (r() - 0.5) * 60, z = c.z + (r() - 0.5) * 60, y = openHeight(b, x, z) + (r() - 0.7) * 1.5;
    if (fieldAt(w.vctx, x, y, z) !== fieldAt(b, x, y, z)) assert.fail(`${x},${y},${z}`);
  }
});

test('heights are those of the terrain, whatever is asked first', () => {
  const L = layoutOf('survival 31802'), a = ctxOf(L), b = ctxOf(L), at = places(L, 500, 4).map(([x, z]) => [cell(x), cell(z)]);
  const first = at.map((c) => rawHeight(a, ...c)), then = at.toReversed().map((c) => rawHeight(b, ...c)).reverse();
  assert.deepEqual(first, then);
  assert.ok(makeVoxContext);
});
