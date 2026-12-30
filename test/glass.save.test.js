// Glass is saved, sent, found and built (#33).
import test from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../server/World.js';
import { LongSim } from '../server/longsim/Sim.js';
import { generateWorld, generateHordeWorld } from '../shared/worldgen.js';
import { houseWorld, houseLayout, allSlots, front, stateOf } from './glassHelpers.js';
import { makeHuman } from '../server/Survivor.js';
import { grantDebugLoadout } from '../server/Player.js';
import { breakPanes, cutOut } from '../server/glass.js';
import { makeVoxContext, vkey, V, floorRows } from '../shared/voxel.js';
import { loadGlass, slotAt, setSlot, CLEARED, INTACT } from '../shared/glass.js';
import { LOOT_TABLES } from '../shared/items.js';
import { BUILD_RECIPES } from '../shared/recipes.js';

const json = (o) => JSON.parse(JSON.stringify(o));
const list = (vctx) => allSlots(vctx).map((s) => `${vkey(s.gx, s.gy, s.gz)} ${s.axis} ${s.state}`).sort();
const player = (w, x, z, glass = 0) => { const h = makeHuman(w, { x, z, faction: true }); Object.assign(h, { controller: 'c', y: w.surfaceY(x, z), inventory: glass ? { glass } : {} }); return h; };
const last = (w) => w.events.at(-1).kind;

test('broken, built and cleared panes survive save and load, and a client that joins gets the same slots', () => {
  const w = houseWorld(), some = allSlots(w.vctx);
  breakPanes(w, some.slice(0, 3));
  setSlot(w.vctx, some[5].gx, some[5].gy, some[5].gz, some[5].axis, CLEARED);
  front(w, 40, 40, 3, 2, 'z');
  const again = new World(7, { layout: houseLayout(), water: false, populate: false });
  again.applySnapshot(json(w.snapshot()));
  assert.deepEqual(list(again.vctx), list(w.vctx));
  const L = json(w.netLayout()), client = makeVoxContext({ buildings: L.cities[0].buildings, seed: L.seed, destroyed: new Set(), terrain: L.terrain });
  loadGlass(client, json(w.netWorld()).vox.glass);
  assert.deepEqual(list(client), list(w.vctx));
  breakPanes(w, some.slice(6, 7));
  assert.deepEqual(loadGlass(client, json(w.netWorld(true)).vox.glass), [vkey(some[6].gx, some[6].gy, some[6].gz)], 'an update names what changed');
  assert.deepEqual(list(client), list(w.vctx));
  assert.deepEqual(loadGlass(client, []).length > 5, true);
});

test('a Survival save from before glass', () => {
  const make = () => new World(3, { layout: generateWorld(3), wanderers: false, populate: false }), w = make();
  const hit = allSlots(w.vctx).find((s) => s.state === INTACT), below = vkey(hit.gx, hit.gy - (hit.gy - w.buildings[Object.keys(w.buildings).find((id) => { const v = w.buildings[id].vox; return hit.gx >= v.gx0 && hit.gx < v.gx0 + v.nx && hit.gz >= v.gz0 && hit.gz < v.gz0 + v.nz; })].vox.baseVy - 2), hit.gz);
  w.destroyed.add(below); w.globalInventory = { wood: 12 };
  const snap = json(w.snapshot()); delete snap.glass;
  const b = make(); b.applySnapshot(snap);
  assert.deepEqual(b.globalInventory, { wood: 12 });
  assert.equal(b.structures.size, w.structures.size);
  assert.equal(slotAt(b.vctx, hit.gx, hit.gy, hit.gz), null);
  const gone = list(w.vctx).length - list(b.vctx).length;
  assert.ok(gone >= 3 && gone <= 6, `${gone}`);
  const c = make(); c.applySnapshot(json(b.snapshot())); // and it stays that way
  assert.deepEqual(list(c.vctx), list(b.vctx));
});

test('a /longsim run from before glass has none, and still none after the next save and load', () => {
  const sim = new LongSim({ seed: 5 });
  assert.ok(allSlots(sim.world.vctx).length > 100);
  const snap = json(sim.snapshot()), next = new LongSim({ saved: snap });
  assert.deepEqual(list(next.world.vctx), list(sim.world.vctx));
  const old = json(snap); delete old.glass;
  const a = new LongSim({ saved: old });
  assert.equal(allSlots(a.world.vctx).length, 0);
  assert.ok(json(a.world.netLayout()).cities[0].buildings.every((b) => !b.glass));
  const b = new LongSim({ saved: json(a.snapshot()) });
  assert.equal(allSlots(b.world.vctx).length, 0);
});

test('a doorway they knock through the house wall has no glass left in it', () => {
  const sim = new LongSim({ seed: 5 }), w = sim.world;
  let n = 0;
  for (const k of Object.keys(sim.plans.annexes)) {
    const cells = sim.plans.doorCells(k); if (!cells.length) continue;
    n++;
    for (const c of cells) w.destroyed.add(c);
    cutOut(w, cells);
    for (const c of cells) assert.equal(slotAt(w.vctx, ...c.split(',').map(Number)), null);
    for (const [x, , z] of cells.map((c) => c.split(',').map(Number))) assert.ok(!w.isSolid((x + 0.5) * V, (z + 0.5) * V), `${k}`);
  }
  assert.ok(n > 0);
});

