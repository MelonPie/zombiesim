// Deer and rabbits: where they live, what they run from, and that nothing else takes notice of them.
import { oldTown } from './oldTown.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../server/World.js';
import { populateAnimals, tickAnimals, noise, livingAnimals } from '../server/animals.js';
import { ANIMAL, WEAPONS, STRUCTURES, WATER } from '../shared/constants.js';
import { generateStoryWorld, generateVillageWorld, generateHordeWorld } from '../shared/worldgen.js';
import { groundSupportY } from '../shared/voxel.js';
import { makeHuman, addToBelt } from '../server/Survivor.js';
import { getItem } from '../shared/items.js';
import { bodyOpenAt, dist } from '../server/combat.js';
import { updateSafety } from '../server/safety.js';
import { LongSim } from '../server/longsim/Sim.js';


const DT = 1 / 15, DRY = { wanderers: false, migration: false, water: false, populate: false };
const make = (animals = ANIMAL.COUNT.survival, more = {}) => new World(7, { layout: oldTown(7), animals, wanderers: false, migration: false, populate: false, ...more });
const person = (w, x, z, more = {}) => { const h = makeHuman(w, { x, z, faction: true }); h.controller = 'c1'; w.groundEntity(h); return Object.assign(h, more); };
// an open field: no house within 60 m, no tree, no water, nearly flat
function field(w, r = 45) {
  const ok = (x, z) => Object.values(w.buildings).every((b) => dist(x, z, b.pos.x, b.pos.z) > r + 40);
  let best = null, least = Infinity;
  for (let x = -180; x < 400; x += 15) for (let z = -160; z < 420; z += 15) {
    if (!ok(x, z)) continue;
    let bad = 0; const y = groundSupportY(w.vctx, x, z);
    for (let i = -r; i <= r; i += 9) for (let k = -r; k <= r; k += 9) { const g = groundSupportY(w.vctx, x + i, z + k); if (g < WATER.LEVEL + 0.5) bad += 5; else bad += Math.abs(g - y) * 0.2; }
    if (bad < least) { least = bad; best = { x, z }; }
  }
  for (const t of w.trees) if (dist(t.x, t.z, best.x, best.z) < r + 10) w.destroyedTrees.add(t.id);
  return best;
}
// a world with only the animals a test puts there
const empty = (more = {}) => make({ deer: 0, rabbit: 0 }, more);
let seq = 0;
function put(w, type, x, z, more = {}) {
  const def = ANIMAL[type], id = `t${seq++}`, a = { id, kind: 'animal', type, x, y: groundSupportY(w.vctx, x, z), z, yaw: 0, hp: def.health, maxHp: def.health, herd: more.herd ?? id, home: { x, z }, state: 'graze', ...more };
  w.animals.set(id, a); return a;
}
const live = (w, secs, each = null, people = () => w.prey()) => { for (let t = 0; t < secs; t += DT) { w.time += DT; tickAnimals(w, DT, people()); if (each?.(t) === false) return t; } return secs; };
const fromHouse = (b, x, z) => { const c = Math.cos(-b.rot), s = Math.sin(-b.rot), dx = x - b.pos.x, dz = z - b.pos.z; return Math.hypot(Math.max(0, Math.abs(dx * c - dz * s) - b.size.w / 2), Math.max(0, Math.abs(dx * s + dz * c) - b.size.d / 2)); };
const gun = (id) => ({ ...WEAPONS[id] });

