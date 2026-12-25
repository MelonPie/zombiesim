// The settlement takes over the house next door (#5): the buildings it consists of, the plan round
// all of them, the vote, the way from the vote to moving in, and who lives where.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'crypto';
import { generateVillageWorld } from '../shared/worldgen.js';
import { unionOutline, insidePoly } from '../shared/poly.js';
import { laneGap } from '../shared/lanes.js';
import { parseVkey, V } from '../shared/voxel.js';
import { LongSim } from '../server/longsim/Sim.js';
import { Homes } from '../server/longsim/homes.js';
import { checkPlan, perimeterOf, describePlan, coresOf, maxWall } from '../server/longsim/defence.js';
import { planOf } from '../server/longsim/politics.js';
import { wishes } from '../server/longsim/personal.js';
import { defenceSystem } from '../server/longsim/prompts.js';
import { squareRaw, closeRing, clearTown } from './longsimHelpers.js';
import { bodyOpenAt } from '../server/combat.js';
import { makeJob, standBy, cellFor } from '../server/longsim/jobs.js';
import { bedHalves } from '../shared/solids.js';
import { SIDES, SIM, PEOPLE, dayOf } from '../shared/longsimDefs.js';

const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const sims = new Map();
// a village as it is founded; the same one for all tests that only look
const village = (seed) => { if (!sims.has(seed)) sims.set(seed, new LongSim({ seed })); return sims.get(seed); };
const homesOf = (seed) => { const sim = village(seed); return new Homes(sim.world, sim.world.layout.yard); };

test('every room is a rectangle inside its house', () => {
  for (const seed of [1, 4, 7]) for (const b of Object.values(generateVillageWorld(seed).buildings)) {
    if (!b.rooms) continue;
    assert.equal(b.areas.length, b.rooms.length, b.id);
    for (const [i, r] of b.areas.entries()) {
      assert.equal(r.kind, b.rooms[i]);
      assert.ok(r.x0 < r.x1 && r.z0 < r.z1);
      assert.ok(r.x0 >= b.pos.x - b.size.w / 2 && r.x1 <= b.pos.x + b.size.w / 2 && r.z0 >= b.pos.z - b.size.d / 2 && r.z1 <= b.pos.z + b.size.d / 2, `${b.id} ${r.kind}`);
    }
  }
});

test('the village of a seed is the same as before', () => {
  const before = ["463f6f67044839aa25f9d19d33c66f4c0370e6ce","1b94f52a5797fd5b821fd4222ddd0a3934af5746","b8ab864cca169bdd2043171375f301d60f82718a","58c81c4cd8e09a43b860d8a7b483828d2218beb2"];
  before.forEach((h, i) => { const L = generateVillageWorld(i + 1), s = JSON.stringify(L); assert.ok(Object.values(L.buildings).every((b) => !Object.keys(b).includes('areas'))); assert.equal(createHash('sha1').update(s).digest('hex'), h, `seed ${i + 1}`); });
});

test('one house: the yard is the very one of the layout', () => {
  const sim = village(7), homes = homesOf(7);
  assert.equal(homes.yard(), sim.world.layout.yard);
  assert.deepEqual(homes.ids(), ['ls-home']);
  assert.equal(homes.footprints().length, 3);
});

test('unionOutline: round overlapping rectangles, short steps filled outwards, null when they are apart', () => {
  const plot = [[-30, -12], [30, -12], [30, 40], [-30, 40]], set = (l) => new Set(l.map(String));
  assert.deepEqual(set(unionOutline([{ x0: -11, x1: 11, z0: -10, z1: 14 }, { x0: 8, x1: 26, z0: -10, z1: 9 }], plot)),
    set([[-11, -10], [26, -10], [26, 9], [11, 9], [11, 14], [-11, 14]]));
  assert.equal(unionOutline([{ x0: 0, x1: 4, z0: 0, z1: 4 }, { x0: 9, x1: 14, z0: 0, z1: 4 }], plot), null);
  // a step of one metre is none: the wall runs on along the outer line
  const p = unionOutline([{ x0: -11, x1: 11, z0: -10, z1: 14 }, { x0: 8, x1: 26, z0: -9, z1: 13.5 }], plot);
  assert.deepEqual(set(p), set([[-11, -10], [26, -10], [26, 14], [-11, 14]]));
  // where the plot leaves no room to fill it, there is no outline
  assert.equal(unionOutline([{ x0: 0, x1: 10, z0: 0, z1: 10 }, { x0: 9, x1: 20, z0: 1, z1: 10 }], [[0, 0], [10, 0], [10, 1], [20, 1], [20, 10], [0, 10]]), null);
});

