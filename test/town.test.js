import test from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../server/World.js';
import { makeRng, generateVillageWorld } from '../shared/worldgen.js';
import { villageProblems } from '../shared/town.js';
import { insidePoly, clipToPlot, areaOf, segDist } from '../shared/poly.js';
import { cellFor } from '../server/longsim/jobs.js';
import { besideOf } from '../server/solids.js';
// where one goes to search it (jobs.js, survivorAI.js): beside a container, behind a car
const placeAt = (w, c, p, from) => { const at = !c.car && besideOf(w, w.solids.get(c.id), from); return c.car ? cellFor(w, p.x, p.z) : [at.x, at.z]; };
import { Streets } from '../server/longsim/streets.js';
import { streetNodes } from '../shared/town.js';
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

const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const made = new Map(), layoutOf = (seed) => { if (!made.has(seed)) made.set(seed, generateVillageWorld(seed)); return made.get(seed); };

test('village: every seed keeps the rules, and no two gardens are alike', () => {
  const plots = new Set();
  for (const seed of SEEDS) {
    const L = layoutOf(seed), bs = Object.values(L.buildings), { plot, garden } = L.yard, s = garden === 'south' ? 1 : -1, near = bs.filter((b) => !b.place);
    assert.deepEqual(villageProblems(L), [], `seed ${seed}`);
    assert.ok(near.length >= 40 && near.length <= 65, `${seed}: ${near.length} buildings`);
    for (const k of ['church', 'supermarket', 'school', 'bakery', 'pharmacy', 'hardware', 'police']) assert.equal(bs.filter((b) => b.kind === k).length, 1, k);
    assert.equal(bs.filter((b) => b.area === 'next').length, 2);
    assert.ok(plot.length >= 6 && plot.length <= 12, `${plot.length} corners`);
    for (const b of bs) if (b.id !== 'ls-home') for (const [dx, dz] of [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, 0]]) {
      const x = b.pos.x + dx * (b.size.w / 2 + 1.9), z = b.pos.z + dz * (b.size.d / 2 + 1.9);
      assert.ok(!insidePoly(plot, x, z), `${seed} ${b.name} stands ${x},${z} in the gardens`);
    }
    assert.ok(areaOf(clipToPlot(plot, [[-60, -60], [60, -60], [60, 60], [-60, 60]])) >= 1000);
    const behind = plot.map(([x, z]) => [x, z * s]).filter(([, z]) => z > 6), xs = behind.map((p) => p[0]), deep = Math.max(...behind.map((p) => p[1])) - 6, wide = Math.max(...xs) - Math.min(...xs);
    assert.ok(deep >= 25 && deep <= 34 && wide >= 38 && wide <= 52, `${seed}: gardens ${wide} by ${deep}`);
    plots.add(JSON.stringify(plot.map(([x, z]) => [Math.abs(x), Math.abs(z)]).sort()));
  }
  assert.equal(plots.size, SEEDS.length);
  assert.equal(new Set(SEEDS.map((n) => layoutOf(n).yard.garden)).size, 2, 'gardens north and south');
});
test('village: the same seed is the same place', () => assert.equal(JSON.stringify(generateVillageWorld(5)), JSON.stringify(layoutOf(5))));
test('village: water is waded through and seen across', () => {
  const w = worldOf(layoutOf(2)), p = w.layout.waters[0];
  assert.ok(w.waterAt(p.x, p.z) && !w.isSolid(p.x, p.z) && !w.losBlocked(p.x - p.rx - 1, 5, p.z, p.x + p.rx + 1, 5, p.z));
  assert.ok(!w.waterAt(p.x + p.rx + 0.5, p.z) && w.waterAt(p.x + p.rx + 0.5, p.z, 1));
  const r = findHumanPath({ ...w, sim: {} , __proto__: w }, { x: p.x - p.rx - 2, y: 3.5, z: p.z }, p.x + p.rx + 2, p.z);
  assert.ok(r.done && r.path.some((q) => w.waterAt(q.x, q.z)), 'through it');
});
test('village: nothing solid stands on the middle of a lane but cars, and a lane is an even band', () => {
  for (const seed of SEEDS) {
    const L = layoutOf(seed), w = seed <= 3 ? worldOf(L) : null;
    for (const [a, b, c, d] of L.streets) for (const o of [...L.lamps, ...L.props.filter((q) => !q.b), ...L.trees, ...L.fixtures]) assert.ok(segDist(o.x, o.z, [a, b], [c, d]) > 1.2, `${seed} ${o.look || o.type || 'tree or lamp'} ${o.x},${o.z} on a lane`);
    if (w) for (const l of L.lanes.filter((q) => q.kind !== 'line')) for (let i = 1; i < l.p.length; i++) { const [a, b] = [l.p[i - 1], l.p[i]], n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1])); for (let k = 0; k <= n; k++) { const x = a[0] + ((b[0] - a[0]) * k) / n, z = a[1] + ((b[1] - a[1]) * k) / n; assert.ok(w.vctx.paint.get(Math.floor(x / 0.5) * 131071 + Math.floor(z / 0.5)) !== undefined, `${seed} a gap in a lane at ${x},${z}`); } }
  }
});
test('country: forests, one lake, meadows, a farm, a lonely house, a lodge, tracks to all of them', () => {
  for (const seed of SEEDS) {
    const L = layoutOf(seed), bs = Object.values(L.buildings), of = (k) => L.areas.filter((a) => a.kind === k), nodes = streetNodes(L.streets);
    for (const place of ['the farm', 'the barn', 'the lonely house', 'the hunting lodge']) assert.equal(bs.filter((b) => b.name === place && b.place === place).length, 1, `${seed} ${place}`);
    assert.equal(of('lake').length, 1);
    assert.ok(of('forest').length >= 2 && of('forest').length <= 3 && of('meadow').length >= 2 && of('field').length >= 1, `${seed} ${L.areas.map((a) => a.kind)}`);
    const nearest = Math.min(...L.trees.filter((t) => t.wood).map((t) => Math.hypot(t.x, t.z)));
    assert.ok(nearest < 130, `${seed}: the forest begins at ${nearest.toFixed(0)} m`);
    assert.ok(L.trees.length >= 1000 && L.trees.length <= 1600, `${seed}: ${L.trees.length} trees`);
    for (const o of [...L.trees, ...bs.map((b) => b.pos), ...nodes.map(([x, z]) => ({ x, z }))]) assert.ok(Math.abs(o.x) <= 250 && Math.abs(o.z) <= 250, `${seed} ${o.x},${o.z} is off the map`);
    for (const t of L.trees) for (const l of L.lanes) if (l.kind !== 'line') for (let i = 1; i < l.p.length; i++) assert.ok(segDist(t.x, t.z, l.p[i - 1], l.p[i]) >= l.w / 2 + 1.5, `${seed} a tree at a lane, ${t.x},${t.z}`);
    for (const b of bs.filter((q) => q.place)) {
      const d = b.vox.doors[0], x = b.pos.x + (d.axis === 'x' ? d.side * b.size.w / 2 : 0), z = b.pos.z + (d.axis === 'z' ? d.side * b.size.d / 2 : 0);
      assert.ok(nodes.some((n) => Math.hypot(n[0] - x, n[1] - z) <= 12), `${seed} no track to ${b.name}`);
    }
  }
});
for (const part of [0, 1, 2, 3]) test(`village: every container and every place of the dead can be walked to from the street, seeds ${SEEDS.filter((s) => s % 4 === part)}`, () => {
  for (const seed of SEEDS.filter((s) => s % 4 === part)) {
    const w = worldOf(layoutOf(seed)), streets = new Streets(w.layout);
    w.sim = { streetOnTheWay: () => null };
    for (const [i, p] of w.layout.props.entries()) w.structures.set(`p${i}`, { id: `p${i}`, type: 'prop', x: p.x, z: p.z, rot: p.rot, hp: 100, town: true });
    for (const [i, p] of w.layout.lamps.entries()) w.structures.set(`l${i}`, { id: `l${i}`, type: 'streetlamp', x: p.x, z: p.z, hp: 100, town: true });
    for (const b of Object.values(w.buildings)) {
      if (!b.number) continue;
      const d = [...w.doors.values()].find((x) => x.buildingId === b.id), n = d.axis === 'z' ? { x: 0, z: d.side } : { x: d.side, z: 0 }, from = { x: d.x + n.x * 1.6, z: d.z + n.z * 1.6 };
      const s0 = streets.nodes[streets.nearest(from.x, from.z)];
      assert.ok(endsAt(w, s0, from.x, from.z) < 0.8, `${seed} ${b.name} door from the street`);
      for (const c of b.containers) { const p = w._containerWorld(b, c), [x, z] = placeAt(w, c, p, from); assert.ok(Math.hypot(x - p.x, z - p.z) < 1.8 && endsAt(w, from, x, z) < 0.8, `${seed} ${b.name} ${c.id} ${c.type} at ${p.x},${p.z}`); } // where the jobs go (jobs.js)
      for (const [x, z] of b.spots.filter((_, i) => i % 4 === 0)) assert.ok(endsAt(w, from, x, z) < 1.2, `${seed} ${b.name} spot ${x},${z}`);
    }
    streets.edges.forEach((l, a) => l.forEach(([k]) => { if (k > a) assert.ok(endsAt(w, streets.nodes[a], streets.nodes[k].x, streets.nodes[k].z) < 0.8, `${seed} street ${JSON.stringify(streets.nodes[a])} -> ${JSON.stringify(streets.nodes[k])}`); }));
  }
});

test('the village left the worlds of all other modes alone', async () => {
  const W = await import('../shared/worldgen.js'), { createHash } = await import('node:crypto');
  // hashes from before it was drawn. When one of these worlds is changed on purpose, change its hash.
  // Heights are left out: they moved for the smooth ground (#49), and the ponds came later (#30)
  for (const [make, args, hash] of [["generateWorld",[7],"8b51329a81"],["generateVillageWorld",[7],"fa7fdde0d0"],["generateHordeWorld",[7],"78b38633b6"],["generateBattleWorld",[],"7eb022c67e"],["generateStoryWorld",[],"ea74e38ba4"],["generatePathDebugWorld",["maze"],"3a7c94fce6"],["generateSurvivorWorld",["help"],"ccd6ad4f5d"]]) {
    const L = W[make](...args);
    for (const b of Object.values(L.buildings)) delete b.glass; // so did the glass in the windows (#33)
    delete L.beds; // and the beds (#27)
    assert.equal(createHash('sha1').update(JSON.stringify(L, (k, v) => (k === 'y' || k === 'wy' || k === 'terrain' ? undefined : v))).digest('hex').slice(0, 10), hash, make);
  }
});
