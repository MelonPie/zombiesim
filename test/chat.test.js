import { oldTown } from './oldTown.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleChat, handleCheat, chatHello, cleanText, cheatState, buildsFree, CHAT } from '../server/chat.js';
import { World } from '../server/World.js';
import { makeHuman } from '../server/Survivor.js';
import { spawnZombie } from '../server/Zombie.js';
import { applyDamage } from '../server/combat.js';

function room() {
  const world = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  const r = { world, clients: new Map(), sent: [] };
  for (const id of ['a', 'b']) {
    const h = makeHuman(world, { x: 600, z: 600, faction: true });
    h.controller = id;
    r.clients.set(id, { id, humanId: h.id, username: id.toUpperCase() });
  }
  r.tell = (c, type, payload) => r.sent.push({ to: c.id, type, ...payload });
  r.say = (id, text, now) => { r.sent.length = 0; handleChat(r, r.clients.get(id), text, r.tell, now); return r.sent; };
  r.body = (id) => world.humans.get(r.clients.get(id).humanId);
  r.cheat = (id, action) => { r.sent.length = 0; handleCheat(r, r.clients.get(id), r.body(id), action, r.tell); return r.sent; };
  return r;
}

test('a line reaches everyone in the room, and whoever joins later', () => {
  const r = room();
  const out = r.say('a', '  hello   there ');
  assert.deepEqual(out.map((m) => m.to), ['a', 'b']);
  assert.deepEqual(out[1].lines, [{ name: 'A', text: 'hello there' }]);
  assert.deepEqual(chatHello(r), { full: true, lines: [{ name: 'A', text: 'hello there' }], cheats: null });
  for (let i = 0; i < 100; i++) r.say('b', `n${i}`, i * 1e5);
  assert.equal(chatHello(r).lines.length, CHAT.HISTORY);
});

test('junk, control characters and floods do not get through', () => {
  const r = room();
  for (const bad of [undefined, null, 5, {}, '', '   ', '\u0000\n\u202e']) assert.equal(r.say('a', bad).length, 0);
  assert.equal(cleanText('a\nb\u202ec'), 'a b c');
  assert.equal([...cleanText('🧟'.repeat(500))].length, CHAT.MAX_LENGTH);
  let through = 0;
  for (let i = 0; i < 30; i++) if (r.say('a', 'spam', 1000 + i).some((m) => m.lines)) through++;
  assert.equal(through, CHAT.BURST);
  assert.ok(r.say('b', 'me too', 1000).some((m) => m.lines), 'only the flooder is stopped');
  assert.ok(r.say('a', 'sorry', 60000).some((m) => m.lines), 'and not for long');
});

test('"romero" unlocks the menu for the one who typed it, and is told to nobody', () => {
  const r = room();
  assert.equal(r.cheat('a', 'god').length, 0, 'locked');
  assert.ok(!r.body('a').god);
  r.say('a', 'who is romero?');
  assert.equal(cheatState(r, r.clients.get('a')), null, 'only the word alone counts');
  const out = r.say('a', ' Romero ');
  assert.deepEqual(out.map((m) => m.to), ['a']);
  assert.deepEqual(out[0].cheats, { god: false, fly: false, map: false, free: false });
  assert.ok(!r.chat.some((l) => /^romero$/i.test(l.text)));
  assert.equal(r.cheat('b', 'god').length, 0, 'still locked for the others');
});