for (const seed of SEEDS) test(`who can be taken has ground, a back door and three beds: seed ${seed}`, () => {
  const sim = village(seed), homes = homesOf(seed), g = sim.world.layout.yard.garden === 'north' ? -1 : 1, list = homes.candidates();
  for (const [i, c] of list.entries()) {
    const b = homes.building(c.id), e = Math.sign(b.pos.x), wall = b.pos.x + (e * b.size.w) / 2;
    assert.equal(c.side, e < 0 ? 'west' : 'east');
    assert.ok(c.beds >= 3 && (!i || list[i - 1].beds >= c.beds));
    for (let z = -b.size.d / 2; z <= b.size.d / 2; z += 0.5) for (let d = 0.25; d <= 2; d += 0.5) {
      assert.ok(laneGap(sim.world.layout.lanes, wall + e * d, b.pos.z + z) >= 0);
      for (const o of Object.values(sim.world.buildings)) assert.ok(o === b || Math.abs(wall + e * d - o.pos.x) > o.size.w / 2 || Math.abs(b.pos.z + z - o.pos.z) > o.size.d / 2);
    }
    const D = homes.backDoor(c.id);
    assert.equal(D.side, g); assert.equal(D.x1 - D.x0, 1.5);
    assert.ok(Math.abs(D.z - (b.pos.z + (g * b.size.d) / 2)) < 0.01);
    assert.equal(D.cells.length, 15);
    for (const k of D.cells) { const [x, , z] = parseVkey(k); assert.ok(x >= b.vox.gx0 + 1 && x < b.vox.gx0 + b.vox.nx - 1 && z === (g > 0 ? b.vox.gz0 + b.vox.nz - 1 : b.vox.gz0)); }
    for (const [x0, z0, x1, z1] of b.vox.inner) for (const x of [D.x0, (D.x0 + D.x1) / 2, D.x1 - 0.01]) assert.ok(!(x > x0 * V && x < (x1 + 1) * V && D.z - g * 0.75 > z0 * V && D.z - g * 0.75 < (z1 + 1) * V), 'an inner wall behind the door');
    // its ground belongs to the yard once it is theirs
    const Y = homes.yard(c.id);
    assert.equal(Y.garden, sim.world.layout.yard.garden);
    for (const [x, z] of [[wall + e * 1.5, b.pos.z], [b.pos.x, b.pos.z], [b.pos.x, -g * 11.5], [b.pos.x, b.pos.z + g * (b.size.d / 2 + 2.5)], [0, 0], [e * 9, 0]]) assert.ok(insidePoly(Y.plot, x, z), `${x},${z}`);
    const f = homes.footprints(c.id).at(-1);
    assert.deepEqual([f.kind, f.id, f.outer, f.doors.length], ['taken', c.id, e, 2]);
    assert.equal(homes.taken.length, 0, 'asking takes nothing');
  }
});
test('most villages have one', () => { const have = SEEDS.filter((s) => homesOf(s).candidates().length).length; assert.ok(have >= 9, `${have} of 12`); });

test('a house taken is one of theirs, and no candidate any more', () => {
  const homes = homesOf(7), [c] = homes.candidates();
  homes.take(c.id); homes.take(c.id);
  assert.deepEqual(homes.ids(), ['ls-home', c.id]);
  assert.ok(!homes.candidates().some((o) => o.id === c.id));
  assert.ok(insidePoly(homes.yard().plot, homes.building(c.id).pos.x, homes.building(c.id).pos.z));
  const names = Object.keys(homes.rooms(c.id));
  assert.equal(names.length, homes.building(c.id).rooms.length, 'two of a kind have different names');
  assert.ok(homes.doorways(c.id).length > homes.building(c.id).doorways.length, 'the back door is one of them');
});

// ---- a plan round two houses ----

