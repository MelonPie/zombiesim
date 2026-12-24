// They talk to each other, and it changes something (server/longsim/talks.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { SIM } from '../shared/longsimDefs.js';
import { bareSim, bareLayout, clearTown, leaderCamp, run } from './longsimHelpers.js';
import { LongSim } from '../server/longsim/Sim.js';
import { Minds } from '../server/longsim/minds.js';
import { STANCES } from '../server/longsim/talks.js';
import { parseTalk } from '../server/longsim/prompts.js';
import { spawnZombie } from '../server/Zombie.js';

const wait = (ms = 5) => new Promise((r) => setTimeout(r, ms));
const content = (h) => { h.hunger = h.thirst = h.rest = 80; h.hp = h.maxHp = 100; h.bleeding = false; };
// two side by side in the yard with a job, everybody else far away; noon
function pair(names = ['Otto', 'Klaus'], sim = bareSim()) {
  clearTown(sim); sim.t = SIM.DAY * 0.2; sim.world.time = sim.t;
  const [a, b] = names.map((n) => sim.byName(n));
  let k = 0;
  for (const h of sim.crew()) { content(h); h.bonds = {}; h.job = null; h.nav = null; h.x = -30 + 8 * k++; h.z = 60; }
  a.x = 0; a.z = 9; b.x = 1.5; b.z = 9;
  for (const h of [a, b]) { sim.world.groundEntity(h); work(sim, h); }
  return { sim, a, b, T: sim.talks, P: sim.politics };
}
const work = (sim, h) => sim.give(h, { do: 'train', steps: [{ work: 500 }], i: 0, t: 0, stuck: 0, needs: {}, claims: [], label: 'test' });
const FIRE = { kind: 'fire', w: 2 };
const kinds = (h) => h.memory.map((m) => m.kind);
function model(sim, answer) {
  const asked = [];
  sim.minds = new Minds(sim, { readCfg: async () => ({ enabled: true, zombieModel: 's', simModel: 'b' }), ask: async (cfg, q) => { if (/talk|evening/.test(q.tag)) asked.push(q); return { ok: true, raw: typeof answer === 'function' ? answer(q) : answer }; } });
  return asked;
}

test('each outcome does what it says', () => {
  const say = (act, more = {}, reason = FIRE, before = () => {}) => { const o = pair(); before(o); const mood = [o.a.mood, o.b.mood]; o.T.settle(o.a, o.b, reason, { Otto: { act, ...more } }); return { ...o, mood }; };
  assert.equal(STANCES.length, 7);
  let o = say('warmer'); assert.ok(Math.abs(o.P.likes(o.a, o.b) - 0.12) < 1e-9 && o.a.mood > o.mood[0] && o.P.likes(o.b, o.a) === 0);
  o = say('colder'); assert.ok(o.P.likes(o.a, o.b) < -0.1 && o.a.mood < o.mood[0]);
  o = say('forgive', {}, { kind: 'ran', about: 'Klaus', w: 9 }, ({ a, b }) => { a.bonds.Klaus = -0.4; b.guilt = { name: 'Otto', until: 1e9, heavy: false }; });
  assert.ok(o.P.likes(o.a, o.b) >= 0 && !o.b.guilt && kinds(o.a).includes('forgiven') && kinds(o.b).includes('forgiven'));
  o = say('promise', { kind: 'stand' }); assert.deepEqual(o.a.owes.map((x) => [x.to, x.kind]), [['Klaus', 'stand']]); assert.equal(o.b.owes.length, 0);
  o = say('promise', { kind: 'cigarettes' }); assert.ok(!o.a.owes.length && o.P.likes(o.a, o.b) > 0, 'Klaus does not smoke: just a kind word');
  o = say('tell'); const m = o.b.memory.find((x) => x.from === 'Otto'); assert.ok(m && m.kind === 'heard' && m.about.includes('Otto') && /\bI\b/.test(m.text) && !/\byou\b/i.test(m.text), m?.text);
  o = say('comfort'); assert.ok(o.b.mood >= o.mood[1] + 7.9 && o.a.mood === o.mood[0]);
  o = say('nothing'); assert.ok(o.a.mood === o.mood[0] && o.P.likes(o.a, o.b) === 0);
});

