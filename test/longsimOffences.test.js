// Theft and running away: who saw it, who is told, what may follow (server/longsim/offences.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { SIM } from '../shared/longsimDefs.js';
import { bareSim, bareLayout, leaderCamp, stockFood, run } from './longsimHelpers.js';
import { LongSim } from '../server/longsim/Sim.js';
import { Minds } from '../server/longsim/minds.js';
import { wishes } from '../server/longsim/personal.js';
import { makeJob } from '../server/longsim/jobs.js';
import { readRule, ruleReads } from '../server/longsim/rules.js';
import { parseWitness, parseRuleJudge } from '../server/longsim/prompts.js';
import { RULE_KINDS } from '../server/longsim/rules.js';

const content = (h) => { h.hunger = h.thirst = h.rest = 80; h.hp = h.maxHp = 100; h.bleeding = false; };
function camp(people = 4) {
  const sim = leaderCamp(bareSim(), people), [b, h, w, x] = sim.crew(); sim.t = SIM.DAY * 0.2; sim.world.time = sim.t; stockFood(sim, 5);
  for (const o of sim.crew()) { content(o); o.bonds = {}; o.unsaid = []; o.memory = []; if (o !== b) o.trust = 60; }
  return { sim, b, h, w, x, O: sim.offences, P: sim.politics };
}
const rule = (sim, text) => sim.rules.list.push({ id: `t${sim.rules.list.length}`, text, ...readRule(text), by: 'x', day: 1 });
const stole = (o) => { const f = o.O.add('theft', o.h, { what: 'food', saw: [o.w.name] }); o.O.report(o.w, f); return f; };

test('a theft nobody saw stays unknown to the leader, until somebody counts', () => {
  const o = camp(), { sim, b, h, w, O, P } = o; O.add('theft', h, { what: 'food', saw: [] });
  sim.minds = new Minds(sim, { readCfg: async () => ({ enabled: false }), ask: async () => ({}) });
  assert.ok(!/took|stole|theft/i.test(sim.minds.politicsText(b))); assert.match(P.punish(b, h, 'warning'), /has not refused often enough/);
  O.counted(h); assert.ok(!w.memory.length, 'the thief says nothing');
  O.counted(w); for (const x of sim.crew()) if (x !== h) assert.ok(x.memory.some((m) => m.kind === 'stolen' && !m.about.length), x.name);
  assert.equal(P.punish(b, h, 'warning') === null, false); assert.ok(sim.rows.at(-1).text.includes('missing'));
});

test('a reported theft can be punished, step by step', () => {
  const o = camp(5), { b, h, O, P } = o;
  stole(o); assert.match(P.punish(b, h, 'watch'), /at most a warning/); assert.equal(P.punish(b, h, 'warning'), null); assert.equal(h.refused, 0);
  assert.match(P.punish(b, h, 'warning'), /has not refused/, 'once for each');
  stole(o); assert.match(P.punish(b, h, 'disarm'), /at most half rations/); assert.equal(P.punish(b, h, 'rations'), null);
  stole(o); assert.match(P.punish(b, h, 'banish'), /at most no weapon/); assert.equal(P.punish(b, h, 'disarm'), null);
  stole(o); assert.equal(O.count(h, 'theft'), 4); assert.equal(P.punish(b, h, 'banish'), null);
  const c = camp(4); for (let i = 0; i < 4; i++) stole(c).settled = i < 3; assert.match(c.P.punish(c.b, c.h, 'banish'), /fewer than 5/);
});

test('refusals stay what they were: a theft neither adds to them nor takes them away', () => {
  const o = camp(); o.h.refused = 1; stole(o); assert.equal(o.P.punish(o.b, o.h, 'warning'), null); assert.equal(o.h.refused, 1);
});

test('running away is punished only with a rule, and then by the rule', () => {
  const o = camp(), { sim, b, h, w, O, P } = o; let f = O.add('ran', h, { what: 'left Klaus behind', saw: [w.name] }); O.report(w, f);
  assert.match(P.punish(b, h, 'warning'), /no rule about running away: propose one/); assert.ok(!h.punished);
  rule(sim, 'Whoever runs away and leaves somebody behind keeps the night watch.');
  f = O.add('ran', h, { what: 'left Klaus behind', saw: [w.name] }); O.report(w, f);
  assert.equal(h.punished.how, 'watch'); assert.ok(f.settled);
});

