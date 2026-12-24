// The torch in the hand gives light (#29): the server says who holds one, the client puts a light there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../server/World.js';
import { makeHuman } from '../server/Survivor.js';
import { generateBattleWorld } from '../shared/worldgen.js';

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
