// Some lose their nerve and run (server/longsim/panic.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../server/World.js';
import { tickHuman } from '../server/survivorAI.js';
import { spawnZombie } from '../server/Zombie.js';
import { giveGear } from '../server/survivorGear.js';
import { bareSim, bareLayout, clearTown, run } from './longsimHelpers.js';
import { LongSim } from '../server/longsim/Sim.js';

const dead = (sim, x, z) => { const m = spawnZombie(sim.world, null, x, z); sim.world.groundEntity(m); return m; };
const put = (sim, h, x, z) => { h.x = x; h.z = z; h.nav = null; h.job = null; h.order = null; sim.world.groundEntity(h); };
// h alone in time: the others stand still, the zombies too
function step(sim, h, s, each = () => {}) {
  for (let i = 0; i < s * 15; i++) { sim.t += 1 / 15; sim.world.time += 1 / 15; sim.world.humanPathBudget = 4; tickHuman(sim.world, h, 1 / 15); each(); }
}
const near = (sim, h) => Math.min(...[...sim.world.zombies.values()].map((z) => Math.hypot(z.x - h.x, z.z - h.z)));
const kinds = (h) => h.memory.map((m) => m.kind);

test('panic ends after 4 to 12 seconds, and cannot come back at once', () => {
  const sim = bareSim(); clearTown(sim); const h = sim.crew()[0];
  put(sim, h, 0, 26); dead(sim, 0, 30);
  sim.panic.start(h, null);
  let s = 0; while (sim.t < h.nerve.until) { step(sim, h, 1 / 15); s += 1 / 15; if (sim.t < h.nerve.until) assert.equal(h.mind, 'panic'); assert.ok(s < 13); }
  assert.ok(s >= 3.9 && s <= 12.1, String(s));
  step(sim, h, 0.1); assert.notEqual(h.mind, 'panic');
  sim.panic.chance = () => 1; const n = sim.tallies.panic;
  step(sim, h, 20); assert.equal(sim.tallies.panic, n, 'calm for four minutes');
  sim.t += 240; put(sim, h, 0, 26); step(sim, h, 2); assert.equal(sim.tallies.panic, n + 1);
});

test('nobody in panic runs into the zombies, and nobody freezes in front of them', () => {
  for (let k = 0; k < 10; k++) {
    const sim = bareSim(); clearTown(sim); const h = sim.crew()[1], a = (k / 10) * Math.PI * 2;
    put(sim, h, Math.sin(a) * 22, Math.cos(a) * 22);
    // three between them and the house
    for (const off of [-0.25, 0, 0.25]) dead(sim, Math.sin(a + off) * (17 - (k % 3)), Math.cos(a + off) * (17 - (k % 3)));
    const least = Math.min(1.2, near(sim, h)), from = near(sim, h); let min = Infinity;
    sim.panic.start(h, null); h.nerve.until = sim.t + 12;
    step(sim, h, 11, () => { min = Math.min(min, near(sim, h)); });
    assert.ok(min >= least - 0.01, `placement ${k}: ${min}`);
    assert.ok(near(sim, h) > from + 2, `placement ${k}: still ${near(sim, h).toFixed(1)} m from them`);
  }
});

test('with the way free they run into the house and cower there', () => {
  const sim = bareSim(); clearTown(sim); const h = sim.crew()[1];
  put(sim, h, 0, 16); dead(sim, 0, 22);
  sim.panic.start(h, null); h.nerve.until = sim.t + 12; step(sim, h, 11.5);
  assert.ok(sim.plans.indoors(h.x, h.z), `${h.x} ${h.z}`); assert.ok(h.sneak);
  step(sim, h, 1); assert.ok(!h.sneak);
});

test('panic from a call alone, with no zombie in sight, throws nothing', () => {
  const sim = bareSim(); clearTown(sim); const [h, o] = sim.crew();
  put(sim, h, 0, 20); put(sim, o, 3, 22);
  sim.panic.start(h, o); step(sim, h, 13); assert.ok(h.guilt);
});

test('whoever saw it remembers it, whoever was left alone resents it', () => {
  const sim = bareSim(); clearTown(sim); const [h, o, w, away] = sim.crew(), P = sim.politics;
  put(sim, h, 0, 20); put(sim, o, 2, 23); put(sim, w, -2, 22); put(sim, away, 0, -60); w.yaw = Math.atan2(2, -2);
  sim.t = 900 * 0.2; for (const x of sim.crew()) x.bonds = {}; const mood = o.mood, own = h.mood; sim.rows.length = 0;
  sim.panic.start(h, o); step(sim, h, 13);
  assert.ok(P.likes(o, h) <= -0.35 && kinds(o).includes('leftAlone') && o.mood < mood);
  assert.ok(kinds(w).includes('ran') && !kinds(o).includes('ran') && P.likes(w, h) > -0.2);
  assert.ok(!kinds(away).length, 'who was not there knows nothing');
  assert.ok(kinds(h).includes('ownPanic') && h.guilt.name === o.name && !h.guilt.heavy && h.mood < own);
  const rows = sim.rows.filter((r) => r.kind === 'feeling'); assert.equal(rows.length, 1);
  assert.equal(rows[0].text, `${h.name} panicked and ran. ${o.name} was calling for help.`);
});

