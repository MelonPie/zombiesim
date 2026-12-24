// Zombies that are hit, or hear a gun, head for where the shot came from (server/alarm.js, #31).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateWorld } from '../shared/worldgen.js';
import { World } from '../server/World.js';
import { ALARM, SAFETY, WEAPONS, ZOMBIE, STRUCTURES } from '../shared/constants.js';
import { makeHuman } from '../server/Survivor.js';
import { spawnZombie, setOut } from '../server/Zombie.js';
import { shootAt, tickHuman } from '../server/survivorAI.js';
import { pathStats } from '../server/path.js';
import { tickMigration } from '../server/safety.js';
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

// ---- going there ----

const houseOf = (w, area = 'town') => Object.values(w.buildings).find((q) => q.area === area && q.kind === 'house' && q.dead[1]);
const outOf = (w, b, m) => { const d = [...w.doors.values()].find((q) => q.buildingId === b.id); return d.axis === 'z' ? [d.x, d.z + d.side * m] : [d.x + d.side * m, d.z]; };
const inside = (b, z) => Math.abs(z.x - b.pos.x) <= b.size.w / 2 && Math.abs(z.z - b.pos.z) <= b.size.d / 2;

test('it comes from 30 m and stands where the shot was fired', () => {
  const w = field(), h = body(w, FX, FZ), z = dead(w, FX, FZ + 30), o = shoot(w, h, z);
  w.humans.clear(); run(w, 20);
  assert.ok(gap(z, o) < 2, `${gap(z, o)} m off`); assert.equal(z.alarm ?? null, null); assert.equal(z.state, 'idle');
  const at = { x: z.x, z: z.z }; run(w, 10); assert.ok(gap(z, at) < 0.5, 'it stays');
});
test('shot at again on the way it turns to the new place', () => {
  const w = field(), z = dead(w, FX, FZ + 40);
  hitFrom(w, z, { x: FX, z: FZ }); run(w, 3); assert.ok(z.z < FZ + 35);
  hitFrom(w, z, { x: FX, z: FZ + 80 });
  const at = z.z; run(w, 3); assert.ok(z.z > at + 5, `it went ${z.z - at} m`);
});
test('steady fire from one who moves about does not hold them up', () => {
  const w = field(), all = Array.from({ length: 12 }, (_, i) => dead(w, FX - 5 + (i % 4) * 3, FZ + 60 + Math.floor(i / 4) * 3)), was = all.map((z) => z.z);
  for (let i = 0; i < 90; i++) { if (i % 5 === 0) hear(w, FX + Math.sin(i / 20) * 5, FZ + 44); w.tick(1 / 15); }
  all.forEach((z, i) => assert.ok(was[i] - z.z > 8, `${i} went ${was[i] - z.z} m in 6 s`));
});
test('one that sleeps 60 m away wakes when it is hit', () => {
  const w = field(), h = body(w, FX, FZ), z = dead(w, FX, FZ + 60);
  hitFrom(w, z, h); run(w, 5);
  assert.ok(z.z < FZ + 50, `${z.z - FZ} m away`);
});
test('from 78 m, further than a path search reaches, it comes too', () => {
  const w = field(), z = dead(w, FX, FZ + 78);
  hitFrom(w, z, { x: FX, z: FZ }); run(w, ALARM.MAX);
  assert.ok(gap(z, { x: FX, z: FZ }) < 3, `${gap(z, { x: FX, z: FZ })} m off`);
});
test('it goes for a human it sees on the way', () => {
  const w = field(), z = dead(w, FX, FZ + 40), h = body(w, FX + 6, FZ + 15);
  hitFrom(w, z, { x: FX, z: FZ });
  let i = 0; while (z.alarm && i++ < 300) w.tick(1 / 15);
  assert.equal(z.state, 'chase'); assert.equal(z.target, h.id); assert.ok(z.z > FZ + 12);
  run(w, 5); assert.ok(gap(z, h) < 2);
});
test('a house of the town: it comes out past its leash and does not walk home', () => {
  const w = worldOf(3), b = houseOf(w), [sx, sz] = b.spots[0], z = dead(w, sx, sz, b.id);
  // a place on the street 35 m off or so that one can walk to
  const place = w.layout.streets.flatMap(([ax, az, bx, bz]) => [0, 0.25, 0.5, 0.75, 1].map((t) => ({ x: ax + (bx - ax) * t, z: az + (bz - az) * t }))).filter((n) => Math.hypot(n.x - b.pos.x, n.z - b.pos.z) > 30 && !w.isSolid(n.x, n.z)).sort((p, q) => Math.hypot(p.x - b.pos.x, p.z - b.pos.z) - Math.hypot(q.x - b.pos.x, q.z - b.pos.z))[0];
  hitFrom(w, z, place); let i = 0; while (z.alarm && i++ < 60 * 15) w.tick(1 / 15);
  assert.ok(gap(z, place) < 3, `${gap(z, place)} m off`); assert.equal(z.buildingId, null);
  body(w, z.x + 25, z.z, { spectator: false, dead: false }); // somebody near enough to keep it awake
  const at = { x: z.x, z: z.z }; run(w, 60); assert.ok(gap(z, at) < 3, `${gap(z, at)} m from where it stopped`);
});
test('one that did not get out of its house still belongs to it', () => {
  const w = worldOf(3), b = houseOf(w), z = dead(w, ...b.spots[0], b.id), [x, zz] = b.spots.at(-1);
  hitFrom(w, z, { x, z: zz, y: z.y }); run(w, ALARM.MAX + 1);
  assert.equal(z.alarm ?? null, null); assert.ok(inside(b, z)); assert.equal(z.buildingId, b.id);
});
for (const where of ['behind the door', 'on the roof']) test(`the shooter in a closed house, ${where}: nothing is bitten`, () => {
  const w = worldOf(3), b = houseOf(w), [x, z0] = b.spots[0];
  for (const d of w.doors.values()) d.open = false;
  const all = [16, 18, 20].map((m) => dead(w, ...outOf(w, b, m)));
  const place = { x, z: z0, y: where === 'on the roof' ? 60 : b.baseY + 0.5 }, hp = () => [...w.doors.values(), ...w.structures.values()].map((q) => q.hp);
  const was = hp(), gone = w.destroyed.size, damage = w.damageVoxel; let bites = 0;
  w.damageVoxel = function (...a) { bites++; return damage.apply(this, a); };
  for (const z of all) hitFrom(w, z, place);
  run(w, ALARM.MAX + 1);
  assert.equal(bites, 0); assert.deepEqual(hp(), was); assert.equal(w.destroyed.size, gone);
  for (const z of all) { assert.equal(z.alarm ?? null, null); assert.ok(gap(z, b.pos) < 16, `${gap(z, b.pos)} m from the house`); }
});
test('a follower arrives later than the one it follows', () => {
  const w = field(), a = dead(w, FX, FZ + 40), b = dead(w, FX + 3, FZ + 40), place = { x: FX, z: FZ }, at = {};
  hitFrom(w, a, place);
  run(w, 30, (t) => { for (const [k, z] of [['a', a], ['b', b]]) if (!at[k] && gap(z, place) < 3) at[k] = t; });
  assert.ok(at.a && at.b && at.b > at.a + 3, JSON.stringify(at));
});
test('twenty at once: all on their way after 5 s, none stuck in the end', () => {
  const w = worldOf(3), list = Object.values(w.buildings).filter((b) => b.area === 'town' && b.kind === 'house' && b.spots.length), b = list[0], [x, z] = outOf(w, b, 4);
  const near = list.flatMap((q) => q.spots.map((s) => [q.id, ...s])).sort((p, q) => Math.hypot(p[1] - x, p[2] - z) - Math.hypot(q[1] - x, q[2] - z)).filter(([, sx, sz]) => Math.hypot(sx - x, sz - z) > 5).slice(0, 20);
  const all = near.map(([id, sx, sz]) => dead(w, sx, sz, id)), was = all.map((o) => ({ x: o.x, z: o.z }));
  for (const o of all) hitFrom(w, o, { x, z });
  const t0 = performance.now(); const best = all.map(() => 0); run(w, 5, () => all.forEach((o, i) => { best[i] = Math.max(best[i], gap(o, was[i])); }));
  all.forEach((o, i) => assert.ok(best[i] > 1, `${i} went ${gap(o, was[i])} m, ${gap(o, { x, z })} m to go`));
  run(w, ALARM.MAX + ALARM.LOOK - 5 + 1);
  const ms = (performance.now() - t0) / ((ALARM.MAX + ALARM.LOOK + 1) * 15);
  assert.ok(all.every((o) => !o.alarm)); assert.ok(ms < 10, `${ms} ms a tick`);
  assert.ok(all.filter((o) => gap(o, { x, z }) < 5).length >= 17, `${all.map((o) => gap(o, { x, z }).toFixed(1))}`);
});
test('an alarm ends a move to another house', () => {
  const w = worldOf(3), b = houseOf(w), z = dead(w, ...b.spots[0], b.id), next = Object.values(w.buildings).find((q) => q !== b && q.spots?.length), [x, zz] = outOf(w, b, 8);
  body(w, x + 25, zz);
  z.buildingId = next.id; setOut(w, z, ...next.spots[0], { from: b.id });
  hear(w, x, zz); assert.ok(z.alarm); assert.equal(z.migrateTo, null); assert.equal(z.buildingId, b.id);
  for (let i = 0; i < 40; i++) { w._migrationTimer = SAFETY.MIGRATION_INTERVAL; tickMigration(w, 0.1); } // nor does it set out anew meanwhile
  assert.equal(z.migrateTo, null); assert.ok(z.alarm);
  run(w, ALARM.MAX + 1); assert.equal(z.alarm ?? null, null); assert.equal(z.migrateTo, null);
});
test('the caves of the story stay calm', () => {
  const w = field(), z = dead(w, FX, FZ + 10); z.cave = true;
  hear(w, FX, FZ); run(w, 3);
  assert.equal(z.alarm, undefined); assert.ok(Math.abs(z.z - FZ - 10) < 0.5);
});
test('no way on, and the place out of reach: it does not search for ever', () => {
  const w = field(), z = dead(w, FX, FZ + 78);
  // walled in: a ring of palisades 6 m wide
  for (let i = -6; i <= 6; i++) for (const [x, zz] of [[i, -6], [i, 6], [-6, i], [6, i]]) { const id = `p${x}:${zz}`; w.structures.set(id, { id, type: 'wall', x: FX + x, z: FZ + 78 + zz, rot: 0, hp: 1e5, buildingId: null }); }
  hitFrom(w, z, { x: FX, z: FZ });
  let n = 0, seen = pathStats.expansions; run(w, 25, () => { if (pathStats.expansions !== seen) { n++; seen = pathStats.expansions; } });
  assert.equal(z.alarm ?? null, null, 'still trying'); assert.ok(n > 0 && n < 6, `${n} searches`); assert.ok(z.z > FZ + 70);
});