test('they live in the open', () => {
  const worlds = [1, 2, 3].map((s) => () => new World(s, { animals: ANIMAL.COUNT.survival, populate: false }));
  worlds.push(() => new World(5, { ...DRY, layout: generateStoryWorld(5), animals: ANIMAL.COUNT.story }), () => new World(7, { ...DRY, layout: generateVillageWorld(7), animals: ANIMAL.COUNT.longsim }));
  for (const [i, mk] of worlds.entries()) {
    const w = mk(), want = w.opts.animals.deer + w.opts.animals.rabbit, all = [...w.animals.values()];
    assert.ok(all.length >= want * 0.9, `world ${i}: ${all.length} of ${want}`);
    assert.ok(all.some((a) => a.type === 'deer') && all.some((a) => a.type === 'rabbit'));
    for (const a of all) {
      const b = Object.values(w.buildings).find((q) => !q.buried && fromHouse(q, a.x, a.z) < ANIMAL.FROM_HOUSE);
      assert.ok(!b, `world ${i}: ${a.id} is beside ${b?.id}`);
      assert.ok(bodyOpenAt(w, a.x, a.z) && !w.waterAt(a.x, a.z), `world ${i}: ${a.id} stands in something`);
      if (w.water.size) assert.ok(a.y >= WATER.LEVEL, `world ${i}: ${a.id} is in the water`);
    }
    assert.deepEqual([...mk().animals.values()].map((a) => [a.x, a.z, a.type]), all.map((a) => [a.x, a.z, a.type]), 'the same seed, the same places');
  }
});

test('none where there are none to be, and they move nothing else', () => {
  const plain = new World(7, { layout: oldTown(7), layout: oldTown(7) }), w = new World(7, { layout: oldTown(7), animals: ANIMAL.COUNT.survival });
  assert.equal(plain.animals.size, 0);
  assert.equal('animals' in plain.netState(), false);
  assert.deepEqual([...w.zombies.values()].map((z) => [z.x, z.z]), [...plain.zombies.values()].map((z) => [z.x, z.z]));
  assert.deepEqual(w.trees, plain.trees);
});

function outside(w, secs, people, more = () => null) {
  const last = new Map(), bad = [];
  let next = 0;
  live(w, secs, (t) => {
    for (const a of w.animals.values()) { if ((last.get(a.id) ?? a.y) - a.y > (a.far ? 6 : 0.61)) bad.push(`${a.id} fell at ${a.x.toFixed(1)},${a.z.toFixed(1)}`); last.set(a.id, a.y); }
    if (t < next) return bad.length ? false : undefined;
    next = t + 1;
    for (const a of w.animals.values()) {
      const why = w.buildingAt(a.x, a.z) && !w.buildingAt(a.x, a.z).buried ? 'in a house' : w.waterAt(a.x, a.z) || (w.water.size && a.y < WATER.LEVEL) ? 'in the water' : w.buriedAt(a.x, a.y, a.z) ? 'in the ground'
        : dist(a.x, a.z, a.home.x, a.home.z) > ANIMAL.LEASH + 5 ? 'far from home' : more(a);
      if (why) bad.push(`${a.id} ${a.type} ${why} at ${a.x.toFixed(1)},${a.z.toFixed(1)} after ${t.toFixed(0)} s`);
    }
    return bad.length ? false : undefined;
  }, people);
  assert.deepEqual(bad, []);
}
test('an hour outside: nobody ends in a house, the water, the ground or far away', () => {
  const w = make(), c = w.cities[0].center, h = person(w, c.x, c.z);
  outside(w, 3600, () => { const a = w.time / 12; h.x = c.x + Math.cos(a) * 30; h.z = c.z + Math.sin(a) * 30; return [h]; });
  const far = make(), g = person(far, 0, 0); // and somebody who walks right through where they live
  outside(far, 900, () => { const list = [...far.animals.values()], a = list[Math.floor(far.time / 20) % list.length]; g.x += (a.x - g.x) * 0.01; g.z += (a.z - g.z) * 0.01; return [g]; });
});
test('ten minutes round the village: not in the yard either', () => {
  const sim = new LongSim({ seed: 7 }), w = sim.world, h = sim.crew()[0];
  assert.ok(w.animals.size >= 20);
  outside(w, 600, () => { const a = w.time / 25; h.x = Math.cos(a) * 80; h.z = Math.sin(a) * 80; return [h]; }, (a) => (sim.plans.inside(a.x, a.z) ? 'in the yard' : null));
});

