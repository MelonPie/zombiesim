// Dropping things onto squares of one's own inventory (#80), through the message of the browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../server/World.js';
import { generateBattleWorld } from '../shared/worldgen.js';
import { makeHuman } from '../server/Survivor.js';
import { giveGear } from '../server/survivorGear.js';
import { squaresOf, aimSquare } from '../server/squares.js';

const make = () => new World(7, { layout: generateBattleWorld(7), wanderers: false, migration: false, water: false, populate: false, bases: true });
let ids = 0;
const place = (w, type, more = {}) => { const s = { id: `t${ids++}`, type, x: 20, z: 20, rot: 0, hp: 100, buildingId: null, ...more }; w.structures.set(s.id, s); return s; };
const setUp = (inventory = { cloth: 1, wood: 5 }) => {
  const w = make(), h = makeHuman(w, { x: 20, z: 20, faction: true });
  h.controller = 'c1'; h.inventory = inventory; w.groundEntity(h);
  return { w, h, move: (from, to, qty) => w.handleBeltMove(h, { from, to, qty }) };
};
const BAD = [-1, 1.5, '3', 1e9, undefined];

test('within the own grid: to an empty square, and two swap', () => {
  const { h, move } = setUp(), before = { ...h.inventory };
  move({ zone: 'player', id: 'wood' }, { zone: 'player', index: 39 });
  assert.equal(squaresOf(h)[39], 'wood'); assert.equal(squaresOf(h)[1], null);
  move({ zone: 'player', id: 'wood' }, { zone: 'player', index: 0 });
  assert.equal(squaresOf(h)[0], 'wood'); assert.equal(squaresOf(h)[39], 'cloth');
  for (const index of BAD) move({ zone: 'player', id: 'wood' }, { zone: 'player', index });
  move({ zone: 'player', id: 'nails' }, { zone: 'player', index: 5 }); move({ zone: 'player' }, { zone: 'player', index: 0 });
  assert.equal(squaresOf(h)[0], 'wood'); assert.equal(squaresOf(h).filter(Boolean).length, 2);
  assert.deepEqual(h.inventory, before);
});

test('from the belt onto a square', () => {
  const { h, move } = setUp(); h.belt[0] = { id: 'bat', qty: 1 }; h.belt[1] = { id: 'knife', qty: 1 };
  move({ zone: 'belt', index: 0 }, { zone: 'player', index: 20 });
  assert.equal(squaresOf(h)[20], 'bat'); assert.equal(h.belt[0], null);
  move({ zone: 'belt', index: 1 }, { zone: 'player', index: 20 }); // taken: the first free one
  assert.deepEqual(squaresOf(h).slice(0, 3), ['cloth', 'wood', 'knife']); assert.equal(squaresOf(h)[20], 'bat');
});

test('a bad square never costs the item', () => {
  for (const index of BAD) {
    const { h, move } = setUp(); h.belt[0] = { id: 'bat', qty: 1 };
    move({ zone: 'belt', index: 0 }, { zone: 'player', index });
    assert.equal(h.inventory.bat, 1); assert.equal(squaresOf(h)[2], 'bat');
  }
});

test('from a chest onto a square; what one has joins its own', () => {
  const { w, h, move } = setUp(); place(w, 'base', { name: 'Base 1' });
  const chest = place(w, 'chest', { items: [['nails', 4], ['wood', 3]] });
  move({ zone: 'global', id: 'nails' }, { zone: 'player', index: 20 });
  assert.equal(squaresOf(h)[20], 'nails'); assert.equal(h.inventory.nails, 4);
  move({ zone: 'global', id: 'wood' }, { zone: 'player', index: 30 });
  assert.equal(squaresOf(h)[1], 'wood'); assert.equal(squaresOf(h)[30], null); assert.equal(h.inventory.wood, 8);
  move({ zone: 'global', id: 'glass' }, { zone: 'player', index: 25 }); // not there
  assert.equal(squaresOf(h)[25], null);
  chest.items = Array.from({ length: 24 }, () => ['stone', 99]); // full: it stays with the player, on its square
  move({ zone: 'player', id: 'nails' }, { zone: 'global', index: 0 });
  assert.equal(h.inventory.nails, 4); assert.equal(squaresOf(h)[20], 'nails');
});

test('from the bag of a survivor', () => {
  const { w, h, move } = setUp(), crew = makeHuman(w, { x: 21, z: 20, faction: true }); w.groundEntity(crew);
  giveGear(crew, 'bat', 1); giveGear(crew, 'knife', 1); w.crewViewers.set(h.id, crew.id);
  move({ zone: 'crew', id: 'bat' }, { zone: 'player', index: 20 }); assert.equal(squaresOf(h)[20], 'bat');
  move({ zone: 'crew', id: 'knife' }, { zone: 'player' }); assert.equal(squaresOf(h)[2], 'knife'); assert.equal(h.inventory.knife, 1);
});

test('a square kept for something that does not arrive is free again', () => {
  const { h } = setUp(); aimSquare(h, 'bat', 20);
  assert.ok(!squaresOf(h).includes('bat'));
});
