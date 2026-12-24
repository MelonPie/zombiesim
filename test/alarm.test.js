// Zombies that are hit, or hear a gun, head for where the shot came from (server/alarm.js, #31).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateWorld } from '../shared/worldgen.js';
import { World } from '../server/World.js';
import { ALARM, WEAPONS, ZOMBIE, STRUCTURES } from '../shared/constants.js';
import { makeHuman } from '../server/Survivor.js';
import { spawnZombie } from '../server/Zombie.js';
import { shootAt, tickHuman } from '../server/survivorAI.js';
import { hitFrom, hear } from '../server/alarm.js';

const layouts = new Map();
const layoutOf = (seed) => { if (!layouts.has(seed)) layouts.set(seed, generateWorld(seed)); return layouts.get(seed); };
const worldOf = (seed, more = {}) => { const w = new World(seed, { layout: structuredClone(layoutOf(seed)), wanderers: false, migration: false, water: false, ...more }); w.zombies.clear(); return w; };
const Y = (w, x, z) => w.supportHeight(x, z, 60);
const body = (w, x, z, more = {}) => { const h = makeHuman(w, { x, z, name: 'P', faction: true, hp: 1e9 }); h.controller = 'c'; h.maxHp = 1e9; h.input = {}; h.belt = []; return Object.assign(h, { y: Y(w, x, z), ...more }); };
const dead = (w, x, z, house = null) => { const o = spawnZombie(w, house, x, z); w.groundEntity(o); return o; };
const run = (w, s, each) => { for (let i = 0; i < s * 15; i++) { w.tick(1 / 15); each?.(i / 15); } };
const gap = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
// Level meadow in seed 5: 12 m wide, from here 84 m to the south
const FX = -20, FZ = 40, field = (more) => worldOf(5, more);

// A shot at somebody's chest, the drop on the way included; ticked until it lands.
function shoot(w, h, t, weapon = 'pistol', before = null) {
  const g = WEAPONS[weapon], o = { x: h.x, y: h.y + 1.5, z: h.z }, s = gap(h, t) / g.projectileSpeed;
  const p = w.spawnProjectile(h, g, o, { x: t.x - o.x, y: t.y + 1 - o.y + 4.9 * s * s, z: t.z - o.z });
  before?.();
  for (let i = 0; i < 60 && w.projectiles.has(p.id) && !p.grounded; i++) w.tick(1 / 15);
  return o;
}

// ---- what sets it off ----

