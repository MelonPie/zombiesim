// The settlers of /longsim as people: pasts, memories, moods, graves, things to do that are not work.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PEOPLE, PASTS, STRENGTHS, BURDENS, pastOf, groupOf, sizeOf, LOOT } from '../shared/longsimDefs.js';
import { LOOT_TABLES } from '../shared/items.js';
import { SIM, dayOf } from '../shared/longsimDefs.js';
import { bareSim, clearTown, leaderCamp, bareLayout, run } from './longsimHelpers.js';
import { LongSim } from '../server/longsim/Sim.js';
import { Minds } from '../server/longsim/minds.js';
import { KEEP, KIND_WEIGHT, makeMemory, pickMemories, convictionFrom, holdConviction } from '../server/longsim/memories.js';
import { propose, URGENT } from '../server/longsim/autopilot.js';
import { parseConviction } from '../server/longsim/prompts.js';

// a run saved and loaded again; `change(snapshot)` before
const again = (sim, change = () => {}) => { const s = JSON.parse(JSON.stringify(sim.snapshot())); change(s); return new LongSim({ saved: s, layout: bareLayout(s.seed) }); };
// minds that answer what `raw(q)` says and keep what they were asked
function listening(sim, raw = () => '') {
  const asked = [];
  sim.minds = new Minds(sim, { readCfg: async () => ({ enabled: true, zombieModel: 'small', simModel: 'big' }), ask: async (cfg, q) => { asked.push(q); return { ok: true, raw: raw(q) }; } });
  return asked;
}

// ---- pasts ----

test('everybody has a past whose strength and burden exist', () => {
  for (const [name, , trait] of PEOPLE) {
    const p = PASTS[name];
    assert.ok(p?.past.length > 20 && STRENGTHS[p.strength]?.text && BURDENS[p.burden]?.text, name);
    assert.ok(!trait.includes(p.past), 'what weighs on them is not told to everybody');
    assert.ok(!/\d/.test(p.past), `${name}: no numbers`);
  }
  const smokers = PEOPLE.filter(([n]) => PASTS[n].burden === 'smoker').length;
  assert.ok(smokers >= 2 && smokers <= 4);
  assert.deepEqual(pastOf('Stranger 12'), pastOf('Stranger 12'));
  assert.ok(STRENGTHS[pastOf('Stranger 12').strength] && BURDENS[pastOf('Stranger 12').burden]);
});

test('a strength makes the work it names faster, and no other', () => {
  const sim = bareSim(), otto = sim.byName('Otto'); otto.skill = 'none'; otto.rest = 90;
  assert.ok(sim.workTime(otto, 10, 'builder') < 9 && sim.workTime(otto, 10, 'medic') === 10);
});

test('sharp eyes see further, the thrifty get hungry later, bad dreams cost sleep after an attack', () => {
  const sim = bareSim(); clearTown(sim);
  const [a, b] = sim.crew();
  sim.t = 900 * 0.2; // noon
  a.name = 'Paul'; b.name = 'Emil'; // eyes; not
  for (const h of [a, b]) { h.x = 0; h.z = 0; h.yaw = 0; }
  assert.ok(!sim.tooDark(a, { x: 0, z: 41 }) && sim.tooDark(b, { x: 0, z: 41 }));
  a.name = 'Greta'; a.hunger = b.hunger = 80; sim._needs(10);
  assert.ok(a.hunger > b.hunger);
  sim.t = 900 * 0.6; // night
  a.name = 'Jonas'; b.name = 'Otto';
  const slept = (h) => { h.rest = 40; h.asleep = 'floor'; h.hunger = h.thirst = 80; sim._needs(10); const got = h.rest - 40; h.asleep = null; return got; };
  assert.ok(Math.abs(slept(a) - slept(b)) < 0.01, 'a quiet night');
  sim.waves.push({ n: 1, t: sim.t - 30, sides: ['north'] });
  assert.ok(slept(a) < slept(b) * 0.6);
});

test('a grudge: less liking lost is not forgotten by small things', () => {
  const sim = bareSim(), [a, b, c] = sim.crew(), P = sim.politics; a.name = 'Clara';
  P.bond(a, c.name, -0.2); P.bond(b, c.name, -0.2);
  assert.ok(a.bonds[c.name] < b.bonds[c.name] - 0.05);
  const was = a.bonds[c.name]; P.bond(a, c.name, 0.03); P.bond(b, c.name, 0.03);
  assert.ok(a.bonds[c.name] === was && b.bonds[c.name] > -0.2);
  P.bond(a, c.name, 0.25); assert.ok(a.bonds[c.name] > was, 'something that counts does count');
});