test('a shot scatters those who hear it', () => {
  const at = field(empty()), scene = () => { const w = empty(); field(w); return [w, [20, 59, 61].map((d) => put(w, 'rabbit', at.x + d, at.z)), person(w, at.x, at.z)]; };
  const runs = (list) => list.map((a) => a.state === 'run');
  const dir = { x: -1, y: 0.4, z: 0 }, eye = (h) => ({ x: h.x, y: h.y + 1.5, z: h.z });
  { const [w, l, h] = scene(); w.spawnProjectile(h, gun('pistol'), eye(h), dir); assert.deepEqual(runs(l), [true, true, false]); }
  { const [w, l, h] = scene(); w.spawnProjectile(h, gun('crossbow'), eye(h), dir); assert.deepEqual(runs(l), [false, false, false]); }
  { const [w, l, h] = scene(); addToBelt(h, 'bat', 1, getItem('bat')); h.equipped = 0; w.handleAttack(h, { origin: eye(h), dir }); assert.deepEqual(runs(l), [false, false, false]); }
  { const [w, l, h] = scene(); w.spawnProjectile(h, gun('grenade'), eye(h), dir); assert.deepEqual(runs(l), [false, false, false]); w.explode(at.x, h.y, at.z); assert.deepEqual(runs(l), [true, true, false]); }
});

test('a crouching person gets nearer, and one behind a wall is not seen', () => {
  const near = (more) => {
    const w = empty(), at = field(w), a = put(w, 'deer', at.x, at.z), h = person(w, at.x + 30, at.z, more);
    let d = 30;
    live(w, 60, () => { a.x = at.x; a.z = at.z; if (a.state === 'run') return false; d -= 1 * DT; h.x = at.x + d; h.y = groundSupportY(w.vctx, h.x, h.z); });
    return d;
  };
  const walk = near({}), low = near({ crouch: true });
  assert.ok(Math.abs(walk - 22) < 1.5, `walking ${walk}`);
  assert.ok(Math.abs(low - 11) < 1.5, `crouching ${low}`);
  assert.ok(Math.abs(near({ sneak: true }) - 11) < 1.5);
  const w = empty(), b = Object.values(w.buildings).find((q) => !q.buried && q.size.w > 8), a = put(w, 'deer', b.pos.x, b.pos.z - b.size.d / 2 - 3), h = person(w, b.pos.x, b.pos.z + b.size.d / 2 + 3);
  for (const d of w.doors.values()) d.open = false;
  for (let i = 0; i < 60; i++) { a.x = b.pos.x; a.z = b.pos.z - b.size.d / 2 - 3; w.time += DT; tickAnimals(w, DT, [h]); assert.notEqual(a.state, 'run', 'it cannot see through a house'); }
});

test('the herd runs together, and is calm again on its way home', () => {
  const w = empty(), at = field(w), one = put(w, 'deer', at.x, at.z, { herd: 'x' }), two = put(w, 'deer', at.x - 25, at.z + 4, { herd: 'x', home: { x: at.x, z: at.z } }), other = put(w, 'deer', at.x - 40, at.z);
  const h = person(w, at.x + 19, at.z);
  live(w, 1);
  assert.equal(one.state, 'run'); assert.equal(two.state, 'run', 'it saw nobody, but the other one runs'); assert.notEqual(other.state, 'run');
  h.x += 400;
  const alarmed = () => one.state === 'run' || one.alarm > 0;
  const t = live(w, 60, () => alarmed());
  assert.ok(t > 15 && t < 30, `calm after ${t}`);
  const away = dist(one.x, one.z, at.x, at.z);
  assert.ok(away > 20 && away < 70, `ran ${away}`);
  live(w, 90);
  assert.ok(dist(one.x, one.z, at.x, at.z) <= ANIMAL.ROAM + 5, 'back where it lives');
});