const gatesOf = (seed) => [[0, village(seed).world.layout.yard.garden === 'north' ? 10 : -10]];
for (const seed of SEEDS) test(`a plan round two houses: seed ${seed}`, () => {
  const sim = village(seed), homes = homesOf(seed);
  for (const c of homes.candidates()) {
    const o = { yard: homes.yard(c.id), footprints: homes.footprints(c.id) }, cores = coresOf(o.footprints), b = homes.building(c.id);
    assert.equal(cores.length, 2); assert.equal(maxWall(o.footprints), 180);
    const made = checkPlan({ wall: { gates: gatesOf(seed) } }, o);
    assert.ok(made.plan, `${c.id}: ${made.errors}`);
    assert.deepEqual(made.plan.taken.map((f) => f.id), [c.id]);
    const forgot = checkPlan(squareRaw(), o);
    assert.match(forgot.errors[0], /the second house and the room round it \(x .* to .*, z .* to .*\) must be inside the outline/);
    for (const h of sim.crew()) {
      const plan = planOf(h, sim, true, o);
      assert.ok(plan, `${h.name} draws one round ${c.id}`);
      assert.deepEqual(checkPlan(plan, o).errors, undefined);
      const P = perimeterOf(plan);
      assert.ok(P.slots.length <= 180, `${P.slots.length} m`);
      for (const k of cores) for (const [x, z] of [[k.x0 + 0.6, k.z0 + 0.6], [k.x1 - 0.6, k.z1 - 0.6]]) assert.ok(P.inside(x, z));
      assert.ok(P.gates.length > 0 && P.gates.every((g) => P.inside(g.x - g.n.x, g.z - g.n.z) && !P.inside(g.x + g.n.x, g.z + g.n.z)));
      for (const [k, l] of Object.entries(P.Y)) for (const q of l) {
        const pad = k === 'garden' ? 1.5 : 0.5, D = homes.backDoor(c.id), g = homes._g;
        assert.ok(Math.abs(q.x - b.pos.x) >= b.size.w / 2 + pad || Math.abs(q.z - b.pos.z) >= b.size.d / 2 + pad, `${k} ${q.x},${q.z} in ${c.id}`);
        const back = (q.z - D.z) * g; // the way out of its back door
        if (back > 0 && back < 3) assert.ok(Math.abs(q.x - (D.x0 + D.x1) / 2) >= 1.2, `${k} ${q.x},${q.z} in front of the back door`);
      }
    }
    assert.match(describePlan(planOf(sim.crew()[0], sim, true, o)), /two houses/);
    const words = defenceSystem(o.yard, o.footprints), eg = JSON.parse(words.split('(draw your own): ')[1]);
    assert.match(words, /second house/); assert.match(words, /at most 180 m of wall/);
    assert.ok(checkPlan(eg, o).plan, `the example can be built: ${checkPlan(eg, o).errors}`);
  }
});
test('both neighbours at once: three houses in one wall of at most 220 m', () => {
  let n = 0;
  for (const seed of SEEDS) {
    const sim = village(seed), homes = homesOf(seed), l = homes.candidates();
    if (l.length < 2) continue;
    n++; homes.take(l[0].id);
    const o = { yard: homes.yard(l[1].id), footprints: homes.footprints(l[1].id) };
    assert.equal(maxWall(o.footprints), 220);
    for (const h of sim.crew()) { const p = planOf(h, sim, true, o); assert.ok(p, `seed ${seed} ${h.name}`); assert.ok(perimeterOf(p).slots.length <= 220); assert.equal(p.taken.length, 2); }
    // whoever forgets the third is told so
    const two = checkPlan({ wall: { gates: gatesOf(seed) } }, { yard: homes.yard(), footprints: homes.footprints() }).plan;
    assert.match(checkPlan(two, o).errors[0], /the third house/);
  }
  assert.ok(n > 0);
});
test('one house: every plan, spot and prompt as before', () => {
  const before = ["a7dec39be916087430467de19cb6918fda19ea61","f1a9c98ee0f4851c947b2b24d30b3254ed251ab7","e54e7b50e467e82f94cef28c99b407a0a786522e","caa649571d3eccc99436bea96b7fbc1797224f08"];
  [1, 4, 5, 10].forEach((seed, i) => {
    const sim = village(seed), yard = sim.world.layout.yard, v = [checkPlan(squareRaw(), { yard }), checkPlan({}, { yard }), defenceSystem(yard)];
    for (const h of sim.crew()) for (const own of [true, false]) { const p = planOf(h, sim, own); v.push(p, p && perimeterOf(p)); }
    assert.equal(createHash('sha1').update(JSON.stringify(v)).digest('hex'), before[i], `seed ${seed}`);
  });
});