test('cigarettes are rare, small, and only here', () => {
  assert.ok(!Object.values(LOOT_TABLES).some((l) => JSON.stringify(l).includes('cigarettes')));
  assert.equal(groupOf('cigarettes'), 'parts'); assert.equal(sizeOf('cigarettes'), 0.1);
  for (const k of ['car', 'drawer', 'desk']) { const l = LOOT[k], c = l.find((e) => e[0] === 'cigarettes'); assert.ok(c && c[3] / l.reduce((n, e) => n + e[3], 0) < 0.04, k); }
});

// ---- memories and convictions ----

test('the heaviest memories survive forty light ones', () => {
  const sim = bareSim(), h = sim.crew()[0], P = sim.politics;
  P.remember(h, 'Ilse died', { kind: 'friendDied' });
  for (let i = 0; i < 40; i++) P.remember(h, `small thing ${i}`);
  assert.equal(h.memory.length, KEEP);
  assert.ok(h.memory.some((m) => m.text === 'Ilse died'));
  assert.equal(h.memory.at(-1).text, 'small thing 39', 'the newest stays as well');
});

test('a death is remembered by everybody, by a friend more', () => {
  const sim = bareSim(); clearTown(sim);
  const [a, b, c] = sim.crew(); b.bonds[a.name] = 0.6;
  a.hp = 0; run(sim, 0.002);
  const m = (h) => h.memory.filter((x) => x.about.includes(a.name) && /died/.test(x.text));
  assert.deepEqual([m(b).map((x) => x.w), m(c).map((x) => x.w)], [[KIND_WEIGHT.friendDied], [KIND_WEIGHT.died]]);
});

test('what concerns those present comes first, in the order it happened', () => {
  const h = { memory: Array.from({ length: 10 }, (_, i) => makeMemory(`thing ${i}`, { day: 1, w: 5 })) };
  h.memory.splice(4, 0, makeMemory('Klaus took the last blanket', { day: 1, w: 4, about: ['Klaus'] }));
  assert.ok(!pickMemories(h, { day: 1 }).some((m) => m.about.length));
  const got = pickMemories(h, { day: 1, about: ['Klaus'] });
  assert.ok(got.length === 6 && got.some((m) => m.about.includes('Klaus')));
  assert.deepEqual(got, h.memory.filter((m) => got.includes(m)));
});

test('at most five convictions, one a subject, and one about a person moves the bond', () => {
  const sim = bareSim(), h = sim.byName('Ilse'), P = sim.politics;
  for (const about of ['Greta', 'Otto', 'place', 'self', 'Dieter', 'Klaus']) holdConviction(h, { about, text: `about ${about}`, sign: 0, day: 1 });
  assert.equal(h.convictions.length, 5);
  assert.ok(!h.convictions.some((c) => c.about === 'Greta'), 'the oldest went');
  const before = P.likes(h, sim.byName('Klaus'));
  P.conclude(h, { about: 'Klaus', text: 'Klaus always comes for me', sign: 1, day: 2 });
  assert.deepEqual(h.convictions.filter((c) => c.about === 'Klaus').map((c) => c.text), ['Klaus always comes for me']);
  assert.ok(Math.abs(P.likes(h, sim.byName('Klaus')) - before - 0.05) < 1e-9);
});

test('a night after something heavy leaves a conviction, a quiet day none', () => {
  const sim = bareSim(); clearTown(sim);
  const [a, b] = sim.crew();
  sim.politics.remember(a, 'Klaus ran and left you alone', { kind: 'leftAlone' });
  const c = convictionFrom(a, dayOf(sim.t));
  assert.ok(c.about === 'Klaus' && c.sign === -1 && c.text.includes('Klaus'));
  assert.equal(convictionFrom(b, dayOf(sim.t)), null);
  run(sim, 1);
  assert.ok(a.convictions.some((x) => x.about === 'Klaus'), 'drawn in the morning');
  const n = sim.politics.likes(a, sim.byName('Klaus')); for (const h of sim.crew()) h.memory = h.memory.filter((m) => m.thought || m.w < 6); // what the day itself brought is not asked here
  sim._ponder(); sim._ponder();
  assert.equal(a.convictions.filter((x) => x.about === 'Klaus').length, 1);
  assert.equal(sim.politics.likes(a, sim.byName('Klaus')), n, 'the same night is not thought about twice');
});

