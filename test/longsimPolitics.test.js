import test from 'node:test';
import assert from 'node:assert/strict';
import { LongSim } from '../server/longsim/Sim.js';
import { propose, SELF_CARE } from '../server/longsim/autopilot.js';
import { personaWords, POLITICS } from '../server/longsim/politics.js';
import { clearTown, leaderCamp, run, square, closeRing, stockFood, squareRaw, pageManager } from './longsimHelpers.js';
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

test('every person has a character in words and remembers at most 24 things', () => {
  const sim = new LongSim({ seed: 7 }), h = sim.crew()[0];
  assert.equal(personaWords(h.persona).split(';').length, 4);
  for (let i = 0; i < 30; i++) sim.politics.remember(h, `thing ${i}`);
  assert.equal(h.memory.length, 24);
  assert.equal(h.memory.at(-1).text, 'thing 29');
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

test('every new leader draws their own plan, the first one too, even right after the founding', () => {
  const sim = new LongSim({ seed: 7 }); clearTown(sim); square(sim); closeRing(sim);
  const [a, b] = sim.crew(), crown = (h) => sim.politics.crown(h, new Map([[h, [{ voter: h.name, vote: h.name, why: '' }]]]));
  sim.politics.lastPlan = sim.t; sim.defence.t = sim.t; // the founding plan is brand new and stands
  crown(a);
  assert.equal(sim.politics.wantPlan, true, 'the first leader draws');
  sim.politics.wantPlan = false; crown(a);
  assert.equal(sim.politics.wantPlan, false, 'kept as leader: no new plan for that');
  crown(b);
  assert.equal(sim.politics.wantPlan, true, 'a new leader draws');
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

// ---- the model calls (a fake endpoint) ----
const { Minds, MIND } = await import('../server/longsim/minds.js');
const { squarePlan } = await import('../server/longsim/defence.js');
const settle = (ms = 30) => new Promise((ok) => setTimeout(ok, ms));
// answer(q, i): what the fake endpoint says to the i-th question with that tag
function fakeMinds(sim, answer) {
  const asked = [], n = {};
  sim.minds = new Minds(sim, { readCfg: async () => ({ enabled: true, zombieModel: 'z', simModel: 's' }), ask: async (cfg, q) => { asked.push(q); const r = await answer(q, (n[q.tag] = (n[q.tag] ?? -1) + 1)); return r == null ? { ok: false, err: 'offline' } : { ok: true, raw: r }; } });
  return asked;
}
const freshCamp = () => { const sim = new LongSim({ seed: 7 }); leaderCamp(sim); for (const h of sim.crew()) h.boss = false; sim.politics.leaderSince = null; return sim; };

test('an election with garbled and missing answers still crowns somebody', async () => {
  const sim = freshCamp(), [a, b] = sim.crew();
  fakeMinds(sim, (q, i) => (q.tag !== 'longsim-elect' ? null : [`${b.name}|steady hands at night`, 'I think we should all just get along', null, `${b.name}|yes`][i]));
  sim.politics.elect('test');
  await settle();
  assert.ok(sim.boss(), 'somebody leads');
  assert.match(sim.minds.talkOf(sim.crew()[0].id).find((c) => c.role === 'elect')?.came || '', new RegExp(`votes for ${b.name}`));
  assert.equal(sim.politics.electing, false);
});

test('a defence plan that never parses: the leader\'s instinct plan is voted on instead', async () => {
  const sim = new LongSim({ seed: 7 }); leaderCamp(sim);
  const asked = fakeMinds(sim, (q) => (q.tag === 'longsim-defence' ? 'Well, I would build a strong wall all round, with gates.' : q.tag === 'longsim-planvote' ? 'YES|fine' : null));
  await sim.minds.designDefence('test');
  await settle();
  assert.equal(asked.filter((q) => q.tag === 'longsim-defence').length, 2, 'asked twice, then gave up');
  assert.ok(sim.rows.some((r) => /could not be built/.test(r.text)), 'the log says so');
  assert.ok(sim.rows.some((r) => r.kind === 'politics' && /proposes a new defence plan/.test(r.text)), 'their instinct plan is voted on');
});

test('near the hourly cap politics go by instinct, everyday choices keep asking', async () => {
  const sim = freshCamp();
  const asked = fakeMinds(sim, (q) => (q.tag === 'longsim-survivor' ? '1|that first' : `${sim.crew()[0].name}|ok`));
  for (let i = 0; i < MIND.PER_HOUR * 0.75; i++) sim.minds.calls.push(Date.now());
  assert.equal(sim.minds.spare(), false);
  sim.politics.elect('test');
  await settle();
  assert.ok(sim.boss(), 'elected by instinct');
  assert.equal(asked.filter((q) => q.tag === 'longsim-elect').length, 0, 'nobody asked for the election');
  const h = sim.crew()[1]; h.job = { do: 'rest' };
  await sim.minds._choose(h);
  assert.equal(asked.filter((q) => q.tag === 'longsim-survivor').length, 1, 'the everyday choice still asks');
});

test('an answer for somebody banished meanwhile is ignored', async () => {
  const sim = new LongSim({ seed: 7 }); leaderCamp(sim, 5);
  const b = sim.boss(), gone = sim.crew()[3];
  fakeMinds(sim, async (q) => { await settle(40); return q.tag === 'longsim-planvote' ? 'NO|too much' : null; });
  sim.politics.propose(squarePlan(16), b, 'test');
  sim.banish(gone, b);
  await settle(120);
  const row = sim.rows.find((r) => /proposes a new defence plan/.test(r.text));
  assert.ok(row, 'the vote was counted');
  assert.ok(!row.more.votes.some((v) => v.who === gone.name), 'without the banished');
  assert.match(row.text, new RegExp(`of ${sim.crew().length} are for it`));
});

test('the leader is told how each stands to them, and may punish and replan', async () => {
  const sim = new LongSim({ seed: 7 }); leaderCamp(sim);
  const b = sim.boss(), x = sim.crew()[2]; x.refused = 2;
  sim.politics.lastPlan = sim.t - POLITICS.REPLAN - 1;
  const asked = fakeMinds(sim, (q) => (q.tag === 'longsim-leader' ? JSON.stringify({ say: 'Listen.', goal: 'hold the wall', punish: [{ who: x.name, how: 'warning', why: 'refused twice' }], replan: 'the north is wide open' }) : null));
  await sim.minds._lead();
  await settle();
  assert.match(asked.find((q) => q.tag === 'longsim-leader').user, /HOW THEY STAND TO YOU/);
  assert.ok(sim.rows.some((r) => r.text.includes(`punishes ${x.name} with a warning`)), 'punished');
  assert.equal(x.refused, 0);
  assert.ok(asked.some((q) => q.tag === 'longsim-defence'), 'a new plan is drawn');
  assert.ok(b.boss);
});

test('a rule talked over with the models: an objection is rewritten by the proposer, then all agree', async () => {
  const sim = new LongSim({ seed: 7 }); leaderCamp(sim);
  const R = sim.rules, [a, b] = sim.crew();
  const asked = fakeMinds(sim, (q, i) => q.tag === 'longsim-rule' ? (q.user.includes(`You are ${b.name}`) && /THE RULE NOW: "[^"]*twice/.test(q.user) ? 'CHANGE|three times, not twice' : 'AGREE|fair enough')
    : q.tag === 'longsim-rulerewrite' ? 'Who refuses three times keeps the night watch.' : null);
  R.propose(a, { text: 'Who refuses twice keeps the night watch.' });
  await settle(); R.tick(); await settle(); R.tick(); await settle();
  assert.equal(R.list.length, 1, R.talk && JSON.stringify(R.talk.history));
  assert.match(R.list[0].text, /three times/);
  assert.equal(R.list[0].kind, 'punishLadder');
  assert.equal(R.list[0].n, 3);
  assert.ok(asked.some((q) => q.tag === 'longsim-rulerewrite' && /three times, not twice/i.test(q.user)), 'the proposer reads the objection');
  assert.match(sim.minds.outlook(), /OUR RULES[^\n]*three times/, 'every prompt carries their rules');
});

test('by the fire a model may propose a rule; the leader may propose one and give in to a group', async () => {
  const sim = new LongSim({ seed: 7 }); leaderCamp(sim);
  const R = sim.rules, [boss, a, b] = sim.crew();
  fakeMinds(sim, (q) => (q.tag === 'longsim-evening' ? JSON.stringify({ say: 'We lose people out there.', wish: null, rule: 'Nobody goes looting alone.' }) : null));
  await sim.minds._fire(a);
  assert.equal(R.talk?.text, 'Nobody goes looting alone.');
  R.talk = null; sim.t += SIM.DAY; // one discussion a day
  const g = { id: 'g1', cause: 'the plan', members: [a.name, b.name], speaker: a.name, since: sim.t };
  sim.groups = [g];
  fakeMinds(sim, (q) => (q.tag === 'longsim-leader' ? JSON.stringify({ say: 'Fine.', goal: 'peace', concede: a.name, rule: 'At least two on watch at night.' }) : null));
  await sim.minds._lead();
  assert.equal(sim.groups.length, 0, 'the group dissolved');
  assert.equal(R.talk?.text, 'At least two on watch at night.');
  assert.equal(R.talk.by, boss.name);
});

test('a group speaks through its speaker\'s model: demand, counter plan or no confidence', async () => {
  const sim = new LongSim({ seed: 7 }); leaderCamp(sim);
  const [, a, b] = sim.crew();
  const g = { id: 'g1', cause: 'the plan', members: [a.name, b.name], speaker: a.name, since: sim.t };
  sim.groups = [g];
  const asked = fakeMinds(sim, (q) => (q.tag === 'longsim-group' ? 'DEMAND|We want a say in the wall.' : null));
  sim.politics.groupsAct();
  await settle();
  assert.match(asked.find((q) => q.tag === 'longsim-group').user, new RegExp(b.name));
  assert.equal(g.demand, 'We want a say in the wall.');
  assert.ok(sim.refusals.some((r) => /We want a say/.test(r)), 'the leader hears it');
});

test('the log of an election says who voted for whom (the page shows who, yes and why)', () => {
  const sim = freshCamp();
  sim.politics.elect('test');
  const row = sim.rows.find((r) => /the leader \(/.test(r.text));
  assert.ok(row.more.votes.length === sim.crew().length);
  for (const v of row.more.votes) { assert.ok(sim.byName(v.who), `who: ${v.who}`); assert.equal(typeof v.yes, 'boolean'); assert.match(v.why, /^for (themselves|[A-Z][a-z]+): /); }
});

test('a whole run of a leader nobody trusts: orders refused, sulking, punishment, a group, and the camp lives on', () => {
  const sim = leaderCamp(new LongSim({ seed: 7 }), 5), P = sim.politics, b = sim.boss();
  stockFood(sim, 6);
  b.persona.strictness = 0.8;
  for (const h of P.others()) { h.trust = 8; h.persona.loyalty = 0.2; }
  let sulked = 0, last = -Infinity;
  run(sim, 0.8, () => {
    if (sim.t - last < 60) return;
    last = sim.t;
    for (const h of P.others()) sim.assign(h.name, { do: 'chop' }); // the leader's model would order like this
    sulked = Math.max(sulked, P.others().filter((h) => h.sulk && sim.t < h.sulk.until).length);
  });
  const rows = sim.rows.filter((r) => r.kind === 'politics');
  assert.ok(rows.filter((r) => /refuses .*order/.test(r.text)).length >= 2, 'orders refused');
  assert.ok(sulked >= 1, 'somebody sulked');
  assert.ok(rows.some((r) => /punishes/.test(r.text)), 'the leader punished');
  assert.ok(rows.some((r) => /stand together against/.test(r.text)), 'they stood together');
  if (process.env.SHOW) console.log(rows.map((r) => r.text).join('\n'));
  assert.ok(!sim.over);
  assert.equal(sim.crew().length + (sim.banished || []).length, 5, 'nobody died of it');
});

// ---- leaders draw; walls per side in the prompt ----
import { defenceSystem, parseFoundVote } from '../server/longsim/prompts.js';
import { checkPlan } from '../server/longsim/defence.js';

test('no answer from the plan model: the instinct plan is only proposed if the leader would change it', async () => {
  const sim = new LongSim({ seed: 7 }); leaderCamp(sim);
  fakeMinds(sim, () => null);
  sim.politics.wouldChange = () => false;
  await sim.minds.designDefence('test'); await settle();
  assert.ok(!sim.rows.some((r) => /proposes a new defence plan/.test(r.text)));
});
test('the founding counts as the last plan: no replan offered the next morning', () => {
  const sim = new LongSim({ seed: 7 });
  assert.ok(Number.isFinite(sim.politics.lastPlan) && sim.politics.lastPlan <= sim.t);
});
test('the defence prompt offers a wall per side or none and says what dropping costs', () => {
  const DEFENCE_SYSTEM = defenceSystem();
  assert.match(DEFENCE_SYSTEM, /"sides"/); assert.match(DEFENCE_SYSTEM, /no wall|none/i); assert.match(DEFENCE_SYSTEM, /140/); assert.match(DEFENCE_SYSTEM, /torn down|tear/i);
  assert.doesNotMatch(DEFENCE_SYSTEM, /a closed wall with loopholes/);
});
test('a leader\'s plan with a wall on two sides is built as drawn', async () => {
  const sim = new LongSim({ seed: 7 }); leaderCamp(sim);
  fakeMinds(sim, (q) => (q.tag === 'longsim-defence' ? JSON.stringify({ ...squareRaw(15, [[0, -15]]), wall: { ...squareRaw(15, [[0, -15]]).wall, sides: ['north', 'east'] }, why: 'they come from the north' }) : q.tag === 'longsim-planvote' ? 'YES|fine' : null));
  await sim.minds.designDefence('test'); await settle();
  assert.deepEqual(sim.plans.plan.wall.sides, ['north', 'east']);
});

// ---- the founding from the models ----
const first = (q) => String(q.user || '').split('\n')[0]; // "You are NAME, ..."
test('the founding with models: each draws a plan with their own model, they vote, the winner is built', async () => {
  const sim = new LongSim({ seed: 7, founding: 'models' }); clearTown(sim);
  assert.equal(sim.plans.slots.length, 0, 'nothing planned while they talk');
  const [a] = sim.crew();
  const asked = fakeMinds(sim, (q) => (q.tag === 'longsim-defence' ? (first(q).includes(a.name) ? JSON.stringify({ ...squareRaw(15, [[0, -15]]), wall: { ...squareRaw(15, [[0, -15]]).wall, sides: ['north'] }, why: 'mine' }) : 'no idea') : q.tag === 'longsim-foundvote' ? `1|${a.name} has it right` : null));
  await sim.minds.found(); await settle();
  assert.deepEqual(sim.plans.plan.wall.sides, ['north']);
  assert.equal(sim.founding, null);
  assert.ok(asked.filter((q) => q.tag === 'longsim-defence').length >= sim.crew().length, 'everybody was asked');
  assert.ok(sim.rows.some((r) => r.kind === 'politics' && /Nobody leads yet/.test(r.text) && r.text.includes(a.name)));
});
test('the founding without an answer in 120 s of game time goes by instinct', () => {
  const sim = new LongSim({ seed: 7, founding: 'models' }); clearTown(sim);
  run(sim, 130 / SIM.DAY);
  assert.equal(sim.founding, null); assert.ok(sim.plans.slots.length > 0);
});
test('without minds the founding is instinct at once, as before', () => {
  const sim = new LongSim({ seed: 7 });
  assert.equal(sim.founding ?? null, null); assert.ok(sim.plans.slots.length > 0);
});
test('saved in the middle of the founding talk: after a restart they are still founding', () => {
  const sim = new LongSim({ seed: 7, founding: 'models' });
  const back = new LongSim({ saved: JSON.parse(JSON.stringify(sim.snapshot())) });
  assert.ok(back.founding, 'still founding');
  assert.equal(back.plans.slots.length, 0);
});
test('a run started with models switched off on /llm is founded by instinct at once', async () => {
  const m = await pageManager(); // readCfg: enabled false
  assert.equal(m.sim.founding ?? null, null); assert.ok(m.sim.plans.slots.length > 0);
});
test('parseFoundVote: a number in range and why, else null', () => {
  assert.deepEqual(parseFoundVote('2|walls first', 3), { pick: 1, why: 'walls first' });
  assert.equal(parseFoundVote('7|x', 3), null); assert.equal(parseFoundVote('I like them all', 3), null);
});
test('a tie at the founding goes to a plan a model drew, not to a character plan', () => {
  const sim = new LongSim({ seed: 7, founding: 'models' }); clearTown(sim);
  const crew = sim.crew(), drawn = checkPlan({ ...squareRaw(15, [[0, -15]]), wall: { ...squareRaw(15, [[0, -15]]).wall, sides: ['north'] }, why: 'drawn' }).plan;
  const offers = crew.map((h, i) => (i === 1 ? { by: h, plan: drawn } : sim.politics.instinctOffer(h)));
  sim.politics.found(offers, crew.map((h, i) => ({ voter: h, pick: i, why: 'mine' }))); // everybody for their own
  assert.deepEqual(sim.plans.plan.wall.sides, ['north']);
});
