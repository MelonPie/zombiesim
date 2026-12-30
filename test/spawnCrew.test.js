// "Spawn a survivor" of the Romero menu (#88): server/spawnCrew.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../server/World.js';
import { makeHuman } from '../server/Survivor.js';
import { spawnZombie } from '../server/Zombie.js';
import { runCheat } from '../server/cheats.js';
import { placeAhead, spawnCrew } from '../server/spawnCrew.js';
import { generateHordeWorld, generateSurvivorWorld } from '../shared/worldgen.js';
import { V, vkey, floorRows, groundSupportY } from '../shared/voxel.js';
import { PLAYER, WATER } from '../shared/constants.js';
import { houseWorld, clearAll } from './glassHelpers.js';

const quiet = { wanderers: false, migration: false, populate: false };
const player = (w, x, z, yaw = 0, more = {}) => Object.assign(makeHuman(w, { x, z, faction: true }), { controller: 'c', username: 'Ann', y: w.surfaceY(x, z), grounded: true, yaw }, more);
const apart = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const field = () => houseWorld(); // the house is at 0, 0; from 20 m on it is an open field

test('in front of the player, crew at once, with empty hands', () => {
  for (const yaw of [0, 1, 2.5, -2]) {
    const w = field(), h = player(w, 30, 30, yaw); w.dirty = false;
    const s = spawnCrew(w, h);
    assert.ok(s.faction && !s.wandering && !s.controller);
    assert.equal(s.hp, s.maxHp); assert.equal(s.maxHp, PLAYER.MAX_HEALTH);
    assert.ok(s.belt.every((b) => b === null)); assert.deepEqual(s.inventory, {});
    assert.equal(s.by, 'Ann'); assert.equal(s.order.type, 'follow'); assert.equal(s.order.leader, 'Ann');
    assert.ok(apart(s, h) >= 1 && apart(s, h) <= 4);
    assert.ok((s.x - h.x) * Math.sin(yaw) + (s.z - h.z) * Math.cos(yaw) > 0, 'in front');
    assert.ok(Math.abs(s.y - w.surfaceY(s.x, s.z)) < 0.05); assert.ok(w.dirty);
  }
  const w = field(), nameless = player(w, 30, 30, 0, { username: undefined }), s = spawnCrew(w, nameless);
  assert.ok(!('by' in s)); assert.equal(s.order.leader, nameless.id);
});

test('they come along', () => {
  const w = field(), h = player(w, 30, 30), s = spawnCrew(w, h);
  h.x = 42; h.y = w.surfaceY(42, 30);
  for (let i = 0; i < 150; i++) w.tick(1 / 15);
  assert.ok(apart(s, h) < 5, `${apart(s, h)} m away`);
});

test('pressed five times: nobody stands inside anybody', () => {
  const w = field(), h = player(w, 30, 30), z = spawnZombie(w, null, 30, 31.5); w.groundEntity(z);
  const all = [h, z];
  for (let i = 0; i < 5; i++) {
    const s = spawnCrew(w, h); assert.ok(s, `number ${i + 1}`);
    for (const o of all) assert.ok(apart(o, s) >= 0.7);
    all.push(s);
  }
});

// 0.6 m from every bit of the walls, at it: walls, door and windows
test('nobody comes out behind a wall, a shut door or a window, whole or empty', () => {
  for (const panes of [true, false]) {
    const w = houseWorld(); if (!panes) clearAll(w.vctx);
    assert.ok([...w.doors.values()].every((d) => !d.open));
    let n = 0; // (the floor is at 3.5 m)
    for (const [sx, sz] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) for (let t = -2.5; t <= 2.5; t += 0.25) for (const turn of [-0.6, 0, 0.6]) {
      const h = player(w, sx ? sx * 3.9 : t, sz ? sz * 2.9 : t, Math.atan2(sx, sz) + turn, { y: 3.5 }), at = placeAhead(w, h);
      w.humans.delete(h.id);
      if (!at) continue;
      n++;
      assert.ok(Math.abs(at.x) < 4.5 && Math.abs(at.z) < 3.5, `outside: from ${h.x}, ${h.z} to ${at.x}, ${at.z}`);
      assert.ok(!w.losBlocked(h.x, h.y + 1.2, h.z, at.x, at.y + 1.2, at.z));
    }
    assert.ok(n > 200, `${n}`);
  }
});

test('upstairs they stay upstairs', () => {
  const w = new World(5, { ...quiet, layout: generateHordeWorld(5), water: false }), fort = w.buildings[w.layout.fortress], y = (fort.vox.baseVy + floorRows(fort)[1] + 1) * V;
  let n = 0;
  for (let yaw = 0; yaw < 6; yaw += 0.5) {
    const h = player(w, 0.25, 0.25, yaw, { y }), s = spawnCrew(w, h);
    if (s) { n++; assert.ok(Math.abs(s.y - y) < 1); w.humans.delete(s.id); }
    w.humans.delete(h.id);
  }
  assert.ok(n > 6, `${n}`);
});

test('no place: in the middle of deep water, in shallow water, high up in the air', () => {
  for (const [rows, wet] of [[6, 6], [1, 1]]) {
    const w = new World(7, { ...quiet, water: false, layout: generateSurvivorWorld(7) }), top = Math.round(groundSupportY(w.vctx, 0, 0) / V) - 1;
    for (let gx = -14; gx < 14; gx++) for (let gz = -14; gz < 14; gz++) {
      const high = Math.round(groundSupportY(w.vctx, (gx + 0.5) * V, (gz + 0.5) * V) / V) - 1;
      for (let gy = Math.max(top, high); gy > top - rows; gy--) w.destroyed.add(vkey(gx, gy, gz));
      for (let i = 0; i < wet; i++) w.water.set(vkey(gx, top - rows + 1 + i, gz), WATER.MAX);
    }
    const h = player(w, 0, 0, 0, { y: groundSupportY(w.vctx, 0, 0) }), n = w.humans.size;
    assert.equal(spawnCrew(w, h), null, `${rows} rows`); assert.equal(w.humans.size, n);
  }
  const w = field(), h = player(w, 30, 30); h.y += 20;
  const n = w.humans.size;
  assert.equal(runCheat({ world: w }, h, 'survivor'), 'No room for a survivor here.'); assert.equal(w.humans.size, n);
});

test('the button: who it was, and nothing for the dead, spectators and the story', () => {
  const w = field(), h = player(w, 30, 30), n = w.humans.size;
  const said = runCheat({ world: w }, h, 'survivor'), s = [...w.humans.values()].at(-1);
  assert.equal(w.humans.size, n + 1); assert.equal(said, `${s.name} follows you.`);
  for (const no of [{ dead: true }, { hp: 0 }, { spectator: true }]) {
    const was = { dead: h.dead, hp: h.hp, spectator: h.spectator };
    assert.equal(runCheat({ world: w }, Object.assign(h, no), 'survivor'), null); Object.assign(h, was);
  }
  w.story = {}; assert.equal(runCheat({ world: w }, h, 'survivor'), null);
  assert.equal(w.humans.size, n + 1);
});