// ---- both houses in use ----

// A fresh village in which the best house next door is theirs: walled in, and lived in unless said.
function withSecond(seed, { lived = true, which = 0 } = {}) {
  const sim = new LongSim({ seed }), c = sim.homes.candidates()[which];
  clearTown(sim);
  sim.homes.take(c.id);
  sim.setPlan(planOf(sim.crew()[0], sim, true, { yard: sim.homes.yard(), footprints: sim.homes.footprints() }), 'test', 'voted');
  closeRing(sim);
  if (lived) { sim.breakThrough(c.id); sim.moveInto(c.id); }
  sim.plans.forget();
  return { sim, id: c.id, b: sim.homes.building(c.id) };
}
const within = (b, x, z, pad = 0) => Math.abs(x - b.pos.x) < b.size.w / 2 - pad && Math.abs(z - b.pos.z) < b.size.d / 2 - pad;

for (const seed of [1, 4, 6, 7, 8, 12]) test(`every bed and chest of the second house can be walked to: seed ${seed}`, () => {
  const { sim, id, b } = withSecond(seed), P = sim.plans, ways = [...sim.homes.doorways(id), [0, 6], [0, -6]];
  let beds = 0, chests = 0;
  for (const type of ['chest', 'bed', 'bed', 'bed', 'bed', 'bed', 'bed', 'bed', 'bed', 'bed', 'bed', 'bed', 'bed', 'chest']) {
    const p = P.place(type, null, sim, { house: id });
    if (!p) continue;
    assert.ok(within(b, p.x, p.z), `${type} at ${p.x},${p.z}`);
    const h = type === 'bed' ? bedHalves(p.rot) : { hx: 0.45, hz: 0.45 };
    for (const [x, z] of ways) assert.ok(Math.abs(x - p.x) > h.hx + 0.7 || Math.abs(z - p.z) > h.hz + 0.7, `${type} in the doorway ${x},${z}`);
    sim.add(type, p.x, p.z, { rot: p.rot || 0, ...(type === 'chest' ? { items: {} } : {}) });
    P.forget();
    if (type === 'bed') beds++; else chests++;
  }
  assert.ok(beds >= 3 && chests >= 1, `${beds} beds, ${chests} chests`);
  for (const s of sim.world.structures.values()) if (['bed', 'chest'].includes(s.type) && within(b, s.x, s.z)) {
    const at = standBy(sim, s, { x: 0, z: 0 });
    assert.ok(at && P.reachable(...at) && within(b, ...at), `nobody gets to the ${s.type} at ${s.x},${s.z}`);
  }
  for (const [name, r] of Object.entries(sim.homes.rooms(id))) {
    let ok = false;
    for (let x = r.x0 + 0.5; x < r.x1; x += 0.5) for (let z = r.z0 + 0.5; z < r.z1; z += 0.5) ok ||= P.reachable(x, z);
    assert.ok(ok, `the ${name} is shut off`);
  }
  const D = sim.homes.backDoor(id);
  assert.ok(P.reachable((D.x0 + D.x1) / 2, D.z - D.side * 0.9) && bodyOpenAt(sim.world, (D.x0 + D.x1) / 2, D.z - D.side * 0.25), 'through the back door');
});

test('its windows are posts in the house stance, and a body fits there', () => {
  for (const seed of [4, 7]) {
    const { sim, id, b } = withSecond(seed), far = b.pos.x < 0 ? 'west' : 'east', near = far === 'west' ? 'east' : 'west';
    const mine = (side) => sim.plans.posts(side, { house: true }).filter((p) => within(b, p.x, p.z));
    assert.ok(mine(far).length + mine('north').length + mine('south').length >= 3, `seed ${seed}`); // (furniture stands in front of some)
    assert.equal(mine(near).length, 0, 'not at the wall of the other house');
    for (const s of SIDES) for (const p of mine(s)) { const at = cellFor(sim.world, p.x, p.z); assert.ok(bodyOpenAt(sim.world, ...at) && within(b, ...at) && Math.hypot(at[0] - p.x, at[1] - p.z) < 0.8, `${s} ${p.x},${p.z}`); } // (_post takes that cell)
    assert.ok(sim.plans.posts('north', { house: true }).some((p) => !within(b, p.x, p.z)), 'the first house still has its own');
    for (let n = 0; n < 6; n++) { const p = sim.plans.shelter(n, id); assert.ok(within(b, p.x, p.z) && bodyOpenAt(sim.world, p.x, p.z) && sim.plans.reachable(p.x, p.z), `shelter ${n}`); }
  }
});