test('what the menu does', () => {
  const r = room(), w = r.world;
  r.say('a', 'romero');
  const h = r.body('a');
  h.hp = 5;
  r.cheat('a', 'heal');
  assert.equal(h.hp, h.maxHp);

  assert.deepEqual(r.cheat('a', 'god')[0].cheats, { god: true, fly: false, map: false, free: false });
  applyDamage(h, 1e6);
  assert.equal(h.hp, h.maxHp);
  assert.deepEqual(r.cheat('a', 'god')[0].cheats, { god: false, fly: false, map: false, free: false });
  applyDamage(h, 10);
  assert.equal(h.hp, h.maxHp - 10);

  const near = spawnZombie(w, null, 605, 600), far = spawnZombie(w, null, 900, 600);
  r.cheat('a', 'clear');
  assert.ok(near.hp <= 0 && far.hp > 0);
  w.tick(1 / 15);
  assert.ok(!w.zombies.has(near.id) && w.zombies.has(far.id));

  for (const [action, lo, hi] of [['day', 0.3, 0.5], ['night', 0.9, 1]]) {
    w.events.length = 0;
    r.cheat('a', action);
    assert.ok(w.dayPhase() > lo && w.dayPhase() < hi, action);
    assert.ok(w.events.some((e) => e.kind === 'dayPhase'), 'everyone turns their clock');
  }
  r.cheat('a', 'gear');
  assert.ok(h.belt.some((s) => s?.id === 'rifle'));
  assert.equal(r.cheat('a', 'constructor').length, 0);
});

test('the whole map is a switch of the connection: with the word only, for oneself only, through a new body and without one', () => {
  const r = room(), a = r.clients.get('a'), b = r.clients.get('b');
  assert.equal(r.cheat('a', 'map').length, 0, 'locked');
  r.say('a', 'romero'); r.say('b', 'romero');
  assert.equal(cheatState(r, a).map, false, 'pressing it while locked did nothing');
  const out = r.cheat('a', 'map');
  assert.deepEqual(out.map((m) => m.to), ['a']);
  assert.equal(out[0].cheats.map, true); assert.ok(out[0].done);
  assert.equal(cheatState(r, b).map, false);
  const next = makeHuman(r.world, { x: 610, z: 600, faction: true });
  a.humanId = next.id;
  assert.equal(cheatState(r, a).map, true, 'a new body');
  r.world.humans.delete(next.id);
  assert.equal(r.cheat('a', 'map')[0].cheats.map, false, 'no body at all');
  assert.equal(r.cheat('a', 'map')[0].cheats.map, true);
});

test('free building takes nothing, for the one who switched it on', () => {
  const r = room(), w = r.world, a = r.clients.get('a'), b = r.clients.get('b');
  assert.equal(r.cheat('a', 'free').length, 0, 'locked'); assert.ok(!buildsFree(r, a));
  r.say('a', 'romero');
  assert.equal(r.cheat('a', 'free')[0].cheats.free, true);
  assert.ok(buildsFree(r, a)); assert.ok(!buildsFree(r, b));
  const h = r.body('a'); h.inventory = { wood: 3 }; w.globalInventory = {};
  const n = w.structures.size, place = (c, dx, recipeId = 'wall') => w.handlePlace(r.body(c), { recipeId, x: 600 + dx, z: 604, rot: 0 }, { free: buildsFree(r, r.clients.get(c)) });
  place('b', 6); assert.equal(w.structures.size, n, 'the other one pays'); assert.ok(w.events.some((e) => e.kind === 'cantAfford'));
  place('a', 0); assert.equal(w.structures.size, n + 1); assert.deepEqual(h.inventory, { wood: 3 });
  place('a', 0); assert.equal(w.structures.size, n + 1, 'not twice in one place');
  const next = makeHuman(w, { x: 610, z: 600, faction: true }); a.humanId = next.id;
  assert.equal(cheatState(r, a).free, true, 'a new body');
  a.humanId = null; assert.equal(cheatState(r, a).free, true, 'also without a body');
  assert.equal(r.cheat('a', 'free')[0].cheats.free, false);
  assert.ok(!buildsFree(r, a));
});

test('the story has no free building', () => {
  const r = room(); r.say('a', 'romero'); r.world.story = {};
  assert.equal(r.cheat('a', 'free').length, 0);
  assert.ok(!('free' in cheatState(r, r.clients.get('a')))); assert.ok(!buildsFree(r, r.clients.get('a')));
});
