import test from 'node:test';
import assert from 'node:assert/strict';
import { LongSim } from '../server/longsim/Sim.js';
import { propose, SELF_CARE } from '../server/longsim/autopilot.js';
import { personaWords, POLITICS } from '../server/longsim/politics.js';
import { clearTown, leaderCamp, run, square, closeRing, stockFood } from './longsimHelpers.js';
import { takeGear, giveGear } from '../server/survivorGear.js';
import { addToBelt } from '../server/Survivor.js';
import { getItem } from '../shared/items.js';

const giveGun = (sim, h) => { for (const s of [...h.belt]) if (s && ['pistol', 'rifle', 'crossbow'].includes(s.id)) takeGear(h, s.id); giveGear(h, 'pistol', 1); };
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

// ---- trust, refusing, sulking, recall ----

const doubter = (sim) => { const h = sim.politics.others()[0]; h.trust = 5; h.persona.loyalty = 0; return h; };
const refuseOnce = (sim, h, spec = { do: 'build', what: 'palisade' }) => { let no = null; for (let i = 0; i < 60 && !no; i++) { h.roll = null; h.sulk = null; no = sim.politics.obeys(h, spec); } return no; };

test('below 40 trust orders may be refused, and who refuses sulks for an hour', () => {
  const sim = leaderCamp(new LongSim({ seed: 7 })), h = doubter(sim);
  assert.ok(refuseOnce(sim, h));
  assert.ok(h.sulk && h.sulk.until >= sim.t + SIM.DAY / 24 - 1, 'an hour of sulking');
  const l = propose(sim, h);
  assert.ok(l.length && l.every((o) => SELF_CARE.includes(o.spec.do) && !o.spec.who), `only themselves: ${l.map((o) => o.key).join(', ')}`);
  h.roll = null;
  assert.equal(sim.politics.obeys(h, { do: 'eat' }), null, 'never refused: eating');
});

test('one roll per person per two game hours', () => {
  const sim = leaderCamp(new LongSim({ seed: 7 })), h = doubter(sim);
  const first = sim.politics.obeys(h, { do: 'build', what: 'palisade' });
  for (let i = 0; i < 10; i++) { sim.t += 6; assert.equal(!!sim.politics.obeys(h, { do: "chop" }), !!first); } // 60 s: within two game hours (75 s)
});

test('sulking ends when an attack is noticed', () => {
  const sim = leaderCamp(new LongSim({ seed: 7 })), h = doubter(sim);
  refuseOnce(sim, h); assert.ok(h.sulk);
  sim._alarm(sim.boss(), 'saw');
  assert.equal(h.sulk, null);
});

test('a late, hard attack costs less trust per death than an early one', () => {
  const lost = (wave) => { const sim = leaderCamp(new LongSim({ seed: 7 })), h = sim.politics.others()[0]; h.trust = 60; sim.politics.afterAttack(1, 0, wave); return 60 - h.trust; };
  assert.ok(lost(30) < lost(1) * 0.5, `${lost(30)} < ${lost(1)}`);
});

test('no recall while an attack goes on, nor the night after deaths', () => {
  const sim = leaderCamp(new LongSim({ seed: 7 })), b = sim.boss();
  sim.politics.leaderSince = sim.t - 2 * SIM.DAY;
  for (const h of sim.politics.others()) h.trust = 5;
  sim.fight = { t0: sim.t }; sim.politics.council();
  assert.equal(sim.boss(), b, 'not during an attack');
  sim.fight = null; sim.politics.afterAttack(1, 0, 3); for (const h of sim.politics.others()) h.trust = 5;
  sim.politics.council();
  assert.equal(sim.boss(), b, 'not the night after deaths');
  sim.t += SIM.DAY; sim.politics.council();
  assert.ok(sim.rows.some((r) => /lost their trust/.test(r.text)), 'later they do');
});

// ---- punishment, its brakes, banishment ----

test('punishment only after two refusals, and never past the brakes', () => {
  const sim = leaderCamp(new LongSim({ seed: 7 })), P = sim.politics, b = sim.boss(), h = P.others()[0];
  assert.match(P.punish(b, h, 'warning'), /not refused often enough/);
  h.refused = 2; assert.match(P.punish(b, h, 'banish'), /fewer than 5/);
  h.refused = 2; stockFood(sim, 0.5); assert.match(P.punish(b, h, 'rations'), /food/);
  h.refused = 2; giveGun(sim, h);
  assert.equal(P.punish(b, h, 'disarm'), null);
  assert.ok(!sim.gunOf(h), 'the gun is in the stores');
  sim._alarm(sim.crew()[1], 'saw');
  assert.ok(sim.gunOf(h), 'it comes back when they come');
});

test('too hard a punishment costs the others\' trust, a fair one gains a little', () => {
  const hard = () => { const sim = leaderCamp(new LongSim({ seed: 7 })), P = sim.politics, [h, o] = P.others(); o.persona.strictness = 0; o.persona.loyalty = 0.5; o.trust = 60; h.refused = 2; P.punish(sim.boss(), h, 'disarm'); return o.trust - 60; };
  const fair = () => { const sim = leaderCamp(new LongSim({ seed: 7 })), P = sim.politics, [h, o] = P.others(); o.persona.strictness = 0.5; o.trust = 60; h.refused = 3; P.punish(sim.boss(), h, 'warning'); return o.trust - 60; };
  assert.ok(hard() < -5 && fair() > 0, `${hard()} ${fair()}`);
});

