// Nobody notices a kerb while walking (#45): over it and back, into the houses, and what stands on a pavement.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateWorld } from '../shared/survival.js';
import { generateSurvivorWorld } from '../shared/worldgen.js';
import { V, vkey, groundSupportY, standsAt, columnInfo, surfaceVyTerrain } from '../shared/voxel.js';
import { SLAB, slabTop } from '../shared/slabs.js';
import { PLAYER, ZOMBIE, structHalf } from '../shared/constants.js';
import { World } from '../server/World.js';
import { makeHuman } from '../server/Survivor.js';
import { spawnZombie } from '../server/Zombie.js';
import { moveToward } from '../server/combat.js';
import { findPath, findHumanPath } from '../server/path.js';

const DT = 1 / 15, LAYOUT = generateWorld(31802);
const town = () => new World(31802, { layout: structuredClone(LAYOUT), wanderers: false, migration: false, water: false, populate: false });
const blockTop = (w, x, z) => (surfaceVyTerrain(Math.floor(x / V), Math.floor(z / V), w.seed, w.layout.terrain) + 1) * V;
const up = (w, x, z) => slabTop(w.vctx, columnInfo(w.vctx, Math.floor(x / V), Math.floor(z / V)), x, z);
const player = (w, x, z) => Object.assign(makeHuman(w, { x, z, name: 'P', faction: true, hp: 1e9 }), { controller: 'c', y: groundSupportY(w.vctx, x, z), grounded: true, yaw: 0 });
const X = 24, FROM = -141, TO = -136; // from the road over the kerb and the pavement onto the grass

test('the way of these tests leads over a kerb', () => {
  const w = town();
  assert.deepEqual([FROM, -139, TO].map((z) => up(w, X, z)), [0, SLAB, 0]);
});

for (const [name, msg, speed] of [['walking', {}, PLAYER.WALK_SPEED], ['sprinting', { sprint: 1 }, PLAYER.MOVE_SPEED], ['crouched', { crouch: 1 }, PLAYER.CROUCH_SPEED]]) test(`a player ${name} over the kerb and back`, () => {
  const w = town(), h = player(w, X, FROM);
  for (const [to, dz] of [[TO, 1], [FROM, -1]]) {
    let n = 0;
    while ((to - h.z) * dz > 0 && n++ < 200) {
      const z = h.z;
      w.handleInput(h, { move: { x: 0, z: dz }, ...msg }); w.applyControlledInput(h, DT);
      assert.ok((h.z - z) * dz > speed * DT * 0.5, `held up at ${h.z}`);
      if (h.grounded) assert.ok(Math.abs(h.y - groundSupportY(w.vctx, h.x, h.z)) < 0.02, `${h.y} at ${h.z}`);
    }
    assert.ok(n < 200);
    for (let i = 0; i < 8; i++) { w.handleInput(h, { move: { x: 0, z: 0 }, ...msg }); w.applyControlledInput(h, DT); }
    assert.ok(Math.abs(h.y - groundSupportY(w.vctx, h.x, h.z)) < 1e-6);
  }
});

for (const kind of ['zombie', 'crawling zombie', 'survivor']) test(`a ${kind} over the kerb and back`, () => {
  const w = town(), e = kind === 'survivor' ? makeHuman(w, { x: X, z: FROM, faction: true }) : spawnZombie(w, null, X, FROM);
  if (kind === 'crawling zombie') e.crawl = true;
  w.groundEntity(e);
  const speed = e.crawl ? ZOMBIE.CRAWL_SPEED : ZOMBIE.CHASE_SPEED;
  for (const to of [TO, FROM]) {
    let n = 0;
    while (Math.abs(to - e.z) > speed * DT && n++ < 400) {
      const z = e.z;
      moveToward(w, e, X, to, speed, DT); w.groundEntity(e);
      assert.ok(Math.abs(e.z - z) > speed * DT * 0.5, `held up at ${e.z}`);
      assert.ok(Math.abs(e.y - groundSupportY(w.vctx, e.x, e.z)) < 1e-6, `${e.y} at ${e.z}`);
    }
    assert.ok(n < 400);
  }
});

// the doors with a paved step in front, and the ways in and out of them
function doorsteps(w) {
  const out = [];
  for (const d of w.doors.values()) {
    const at = (m, side = 0) => (d.axis === 'z' ? { x: d.x + side, z: d.z + d.side * m } : { x: d.x + d.side * m, z: d.z + side }), a = at(1), b = w.buildings[d.buildingId];
    if (up(w, a.x, a.z) && b.vox.surfaceVy !== undefined) out.push({ d, b, at });
  }
  return out;
}

test('a way into a house costs what it did, and leads through the same cells', () => {
  const w = town(), steps = doorsteps(w), slabs = w.vctx.slabs, dear = [];
  assert.ok(steps.length > 40, `${steps.length} doors`);
  const both = (from, to, y) => [findPath(w, { ...from, y, kind: 'zombie' }, to.x, to.z), findHumanPath(w, { ...from, y, kind: 'human' }, to.x, to.z)];
  for (const [n, { d, at }] of steps.entries()) {
    const from = at(5, (n % 3) - 1), to = at(-1.2);
    if (w.isSolid(from.x, from.z)) continue;
    const now = both(from, to, groundSupportY(w.vctx, from.x, from.z));
    w.vctx.slabs = null; const before = both(from, to, blockTop(w, from.x, from.z)); w.vctx.slabs = slabs;
    const cells = (r) => { const p = r?.path || r; return Array.isArray(p) ? p.map((q) => `${q.x},${q.z}${q.chew ? 'c' : ''}${q.crawl ? 'l' : ''}`).join(' ') : String(p); };
    now.forEach((r, i) => { if (cells(r) !== cells(before[i])) dear.push(`${d.id} ${i}: ${cells(before[i])} -> ${cells(r)}`); });
  }
  assert.deepEqual(dear, []);
});