test('if the one they left dies of it, everybody who saw knows why', () => {
  const sim = bareSim(); clearTown(sim); const [h, o, w] = sim.crew();
  put(sim, h, 0, 20); put(sim, o, 2, 23); put(sim, w, -2, 22); w.yaw = Math.atan2(2, -2); sim.t = 900 * 0.2;
  sim.panic.start(h, o); step(sim, h, 13); const before = h.mood;
  o.hp = 0; run(sim, 0.002);
  assert.ok(h.guilt.heavy && h.mood < before - 8); assert.equal(sim.tallies.panicDeaths, 1);
  assert.ok(w.memory.some((m) => m.text.includes(`died because ${h.name} ran`) && m.about.includes(h.name)));
});

test('the bold with a friend and a loaded gun hardly ever run, the wounded and low often', () => {
  const sim = bareSim(); clearTown(sim); const [h, o] = sim.crew(); sim.t = 900 * 0.2;
  put(sim, h, 0, 20); put(sim, o, 1, 20); h.persona.boldness = 0.9; h.mood = 60; giveGear(h, 'pistol', 1); giveGear(h, 'bullet', 20);
  const z = dead(sim, 0, 25); assert.ok(sim.panic.chance(h, { threat: z }) < 0.01);
  put(sim, o, 0, -40); h.belt = h.belt.map(() => null); h.mags = {}; h.persona.boldness = 0.2; h.mood = 10; h.hp = 30; dead(sim, 1, 25); dead(sim, -1, 25);
  const p = sim.panic.chance(h, { threat: z }); assert.ok(p > 0.2 && p <= 0.35, String(p));
  h.name = 'Jonas'; assert.ok(sim.panic.chance(h, { threat: z }) < p * 0.6); // steady
});

test('a tactical retreat is not panic and counts once', () => {
  const sim = bareSim(); clearTown(sim); const [h, o] = sim.crew(); put(sim, h, 0, 20); put(sim, o, 2, 20); const z = dead(sim, 0, 22);
  h.bonds = {}; o.mind = 'panic'; sim.bite(h, z); assert.equal(sim.politics.likes(h, o), 0);
  o.mind = 'flee'; sim.bite(h, z); assert.ok(sim.politics.likes(h, o) < 0);
});

test('nights without running steady them, up to a limit', () => {
  const sim = bareSim(); clearTown(sim); const [h, o] = sim.crew();
  for (let i = 0; i < 7; i++) {
    sim.fight = { t0: sim.t, deaths: 0, broke: 0, shots: 0 }; sim.waves.push({ n: i, t: sim.t, sides: [] });
    sim.t += 5; o.nerve.last = sim.t; sim._endWave();
  }
  assert.equal(h.nerve.steady, 5); assert.equal(o.nerve.steady, 0);
});

test('other modes: a world without a settlement never asks', () => {
  const w = new World(3, { layout: bareLayout(3), wanderers: false, migration: false, water: false, populate: false });
  const sim = bareSim(3), h = sim.crew()[0]; w.humans.set(h.id, h); spawnZombie(w, null, h.x, h.z + 4); w.sim = null;
  for (let i = 0; i < 60; i++) { w.time += 1 / 15; w.humanPathBudget = 4; tickHuman(w, h, 1 / 15); }
  assert.notEqual(h.mind, 'panic');
});

test('a run saved while somebody runs goes on, and they come to themselves', () => {
  const sim = bareSim(); clearTown(sim); const h = sim.crew()[1]; put(sim, h, 0, 22); sim.panic.start(h, sim.crew()[0]); step(sim, h, 1);
  const b = new LongSim({ saved: JSON.parse(JSON.stringify(sim.snapshot())), layout: bareLayout(7) }), o = b.byName(h.name);
  assert.ok(o.nerve.until > b.t); run(b, 13 / 900);
  assert.ok(o.mind !== 'panic' && o.guilt);
  const old = JSON.parse(JSON.stringify(sim.snapshot())); for (const p of old.people) delete p.nerve;
  run(new LongSim({ saved: old, layout: bareLayout(7) }), 0.01);
});
