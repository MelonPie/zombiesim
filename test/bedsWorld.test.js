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
// Without the heights, which moved by up to 25 cm for the smooth ground (#49).
const flat = (k, v) => (k === 'y' || k === 'wy' || k === 'terrain' ? undefined : v);
const WAS = {
  survival: 'ad50c5a6be78e68d 92b06b7c43f44cd9 65f5645194281d75 fc323e9a3841600a 2399f5e3c9d824ac 8f5e2b1fcbc41d45 f43086e83e658717 c932651b6279cb02 8c3dbdb0661bdd18 c3d7e50dc45d4a11 ce8988027eef7517 a83c34611b70cd40',
  town: 'c7aa2c89f41e141e 82992713c7af256f 35e5ee03c3111198 b37b84bce3973aa2 c737da756c90e6db 39e3592b71862f6b c24213da7eccfcee ae6e2cd50b498f56 e4f1d7db6e245cf0 ff53c6036edb1b90 6031f92a9af30e11 6464f00860841901',
  horde: '27d6787095a31ada 043b2808c02ca312 ffbf554f56d09315 620f2493b8a26a05 06a4ff2b2e794898 fd3999a739e5dce4 db94056db66f760a 9800a9a19512df84 b871f66f4c6815e3 cddba3df8ca07174 a0c75aeb24b9f3a3 e7d0cbe38e43fea7',
};
for (const [name, make] of Object.entries({ survival: L, town: generateVillageWorld, horde: generateHordeWorld })) test(`apart from the beds a world is what it was (${name})`, () => {
  const now = SEEDS.map((s) => { const { beds: _, ...rest } = make(s); return createHash('sha256').update(JSON.stringify(rest, flat)).digest('hex').slice(0, 16); });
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
