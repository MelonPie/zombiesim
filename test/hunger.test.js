// Players of the normal world get hungry; nobody else does.
import { oldTown } from './oldTown.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { World } from '../server/World.js';
import { eat, isWeak } from '../server/hunger.js';
import { claimBody, spawnFreshBody, rebindOnDeath, joinWorld, leaveBody, grantDebugLoadout } from '../server/Player.js';
import { runCheat } from '../server/cheats.js';
import { cheatState, handleCheat } from '../server/chat.js';
import { HUNGER, STRUCTURES, CROP } from '../shared/constants.js';
import { lootOf, getItem } from '../shared/items.js';
import { itemOf } from '../shared/inventions.js';
import { generateBattleWorld } from '../shared/worldgen.js';
import { makeHuman, addToBelt } from '../server/Survivor.js';

import { applyDamage } from '../server/combat.js';
process.env.PLAYERS_FILE = join(mkdtempSync(join(tmpdir(), 'zs-')), 'players.json');
const { claim, saveBelt } = await import('../server/accounts.js');

const DT = 1 / 15, QUIET = { populate: false, wanderers: false, migration: false, water: false };
// an arena is as good as a town for this, and starts in a tenth of the time
const make = (more = {}) => new World(7, { ...QUIET, layout: generateBattleWorld(7), hunger: true, ...more });
const player = (w, more = {}, x = 20, z = 20) => { const h = makeHuman(w, { x, z, faction: true }); w.groundEntity(h); return Object.assign(h, { controller: `c${w.humans.size}`, hunger: 100 }, more); };
const go = (w, s, each = null) => { for (let i = 0; i < Math.round(s * 15); i++) { w.tick(DT); if (each?.(i * DT) === false) return i * DT; } return s; };
const said = (w, kind) => w.events.filter((e) => e.kind === kind);
const safe = (w) => { const b = Object.values(w.buildings)[0]; b.safety = 'safe'; return b.pos; };
const put = (w, type, x = 21, z = 20, more = {}) => { const s = { id: `${type}${w.structures.size}`, type, x, z, rot: 0, hp: STRUCTURES[type].health || 100, ...more }; w.structures.set(s.id, s); return s; };
const equip = (h, id, n = 1) => { h.belt[0] = { id, qty: n }; h.equipped = 0; h.attackCd = 0; };

test('the bar is empty after 600 s', () => {
  const w = make(), h = player(w);
  const t = go(w, 700, () => h.hunger > 0);
  assert.ok(Math.abs(t - 600) < 2, `${t}`);
});
test('nobody else gets hungry', () => {
  const w = make(), god = player(w, { god: true }), crew = makeHuman(w, { x: 24, z: 20, faction: true }), watcher = player(w, { spectator: true });
  go(w, 20);
  assert.equal(god.hunger, 100); assert.equal(crew.hunger, undefined); assert.equal(watcher.hunger, 100);
  const s = make({ hunger: false }), p = makeHuman(s, { x: 20, z: 20, faction: true }); p.controller = 'c1';
  go(s, 5); assert.equal(p.hunger, undefined); assert.equal(s.netState().players[0].hunger, undefined);
  assert.equal(spawnFreshBody(s, 'c2').hunger, undefined); assert.equal(isWeak(s, { hunger: 3 }), false);
  const h = player(w, { hunger: 41.2 }); assert.equal(w.netState().players.find((q) => q.id === h.id).hunger, 42);
  assert.equal(w.netState().players.find((q) => q.id === crew.id).hunger, undefined);
});

