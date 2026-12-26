import { oldTown } from './oldTown.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../server/World.js';
import { makeHuman, addToBelt } from '../server/Survivor.js';
import { spawnZombie } from '../server/Zombie.js';
import { SCENES, SCENE_IDS } from '../server/survivorScenes.js';
import { generateSurvivorWorld } from '../shared/worldgen.js';
import { setOrder, friendInLine, provoke, canTalk } from '../server/survivorAI.js';
import { gearList, equipBest, inheritGear, takeGear, strip } from '../server/survivorGear.js';
import { rebindOnDeath } from '../server/Player.js';
import { findHumanPath } from '../server/path.js';
import { getItem } from '../shared/items.js';
import { applyDamage } from '../server/combat.js';

const DT = 1 / 15;
const plain = (house = false) => new World(7, {
  layout: generateSurvivorWorld(7, 't', house), wanderers: false, migration: false, water: false, populate: false,
});
const person = (w, name, x, z, gear = {}) => {
  const h = makeHuman(w, { name, x, z, faction: true });
  for (const [id, q] of Object.entries(gear)) addToBelt(h, id, q, getItem(id));
  h.wanderTimer = 99; w.groundEntity(h);
  return h;
};
const you = (w, x, z) => { const p = person(w, 'You', x, z); p.controller = 'c1'; p.username = 'You'; return p; };
const run = (w, s, each) => { for (let t = 0; t < s; t += DT) { w.tick(DT); each?.(); w.events.length = 0; } };
const have = (h, id) => Object.fromEntries(gearList(h))[id] || 0;

// ---- the scenes of the test tab: fights are random, so each runs several times ----
for (const id of SCENE_IDS) {
  test(`scene "${id}" passes reliably`, () => {
    const s = SCENES[id], results = [];
    for (let i = 0; i < 6; i++) {
      const w = plain(!!s.house), c = {};
      s.setup(w, c);
      let verdict = null;
      for (let t = 0; t < s.limit && !verdict; t += DT) { s.step?.(w, c, DT); w.tick(DT); verdict = s.judge(w, c, t); w.events.length = 0; }
      results.push(verdict || 'fail: out of time');
    }
    const passed = results.filter((r) => r === 'pass').length;
    // a fight may go wrong once in a while; the rest may not
    assert.ok(passed >= (['horde', 'help', 'alone'].includes(id) ? 5 : 6), results.join(' | '));
  });
}

test('a path leads round walls and through a closed door, never through the wall', () => {
  const w = plain(true);
  const r = findHumanPath(w, { x: 0, y: 3, z: -12 }, 0, 0);
  assert.equal(r.done, true);
  const door = [...w.doors.values()][0];
  assert.ok(r.path.some((p) => Math.hypot(p.x - door.x, p.z - door.z) < 0.6), 'goes through the doorway');
});

test('nobody comes when the call cannot be seen', () => {
  const w = plain(true);
  const g = person(w, 'Greta', 0, -12), k = person(w, 'Klaus', 0, 12, { bat: 1 }); // the house is between them
  spawnZombie(w, null, -4, -13);
  let came = false;
  run(w, 4, () => { g.hp = g.maxHp; if (k.helping) came = true; });
  assert.equal(came, false);
});

test('strangers defend themselves and zombies hunt them', () => {
  const w = plain();
  const s = person(w, 'Max', 0, 0, { bat: 1 });
  s.faction = false; s.wandering = true;
  const z = spawnZombie(w, null, 9, 0);
  run(w, 1);
  assert.equal(z.target, s.id);
  run(w, 14);
  assert.equal(w.zombies.size, 0);
});

test('they pick the best weapon they have ammo for, from the bag too, and reload', () => {
  const w = plain();
  const h = person(w, 'Anna', 0, 0, { bat: 1 });
  h.inventory.pistol = 1;
  assert.equal(equipBest(h).name, 'Baseball Bat', 'a gun without rounds is no use');
  h.inventory.bullet = 30;
  assert.equal(equipBest(h).name, 'Pistol');
  assert.equal(h.belt[h.equipped].id, 'pistol');
  addToBelt(h, 'rpg', 1, getItem('rpg')); addToBelt(h, 'rocket', 5, getItem('rocket'));
  assert.equal(equipBest(h).name, 'Pistol', 'no rocket launcher next to friends');
});