test('a broken front door and a hole next door are seen and repaired', () => {
  const { sim, id, b } = withSecond(7), h = sim.crew()[0];
  for (const o of sim.crew().slice(1)) sim.world.humans.delete(o.id);
  sim.stock.put(sim.stock.chests()[0], 'wood', 40); sim.stock.put(sim.stock.chests()[0], 'nails', 20);
  const door = [...sim.world.doors.values()].find((d) => d.buildingId === id);
  door.broken = true; door.hp = 0;
  sim._damage();
  assert.match(sim.rows.at(-1).text, /door of our second house/);
  const v = b.vox, gz = sim.plans.yard.garden === 'north' ? v.gz0 + v.nz - 1 : v.gz0, hole = [1, 2, 3].map((k) => `${v.gx0 + 5},${v.baseVy + k},${gz}`);
  for (const k of hole) sim.world.destroyed.add(k);
  sim._damage();
  assert.equal(sim.holes.length, 3, 'and the back door is no hole');
  for (let i = 0; i < 2; i++) {
    const r = makeJob(sim, h, { do: 'repair', force: true });
    assert.ok(r.job, r.no);
    sim.give(h, r.job);
    for (let t = 0; t < 1200 && h.job === r.job; t++) sim.step(1 / 15);
  }
  assert.ok(!door.broken); assert.equal(sim.holes.length, 0);
});

test('nothing is placed there while nobody lives in it, and its cupboards are looted from the gate as before', () => {
  const { sim, id, b } = withSecond(7, { lived: false });
  for (let i = 0; i < 12; i++) { const p = sim.plans.place('bed', null, sim); if (!p) break; assert.ok(!within(b, p.x, p.z)); sim.add('bed', p.x, p.z, { rot: p.rot || 0 }); sim.plans.forget(); }
  assert.equal(sim.plans.roomAt(b.pos.x, b.pos.z), null);
  assert.ok(!SIDES.some((s) => sim.plans.posts(s, { house: true }).some((p) => within(b, p.x, p.z))));
  assert.equal(sim.plans.houseAt(b.pos.x, b.pos.z), id);
  assert.equal(sim.plans.houseAt(0, 0), 'ls-home'); assert.equal(sim.plans.houseAt(0, 30), null);
});

test('nobody passes through a house of theirs at night and leaves the dead in it', () => {
  const { sim, id, b } = withSecond(7);
  for (const x of Object.values(sim.world.buildings)) for (const c of x.containers) c.searched = x.id === id;
  sim._morning = -1; sim._dayTurns();
  assert.ok(b.containers.every((c) => c.searched));
  assert.equal(sim.world.zombies.size, 0);
});

test('one house: rooms, windows, spots and shelter as before', () => {
  const before = ["4f0b79d2a8c043ba55b8a6d8b1a32e2e7459f1ae","eb0343b8e51061c1221a5b85331fb7bc92750c21","f22ca6eaf83bee692c45ff8766284dbeb28b8d5c","c6a7fe43e7e6acc4c65978b9a8ef5d93a8c433af"];
  [1, 4, 5, 10].forEach((seed, i) => {
    const sim = new LongSim({ seed }), P = sim.plans; clearTown(sim); closeRing(sim); P.forget();
    assert.equal(createHash('sha1').update(JSON.stringify([P.rooms(), P._roomSpots(), P._bedSpots(), SIDES.map((s) => [P.windows(s), P.posts(s), P.posts(s, { house: true })]), [0, 1, 2, 9].map((n) => P.shelter(n)), ['bed', 'chest', 'garden', 'tower', 'rainbarrel', 'torch', 'campfire', 'bench'].map((t) => P.place(t, null, sim)), [[0, 0], [-5, -3], [5, 3], [0, 20], [-20, 0], [8, 0]].map(([x, z]) => [P.roomAt(x, z), P.indoors(x, z), P.reachable(x, z)])])).digest('hex'), before[i], `seed ${seed}`);
  });
});

