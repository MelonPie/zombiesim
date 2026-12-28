// Whoever is sent to a base from afar gets there (server/homeward.js, #69).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../server/World.js';
import { makeHuman } from '../server/Survivor.js';
import { bodyOpenAt } from '../server/combat.js';
import { setOrder } from '../server/survivorAI.js';
import { inBase } from '../shared/bases.js';
import { lineDist } from '../shared/lanes.js';
import { generateSurvivorWorld, generateWorld, makeRng } from '../shared/worldgen.js';

const DT = 1 / 15;
const quiet = { wanderers: false, migration: false, water: false, populate: false, bases: true };
const make = () => new World(7, { ...quiet, layout: generateSurvivorWorld(7, 't', false) });
const crew = (w, x, z, more = {}) => { const h = makeHuman(w, { name: `C${w.humans.size}`, x, z, faction: true, hp: 100 }); w.groundEntity(h); return Object.assign(h, more); };
const base = (w, x, z, id = 'm') => { w.structures.set(id, { id, type: 'base', name: id, x, z, rot: 0, hp: 200, buildingId: null }); return w.structures.get(id); };
const run = (w, s, each) => { for (let t = 0; t < s; t += DT) { w.tick(DT); w.events.length = 0; if (each?.(t)) return t; } return null; };

// The real map: a marker beside a house of the village, people 150 to 200 m off, on the roads and far from any.
for (const seed of [7, 21, 58]) test(`150 m through the real map, seed ${seed}`, () => {
  const L = generateWorld(seed), w = new World(seed, { ...quiet, layout: L }), rng = makeRng(seed * 31);
  const free = (x, z) => bodyOpenAt(w, x, z) && !w.waterAt(x, z, 1) && !w.solids.at(x, z, 0.5);
  const house = L.cities.find((c) => c.id === 'village').buildings.find((b) => b.kind === 'house');
  let at = null;
  for (let r = Math.max(house.size.w, house.size.d) / 2 + 2; !at; r += 0.5) for (let a = 0; a < 6.2 && !at; a += 0.4) { const x = house.pos.x + Math.sin(a) * r, z = house.pos.z + Math.cos(a) * r; if (free(x, z)) at = { x, z }; }
  const b = base(w, at.x, at.z), hs = [];
  const road = (x, z) => Math.min(...L.streets.map(([x0, z0, x1, z1]) => lineDist([[x0, z0], [x1, z1]], x, z)));
  for (const fits of [(d) => d < 6, (d) => d < 6, (d) => d > 25, (d) => d > 25, (d) => d > 25]) for (let i = 0; ; i++) {
    assert.ok(i < 5000, 'a place to start');
    const a = rng() * Math.PI * 2, r = 150 + rng() * 50, x = b.x + Math.sin(a) * r, z = b.z + Math.cos(a) * r;
    if (Math.abs(x) > 290 || Math.abs(z) > 290 || !free(x, z) || !fits(road(x, z))) continue;
    hs.push(crew(w, x, z, { homeBase: b.id, from: [Math.round(x), Math.round(z)] })); break;
  }
  const late = new Set(hs);
  run(w, 240, () => { for (const h of late) if (inBase(b, h.x, h.z)) late.delete(h); return !late.size; });
  assert.deepEqual([...late].map((h) => `${h.from} is at ${h.x.toFixed()}, ${h.z.toFixed()} (${h.mind}), the marker at ${b.x.toFixed()}, ${b.z.toFixed()}`), []);
});

test('nobody gets in: they try and rest in turn, and come once there is a gap', () => {
  const w = make(), b = base(w, 0, 0), h = crew(w, 25, 0, { homeBase: b.id }), minds = [];
  for (let i = -15; i <= 15; i++) for (const [x, z] of [[i, -15], [i, 15], [-15, i], [15, i]]) w.structures.set(`w${x},${z}`, { id: `w${x},${z}`, type: 'wall', x, z, rot: 0, hp: 1e9, maxHp: 1e9 });
  run(w, 120, () => { if (minds.at(-1) !== h.mind) minds.push(h.mind); });
  assert.ok(minds.length >= 4 && minds.every((m) => m === 'home' || m === 'idle'), minds.join(' '));
  for (const z of [-1, 0, 1]) w.structures.delete(`w15,${z}`);
  assert.ok(run(w, 90, () => inBase(b, h.x, h.z)) !== null);
});

test('no road: over open ground', () => {
  const w = make(), b = base(w, 0, 0), h = crew(w, 100, 10, { homeBase: b.id });
  assert.ok(!w.layout.streets);
  assert.ok(run(w, 60, () => inBase(b, h.x, h.z)) !== null, `${h.x}, ${h.z}`);
  run(w, 5); assert.equal(h.mind, 'idle'); assert.ok(inBase(b, h.x, h.z));
});

test('the way is given up at once', () => {
  for (const why of ['follow', 'gone']) {
    const w = make(), b = base(w, 0, 0), h = crew(w, 60, 0, { homeBase: b.id });
    run(w, 5); assert.equal(h.mind, 'home');
    if (why === 'gone') w.structures.delete(b.id);
    else assert.ok(setOrder(w, crew(w, h.x + 3, 0, { controller: 'c', username: 'Ann' }), h, 'follow'));
    run(w, DT); assert.notEqual(h.mind, 'home', why);
  }
});