test('nobody shoots through a friend', () => {
  const w = plain();
  const a = person(w, 'Anna', 0, 0, { pistol: 1, bullet: 20 });
  person(w, 'Otto', 5, 0.2);
  assert.equal(friendInLine(w, a, { x: 10, z: 0 }, 10), true);
  assert.equal(friendInLine(w, a, { x: 0, z: 10 }, 10), false);
});

test('handing over gear: nothing is lost or doubled, whoever is quicker gets it', () => {
  const w = plain();
  const p = you(w, 1, 0), q = you(w, -1, 0), h = person(w, 'Klaus', 0, 0);
  q.controller = 'c2'; q.username = 'Other';
  p.inventory = { pistol: 1, bullet: 24 }; q.inventory = {};
  for (const x of [p, q]) w.handleCrewBag(x, { survivorId: h.id });
  w.handleBeltMove(p, { from: { zone: 'player', id: 'pistol' }, to: { zone: 'crew' } });
  w.handleBeltMove(p, { from: { zone: 'player', id: 'bullet' }, to: { zone: 'crew' }, qty: 20 });
  assert.equal(p.inventory.bullet, 4);
  assert.deepEqual([have(h, 'pistol'), have(h, 'bullet')], [1, 20]);
  for (const x of [p, q]) w.handleBeltMove(x, { from: { zone: 'crew', id: 'pistol' }, to: { zone: 'player' } });
  assert.equal((p.inventory.pistol || 0) + (q.inventory.pistol || 0), 1);
  w.tick(DT);
  assert.deepEqual(w.crewUpdates.get(q.id).items, [['bullet', 20]]);
  // out of reach: the bag closes and nothing moves any more
  p.x += 30;
  w.handleBeltMove(p, { from: { zone: 'crew', id: 'bullet' }, to: { zone: 'player' } });
  assert.equal(have(h, 'bullet'), 20);
});

test('from a bag onto a belt slot: it replaces what is there, the rest stays in the bag', () => {
  const w = plain();
  const p = you(w, 1, 0), h = person(w, 'Klaus', 0, 0, { rifle: 1, bullet: 100 });
  p.belt = p.belt.map(() => ({ id: 'bat', qty: 1 })); p.inventory = {};
  const drop = (id, index) => w.handleBeltMove(p, { from: { zone: 'crew', id }, to: { zone: 'belt', index } });
  w.handleCrewBag(p, { survivorId: h.id });
  drop('rifle', 3);
  assert.deepEqual([p.belt[3], p.inventory, have(h, 'rifle')], [{ id: 'rifle', qty: 1 }, { bat: 1 }, 0]);
  drop('bullet', 5);
  assert.deepEqual([p.belt[5], p.inventory, have(h, 'bullet')], [{ id: 'bullet', qty: 60 }, { bat: 2 }, 40]);
  drop('bullet', 5); // full
  drop('bullet', 8); // no such slot
  drop('pistol', 0); // they have none
  assert.deepEqual([p.belt[5].qty, p.belt.length, p.belt[0].id, p.inventory, have(h, 'bullet')], [60, 8, 'bat', { bat: 2 }, 40]);
});

test('taking a loaded gun back leaves its rounds with them as ammo', () => {
  const w = plain(), h = person(w, 'Klaus', 0, 0, { pistol: 1, bullet: 12 });
  h.mags.pistol = 12; h.belt[1] = null; // all rounds are in the gun
  assert.equal(takeGear(h, 'pistol'), 1);
  assert.equal(have(h, 'bullet'), 12);
});

test('dying costs a crew member but none of the gear, and their orders end', () => {
  const w = plain();
  const p = you(w, 0, 0), h = person(w, 'Greta', 4, 0, { rifle: 1, bullet: 10 });
  addToBelt(p, 'bat', 1, getItem('bat')); p.inventory = { wood: 3 };
  setOrder(w, p, h, 'follow');
  const belt = p.belt;
  const body = rebindOnDeath(w, 'c1', p);
  inheritGear(p, body);
  assert.equal(body, h);
  assert.equal(body.order, null);
  assert.equal(body.belt, belt, 'still the account\'s own belt');
  assert.deepEqual([have(body, 'bat'), have(body, 'wood'), have(body, 'rifle'), have(body, 'bullet')], [1, 3, 1, 10]);
});

test('a body left behind does not share its owner\'s belt', () => {
  const w = plain(), p = you(w, 0, 0), account = p.belt;
  addToBelt(p, 'pistol', 1, getItem('pistol'));
  strip(p); p.controller = null;
  assert.equal(gearList(p).length, 0);
  assert.ok(account.some((s) => s?.id === 'pistol'), 'the account keeps it');
});

