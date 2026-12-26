// "Start the map over" in the Romero menu (#67): server/startOver.js with real worlds and saves in a folder of its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile, readdir, chmod } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { startOver, survivalWorld, busy } from '../server/startOver.js';
import { storeSnapshot, saveSnapshot } from '../server/persistence.js';
import { cheatState, chatHello } from '../server/chat.js';
import { World } from '../server/World.js';
import { S2C } from '../shared/protocol.js';
import { MAP_VERSION } from '../shared/survival.js';
import { joinWorld } from '../server/Player.js';

const read = async (p) => JSON.parse(await readFile(p, 'utf8'));
const TODAY = new Date().toISOString().slice(0, 10);

// A room of Survival with two players, Ann (who knows the word) and Bob.
async function game(f) {
  const dir = await mkdtemp(join(tmpdir(), 'zs-over-')), path = join(dir, 'world.json');
  const world = survivalWorld(7), room = { id: 'survival', persist: true, world, clients: new Map(), chat: [{ name: 'Bob', text: 'hi' }] };
  const accounts = new Map(), sent = [], welcomed = [], saved = [];
  for (const [id, name] of [['a', 'Ann'], ['b', 'Bob']]) {
    const profile = { username: name, belt: [{ id: 'pistol', qty: 1 }, ...new Array(7).fill(null)], inventory: { wood: id === 'a' ? 5 : 8 }, hunger: 60 };
    accounts.set(`tok-${id}`, profile);
    const h = joinWorld(world, id, profile);
    h.username = name;
    room.clients.set(id, { id, token: `tok-${id}`, humanId: h.id, username: name, cheats: id === 'a' });
  }
  const g = {
    dir, path, room, accounts, sent, welcomed, saved, old: world,
    c: (id) => room.clients.get(id), body: (id) => room.world.humans.get(room.clients.get(id).humanId),
    deps: {
      path,
      tell: (c, type, m) => sent.push({ to: c.id, type, ...m }),
      welcome: (c, body) => welcomed.push([c.id, body.id]),
      profileOf: (token) => accounts.get(token),
      saveBelt: (token, belt, inventory, hunger) => { saved.push(token); Object.assign(accounts.get(token), { belt, inventory, hunger }); },
    },
    go: (id, msg) => startOver(room, room.clients.get(id), msg, g.deps),
  };
  try { await f(g); } finally { await chmod(dir, 0o700); await rm(dir, { recursive: true, force: true }); }
}
const SAME = { map: 'same', word: 'RESET' }, OTHER = { map: 'other', word: 'RESET' };

test('the same map as new: the old world is put aside whole, players keep their things', () => game(async (g) => {
  const w = g.old;
  w.globalInventory.wood = 1234; w.destroyedTrees.add(w.trees[0].id);
  g.body('a').hunger = 41; g.body('a').inventory.stone = 3; g.body('a').god = true;
  g.body('a').mags = { pistol: 4 };
  assert.equal(await g.go('a', SAME), true);

  const now = g.room.world;
  assert.notEqual(now, w); assert.equal(now.seed, w.seed); assert.ok(now.born > 0, 'told apart by more than the seed');
  assert.deepEqual(now.globalInventory, survivalWorld(7).globalInventory, 'the stash of a new world');
  assert.equal(now.destroyedTrees.size, 0);
  assert.ok(now.dayPhase() > 0.2 && now.dayPhase() < 0.5, 'it is morning');

  const old = await read(join(g.dir, `world.${TODAY}.json`));
  assert.equal(old.globalInventory.wood, 1234); assert.equal(old.destroyedTrees.length, 1); assert.equal(old.map, MAP_VERSION);
  const saved = await read(g.path);
  assert.equal(saved.born, now.born); assert.ok(!saved.globalInventory.wood, 'the new one is saved at once');

  const a = g.body('a'), count = (id) => a.belt.reduce((n, s) => n + (s?.id === id ? s.qty : 0), a.inventory[id] || 0);
  assert.ok(a && a.controller === 'a' && a.username === 'Ann'); assert.ok(!w.humans.has(a.id));
  assert.ok(count('wood') >= 5 && count('stone') >= 3 && count('pistol') >= 1); assert.equal(a.hunger, 41);
  assert.ok(count('bullet') >= 4, 'the rounds that were in the gun');
  assert.ok(!a.god);
  assert.equal(g.accounts.get('tok-a').belt, a.belt, 'the account and the body share them, as after joining');
  assert.equal(g.body('b').inventory.wood >= 8, true);
  assert.deepEqual(g.welcomed, [['a', a.id], ['b', g.body('b').id]]);
  assert.ok(g.saved.includes('tok-b'));
  // everybody reads who it was, also after the page has loaded again
  assert.ok(chatHello(g.room).lines.at(-1).text.startsWith('Ann started the map over'));
  for (const id of ['a', 'b']) assert.ok(g.sent.some((m) => m.to === id && m.type === S2C.CHAT && m.lines));
  now.tick(1 / 15);
}));