test('nobody forgives or promises for the other', () => {
  const { a, b, T, P } = pair(); a.bonds.Klaus = -0.4; b.bonds.Otto = -0.4;
  T.settle(a, b, { kind: 'ran', about: 'Klaus', w: 9 }, { Otto: { act: 'forgive' } });
  assert.equal(P.likes(b, a), -0.4); assert.equal(b.owes.length, 0);
});

test('a rumour hands over what somebody absent did, once, with its source', () => {
  const { sim, a, b, T, P } = pair();
  P.remember(a, 'Ilse ran and left you alone with them', { kind: 'leftAlone', about: ['Ilse'] });
  T.settle(a, b, FIRE, { Otto: { act: 'tell' } });
  const m = b.memory.find((x) => x.about.includes('Ilse')); assert.ok(m.from === 'Otto' && m.text === 'Ilse ran and left me alone with them', m.text);
  for (let i = 0; i < 3; i++) T.settle(a, b, FIRE, { Otto: { act: 'tell' } });
  assert.equal(b.memory.filter((x) => x.about.includes('Ilse')).length, 1); assert.equal(b.memory.filter((x) => x.from === 'Otto').length, 2, 'then something of his own, and then there is nothing new');
});

test('with something unsaid they talk as soon as they meet; the log has one plain sentence', () => {
  const { sim, a, b, T } = pair(); b.guilt = { name: 'Otto', until: 1e9 };
  T.unsaid(a, { kind: 'ran', about: 'Klaus' }); assert.equal(T.reason(a, b).kind, 'ran');
  run(sim, 3 / 900); assert.equal(T.now.length, 1); const x = [a.x, b.x], i = a.job.i;
  assert.ok(T.of(a) && Math.abs(a.yaw - Math.atan2(b.x - a.x, b.z - a.z)) < 0.01, 'turned to each other');
  run(sim, 42 / 900); assert.ok(!T.of(a) && !T.of(b)); assert.ok(a.job && a.job.i === i && Math.abs(a.x - x[0]) < 0.5);
  const theirs = () => sim.rows.filter((r) => r.kind === 'talk' && r.text.startsWith('Otto and Klaus')), rows = theirs(); assert.equal(rows.length, 1); // others may talk elsewhere
  assert.match(rows[0].text, /^Otto and Klaus talked about .+\. .+\.$/); assert.equal(a.unsaid.length, 0); assert.ok(sim.tallies.talks >= 1);
  run(sim, 100 / 900); assert.equal(theirs().length, 1, 'not again at once');
});

test('what is unsaid is at most four things and gone after two days', () => {
  const { sim, a, T } = pair(); for (const n of ['A', 'B', 'C', 'D', 'E']) T.unsaid(a, { kind: 'ran', about: n });
  assert.equal(a.unsaid.length, 4); sim.t += 2.1 * SIM.DAY; T.tick(); assert.equal(a.unsaid.length, 0);
});

test('a promise to stand by somebody: broken and kept are both noticed', () => {
  for (const ran of [true, false]) {
    const { sim, a, b, T, P } = pair(); T.settle(a, b, FIRE, { Otto: { act: 'promise', kind: 'stand' } });
    sim.fight = { t0: sim.t, deaths: 0, broke: 0, shots: 0, left: 0 }; sim.waves.push({ n: 1, t: sim.t, sides: ['north'] }); sim.state = 'fight';
    for (let i = 0; i < 40; i++) { sim.t++; T.tick(); }
    if (ran) a.nerve.last = sim.t;
    const like = P.likes(b, a), mood = b.mood; sim._endWave();
    assert.equal(a.owes.length, 0); const k = ran ? 'promiseBroken' : 'promiseKept';
    assert.ok(kinds(a).includes(k) && kinds(b).includes(k), k); assert.ok(ran ? P.likes(b, a) < like && b.mood < mood + 6 : P.likes(b, a) > like);
    assert.ok(b.unsaid.some((u) => u.kind === k));
  }
});