test('what fills it', () => {
  const w = make(), h = player(w);
  const bite = (id, hunger, hp = 50) => { w.events.length = 0; Object.assign(h, { hunger, hp, attackCd: 0 }); h.inventory = { [id]: 1 }; assert.ok(eat(w, h, id), id); return [h.hunger, h.hp]; };
  assert.deepEqual(bite('food', 10), [45, 50]); assert.deepEqual(bite('meat', 10), [60, 65]); assert.deepEqual(bite('strawberry', 10), [20, 62]);
  assert.equal(said(w, 'eat')[0].fed, 10); assert.deepEqual(bite('food', 80), [100, 50]);
  itemOf({ id: 'idea_stew', name: 'Stew', effect: 'meal', num: 40 }); assert.equal(bite('idea_stew', 10)[0], 50);
  put(w, 'smokehouse'); assert.equal(bite('food', 0)[0], 43.75);
});
test('eating with full health, and eating when full', () => {
  const w = make(), h = player(w);
  h.inventory = { food: 3, meat: 3 };
  Object.assign(h, { hunger: 94 }); assert.ok(eat(w, h, 'food'));
  Object.assign(h, { hunger: 95, attackCd: 0 }); assert.equal(eat(w, h, 'food'), false); assert.equal(eat(w, h, 'meat'), false); assert.equal(said(w, 'full').length, 2);
  h.hp = 60; assert.equal(eat(w, h, 'food'), false, 'a can heals nothing'); assert.ok(eat(w, h, 'meat')); assert.equal(h.hp, 75);
  Object.assign(h, { hunger: 50 }); equip(h, 'food', 2); w.handleConsume(h); assert.deepEqual([h.hunger, h.belt[0].qty], [85, 1]);
  const s = make({ hunger: false }), p = makeHuman(s, { x: 20, z: 20, faction: true }); p.hp = 50; equip(p, 'food', 2); s.handleConsume(p);
  assert.deepEqual([p.hp, p.belt[0].qty], [50, 2]); p.inventory = { food: 1 }; assert.equal(eat(s, p, 'food'), false);
});
test('eat takes your own first, one at a time, and nothing that is no food', () => {
  const w = make(), h = player(w, { hunger: 10 });
  addToBelt(h, 'food', 1, getItem('food')); h.inventory.food = 1; w.globalInventory.food = 1;
  const left = () => [h.belt.some((s) => s?.id === 'food') ? 1 : 0, h.inventory.food || 0, w.globalInventory.food || 0];
  const seen = []; for (let i = 0; i < 3; i++) { h.attackCd = 0; h.hunger = 10; assert.ok(eat(w, h, 'food')); seen.push(left().join('')); assert.equal(eat(w, h, 'food'), false, 'still chewing'); }
  assert.deepEqual(seen, ['011', '001', '000']); assert.equal('food' in w.globalInventory, false);
  h.attackCd = 0; h.hunger = 10; h.inventory = { rawmeat: 2, wood: 2 }; w.globalInventory = { wood: 5 };
  for (const id of ['food', 'rawmeat', 'wood', 'nonsense', '__proto__', 'constructor', undefined, 7, null, {}]) assert.equal(eat(w, h, id), false, String(id));
  assert.equal(said(w, 'mustCook').length, 1); assert.deepEqual(h.inventory, { rawmeat: 2, wood: 2 });
  h.inventory.food = 1; h.dead = true; assert.equal(eat(w, h, 'food'), false);
});

// the same food in belt, own things and stash; what is left in each after a bite from `zone`
const biteFrom = (zone, { belt = 2, own = 2, stash = 2 } = {}) => {
  const w = make(), h = player(w, { hunger: 10 });
  if (belt) addToBelt(h, 'food', belt, getItem('food'));
  if (own) h.inventory.food = own;
  if (stash) w.globalInventory.food = stash;
  w.handleEat(h, { id: 'food', zone });
  return { left: [h.belt.find((s) => s?.id === 'food')?.qty || 0, h.inventory.food || 0, w.globalInventory.food || 0], ate: h.hunger > 10, w, h };
};
test('Eat takes the piece from the grid whose button was pressed', () => {
  assert.deepEqual(biteFrom('global').left, [2, 2, 1]);
  assert.deepEqual(biteFrom('player').left, [2, 1, 2]);
  const last = biteFrom('player', { own: 1 }), shared = biteFrom('global', { stash: 1 });
  assert.equal('food' in last.h.inventory, false); assert.equal('food' in shared.w.globalInventory, false);
});
test('nothing left in that grid: nothing is eaten, whatever lies elsewhere', () => {
  for (const [zone, has, left] of [['global', { stash: 0 }, [2, 2, 0]], ['player', { own: 0 }, [2, 0, 2]]]) {
    const r = biteFrom(zone, has);
    assert.deepEqual(r.left, left, zone); assert.equal(r.ate, false); assert.equal(eat(r.w, r.h, 'food', zone), false);
  }
});
test('no zone, or one that does not exist: belt, own things, stash', () => {
  for (const zone of [undefined, null, 'belt', 'crew', '__proto__', 7, {}, ['global']]) {
    assert.deepEqual(biteFrom(zone).left, [1, 2, 2], String(JSON.stringify(zone)));
    assert.deepEqual(biteFrom(zone, { belt: 0 }).left, [0, 1, 2]);
    assert.deepEqual(biteFrom(zone, { belt: 0, own: 0 }).left, [0, 0, 1]);
  }
});