test('another map: another seed, and a second reset of the day gets a name of its own', () => game(async (g) => {
  assert.equal(await g.go('a', OTHER), true);
  const first = g.room.world;
  assert.notEqual(first.seed, 7);
  assert.equal(await g.go('a', SAME), true);
  assert.equal(g.room.world.seed, first.seed); assert.ok(g.room.world.born > first.born);
  assert.deepEqual((await readdir(g.dir)).sort(), [`world.${TODAY}-2.json`, `world.${TODAY}.json`, 'world.json']);
  assert.equal((await read(join(g.dir, `world.${TODAY}.json`))).seed, 7);
  assert.equal((await read(join(g.dir, `world.${TODAY}-2.json`))).born, first.born);
}));

test('not without the menu, the word or a known map, and not outside Survival', () => game(async (g) => {
  assert.equal(await g.go('b', SAME), false); assert.equal(g.sent.length, 0, 'who does not know the menu hears nothing');
  for (const bad of [{ map: 'same' }, { map: 'same', word: 'reset' }, { map: 'same', word: ['RESET'] }, { map: 'toString', word: 'RESET' }, { word: 'RESET' }, {}]) assert.equal(await g.go('a', bad), false);
  assert.ok(g.sent.length && g.sent.every((m) => m.to === 'a' && m.failed));
  g.room.persist = false;
  assert.equal(await g.go('a', SAME), false);
  assert.equal(g.room.world, g.old); assert.deepEqual(await readdir(g.dir), []);
}));

test('a second one while the first is running is refused', () => game(async (g) => {
  const first = g.go('a', SAME);
  assert.ok(busy());
  assert.equal(await g.go('a', OTHER), false); assert.ok(g.sent.at(-1).failed);
  assert.equal(await first, true); assert.ok(!busy());
  assert.equal(g.room.world.seed, 7); assert.equal((await readdir(g.dir)).length, 2);
}));

test('when the old world cannot be put aside, nothing is started over', { skip: process.getuid?.() === 0 }, () => game(async (g) => {
  await writeFile(g.path, '{"map":2,"seed":1}');
  await chmod(g.dir, 0o500);
  const body = g.body('a'), e = console.error; console.error = () => {};
  try { assert.equal(await g.go('a', SAME), false); } finally { console.error = e; }
  assert.equal(g.room.world, g.old); assert.equal(g.body('a'), body); assert.equal(g.welcomed.length, 0);
  assert.equal(await readFile(g.path, 'utf8'), '{"map":2,"seed":1}');
  assert.ok(g.sent.at(-1).failed); assert.equal(g.room.chat.length, 1); assert.ok(!busy());
}));

test('a save that is being written is waited for, not taken for done', () => game(async (g) => {
  const slow = saveSnapshot({ snapshot: () => ({ seed: 'slow', fill: 'x'.repeat(2e7) }) }, g.path);
  await storeSnapshot({ snapshot: () => ({ seed: 'mine' }) }, g.path);
  assert.equal((await read(g.path)).seed, 'mine');
  await slow;
  assert.equal((await read(g.path)).seed, 'mine');
}));

test('the number of the world is saved and sent; one from before has none', () => {
  const w = survivalWorld(7, { born: 99 });
  assert.equal(w.netLayout().born, 99);
  const again = survivalWorld(7); assert.ok(!('born' in again.netLayout()));
  again.applySnapshot(JSON.parse(JSON.stringify(w.snapshot()))); assert.equal(again.netLayout().born, 99);
  assert.ok(w instanceof World);
});

test('the menu offers it in Survival only', () => game(async (g) => {
  assert.equal(cheatState(g.room, g.c('a')).startOver, true);
  g.room.persist = false;
  assert.ok(!('startOver' in cheatState(g.room, g.c('a'))));
}));