test('a conviction a model draws is read, nonsense is not', () => {
  const names = ['Klaus', 'Ilse'];
  assert.deepEqual(parseConviction('klaus|BAD|Klaus runs when it counts.', names), { about: 'Klaus', sign: -1, text: 'Klaus runs when it counts.' });
  assert.deepEqual(parseConviction('Hm.\nPLACE|good|This wall will hold.', names), { about: 'place', sign: 1, text: 'This wall will hold.' });
  assert.equal(parseConviction('me|NEUTRAL|I am tougher than I thought.', names).about, 'self');
  for (const bad of ['', null, 'Klaus runs', 'Bob|BAD|x y z', 'Klaus|MAYBE|x y z', 'Klaus|BAD|', '<think>Klaus|BAD|no</think>']) assert.equal(parseConviction(bad, names), null, String(bad));
});

test('every prompt a person gets carries past, conviction and memories, and no number for a feeling', async () => {
  const sim = leaderCamp(bareSim()), asked = listening(sim), M = sim.minds, crew = sim.crew(), [a, b] = crew;
  for (const h of crew) { sim.politics.remember(h, 'Frieda died', { kind: 'died' }); sim.politics.conclude(h, { about: 'place', text: 'nobody is safe here', sign: -1, day: 1 }); h.mood = 12; }
  await M.elect(crew);
  await M.planVote(sim.plans.plan, a, 'better', crew);
  const talk = { by: a.name, text: 'Nobody goes alone.', round: 1, answers: [], history: [] };
  await M.ruleRound(talk, crew); await M.ruleRewrite(talk, a, [{ who: b.name, text: 'no' }]);
  await M.groupAct({ members: [b.name, crew[2].name], cause: 'the plan' }, b);
  M.grumble(b, { do: 'chop' }, a);
  await M._choose(b); await M._fire(b); await M._vote(b, { name: 'Bell', purpose: 'x', materials: [] });
  await M._diary(); await M._lead(); await M.designDefence('new');
  const roles = new Set(asked.map((q) => q.tag));
  for (const r of ['elect', 'planvote', 'rule', 'rulerewrite', 'group', 'refuse', 'survivor', 'evening', 'vote', 'diary', 'leader', 'defence']) assert.ok(roles.has(`longsim-${r}`), r);
  for (const q of asked) {
    assert.ok(/nobody is safe here/.test(q.user) && /Frieda died/.test(q.user) && /YOUR PAST/.test(q.user), q.tag);
    assert.ok(!/\bmood\b\W*\d|\bweight\b/i.test(q.user), q.tag);
  }
  const n = asked.length; sim.fight = { t0: sim.t, sides: ['north'] }; await M._battle();
  assert.ok(asked.length === n + 1 && /nobody is safe here/.test(asked.at(-1).user) && !/YOUR PAST/.test(asked.at(-1).user), 'short in a fight');
});

test('what somebody heard is told as heard, and never that it is a lie', () => {
  const sim = bareSim(), h = sim.crew()[0]; listening(sim);
  sim.politics.remember(h, 'they stood at the gate all night', { kind: 'denied', from: 'Klaus', lie: true, about: ['Klaus'] });
  const t = sim.minds.person(h);
  assert.ok(/Klaus told you: they stood at the gate/.test(t) && !/lie|false/i.test(t), t);
});

test('convictions ask a model only after something heavy, and at most so many an hour', async () => {
  const sim = bareSim(); clearTown(sim); const asked = listening(sim, () => 'place|BAD|This place eats people.');
  const [a] = sim.crew(); sim.politics.remember(a, 'Frieda died', { kind: 'died' });
  sim._ponder(); await new Promise((r) => setTimeout(r, 5));
  assert.equal(asked.filter((q) => q.tag === 'longsim-conviction').length, 1);
  assert.equal(a.convictions[0].text, 'This place eats people.');
  for (let i = 0; i < 60; i++) { sim.politics.remember(a, `Frieda died ${i}`, { kind: 'died' }); sim._ponder(); }
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(asked.filter((q) => q.tag === 'longsim-conviction').length, 20);
});