test('weak: nothing heals by itself, medkits and food do', () => {
  const heals = (hunger, setup) => { const w = make(), h = player(w, { hp: 40, lastDamage: -99 }); setup(w, h); for (let i = 0; i < 60 * 15; i++) { h.hunger = hunger; w.tick(DT); } return h.hp > 40; };
  const inHouse = (w, h) => { const p = safe(w); Object.assign(h, { x: p.x, z: p.z }); }, cabinet = (w) => put(w, 'medcabinet');
  assert.deepEqual([heals(24, inHouse), heals(26, inHouse), heals(24, cabinet), heals(26, cabinet)], [false, true, false, true]);
  itemOf({ id: 'idea_jug', name: 'Jug', effect: 'jar', num: 2 }); itemOf({ id: 'idea_stool', name: 'Stool', effect: 'rest', num: 30 });
  for (const [hunger, up] of [[24, false], [26, true]]) {
    const w = make(), h = player(w, { hunger, hp: 40 }), b = put(w, 'rainbarrel', 21, 20, { water: 50 });
    w.handleUse(h, { structureId: b.id }); assert.equal(h.hp > 40, up, 'barrel'); assert.equal(b.water < 50, up);
    h.hp = 40; h.cups = { idea_jug: 2 }; equip(h, 'idea_jug'); w.handleConsume(h); assert.equal(h.hp > 40, up, 'jar'); assert.equal(h.cups.idea_jug < 2, up);
    h.hp = 40; equip(h, 'idea_stool'); w.handleConsume(h); assert.equal(h.hp > 40, up, 'stool');
    assert.equal(said(w, 'needFood').length, up ? 0 : 3);
    h.hp = 40; equip(h, 'medkit'); w.handleConsume(h); assert.ok(h.hp > 40, 'medkit');
    h.hp = 40; equip(h, 'meat'); w.handleConsume(h); assert.ok(h.hp > 40, 'meat');
  }
});
test('told once each time', () => {
  const w = make(), h = player(w, { hunger: 25.05 }); go(w, 3); assert.equal(said(w, 'weak').length, 1);
  h.hunger = 60; go(w, 1); h.hunger = 24; go(w, 2); assert.equal(said(w, 'weak').length, 2);
});
test('out of breath', () => {
  const speeds = (hunger, secs) => { const w = make(), h = player(w, {}, 20, 20), out = []; for (let i = 0; i < secs * 15; i++) { h.hunger = hunger; Object.assign(h, { x: 20, z: 20 }); w.handleInput(h, { move: { x: 1, z: 0 }, sprint: true, yaw: 0 }); w.tick(DT); out.push(+((h.x - 20) / DT).toFixed(1)); } return out; };
  const s = speeds(24, 14), at = (t) => s[Math.round(t * 15)];
  assert.deepEqual([at(1), at(3.7), at(4.4), at(8), at(11.6), at(12.5)], [5, 5, 2.5, 2.5, 2.5, 5]);
  assert.ok(speeds(26, 14).every((v) => v === 5));
});
test('starving', () => {
  const w = make(), h = player(w, { hunger: 0.01 });
  const t = go(w, 400, () => h.hp > 0);
  assert.ok(t > 290 && t < 310, `${t}`); assert.equal(h.diedOf, 'hunger'); assert.ok(w.deadHumans.includes(h));
  const b = player(w, { hunger: 0, hp: 8 }); go(w, 1); applyDamage(b, 50); go(w, 0.2); assert.ok(b.dead); assert.equal(b.diedOf, undefined);
});

test('a new body starts at 60, a new player at 100, and leaving fills nothing', () => {
  const w = make(), h = spawnFreshBody(w, 'c1'); assert.equal(h.hunger, HUNGER.NEW_BODY);
  assert.equal(rebindOnDeath(w, 'c1', h).hunger, 60);
  const crew = makeHuman(w, { x: 0, z: 0, faction: true }), two = rebindOnDeath(w, 'c1', [...w.humans.values()][0]); assert.equal(two, crew); assert.equal(crew.hunger, 60);
  const third = makeHuman(w, { x: 0, z: 0, faction: true }); assert.equal(claimBody(w, 'c9'), third); assert.equal(third.hunger, 60);
  const { profile } = claim('tok', 'Ann'); assert.equal(profile.hunger, 100);
  const a = joinWorld(w, 'c2', profile); assert.equal(a.hunger, 100);
  a.hunger = 12; saveBelt('tok', a.belt, a.inventory, a.hunger); leaveBody(a); assert.equal(a.hunger, undefined); assert.equal(a.controller, null);
  assert.equal(joinWorld(w, 'c3', claim('tok', 'Ann').profile).hunger, 12);
  delete profile.hunger; assert.equal(claim('tok', 'Ann').profile.hunger, 100, 'an account from before');
  saveBelt('tok', a.belt, a.inventory); assert.equal(profile.hunger, 100, 'a room without hunger changes nothing');
});

