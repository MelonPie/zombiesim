import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateWorld } from '../shared/worldgen.js';
import { World } from '../server/World.js';
import { modeOf } from '../server/modes.js';
import { createHash } from 'node:crypto';
import { terrainHeight } from '../shared/terrain.js';
import { surfaceVyTerrain, makeVoxContext, V, parseVkey } from '../shared/voxel.js';
import { initWater } from '../server/water.js';
import { WATER } from '../shared/constants.js';

test('the main mode is called survival, and pages from before the deploy still get in', () => {
  assert.equal(generateWorld(7).mode, 'survival');
  for (const m of ['survival', 'main', null, 'nonsense']) assert.equal(modeOf(m), 'survival', `${m}`);
  for (const m of ['horde', 'pathdebug', 'survivors', 'battle', 'longsim', 'story']) assert.equal(modeOf(m), m);
});
test('its doors stand open', () => assert.ok([...new World(7).doors.values()].every((d) => d.open)));

// ---- the ground (shared/terrain.js, `land`) ----

const LAND = {
  base: 1, amp: 3.6, bounds: { x0: -320, z0: -320, x1: 320, z1: 320 },
  ridge: { p: [[-470, 20], [-100, -10], [120, 30], [470, 0]], w: 44, h: 13, gap: [10, 5, 12] },
  hills: [{ x: 200, z: 230, rx: 70, rz: 55, h: 8 }],
  lakes: [{ x: -200, z: -120, rx: 34, rz: 26 }],
  pads: [{ x: 60, z: -180, r: 60, y: 1.25 }],
  roads: [{ p: [[60, -120], [10, -60], [10, 5], [10, 90]], w: 6, y: [1.25, 1.25, 2, 1] }],
};
const T = { sea: false, land: LAND };

test('without land the ground is what it was', () => {
  const out = [];
  for (let i = 0; i < 500; i++) out.push(terrainHeight(((i * 137) % 700) - 300 + i * 0.13, ((i * 251) % 900) - 300 + i * 0.07, 7));
  assert.equal(createHash('sha1').update(JSON.stringify(out)).digest('hex').slice(0, 10), '0410d4788b'); // from the code before
});
test('a level place is level, a lake is under water, the ridge is a ridge with a gap in it', () => {
  const h = (x, z) => terrainHeight(x, z, 7, T);
  for (let a = 0; a < 6.3; a += 0.3) for (const r of [0, 20, 45, 59]) assert.equal(h(60 + Math.cos(a) * r, -180 + Math.sin(a) * r), 1.25);
  assert.ok(h(-200, -120) < WATER.LEVEL - 2);
  assert.ok(h(-100, -10) > h(-100, 60) + 9 && h(-100, -10) > h(-100, -80) + 9);
  assert.ok(h(10, 5) < 3, `${h(10, 5)} in the gap`);
  assert.ok(h(200, 230) > 7);
  assert.ok(Math.abs(h(10, -60) - 1.25) < 0.1 && Math.abs(h(10, 48) - 1.5) < 0.1, 'the road has the height it was given');
});
test('one can walk everywhere: no step higher than a voxel, on the map and past its edge', () => {
  let worst = 0, at = null;
  for (let gx = -900; gx < 900; gx++) {
    let up = surfaceVyTerrain(gx, -901, 7, T);
    for (let gz = -900; gz < 900; gz++) {
      const here = surfaceVyTerrain(gx, gz, 7, T), d = Math.max(Math.abs(here - up), Math.abs(here - surfaceVyTerrain(gx + 1, gz, 7, T)));
      if (d > worst) { worst = d; at = [gx * V, gz * V]; }
      up = here;
    }
  }
  assert.ok(worst <= 1, `${worst} voxels at ${at}`);
});
test('the heights are worked out in under a second, once', () => {
  const land = structuredClone(LAND), t = performance.now();
  terrainHeight(0, 0, 7, { sea: false, land });
  assert.ok(performance.now() - t < 1000);
});
test('water lies in the lakes and nowhere else', () => {
  const ctx = makeVoxContext({ buildings: [], seed: 7, destroyed: new Set(), terrain: T }), water = initWater(ctx, 7, LAND.bounds), { x, z, rx, rz } = LAND.lakes[0];
  assert.ok(water.size > 5000);
  for (const k of water.keys()) { const [gx, , gz] = parseVkey(k); assert.ok(((gx * V - x) / (rx + 2)) ** 2 + ((gz * V - z) / (rz + 2)) ** 2 < 1, `water at ${gx * V},${gz * V}`); }
  assert.ok(water.has(`${x / V},${Math.floor(WATER.LEVEL / V)},${z / V}`));
});
