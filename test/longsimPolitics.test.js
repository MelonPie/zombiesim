import test from 'node:test';
import assert from 'node:assert/strict';
import { LongSim } from '../server/longsim/Sim.js';
import { propose } from '../server/longsim/autopilot.js';
import { personaWords, POLITICS } from '../server/longsim/politics.js';
import { clearTown, leaderCamp, run, square, closeRing } from './longsimHelpers.js';
import { SIM } from '../shared/longsimDefs.js';
import { DO } from '../server/longsim/jobs.js';

const DO_bandage = (sim, h, p) => { sim.stock.take(sim.stock.nearestWith(['bandage'], h.x, h.z), 'bandage', 1); h.cargo.bandage = 1; return DO.bandage(sim, h, { who: p.id }); };

// ---- characters, memory, relations ----

test('relations grow with what they live through together', () => {
  const sim = new LongSim({ seed: 7 }), [a, b] = sim.crew(), P = sim.politics;
  P.relate(a, b, 'helped'); P.relate(a, b, 'work');
  assert.ok(P.likes(a, b) > 0.25 && P.likes(b, a) >= 0, `${P.likes(a, b)} ${P.likes(b, a)}`);
  P.relate(b, a, 'punished');
  assert.ok(P.likes(b, a) < 0);
});

test('a medic bandages the one they like first', () => {
  const sim = new LongSim({ seed: 7 }); clearTown(sim);
  const [medic, x, y] = sim.crew(); medic.role = 'medic';
  x.bleeding = true; y.bleeding = true;
  sim.politics.relate(medic, y, 'helped'); sim.politics.relate(medic, y, 'helped');
  const first = propose(sim, medic).find((o) => o.spec.do === 'bandage' && o.spec.who);
  assert.equal(first.spec.who, y.name);
});

test('who bandages somebody is liked for it', () => {
  const sim = new LongSim({ seed: 7 }); clearTown(sim);
  const [a, b] = sim.crew(); b.bleeding = true;
  const before = sim.politics.likes(b, a);
  sim.politics.helped(a, b);
  assert.ok(sim.politics.likes(b, a) > before);
});

test('they like a little more who works on the same thing, and lean towards friends\' jobs', () => {
  const sim = new LongSim({ seed: 7 }); clearTown(sim);
  const [a, b] = sim.crew();
  sim.politics.workedOn(a, 'build:palisade:north'); sim.politics.workedOn(b, 'build:palisade:north');
  assert.ok(sim.politics.likes(a, b) > 0 && sim.politics.likes(b, a) > 0);
});

test('every person has a character in words and remembers at most 8 things', () => {
  const sim = new LongSim({ seed: 7 }), h = sim.crew()[0];
  assert.equal(personaWords(h.persona).split(';').length, 4);
  for (let i = 0; i < 10; i++) sim.politics.remember(h, `thing ${i}`);
  assert.equal(h.memory.length, 8);
  assert.equal(h.memory.at(-1).text, 'thing 9');
});

test('being bandaged makes one like the one who did it; a friend\'s job is a little more tempting', () => {
  const sim = new LongSim({ seed: 7 }); clearTown(sim);
  const [a, b] = sim.crew(); b.bleeding = true;
  sim.stock.put(sim.stock.chests()[0], 'bandage', 3);
  DO_bandage(sim, a, b);
  assert.ok(sim.politics.likes(b, a) > 0.2, 'bandaged');
  const c = sim.crew()[2]; c.job = { do: 'chop', claims: [] };
  const chop = () => propose(sim, a).find((o) => o.spec.do === 'chop')?.score || 0, before = chop();
  sim.politics.relate(a, c, 'helped'); sim.politics.relate(a, c, 'helped');
  assert.ok(chop() > before, `${chop()} > ${before}`);
});

test('an evening by the fire together, a job finished side by side: they get closer', () => {
  const sim = new LongSim({ seed: 7 }); clearTown(sim);
  const [a, b] = sim.crew(), was = sim.politics.likes(a, b);
  sim.politics.council();
  assert.ok(sim.politics.likes(a, b) > was, 'the fire');
  const before = sim.politics.likes(a, b);
  for (const h of [a, b]) { h.job = { do: 'build', what: 'palisade', where: 'north', label: 'x', steps: [] }; sim.jobDone(h); }
  assert.ok(sim.politics.likes(a, b) > before, 'the work');
});

// ---- no leader at first, then an election ----

test('nobody leads until dusk of day 2; the founding plan is one of theirs', () => {
  const sim = new LongSim({ seed: 7 }); clearTown(sim);
  assert.equal(sim.boss(), null);
  assert.match(sim.defence.how, /agreed/);
  const due = (1 + SIM.DUSK - SIM.START) * SIM.DAY;
  run(sim, (due - 30) / SIM.DAY); assert.equal(sim.boss(), null, 'not before');
  run(sim, 60 / SIM.DAY); assert.ok(sim.boss(), 'elected at dusk of day 2');
  assert.ok(sim.rows.some((r) => r.kind === 'politics' && /is the leader/.test(r.text)));
});

test('a fresh leader starts above the line: trust at least 45, no refusals for half a day', () => {
  const sim = new LongSim({ seed: 7 }); clearTown(sim);
  for (const h of sim.crew()) h.persona.loyalty = 0; // the least loyal there are
  const b = sim.crew()[0];
  sim.politics.crown(b, new Map([[b, [{ voter: b.name, vote: b.name, why: '' }]]])); // only their own vote
  for (const h of sim.politics.others()) {
    assert.ok(h.trust >= POLITICS.TRUST_FLOOR, `${h.name} ${h.trust}`);
    h.trust = 0;
    for (let i = 0; i < 20; i++) { h.roll = null; assert.equal(sim.politics.obeys(h, { do: 'build', what: 'palisade' }), null, 'no refusals right after an election'); }
  }
});

test('a camp of two elects without deadlock; a camp of one crowns its last', () => {
  const sim = new LongSim({ seed: 7 }); clearTown(sim);
  for (const h of sim.crew().slice(2)) sim.world.humans.delete(h.id);
  sim.politics.elect('test');
  assert.ok(sim.boss(), 'two');
  const sim1 = new LongSim({ seed: 8 }); clearTown(sim1);
  for (const h of sim1.crew().slice(1)) sim1.world.humans.delete(h.id);
  sim1.politics.elect('test');
  assert.equal(sim1.boss(), sim1.crew()[0], 'one');
});

test('the leader dies: nobody takes over, they elect again 0.3 days later', () => {
  const sim = new LongSim({ seed: 7 }); leaderCamp(sim);
  const b = sim.boss(); b.hp = 0;
  run(sim, 2 / SIM.DAY);
  assert.equal(sim.boss(), null);
  assert.ok(Math.abs(sim.politics.nextElection - (sim.t + 0.3 * SIM.DAY)) < 5);
});

test('an election does not bring a new plan by itself: only an old plan or one with little wall', () => {
  const sim = new LongSim({ seed: 7 }); clearTown(sim); square(sim); closeRing(sim);
  const [a, b] = sim.crew(), crown = (h) => sim.politics.crown(h, new Map([[h, [{ voter: h.name, vote: h.name, why: '' }]]]));
  sim.t = 0.5 * SIM.DAY; crown(a); crown(b);
  assert.equal(sim.politics.wantPlan, false, 'a young plan with its wall standing is kept');
  for (const s of sim.plans.slots.slice(0, 100)) sim.world.structures.delete(s.id);
  crown(a);
  assert.equal(sim.politics.wantPlan, true, 'little of the wall stands: draw anew');
});