test('gardens make cans only while somebody plays', () => {
  const cans = (secs, more, who, garrison) => { const w = make(more), g = put(w, 'garden', 40, 40, { garrison }); who?.(w); go(w, secs); return [w.globalInventory.food || 0, g.crop || 0]; };
  const one = (w) => player(w, { god: true });
  assert.deepEqual(cans(405, {}, one), [2, CROP.STAGES - 1]); assert.equal(cans(405, {}, one, 'x')[0], 4);
  assert.deepEqual(cans(405, {}, null), [0, CROP.STAGES - 1]); assert.equal(cans(405, {}, (w) => player(w, { spectator: true }))[0], 0);
  assert.equal(cans(41, { hunger: false }, null)[0], 5);
});

test('the old cans go, once', () => {
  const load = (snap) => { const w = make(); w.applySnapshot(JSON.parse(JSON.stringify(snap))); return w; };
  const old = { ...make().snapshot(), globalInventory: { food: 1857198, wood: 500 } }; assert.equal(old.hunger, 1); delete old.hunger;
  const w = load(old); assert.deepEqual(w.globalInventory, { food: HUNGER.STASH_AT_FIRST, wood: 500 });
  assert.equal(load({ ...old, globalInventory: { food: 7 } }).globalInventory.food, 7);
  w.globalInventory.food = 500; assert.equal(load(w.snapshot()).globalInventory.food, 500);
  const plain = make({ hunger: false }); assert.equal('hunger' in plain.snapshot(), false); plain.applySnapshot(JSON.parse(JSON.stringify(old))); assert.equal(plain.globalInventory.food, 1857198);
});
test('the starting gear has no food, and the cheat for health fills the bar', () => {
  const w = make(), h = player(w, { hunger: 5, hp: 5 }); w.globalInventory.food = 3;
  grantDebugLoadout(w, h); assert.equal(w.globalInventory.food, 3); assert.equal(w.globalInventory.wood, 99);
  runCheat({ world: w }, h, 'heal'); assert.deepEqual([h.hp, h.hunger], [100, 100]);
});
// the Romero menu (#66): somebody in the room, with the word or without
const romero = (w, h, cheats = true) => { const c = { id: h.controller, humanId: h.id, cheats }, sent = []; return { c, sent, press: () => handleCheat({ world: w }, c, h, 'hunger', (...a) => sent.push(a[2])), state: () => cheatState({ world: w }, c) }; };
test('hunger switched off: full and it stays so, for whoever pressed it', () => {
  const w = make(), h = player(w, { hunger: 5 }), other = player(w, {}, 24), m = romero(w, h);
  assert.equal(m.state().hunger, true);
  m.press(); assert.equal(m.sent[0].cheats.hunger, false); assert.ok(m.sent[0].done);
  go(w, 30); assert.equal(h.hunger, 100); assert.equal(isWeak(w, h), false);
  assert.ok(other.hunger < 96, `${other.hunger}`);
  m.press(); assert.equal(m.state().hunger, true);
  go(w, 30); assert.ok(h.hunger > 94 && h.hunger < 96, `goes on from 100: ${h.hunger}`);
});
test('without hunger one can still be killed, and the switch is gone with the body', () => {
  const w = make(), h = player(w), m = romero(w, h);
  m.press(); applyDamage(h, 1e6); go(w, 0.1); assert.ok(h.dead);
  m.press(); assert.equal(m.sent.length, 1, 'the dead press nothing');
  const next = rebindOnDeath(w, h.controller, h); m.c.humanId = next.id; assert.equal(m.state().hunger, true);
  runCheat({ world: w }, next, 'hunger'); assert.equal(m.state().hunger, false);
  leaveBody(next, w); const again = claimBody(w, 'c9'); assert.equal(again, next); assert.equal(m.state().hunger, true);
  go(w, 5); assert.ok(again.hunger < HUNGER.NEW_BODY);
});
test('no switch without the word, nor where nobody gets hungry', () => {
  const w = make(), h = player(w, { hunger: 50 }), locked = romero(w, h, false);
  locked.press(); assert.equal(locked.sent.length, 0); assert.equal(h.hunger, 50); assert.equal(locked.state(), null);
  const s = make({ hunger: false }), p = player(s, { hunger: undefined }), m = romero(s, p);
  m.press(); assert.equal(m.sent.length, 0); assert.equal(p.hunger, undefined); assert.equal('hunger' in m.state(), false);
});
test('every town holds nine cans', () => {
  const cans = (type) => { const t = lootOf(type), sum = t.reduce((n, e) => n + e[3], 0); return 1.5 * t.filter((e) => e[0] === 'food').reduce((n, [, lo, hi, w]) => n + ((lo + hi) / 2) * (w / sum), 0); };
  for (let seed = 1; seed <= 10; seed++) { const w = new World(seed, { populate: false, water: false }); for (const c of w.cities) { const n = c.buildings.flatMap((b) => b.containers).reduce((s, q) => s + cans(q.type), 0); assert.ok(n >= 9, `seed ${seed}: ${n.toFixed(1)}`); } }
});