test('a run saved before this: old memories get weight 4', () => {
  const sim = bareSim(); sim.politics.remember(sim.crew()[0], 'you came here');
  const old = again(sim, (s) => { for (const p of s.people) { p.memory = p.memory.map(({ day, text }) => ({ day, text })); delete p.convictions; } });
  const h = old.crew()[0];
  assert.ok(h.memory.length && h.memory.every((m) => m.w === 4 && Array.isArray(m.about)));
  assert.deepEqual(h.convictions, []);
  assert.deepEqual(again(sim).crew()[0].memory, sim.crew()[0].memory);
});

// ---- mood, grief, craving ----

const F = (sim) => sim.feelings;
const content = (h) => { h.hunger = h.thirst = h.rest = 80; h.hp = h.maxHp = 100; h.bleeding = false; };
// `days` of feelings alone, with `each` before every second
const feel = (sim, days, each = () => {}) => { for (let i = 0; i < days * SIM.DAY; i++) { sim.t++; each(); F(sim).tick(1); } };

test('mood never slows what cannot wait, and slows the rest by a fifth at most', () => {
  const sim = bareSim(), h = sim.byName('Klaus'); h.skill = 'none'; h.rest = 90;
  h.mood = 50; const even = sim.workTime(h, 10, 'builder');
  h.mood = 0; const slow = sim.workTime(h, 10, 'builder');
  assert.ok(slow > even && slow <= even * 1.2 + 0.01, `${slow} ${even}`);
  assert.equal(sim.workTime(h, 10, 'medic'), 10, 'nobody bandages more slowly for being sad');
  h.rush = true; assert.equal(sim.workTime(h, 10, 'builder'), 10); h.rush = false;
  h.mood = 90; assert.ok(sim.workTime(h, 10, 'builder') < even);
});

test('what cannot wait is made at full pace: makeJob says so while it adds up the work', async () => {
  const { makeJob } = await import('../server/longsim/jobs.js');
  const sim = bareSim(), h = sim.byName('Klaus'); h.mood = 0; h.skill = 'none'; h.rest = 90;
  const time = (force) => makeJob(sim, h, { do: 'build', what: 'torch', force }).job.steps.find((s) => s.work).work;
  assert.ok(time(true) < time(false)); assert.ok(!h.rush);
});

test('with everything wrong at once the mood stops falling at 15 and everybody still eats', () => {
  const sim = bareSim(); clearTown(sim); const h = sim.byName('Otto');
  F(sim).mourn(h, 'Frieda'); h.smoke = { last: sim.t - SIM.DAY, since: sim.t - SIM.DAY };
  feel(sim, 2, () => { h.hunger = 10; h.thirst = 60; h.rest = 10; h.hp = 30; if (h.grief) h.grief.until = sim.t + 99; });
  assert.ok(h.mood >= 14 && h.mood < 25, String(h.mood));
  const top = propose(sim, h)[0]; assert.ok(['eat', 'drink'].includes(top.spec.do) && top.score >= URGENT);
});

test('grief lasts longer for a friend, twice as long for whoever lost somebody before, never over three days', () => {
  const sim = bareSim(), days = (h, bond) => { h.bonds.Frieda = bond; h.grief = null; F(sim).mourn(h, 'Frieda'); return (h.grief.until - sim.t) / SIM.DAY; };
  const klaus = sim.byName('Klaus'), ilse = sim.byName('Ilse');
  assert.deepEqual([days(klaus, 0), days(klaus, 0.4), days(klaus, 0.7)], [1, 2, 3]);
  assert.deepEqual([days(ilse, 0), days(ilse, 0.4)], [2, 3]);
  klaus.bonds.Frieda = 0; F(sim).mourn(klaus, 'Frieda');
  assert.equal((klaus.grief.until - sim.t) / SIM.DAY, 3, 'a lesser grief does not end a greater one');
});