const shoot = (w, h, a, up, id = 'pistol') => {
  const from = { x: h.x, y: h.y + 1.4, z: h.z };
  w.spawnProjectile(h, { ...gun(id), projectileSpeed: 300 }, from, { x: a.x - from.x, y: a.y + up - from.y, z: a.z - from.z });
  w.events.length = 0;
  for (let i = 0; i < 8; i++) w.tickProjectiles(DT);
};
test('they can be shot, hit and blown up', () => {
  const w = empty(), at = field(w), h = person(w, at.x, at.z);
  for (const type of ['deer', 'rabbit']) {
    const a = put(w, type, at.x + 8, at.z);
    shoot(w, h, a, ANIMAL[type].high + 0.35);
    assert.equal(a.hp, a.maxHp, `over the back of the ${type}`);
    shoot(w, h, a, ANIMAL[type].aim);
    assert.ok(a.hp < a.maxHp, `the ${type} was hit`);
    const e = w.events.find((q) => q.kind === 'arrowHit');
    assert.ok(e.hit && !e.head); assert.equal(!!e.kill, a.hp <= 0);
    while (a.hp > 0) shoot(w, h, a, ANIMAL[type].aim);
    assert.ok(w.events.find((q) => q.kind === 'arrowHit').kill);
    w.events.length = 0; tickAnimals(w, DT, [h]);
    assert.equal(a.dead, true);
    const die = w.events.find((q) => q.kind === 'animalDie');
    assert.deepEqual([die.id, die.type, typeof die.x, typeof die.y, typeof die.z, typeof die.push], [a.id, type, 'number', 'number', 'number', 'object']);
    w.animals.clear();
  }
  const b = put(w, 'deer', at.x, at.z + 1.2); h.yaw = 0; addToBelt(h, 'bat', 1, getItem('bat')); h.equipped = 0;
  w.handleAttack(h, { origin: { x: h.x, y: h.y + 1.6, z: h.z }, dir: { x: 0, y: 0, z: 1 } });
  assert.ok(b.hp < b.maxHp, 'a bat hits');
  const c = put(w, 'deer', at.x + 20, at.z); w.explode(c.x + 1.5, c.y, c.z);
  assert.ok(c.hp < c.maxHp, 'a blast hurts');
});

test('a hit it survives makes it run', () => {
  const w = empty(), at = field(w), a = put(w, 'deer', at.x, at.z);
  live(w, 0.2); a.hp -= 20; live(w, 1);
  assert.equal(a.state, 'run');
});

test('a carcass lies for one day', () => {
  const w = empty({ day: 100 }), at = field(w), a = put(w, 'deer', at.x, at.z);
  a.hp = 0; live(w, 98); assert.ok(w.animals.has(a.id) && a.dead);
  live(w, 4); assert.ok(!w.animals.has(a.id));
});

test('nothing else knows them', () => {
  const w = empty(), b = w.buildings[w.safeSpawnBuildings[0]], a = put(w, 'deer', b.pos.x, b.pos.z);
  updateSafety(w, 1); w.time += 30; updateSafety(w, 1);
  assert.equal(b.safety, 'safe');
  const at = field(w); put(w, 'deer', at.x + 5, at.z);
  w.structures.set('tw', { id: 'tw', type: 'tower', x: at.x, z: at.z, hp: STRUCTURES.tower.health });
  const crew = makeHuman(w, { x: at.x, z: at.z + 6, faction: true }); addToBelt(crew, 'pistol', 1, getItem('pistol')); addToBelt(crew, 'bullet', 20, getItem('bullet'));
  for (let i = 0; i < 60; i++) { w.tick(DT); assert.equal(crew.foe ?? null, null); }
  assert.ok(!w.events.some((e) => e.kind === 'towerFire' || e.kind === 'npcShot'));
  assert.equal(w.zombies.has(a.id), false);
  assert.equal(new World(3, { ...DRY, layout: generateHordeWorld(3) }).animals.size, 0);
});

