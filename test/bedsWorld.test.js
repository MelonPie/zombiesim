// The beds that stand in the worlds from the start (#27): shared/beds.js, server/furnish.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { World } from '../server/World.js';
import { bedBox, containerBox, solidHit } from '../shared/solids.js';
import { lookAt } from '../shared/settle.js';
import { makeVoxContext, V } from '../shared/voxel.js';
import { generateWorld, generateHordeWorld, generateVillageWorld } from '../shared/worldgen.js';

const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const quiet = { wanderers: false, migration: false, water: false, populate: false };
const worlds = new Map(), L = (seed) => { if (!worlds.has(seed)) worlds.set(seed, generateWorld(seed)); return worlds.get(seed); };
const inRoom = (b, [x0, z0, x1, z1]) => b.x > x0 && b.x < x1 && b.z > z0 && b.z < z1;
const beds = (w) => [...w.structures.values()].filter((s) => s.type === 'bed');

// Taken from the code before there were beds: nothing else in a world of a seed may change, or saves no longer fit.
const WAS = {
  survival: '9550daeb8ffa1725 00163ace4584814b 27e1c2ddd83df7a8 41211f57115c662a 06be69705950aabf c21aee4cdd29cbbb db8742f08340d45f 7f4e6bef4c63696f e3170a5d3c284f17 5d8a0a4be77ed701 dc5eb1b131cde3c0 f759a52ba5442ab9',
  town: '941a2df22a60b2dd 6bdf0d443019e690 ffd6ee5fd0f8d6e5 701c68f33b862941 6bedd8dd6b596a40 48b83290cbdf9d7a 44034dd597a9de9f 7730f073610986f6 aaa49b84bc4b50e4 e79bd13c3f0fa4a8 9945abab71865853 41378164014ced54',
  horde: 'f2a857d8d9418cf6 b1d60d8fb53d787b 2961532fdabac32d 41da49e7c2e89c14 0830fe9036b9c86a 113a62b6ef0a2993 51e7842c5cc51eb1 3d05c1efb18e5c97 cca3f2b18179149e 65652d240bf9a008 2734c7114be96d89 7fea0b91acde50eb',
};
for (const [name, make] of Object.entries({ survival: L, town: generateVillageWorld, horde: generateHordeWorld })) test(`apart from the beds a world is what it was (${name})`, () => {
  const now = SEEDS.map((s) => { const { beds: _, ...rest } = make(s); return createHash('sha256').update(JSON.stringify(rest)).digest('hex').slice(0, 16); });
  assert.deepEqual(now, WAS[name].split(' '));
});
test('the settlers get none', () => { for (const s of SEEDS) assert.equal(generateVillageWorld(s).beds, undefined); });

// Not the 80% once hoped for: in the others a bed would stand in the doorway, shut a cupboard off or cut the
// room in two, and the furniture stays where it is.
test('most bedrooms hold a bed, none holds two', () => {
  let rooms = 0, with1 = 0;
  for (const seed of SEEDS) {
    const all = L(seed).beds; let found = 0;
    for (const b of Object.values(L(seed).buildings)) for (const r of b.bedrooms) { const n = all.filter((q) => inRoom(q, r)).length; rooms++; found += n; with1 += n > 0; assert.ok(n < 2, `${b.id}`); }
    assert.equal(found, all.length, 'a bed outside of a bedroom');
  }
  assert.ok(with1 / rooms >= 0.55, `${with1} of ${rooms}`);
});
test('nothing is out of reach that was not before', () => {
  for (const seed of SEEDS) {
    const l = L(seed), list = Object.values(l.buildings), vctx = makeVoxContext({ buildings: list, seed, destroyed: new Set(), terrain: l.terrain });
    for (const b of list) {
      const here = l.beds.filter((q) => b.bedrooms.some((r) => inRoom(q, r)));
      if (!here.length) continue;
      const H = lookAt(vctx, b, l.props.filter((p) => p.b === b.id), { gaps: b.doorways, spots: [], keep: b.spots }), co = Math.cos(b.rot), si = Math.sin(b.rot);
      const boxes = b.containers.filter((c) => !c.car).map((c) => containerBox(b, c, { x: b.pos.x + c.lx * co - c.lz * si, y: H.y, z: b.pos.z + c.lx * si + c.lz * co }));
      assert.ok(H.wrong([...boxes, ...here.map((q, i) => bedBox({ id: i, ...q }, H.y))]) <= H.wrong(boxes), `${seed} ${b.id}`);
      const solid = here.map((q, i) => bedBox({ id: i, ...q }, H.y));
      for (const [x, z] of b.doorways) assert.ok(!solid.some((o) => solidHit(o, x, z, 0.35)), `${seed} ${b.id}: a doorway`);
      assert.ok(!b.spots.length || b.spots.some(([x, z]) => !solid.some((o) => solidHit(o, x, z, 0.35))), `${seed} ${b.id}: nowhere to stand`);
    }
  }
});
test('none of the dead sleeps inside a bed', () => {
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const w = new World(seed, { ...quiet, populate: true, layout: L(seed) });
    assert.ok(w.zombies.size > 20);
    for (const z of w.zombies.values()) assert.ok(!w.solids.at(z.x, z.z, 0.1, undefined, 'bed'), `${seed}: ${z.x},${z.z}`);
  }
});