test('a promise of cigarettes or of the watch is kept by doing it, broken by time, and a death ends it without blame', () => {
  let { sim, a, b, T } = pair(['Klaus', 'Otto']); b.smoke.last = sim.t - SIM.DAY;
  T.settle(a, b, FIRE, { Klaus: { act: 'promise', kind: 'cigarettes' } }); assert.equal(a.owes[0].kind, 'cigarettes');
  a.cargo.cigarettes = 2; T.found(a); assert.ok(kinds(b).includes('promiseKept') && a.cargo.cigarettes === 1 && !sim.feelings.craves(b));
  T.settle(a, b, FIRE, { Klaus: { act: 'promise', kind: 'watch' } }); a.cargo = {};
  sim.t = SIM.DAY * 1.05; T.tick(); assert.ok(kinds(b).includes('promiseBroken'));
  ({ sim, a, b, T } = pair()); T.settle(a, b, FIRE, { Otto: { act: 'promise', kind: 'stand' } });
  b.hp = 0; run(sim, 0.003); assert.equal(a.owes.length, 0); assert.ok(!kinds(a).includes('promiseBroken'));
});

test('talks stop when they come, and nobody stands still afterwards', () => {
  const { sim, a, b, T } = pair(); T.unsaid(a, { kind: 'ran', about: 'Klaus' }); run(sim, 3 / 900); assert.equal(T.now.length, 1);
  sim.fight = { t0: sim.t, n: 1, left: 1, spawnT: 9, plan: { tactic: 'rush' }, sides: ['north'], deaths: 0, broke: 0, shots: 0 };
  sim._alarm(b, 'saw'); assert.equal(T.now.length, 0);
  for (let i = 0; i < 30; i++) sim.step(1 / 15);
  for (const h of [a, b]) assert.ok(h.order, `${h.name} has a post or gets their gun`);
});

test('the other one is free when somebody dies, sleeps or is banished in the middle', () => {
  for (const gone of [(sim, b) => { b.hp = 0; }, (sim, b) => sim.sleep(b, 'floor'), (sim, b) => sim.banish(b)]) {
    const { sim, a, b, T } = pair(); T.unsaid(a, { kind: 'ran', about: 'Klaus' }); run(sim, 3 / 900); assert.equal(T.now.length, 1);
    gone(sim, b); run(sim, 1.2 / 900); assert.equal(T.now.length, 0); assert.ok(!T.of(a));
  }
});

test('a talk lets nobody go hungry, and none begins when they are expected or a foe is near', () => {
  const { sim, a, b, T } = pair(); const r = { kind: 'ran', about: 'Klaus', w: 9 };
  b.hunger = 20; assert.equal(T.begin(a, b, r), false); b.hunger = 80; const real = sim.expected.bind(sim);
  sim.expected = () => 20; assert.equal(T.begin(a, b, r), false); sim.expected = real;
  const z = spawnZombie(sim.world, null, 0, 14); a.foe = z.id; assert.equal(T.begin(a, b, r), false); a.foe = null; sim.world.zombies.clear();
  b.x = 9; assert.equal(T.begin(a, b, r), false); b.x = 1.5; assert.equal(T.begin(a, b, r), true);
});

test('answers of a model are read, nonsense leaves it to their character', () => {
  assert.deepEqual(parseTalk('I saw you run.|colder', 'Otto'), { text: 'I saw you run.', stance: { act: 'colder' } });
  assert.deepEqual(parseTalk('Hm\nOtto: I will be there.|promise stand', 'Otto'), { text: 'I will be there.', stance: { act: 'promise', kind: 'stand' } });
  assert.deepEqual(parseTalk('Fine.|dance', 'Otto'), { text: 'Fine.', stance: null });
  assert.ok(parseTalk(`${'word '.repeat(40)}|warmer`, 'Otto').text.split(' ').length <= 19);
  for (const bad of ['', null, '<think>Hi.|warmer</think>', '|warmer', 'just words']) assert.equal(parseTalk(bad, 'Otto'), null, String(bad));
});

test('with models each line comes from its speaker, and each stance counts for whoever said it', async () => {
  const { sim, a, b, T, P } = pair(); a.bonds.Klaus = -0.4;
  const asked = model(sim, (q) => (/^You are Otto/.test(q.user) ? 'You left me there.|forgive' : 'I am sorry, Otto.|promise stand'));
  T.unsaid(a, { kind: 'ran', about: 'Klaus' }); run(sim, 2 / 900); await wait(20);
  assert.equal(asked.length, 4); assert.ok(/You left me there/.test(asked[1].user), 'the second hears the first');
  run(sim, 2 / 900); assert.equal(T.now.length, 0);
  assert.ok(P.likes(a, b) >= 0 && b.owes[0].to === 'Otto' && !a.owes.length);
  const row = sim.rows.find((r) => r.kind === 'talk'); assert.deepEqual(row.more.lines.map((l) => l.who), ['Otto', 'Klaus', 'Otto', 'Klaus']);
  assert.equal(sim.rows.filter((r) => r.kind === 'talk').length, 1);
});