test('the news of them: what changed, and all of them once in a while', () => {
  const w = make(), first = w.netState();
  assert.ok(first.animalsAll); assert.equal(first.animals.length, w.animals.size);
  const a = [...w.animals.values()][0];
  a.x += 1; const s = w.netState();
  assert.deepEqual(s.animals.map((q) => q.id), [a.id]); assert.equal(s.animalsAll, undefined);
  assert.equal(s.animals[0].t, a.type === 'deer' ? 'd' : 'r');
  let all = 0; for (let i = 0; i < 15; i++) if (w.netState().animalsAll) all++;
  assert.equal(all, 1);
});

test('save and load: the living, the dead and those that are gone', () => {
  const w = make(), l = [...w.animals.values()];
  l[0].hp = 0; w.animals.delete(l[1].id); tickAnimals(w, DT, []);
  const snap = JSON.parse(JSON.stringify(w.snapshot()));
  const two = make(); two.applySnapshot(snap);
  assert.equal(two.animals.size, l.length - 1);
  assert.ok(two.animals.get(l[0].id).dead); assert.ok(!two.animals.has(l[1].id));
  const pos = (q) => [...q.animals.values()].map((a) => [a.id, a.type, +a.x.toFixed(2), +a.z.toFixed(2), a.hp]);
  assert.deepEqual(pos(two), pos(w));
  const old = { ...snap }; delete old.animals;
  const three = make(); three.applySnapshot(old);
  assert.equal(three.animals.size, l.length, 'a save from before them gets its animals');
  for (const a of [...three.animals.values()].slice(0, 5)) three.animals.delete(a.id);
  const four = make(); four.applySnapshot(JSON.parse(JSON.stringify(three.snapshot())));
  assert.equal(four.animals.size, l.length - 5, 'and only once');
});
test('the same for a settlement', () => {
  const sim = new LongSim({ seed: 7 }), n = sim.world.animals.size, a = [...sim.world.animals.values()][0];
  sim.world.animals.delete(a.id);
  const snap = JSON.parse(JSON.stringify(sim.snapshot())), two = new LongSim({ saved: snap });
  assert.equal(two.world.animals.size, n - 1);
  delete snap.animals;
  assert.equal(new LongSim({ saved: snap }).world.animals.size, n);
});

test('cornered: it neither enters anything nor trembles', () => {
  const w = empty(), at = field(w), wall = (x, z) => w.structures.set(`w${x},${z}`, { id: `w${x},${z}`, type: 'palisade', x: at.x + x, z: at.z + z, rot: 0, hp: 200 });
  for (let i = -2; i <= 2; i++) { wall(i, -2); if (i > -2) { wall(-2, i); wall(2, i); } }
  const a = put(w, 'rabbit', at.x, at.z - 0.5), h = person(w, at.x, at.z + 2.2);
  live(w, 10);
  assert.ok(bodyOpenAt(w, a.x, a.z), 'on a free cell');
  let most = 0; live(w, 5, () => { const m = dist(a.x, a.z, a.lx ?? a.x, a.lz ?? a.z); a.lx = a.x; a.lz = a.z; most = Math.max(most, m); });
  assert.ok(most < 0.05, `moved ${most} in a tick`);
  assert.ok(h);
});

test('caught inside something new, or in a hole, it finds its way out', () => {
  const w = empty(), at = field(w), a = put(w, 'deer', at.x, at.z);
  w.structures.set('box', { id: 'box', type: 'chest', x: at.x, z: at.z, rot: 0, hp: 100 });
  noise(w, at.x + 5, at.z); live(w, 4);
  assert.ok(dist(a.x, a.z, at.x, at.z) > 3 && bodyOpenAt(w, a.x, a.z));
  const b = put(w, 'deer', at.x + 15, at.z); w.explode(b.x, b.y, b.z); b.hp = b.maxHp; const y = b.y;
  live(w, 200);
  assert.ok(dist(b.x, b.z, at.x + 15, at.z) > 3, 'out of the crater'); assert.ok(Math.abs(b.y - groundSupportY(w.vctx, b.x, b.z)) < 0.6 && y);
});