test('a rule about theft decides instead of the leader, and a cap still holds', () => {
  const o = camp(), { sim, h } = o; rule(sim, 'Whoever steals from the stores gets half rations.'); rule(sim, 'No punishment harder than a warning.'); const trust = h.trust;
  stole(o); assert.ok(!h.punished && h.trust < trust, 'only a warning'); assert.ok(sim.rows.some((r) => /a warning/.test(r.text)));
  const c = camp(); rule(c.sim, 'Whoever steals from the stores gets half rations.'); stole(c); assert.equal(c.h.punished.how, 'rations');
});

test('hearsay proves nothing; what the leader saw is proven', () => {
  const { sim, b, h, w, x, O, P } = camp(); const f = O.add('theft', h, { what: 'food', saw: [w.name] });
  O.report(x, f); assert.ok(!f.proven && f.told.includes(b.name)); assert.match(P.punish(b, h, 'warning'), /has not refused/);
  assert.ok(O.add('theft', h, { what: 'food', saw: [b.name] }).proven);
});

test('the reported resents who reported; the strict respect it, friends do not', () => {
  const o = camp(), { b, h, w, x, P } = o; b.persona.strictness = 0.9; x.persona.strictness = 0.2; x.bonds[h.name] = 0.5; stole(o);
  assert.ok(P.likes(h, w) <= -0.3 && h.memory.some((m) => m.kind === 'reported' && m.about.includes(w.name)));
  assert.ok(P.likes(b, w) > 0 && P.likes(x, w) < 0);
});

test('nobody steals medicine, ammunition, or the last food', () => {
  const { sim, h } = camp(); h.persona.loyalty = 0.1; h.mood = 10; h.hunger = 60; const want = () => wishes(sim, h).find((w) => w.spec.do === 'steal');
  assert.ok(want()); stockFood(sim, 0.9); assert.ok(!want()); assert.ok(makeJob(sim, h, { do: 'steal' }).no);
  stockFood(sim, 5); const before = sim.stock.total();
  for (let i = 0; i < 200; i++) { const s = makeJob(sim, h, { do: 'steal' }).job.steps.find((q) => q.do === 'steal'); assert.ok(['food', 'strawberry', 'meat', 'cigarettes'].includes(s.item) && (s.item === 'cigarettes' ? s.n <= 3 : s.n === 1)); }
  h.persona.loyalty = 0.9; assert.ok(!want(), 'the loyal do not'); h.persona.loyalty = 0.1; h.mood = 70; assert.ok(!want()); assert.deepEqual(sim.stock.total(), before);
});

test('somebody steals: unseen it is a lack, seen there is a witness who does something about it once', () => {
  for (const seen of [false, true]) {
    const { sim, h, w, O } = camp(); for (const o of sim.crew()) { o.x = 40; o.z = 60; o.nav = null; sim.world.groundEntity(o); sim.give(o, { do: 'train', steps: [{ work: 900 }], i: 0, t: 0, stuck: 0, needs: {}, claims: [], label: 'x' }); }
    h.x = 0; h.z = 0; h.persona.boldness = 1; const food = sim.stock.count('food'); h.hunger = 60;
    const look = () => { if (seen) { w.x = h.x + 1; w.z = h.z; w.yaw = Math.atan2(h.x - w.x, h.z - w.z); } };
    sim.give(h, makeJob(sim, h, { do: 'steal' }).job); run(sim, 0.05, () => { if (h.job?.do === 'steal') look(); });
    assert.equal(sim.stock.count('food'), food - 1); assert.equal(sim.tallies.thefts, 1); assert.equal(O.list[0].saw.length, seen ? 1 : 0); assert.equal(!!O.lack, !seen);
    if (seen) { assert.ok(w.memory.some((m) => m.kind === 'stolen' && m.about.includes(h.name))); run(sim, 0.03, () => sim.crew().forEach(content)); assert.deepEqual(O.list[0].open, [], 'made up their mind'); }
  }
});

test('what a witness does follows from who they are', () => {
  const n = (strict, like, trust) => { const c = { quiet: 0, confront: 0, friend: 0, report: 0 }; const { h, w, O } = camp(); Object.assign(w.persona, { strictness: strict, boldness: 0.3 }); w.bonds[h.name] = like; w.trust = trust; const f = O.add('theft', h, { what: 'food', saw: [w.name] }); for (let i = 0; i < 200; i++) c[O.byCharacter(w, f)]++; return c; };
  assert.ok(n(0.9, 0, 80).report > 150); assert.ok(n(0.1, 0.8, 30).quiet > 150);
});

test('without a leader it is told to all by the fire, and nothing follows', () => {
  const { sim, b, h, w, x, O } = camp(); b.boss = false; const f = O.add('theft', h, { what: 'food', saw: [w.name] });
  O.act(w, f, 'report'); O.fire(); assert.ok(x.memory.some((m) => m.from === w.name && m.about.includes(h.name))); assert.ok(!f.proven && !h.punished);
});

