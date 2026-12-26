// Digging takes the smooth ground away bite by bite (#49).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { V, vkey, parseVkey, columnInfo, solidVoxel, supportY, groundSupportY, raycastGround, raycastVoxel, BEDROCK_VY } from '../shared/voxel.js';
import { fieldAt, openHeight } from '../shared/smooth.js';
import { SLAB, slabKey } from '../shared/slabs.js';
import { World } from '../server/World.js';
import { makeHuman } from '../server/Survivor.js';
import { spawnZombie, tickZombie } from '../server/Zombie.js';
import { FLAT, bareWorld, slope, worldOf, rng } from './smoothHelpers.js';

const DT = 1 / 15, DOWN = { x: 0, y: -1, z: 0 }, G = 3.5;
const ROAD = { kind: 'asphalt', w: 6, walk: 2, p: [[-20, 0.1], [20, 0.1]] };
const low = (w, x, z) => supportY(w.vctx, x, z, 60);
const blow = (w, x, y, z, d = DOWN, reach = 4) => w._damageAimedBlock({ x, y, z }, d, reach, 34);

test('two blows for half a metre of earth, eight for asphalt, and each takes something', () => {
  const w = bareWorld(FLAT, { lanes: [{ ...ROAD, walk: 0 }] }), dig = (x, z, n) => { const out = []; for (let i = 0; i < n; i++) { const y = low(w, x, z), r = blow(w, x, y + 1.5, z); assert.ok(low(w, x, z) < y - (n === 8 ? 1e-3 : 0.005), // the eighth takes the last two of 240
       `blow ${i + 1} at ${x},${z}: ${y} to ${low(w, x, z)}`); out.push([r.split(':')[1], G - low(w, x, z)]); } return out; };
  const earth = dig(0.25, 20.25, 5);
  assert.deepEqual(earth.map((e) => e[0]), ['damaged', 'broken', 'damaged', 'broken', 'damaged']);
  assert.ok(earth[2][1] >= 0.6 && earth[2][1] <= 0.75, `after three ${earth[2][1]}`); assert.ok(earth[4][1] >= 1 && earth[4][1] <= 1.2, `after five ${earth[4][1]}`);
  assert.deepEqual(dig(0.25, 0.25, 8).map((e) => e[0]), [...Array(7).fill('damaged'), 'broken']);
});

test('one gets down as fast as before, wherever on a block one stands', () => {
  // the code before took 5.0 blows for the first metre and 10.2 for the next two, with the same places and aim. The bottom of a
  // hole is round, so at its side the first metre takes a block more
  const r = rng(5), N = 150; let first = 0, more = 0;
  for (let i = 0; i < N; i++) {
    const w = bareWorld(), x = 5 + r() * V, z = 5 + r() * V; let n = 0;
    for (const deep of [1, 3]) { while (low(w, x, z) > G - deep + 0.01 && n < 99) { w._damageAimedBlock({ x, y: low(w, x, z) + 1.7, z }, { x: (r() - 0.5) * 0.1, y: -1, z: (r() - 0.5) * 0.1 }, 4, 34); n++; } if (deep === 1) { first += n; more -= n; } else more += n; }
    assert.ok(n < 99, `never gets down at ${x},${z}`);
  }
  assert.ok(first / N < 8.5 && more / N < 11.5, `${first / N} and ${more / N}`);
});

test('no blow on the ground is without effect', () => {
  const r = rng(21);
  for (const rise of [0, 0.3, 0.7, 1]) {
    const w = bareWorld(rise ? slope(rise) : FLAT); let hit = 0;
    for (let i = 0; i < 1000; i++) {
      const x = r() * 5, z = r() * 5, y = low(w, x, z) + 1.6, a = r() * 6.28, e = -1.5 + r() * 1.7, d = { x: Math.cos(a) * Math.cos(e), y: Math.sin(e), z: Math.sin(a) * Math.cos(e) };
      const at = raycastGround(w.vctx, x, y, z, d.x, d.y, d.z, 4), n = w.voxHealth.size + w.destroyed.size, was = JSON.stringify([...w.voxHealth.values()]);
      if (!at) continue;
      hit++; assert.ok(at.ground); assert.ok(Math.abs(fieldAt(w.vctx, at.x, at.y, at.z)) < 0.02);
      const res = blow(w, x, y, z, d);
      if (at.gy <= BEDROCK_VY) continue;
      assert.match(String(res), /:(damaged|broken)$/, `slope ${rise}, blow ${i}`);
      assert.ok(w.voxHealth.size + w.destroyed.size !== n || JSON.stringify([...w.voxHealth.values()]) !== was);
    }
    assert.ok(hit > 500, `${rise}: ${hit}`);
  }
});

