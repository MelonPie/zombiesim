import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../server/World.js';
import { BattleController, BATTLE } from '../server/battle.js';
import { SurvivorBrain } from '../server/SurvivorBrain.js';
import { HordeBrain } from '../server/HordeBrain.js';
import { spawnZombie } from '../server/Zombie.js';
import { makeHuman } from '../server/Survivor.js';
import { generateBattleWorld } from '../shared/worldgen.js';
import { SIDES, TACTICS } from '../server/hordePlans.js';
import { summary, GOOD } from '../server/obedience.js';
import { parseCommands, parseMember, cannedCommands, cannedMember, EVENTS } from '../server/commandPlans.js';

const off = async () => ({ enabled: false });
const world = () => new World(1337, { layout: generateBattleWorld(1337), wanderers: false, migration: false, water: false, populate: false });

async function play(opts) {
  const w = world(), c = new BattleController(w, { readCfg: off, ...opts });
  for (let i = 0; c.state !== 'result'; i++) { c.step(1 / 15); w.events.length = 0; if (i % 10 === 0) await null; }
  return { w, c, recs: c.last, res: c.rounds.at(-1) };
}

// north and west used to stop for good after the first column of wall (/battle found it)
test('undisturbed, a group gets in on the side and in the way its leader said', async () => {
  for (const tactic of TACTICS) for (const side of SIDES) {
    const { recs, res } = await play({ plans: [[{ side, tactic }]], zombies: 5, squad: 0, obey: 1 });
    assert.equal(recs.filter((r) => r.verdict === 'followed').length, 5, `${side} ${tactic}: ${JSON.stringify(res.verdicts)} ${JSON.stringify(res.why)}`);
    assert.ok(res.t < 120, `${side} ${tactic} took ${res.t} s`);
  }
});

for (const obey of [1, 0.5]) test(`against defenders at the windows they do what they were told${obey < 1 ? ', most of them' : ''}`, async () => {
  const recs = [];
  for (let r = 0; r < 5; r++) {
    const plans = [0, 1, 2].map((i) => ({ side: SIDES[(r + i) % 4], tactic: TACTICS[(r + i * 2) % 5] }));
    recs.push(...(await play({ plans: [plans], zombies: 18, squad: 4, obey })).recs);
  }
  const s = summary(recs);
  assert.ok(s.lost / s.n < 0.1, `${s.lost} of ${s.n} by mistake: ${JSON.stringify(s.why)}`);
  if (obey === 1) assert.equal(s.own, 0);
  else assert.ok(s.own > 0 && s.good / s.n > 0.5, `${s.good} obeyed, ${s.own} had a will of their own`);
  assert.ok(s.verdicts.followed > 0, 'some get in');
});

test('a human behind a wall is no reason to drop an order', () => {
  const w = world();
  const z = spawnZombie(w, null, 5, -12.2);
  z.relentless = true;
  z.order = { x: 5.25, z: -12.05, chew: { x: 5.25, z: -10.75 }, through: { x: 5.25, z: -9.25 } };
  z.orderUntil = w.time + 45;
  const h = makeHuman(w, { x: 5, z: -9, faction: true });
  h.frozen = true; h.controller = 'c';
  w.groundEntity(z); w.groundEntity(h);
  for (let i = 0; i < 30; i++) w.tick(1 / 15);
  assert.ok(z.order, `dropped: ${z.orderEnd}`);
  assert.equal(z.state, 'plan');
});

test('the obedience decides who leaves the plan for a human it sees, and only for a while', () => {
  const share = (obey, seen = true) => {
    let n = 0;
    for (let i = 0; i < 60; i++) {
      const w = world();
      const z = spawnZombie(w, null, 0, 22);
      Object.assign(z, { relentless: true, obey, order: { x: 0, z: 60, hold: true }, orderUntil: 1e9 });
      const h = makeHuman(w, { x: 0, z: seen ? 30 : 45, faction: true });
      h.controller = 'c'; h.hp = h.maxHp = 1e6;
      w.groundEntity(z); w.groundEntity(h);
      for (let k = 0; k < 8; k++) w.tick(1 / 15);
      if (z.strayed) n++;
      if (z.strayed && !i) { z.tempt = w.time - 1; h.x = 60; z.prey = null; w.tick(1 / 15); assert.equal(z.state, 'plan', 'back to the plan'); }
    }
    return n / 60;
  };
  assert.equal(share(1), 0);
  const half = share(0.5);
  assert.ok(half > 0.25 && half < 0.75, `${half}`);
  assert.equal(share(0, false), 0, 'nobody in sight, nothing to resist');
});

