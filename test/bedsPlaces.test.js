// The beds of the fortress and of the bunker (#27).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../server/World.js';
import { makeHuman } from '../server/Survivor.js';
import { take } from '../server/seats.js';
import { bodyOpenAt } from '../server/combat.js';
import { findHumanPath } from '../server/path.js';
import { besideOf } from '../server/solids.js';
import { StoryRunner } from '../server/story/StoryRunner.js';
import { STORIES } from '../shared/stories/index.js';
import { placesOf } from '../shared/seats.js';
import { bedHalves, solidHit } from '../shared/solids.js';
import { generateHordeWorld, generateStoryWorld, placeXYZ } from '../shared/worldgen.js';

const quiet = { wanderers: false, migration: false, water: false, populate: false };
const beds = (w) => [...w.structures.values()].filter((s) => s.type === 'bed');
const used = (w, s) => {
  const [p] = placesOf(s), h = makeHuman(w, { name: 'P', x: p.x + Math.cos(p.yaw), z: p.z - Math.sin(p.yaw), faction: true, hp: 100 });
  Object.assign(h, { controller: 'c', y: w.baseOf(s) });
  assert.ok(take(w, h, s, 0, p), `${s.id} at ${s.x},${s.z}: cannot be used`);
  assert.equal(h.y, w.baseOf(s));
  w.handleSit(h, {});
  assert.ok(bodyOpenAt(w, h.x, h.z, false, h.y) && !w.solids.at(h.x, h.z, 0, h.y) && Math.abs(h.y - w.baseOf(s)) < 0.3, `${s.id}: left inside something`);
  w.humans.delete(h.id);
};
const gets = (w, from, x, z, y) => { const e = findHumanPath(w, from, x, z, y).path?.at(-1) || from; return Math.hypot(e.x - x, e.z - z) < 0.9; };

test('two beds in the sick room of the fortress, clear of where the horde breaks through', () => {
  for (const seed of [1, 2, 3]) {
    const w = new World(seed, { ...quiet, layout: generateHordeWorld(seed) }), F = w.buildings[w.layout.fortress], half = F.size.w / 2 - 0.5;
    assert.equal(beds(w).length, 2);
    for (const s of beds(w)) {
      const { hx, hz } = bedHalves(s.rot);
      assert.ok(s.x - hx > 2.5 && s.z - hz > 2.5 && s.x + hx < half && s.z + hz < half);
      for (const x of [s.x - hx, s.x + hx]) for (const z of [s.z - hz, s.z + hz]) {
        if (z >= 3.5 && z <= 6.5) assert.ok(half - x >= 1.5, `${x},${z}`);
        if (x >= 3.5 && x <= 6.5) assert.ok(half - z >= 1.5, `${x},${z}`);
      }
      used(w, s);
    }
    const y = w.supportHeight(0, 0, F.baseY + 1.5), from = { x: 0.25, z: 1.25, y };
    for (const c of F.containers.filter((q) => !q.car && !q.level)) { const at = besideOf(w, w.solids.get(c.id), from); assert.ok(at && gets(w, from, at.x, at.z, y), c.id); }
  }
});
test('six beds in the bunker, and everybody still gets everywhere', () => {
  const st = STORIES[0], w = new World(st.seed, { ...quiet, layout: generateStoryWorld(st.seed) });
  new StoryRunner(w, st);
  const all = beds(w), up = placeXYZ(w.layout, { x: 0, z: 0, floor: 1 }).y, within = (x0, x1) => all.filter((s) => s.x > x0 && s.x < x1 && s.z > -19 && s.z < -10);
  assert.equal(all.length, 6);
  assert.equal(within(18, 24).length, 4);
  assert.equal(within(26, 32).length, 2);
  for (const s of all) { assert.equal(s.y, up); assert.ok(s.hp < 1e6, 'no wall for the plan'); used(w, s); }
  const north = placeXYZ(w.layout, st.places.ringnorth), box = (s) => w.solids.get(`bed:${s.id}`);
  for (const id of ['bunk', 'families', 'museum']) {
    const p = placeXYZ(w.layout, st.places[id]);
    assert.ok(gets(w, north, p.x, p.z, p.y) && gets(w, p, north.x, north.z, north.y), id);
    assert.ok(!all.some((s) => solidHit(box(s), p.x, p.z, 0.45)), `${id}: a bed in the way`);
  }
  for (const b of Object.values(w.buildings)) for (const c of b.containers.filter((q) => q.level === 1)) { const at = besideOf(w, w.solids.get(c.id), north, up); assert.ok(at && gets(w, north, at.x, at.z, up), c.id); }
});