test('sideways, up, along a wall and under a house', () => {
  const w = bareWorld();
  for (let i = 0; i < 2; i++) for (let k = 0; k < 40 && low(w, 0.25 + i * V, 0.25) > G - 1.8; k++) blow(w, 0.25 + i * V, low(w, 0.25 + i * V, 0.25) + 1.5, 0.25);
  const y = low(w, 0.75, 0.25);
  assert.ok(y < G - 1.7);
  let far = 0;
  for (let i = 0; i < 40; i++) { const h = raycastGround(w.vctx, 0.5, y + 0.6, 0.25, 1, 0, 0, 4); if (!h) break; far = h.dist; assert.ok(blow(w, 0.5, y + 0.6, 0.25, { x: 1, y: 0, z: 0 })); }
  assert.ok(far > 2.5, `a tunnel of ${far}`); assert.ok(solidVoxel(w.vctx, 4, 6, 0), 'the grass over it stays');
  const roof = () => raycastGround(w.vctx, 2.25, y + 0.5, 0.25, 0, 1, 0, 4);
  for (let i = 0; i < 30 && roof(); i++) assert.ok(blow(w, 2.25, y + 0.5, 0.25, { x: 0, y: 1, z: 0 }));
  assert.equal(roof(), null, 'a shaft up into the open');

  const h = worldOf('battle 1', { water: false }), v = Object.values(h.buildings)[0].vox, x = (v.gx0 + 4.5) * V, z = (v.gz0 - 0.5) * V, floor = (v.baseVy + 1) * V;
  for (let i = 0; i < 12; i++) blow(h, x, low(h, x, z) + 1.5, z);
  const pit = low(h, x, z); assert.ok(pit < floor - 1.5);
  assert.ok(![...h.destroyed].some((k) => { const [gx, gy, gz] = parseVkey(k); return gz >= v.gz0 && gy >= v.baseVy; }), 'the wall stands');
  for (let i = 0; i < 12; i++) blow(h, x, pit + 0.6, z, { x: 0, y: 0, z: 1 });
  const up = () => raycastGround(h.vctx, x, pit + 0.6, (v.gz0 + 1.5) * V, 0, 1, 0, 4);
  for (let i = 0; i < 20 && up().ground; i++) blow(h, x, pit + 0.6, (v.gz0 + 1.5) * V, { x: 0, y: 1, z: 0 });
  const under = up();
  assert.ok(under && !under.ground && under.gy === v.baseVy && Math.abs(under.y - v.baseVy * V) < 0.01, `the floor from below: ${JSON.stringify(under)}`);
});

test('on a slope the slab comes first from above, the earth from a hole beside it', () => {
  const w = bareWorld(slope(0.3), { lanes: [ROAD] }), x = 0.25, z = 4.25, ci = columnInfo(w.vctx, 0, 8), slab = slabKey(ci, 0, 8);
  const top = low(w, x, z); assert.ok(Math.abs(top - openHeight(w.vctx, x, z) - SLAB) < 1e-9);
  assert.equal(blow(w, x, top + 1.5, z), `${slab}:damaged`);
  const hole = columnInfo(w.vctx, 1, 8); for (const k of [0, 1]) w.destroyed.add(vkey(1, hole.tVy - k, 8));
  assert.equal(w._damageAimedBlock({ x: 0.75, y: (ci.tVy + 0.4) * V, z }, { x: -1, y: 0, z: 0 }, 2, 34), `${vkey(0, ci.tVy, 8)}:damaged`);
});

test('a blast leaves a round crater', () => {
  const w = bareWorld(); w.explode(0, G, 0);
  const deep = G - low(w, 0, 0), rim = [];
  assert.ok(deep >= 1.2 && deep <= 1.9, `${deep}`);
  for (let i = 0; i < 16; i++) { const a = (i * Math.PI) / 8; let d = 0; while (low(w, Math.sin(a) * d, Math.cos(a) * d) < G - 0.1) d += 0.02; rim.push(d); }
  assert.ok(Math.max(...rim) - Math.min(...rim) < 0.8 && Math.min(...rim) > 1, rim.map((d) => d.toFixed(2)).join(' '));
});