test('a report is a talk with the leader', () => {
  const { sim, b, h, w, O } = camp(); const f = O.add('theft', h, { what: 'food', saw: [w.name] }); O.act(w, f, 'report');
  assert.ok(w.unsaid.some((u) => u.kind === 'report' && u.to === b.name && u.about === h.name)); assert.ok(wishes(sim, w).some((q) => q.spec.do === 'report'));
  sim.talks.settle(w, b, sim.talks.reason(w, b), {}); assert.ok(f.proven);
});

test('rules about both are read, and a rule that forbids a punishment still is a cap', () => {
  assert.deepEqual(readRule('Whoever steals from the stores gets half rations.'), { kind: 'theft', x: 'rations' });
  assert.deepEqual(readRule('Whoever runs away and leaves somebody behind keeps the night watch.'), { kind: 'desertion', x: 'watch' });
  assert.deepEqual(readRule('Whoever runs and leaves somebody behind keeps the night watch.'), { kind: 'desertion', x: 'watch' });
  assert.equal(readRule('Nobody is ever banished.').kind, 'punishCap');
  assert.equal(readRule('Nobody is banished for stealing.').kind, 'punishCap');
  assert.equal(readRule('Who refuses twice keeps the night watch.').kind, 'punishLadder');
  assert.ok(/half rations/.test(ruleReads({ kind: 'theft', x: 'rations' })));
  assert.deepEqual(parseRuleJudge('{"kind":"theft","x":"disarm"}', RULE_KINDS, ['warning', 'disarm']), { kind: 'theft', x: 'disarm' });
  assert.equal(parseRuleJudge('{"kind":"desertion"}', RULE_KINDS, ['warning', 'disarm']), null);
});

test('trouble of that kind makes them propose such a rule', () => {
  const o = camp(); stole(o); o.sim.rules.council(); assert.match([...o.sim.rules.list.map((r) => r.text), o.sim.rules.talk?.text].join(), /steals from the stores/);
});

test('without a model the leader punishes thefts by strictness, within the same limits', () => {
  const o = camp(); o.b.persona.strictness = 0.95; stole(o); o.sim._leadByInstinct(); assert.ok(o.O.list[0].settled && !o.h.punished);
  stole(o); o.sim._leadByInstinct(); assert.equal(o.h.punished.how, 'rations');
});

test('the leader is told what is proven and what is allowed', () => {
  const o = camp(); stole(o); o.sim.minds = new Minds(o.sim, { readCfg: async () => ({ enabled: false }), ask: async () => ({}) });
  const t = o.sim.minds.politicsText(o.b); assert.ok(t.includes(`${o.h.name} took food from the stores`) && /at most a warning/.test(t), t);
});

test('answers of a witness are read', () => {
  assert.deepEqual(parseWitness('REPORT|She has to know.'), { act: 'report', why: 'She has to know.' });
  assert.equal(parseWitness('Quiet - not my business').act, 'quiet'); for (const bad of ['', null, 'dance|x']) assert.equal(parseWitness(bad), null);
});

test('a thief, a witness or a leader who died meanwhile: nothing throws, nothing is punished; and it survives a save', () => {
  for (const who of ['h', 'w', 'b']) {
    const o = camp(), f = o.O.add('theft', o.h, { what: 'food', saw: [o.w.name] }); o.O.act(o.w, f, 'report'); o[who].hp = 0; run(o.sim, 0.02, () => o.sim.crew().forEach(content));
    assert.ok(!o.h.punished); o.O.fire(); o.sim._leadByInstinct();
  }
  const o = camp(); stole(o); const b = new LongSim({ saved: JSON.parse(JSON.stringify(o.sim.snapshot())), layout: bareLayout(7) });
  assert.deepEqual(b.offences.list, JSON.parse(JSON.stringify(o.O.list))); const s = JSON.parse(JSON.stringify(o.sim.snapshot())); delete s.offences; run(new LongSim({ saved: s, layout: bareLayout(7) }), 0.01);
});

test('two who had it out are done with it: the witness does not bring it up again', () => {
  const { sim, h, w, x, O } = camp(); const f = O.add('ran', h, { what: 'left Klaus behind', saw: [w.name, x.name] });
  sim.talks.settle(w, h, { kind: 'ran', about: h.name, w: 9 }, { [w.name]: { act: 'warmer' } });
  assert.deepEqual(f.open, [x.name]); assert.ok(!w.unsaid.some((u) => u.about === h.name));
});