// ---- proposing and voting ----

// A village where everything speaks for a second house: `people` of them, the wall closed, no attack coming.
function crowded(seed = 7, people = 7) {
  const sim = new LongSim({ seed });
  clearTown(sim);
  for (let i = sim.crew().length; i < people; i++) { const [name, role, trait] = PEOPLE[i]; sim.newPerson({ name, role, trait, x: (i % 3) - 1, z: -3 + i * 0.6 }); }
  closeRing(sim); sim.plans.forget();
  return sim;
}
const everybody = (sim, v) => { for (const h of sim.crew()) Object.assign(h.persona, v); };

test('nobody proposes with six people, an open wall, a fresh grave or during an attack', () => {
  const sim = crowded(), P = sim.politics, [c] = sim.homes.candidates();
  assert.equal(P.mayExpand().house.id, c.id); assert.equal(P.mayExpand().why, 'crowded');
  sim.dead = [{ name: 'Paul', day: 1, t: sim.t - SIM.DAY * 0.5 }];
  assert.equal(P.mayExpand(), null, 'a fresh grave');
  sim.t += SIM.DAY; assert.ok(P.mayExpand());
  sim.state = 'fight'; assert.equal(P.mayExpand(), null, 'an attack'); sim.state = 'calm';
  const gone = sim.plans.slots.slice(0, Math.ceil(sim.plans.slots.length * 0.12)).map((s) => sim.world.structures.get(s.id));
  for (const s of gone) sim.world.structures.delete(s.id);
  assert.equal(P.mayExpand(), null, 'an open wall');
  for (const s of gone) sim.world.structures.set(s.id, s);
  assert.ok(P.mayExpand());
  sim.world.humans.delete(sim.crew().at(-1).id);
  assert.equal(P.mayExpand(), null, 'six people');
});
test('full stores are a reason only when no room can be added', () => {
  const sim = crowded(7, 4), P = sim.politics, c = sim.stock.chests()[0];
  sim.stock.put(c, 'wood', 900);
  assert.ok(sim.stock.fullness() > 0.9);
  assert.equal(P.mayExpand(), null, 'a room can be added first');
  sim.plans.annexFits = () => false;
  assert.equal(P.mayExpand().why, 'full');
});
test('a won vote starts the takeover, a lost one rests for two days', () => {
  const sim = crowded(), P = sim.politics, by = sim.crew()[1], [c, ...more] = sim.homes.candidates();
  everybody(sim, { boldness: 0, ambition: 0 });
  for (let i = 0; i < 7; i++) sim.add('bed', 200 + i, 200, {}); // everybody has one
  assert.equal(P.proposeHouse(by), null);
  const row = sim.rows.at(-1);
  assert.equal(row.kind, 'politics'); assert.match(row.text, new RegExp(`${by.name} proposes to take over .* next door.* 1 of 7 .* outvoted`)); assert.equal(row.more.votes.length, 7);
  assert.ok(!sim.takeover.on); assert.ok(P.houseNo[c.id] !== undefined);
  assert.ok(by.memory.some((m) => /voted down/.test(m.text)));
  assert.notEqual(P.mayExpand()?.house.id, c.id, 'not that one again');
  if (more.length) assert.equal(P.mayExpand().house.id, more[0].id);
  sim.t += SIM.DAY * 2.1;
  assert.equal(P.mayExpand().house.id, c.id);
  everybody(sim, { boldness: 1, ambition: 0.5 });
  assert.equal(P.proposeHouse(by, 'we are too many'), null);
  assert.match(sim.rows.at(-1).text, /7 of 7 are for it\. They take it/);
  assert.deepEqual([sim.takeover.on, sim.takeover.stage, sim.takeover.id, sim.takeover.by], [true, 'search', c.id, by.name]);
  assert.equal(P.mayExpand(), null, 'one at a time');
  assert.ok(P.proposeHouse(by), 'says why not');
});
test('exactly half is not enough, and their rule on plan votes counts here too', () => {
  const sim = crowded(7, 8), P = sim.politics, crew = sim.crew(), vote = (n) => { P.instinctHouseVote = (v) => ({ who: v.name, yes: crew.indexOf(v) < n, why: 'x' }); P.houseNo = {}; P.proposeHouse(crew[0]); const on = sim.takeover.on; sim.takeover.stop(); return on; };
  assert.equal(vote(4), false); assert.equal(vote(5), true);
  sim.rules.has = (k) => (k === 'planVote' ? { n: 75 } : null);
  assert.equal(vote(5), false); assert.equal(vote(6), true);
});
test('character: the bold and those without a bed are for it, the careful are not while the wall has gaps', () => {
  const sim = crowded(), [c] = sim.homes.candidates(), P = sim.politics, [a, b] = sim.crew(), yes = (h, by = b) => P.instinctHouseVote(h, by, c).yes;
  for (let i = 0; i < 7; i++) sim.add('bed', 200 + i, 200, {});
  Object.assign(a.persona, { boldness: 0.9, ambition: 0.5 }); assert.ok(yes(a));
  Object.assign(a.persona, { boldness: 0.2, ambition: 0.2 }); assert.ok(!yes(a)); assert.ok(yes(a, a), 'the proposer always');
  const last = sim.crew().at(-1); Object.assign(last.persona, { boldness: 0.2, ambition: 0.2 });
  sim.remove([...sim.world.structures.values()].find((s) => s.type === 'bed').id);
  assert.ok(yes(last), 'who came last has no bed');
  Object.assign(a.persona, { boldness: 0.5, ambition: 0.3 }); assert.ok(yes(a));
  sim.world.structures.delete(sim.plans.slots[3].id); assert.ok(!yes(a), 'the wall has a gap');
});
test('the proposer or a voter dies while the models vote', async () => {
  for (const who of ['voter', 'proposer']) {
    const sim = crowded(), P = sim.politics, by = sim.crew()[0], other = sim.crew()[1];
    let answer; const asked = new Promise((ok) => { answer = ok; });
    sim.minds = { offline: false, spare: () => true, urge() {}, houseVote: () => asked };
    assert.equal(P.proposeHouse(by), null);
    assert.equal(P.mayExpand(), null, 'while they vote');
    sim.world.humans.delete((who === 'voter' ? other : by).id);
    answer([null, { who: other.name, yes: false, why: 'no' }, null, null, null, null, null]);
    await asked; await new Promise((ok) => setTimeout(ok, 5));
    if (who === 'voter') { assert.ok(!sim.rows.at(-1).more.votes.some((v) => v.who === other.name)); assert.match(sim.rows.at(-1).text, /of 6/); }
    else { assert.ok(!sim.takeover.on); assert.ok(P.mayExpand() === null || P.mayExpand().house, 'somebody else can later'); assert.ok(!P.housing); }
  }
});
test('without a model the most ambitious proposes at dusk after a day', () => {
  const sim = crowded(), P = sim.politics, most = [...sim.crew()].sort((a, b) => b.persona.ambition - a.persona.ambition)[0];
  P.tick(1); P.council();
  assert.ok(!sim.rows.some((r) => /take over/.test(r.text)), 'not at once');
  sim.t += SIM.DAY * 1.05; P.tick(1); P.council();
  assert.equal(sim.rows.filter((r) => /take over/.test(r.text)).at(-1).who, most.name);
  assert.ok(!wishes(sim, most).some((w) => w.spec.do === 'proposehouse'), 'a wish only with models');
});
test('with models it is one of the things somebody may choose', () => {
  const sim = crowded(), h = sim.crew()[2];
  sim.minds = { offline: false, spare: () => false, mayTalk: () => false, mayThink: () => false, urge() {}, tick() {}, wantsToChoose() {} };
  const w = wishes(sim, h).find((x) => x.spec.do === 'proposehouse');
  assert.match(w.text, /take over the \w+' house next door/);
  const r = makeJob(sim, h, w.spec); assert.ok(r.job, r.no);
  sim.give(h, r.job);
  for (let i = 0; i < 200 && h.job === r.job; i++) sim.step(1 / 15);
  assert.ok(sim.rows.some((x) => /proposes to take over/.test(x.text) && x.who === h.name));
});