test('talks never use more than 40 calls an hour, 20 with nobody watching', async () => {
  for (const [watched, most] of [[true, 40], [false, 20]]) {
    const { sim, a, b, T } = pair(); const asked = model(sim, 'Yes.|warmer'); sim.minds.watched = watched;
    for (let i = 0; i < 25; i++) { T.unsaid(a, { kind: 'ran', about: 'Klaus' }); a.talkedAt = b.talkedAt = undefined; T.begin(a, b, T.reason(a, b)); await wait(3); for (let k = 0; k < 45 && T.now.length; k++) { sim.t++; T.tick(); } }
    assert.ok(asked.length <= most && asked.length > most - 5, `${asked.length} of ${most}`);
  }
});

test('a lie is kept as told by somebody, a witness knows better', () => {
  const r = { kind: 'ran', about: 'Klaus', w: 9 };
  let o = pair(); o.T.settle(o.a, o.b, r, { Otto: { act: 'warmer' } }, 'Klaus');
  const m = o.a.memory.find((x) => x.kind === 'denied'); assert.ok(m.lie && m.from === 'Klaus' && m.about.includes('Klaus'));
  o = pair(); o.P.remember(o.a, 'Klaus lost their nerve and ran', { kind: 'ran', about: ['Klaus'] });
  o.T.settle(o.a, o.b, r, { Otto: { act: 'warmer' } }, 'Klaus');
  assert.ok(!kinds(o.a).includes('denied') && o.P.likes(o.a, o.b) < 0);
});

test('who denies is the code\'s decision: the disloyal more often, to a friend less', () => {
  const { sim, a, b, T } = pair(); const n = (loyalty, like) => { b.persona.loyalty = loyalty; b.bonds.Otto = like; let k = 0; for (let i = 0; i < 400; i++) if (T.denies(b, a, { kind: 'ran', about: 'Klaus' })) k++; return k; };
  assert.ok(n(0.1, 0) > n(0.9, 0.8) + 60); assert.equal(T.denies(a, b, { kind: 'ran', about: 'Klaus' }), false, 'only whoever it is about');
});

for (const models of [false, true]) test(`a death is spoken about the same evening ${models ? 'with models' : 'without'}, or after the attack if one came`, async () => {
  const sim = bareSim(); clearTown(sim); const [a, b] = sim.crew(); sim.t = SIM.DAY * 0.36; sim.world.time = sim.t; b.bonds[a.name] = 0.7;
  const asked = models ? model(sim, (q) => (/evening/.test(q.tag) ? '{"say":"Nobody made us laugh like that.","wish":null,"rule":null}' : '')) : [];
  a.hp = 0; run(sim, 0.002); assert.deepEqual(sim.vigil.names, [a.name]);
  const step = async (days) => { for (let i = 0; i < days * 900; i += 5) { run(sim, 5 / 900, () => { for (const h of sim.crew()) content(h); }); if (models) await wait(1); } };
  await step(0.075); // dusk is near, and then they come
  if (sim.vigil) { sim._alarm(b, 'saw'); assert.ok(sim.vigil && !sim.vigil.on); await step(0.01); sim.state = 'calm'; sim.t = SIM.DAY * 0.53; sim.waves.push({ n: 1, t: sim.t, sides: ['north'], result: '' }); for (const h of sim.crew()) h.order = null; await step(0.12); }
  assert.equal(sim.vigil, null); assert.equal(sim.tallies.vigils, 1);
  assert.ok(sim.rows.some((r) => r.kind === 'talk' && r.who && (models ? /laugh/ : new RegExp(a.name)).test(r.text)));
  if (models) assert.ok(asked.some((q) => q.tag === 'longsim-evening' && q.user.includes(`${a.name} died`) ));
});

test('an attack in the middle of the vigil: it is held afterwards', () => {
  const sim = bareSim(); clearTown(sim); const [a, b] = sim.crew(); sim.t = SIM.DAY * 0.42; sim.world.time = sim.t; a.hp = 0;
  let cut = false; run(sim, 0.06, () => { for (const h of sim.crew()) content(h); if (!cut && sim.crew().some((h) => h.job?.do === 'vigil' && h.job.i > 0)) { cut = true; sim._alarm(b, 'saw'); } });
  assert.ok(cut && sim.vigil && !sim.vigil.on);
  sim.state = 'calm'; sim.t = SIM.DAY * 0.53; sim.waves.push({ n: 1, t: sim.t, sides: ['north'], result: '' }); for (const h of sim.crew()) h.order = null;
  run(sim, 0.1, () => { for (const h of sim.crew()) content(h); }); assert.equal(sim.vigil, null);
});