test('a wall costs from a pavement what it costs from the grass', () => {
  // shut in a room behind the wall beside the door: the way through leads over the step
  const w = town(), slabs = w.vctx.slabs, wrong = [];
  for (const { d, at } of doorsteps(w).slice(0, 30)) {
    d.open = false; d.hp = 1e5;
    const from = at(1.2), to = at(-1.2);
    const go = (y) => findPath(w, { ...from, y, kind: 'zombie' }, to.x, to.z);
    const sum = (r) => JSON.stringify((r?.path || r || []).map?.((q) => [q.x, q.z, !!q.chew, !!q.crawl]) ?? null);
    const now = sum(go(groundSupportY(w.vctx, from.x, from.z)));
    w.vctx.slabs = null; const before = sum(go(blockTop(w, from.x, from.z))); w.vctx.slabs = slabs;
    if (now !== before) wrong.push(`${d.id}: ${before} -> ${now}`);
  }
  assert.deepEqual(wrong, []);
});

test('zombies go into the houses over the step', () => {
  const w = town(), late = [];
  for (const { d, b, at } of doorsteps(w).filter((_, i) => i % 6 === 0)) {
    w.zombies.clear(); w.humans.clear(); d.open = true;
    const from = at(5), to = at(-1.2);
    if (w.isSolid(from.x, from.z) || w.isSolid(to.x, to.z)) continue;
    const z = spawnZombie(w, null, from.x, from.z), h = player(w, to.x, to.z); w.groundEntity(z); z.relentless = true; h.maxHp = 1e9;
    let i = 0; while (i++ < 15 * 15 && Math.hypot(z.x - to.x, z.z - to.z) > 1.7) w.tick(DT); // from there it bites
    if (i >= 15 * 15) late.push(`${b.id}: ${Math.hypot(z.x - to.x, z.z - to.z).toFixed(1)} m left`);
  }
  assert.deepEqual(late, []);
});

test('whoever crouches on a slab still fits through a hole two blocks high, and is not lifted out of it', () => {
  // a bare house on a paved square, and a hole in the middle of its north wall
  for (const paved of [false, true]) {
    const layout = generateSurvivorWorld(7, 't', true), b = Object.values(layout.buildings)[0], { gx0, gz0, nx, baseVy } = b.vox;
    b.containers.length = 0;
    if (paved) layout.paint = [[gx0 * V - 4, gz0 * V - 4, (gx0 + nx) * V + 4, gz0 * V, 'paving']];
    const w = new World(7, { layout, wanderers: false, migration: false, water: false, populate: false }), gx = gx0 + 6, x = (gx + 0.5) * V, z = gz0 * V - 1;
    assert.equal(up(w, x, z), paved ? SLAB : 0); assert.equal(blockTop(w, x, z), (baseVy + 1) * V, 'level ground');
    for (const i of [-1, 0, 1]) for (const k of [1, 2]) w.destroyed.add(vkey(gx + i, baseVy + k, gz0));
    const h = player(w, x, z);
    const go = (dir, crouch, n) => { for (let i = 0; i < n; i++) { w.handleInput(h, { move: { x: 0, z: dir }, ...(crouch ? { crouch: 1 } : {}) }); w.applyControlledInput(h, DT); } };
    go(1, false, 20); assert.ok(h.z < gz0 * V, 'not upright');
    go(1, true, 25); assert.ok(h.z > gz0 * V + 1, `paved ${paved}: ${(h.z - gz0 * V).toFixed(2)}`);
    go(-1, true, 30); assert.ok(h.z < gz0 * V - 0.5, `paved ${paved}, and out: ${(h.z - gz0 * V).toFixed(2)}`);
    const y = groundSupportY(w.vctx, x, z), from = findPath(w, { x, z, y, kind: 'zombie' }, x, gz0 * V + 1.5);
    assert.ok(from?.some?.((q) => q.crawl) ?? from?.path?.some((q) => q.crawl), `paved ${paved}: a crawler finds it`);
  }
});

test('lamps, benches and bus stops stand on the slab', () => {
  const w = town(); let n = 0;
  for (const s of w.structures.values()) {
    if (s.y !== undefined || !up(w, s.x, s.z)) continue;
    n++; assert.ok(Math.abs(w.baseOf(s) - standsAt(w.vctx, s.x, s.z, structHalf(s.type))) < 1e-9 && w.baseOf(s) > blockTop(w, s.x, s.z) - 0.4, s.id);
  }
  assert.ok(n > 20, `${n} things`);
});

test('things and bodies with a height of their own that the world is made with are not in the slab', () => {
  const w = town();
  for (const s of w.structures.values()) if (s.y !== undefined && up(w, s.x, s.z)) assert.ok(s.y < blockTop(w, s.x, s.z) - 1 || s.y >= blockTop(w, s.x, s.z) + SLAB - 1e-9, `${s.id} ${s.type}`);
});
