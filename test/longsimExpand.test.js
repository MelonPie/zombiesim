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
import { planOf, POLITICS } from '../server/longsim/politics.js';
import { wishes } from '../server/longsim/personal.js';
import { defenceSystem } from '../server/longsim/prompts.js';
import { squareRaw, closeRing, clearTown, pageManager } from './longsimHelpers.js';
import { Minds } from '../server/longsim/minds.js';
import { bodyOpenAt } from '../server/combat.js';
import { gateAt } from '../server/longsim/plans.js';
import { propose } from '../server/longsim/autopilot.js';
import { freeGround } from '../server/longsim/trips.js';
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
  const before = ["9215475349b88e616ebcd749ffac95edc4263c4c","28287a582eaa24b1e5dfca2a064b907009e00f2c","12213c8e67d15da66e3a9aee195152bcaf500f10","0aea60e45d2a6003cc4df4640d83485ccba30576"], flat = (k, v) => (k === "y" || k === "wy" || k === "terrain" ? undefined : v); // the heights moved for the smooth ground (#49)
  before.forEach((h, i) => { const L = generateVillageWorld(i + 1), s = JSON.stringify(L, flat); assert.ok(Object.values(L.buildings).every((b) => !Object.keys(b).includes('areas'))); assert.equal(createHash('sha1').update(s).digest('hex'), h, `seed ${i + 1}`); });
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
    assert.equal(createHash('sha1').update(JSON.stringify(v, (k, x) => (k === 'ids' ? undefined : x))).digest('hex'), before[i], `seed ${seed}`); // (`ids` came with #5)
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
  const two = new LongSim({ seed: 7 }); two.takeover.begin(id, 'x'); // nor the one they are searching
  for (const x of Object.values(two.world.buildings)) for (const c of x.containers) c.searched = x.id === id;
  two._morning = -1; two._dayTurns();
  assert.ok(two.homes.building(id).containers.every((c) => c.searched));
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