test('a craving sinks the mood to a floor and is over after five days', () => {
  const sim = bareSim(); clearTown(sim); const h = sim.byName('Otto'), k = sim.byName('Klaus');
  let low = 100;
  feel(sim, 4.5, () => { content(h); content(k); h.x = k.x; h.z = k.z; low = Math.min(low, h.mood); });
  assert.ok(low >= 29 && low < F(sim).resting(h) - 8, `${low}`);
  assert.ok(F(sim).craves(h));
  feel(sim, 0.7, () => { content(h); });
  assert.ok(!F(sim).craves(h)); assert.equal(F(sim).target(h), F(sim).resting(h));
  h.smoke = { last: sim.t, since: sim.t, over: false }; assert.ok(!F(sim).craves(h), 'just smoked');
});

test('a meal together lifts both, eating alone nobody', () => {
  const sim = bareSim(), [a, b, c] = sim.crew(); for (const h of [a, b, c]) h.mood = 50;
  a.x = b.x = 0; a.z = 0; b.z = 1; c.x = 40;
  F(sim).ate(a); F(sim).ate(c); assert.deepEqual([a.mood, c.mood], [50, 50]);
  sim.t += 20; F(sim).ate(b); assert.ok(a.mood > 50 && b.mood > 50 && c.mood === 50);
});

test('low and without trust they refuse more often; a feeling has words, never a number', () => {
  const sim = leaderCamp(bareSim()), h = sim.crew()[1]; h.trust = 50; h.persona.loyalty = 0;
  const refused = (mood) => { let n = 0; for (let i = 0; i < 400; i++) { h.mood = mood; h.roll = null; h.sulk = null; if (sim.politics.obeys(h, { do: 'chop' })) n++; } return n; };
  assert.equal(refused(50), 0); const n = refused(0); assert.ok(n > 25 && n < 110, String(n));
  h.mood = 10; F(sim).mourn(h, 'Frieda'); assert.ok(/close to breaking/.test(F(sim).words(h)) && /miss Frieda/.test(F(sim).words(h)) && !/\d/.test(F(sim).words(h)));
  assert.ok(F(sim).weighs(h).split(' ').length <= 3);
});

test('mood and grief survive a save; without them a person starts at their resting mood', () => {
  const sim = bareSim(), h = sim.crew()[1]; h.mood = 23; F(sim).mourn(h, 'Frieda');
  const same = again(sim).crew()[1]; assert.equal(same.mood, 23); assert.deepEqual(same.grief, h.grief);
  const old = again(sim, (s) => { for (const p of s.people) for (const k of ['mood', 'grief', 'smoke', 'convictions', 'nerve', 'owes', 'unsaid', 'personal', 'guilt']) delete p[k]; });
  for (const o of old.crew()) assert.equal(o.mood, F(old).resting(o));
  run(old, 0.02);
});

test('everybody who comes has a mood, and a death leaves grief', () => {
  const sim = bareSim(); clearTown(sim); const [a, b] = sim.crew(), was = b.mood;
  a.hp = 0; run(sim, 0.003); assert.equal(b.grief.name, a.name); assert.ok(b.mood < was);
});

// ---- graves ----

const { graveSpot } = await import('../server/longsim/personal.js');
const { makeJob, standBy } = await import('../server/longsim/jobs.js');
const { parseLeader } = await import('../server/longsim/prompts.js');
const healthy = (sim) => { for (const h of sim.crew()) content(h); };

test('a death leaves a grave within one calm day, dug by whoever was closest', () => {
  const sim = bareSim(); clearTown(sim); const [a, b, c, d] = sim.crew(); d.bonds[a.name] = 0.7;
  a.hp = 0; run(sim, 0.001); assert.equal(sim.graves.length, 1);
  run(sim, 0.6, () => healthy(sim));
  const g = sim.graves[0], s = sim.world.structures.get(g.id);
  assert.ok(s, 'there is a grave'); assert.equal(g.by, d.name); assert.equal(s.type, 'grave');
  assert.ok(sim.rows.some((r) => r.kind === 'life' && r.text.includes(`grave for ${a.name}`)));
  assert.ok(!sim.standing.has(g.id), 'its loss is no damage to the defences');
  assert.equal(makeJob(sim, b, { do: 'demolish', what: g.id }).no, 'nobody touches a grave');
  const next = again(sim); assert.deepEqual(next.graves, sim.graves); assert.ok(next.world.structures.has(g.id) && !next.standing.has(g.id));
});