test('a banished one takes neither the last gun nor the last medkit, and may come back with a grudge', () => {
  const sim = leaderCamp(new LongSim({ seed: 7 }), 6), P = sim.politics, b = sim.boss();
  for (const o of sim.crew()) for (const s of [...o.belt]) if (s && ['pistol', 'rifle', 'crossbow', 'medkit'].includes(s.id)) takeGear(o, s.id);
  for (const c of sim.stock.chests()) { delete c.items.pistol; delete c.items.medkit; }
  const h = P.others()[0]; giveGun(sim, h); addToBelt(h, 'medkit', 1, getItem('medkit'));
  h.refused = 3; assert.equal(P.punish(b, h, 'banish'), null);
  assert.ok(!sim.crew().includes(h));
  assert.ok(sim.stock.count('pistol') >= 1 && sim.stock.count('medkit') >= 1, 'they stay');
  sim.t += 3.2 * SIM.DAY; sim.wave = 30; sim.lastNewcomer = 0;
  const back = sim.backFromBanishment();
  assert.ok(back && back.name === h.name, 'the banished one comes back');
  assert.equal(Math.round(back.trust), 20);
  assert.ok(back.memory.some((m) => /banished/.test(m.text)));
});

// ---- standing together ----

test('two who refuse the same decision stand together; one alone is no group; at most two groups', () => {
  const sim = leaderCamp(new LongSim({ seed: 9 }), 6), P = sim.politics, [a, b, c, d] = P.others();
  P.grieve(a, 'build palisade north'); assert.equal(sim.groups.length, 0, 'one alone');
  P.grieve(b, 'build palisade north');
  assert.equal(sim.groups.length, 1);
  assert.deepEqual(sim.groups[0].members.slice().sort(), [a.name, b.name].sort());
  assert.equal(sim.groups[0].speaker, [a, b].sort((x, y) => y.persona.ambition - x.persona.ambition)[0].name);
  assert.ok(P.likes(a, b) > 0, 'solidarity');
  P.grieve(c, 'chop'); P.grieve(d, 'chop'); P.grieve(c, 'loot'); P.grieve(d, 'loot');
  assert.ok(sim.groups.length <= 2, 'two at most');
  assert.ok(sim.groups.every((g, i) => g.members.every((m) => !sim.groups.some((o, j) => j !== i && o.members.includes(m)))), 'nobody in two');
});

test('a group of half the camp can force an election, but not the day after one', () => {
  const sim = leaderCamp(new LongSim({ seed: 9 }), 4), P = sim.politics, [a, b] = P.others(), lead = sim.boss();
  P.grieve(a, 'x'); P.grieve(b, 'x');
  P.leaderSince = sim.t - 0.5 * SIM.DAY;
  P.groupAct(sim.groups[0], { act: 'noconfidence', text: 'enough' });
  assert.equal(sim.boss(), lead, 'not within a day of the election');
  P.leaderSince = sim.t - 2 * SIM.DAY;
  P.groupAct(sim.groups[0], { act: 'noconfidence', text: 'enough' });
  assert.ok(sim.rows.some((r) => r.kind === 'politics' && /Election/.test(r.text) && /no confidence|enough/.test(r.text)));
});

test('punishing a member costs every member twice the trust', () => {
  const sim = leaderCamp(new LongSim({ seed: 9 }), 6), P = sim.politics, [a, b, c] = P.others();
  for (const o of [b, c]) { o.persona.strictness = 0; o.persona.loyalty = 0.5; o.trust = 70; }
  P.grieve(a, 'x'); P.grieve(b, 'x'); a.refused = 2;
  P.punish(sim.boss(), a, 'watch');
  assert.ok(70 - b.trust > (70 - c.trust) * 1.8, `${70 - b.trust} vs ${70 - c.trust}`);
});

test('the leader gives in: the group dissolves and its members trust more', () => {
  const sim = leaderCamp(new LongSim({ seed: 9 }), 4), P = sim.politics, [a, b] = P.others();
  P.grieve(a, 'x'); P.grieve(b, 'x'); a.trust = 30; b.trust = 30;
  P.concede(sim.groups[0]);
  assert.equal(sim.groups.length, 0);
  assert.ok(a.trust > 30 && b.trust > 30);
});

test('a group falls apart after three days, or when their trust is back', () => {
  const sim = leaderCamp(new LongSim({ seed: 9 }), 4), P = sim.politics, [a, b] = P.others();
  P.grieve(a, 'x'); P.grieve(b, 'x');
  a.trust = 60; b.trust = 60; P.tidyGroups();
  assert.equal(sim.groups.length, 0, 'trust back');
  P.grieve(a, 'y'); P.grieve(b, 'y'); a.trust = 20; b.trust = 20; sim.t += 3.1 * SIM.DAY; P.tidyGroups();
  assert.equal(sim.groups.length, 0, 'three days');
});
