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
  const n = sim.politics.likes(a, sim.byName('Klaus')); run(sim, 1);
  assert.equal(a.convictions.filter((x) => x.about === 'Klaus').length, 1);
  assert.ok(sim.politics.likes(a, sim.byName('Klaus')) > n - 0.05, 'the same night is not thought about twice');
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