test('graves shut nobody off, take no place the plan needs, and lie side by side', () => {
  const sim = bareSim(); clearTown(sim); const got = [];
  for (let i = 0; i < 6; i++) {
    const p = graveSpot(sim); assert.ok(p && !p.wall, `grave ${i}`);
    assert.ok(sim.plans.free(p.x, p.z, 0.3) && !sim.plans.cutsOff(p, 0.3));
    for (const s of [...sim.plans.slots, ...sim.plans.front, ...sim.plans.outer, ...sim.plans.Y.garden]) assert.ok(Math.hypot(s.x - p.x, s.z - p.z) > 1.1);
    sim.add('grave', p.x, p.z, { id: `grave:${i}` }); sim.graves.push({ name: `N${i}`, x: p.x, z: p.z, id: `grave:${i}` }); got.push(p);
  }
  for (const p of got.slice(1)) assert.ok(got.some((q) => q !== p && Math.abs(Math.hypot(q.x - p.x, q.z - p.z) - 1.6) < 0.01));
  for (const c of sim.stock.chests()) assert.ok(sim.plans.reachable(...standBy(sim, c)), 'the stores can be reached');
});

test('with no room in the gardens it is a cross at the wall of the house', () => {
  const sim = bareSim(); clearTown(sim); const free = sim.plans.free.bind(sim.plans);
  sim.plans.free = (x, z, h) => Math.abs(z) < 7 && free(x, z, h);
  const p = graveSpot(sim); assert.ok(p?.wall, JSON.stringify(p)); assert.ok(Math.abs(p.x) < 9 && Math.abs(p.z) < 7);
});

test('the leader cannot order what is personal', () => {
  const o = parseLeader(JSON.stringify({ say: 'x', jobs: ['dig', 'steal', 'mourn', 'vigil', 'smoke'].map((k) => ({ who: 'Otto', do: k })) }), ['Otto']);
  assert.deepEqual(o.jobs, []);
});

test('an alarm during the digging sends the digger to the post, and the grave is dug later', () => {
  const sim = bareSim(); clearTown(sim); const [a, b] = sim.crew();
  a.hp = 0; let k = 0; const digging = () => sim.crew().find((h) => h.job?.do === 'dig' && h.job.steps[h.job.i]?.work);
  run(sim, 0.6, () => { healthy(sim); if (!k && digging()) { k = 1; const h = digging(); sim._alarm(b, 'saw'); sim.step(1 / 15); assert.ok(h.job?.do !== 'dig'); sim.state = 'calm'; for (const o of sim.crew()) if (o.order?.type === 'post') o.order = null; } });
  assert.ok(k, 'somebody dug'); assert.ok(sim.graves[0].id, 'and finished later');
});

// ---- things to do that are not work ----

const { wishes } = await import('../server/longsim/personal.js');
const noon = (sim) => { sim.t = SIM.DAY * 0.2; sim.world.time = sim.t; for (const h of sim.crew()) { content(h); h.job = null; h.todo = []; h.next = null; h.bonds = {}; } };
// a grave that is there already
function buried(sim, name = 'Frieda') { const p = graveSpot(sim), s = sim.add('grave', p.x, p.z, { id: 'grave:x', name }); sim.standing.delete(s.id); sim.graves.push({ name, day: 1, t: sim.t, ...p, id: s.id, by: 'x' }); }
const doing = (sim, h) => { h.job = null; h.order = null; sim._nextJob(h); return h.job?.do; };

test('a strong feeling comes before an order once a day and is no refusal', () => {
  const sim = leaderCamp(bareSim()), [b, h] = sim.crew(); noon(sim); buried(sim); b.persona.strictness = 0.9;
  F(sim).mourn(h, 'Frieda'); h.todo = [{ do: 'build', what: 'torch', by: 'leader' }]; h.trust = 60;
  assert.equal(doing(sim, h), 'mourn'); assert.equal(h.todo.length, 1); assert.ok(!h.refused && !h.sulk);
  assert.ok(sim.politics.likes(b, h) < 0, 'a strict leader notices');
  assert.equal(doing(sim, h), 'build', 'then the order');
  h.todo = [{ do: 'build', what: 'torch', by: 'leader' }]; h.personal.did = {}; assert.equal(doing(sim, h), 'build', 'only once a day');
});

