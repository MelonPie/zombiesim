import test from 'node:test';
import assert from 'node:assert/strict';
import { LongSim } from '../server/longsim/Sim.js';
import { makeJob, runJob } from '../server/longsim/jobs.js';
import { propose } from '../server/longsim/autopilot.js';
import { planOf } from '../server/longsim/politics.js';
import { checkPlan, polyDist } from '../server/longsim/defence.js';
import { bodyOpenAt } from '../server/combat.js';
import { SIM } from '../shared/longsimDefs.js';
import { pointInBuilding } from '../shared/worldgen.js';
import { tripTime, wayTime, freeGround, backInTime, hoursTo } from '../server/longsim/trips.js';
import { clearTown, closeRing } from './longsimHelpers.js';

const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], quarter = (n) => SEEDS.filter((s) => s % 4 === n);
const alone = (sim) => { const [h, ...rest] = sim.crew(); for (const o of rest) sim.world.humans.delete(o.id); return h; };
const at = (sim, phase) => { sim.t = (phase - SIM.START) * SIM.DAY; sim.next.t = sim.t + SIM.DAY; };
const front = (w, b) => { const d = [...w.doors.values()].find((x) => x.buildingId === b.id), n = d.axis === 'z' ? { x: 0, z: d.side } : { x: d.side, z: 0 }; return [d.x + n.x * 1.6, d.z + n.z * 1.6]; };
// walks one step after the other with the job engine; the seconds it took, or null when it gave up
function walk(sim, h, stops, limit) {
  let done = null, t = 0;
  sim.jobDone = () => { done = true; h.job = null; }; sim.jobFailed = (o, why) => { done = why; h.job = null; };
  sim.give(h, { do: 'loot', out: true, i: 0, t: 0, stuck: 0, needs: {}, claims: [], label: 'a walk', steps: stops.map((go) => ({ go, stop: 0.8 })) });
  while (h.job && t < limit) { sim.world.humanPathBudget = 4; sim.world.time += 1 / 15; sim.plans.refresh(); runJob(sim, h, 1 / 15); t += 1 / 15; }
  return done === true ? t : null;
}

for (const q of [0, 1, 2, 3]) test(`trips: to the far places and home again, seeds ${quarter(q)}`, () => {
  for (const seed of quarter(q)) {
    const sim = new LongSim({ seed }); clearTown(sim);
    const h = alone(sim), s = sim.plans.yard.garden === 'south' ? -1 : 1, home = [0.25, s * 7.75];
    for (const kind of ['farm', 'lonely', 'lodge', 'supermarket', 'school']) {
      const b = Object.values(sim.world.buildings).find((x) => x.kind === kind), to = front(sim.world, b);
      Object.assign(h, { x: home[0], z: home[1], nav: null, gate: null, round: null, passed: null });
      const want = tripTime(sim, h, ...to), took = walk(sim, h, [to, home], want * 3 + 5);
      assert.ok(took !== null && took <= want * 3, `${seed} ${kind}: ${took?.toFixed(0)} s, reckoned ${want.toFixed(0)}, at ${h.x.toFixed(0)},${h.z.toFixed(0)}`);
    }
  }
});

for (const q of [0, 1, 2, 3]) test(`attacks: from every side they reach the home, seeds ${quarter(q)}`, () => {
  for (const seed of quarter(q)) {
    const sim = new LongSim({ seed }), w = sim.world; clearTown(sim);
    const h = alone(sim); Object.assign(h, { x: 0.25, z: 0.25, god: true });
    sim.wave = 1;
    for (const side of ['north', 'east', 'south', 'west']) { sim.fight = { n: 1, left: 1, sides: [side], plan: { tactic: 'rush' }, t0: 0 }; sim._spawn(); }
    sim.fight = null;
    const all = [...w.zombies.values()], late = new Set(all);
    assert.equal(all.length, 4);
    for (let t = 0; t < SIM.LIMIT && late.size; t += 1 / 15) { Object.assign(h, { x: 0.25, z: 0.25, hp: 100 }); w.tick(1 / 15); w.events.length = 0; for (const z of late) if (Math.abs(z.x) < 11 && Math.abs(z.z) < 9) late.delete(z); }
    assert.deepEqual([...late].map((z) => `${seed} ${z.zside} at ${z.x.toFixed(0)},${z.z.toFixed(0)}`), []);
  }
});