test('those who dig under a wall need as many bites as before', () => {
  for (const back of [false, true]) {
    const [now, before] = [false, true].map((off) => {
      const w = worldOf('horde 7331', { water: false }), b = w.buildings[w.layout.fortress], half = b.size.w / 2; w.vctx.smooth.off = off;
      const a = { x: b.pos.x + 5.25, z: b.pos.z + half + 2 }, c = { x: a.x, z: b.pos.z + half - 2.5 }, z = spawnZombie(w, null, back ? c.x : a.x, back ? c.z : a.z), [from, to] = back ? [c, a] : [a, c];
      w.zombies.clear(); w.zombies.set(z.id, z); w.groundEntity(z);
      z.order = { ...from, dig: true, from, to, surfaceFrom: 6.5, surfaceTo: 6.5, hold: false }; z.orderUntil = 1e9; z.relentless = true;
      let bites = 0; const real = w.damageVoxel.bind(w); w.damageVoxel = (...q) => { bites++; return real(...q); };
      for (let i = 0; i < 15 * 240 && z.order; i++) { w.time += DT; w.pathBudget = 3; z.attackCd -= DT; tickZombie(w, z, DT, []); w.groundEntity(z); }
      assert.equal(z.orderEnd, 'through');
      return bites;
    });
    assert.equal(now, before); assert.ok(now > 10);
  }
});

test('what stands or lies where somebody digs comes down with the ground', () => {
  const w = bareWorld(), put = (id, type, x, more = {}) => w.structures.set(id, { id, type, x, z: 0.25, rot: 0, hp: 100, maxHp: 100, ...more });
  put('lamp', 'lamppost', 0.25); put('wall', 'wall', 6.25); put('torch', 'torch', 12.25);
  w.droppedItems.set('d', { id: 'd', itemId: 'wood', qty: 1, x: 18.25, y: G + 0.3, z: 0.25 });
  const z = spawnZombie(w, null, 24.25, 0.25); z.asleep = true; w.groundEntity(z);
  for (const x of [0.25, 6.25, 12.25, 18.25, 24.25]) for (const k of [6, 5]) w.damageVoxel(Math.floor(x / V), k, 0, Infinity);
  for (let i = 0; i < 15; i++) w.tick(DT);
  for (const id of ['lamp', 'wall', 'torch']) { const s = w.structures.get(id); assert.ok(Math.abs(w.baseOf(s) - groundSupportY(w.vctx, s.x, s.z)) < 1e-6 && w.baseOf(s) < G - 0.8, id); }
  const d = w.droppedItems.get('d'); assert.ok(Math.abs(d.y - 0.3 - low(w, d.x, d.z)) < 0.03, `the item at ${d.y}`);
  assert.ok(z.y < G - 0.8 || Math.hypot(z.x - 24.25, z.z - 0.25) > 0.3, `the zombie at ${z.y}`);
});

test('a save from before: nothing is lost, what lies on the ground lies on the smooth one', () => {
  const { layout, snap, items } = JSON.parse(readFileSync(new URL('./fixtures/smoothSave.json', import.meta.url)));
  const load = (s, over) => { const w = new World(1, { layout: structuredClone(layout), wanderers: false, migration: false, water: false, populate: false }); for (const d of over) w.droppedItems.set(d.id, { ...d }); w.applySnapshot(JSON.parse(JSON.stringify(s))); return w; };
  const w = load(snap, items), again = load(w.snapshot(), w.droppedItems.values());
  for (const q of [w, again]) {
    assert.deepEqual([...q.destroyed], snap.voxDestroyed); assert.deepEqual([...q.voxHealth], snap.voxHealth);
    for (const d of q.droppedItems.values()) assert.ok(Math.abs(d.y - 0.3 - low(q, d.x, d.z)) < 0.011, `${d.id} at ${d.y}, the ground at ${low(q, d.x, d.z)}`);
  }
  assert.deepEqual([...again.droppedItems.values()], [...w.droppedItems.values()]);
  const shape = (o) => Object.fromEntries(Object.entries(o).map(([k, x]) => [k, Array.isArray(x) ? ['array', typeof x[0]] : typeof x]));
  w._restoreSurvivors.forEach((q) => makeHuman(w, q)); // as index.js does it
  assert.deepEqual(shape(w.snapshot()), shape(snap));
});

test('sight and gnawing still go by the blocks', () => {
  const w = bareWorld(slope(0.5));
  assert.ok(raycastVoxel(w.vctx, 0.25, 30, 0.25, 0, -1, 0, 40).material);
});