test('one or two people left: no error for a day, and a save in the middle of a talk leaves nobody frozen', () => {
  for (const n of [1, 2]) { const sim = bareSim(); clearTown(sim); for (const h of sim.crew().slice(n)) sim.world.humans.delete(h.id); run(sim, 1); assert.equal(sim.crew().length, n); }
  const { sim, a, T } = pair(); T.unsaid(a, { kind: 'ran', about: 'Klaus' }); run(sim, 3 / 900); assert.equal(T.now.length, 1);
  const b = new LongSim({ saved: JSON.parse(JSON.stringify(sim.snapshot())), layout: bareLayout(7) });
  assert.equal(b.talks.now.length, 0); assert.equal(b.byName('Otto').unsaid.length, 1); run(b, 0.02);
});

test('after a denied lie nobody is closer, whatever they said', () => {
  const o = pair(); o.P.remember(o.a, 'Klaus lost their nerve and ran', { kind: 'ran', about: ['Klaus'] });
  const came = o.T.settle(o.a, o.b, { kind: 'ran', about: 'Klaus', w: 9 }, { Otto: { act: 'warmer' }, Klaus: { act: 'warmer' } }, 'Klaus');
  assert.ok(/knows better/.test(came) && !/closer/.test(came), came);
});

test('forgiving one thing does not lift the guilt towards somebody else', () => {
  const o = pair(); o.b.guilt = { name: 'Ilse', until: 1e9, heavy: true }; o.a.bonds.Klaus = -0.4;
  o.T.settle(o.a, o.b, { kind: 'theft', about: 'Klaus', w: 7 }, { Otto: { act: 'forgive' } });
  assert.equal(o.b.guilt?.name, 'Ilse');
});

test('of those who sit there, the one who was closest speaks', () => {
  const sim = bareSim(); clearTown(sim); const [a, b, c, d] = sim.crew(); c.bonds[a.name] = 0.8; b.bonds[a.name] = 0.3;
  sim.vigil = { names: [a.name], on: sim.t, spoken: false }; sim.talks._eulogy([b, c, d]); assert.equal(sim.rows.at(-1).who, c.name);
  sim.talks._eulogy([b, d]); assert.equal(sim.rows.at(-1).who, b.name);
});

test('material in their hands keeps nobody from a word', () => {
  const { a, b, T } = pair(); a.cargo = { wood: 6 }; assert.equal(T.begin(a, b, T.reasonOf('ran', 'Klaus')), true);
});

test('whoever comes to talk waits a moment until the other is free, and not for ever', async () => {
  const { makeJob } = await import('../server/longsim/jobs.js');
  for (const free of [true, false]) {
    const { sim, a, b, T } = pair(); const calm = () => { for (const h of sim.crew()) content(h); b.x = 1.5; b.z = 9; b.job && (b.job.urgent = busy); }; let busy = true;
    const j = makeJob(sim, a, { do: 'chat', who: 'Klaus' }).job; sim.give(a, j); run(sim, 5 / 900, calm); assert.equal(a.job, j); assert.equal(T.now.length, 0);
    if (free) { busy = false; run(sim, 2 / 900, calm); assert.equal(T.now.length, 1); } else { run(sim, 12 / 900, calm); assert.notEqual(a.job, j); }
  }
});

test('a hole nobody can fill keeps nobody from talking, one they can fill does', () => {
  const { sim, a, b, T } = pair(); const s = sim.plans.slots.find((x) => x.kind === 'palisade'); sim.lost.add(s.id); a.cargo = {};
  for (const c of sim.stock.chests()) { delete c.items.wood; delete c.items.nails; } const r = T.reasonOf('ran', 'Klaus');
  assert.equal(T.begin(a, b, r), true); T.stop(); sim.stock.put(sim.stock.chests()[0], 'wood', 60); sim.stock.put(sim.stock.chests()[0], 'nails', 30); assert.equal(T.begin(a, b, r), false);
});
