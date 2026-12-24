// The dead and glass (#33): one blow, and the ways they choose are those they chose before.
import test from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../server/World.js';
import { generateWorld, generateHordeWorld } from '../shared/worldgen.js';
import { houseWorld, front, allSlots, whole } from './glassHelpers.js';
import { spawnZombie } from '../server/Zombie.js';
import { makeHuman } from '../server/Survivor.js';
import { findPath } from '../server/path.js';
import { HordeBrain } from '../server/HordeBrain.js';
import { windowCell, V } from '../shared/voxel.js';
import { setSlot, INTACT, BROKEN } from '../shared/glass.js';

const quiet = { wanderers: false, migration: false, water: false, populate: false };

for (let part = 0; part < 4; part++) test(`the way into a glazed house is the way into the same house without glass (${part + 1}/4)`, () => {
  for (let seed = 1 + part * 3; seed <= 3 + part * 3; seed++) {
    const [a, b] = [true, false].map((glass) => {
      const L = generateWorld(seed); if (!glass) for (const x of Object.values(L.buildings)) delete x.glass;
      const w = new World(seed, { layout: L, ...quiet }); whole(w.vctx); for (const d of w.doors.values()) d.open = false; return w;
    });
    const ids = Object.keys(a.buildings).filter((id) => a.buildings[id].glass), pick = Array.from({ length: 5 }, (_, i) => ids[Math.floor(((i + 0.5) * ids.length) / 5)]);
    for (const id of pick) {
      const { pos, size } = a.buildings[id], [gx, gz] = a.buildings[id].spots?.[0] || [pos.x, pos.z];
      for (const [sx, sz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const ways = [a, b].map((w) => findPath(w, { kind: 'zombie', id: 'q', x: pos.x + sx * (size.w / 2 + 2), z: pos.z + sz * (size.d / 2 + 2), relentless: true }, gx, gz));
        assert.deepEqual(ways[0], ways[1], `${seed} ${id} ${sx},${sz}`);
      }
    }
  }
});

test('with the doors of the house made of 1e5 hp it gnaws in under a window and gets in', () => {
  const took = [true, false].map((glass) => {
    const w = houseWorld({ glass }), v = w.buildings['g-b0'].vox, x = (v.gx0 + 4) * V, z0 = v.gz0 * V;
    for (const d of w.doors.values()) d.hp = 1e5;
    for (let gx = v.gx0; gx < v.gx0 + v.nx; gx++) for (let gy = v.baseVy + 1; gy < v.baseVy + 6; gy++) if (gx !== v.gx0 + 3 && gx !== v.gx0 + 4) w.voxHealth.set(`${gx},${gy},${v.gz0}`, 1e4);
    const z = spawnZombie(w, null, x - 0.2, z0 - 1.5), h = makeHuman(w, { x, z: z0 + 3, faction: true, hp: 1e6 });
    z.relentless = true; h.spectator = false; h.controller = 'c'; h.y = (v.baseVy + 1) * V;
    for (let i = 0; i < 15 * 240; i++) { w.tick(1 / 15); if (z.z > z0 + 1) return i / 15; }
    return Infinity;
  });
  assert.ok(took[0] < Infinity && took[1] < Infinity, `${took}`);
  assert.ok(took[0] < took[1] * 1.25 + 2, `${took}`);
});

test('a box of glass, 3 x 3 m and 3 rows high, holds a zombie up for one blow', () => {
  for (const start of [[20.5, 16], [16, 20.7], [16.5, 16.5], [25, 21.2], [20.1, 26]]) {
    const w = houseWorld(), h = makeHuman(w, { x: 20.5, z: 20.5, faction: true });
    front(w, 38, 38, 6, 3); front(w, 38, 43, 6, 3); front(w, 38, 39, 4, 3, 'z'); front(w, 43, 39, 4, 3, 'z');
    Object.assign(h, { controller: 'c', y: w.surfaceY(20.5, 20.5), hp: 1e4 });
    const z = spawnZombie(w, null, ...start); z.relentless = true;
    let touched = null, bitten = null;
    for (let i = 0; i < 15 * 20 && bitten === null; i++) {
      w.tick(1 / 15);
      if (touched === null && Math.max(Math.abs(z.x - 20.5), Math.abs(z.z - 20.5)) < 2.1) touched = i;
      if (h.hp < 1e4) bitten = i;
    }
    assert.ok(bitten !== null && (bitten - touched) / 15 < 6, `${start}: ${touched} ${bitten}`);
    assert.ok(allSlots(w.vctx).some((s) => s.state === BROKEN && s.gx >= 38));
  }
});

for (const tactic of ['breach', 'tunnel', 'door']) test(`a ${tactic} order at a wall whose windows players have glazed`, () => {
  for (const side of ['north', 'south', 'east', 'west']) {
    const w = new World(5, { layout: generateHordeWorld(5), ...quiet }), b = w.buildings[w.layout.fortress], v = b.vox;
    let n = 0;
    for (let gx = v.gx0; gx < v.gx0 + v.nx; gx++) for (let gz = v.gz0; gz < v.gz0 + v.nz; gz++) for (let k = 1; k < 7; k++) { const axis = windowCell(b, gx, v.baseVy + k, gz); if (axis) { setSlot(w.vctx, gx, v.baseVy + k, gz, axis, INTACT); n++; } }
    assert.ok(n > 40);
    const h = makeHuman(w, { x: 0, z: 0, faction: true }); Object.assign(h, { controller: 'c', input: {}, belt: [], hp: 1e9, maxHp: 1e9 });
    const brain = new HordeBrain(w, { readCfg: async () => ({ enabled: false }) }), v2 = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0] }[side];
    brain.plans = [{ id: 0, leader: 'L', side, tactic, move: 'straight', text: 't' }]; brain.factions = [{ released: false, since: 0, staged: 0 }];
    const z = spawnZombie(w, null, v2[0] * 40, v2[1] * 40); z.relentless = true; z.faction = 0; z.obey = 1; w.groundEntity(z);
    let got = false;
    for (let i = 0; i < 15 * 260 && !got; i++) { brain.tick(1 / 15); w.tick(1 / 15); w.events.length = 0; got = Math.abs(z.x) < 10.4 && Math.abs(z.z) < 10.4; }
    if (tactic !== 'door') for (const d of w.doors.values()) assert.equal(d.hp, 150, `${tactic} ${side}: a door was damaged`);
    assert.ok(got, `${tactic} ${side}`);
  }
});