test('followers wait where they are when their leader is gone', () => {
  const w = plain(), p = you(w, 0, 0), h = person(w, 'Greta', 3, 0);
  setOrder(w, p, h, 'follow');
  w.humans.delete(p.id);
  run(w, 1);
  assert.equal(h.order.type, 'stay');
});

test('orders need the crew, a known order and being near', () => {
  const w = plain(), p = you(w, 0, 0), h = person(w, 'Greta', 3, 0);
  assert.equal(setOrder(w, p, h, 'dance'), false);
  assert.equal(setOrder(w, p, h, 'guard'), false, 'no building around');
  h.faction = false;
  assert.equal(setOrder(w, p, h, 'follow'), false);
  h.faction = true; h.x = 40;
  assert.equal(setOrder(w, p, h, 'follow'), false);
});

test('badly hurt, they back off and use a medkit', () => {
  const w = plain(), h = person(w, 'Petra', 0, 0, { bat: 1, medkit: 1 });
  const z = spawnZombie(w, null, 5, 0);
  h.hp = 12;
  run(w, 1.5);
  assert.ok(Math.hypot(h.x - z.x, h.z - z.z) > 2.5 || h.hp > 12, 'kept away');
  run(w, 12);
  assert.ok(h.hp > 12);
  assert.equal(have(h, 'medkit'), 0);
});

// Backwards = moved against the way they face. Returns seconds [moving, backwards].
const watchFeet = (w, h, s) => {
  let moving = 0, back = 0, x = h.x, z = h.z;
  run(w, s, () => {
    const dx = h.x - x, dz = h.z - z, d = Math.hypot(dx, dz);
    if (d > 0.1) { moving += DT; if ((dx * Math.sin(h.yaw) + dz * Math.cos(h.yaw)) / d < 0.9) back += DT; }
    x = h.x; z = h.z; h.hp = 12;
  });
  return [moving, back];
};

test('fleeing without a weapon, they look where they run', () => {
  const w = plain(), h = person(w, 'Petra', 0, 0);
  for (const [x, z] of [[4, 0], [3, 3], [4, -3]]) spawnZombie(w, null, x, z);
  h.hp = 12; h.yaw = Math.PI / 2; // towards them
  const [moving, back] = watchFeet(w, h, 3);
  assert.ok(moving > 1, `ran for ${moving} s`);
  assert.equal(back, 0);
});

test('fleeing along a wall, they look along it and not into it', () => {
  const w = plain(), h = person(w, 'Petra', 0, 0);
  const free = w.isSolid.bind(w);
  w.isSolid = (x, z, ...rest) => x < -0.6 || free(x, z, ...rest);
  spawnZombie(w, null, 3, 0.5);
  h.hp = 12; h.yaw = Math.PI / 2;
  const [moving, back] = watchFeet(w, h, 2);
  assert.ok(moving > 0.5, `ran for ${moving} s`);
  assert.equal(back, 0);
});

test('fleeing with a gun, they face what they shoot at', () => {
  const w = plain(), h = person(w, 'Petra', 0, 0, { pistol: 1, bullet: 60 });
  const z = spawnZombie(w, null, 4, 0);
  z.hp = z.maxHp = 1e4;
  let shots = 0, before = h.struckAt;
  for (let t = 0; t < 3; t += DT) {
    h.hp = 12;
    w.tick(DT);
    if (h.struckAt !== before && h.shooting) {
      shots++; before = h.struckAt;
      const zx = z.x - h.x, zz = z.z - h.z;
      assert.ok((Math.sin(h.yaw) * zx + Math.cos(h.yaw) * zz) / Math.hypot(zx, zz) > 0.7, 'faces it');
    }
    w.events.length = 0;
  }
  assert.ok(shots > 1, `${shots} shots`);
});

test('stepping back between two swings, they keep their eyes on the zombie', () => {
  const w = plain(), h = person(w, 'Klaus', 0, 0, { bat: 1 });
  const z = spawnZombie(w, null, 1.2, 0);
  z.hp = z.maxHp = 1e4;
  let away = 0, x = h.x, pz = h.z;
  run(w, 4, () => {
    h.hp = h.maxHp;
    const dx = h.x - x, dz = h.z - pz, zx = z.x - h.x, zz = z.z - h.z;
    if (Math.hypot(dx, dz) > 0.1 && dx * zx + dz * zz < 0) {
      away++;
      assert.ok((Math.sin(h.yaw) * zx + Math.cos(h.yaw) * zz) / Math.hypot(zx, zz) > 0.7, 'faces it');
    }
    x = h.x; pz = h.z;
  });
  assert.ok(away > 3, `stepped back ${away} ticks`);
});