test('the fallen get up as zombies after a while, once, and keep their look', () => {
  for (const [controller, look] of [[null, 'survivor'], ['c', 'player']]) {
    const w = world();
    const h = makeHuman(w, { name: 'Otto', x: 3, z: 2, faction: true });
    h.controller = controller; h.username = controller && 'Hilde';
    w.groundEntity(h);
    h.hp = 0; h.lastDamage = w.time; // or the safe house heals them first
    w.tick(1 / 15);
    w.humans.delete(h.id);
    const run = (s) => { for (let i = 0; i < s * 15; i++) w.tick(1 / 15); };
    run(19);
    assert.equal(w.zombies.size, 0, 'not yet');
    let t = 19;
    while (!w.zombies.size && t < 45) { run(0.2); t += 0.2; }
    assert.ok(t > 19.8 && t < 41, `after ${t.toFixed(0)} s`);
    const [z] = w.zombies.values();
    assert.deepEqual(z.from, [look, controller ? 'Hilde' : h.id, h.id]);
    assert.deepEqual(w.netState().zombies[0].from, z.from);
    const at = z.x;
    const prey = makeHuman(w, { x: 9, z: 2, faction: true });
    prey.controller = 'p'; prey.hp = prey.maxHp = 500; w.groundEntity(prey);
    run(1);
    assert.ok(Math.abs(z.x - at) < 0.1, 'still getting up');
    run(5);
    assert.ok(prey.hp < 500, 'then it attacks');
    run(40);
    assert.equal(w.zombies.size, 1, 'nobody gets up twice');
  }
});

test('zombies that came before the plans were ready are asked again', async () => {
  const w = world(), brain = new HordeBrain(w, { readCfg: off });
  brain.plans = SIDES.slice(0, 3).map((side, id) => ({ id, leader: `L${id}`, side, tactic: 'door', text: '…', pending: true }));
  brain.factions = brain.plans.map(() => ({}));
  const z = spawnZombie(w, null, 40, 0);
  brain.assignZombie(z);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(z.voted, false, 'nothing to vote on yet');
  brain._settlePlans(0, brain.plans.map((p) => ({ ...p, pending: false })));
  assert.equal(z.voted, true);
});

test('a swarm waits for its people before it charges', async () => {
  const w = world(), c = new BattleController(w, { readCfg: off, plans: [[{ side: 'east', tactic: 'swarm' }]], zombies: 9, squad: 0 });
  while (!c.horde.factions[0].released) { c.step(1 / 15); w.events.length = 0; await null; assert.ok(c.t < 100); }
  const gathered = [...w.zombies.values()].filter((z) => Math.hypot(z.x - 16, z.z) < 7).length;
  assert.ok(gathered >= 5, `${gathered} of 9 charged together`);
});

test('the commander and the squad: what their models say is understood, and nonsense is not', () => {
  const names = ['Greta', 'Otto', 'Ilse'];
  assert.deepEqual(parseCommands('Sure!\n- Otto|EAST|Take the windows.\n2. "Ilse"|center|\nHans|north|x\nGreta|roof|y', names).map((o) => [o.name, o.post]), [['Otto', 'east'], ['Ilse', 'center']]);
  assert.deepEqual(parseCommands(null, names), []);
  assert.equal(parseCommands('Otto|east|a\nOtto|west|b', names).length, 1, 'one order each');
  assert.deepEqual(parseMember('HELP|Door is cracking!'), { action: 'help', text: 'Door is cracking!' });
  for (const bad of ['', null, 'I run away', 'dance|now']) assert.equal(parseMember(bad), null);
  for (const e of Object.keys(EVENTS)) for (let i = 0; i < 3; i++) assert.ok(cannedMember(e, i).text);
  const posts = cannedCommands(['a', 'b', 'c', 'd'], { north: 9, south: 0, east: 3, west: 0 }).map((o) => o.post);
  assert.equal(posts.filter((p) => p === 'north').length >= 2, true, posts.join());
});

test('people go where the commander sends them and stay there', async () => {
  const w = world(), brain = new SurvivorBrain(w, { readCfg: off });
  const team = ['Greta', 'Otto'].map((name, i) => { const h = makeHuman(w, { name, x: i, z: 0, faction: true }); w.groundEntity(h); return h; });
  brain.start(team);
  brain._send(brain.squad[1], 'west', 'Go west.');
  brain.lastCommand = 1e9; // no further orders
  for (let i = 0; i < 15 * 12; i++) { w.tick(1 / 15); brain.tick(1 / 15); }
  assert.ok(team[1].x < -8 && brain.squad[1].there, `at ${team[1].x.toFixed(1)}`);
  // `back` gives the post up: counted as their own decision, not an order
  brain._send(brain.squad[1], 'center', 'Falling back', true);
  assert.equal(brain.squad[1].orders, 1);
});

test('rounds run on by themselves, but not forever: each one costs model calls', async () => {
  const w = world(), c = new BattleController(w, { readCfg: off, plans: [[{ side: 'east', tactic: 'door' }]], zombies: 9, squad: 2 });
  for (let i = 0; i < 15 * 1500 && c.state !== 'waiting'; i++) { c.step(1 / 15); w.events.length = 0; if (i % 10 === 0) await null; }
  assert.equal(c.state, 'waiting');
  assert.equal(c.round, BATTLE.AUTO);
  assert.ok(c.rounds.every((r) => r.n === 9));
  const t = JSON.parse(JSON.stringify(c.telemetry()));
  assert.equal(t.total.n, 9 * BATTLE.AUTO);
  c.handle(null, { action: 'restart' });
  assert.equal(c.state, 'planning');
  assert.equal(w.destroyed.size, 0, 'the house is whole again');
  assert.equal(w.risers.length, 0, 'and last round\'s dead stay out of this one');
  for (const value of [999, 'x', undefined]) { c.handle(null, { action: 'zombies', value }); c.handle(null, { action: 'speed', value }); }
  assert.equal(c.zombies, 9); assert.equal(c.speed, 1);
  assert.ok(GOOD.length);
});