// ---- saves ----
const make = () => new World(3, { ...quiet, layout: generateWorld(3) });
const json = (o) => JSON.parse(JSON.stringify(o));
const old = () => { const s = json(make().snapshot()); delete s.beds; s.structures = s.structures.filter((q) => q.type !== 'bed'); return s; };
const load = (snap) => { const w = make(); w.applySnapshot(json(snap)); return w; };
test('an old save gets its beds once', () => {
  const w = load(old()), n = L(3).beds.length;
  assert.equal(beds(w).length, n);
  assert.equal([...w.solids.boxes.values()].filter((b) => b.kind === 'bed').length, n, 'and they are solid');
  const gone = beds(w)[1].id;
  w.structures.delete(gone);
  const again = load(w.snapshot());
  assert.ok(!again.structures.has(gone) && beds(again).length === n - 1 && !again.solids.get(`bed:${gone}`));
  assert.ok(again.netWorld(true).gone.includes(gone));
});
test('a bed a player built is solid after loading as well', () => {
  const w = make(), at = L(3).buildings[Object.keys(L(3).buildings)[0]].pos;
  w.structures.set('s5', { id: 's5', type: 'bed', x: at.x, z: at.z, rot: 0, hp: 80, buildingId: null });
  assert.ok(load(w.snapshot()).solids.get('bed:s5'));
});
test('in an old save no bed comes where something was built, a wall is gone or somebody left a hole', () => {
  const snap = old(), [a, b, c] = L(3).beds, y = make().baseOf(a);
  const cells = (x, z, up) => up.map((h) => [Math.floor(x / V), Math.floor((y + h) / V), Math.floor(z / V)].join(','));
  snap.structures.push({ id: 's9', type: 'wall', x: a.x, z: a.z, rot: 0, hp: 77, buildingId: null });
  const back = { x: b.x - Math.sin(b.rot) * 1.2, z: b.z - Math.cos(b.rot) * 1.2 };
  for (const e of [-0.5, 0, 0.5]) snap.voxDestroyed.push(...cells(back.x + Math.cos(b.rot) * e, back.z - Math.sin(b.rot) * e, [0.25, 0.75, 1.25, 1.75]));
  snap.voxDestroyed.push(...cells(c.x, c.z, [-0.25]));
  const w = load(snap), there = (q) => beds(w).some((s) => s.x === q.x && s.z === q.z);
  assert.ok(!there(a) && !there(b) && !there(c));
  assert.equal(beds(w).length, L(3).beds.length - 3);
  assert.deepEqual(json(w.structures.get('s9')), snap.structures.at(-1));
  assert.equal(beds(load(w.snapshot())).length, L(3).beds.length - 3, 'nor when it is loaded again');
});
