// The switch "Fly" of the Romero menu (#65): server/fly.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { oldTown } from './oldTown.js';
import { generateSurvivorWorld } from '../shared/worldgen.js';
import { generateWorld } from '../shared/survival.js';
import { groundSupportY } from '../shared/voxel.js';
import { World } from '../server/World.js';
import { makeHuman } from '../server/Survivor.js';
import { spawnZombie } from '../server/Zombie.js';
import { leaveBody } from '../server/Player.js';
import { runCheat } from '../server/cheats.js';
import { cheatState, handleCheat } from '../server/chat.js';
import { FLY, roomAt } from '../server/fly.js';

register(`data:text/javascript,${encodeURIComponent(`export const resolve = (s, c, next) => next(s.startsWith('@shared/') ? '${new URL('../shared/', import.meta.url).href}' + s.slice(8) : s, c);`)}`);
const on = {}; globalThis.window = globalThis.document = { addEventListener: (k, f) => { (on[k] ||= []).push(f); } };
const { FpsControls } = await import('../client/controls/fpsControls.js');

const DT = 1 / 15, quiet = { wanderers: false, migration: false, populate: false };
const field = () => new World(7, { ...quiet, water: false, layout: generateSurvivorWorld(7) });
const town = () => { const w = new World(999, { ...quiet, layout: oldTown(999) }); w.zombies.clear(); return w; };
function player(w, x, z, y = groundSupportY(w.vctx, x, z)) {
  return Object.assign(makeHuman(w, { x, z, faction: true }), { controller: 'c', y, grounded: true, yaw: 0, pitch: 0 });
}
const fly = (w, h) => runCheat({ world: w }, h, 'fly');
// The keys as the browser sends them: ahead and right against the way one looks.
function keys(w, h, s, { ahead = 0, right = 0, yaw = 0, pitch = 0, ...msg } = {}) {
  const move = { x: ahead * Math.sin(yaw) - right * Math.cos(yaw), z: ahead * Math.cos(yaw) + right * Math.sin(yaw) };
  for (let i = 0; i < Math.round(s / DT); i++) { w.handleInput(h, { move, yaw, pitch, ...msg }); w.tick(DT); }
}
const near = (a, b, by, what) => assert.ok(Math.abs(a - b) <= by, `${what || ''} ${a} is not ${b} (+-${by})`);

test('one flies where one looks, five times as fast as on foot', () => {
  const w = field(), h = player(w, 0, 0), y = h.y;
  assert.equal(fly(w, h), 'You can fly.');
  keys(w, h, 1);
  near(h.y, y, 0.01, 'no key: it hangs still');
  keys(w, h, 1, { ahead: 1, pitch: 0.5 });
  near(h.z, 12.5 * Math.cos(0.5), 0.01); near(h.y - y, 12.5 * Math.sin(0.5), 0.01);
  const z = h.z, up = h.y;
  keys(w, h, 1, { ahead: -1, pitch: 0.5, sprint: true });
  near(z - h.z, 25 * Math.cos(0.5), 0.5, 'backwards, with Shift');
  assert.ok(h.y < up);
});

test('sideways stays level, Space goes up and C down without crouching', () => {
  const w = field(), h = player(w, 0, 0, 20);
  fly(w, h);
  keys(w, h, 1, { right: 1, pitch: 1 });
  near(h.x, -12.5, 0.01); near(h.y, 20, 0.01);
  keys(w, h, 1, { up: 1, jump: true });
  near(h.y, 32.5, 0.01);
  keys(w, h, 1, { crouch: 1 });
  near(h.y, 20, 0.01);
  assert.ok(!h.crouch);
});

test('it goes through walls and ground, but not out of the map', () => {
  const w = town(), b = Object.values(w.buildings)[0], h = player(w, b.pos.x, b.pos.z - 30, 3);
  fly(w, h);
  keys(w, h, 4.8, { ahead: 1 });
  near(h.z, b.pos.z + 30, 0.5, 'through a house');
  keys(w, h, 4, { crouch: 1, sprint: true });
  const low = h.y;
  assert.ok(low < groundSupportY(w.vctx, h.x, h.z) - 5 && low >= FLY.LOW, 'deep in the ground, above the bedrock');
  keys(w, h, 20, { up: 1, sprint: true });
  near(h.y, groundSupportY(w.vctx, h.x, h.z) + FLY.HIGH, 0.1, 'and up to the ceiling');
  const s = new World(3, { ...quiet, layout: generateWorld(3) }), p = player(s, 0, 0, 40);
  fly(s, p); s.zombies.clear();
  keys(s, p, 40, { ahead: 1, sprint: true });
  assert.ok(p.z > s.layout.bounds.z1 - 10 && p.z <= s.layout.bounds.z1, `at the edge: ${p.z}`);
});

test('switched off in the air one falls and takes no harm', () => {
  const w = field(), h = player(w, 0, 0, 50);
  fly(w, h);
  keys(w, h, 0.2);
  assert.equal(fly(w, h), 'You walk again.');
  keys(w, h, 6);
  assert.ok(h.grounded);
  near(h.y, groundSupportY(w.vctx, h.x, h.z), 0.02);
  assert.equal(h.hp, h.maxHp);
});