test('the living are the living', () => {
  const w = make(), n = w.animals.size; [...w.animals.values()][0].dead = true;
  assert.equal(livingAnimals(w).length, n - 1);
  populateAnimals(w, { deer: 0, rabbit: 0 }); assert.equal(w.animals.size, 0);
});

// ---- what they look like ----
import { register } from 'node:module';
import * as THREE from 'three';
const shared = new URL('../shared/', import.meta.url).href; // the client's modules use vite's alias
register(`data:text/javascript,${encodeURIComponent(`export const resolve = (s, c, next) =>
  next(s.startsWith('@shared/') ? '${shared}' + s.slice(8) : s, c);`)}`);
const { Animal } = await import('../client/render/animal.js');
const { EntityView } = await import('../client/render/entities.js');

test('deer and rabbit are built without a browser', () => {
  for (const [type, lo, hi] of [['deer', 1.2, 1.8], ['rabbit', 0.25, 0.5]]) {
    const a = new Animal(type, 'a1');
    a.update(0.1, 0, 'stand'); a.group.updateMatrixWorld(true);
    const top = new THREE.Box3().setFromObject(a.group.getObjectByName('head')).max.y;
    assert.ok(top > lo && top < hi, `${type} is ${top} high`);
    assert.ok(Math.abs(new THREE.Box3().setFromObject(a.group).min.y) < 0.03, 'its feet are on the ground');
    const legs = () => { const out = []; a.group.traverse((o) => { if (o.name.startsWith('leg')) out.push(o.rotation.x); }); return out; };
    const before = legs(); assert.equal(before.length, 4);
    a.update(0.1, 7, 'run'); assert.notDeepEqual(legs(), before);
    const head = () => { a.group.updateMatrixWorld(true); return a.group.getObjectByName('head').getWorldPosition(new THREE.Vector3()).y; };
    for (let i = 0; i < 20; i++) a.update(0.1, 0, 'stand');
    const up = head(); for (let i = 0; i < 20; i++) a.update(0.1, 0, 'graze');
    assert.ok(head() < up - (type === 'deer' ? 0.5 : 0.03), 'the neck goes down to graze');
    a.die(); for (let i = 0; i < 10; i++) a.update(0.1, 0, 'dead');
    a.group.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(a.group), size = box.getSize(new THREE.Vector3());
    assert.ok(size.y < (type === 'deer' ? 0.9 : 0.35), `it lies there, ${size.y} high`);
    assert.ok(box.min.y > -0.1);
  }
  const antlers = Array.from({ length: 60 }, (_, i) => !!new Animal('deer', `a${i}`).group.getObjectByName('antlers')).filter(Boolean).length;
  assert.ok(antlers > 15 && antlers < 45, `${antlers} of 60 with antlers`);
});

test('the view keeps those it hears of and drops those that are gone', () => {
  const v = new EntityView(new THREE.Scene()), say = (animals, more = {}) => v.applyState({ players: [], zombies: [], projectiles: [], animals, ...more });
  const d = (id, x, more = {}) => ({ id, t: 'd', x, y: 0, z: 0, yaw: 0, s: 'graze', ...more });
  say([d('a0', 0), d('a1', 5)], { animalsAll: 1 });
  assert.equal(v.animals.size, 2);
  say([d('a0', 1)]); assert.equal(v.animals.size, 2, 'no news is no change');
  say([d('a1', 5, { dead: 1, s: 'dead' })], { animalsAll: 1 });
  assert.deepEqual([...v.animals.keys()], ['a1']);
  v.interpolate(0.1, new THREE.Vector3());
  v.applyState({ players: [], zombies: [], projectiles: [] }); // a room without any
  assert.equal(v.animals.size, 1);
});
