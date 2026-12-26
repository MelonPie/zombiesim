import test from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../server/World.js';
import { generateBattleWorld } from '../shared/worldgen.js';
import { BUILD_RECIPES, CRAFT_RECIPES } from '../shared/recipes.js';
import { STRUCTURES } from '../shared/constants.js';
import { BARREL, help, cheaper } from '../shared/yard.js';
import { makeHuman, addToBelt, ammoCount } from '../server/Survivor.js';
import { getItem } from '../shared/items.js';
import { spawnZombie } from '../server/Zombie.js';

const make = (more = {}) => new World(7, { layout: generateBattleWorld(7), wanderers: false, migration: false, water: false, populate: false, ...more });
const player = (w, x = 20, z = 20) => { const h = makeHuman(w, { x, z, faction: true }); h.controller = 'c1'; w.groundEntity(h); return h; };
const build = (w, h, id, x, z) => { for (const [m, n] of Object.entries(BUILD_RECIPES[id].cost)) w.globalInventory[m] = (w.globalInventory[m] || 0) + n; const had = new Set(w.structures.keys()); w.handlePlace(h, { recipeId: id, x, z }); return [...w.structures.values()].find((s) => !had.has(s.id)); };
const go = (w, s) => { for (let i = 0; i < s * 15; i++) w.tick(1 / 15); };

test('every invention that was kept can be built, stands, and has a description', () => {
  const w = make(), h = player(w), kept = Object.entries(BUILD_RECIPES).filter(([, r]) => r.about && !r.bases);
  assert.equal(kept.length, 17);
  kept.forEach(([id, r], i) => {
    assert.ok(STRUCTURES[r.structure]?.health, id);
    assert.ok(build(w, h, id, 24 + (i % 4) * 3, 20 + Math.floor(i / 4) * 3), `${id} was not placed`);
  });
  assert.ok(w.netWorld().structures.length >= 16);
});

test('a rain barrel starts empty, fills slowly, and a drink heals', () => {
  const w = make(), h = player(w), b = build(w, h, 'rainbarrel', 21, 20);
  h.hp = 50; h.lastDamage = w.time + 1e6;
  w.handleUse(h, { structureId: b.id });
  assert.equal(h.hp, 50);
  assert.ok(w.events.some((e) => e.kind === 'barrelEmpty'));
  go(w, 95);
  assert.ok(b.water >= BARREL.CUP && b.water < 2 * BARREL.CUP, `${b.water}`);
  assert.equal(w.netWorld().structures.find((s) => s.id === b.id).fill, 1);
  w.handleUse(h, { structureId: b.id });
  assert.equal(h.hp, 60);
  assert.ok(b.water < BARREL.CUP);
  h.attackCd = 0; h.x = 30; b.water = 100;
  w.handleUse(h, { structureId: b.id });
  assert.equal(h.hp, 60, 'not from over there');
  b.water = 99.9; go(w, 5); assert.equal(b.water, BARREL.MAX);
});

test('help adds up over different things, not over two of the same, and has an end', () => {
  const s = (type, x = 0) => ({ type, x, z: 0 });
  assert.equal(help([s('compostbin'), s('compostbin')], 0, 0, 'grow'), 25);
  assert.equal(help([s('compostbin'), s('scarecrow'), s('rainbarrel')], 0, 0, 'grow'), 75);
  assert.equal(help([s('compostbin', 13)], 0, 0, 'grow'), 0);
  assert.deepEqual(cheaper({ wood: 8, metal: 1 }, 27), { wood: 6, metal: 1 });
  assert.deepEqual(cheaper({ wood: 8 }, 0), { wood: 8 });
});

test('a tool shed is a workbench and saves material', () => {
  const w = make(), h = player(w);
  build(w, h, 'toolshed', 21.5, 20);
  w.globalInventory = { metal: 6, plastic: 2 };
  w.handleCraft(h, { recipeId: 'pistol', count: 1, benchId: [...w.structures.keys()].at(-1) });
  w.handleHold(h, { what: 'bench', id: [...w.structures.keys()].at(-1) }); go(w, 41);
  assert.ok(h.belt.some((b) => b?.id === 'pistol'));
  assert.equal(w.globalInventory.metal, 1);
});

test('traps hurt zombies and wear out, people walk over them', () => {
  const w = make(), h = player(w, 30, 30), t = build(w, h, 'stakedtrench', 21, 20);
  const z = spawnZombie(w, null, t.x, t.z); z.god = true; w.groundEntity(z);
  for (let i = 0; i < 45; i++) { z.x = t.x; z.z = t.z; w.tick(1 / 15); }
  assert.ok(z.hp < 60 - 9 && z.hp > 40, `${z.hp}`);
  assert.ok(t.hp < 100);
  assert.ok(!w.isSolid(t.x, t.z));
});