test('a fast fall ends on a roof and not under it', () => {
  const w = town(), b = Object.values(w.buildings)[0], h = player(w, b.pos.x, b.pos.z, 60), roof = w.surfaceY(h.x, h.z);
  assert.ok(roof > groundSupportY(w.vctx, h.x, h.z) + 2);
  for (const y of [45, 50.3, 55.7, 60]) { h.y = y; fly(w, h); fly(w, h); keys(w, h, 6); near(h.y, roof, 0.02, `from ${y}`); }
});

test('switched off inside a wall, a car, a tree or the ground one stands on free floor', () => {
  const w = town(), spots = [];
  for (const b of Object.values(w.buildings).slice(0, 6)) for (const up of [0.2, 1, 2.6]) {
    const x = (b.vox.gx0 + 0.5) / 2;
    for (const k of [0.2, 0.5, 0.8]) spots.push(['wall', x, (b.vox.gz0 + b.vox.nz * k) / 2, up]);
  }
  for (const c of [...w.solids.boxes.values()].filter((c) => c.kind === 'car').slice(0, 5)) spots.push(['car', c.x, c.z, 0.2]);
  for (const t of w.trees.slice(0, 5)) spots.push(['tree', t.x, t.z, 0.5]);
  for (const deep of [0.3, 2, 8]) spots.push(['ground', 600, 600, -deep]);
  for (const kind of ['wall', 'car', 'tree', 'ground']) assert.ok(spots.some((s) => s[0] === kind), `no ${kind} to try`);
  for (const [kind, x, z, up] of spots) {
    const h = player(w, x, z), y = h.y + up; h.y = y;
    fly(w, h); h.x = x; h.z = z; h.y = y;
    fly(w, h);
    keys(w, h, 3);
    const what = `${kind} at ${x}, ${z}, ${up}: now ${h.x}, ${h.y}, ${h.z}`;
    assert.ok(h.grounded && roomAt(w, h.x, h.y, h.z), what);
    assert.ok(Math.hypot(h.x - x, h.y - y, h.z - z) < 10, what);
    const at = [h.x, h.z];
    let far = 0;
    for (const yaw of [0, 1.57, 3.14, 4.71]) { Object.assign(h, { x: at[0], z: at[1] }); keys(w, h, 0.4, { ahead: 1, yaw }); far = Math.max(far, Math.hypot(h.x - at[0], h.z - at[1])); }
    assert.ok(far > 0.5, `cannot walk: ${what}`);
    w.humans.delete(h.id);
  }
});

test('falling onto a tree one ends beside it', () => {
  const w = town(), t = w.trees[0], h = player(w, t.x, t.z, 40);
  fly(w, h); fly(w, h); keys(w, h, 5);
  assert.ok(h.grounded && !w.treeAt(h.x, h.z));
});

test('the dead leave alone who flies, and are after them again on foot', () => {
  const w = field(), h = player(w, 0, 0), z = spawnZombie(w, null, 1, 0);
  w.groundEntity(z);
  fly(w, h); keys(w, h, 4);
  assert.equal(h.hp, h.maxHp); assert.ok(!z.target);
  fly(w, h); keys(w, h, 4);
  assert.ok(h.hp < h.maxHp);
});

test('those asleep in the houses stay asleep', () => {
  const w = new World(3, { ...quiet, populate: true, layout: generateWorld(3) });
  const z = [...w.zombies.values()].find((o) => o.buildingId), at = [z.x, z.z], h = player(w, z.x, z.z + 3, z.y + 3);
  fly(w, h); keys(w, h, 5);
  assert.deepEqual([z.x, z.z], at);
});

test('getting on ends what one was at', () => {
  const w = field(), h = player(w, 0, 0);
  h.reload = null; h.mantle = { any: 1 }; h.swim = true; h.crouch = true; w.searches.set(h.id, {});
  fly(w, h);
  assert.ok(!h.mantle && !h.swim && !h.crouch && !w.searches.has(h.id));
  w.handleSit(h, { structureId: 'x' });
  assert.ok(!h.seat);
});

test('only with the word, and gone with the body', () => {
  const w = field(), h = player(w, 0, 0), c = { id: 'a', humanId: h.id }, room = { world: w }, sent = [];
  handleCheat(room, c, h, 'fly', (...a) => sent.push(a));
  assert.ok(!h.fly && !sent.length, 'locked');
  c.cheats = true;
  handleCheat(room, c, h, 'fly', (...a) => sent.push(a));
  assert.deepEqual(cheatState(room, c), { god: false, fly: true, map: false, free: false });
  assert.equal(w.netState().players.find((p) => p.id === h.id).fly, 1);
  h.y = 30;
  leaveBody(h, w);
  assert.ok(!h.fly);
  near(h.y, groundSupportY(w.vctx, h.x, h.z), 0.02, 'whoever has it next stands on the ground');
  const d = player(w, 5, 5);
  fly(w, d); d.hp = 0; w.tick(DT);
  assert.ok(d.dead && !d.fly);
});

test('the eyes neither duck nor keep out of the ground while one flies', () => {
  const at = {}, camera = { position: { set: (x, y, z) => Object.assign(at, { x, y, z }), x: 0, y: 0, z: 0 }, lookAt() {} };
  const fps = new FpsControls({ addEventListener() {} }, camera);
  fps.roofOver = () => 0.5; fps.keepOut = () => 1;
  fps.keys.KeyC = true;
  fps.stance({ fly: 1 });
  fps.updateCamera({ x: 1, y: 0, z: 2 });
  assert.deepEqual(at, { x: 1, y: 1.7, z: 2 });
});
