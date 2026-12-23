import test from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../server/World.js';
import { makeRng } from '../shared/worldgen.js';
import { findHumanPath } from '../server/path.js';
import { SIM } from '../shared/longsimDefs.js';
import { townBuilding, churchPlan, churchPews, lodgePlan, lonelyPlan } from '../shared/townBuildings.js';
import { bareLayout } from './longsimHelpers.js';

const worldOf = (layout, seed = 7) => new World(seed, { layout, wanderers: false, migration: false, water: false, populate: false });
// a path that ends beside (x, z), or how far away it ended
const endsAt = (w, from, x, z) => { const r = findHumanPath(w, { ...from, y: 3.5 }, x, z), e = r.path?.at(-1) || from; return Math.hypot(e.x - x, e.z - z); };

test('church, hunting lodge and lonely house: whatever way the door looks, everything in them can be walked to', () => {
  const kinds = {
    church: { W: 12, D: 22, height: 6, wall: 'brick', draw: churchPlan, extra: churchPews }, lodge: { W: 10, D: 8, draw: lodgePlan }, lonely: { W: 12, D: 10, draw: lonelyPlan },
  };
  for (const [kind, k] of Object.entries(kinds)) for (const door of [{ axis: 'z', side: 1 }, { axis: 'z', side: -1 }, { axis: 'x', side: 1 }, { axis: 'x', side: -1 }]) for (const seed of [1, 2, 3]) {
    const L = bareLayout(7), rng = makeRng(seed * 977);
    const b = townBuilding(rng, { id: 'b', number: 1, kind, name: kind, x: 60, z: 60, door, ...k, draw: (a, c) => k.draw(a, c, rng) }, 7, L.terrain);
    L.buildings.b = b; L.cities[0].buildings.push(b);
    const w = worldOf(L);
    for (const [i, p] of b.props.entries()) w.structures.set(`p${i}`, { id: `p${i}`, type: 'prop', x: p.x, z: p.z, rot: p.rot, hp: 100, town: true });
    const d = [...w.doors.values()].find((x) => x.buildingId === 'b'), n = d.axis === 'z' ? { x: 0, z: d.side } : { x: d.side, z: 0 }, from = { x: d.x + n.x * 1.6, z: d.z + n.z * 1.6 };
    const what = `${kind} ${door.axis}${door.side} ${seed}`;
    assert.ok(b.containers.length >= { church: 2, lodge: 3, lonely: 7 }[kind], `${what}: ${b.containers.length} containers`);
    for (const c of b.containers) { const p = w._containerWorld(b, c); assert.ok(endsAt(w, from, p.x, p.z) < 1.6, `${what} ${c.type}`); }
    assert.ok(b.spots.length >= 2, `${what}: ${b.spots.length} places for the dead`);
    for (const [x, z] of b.spots) assert.ok(endsAt(w, from, x, z) < 1.2, `${what} spot ${x},${z}`);
    if (kind === 'lodge') assert.ok(b.containers.some((c) => c.type === 'gunlocker'));
    if (kind === 'church') assert.ok(b.props.filter((p) => p.look === 'pew').length >= 12 && b.vox.ny >= 12);
  }
  for (const k of ['church', 'lodge', 'lonely', 'next']) assert.ok(SIM.LURK[k], k);
});