test('orders and the whole bag survive a save', () => {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) }), h = person(w, 'Greta', 5, 5, { pistol: 1 });
  h.inventory = { wood: 4 }; h.mags = { pistol: 7 };
  h.order = { type: 'follow', x: 1, z: 2, leader: 'You', extra: 1 };
  const s = JSON.parse(JSON.stringify(w.snapshot())).survivors.find((x) => x.name === 'Greta');
  assert.deepEqual([s.inventory, s.mags, s.order], [{ wood: 4 }, { pistol: 7 }, { type: 'follow', x: 1, z: 2, leader: 'You' }]);
});

test('survivors open a gate in their way and shut it behind them', () => {
  const w = plain();
  // a wall line with one gate in it
  for (let i = -12; i <= 12; i++) w.structures.set(`w${i}`, { id: `w${i}`, type: i ? 'wall' : 'gate', x: i + 0.25, z: 0.25, rot: 0, hp: 250 });
  const h = person(w, 'Greta', 3, -6);
  h.order = { type: 'stay', x: 2, z: 7 };
  let opened = false;
  run(w, 12, () => { if (w.structures.get('w0').open) opened = true; });
  assert.ok(opened && Math.hypot(h.x - 2, h.z - 7) < 1.5, `ended at ${h.x.toFixed(1)}, ${h.z.toFixed(1)}`);
  assert.equal(!!w.structures.get('w0').open, false, 'shut again');
});

// ---- hurt by a player (reports f2ru8, 7jjvw) ----
function quarrel(gear = {}) {
  const w = new World(1337, { layout: generateSurvivorWorld(1337, 'alone'), wanderers: false, migration: false, water: false, populate: false });
  const me = makeHuman(w, { x: 0, z: 0, faction: true }), npc = makeHuman(w, { x: 3, z: 0, faction: true, name: 'Otto' });
  me.controller = 'c'; me.hp = me.maxHp = 1000; npc.hp = npc.maxHp = 100;
  for (const [id, n] of Object.entries(gear)) addToBelt(npc, id, n, getItem(id));
  w.groundEntity(me); w.groundEntity(npc);
  const run = (s) => { for (let i = 0; i < s * 15; i++) w.tick(1 / 15); };
  return { w, me, npc, run };
}

test('a survivor you hit defends itself, with its gun too, and calms down when left alone', () => {
  for (const gear of [{ bat: 1 }, { pistol: 1, bullet: 60 }]) {
    const { w, me, npc, run } = quarrel(gear);
    run(1);
    assert.equal(me.hp, 1000, 'peaceful until provoked');
    applyDamage(npc, 10);
    provoke(w, npc, me.id);
    run(5);
    assert.ok(me.hp < 1000, `${Object.keys(gear)[0]}: fights back`);
    assert.equal(npc.mind, 'angry');
    assert.equal(canTalk(w, me, npc), false, 'no small talk now');
    run(6);
    const hp = me.hp;
    run(5);
    assert.ok(me.hp >= hp, 'stops once left alone');
    assert.notEqual(npc.mind, 'angry');
  }
});

test('only people hurt by a player hold it against them', () => {
  const { w, me, npc } = quarrel();
  const other = makeHuman(w, { x: 5, z: 0, faction: true });
  provoke(w, npc, other.id); provoke(w, npc, null); provoke(w, npc, 'gone'); provoke(w, me, me.id);
  assert.ok(!npc.angry && !me.angry);
});

test('a blast throws a survivor over; they get up again', () => {
  const { w, me, npc, run } = quarrel();
  npc.hp = npc.maxHp = 500;
  w.explode(1.5, npc.y + 0.5, 0, me.id);
  assert.ok(npc.downUntil > w.time);
  run(0.2);
  assert.ok(w.netState().players.find((p) => p.id === npc.id).down);
  run(1);
  assert.ok(npc.x > 3.8, `thrown to ${npc.x.toFixed(1)}`);
  run(2);
  assert.notEqual(npc.mind, 'down');
  assert.ok(!w.netState().players.find((p) => p.id === npc.id).down);
});
