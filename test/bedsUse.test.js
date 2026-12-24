// Every bed of twelve worlds of Survival is lain in and left again (#27).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../server/World.js';
import { makeHuman } from '../server/Survivor.js';
import { take } from '../server/seats.js';
import { bodyOpenAt } from '../server/combat.js';
import { placesOf } from '../shared/seats.js';
import { solidHit } from '../shared/solids.js';
import { generateWorld } from '../shared/worldgen.js';

const DT = 1 / 15, SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const quiet = { wanderers: false, migration: false, water: false, populate: false };
const player = (w, x, z, y) => { const h = makeHuman(w, { name: 'P', x, z, faction: true, hp: 100 }); w.humans.set(h.id, h); return Object.assign(h, { controller: 'c', yaw: 0, y }); };
const beds = (w) => [...w.structures.values()].filter((s) => s.type === 'bed');

for (const seed of SEEDS) test(`every bed can be used and left again (seed ${seed})`, () => {
  const layout = generateWorld(seed), w = new World(seed, { ...quiet, layout }), all = beds(w);
  assert.equal(all.length, layout.beds.length);
  for (const s of all) {
    const [p] = placesOf(s), h = player(w, p.x + Math.cos(p.yaw), p.z - Math.sin(p.yaw), w.baseOf(s));
    assert.ok(take(w, h, s, 0, p), `${s.id} at ${s.x},${s.z}: cannot be used`);
    w.handleSit(h, {});
    assert.ok(!solidHit(w.solids.get(`bed:${s.id}`), h.x, h.z) && bodyOpenAt(w, h.x, h.z, false, h.y), `${s.id}: left inside something`);
    const at = { x: h.x, z: h.z, y: h.y };
    assert.ok([0, 1, 2, 3].some((k) => { Object.assign(h, at); for (let i = 0; i < 8; i++) { h.input = { x: Math.sin(k * Math.PI / 2), z: Math.cos(k * Math.PI / 2) }; w.applyControlledInput(h, DT); } return Math.hypot(h.x - at.x, h.z - at.z) > 0.5; }), `${s.id}: stuck`);
    w.humans.delete(h.id);
  }
});