test('attacks: nobody starts or gathers in a house, a tree or the water', () => {
  for (const seed of [1, 4, 6, 9]) {
    const sim = new LongSim({ seed }), w = sim.world, ok = (x, z) => bodyOpenAt(w, x, z) && !w.waterAt(x, z) && !Object.values(w.buildings).some((b) => pointInBuilding(b, x, z)); clearTown(sim);
    sim.wave = 1;
    for (const side of ['north', 'east', 'south', 'west']) {
      sim.fight = { n: 200, left: 60, sides: [side], plan: { tactic: 'swarm' }, t0: 0 };
      for (let i = 0; i < 60; i++) sim._spawn();
      for (const z of w.zombies.values()) {
        assert.ok(ok(z.x, z.z), `${seed} ${side} starts at ${z.x},${z.z}`);
        assert.ok(ok(z.order.x, z.order.z) && !sim.plans.onPlot(z.order.x, z.order.z), `${seed} ${side} gathers at ${z.order.x},${z.order.z}`);
      }
      assert.ok(w.zombies.size >= 55, `${seed} ${side}: ${w.zombies.size} of 60 came`);
      w.zombies.clear();
    }
  }
});

test('free ground: the nearest a body fits, not in a house', () => {
  const sim = new LongSim({ seed: 3 }), w = sim.world, b = Object.values(w.buildings).find((x) => x.kind === 'house');
  const p = freeGround(w, b.pos.x, b.pos.z);
  assert.ok(p && !pointInBuilding(b, p.x, p.z) && bodyOpenAt(w, p.x, p.z));
  const lake = w.layout.waters.at(-1);
  assert.equal(freeGround(w, lake.x, lake.z, 5), null);
});

for (const seed of [1, 3, 4, 6]) test(`one gate to the lane, work behind the back wall: there and home again, seed ${seed}`, () => {
  const sim = new LongSim({ seed }); clearTown(sim);
  const s = sim.plans.yard.garden === 'south' ? 1 : -1, own = planOf(sim.crew()[0], sim), box = sim.plans.box;
  const plan = checkPlan({ wall: { corners: own.wall.corners, gates: [[4, -10 * s], [4, -11 * s]].filter((g) => own.wall.corners.some((c) => c[1] === g[1])), loopholes: 3 }, traps: { sides: ['all'], rows: 1 }, outer: null }, { yard: sim.plans.yard }).plan;
  assert.ok(plan && plan.wall.gates.length === 1);
  sim.setPlan(plan, 'test', 'voted'); closeRing(sim);
  for (const f of sim.plans.front) sim.add('spikes', f.x, f.z, { id: f.id, hurts: 5 });
  sim.stock.put(sim.stock.chests()[0], 'wood', 20); sim.plans.refresh();
  const back = sim.plans.front.filter((f) => f.side === (s > 0 ? 'south' : 'north')).sort((a, b) => Math.abs(a.x) - Math.abs(b.x))[0], trap = sim.world.structures.get(back.id);
  trap.hp = 10;
  const h = alone(sim), r = makeJob(sim, h, { do: 'repair', where: back.side });
  assert.ok(r.job?.out, r.no);
  sim._nextJob = () => {}; sim.give(h, r.job);
  let t = 0;
  while (h.job && t < 240) { Object.assign(h, { hunger: 90, thirst: 90, rest: 90 }); sim.step(1 / 15); sim.world.events.length = 0; t += 1 / 15; }
  assert.ok(trap.hp === trap.maxHp, `not mended after ${t.toFixed(0)} s, at ${h.x.toFixed(0)},${h.z.toFixed(0)}`);
  const home = walk(sim, h, [[0.25, 0.25]], 240 - t);
  assert.ok(home !== null, `not home, at ${h.x.toFixed(0)},${h.z.toFixed(0)}`);
  void box;
});

test('back before dark: nobody sets off late for a place far away, unless it is urgent', () => {
  const sim = new LongSim({ seed: 2 }); clearTown(sim);
  const h = sim.crew()[0], w = sim.world, lodge = Object.values(w.buildings).find((b) => b.kind === 'lodge'), spec = { do: 'loot', where: String(lodge.number) };
  const near = Object.values(w.buildings).filter((b) => b.number && b.area === 'next')[0];
  at(sim, 0.4); assert.ok(makeJob(sim, h, spec).job, makeJob(sim, h, spec).no);
  at(sim, 0.7);
  assert.match(makeJob(sim, h, spec).no || '', /dark/);
  assert.ok(makeJob(sim, h, { ...spec, force: true }).job);
  assert.ok(makeJob(sim, h, { do: 'loot', where: String(near.number) }).job, 'next door is fine');
  assert.ok(hoursTo(sim, lodge.pos.x, lodge.pos.z) > 0.7 && wayTime(sim, 0, 0, lodge.pos.x, lodge.pos.z) > 35);
  assert.equal(backInTime(sim, h, { steps: [{ go: [20, 20] }] }), true);
});