test('blood, hunger and holes come before any feeling', () => {
  const sim = bareSim(); clearTown(sim); noon(sim); buried(sim); const h = sim.crew()[1]; F(sim).mourn(h, 'Frieda');
  h.bleeding = true; assert.equal(doing(sim, h), 'bandage'); h.bleeding = false; h.hunger = 20; assert.equal(doing(sim, h), 'eat');
  h.hunger = 80; sim.state = 'fight'; assert.deepEqual(wishes(sim, h), []); sim.state = 'calm'; sim.t = SIM.DAY * 0.6;
  assert.ok(wishes(sim, h).every((w) => w.spec.do === 'smoke'), 'nobody goes to a grave at night');
});

test('what somebody wants follows from how they feel', () => {
  const sim = bareSim(); clearTown(sim); noon(sim); const [g, o, i, k] = sim.crew(), has = (h, d) => wishes(sim, h).find((w) => w.spec.do === d);
  assert.deepEqual(wishes(sim, g).map((w) => w.spec.do), ['chat'], 'nothing weighs on them: at most a word with somebody'); assert.ok(wishes(sim, g)[0].score < 0.2);
  k.guilt = { name: 'Ilse', until: 1e9, heavy: true }; assert.ok(has(k, 'apologise').strong && has(k, 'apologise').spec.who === 'Ilse');
  i.unsaid = [{ kind: 'saved', about: 'Greta', to: null, t: sim.t }, { kind: 'promiseBroken', about: 'Otto', to: null, t: sim.t }]; assert.ok(has(i, 'thank') && has(i, 'speakout').strong);
  g.bonds.Klaus = 0.5; k.mood = 20; assert.equal(has(g, 'sit').spec.who, 'Klaus');
  o.smoke.last = sim.t - SIM.DAY; assert.ok(has(o, 'seek') && !has(o, 'smoke')); sim.stock.put(sim.stock.chests()[0], 'cigarettes', 3); assert.ok(has(o, 'smoke') && !has(o, 'seek'));
  k.guilt = null; assert.ok(has(k, 'alone'), 'low and careful');
  for (const h of sim.crew()) for (const w of wishes(sim, h)) assert.ok(w.spec.personal && w.spec.why && w.text && w.score > 0 && w.score <= 1);
});

test('smoking ends the craving and takes one from the stores', () => {
  const sim = bareSim(); clearTown(sim); noon(sim); const o = sim.byName('Otto'); o.smoke.last = sim.t - SIM.DAY; sim.stock.put(sim.stock.chests()[0], 'cigarettes', 3);
  sim.give(o, makeJob(sim, o, { do: 'smoke' }).job); run(sim, 0.06, () => content(o)); assert.ok(!F(sim).craves(o)); assert.equal(sim.stock.count('cigarettes'), 2);
});

test('somebody goes to apologise, and they talk about it', () => {
  const sim = bareSim(); clearTown(sim); noon(sim); const k = sim.byName('Klaus'), i = sim.byName('Ilse'); k.guilt = { name: 'Ilse', until: 1e9, heavy: false };
  sim.give(i, { do: 'train', steps: [{ work: 500 }], i: 0, t: 0, stuck: 0, needs: {}, claims: [], label: 'x' });
  sim.give(k, makeJob(sim, k, { do: 'apologise', who: 'Ilse' }).job); run(sim, 0.06, () => healthy(sim));
  assert.ok(sim.rows.some((r) => r.kind === 'talk' && /Klaus and Ilse talked about Klaus running away/.test(r.text)), sim.rows.filter((r) => r.kind === 'talk').map((r) => r.text).join('|'));
});

test('never more than a quarter of the daylight', () => {
  const sim = bareSim(); clearTown(sim); sim.t = 0; buried(sim); const h = sim.byName('Otto'); let most = 0;
  run(sim, 0.45, () => { healthy(sim); F(sim).mourn(h, 'Frieda'); h.guilt = { name: 'Klaus', until: 1e9, heavy: true }; h.smoke.last = sim.t - SIM.DAY; if (h.personal) h.personal.did = {}; most = Math.max(most, h.personal?.spent || 0); });
  assert.ok(most > 20 && most <= 112 + 95, String(most));
});