test('placing', () => {
  const w = houseWorld(), b = w.buildings['g-b0'].vox, h = player(w, 18, 18, 1);
  const put = (x, z, rot = 0, by = h) => { w.events.length = 0; w.handlePlace(by, { recipeId: 'glass', x, z, rot }); };
  assert.deepEqual(BUILD_RECIPES.glass.cost, { glass: 1 });
  put(20.3, 20.3); assert.equal(last(w), 'place'); assert.equal(h.inventory.glass, undefined);
  w.globalInventory.glass = 9;
  put(20.3, 20.3); assert.equal(w.globalInventory.glass, 8);
  const col = allSlots(w.vctx).filter((s) => s.gx === 40 && s.gz === 40);
  assert.deepEqual(col.map((s) => [s.gy * V, s.axis, s.state]).sort((p, q) => p[0] - q[0]), [[w.surfaceY(18, 18), 'x', INTACT], [w.surfaceY(18, 18) + V, 'x', INTACT]]);
  put(22.3, 20.3, Math.PI / 2); assert.equal(slotAt(w.vctx, 44, col[0].gy < col[1].gy ? col[0].gy : col[1].gy, 40).axis, 'z');
  // a window is mended, whatever way it was turned
  const pane = allSlots(w.vctx).filter((s) => s.gz === b.gz0).sort((p, q) => p.gx - q.gx || p.gy - q.gy)[1];
  breakPanes(w, [pane]);
  put((pane.gx + 0.5) * V, (pane.gz + 0.5) * V, Math.PI / 2);
  assert.equal(stateOf(w, pane), INTACT); assert.equal(slotAt(w.vctx, pane.gx, pane.gy, pane.gz).axis, 'x');
  assert.equal(w.structures.size, 0);
  // upstairs, on the floor one stands on
  const f = new World(5, { layout: generateHordeWorld(5), wanderers: false, water: false, populate: false }), fort = f.buildings[f.layout.fortress], y = (fort.vox.baseVy + floorRows(fort)[1] + 1) * V;
  const up = player(f, 0.25, 0.25, 1); up.y = y;
  f.handlePlace(up, { recipeId: 'glass', x: 3.2, z: 3.2, rot: 0 });
  assert.equal(slotAt(f.vctx, 6, Math.round(y / V), 6)?.state, INTACT);
});

test('placing refuses and costs nothing', () => {
  const w = houseWorld(), b = w.buildings['g-b0'].vox, h = player(w, 18, 18);
  const put = (x, z) => { w.events.length = 0; w.handlePlace(h, { recipeId: 'glass', x, z, rot: 0 }); return last(w); };
  assert.equal(put(20.3, 20.3), 'cantAfford');
  h.inventory.glass = 6;
  assert.equal(put((b.doors[0].c0 + 0.5) * V, (b.gz0 + b.nz - 0.5) * V), 'placeBlocked', 'a doorway');
  assert.equal(put((b.gx0 + 0.5) * V, (b.gz0 + 0.5) * V), 'placeBlocked', 'a wall');
  assert.equal(put(18, 18), 'placeBlocked', 'where one stands');
  const z = makeHuman(w, { x: 22.25, z: 22.25 }); w.groundEntity(z);
  assert.equal(put(22.25, 22.25), 'placeBlocked', 'where somebody stands');
  w.structures.set('s1', { id: 's1', type: 'wall', x: 24.25, z: 24.25, rot: 0, hp: 100 });
  assert.equal(put(24.25, 24.25), 'placeBlocked', 'where something stands');
  w.destroyed.add(vkey(60, Math.round(w.surfaceY(30.25, 30.25) / V) - 1, 60));
  for (let i = 0; i < 6; i++) put(26.25, 20.25);
  assert.equal(h.inventory.glass, undefined);
  h.inventory.glass = 1;
  assert.equal(put(26.25, 20.25), 'placeBlocked', 'three metres are the end');
  assert.equal(h.inventory.glass, 1);
  h.dead = true; w.events.length = 0; w.handlePlace(h, { recipeId: 'glass', x: 30, z: 20, rot: 0 }); assert.equal(w.events.length, 0);
});

test('a pane for free takes no glass and still needs its place', () => {
  const w = houseWorld(), h = player(w, 18, 18, 1), put = () => { w.events.length = 0; w.handlePlace(h, { recipeId: 'glass', x: 20.3, z: 20.3, rot: 0 }, { free: true }); return last(w); };
  assert.equal(put(), 'place'); assert.equal(h.inventory.glass, 1);
  delete h.inventory.glass;
  for (let i = 0; i < 5; i++) assert.equal(put(), 'place');
  assert.equal(put(), 'placeBlocked', 'three metres are the end');
});

test('nobody starts with glass', () => {
  const w = houseWorld(), h = player(w, 18, 18);
  grantDebugLoadout(w, h);
  assert.ok(w.globalInventory.wood > 0);
  assert.equal(w.globalInventory.glass, undefined); assert.ok(!h.belt.some((s) => s?.id === 'glass'));
});

test('glass turns up', () => {
  const w = houseWorld();
  for (const type of ['cupboard', 'fridge', 'shelf', 'cooler', 'car']) {
    let all = 0, glass = 0;
    for (let i = 0; i < 2000; i++) for (const [id, n] of w._rollLoot(type)) { all++; if (id === 'glass') { glass++; assert.ok(n >= 2 && n <= 4); } }
    assert.ok(glass / all > 0.1 && glass / all < 0.25, `${type} ${glass / all}`);
  }
  assert.ok(!LOOT_TABLES.toolbox.some((e) => e[0] === 'glass'));
});