test('a hit it survives sends it to where the shot was fired', () => {
  const w = field(), h = body(w, FX, FZ), z = dead(w, FX, FZ + 30);
  const o = shoot(w, h, z, 'pistol', () => { h.x += 5; h.z -= 14; h.y = Y(w, h.x, h.z); });
  assert.ok(z.hp > 0 && z.hp < ZOMBIE.MAX_HEALTH, `hp ${z.hp}`);
  assert.equal(z.alarm?.pace, ZOMBIE.CHASE_SPEED); assert.equal(z.state, 'alarm');
  assert.ok(gap(z.alarm, o) < 0.5);
});
test('it hears a gun at 24 m and not at 26 m, also when nothing is hit', () => {
  const w = field(), h = body(w, FX, FZ + 40), near = dead(w, FX, FZ + 64), far = dead(w, FX, FZ + 14);
  w.spawnProjectile(h, WEAPONS.rifle, { x: h.x, y: h.y + 1.5, z: h.z }, { x: 0, y: 1, z: 0 });
  assert.equal(near.alarm?.pace, ZOMBIE.CHASE_SPEED); assert.ok(gap(near.alarm, h) < 0.5);
  assert.equal(far.alarm, undefined);
});
test('a crossbow makes no sound, and a kill with it alarms nobody', () => {
  const w = field(), h = body(w, FX, FZ), z = dead(w, FX, FZ + 20), beside = dead(w, FX + 3, FZ + 20);
  z.hp = 1;
  shoot(w, h, z, 'crossbow');
  assert.ok(!w.zombies.has(z.id) || z.hp <= 0); assert.equal(beside.alarm, undefined);
  const other = dead(w, FX, FZ + 20);
  shoot(w, h, other, 'crossbow');
  assert.ok(other.hp > 0 && other.hp < ZOMBIE.MAX_HEALTH);
  assert.equal(beside.alarm?.pace, ZOMBIE.MOVE_SPEED); assert.ok(gap(beside.alarm, h) < 0.5);
});
test('those beside one that rushes off follow at a walk, and draw nobody themselves', () => {
  const w = field(), h = body(w, FX, FZ), z = dead(w, FX, FZ + 30), five = dead(w, FX, FZ + 35), eleven = dead(w, FX, FZ + 41), up = dead(w, FX + 5, FZ + 30);
  up.y += 3;
  hitFrom(w, z, h);
  assert.equal(z.alarm.pace, ZOMBIE.CHASE_SPEED); assert.equal(five.alarm?.pace, ZOMBIE.MOVE_SPEED);
  assert.equal(eleven.alarm, undefined); assert.equal(up.alarm, undefined);
});
test('a follower that is hit rushes, one that rushes never slows down', () => {
  const w = field(), h = body(w, FX, FZ), a = dead(w, FX, FZ + 30), b = dead(w, FX, FZ + 35), c = dead(w, FX, FZ + 40);
  hitFrom(w, a, h);
  assert.equal(b.alarm.pace, ZOMBIE.MOVE_SPEED);
  hitFrom(w, b, h);
  assert.equal(b.alarm.pace, ZOMBIE.CHASE_SPEED); assert.equal(a.alarm.pace, ZOMBIE.CHASE_SPEED);
  assert.equal(c.alarm?.pace, ZOMBIE.MOVE_SPEED, 'now somebody beside it rushes off');
});
test('a second shot from somewhere else moves the place and starts the time again', () => {
  const w = field(), h = body(w, FX, FZ), z = dead(w, FX, FZ + 40);
  hitFrom(w, z, h); w.time += 3;
  hitFrom(w, z, { x: FX, z: FZ + 80 });
  assert.ok(gap(z.alarm, { x: FX, z: FZ + 80 }) < 0.5); assert.equal(z.alarm.until, w.time + ALARM.MAX);
});
test('whoever is after a human already does not turn round for a noise', () => {
  const w = field(), h = body(w, FX, FZ + 30), z = dead(w, FX, FZ + 38);
  run(w, 0.3); assert.equal(z.target, h.id);
  hear(w, FX, FZ + 50, h.y);
  assert.equal(z.alarm, undefined); assert.equal(z.target, h.id);
});
test('a tower that hits alarms its victim, its noise alarms nobody', () => {
  const w = field(), r = STRUCTURES.tower.range, z = dead(w, FX, FZ + 40 + Math.min(r - 2, 14)), behind = dead(w, FX, FZ + 40 - r - 2);
  assert.ok(r + 2 < ALARM.HEAR);
  w.structures.set('t', { id: 't', type: 'tower', x: FX, z: FZ + 40, rot: 0, hp: 500, buildingId: null });
  w.tick(1 / 15);
  assert.ok(z.hp > 0 && z.hp < ZOMBIE.MAX_HEALTH, `hp ${z.hp}`);
  assert.ok(z.alarm && gap(z.alarm, { x: FX, z: FZ + 40 }) < 0.5); assert.equal(behind.alarm, undefined);
});
test('an explosion calls to where it went off, not to who threw it', () => {
  const w = field(), h = body(w, FX, FZ), y = Y(w, FX, FZ + 40), hurt = dead(w, FX, FZ + 43), far = dead(w, FX, FZ + 60);
  hurt.hp = 500;
  w.explode(FX, y + 0.5, FZ + 40, h.id);
  assert.ok(hurt.hp < 500);
  for (const o of [hurt, far]) { assert.equal(o.alarm?.pace, ZOMBIE.CHASE_SPEED); assert.ok(gap(o.alarm, { x: FX, z: FZ + 40 }) < 0.5); }
});
test('a survivor\'s shot and blow count like a player\'s', () => {
  const w = field(), s = makeHuman(w, { x: FX, z: FZ, name: 'S', faction: true }), z = dead(w, FX, FZ + 13), dice = Math.random;
  s.y = Y(w, FX, FZ); s.mags.pistol = 12; s.belt[0] = { id: 'pistol', qty: 1 };
  Math.random = () => 0.5; // it aims well
  try { shootAt(w, s, z, 13, 'pistol', WEAPONS.pistol, 1 / 15); } finally { Math.random = dice; }
  assert.equal(z.alarm?.pace, ZOMBIE.CHASE_SPEED); assert.ok(gap(z.alarm, s) < 0.5);
  // the blow: with nothing else done to it
  const w2 = field(), t = makeHuman(w2, { x: FX, z: FZ, name: 'T', faction: true }), o = dead(w2, FX, FZ + 1.1);
  t.y = Y(w2, FX, FZ); t.belt[0] = { id: 'knife', qty: 1 }; o.hp = 500;
  for (let i = 0; i < 60 && o.hp === 500; i++) tickHuman(w2, t, 1 / 15);
  assert.ok(o.hp < 500, 'no blow'); assert.ok(o.alarm && gap(o.alarm, t) < 0.5);
});
test('a player\'s blow turns it round', () => {
  const w = field(), h = body(w, FX, FZ, { yaw: 0 }), z = dead(w, FX, FZ + 1);
  h.belt = [{ id: 'knife', qty: 1 }]; h.equipped = 0; z.hp = 500;
  w.handleAttack(h, {});
  assert.ok(z.hp < 500); assert.ok(z.alarm && gap(z.alarm, h) < 0.5);
});
test('who has better things to do ignores it', () => {
  for (const more of [{ relentless: true }, { order: { x: 0, z: 0 } }, { climb: 'l1' }, { held: true }, { cave: true }, { dead: true }, { hp: 0 }]) {
    const w = field(), z = dead(w, FX, FZ + 10); Object.assign(z, more);
    hitFrom(w, z, { x: FX, z: FZ }); hear(w, FX, FZ);
    assert.equal(z.alarm, undefined, JSON.stringify(more));
  }
  const w = field(), h = body(w, FX, FZ), s = makeHuman(w, { x: FX, z: FZ + 3 });
  for (const o of [h, s, null]) hitFrom(w, o, { x: FX, z: FZ }); // callers need not ask what they hit
  assert.equal(s.alarm, undefined);
});