test('the models are offered four pieces of work and at most two personal things', async () => {
  const sim = leaderCamp(bareSim()); noon(sim); buried(sim); const h = sim.crew()[1]; F(sim).mourn(h, 'Frieda'); h.guilt = { name: 'Klaus', until: 1e9 }; h.unsaid = [{ kind: 'saved', about: 'Ilse', to: null, t: sim.t }];
  const asked = listening(sim, () => '5|I have to go to her.'); await sim.minds._choose(h);
  const list = asked[0].user.split('JOBS:')[1].match(/^\d\. .*$/gm); assert.equal(list.length, 6); assert.ok(/Frieda/.test(list[4]), list.join('\\n'));
  assert.equal(h.next.do, 'mourn'); h.personal = { ...h.personal, first: dayOf(sim.t) }; assert.equal(doing(sim, h), 'mourn'); assert.equal(h.job.by, 'choice');
});

test('without a model they do personal things too', () => {
  const sim = bareSim(); clearTown(sim); sim.crew()[0].hp = 0;
  run(sim, 2, () => healthy(sim)); assert.ok(sim.tallies.personal > 0, JSON.stringify(sim.tallies));
});

test('whoever they go to is asleep, away or dead by then: the job ends, nothing hangs', () => {
  for (const gone of [(sim, p) => sim.sleep(p, 'floor'), (sim, p) => { p.hp = 0; }, (sim, p) => { p.job = { do: 'loot', out: true, steps: [{ work: 500 }], i: 0, t: 0, needs: {}, claims: [], label: 'x' }; }]) {
    const sim = bareSim(); clearTown(sim); noon(sim); const [h, p] = [sim.byName('Klaus'), sim.byName('Ilse')]; h.x = 0; h.z = 14; h.nav = null;
    const j = makeJob(sim, h, { do: 'sit', who: 'Ilse' }).job; sim.give(h, j); gone(sim, p); run(sim, 0.05, () => content(h)); assert.notEqual(h.job, j);
  }
});

test('nobody likes to work beside somebody they resent', () => {
  const sim = bareSim(); clearTown(sim); noon(sim); const [a, h] = sim.crew(); sim.stock.take(sim.stock.nearestWith(['bandage'], 0, 0), 'bandage', 4); sim.stock.put(sim.stock.chests()[0], 'cloth', 30); const score = () => propose(sim, h).find((p) => p.key === 'craft:bandage')?.score;
  a.job = { do: 'craft', what: 'bandage', claims: [], needs: {}, steps: [], i: 0 }; const even = score(); h.bonds[a.name] = -0.5; assert.ok(score() < even);
});

// ---- the Relations tab ----

test('the page gets everybody and what is between them, and the dead for three days', async () => {
  const { pageManager } = await import('./longsimHelpers.js');
  const m = await pageManager(), sim = m.sim; clearTown(sim); const [a, b, c] = sim.crew();
  sim.politics.conclude(a, { about: 'place', text: 'nobody is safe here', sign: -1, day: 1 }); a.bonds[b.name] = 0.6; sim.politics.remember(a, `${b.name} saved your life`, { kind: 'saved' });
  sim.politics.remember(a, `${b.name} ran and left you alone with them`, { kind: 'leftAlone' }); // heavier, but no reason to like somebody
  c.bonds[a.name] = -0.5; c.hp = 0; run(sim, 0.002);
  const R = JSON.parse(JSON.stringify(m.slow().relations)), p = R.people.find((x) => x.name === a.name), d = R.people.find((x) => x.name === c.name);
  assert.ok(p.convictions.includes('nobody is safe here') && p.bonds[b.name] === 0.6 && p.past.length > 20 && p.strength && p.burden && p.memories.length && p.dead === null);
  assert.deepEqual(p.close.map((x) => [x.name, x.why])[0], [b.name, `${b.name} saved your life`]);
  assert.ok(d.dead >= 1 && d.bonds[a.name] === -0.5);
  sim.t += 3.1 * SIM.DAY; assert.ok(!m.slow().relations.people.some((x) => x.name === c.name));
});
test('without a run there are no relations, and nothing throws', async () => {
  const { SimManager } = await import('../server/longsim/manager.js');
  assert.equal(new SimManager({ readCfg: async () => ({}) }).slow().relations, undefined);
});

test('whoever chooses is told what they said last, so that they say something else', async () => {
  const sim = bareSim(); noon(sim); const h = sim.crew()[1], asked = listening(sim, () => '1|Straight walls for Greta.');
  await sim.minds._choose(h); assert.ok(!/YOU LAST SAID/.test(asked[0].user));
  await sim.minds._choose(h); assert.ok(/YOU LAST SAID: "Straight walls for Greta\."/.test(asked[1].user));
});