test('nobody proposes with too few people, an open wall, a fresh grave or during an attack', () => {
  const sim = crowded(7, POLITICS.HOUSE), P = sim.politics, [c] = sim.homes.candidates();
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
  assert.equal(P.mayExpand(), null, 'one too few');
});
test('a third house only when the second is full as well', () => {
  const seed = SEEDS.find((s) => homesOf(s).candidates().length > 1), { sim } = withSecond(seed), P = sim.politics;
  for (let i = 4; i < POLITICS.HOUSE + POLITICS.HOUSE_MORE - 1; i++) { const [name, role, trait] = PEOPLE[i]; sim.newPerson({ name, role, trait, x: (i % 3) - 1, z: -3 + i * 0.4 }); }
  assert.ok(sim.homes.candidates().length > 0); assert.equal(P.mayExpand(), null);
  const [name, role, trait] = PEOPLE[13]; sim.newPerson({ name, role, trait, x: 0, z: 1 });
  assert.equal(P.mayExpand().why, 'crowded');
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
test('without a model the most ambitious proposes at dusk, when nobody said it for a while', () => {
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

// ---- from the vote to moving in ----

const mid = (b) => [b.pos.x, b.pos.z];
const rich = (sim) => { const c = sim.stock.chests()[0]; for (const [id, n] of Object.entries({ wood: 400, nails: 150, cloth: 60, food: 200, metal: 40, bandage: 10, bullet: 200 })) sim.stock.put(c, id, n); };
// the vote is won, the house is searched and the plan round both accepted
function walling(seed = 7, people = 8) {
  const sim = crowded(seed, people), [c] = sim.homes.candidates();
  sim.takeover.begin(c.id, sim.crew()[0].name);
  for (const x of sim.homes.building(c.id).containers) x.searched = true;
  for (let i = 0; i < 5 && sim.takeover.stage !== 'wall'; i++) sim.takeover.tick();
  assert.equal(sim.takeover.stage, 'wall');
  return { sim, id: c.id, b: sim.homes.building(c.id) };
}
const buildNew = (sim, share = 1) => { const S = sim.world.structures, open = sim.plans.slots.filter((s) => !S.has(s.id) || (s.kind === 'gate' && S.get(s.id).type !== 'gate')); for (const s of open.slice(0, Math.floor(open.length * share))) { sim.remove(s.id); sim.add(s.kind, s.x, s.z, { id: s.id, rot: s.rot, ...(s.kind === 'gate' ? { slim: true } : {}) }); } sim.plans.forget(); };

test('the stages: searched, a plan round both that is voted on, and it is theirs', () => {
  const sim = crowded(7, 8), T = sim.takeover, [c] = sim.homes.candidates(), b = sim.homes.building(c.id);
  T.begin(c.id, sim.crew()[0].name); T.tick();
  assert.equal(T.stage, 'search');
  assert.ok(propose(sim, sim.crew()[1]).some((o) => o.spec.do === 'loot' && o.spec.where === String(c.number) && o.score >= 72));
  for (const x of b.containers) x.searched = true;
  T.tick(); T.tick();
  assert.ok(sim.rows.some((r) => /new defence plan: .* round two houses/.test(r.text)));
  assert.deepEqual([T.stage, sim.homes.taken.join()], ['wall', c.id]);
  assert.deepEqual(sim.plans.plan.taken.map((f) => f.id), [c.id]);
  assert.ok(sim.plans.inside(...mid(b)) && sim.plans.onPlot(...mid(b)));
  // a day later at the latest the search is over
  const two = crowded(7, 8); two.takeover.begin(c.id, 'x'); two.t += SIM.DAY * 1.1; two.takeover.tick();
  assert.notEqual(two.takeover.stage, 'search');
});

test('the old ring stands until the new one is closed', () => {
  const { sim, b } = walling(), P = sim.plans, old = [...sim.obsolete].filter((id) => id.startsWith('ring:'));
  assert.ok(old.length > 5);
  const c = sim.stock.chests()[0]; for (const x of sim.stock.chests()) delete x.items.wood;
  sim.stock.put(c, 'wood', 4);
  buildNew(sim, 0.5);
  for (const h of sim.crew()) for (const o of propose(sim, h)) if (o.spec.do === 'demolish') assert.ok(!String(o.spec.what).startsWith('ring:'), o.why);
  assert.match(makeJob(sim, sim.crew()[1], { do: 'demolish', what: old[0] }).no, /until the new one is closed/);
  assert.ok(P.enclosed().inside(0, 0) && !P.enclosed().inside(...mid(b)));
  // the gates of the old wall are the way out: nothing takes their place yet
  const gates = [...sim.world.structures.values()].filter((s) => s.type === 'gate' && s.id.startsWith('ring:'));
  assert.ok(gates.every((g) => !P.openSlots().some((s) => s.id === g.id)));
  // posts and places are inside what stands
  for (const s of SIDES) for (const p of P.posts(s)) assert.ok(P.enclosed().inside(p.x, p.z), `${s} post ${p.x},${p.z}`);
  for (const t of ['bed', 'chest', 'garden', 'rainbarrel']) { const p = P.place(t, null, sim); if (p) assert.ok(P.enclosed().inside(p.x, p.z), t); }
  // wood is what they go for then
  assert.ok(propose(sim, sim.crew()[2]).some((o) => ['chop', 'clear'].includes(o.spec.do) && o.score >= 74));
  sim.takeover.tick(); assert.equal(sim.takeover.stage, 'wall');
  buildNew(sim);
  sim.takeover.tick(); assert.equal(sim.takeover.stage, 'door');
  assert.ok(propose(sim, sim.crew()[1]).some((o) => o.spec.do === 'demolish' && String(o.spec.what).startsWith('ring:')), 'now it comes down');
});

test('an attack in the middle of it: behind the old wall, and the work goes on afterwards', () => {
  const { sim } = walling(4), P = sim.plans;
  rich(sim); buildNew(sim, 0.5);
  sim._startWave(); sim._alarm(sim.crew()[0], 'saw');
  for (let i = 0; i < 60 * 15; i++) { sim.step(1 / 15); sim.world.events.length = 0; }
  if (sim.state === 'fight' && P.enclosed()) for (const h of sim.crew()) if (h.order?.type === 'post') assert.ok(P.enclosed().inside(h.order.x, h.order.z), `${h.name} at ${h.order.x},${h.order.z}`);
  assert.equal(sim.takeover.stage, 'wall');
  sim.world.zombies.clear(); if (sim.fight) { sim.fight.left = 0; sim._endWave(); }
  sim.takeover.tick();
  assert.equal(sim.takeover.stage, 'wall');
});

test('nobody sleeps there or goes there to work before the wall is closed', () => {
  const { sim, b } = walling(), h = sim.crew()[3];
  sim.add('bed', b.pos.x, b.pos.z, {}); h.x = b.pos.x + 1; h.z = b.pos.z + 1;
  const j = makeJob(sim, h, { do: 'sleep' }).job;
  assert.ok(!j || !within(b, ...j.steps[0].go));
  assert.ok(makeJob(sim, h, { do: 'backdoor' }).no);
  buildNew(sim); sim.takeover.tick();
  assert.ok(makeJob(sim, h, { do: 'backdoor' }).no, 'the old wall is still between them');
  for (const id of [...sim.obsolete]) if (id.startsWith('ring:')) sim.remove(id);
  sim.plans.refresh();
  const r = makeJob(sim, h, { do: 'backdoor' }); assert.ok(r.job, r.no);
});

test('the wall they have is led round the second house, not a second one beside it', () => {
  for (const seed of [4, 7, 12]) {
    const { sim } = walling(seed), kept = [...sim.world.structures.values()].filter((s) => s.id.startsWith('ring:') && !sim.obsolete.has(s.id)).length, open = sim.plans.slots.filter((s) => !sim.world.structures.has(s.id)).length;
    assert.ok(kept > 60 && open < 70, `seed ${seed}: ${kept} stay, ${open} to build`);
  }
});
test('pieces that would shut an old gate come last', () => {
  const { sim, id } = walling(12), g = sim.plans.yard.garden === 'north' ? -1 : 1, old = sim.plans.enclosed().gates[0], v = old.n;
  // a plan as a model may draw it: a wall two metres in front of the gate that is in use
  const line = sim.plans.plan.wall.corners.map(([x, z]) => [x + (v.x && Math.abs(x - old.x) < 0.1 ? v.x * 2 : 0), z + (v.z && Math.abs(z - old.z) < 0.1 ? v.z * 2 : 0)]);
  const r = checkPlan({ wall: { corners: line, gates: [[3, -11 * g]] } }, { yard: sim.homes.yard(), footprints: sim.homes.footprints() });
  assert.ok(r.plan, String(r.errors)); assert.ok(id);
  sim.setPlan(r.plan, 'test', 'voted');
  const at = gateAt(old, 1.5), near = (s) => Math.hypot(s.x - at.x, s.z - at.z) < 2, last = sim.plans.slots.filter(near);
  assert.ok(last.length > 0);
  for (const s of sim.plans.slots) if (s.kind !== 'gate' && sim.world.structures.get(s.id)?.type === 'gate') sim.obsolete.add(s.id);
  assert.ok(!sim.plans.openSlots().some(near));
  assert.ok(sim.plans.openSlots().length > 0);
  for (const s of sim.plans.openSlots()) sim.add(s.kind, s.x, s.z, { id: s.id, rot: s.rot });
  sim.plans.forget();
  assert.ok(sim.plans.openSlots().some(near), 'nothing else is left');
});
test('an outvoted plan comes again next dusk, drawn by somebody else in the end', () => {
  const sim = crowded(7, 8), T = sim.takeover, [c] = sim.homes.candidates(), P = sim.politics, real = P.instinctPlanVote, drew = [];
  P.instinctPlanVote = (v, plan, by) => ({ who: v.name, yes: v === by, why: 'no' });
  T.begin(c.id, sim.crew()[2].name); for (const x of sim.homes.building(c.id).containers) x.searched = true;
  for (let i = 0; i < 4; i++) T.tick();
  const asked = () => sim.rows.filter((r) => /new defence plan/.test(r.text));
  assert.equal(asked().length, 1); assert.equal(asked()[0].who, sim.crew()[2].name, 'nobody leads: whoever proposed the house');
  assert.equal(T.stage, 'plan'); assert.equal(sim.homes.taken.length, 0);
  for (let d = 0; d < 3; d++) { sim.t += SIM.DAY; while ((sim.t / SIM.DAY + SIM.START) % 1 < SIM.DUSK + 0.02) sim.t += 5; T.tick(); T.tick(); drew.push(asked().at(-1).who); }
  assert.equal(asked().length, 4, 'once a dusk'); assert.ok(new Set(drew).size > 1);
  P.instinctPlanVote = real; P.instinctPlanVote = (v) => ({ who: v.name, yes: true, why: 'yes' });
  sim.t += SIM.DAY; T.tick(); T.tick();
  assert.equal(T.stage, 'wall');
});

for (const seed of [4, 7, 12]) test(`the whole way in a real village: seed ${seed}`, () => {
  const sim = crowded(seed, 8), [c] = sim.homes.candidates(), b = sim.homes.building(c.id);
  rich(sim); sim.takeover.begin(c.id, sim.crew()[0].name);
  const end = sim.t + SIM.DAY * 6; let shut = true;
  while (sim.takeover.on && sim.t < end) { sim.step(1 / 15); sim.world.events.length = 0; if (Math.floor(sim.t) % 20 === 0) { shut &&= !!sim.plans.enclosed(); if (sim.world.zombies.size) sim.world.zombies.clear(); } }
  assert.equal(sim.takeover.stage, null, `after 6 days still: ${sim.takeover.stage}, wall ${sim.plans.share().toFixed(2)}, wood ${sim.stock.count('wood')}`);
  assert.ok(shut, 'never a moment without a closed wall');
  assert.ok(sim.plans.lived.has(c.id));
  for (const type of ['bed', 'chest']) {
    const s = [...sim.world.structures.values()].find((x) => x.type === type && !x.town && within(b, x.x, x.z));
    assert.ok(s, `a ${type} stands there`);
    const at = standBy(sim, s, { x: 0, z: 0 }); assert.ok(at && sim.plans.reachable(...at));
  }
  assert.equal(sim.crew().length, 8);
  assert.ok(sim.rows.some((r) => /back door/.test(r.text) && r.kind === 'milestone'));
});

for (const seed of [4, 6, 7, 12]) test(`home and out again with both walls standing: seed ${seed}`, () => {
  const { sim, b } = walling(seed), h = sim.crew()[1], E = () => sim.plans.enclosed();
  for (const o of sim.crew()) if (o !== h) sim.world.humans.delete(o.id);
  // everything of the new wall but three pieces on its far side, and its gates
  const far = (s) => Math.abs(s.x), open = sim.plans.slots.filter((s) => !sim.world.structures.has(s.id) && s.kind !== 'gate').sort((a, c) => far(c) - far(a)), hole = open.filter((s) => Math.hypot(s.x - open[4].x, s.z - open[4].z) < 1.6);
  for (const s of open) if (!hole.includes(s)) sim.add(s.kind, s.x, s.z, { id: s.id, rot: s.rot });
  sim.plans.forget();
  const g = sim.plans.yard.garden === 'north' ? -1 : 1, go = (x, z) => {
    const job = { do: 'rest', label: 'a walk', steps: [{ go: [x, z], stop: 0.6 }], i: 0, t: 0, stuck: 0, needs: {}, claims: [] }, n = h.done || 0;
    sim.give(h, job);
    for (let t = 0; t < 150 * 15 && h.job === job; t++) { h.hunger = h.thirst = h.rest = 90; sim.step(1 / 15); }
    const there = (h.done || 0) > n && h.last === 'a walk';
    h.job = null; h.next = null; h.todo = [];
    return there;
  };
  assert.ok(sim.takeover.between());
  h.x = 0; h.z = 0;
  for (const [name, x, z] of [['the lane', 0, -16 * g], ['home', 0, 0], ['the gardens', 0, 48 * g], ['home', 0, 0], ['the ground of the second house', b.pos.x + Math.sign(b.pos.x) * (b.size.w / 2 + 1), b.pos.z], ['home', 0, 0]]) {
    const p = freeGround(sim.world, x, z, 6) || { x, z };
    assert.ok(go(name === 'home' ? 0.25 : p.x, name === 'home' ? 0.25 : p.z), `to ${name}: stands at ${h.x.toFixed(1)},${h.z.toFixed(1)}`);
    if (name === 'home') assert.ok(E().inside(h.x, h.z));
  }
});

test('no other plan is voted on while they take a house over, and a new leader draws theirs afterwards', () => {
  const { sim } = walling(), plan = sim.plans.plan, by = sim.crew()[1];
  sim.politics.instinctPlanVote = (v) => ({ who: v.name, yes: true, why: 'yes' });
  sim.politics.crown(by, new Map([[by, [{ voter: by.name, vote: by.name, why: 'x' }]]]));
  sim._leadByInstinct();
  sim.politics.propose(planOf(by, sim), by);
  assert.equal(sim.plans.plan, plan); assert.ok(sim.politics.wantPlan, 'not forgotten');
  // stuck for days: then a leader may draw it anew, round both houses
  sim.t += SIM.DAY * 4.1;
  sim.politics.propose(planOf(by, sim, true), by);
  assert.notEqual(sim.plans.plan, plan); assert.equal(sim.plans.plan.taken.length, 1); assert.equal(sim.takeover.stage, 'wall');
});

test('the new wall is built from outside, and nobody is shut in between the two', () => {
  const { sim } = walling(4), h = sim.crew()[1], S = sim.world.structures;
  rich(sim);
  for (const o of sim.crew()) if (o !== h) sim.world.humans.delete(o.id);
  const open = sim.plans.openSlots().sort((a, b) => a.x - b.x); // all but the two furthest out
  for (const s of open.slice(2)) sim.add(s.kind, s.x, s.z, { id: s.id, rot: s.rot });
  sim.plans.forget();
  for (let i = 0; i < 3 && open.slice(0, 2).some((s) => !S.has(s.id)); i++) {
    const r = makeJob(sim, h, { do: 'build', what: 'palisade', count: 2, force: true }); assert.ok(r.job, r.no); assert.ok(r.job.out);
    sim.give(h, r.job);
    for (let t = 0; t < 200 * 15 && h.job === r.job; t++) { h.hunger = h.thirst = h.rest = 90; if (sim.takeover.stage === 'wall') sim.step(1 / 15); else break; }
  }
  assert.ok(open.slice(0, 2).every((s) => S.has(s.id)), 'built');
  assert.ok(!sim.plans.inside(h.x, h.z) || sim.plans.enclosed().inside(h.x, h.z), `not in between: ${h.x.toFixed(1)},${h.z.toFixed(1)}`);
});

test('beside a neighbour that leaves no room outside, a way in stays open until those pieces stand', () => {
  const { sim } = walling(10), P = sim.plans, tight = P.slots.filter((s) => !P.at(s) && !P.standsOutside(s));
  assert.ok(tight.length > 3, `${tight.length} pieces beside the neighbour`);
  assert.ok(!P.standsOutside(P.openSlots()[0]), 'those first');
  const last = tight.pop();
  while (P.openSlots().some((s) => s.id !== last.id)) for (const s of P.openSlots()) if (s.id !== last.id) sim.add(s.kind, s.x, s.z, { id: s.id, rot: s.rot });
  assert.equal(P.slots.filter((s) => !P.at(s) && s.id !== last.id && s.kind !== 'gate').length, 3);
  sim.add(last.kind, last.x, last.z, { id: last.id, rot: last.rot });
  assert.equal(P.openSlots().length >= 3, true);
});

// ---- who lives where, and saving ----

test('friends move together, enemies apart, and the leader stays', () => {
  const { sim, id } = withSecond(7, { lived: false });
  for (let i = 4; i < 8; i++) { const [name, role, trait] = PEOPLE[i]; sim.newPerson({ name, role, trait, x: (i % 3) - 1, z: -3 + i * 0.6 }); }
  const c = sim.crew(), like = (a, b, v) => { a.bonds[b.name] = v; b.bonds[a.name] = v; };
  for (const h of c) { h.bonds = {}; assert.equal(h.house, 'ls-home'); }
  like(c[1], c[2], 0.8); like(c[3], c[4], 0.79); like(c[1], c[5], -0.8); like(c[0], c[1], 0.9); c[0].boss = true;
  sim.takeover.begin(id, c[0].name); sim.breakThrough(id); sim.moveInto(id); sim.takeover.settle();
  const there = c.filter((h) => h.house === id);
  assert.equal(there.length, 4);
  assert.ok(there.includes(c[1]) && there.includes(c[2])); assert.equal(c[3].house, c[4].house, 'the other pair is not torn apart'); assert.notEqual(c[1].house, c[5].house); assert.equal(c[0].house, 'ls-home');
  assert.match(sim.rows.at(-1).text, / and \S+ move into the house next door\.$/); assert.equal(sim.rows.at(-1).kind, 'life');
});
test('each sleeps in their own house while there is a bed, and shelters there', () => {
  const { sim, id, b } = withSecond(7), [a, c] = sim.crew();
  a.house = id;
  const put = (house) => { const p = sim.plans.place('bed', null, sim, house ? { house } : {}); return sim.add('bed', p.x, p.z, { rot: p.rot || 0 }).id; };
  const near = put(), far = put(id); sim.plans.forget();
  assert.deepEqual(makeJob(sim, a, { do: 'sleep' }).job.claims, [far]); // stands in the first house, beside the other bed
  c.x = b.pos.x; c.z = b.pos.z;
  assert.deepEqual(makeJob(sim, c, { do: 'sleep' }).job.claims, [near]);
  sim.remove(far);
  assert.deepEqual(makeJob(sim, a, { do: 'sleep' }).job.claims, [near], 'any free bed is better than none');
  sim.remove(near);
  const floor = makeJob(sim, a, { do: 'sleep' }).job.steps[0].go; assert.ok(within(b, ...floor));
  assert.ok(within(b, ...makeJob(sim, a, { do: 'rest' }).job.steps[0].go));
  a.hp = 5; a.maxHp = 100; sim._startWave(); sim._alarm(a, 'saw'); sim._defence();
  if (a.order?.type === 'post') assert.ok(within(b, a.order.x, a.order.z), 'the badly hurt stay in their own house');
});
test('newcomers live where a bed is free', () => {
  const { sim, id } = withSecond(7);
  for (let i = 0; i < 4; i++) { const p = sim.plans.place('bed', null, sim); sim.add('bed', p.x, p.z, { rot: p.rot || 0 }); sim.plans.forget(); }
  assert.equal(sim.takeover.roomFor(), 'ls-home');
  for (let i = 0; i < 2; i++) { const p = sim.plans.place('bed', null, sim, { house: id }); sim.add('bed', p.x, p.z, { rot: p.rot || 0 }); sim.plans.forget(); }
  assert.equal(sim.takeover.roomFor(), id);
});
for (const stage of ['search', 'plan', 'wall', 'door', 'furnish', null]) test(`save and load: ${stage || 'afterwards'}`, () => {
  const sim = crowded(7, 8), T = sim.takeover, [c] = sim.homes.candidates(), P = sim.politics, vote = P.instinctPlanVote;
  rich(sim); T.begin(c.id, sim.crew()[1].name);
  const upTo = (st) => T.stage === st;
  if (stage !== 'search') { for (const x of sim.homes.building(c.id).containers) x.searched = true; if (stage === 'plan') P.instinctPlanVote = (v) => ({ who: v.name, yes: false, why: 'no' }); T.tick(); T.tick(); P.instinctPlanVote = vote; }
  if (['door', 'furnish', null].includes(stage)) { buildNew(sim); T.tick(); for (const id of [...sim.obsolete]) sim.remove(id); sim.plans.refresh(); }
  if (['furnish', null].includes(stage)) { sim.breakThrough(c.id); T.tick(); }
  if (stage === null) { for (const type of ['bed', 'bed', 'chest']) { const p = sim.plans.place(type, null, sim, { house: c.id }); sim.add(type, p.x, p.z, { rot: p.rot || 0, ...(type === 'chest' ? { items: { wood: 3 }, label: 'building' } : {}) }); sim.plans.forget(); } T.tick(); }
  assert.ok(upTo(stage), `is ${T.stage}`);
  const saved = JSON.parse(JSON.stringify(sim.snapshot())), again = new LongSim({ saved }), beds = (s) => [...s.world.structures.values()].filter((x) => x.type === 'bed').map((x) => `${x.id} ${x.x} ${x.z}`).sort();
  assert.deepEqual(again.takeover.save(), T.save());
  assert.deepEqual(again.homes.taken, sim.homes.taken); assert.deepEqual(again.homes.doors, sim.homes.doors);
  assert.deepEqual([...again.plans.lived], [...sim.plans.lived]);
  assert.deepEqual(JSON.parse(JSON.stringify(again.plans.plan)), JSON.parse(JSON.stringify(sim.plans.plan)));
  assert.deepEqual(again.plans.yard, sim.plans.yard);
  assert.deepEqual(again.crew().map((h) => [h.name, h.house]), sim.crew().map((h) => [h.name, h.house]));
  assert.deepEqual(beds(again), beds(sim)); assert.deepEqual([...again.obsolete].sort(), [...sim.obsolete].sort());
  again.next.t = Infinity;
  for (let i = 0; i < 30 * 15; i++) again.step(1 / 15);
  assert.equal(again.crew().length, 8);
});
test('a run saved before this goes on: one house, everybody in it', () => {
  const sim = crowded(4, 5), old = JSON.parse(JSON.stringify(sim.snapshot()));
  delete old.homes; delete old.takeover; delete old.politics.houseNo; delete old.politics.mayExpandSince; for (const p of old.people) delete p.house;
  const again = new LongSim({ saved: old });
  assert.deepEqual(again.homes.ids(), ['ls-home']); assert.ok(!again.takeover.on); assert.ok(again.crew().every((h) => h.house === 'ls-home'));
  for (let i = 0; i < 30 * 15; i++) again.step(1 / 15);
  assert.equal(again.homes.yard(), again.world.layout.yard);
  assert.ok(again.politics._crowded() === null);
});

// ---- growing ----

const beds = (sim, n) => { for (let i = sim.countOf('bed'); i < n; i++) sim.add('bed', 300 + i * 3, 300, {}); };
const water = (sim, n) => { for (let i = sim.barrels().length; i < n; i++) sim.add('rainbarrel', 340 + i * 3, 300, { water: 100 }); };
const attacks = (sim, n) => { for (let i = 0; i < n; i++) { sim.wave++; sim._newcomer(); } };
test('every few attacks a stranger comes, if there is food and a free bed', () => {
  const sim = crowded(7, 4); rich(sim); beds(sim, 5); water(sim, 8);
  attacks(sim, SIM.NEWCOMER - 1); assert.equal(sim.crew().length, 4);
  attacks(sim, 1); assert.equal(sim.crew().length, 5);
  attacks(sim, SIM.NEWCOMER); assert.equal(sim.crew().length, 5, 'no bed left');
  assert.match(sim.rows.at(-1).text, /no bed left for anybody/);
  beds(sim, 6); attacks(sim, 1); assert.equal(sim.crew().length, 6, 'the next one comes an attack later');
  beds(sim, 9); for (const c of sim.stock.chests()) for (const id of ['food', 'meat', 'strawberry', 'rawmeat']) delete c.items[id];
  attacks(sim, SIM.NEWCOMER); assert.equal(sim.crew().length, 6); assert.match(sim.rows.at(-1).text, /not enough food/);
  rich(sim); for (const b of sim.barrels().slice(3)) sim.remove(b.id);
  attacks(sim, SIM.NEWCOMER); assert.equal(sim.crew().length, 6); assert.match(sim.rows.at(-1).text, /not enough water/);
  water(sim, 5); attacks(sim, 1); assert.equal(sim.crew().length, 7);
});
test('fewer than four of them: sooner, whatever there is', () => {
  const sim = crowded(7, 4); sim.world.humans.delete(sim.crew()[3].id);
  assert.ok(SIM.NEWCOMER_SHORT < SIM.NEWCOMER);
  attacks(sim, SIM.NEWCOMER_SHORT - 1); assert.equal(sim.crew().length, 3);
  attacks(sim, 1); assert.equal(sim.crew().length, 4);
});
test('a bed more than there are people, once everybody has one; not for the fifteenth', () => {
  const sim = crowded(7, 5), h = sim.crew()[0], bed = () => propose(sim, h).find((o) => o.key === 'build:bed');
  sim.plans.plan.order.sort((a, b) => (a.step === 'beds') - (b.step === 'beds'));
  rich(sim); beds(sim, 4); assert.match(bed().spec.why, /not everybody/);
  const lacks = bed().score;
  beds(sim, 5); assert.match(bed().spec.why, /somebody may come/); assert.ok(bed().score < lacks);
  beds(sim, 6); assert.equal(bed(), undefined);
  sim.remove([...sim.world.structures.values()].find((s) => s.type === 'bed').id);
  for (const c of sim.stock.chests()) for (const id of ['food', 'meat', 'strawberry', 'rawmeat']) delete c.items[id];
  assert.equal(bed(), undefined, 'not while food is short');
  const full = crowded(7, 14); rich(full); beds(full, 14); water(full, 12);
  assert.ok(!propose(full, full.crew()[0]).some((o) => o.key === 'build:bed'));
  attacks(full, 9); assert.equal(full.crew().length, 14);
});

// ---- what one sees, and what the models know ----

test('the page: both houses by name, who lives where, how far the takeover is; nothing of it with one house', async () => {
  const m = await pageManager(), one = m.sim;
  assert.ok(m.live().people.every((p) => !p.house)); assert.equal(m.live().run.takeover, null);
  assert.ok(m.slow().houses.every((h) => h.ours === null && h.n > 0));
  const { sim, id, b } = withSecond(7); m.sim = sim; assert.ok(one !== sim);
  sim.crew()[1].house = id;
  const h = m.slow().houses, second = h.find((x) => x.n === b.number), first = h.find((x) => x.n === 0);
  assert.deepEqual([second.ours, second.family], ['second house', sim.homes.family(id)]); assert.equal(first.ours, 'first house');
  assert.deepEqual(m.live().people.map((p) => p.house), ['the first house', 'the second house', 'the first house', 'the first house']);
  const { sim: busy } = walling(); m.sim = busy;
  assert.match(m.live().run.takeover, /^taking over .* next door: building the wall round both/);
  assert.ok(m.live().people.every((p) => !p.house), 'nobody lives there yet');
});
test('what the models are told: where they live, both houses, how far it is', () => {
  const minds = (sim) => new Minds(sim, { readCfg: async () => ({ enabled: false }) }), plain = crowded(7, 4), P0 = minds(plain);
  assert.doesNotMatch(P0.person(plain.crew()[0]), /You live in/); assert.doesNotMatch(P0.report(), /second house|TAKING OVER/);
  const { sim, id, b } = withSecond(7), [a, c, d, e] = sim.crew(), M = minds(sim);
  a.house = c.house = d.house = id;
  assert.ok(M.person(a).includes(`You live in the second house with ${c.name} and ${d.name}.`));
  assert.ok(M.person(e).includes('You live in the first house, by yourself.'));
  const r = M.report();
  assert.match(r, /HOUSES OF YOURS: two\. The first: hall, kitchen/); assert.match(r, /The second/); assert.match(r, /The first can get new rooms/);
  assert.doesNotMatch(r.match(/HOUSES IN THE VILLAGE: .*/)[0], new RegExp(`(: |, )${b.number} `), 'theirs is no house to loot');
  assert.equal(sim.houseName(b), 'our second house');
  const w = walling().sim; assert.match(minds(w).report(), /TAKING OVER .* next door: building the wall round both/);
});
