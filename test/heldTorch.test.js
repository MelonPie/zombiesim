// The torch in the hand gives light (#29): the server says who holds one, the client puts a light there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../server/World.js';
import { makeHuman } from '../server/Survivor.js';
import { generateBattleWorld } from '../shared/worldgen.js';
import { PLAYER } from '../shared/constants.js';
import { carriedLight } from '../client/render/carried.js';

const make = () => new World(7, { populate: false, wanderers: false, migration: false, water: false, layout: generateBattleWorld(7) });
const player = (w, x = 20, z = 20) => { const h = makeHuman(w, { x, z, faction: true }); w.groundEntity(h); return Object.assign(h, { controller: 'c1' }); };
const equip = (h, id, n = 1) => { h.belt[0] = { id, qty: n }; h.equipped = 0; };

test('the state says who holds a torch, and only while they do', () => {
  const w = make(), h = player(w), entry = () => w.netState().players.find((p) => p.id === h.id);
  equip(h, 'torch', 1);
  assert.equal(entry().torch, 1);
  assert.equal(entry().weapon, 'fists');
  h.equipped = 1;
  assert.equal('torch' in entry(), false);
  h.equipped = -1;
  assert.equal('torch' in entry(), false);
  h.equipped = 0;
  w.handlePlaceTorch(h); // the last one
  assert.equal(h.belt[0], null, 'planted');
  assert.equal('torch' in entry(), false);
});

test('the light of a carried torch stays within the body, so that no wall swallows it', () => {
  for (let yaw = -4; yaw < 4; yaw += 0.3) for (const crouch of [0, 1]) {
    const p = carriedLight({ x: 5, y: 2, z: -3, yaw, crouch });
    assert.ok(Math.hypot(p.x - 5, p.z + 3) <= PLAYER.RADIUS - 0.05);
    assert.ok(p.y - 2 < (crouch ? PLAYER.CROUCH_HEIGHT : PLAYER.HEIGHT) - 0.15);
  }
  const p = carriedLight({ x: 0, y: 0, z: 0, yaw: 0 }); // looking along +z the right hand is at -x
  assert.ok(p.z > 0.2 && p.x < -0.1);
});