test('the bell rings once for a zombie that comes, not for one standing about', () => {
  const w = make(), h = player(w, 60, 60); h.spectator = true;
  const b = build(w, h, 'bell', 21, 20), z = spawnZombie(w, null, b.x + 20, b.z);
  const rings = () => w.events.filter((e) => e.kind === 'alarm').length;
  go(w, 3); assert.equal(rings(), 0);
  h.spectator = false; h.x = 12; h.z = 20; z.relentless = true;
  go(w, 2); assert.equal(rings(), 1);
  assert.equal(w.events.find((e) => e.kind === 'alarm').from, 'east');
});

test('ammo crate and weapon rack hand out the shared stash, to players and crew', () => {
  const w = make(), h = player(w), crate = build(w, h, 'ammocrate', 21, 20), rack = build(w, h, 'weaponrack', 19, 20);
  w.globalInventory = { pistol: 2, bullet: 100 };
  const crew = makeHuman(w, { x: 23, z: 22, faction: true });
  go(w, 3);
  assert.ok(crew.belt.some((b) => b?.id === 'pistol') && ammoCount(crew, 'bullet') + (crew.mags.pistol || 0) === 30);
  w.handleUse(h, { structureId: rack.id }); h.attackCd = 0;
  w.handleUse(h, { structureId: crate.id });
  assert.ok(h.belt.some((b) => b?.id === 'pistol'));
  assert.equal(ammoCount(h, 'bullet') + (w.globalInventory.bullet || 0) + 30, 100, 'nothing lost or doubled');
  assert.equal(ammoCount(h, 'bullet'), 60);
});

test('cabinet and laundry line heal, slowly', () => {
  const w = make(), h = player(w); build(w, h, 'medcabinet', 21, 20);
  h.hp = 50; go(w, 10);
  assert.ok(h.hp > 51 && h.hp < 53, `${h.hp}`);
});

test('a hand cart is crafted like everything else', () => assert.ok(getItem(CRAFT_RECIPES.handcart.output.item)));

const { install, uninstall, installedDefs } = await import('../shared/inventions.js');
const { shapeIdea } = await import('../server/longsim/ideas.js');
const { FX } = await import('../shared/inventions.js');
const cost = { wood: 3 };
test('every kind of invention can be made in the normal game and does something', () => {
  const defs = Object.keys(FX).map((effect) => shapeIdea({ name: `Test ${effect}`, effect, amount: 1e9, cost }));
  install(defs);
  const w = make({ instantCraft: true }), h = player(w);
  assert.equal(installedDefs().length, defs.length);
  defs.filter((d) => d.kind === 'structure').forEach((d, i) => {
    const s = build(w, h, d.id, 24 + (i % 4) * 3, 20 + Math.floor(i / 4) * 3);
    assert.ok(s?.name === d.name, d.effect);
    if (!['trap', 'barrier'].includes(d.effect)) assert.ok(Object.keys(s.fx).length, d.effect);
  });
  go(w, 2);
  const shed = build(w, h, 'toolshed', 20, 22);
  for (const d of defs.filter((x) => x.kind === 'item')) {
    for (const [m, n] of Object.entries(CRAFT_RECIPES[d.id].cost)) w.globalInventory[m] = (w.globalInventory[m] || 0) + n;
    h.belt.fill(null);
    w.handleCraft(h, { recipeId: d.id, count: 1, benchId: shed.id });
    const at = h.belt.findIndex((b) => b?.id === d.id), def = getItem(d.id);
    assert.ok(at >= 0, d.effect);
    if (def.category === 'consumable') { h.equipped = at; h.hp = 50; h.attackCd = 0; h.cups = { [d.id]: 1 }; w.handleConsume(h); assert.ok(h.hp > 50, `${d.effect} heals`); }
  }
  JSON.stringify(w.netWorld());
  for (const d of defs) uninstall(d.id);
  assert.ok(!Object.keys(BUILD_RECIPES).some((k) => k.startsWith('idea_')));
});

test('a jar is filled at the barrel, drunk elsewhere, and stays', () => {
  const d = shapeIdea({ name: 'Glass Jar', effect: 'jar', amount: 2, cost }); install([d]);
  const w = make(), h = player(w), b = build(w, h, 'rainbarrel', 21, 20);
  addToBelt(h, d.id, 1, getItem(d.id)); h.equipped = 0; b.water = 50;
  w.handleUse(h, { structureId: b.id });
  assert.equal(h.cups[d.id], 2); assert.ok(b.water <= 30.1);
  h.x = 40; h.hp = 50; h.attackCd = 0; w.handleConsume(h); h.attackCd = 0; w.handleConsume(h); h.attackCd = 0;
  assert.equal(h.hp, 70);
  w.handleConsume(h);
  assert.equal(h.hp, 70); assert.ok(h.belt[0]?.id === d.id && w.events.some((e) => e.kind === 'flaskEmpty'));
  uninstall(d.id);
});