test('with everything near by felled they go to the forest', () => {
  const sim = new LongSim({ seed: 2 }); clearTown(sim); at(sim, 0.35);
  for (const t of sim.world.trees) if (Math.hypot(t.x, t.z) < 95) sim.world.destroyedTrees.add(t.id);
  const r = makeJob(sim, sim.crew()[0], { do: 'chop' });
  assert.ok(r.job, r.no);
  sim.stock.chests().forEach((c) => delete c.items.wood);
  assert.ok(propose(sim, sim.crew()[1]).some((o) => o.spec.do === 'chop' || o.spec.do === 'clear'));
});

test('they hear the dead gnawing at their own wall, wherever in the yard they are, even asleep', () => {
  const sim = new LongSim({ seed: 2 }); clearTown(sim); closeRing(sim); sim.plans.refresh();
  sim.t = (0.9 - SIM.START) * SIM.DAY; sim.next.t = Infinity;
  const h = alone(sim), side = 'east', a = sim.plans.sideAnchor(side);
  Object.assign(h, { x: -4.5, z: -3, yaw: -Math.PI / 2, asleep: 'floor' });
  sim.wave = 1; sim.fight = { n: 1, left: 1, sides: [side], plan: { tactic: 'breach' }, t0: sim.t, noticed: null };
  sim._spawn(); const z = [...sim.world.zombies.values()][0];
  Object.assign(z, { x: a.x + 30, z: a.z }); sim._look();
  assert.equal(sim.state, 'calm', 'thirty metres off: not yet');
  Object.assign(z, { x: a.x + 1.2, z: a.z }); sim._look();
  assert.equal(sim.state, 'fight', 'at the wall: heard');
});

test('two people meeting head-on in the hallway pass each other', async () => {
  const { walkTo } = await import('../server/humanNav.js');
  const { bareSim } = await import('./longsimHelpers.js');
  const slow = [];
  for (const [az, bz] of [[-4.5, -4.91], [-4.41, -4.8], [-3, -7], [4.3, 5.1], [1, 6.5], [0, -1]]) for (const x of [0.25, 0.73]) {
    const sim = bareSim(7); clearTown(sim);
    const [a, b, ...rest] = sim.crew(); for (const o of rest) sim.world.humans.delete(o.id);
    const s = Math.sign(bz - az), to = [[0.25, bz + s * 3.5], [0.25, az - s * 3.5]];
    Object.assign(a, { x, z: az }); Object.assign(b, { x, z: bz });
    let t = 0; const there = [false, false];
    for (; t < 12 && !(there[0] && there[1]); t += 1 / 15) { [a, b].forEach((h, i) => { there[i] ||= walkTo(sim.world, h, ...to[i], 3, 1 / 15, 0.6); }); sim.world.humanPathBudget = 4; sim.world.time += 1 / 15; sim.world.separateEntities(); }
    if (t > 7) slow.push(`${x} ${az}/${bz}: ${t.toFixed(0)} s, ${a.z.toFixed(1)} and ${b.z.toFixed(1)}`);
  }
  assert.deepEqual(slow, []);
});
test('coming home round the neighbours they do not turn back: lanes and gate pull the same way', async () => {
  const slow = [];
  for (const seed of [1, 3, 5, 7, 9, 12]) {
    const sim = new LongSim({ seed }); clearTown(sim); closeRing(sim); sim.plans.refresh();
    const h = alone(sim), s = sim.plans.yard.garden === 'south' ? 1 : -1;
    for (const [x, z] of [[-22.56, -6.7 * s], [23, -7 * s], [-30, 12 * s], [30, 14 * s], [2, 50 * s], [-3, -32 * s]]) {
      const p = freeGround(sim.world, x, z); Object.assign(h, { ...p, nav: null, gate: null, round: null, passed: null });
      sim._ringShut = sim._outerShut = sim._openings = sim._corners = undefined;
      const took = walk(sim, h, [[0.25, 0.25]], 75);
      if (took === null) slow.push(`${seed} from ${x},${z}: at ${h.x.toFixed(0)},${h.z.toFixed(0)}, gates ${sim.plans.gates.map((g) => `${g.x},${g.z}`)}`);
    }
  }
  assert.deepEqual(slow, []);
});
