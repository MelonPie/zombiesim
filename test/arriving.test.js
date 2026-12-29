// Whoever still looks at the loading screen is safe and holds nobody up (#79): server/arriving.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../server/World.js';
import { makeHuman } from '../server/Survivor.js';
import { leaveBody } from '../server/Player.js';
import { spawnZombie } from '../server/Zombie.js';
import { applyDamage } from '../server/combat.js';
import { fixture } from '../server/furnish.js';
import { isNight, turnClock } from '../server/night.js';
import { WaveController } from '../server/waves.js';
import { buildRecon } from '../server/hordePlans.js';
import { arrive, enter, waits } from '../server/arriving.js';
import { DAYCYCLE, NIGHT, HORDE, WATER } from '../shared/constants.js';
import { V, vkey, groundSupportY } from '../shared/voxel.js';
import { generateSurvivorWorld, generateHordeWorld } from '../shared/worldgen.js';

const DT = 1 / 15, quiet = { wanderers: false, migration: false, water: false, populate: false };
const field = (more = {}) => new World(7, { ...quiet, ...more, layout: generateSurvivorWorld(7, 't', true) });
const run = (w, s) => { for (let t = 0; t < s; t += DT) { w.tick(DT); w.events.length = 0; } };
function player(w, x, z, arriving, k = 0) {
  const h = makeHuman(w, { name: `P${k}`, x, z, faction: true, hp: 100 });
  Object.assign(h, { controller: `c${k}`, yaw: 0, hunger: 80 });
  arrive(w, { arriving }, h);
  h.y ??= groundSupportY(w.vctx, x, z);
  return h;
}
// a clear spot away from the house
const OUT = [14, 14];

test('the dead do not know of them', () => {
  for (const arriving of [true, false]) {
    const w = field(), h = player(w, ...OUT, arriving);
    assert.equal(w.prey().includes(h), !arriving);
    spawnZombie(w, null, OUT[0] + 2, OUT[1]);
    run(w, 10);
    if (!arriving) { assert.ok(h.hp < 100, 'without the mark they bite'); continue; }
    assert.equal(h.hp, 100);
    assert.ok(Math.hypot(h.x - OUT[0], h.z - OUT[1]) < 0.01);
  }
});

test('nothing hurts them', () => {
  const w = field(), h = player(w, ...OUT, true), other = player(w, ...OUT, false, 1);
  assert.equal(applyDamage(h, 500), false); assert.equal(h.hp, 100);
  assert.equal(applyDamage(other, 500), true);
});

test('hunger and air stand still', () => {
  for (const arriving of [true, false]) {
    const w = field({ hunger: true }), top = Math.round(groundSupportY(w.vctx, ...OUT) / V) - 1;
    for (let gx = 20; gx < 36; gx++) for (let gz = 20; gz < 36; gz++) {
      for (let gy = top + 4; gy > top - 8; gy--) w.destroyed.add(vkey(gx, gy, gz));
      for (let i = 0; i < 8; i++) w.water.set(vkey(gx, top - 7 + i, gz), WATER.MAX);
    }
    const h = player(w, ...OUT, arriving);
    let air = Infinity;
    for (let t = 0; t < 60; t += DT) { h.y = (top - 7) * V; h.vy = 0; w.tick(DT); w.events.length = 0; air = Math.min(air, h.air ?? Infinity); }
    if (arriving) { assert.equal(h.hunger, 80); assert.equal(air, Infinity); assert.equal(h.hp, 100); }
    else { assert.ok(h.hunger < 80); assert.ok(air < 5, `${air}`); }
  }
});

test('nobody pushes them', () => {
  for (const arriving of [true, false]) {
    const w = field(), h = player(w, ...OUT, arriving), o = player(w, ...OUT, false, 1);
    run(w, 1);
    const moved = (b) => Math.hypot(b.x - OUT[0], b.z - OUT[1]);
    assert.ok(moved(o) > 0.2, 'the other one steps aside');
    assert.equal(moved(h) > 0.01, !arriving);
  }
});

test('the night does not wait for them', () => {
  for (const arriving of [true, false]) {
    const w = field({ nights: true, hunger: true });
    turnClock(w, 0.9);
    const a = player(w, -1.1, 0, false, 1);
    player(w, ...OUT, arriving);
    fixture(w, 'bed', -2.2, 0, { id: 'b0' });
    w.handleSit(a, { structureId: 'b0' }); assert.ok(a.seat);
    run(w, NIGHT.SLEEP + 0.5);
    assert.equal(isNight(w), !arriving);
    if (arriving) assert.ok(Math.abs(w.dayPhase() - DAYCYCLE.START) < 0.01);
  }
});

function arena(marks) {
  const w = new World(4242, { ...quiet, layout: generateHordeWorld(4242) });
  const room = { id: 'horde', world: w, clients: new Map() };
  room.waves = new WaveController(w, room, {});
  const bodies = marks.map((arriving, k) => {
    const c = { arriving }, h = makeHuman(w, { x: k, z: 0, faction: true });
    h.controller = `c${k}`; arrive(w, c, h); c.humanId = h.id;
    room.clients.set(h.controller, c);
    return h;
  });
  return { w, room, wc: room.waves, bodies };
}

test('a wave does not count them', () => {
  for (const arriving of [true, false]) {
    const { wc } = arena([false, arriving]);
    wc.timer = 0.01; wc.tick(DT);
    assert.equal(wc.state, 'active');
    assert.equal(wc.toSpawn, wc.countForWave(1, arriving ? 1 : 2));
  }
  assert.notEqual(arena([]).wc.countForWave(1, 1), arena([]).wc.countForWave(1, 2));
});

test('the leaders of the horde do not count them', () => {
  const count = (marks) => { const { w } = arena(marks); return buildRecon(w, 1).survivors.alive; };
  assert.equal(count([false, true]), 1); assert.equal(count([false, false]), 2);
});

test('the last fighter falls while somebody arrives', () => {
  for (const arriving of [true, false]) {
    const { w, room, wc, bodies: [a] } = arena([false, arriving]);
    wc.state = 'active'; wc.toSpawn = 5;
    w.humans.delete(a.id); Object.assign(room.clients.get('c0'), { humanId: null, pendingRespawn: true });
    wc.tick(DT);
    assert.equal(wc.state, arriving ? 'gameover' : 'active');
  }
});

test('waits: only while everybody in a room of Waves or Story arrives', () => {
  assert.equal(waits(arena([true]).room), true);
  assert.equal(waits(arena([true, false]).room), false);
  assert.equal(waits(arena([]).room), false);
  const clients = new Map([['a', { arriving: true }]]);
  assert.equal(waits({ clients }), false, 'Survival never');
  assert.equal(waits({ clients, story: {} }), true);
});

test('enter gives the time to prepare', () => {
  const { room, wc, bodies: [h] } = arena([true]);
  wc.timer = 1;
  enter(room, room.clients.get('c0'), h);
  assert.equal(wc.timer, HORDE.JOIN_PREP);
  assert.ok(!h.arriving && !room.clients.get('c0').arriving);
});

test('whoever leaves while arriving leaves an ordinary body', () => {
  const w = field(), h = player(w, ...OUT, true);
  leaveBody(h, w);
  assert.ok(!h.arriving); assert.ok(w.prey().includes(h));
});

test('others see it, and a body has a height before the first tick', () => {
  const { w, bodies: [a, b] } = arena([true, false]);
  const [p, q] = w.netState().players;
  assert.equal(p.arriving, 1); assert.ok(!('arriving' in q));
  assert.equal(a.y, groundSupportY(w.vctx, a.x, a.z)); assert.equal(b.y, undefined);
});
