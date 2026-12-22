import test from 'node:test';
import assert from 'node:assert/strict';
import { LongSim } from '../server/longsim/Sim.js';
import { propose } from '../server/longsim/autopilot.js';
import { personaWords } from '../server/longsim/politics.js';
import { clearTown } from './longsimHelpers.js';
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
