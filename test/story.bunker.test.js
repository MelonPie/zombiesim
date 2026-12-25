// The bunker of "Quiet Hours" (#8): rock and shafts in drawn buildings, its map, what stands in
// it, the lift, and the flight through the caves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../server/World.js';
import { generateStoryWorld, SILO } from '../shared/worldgen.js';
import { STORIES } from '../shared/stories/index.js';
import { findHumanPath } from '../server/path.js';
import { ladderLinks } from '../server/floors.js';
import { computeBuildingVox, voxelMaterialAt, surfaceVyTerrain, V } from '../shared/voxel.js';

const DRY = { wanderers: false, migration: false, water: false, populate: false };

// ---- rock, hatches and ladders in a drawn building ----
// 12 x 12 m: a cave with a rim of rock, one concrete room in its corner, open through both floors.
function mine() {
  const terrain = { hill: { x: 0, z: 0, r: 300, h: 3, flat: 250 }, sea: false }, seed = 1;
  const low = Array.from({ length: 12 }, (_, j) => Array.from({ length: 12 }, (_, i) => {
    if (i < 1 || j < 1 || i > 10 || j > 10) return 'r';
    if (i < 5 && j < 5) return i === 4 || j === 4 ? (i === 2 ? '.' : '#') : '.';
    return 'c';
  }).join(''));
  const high = low.map((r) => r.replace(/[.c]/g, 'O'));
  const surface = surfaceVyTerrain(0, 0, seed, terrain);
  const b = {
    id: 'mine', cityId: 'm', name: 'Mine', street: '', pos: { x: 0, z: 0 }, size: { w: 12, d: 12 }, rot: 0, floors: 2, height: 7.5,
    buried: true, baseVy: surface - 18, doors: [], door: { lx: 0, lz: 6 }, safety: 'safe', levels: [{ k: 7, hatches: [] }], plan: [low, high], stairs: [],
    roofHatches: [{ x0: 2, x1: 4, z0: 2, z1: 4 }], ladders: [{ lx: 3.25, lz: 2.25, rot: 0, level: 0, out: true }], containers: [],
  };
  b.vox = computeBuildingVox(b, seed, terrain); b.baseY = b.vox.baseVy * V;
  const layout = { seed, mode: 'story', terrain, trees: false, cities: [{ id: 'm', name: 'm', center: { x: 0, z: 0 }, buildings: [b] }], buildings: { mine: b } };
  const w = new World(seed, { ...DRY, layout });
  const at = (x, z, k) => voxelMaterialAt(w.vctx, Math.floor(x / V), b.vox.baseVy + k, Math.floor(z / V));
  return { w, b, at, floor: (b.vox.baseVy + 1) * V, top: (b.vox.surfaceVy + 1) * V, sky: b.vox.surfaceVy - b.vox.baseVy };
}

test('rock where the plan has a cave, concrete where it has a room', () => {
  const { at } = mine();
  assert.equal(at(-0.5, 2.5, 0), 'rock', 'floor of the cave'); assert.equal(at(-0.5, 2.5, 14), 'rock', 'its ceiling');
  assert.equal(at(-5.75, 2.5, 2), 'rock', 'its wall');
  assert.equal(at(-3.5, -3.5, 0), 'concrete'); assert.equal(at(-3.5, -3.5, 14), 'concrete'); assert.equal(at(-1.25, -4.5, 2), 'concrete', 'wall of the room');
});

test('rock is uneven above the heads and nowhere below', () => {
  const { at } = mine();
  let hang = 0, side = 0;
  for (let x = -4.75; x < 5; x += V) for (let z = 0.25; z < 5; z += V) {
    for (let k = 1; k <= 5; k++) assert.equal(at(x, z, k), null, `${x},${z} row ${k}`);
    if (at(x, z, 13)) hang++; if (at(x, z, 8)) side++;
  }
  assert.ok(hang > 20 && side > 5, `${hang} hang from the ceiling, ${side} stand out of the walls`);
});

test('a hatch in the roof of a drawn building is open from its floor to the sky', () => {
  const { at, sky } = mine();
  for (const [x, z] of [[2.25, 2.25], [3.75, 3.75]]) for (let k = 1; k <= sky; k++) assert.equal(at(x, z, k), null, `row ${k}`);
  assert.ok(at(4.75, 4.25, sky), 'and closed beside it');
});

test('a ladder leads from the lower floor straight out, and both ways are found', () => {
  const { w, floor, top } = mine();
  const links = ladderLinks(w);
  assert.equal(links.length, 1); assert.ok(Math.abs(links[0].y1 - top) < 0.01, `${links[0].y1} for ${top}`);
  const cave = { x: -3.25, y: floor, z: 3.25 }, out = { x: 14.25, y: top, z: 3.25 };
  const up = findHumanPath(w, cave, out.x, out.z, out.y), down = findHumanPath(w, out, cave.x, cave.z, cave.y);
  assert.ok(up.done && up.path.some((p) => p.climb), 'up'); assert.ok(down.done && down.path.some((p) => p.climb), 'down');
});

// ---- the map ----
const story = STORIES[0];
const letter = (b, x, z, floor) => b.vox.plan[floor][Math.floor(z) + SILO.D / 2][Math.floor(x) + SILO.W / 2];

test('the bunker is what the map shows', () => {
  const b = generateStoryWorld(story.seed).buildings.silo;
  for (const [name, x, z, c] of [['lift hall', 0, -8, '.'], ['dining hall', -20, -15, '.'], ['cavern', -18, 18, 'c'], ['caves', 24, 13, 'c']]) {
    assert.equal(letter(b, x, z, 0), c, name); assert.equal(letter(b, x, z, 1), 'O', `${name} is open above`);
  }
  for (let x = 8; x < 16; x++) for (let z = 9; z < 17; z++) assert.equal(letter(b, x, z, 0) === 'c', z >= 11 && z < 15, `the way of the gates at ${x},${z}`);
  assert.equal(letter(b, 0, -23, 1), 'w', 'a window from the control room onto the lift hall');
});

test('nothing but trees stands on the surface over the bunker', () => {
  const layout = generateStoryWorld(story.seed), { SHAFT, W, D } = SILO;
  for (const b of Object.values(layout.buildings)) if (b.id !== 'silo') assert.ok(Math.abs(b.pos.x) - b.size.w / 2 >= W / 2 || Math.abs(b.pos.z) - b.size.d / 2 >= D / 2, `${b.id} over the edge`);
  const over = layout.trees.filter((t) => Math.abs(t.x) < W / 2 && Math.abs(t.z) < D / 2);
  assert.ok(over.length >= 10, `${over.length} trees`);
  for (const t of over) {
    assert.ok(!(t.x > -17 && t.x < 21 && t.z > -22 && t.z < -2), 'in the compound');
    assert.ok(Math.hypot(t.x - (SHAFT.x0 + SHAFT.x1) / 2, t.z - (SHAFT.z0 + SHAFT.z1) / 2) > 4, 'at the shaft');
  }
});

// ---- what stands in it ----
import { StoryRunner, freshState } from '../server/story/StoryRunner.js';
import { LAMPS, TORCHES, FURNITURE } from '../server/story/dressing.js';
import { isPowered } from '../shared/power.js';
import { bodyOpenAt } from '../server/combat.js';

const DT = 1 / 15;
const state = (ch, goal, more = {}) => ({ ...freshState(story), ch, goal, ...more });
function start(from = null) {
  const w = new World(story.seed, { ...DRY, layout: generateStoryWorld(story.seed) });
  const r = new StoryRunner(w, story, { state: from });
  r.spawnPlayer('c1', 'juna');
  const step = (secs, each = () => {}) => { for (let t = 0; t < secs; t += DT) { each(t); w.tick(DT); r.tick(DT); for (const h of w.deadHumans) w.humans.delete(h.id); w.events.length = 0; } };
  const put = (p, dx = 0) => Object.assign(r.player, { x: p.x + dx, y: p.y, z: p.z, vy: 0 });
  return { w, r, step, put };
}

test('with power every lamp is lit, without it none', () => {
  const { w, r } = start(), all = [...w.structures.values()], lights = all.filter((s) => s.type === 'lamp' || s.type === 'floodlight');
  assert.ok(lights.length > 20);
  assert.equal(lights.filter((s) => isPowered(all, s.x, s.z)).length, 0);
  r.effects([{ set: 'power' }]);
  assert.deepEqual(lights.filter((s) => !isPowered(w.structures.values(), s.x, s.z)).map((s) => s.id), []);
});

test('the caves of the dead are dark, the way through the first night is not', () => {
  for (const list of [LAMPS[0], TORCHES[0]]) assert.deepEqual(list.filter(([x, z]) => x > 16.5 && z > 2), []);
  for (const p of ['camp', 'table', 'engine', 'tooldesk', 'levers']) assert.ok(TORCHES[0].some(([x, z]) => Math.hypot(x - story.places[p].x, z - story.places[p].z) < 9), p);
});

test('furniture blocks, and nothing is cut off by it', () => {
  const { w, r } = start();
  for (const d of w.doors.values()) d.open = true;
  const camper = r.at('camp');
  assert.ok(w.isSolid(-23.5, 17.5, false, false, camper.y), 'the camper');
  const cells = FURNITURE.flatMap((f) => f.cells.map((c) => [f.look, f.floor, ...c]));
  for (const [id, p] of Object.entries(story.places)) for (const [look, floor, x, z] of cells) if (floor === p.floor) assert.ok(Math.hypot(x - p.x, z - p.z) >= 1, `${look} stands on ${id}`);
  const yard = r.at('yard'), dead = ['ramp', 'fieldedge', 'caves1', 'caves2', 'caves3', 'pen', 'cell'];
  for (const id of Object.keys(story.places)) {
    const p = r.at(id);
    if (!dead.includes(id)) assert.ok(findHumanPath(w, { kind: 'human', ...yard }, p.x, p.z, p.y).done, `the way to ${id}`);
  }
});

// Everywhere a body gets to from (x,z) at the height y, in steps of half a metre.
function flood(w, x, z, y, far = 60) {
  const seen = new Set([`${x},${z}`]), todo = [[x, z]];
  while (todo.length) {
    const [a, b] = todo.pop();
    for (const [dx, dz] of [[0.5, 0], [-0.5, 0], [0, 0.5], [0, -0.5]]) {
      const n = [a + dx, b + dz], k = `${n}`;
      if (seen.has(k) || Math.hypot(n[0] - x, n[1] - z) > far || !bodyOpenAt(w, a + dx / 2, b + dz / 2, false, y) || !bodyOpenAt(w, ...n, false, y)) continue;
      seen.add(k); todo.push(n);
    }
  }
  return [...seen].map((k) => k.split(',').map(Number));
}

test('the compound is closed', () => {
  const { w, r } = start(), all = flood(w, 0, -8, r.at('yard').y);
  assert.ok(all.length > 800, `${all.length}`);
  assert.deepEqual(all.filter(([x, z]) => x < -15 || x > 19 || z < -20 || z > -4), []);
});

// ---- the lift ----
import { LIFT } from '../server/story/lift.js';
import { applyDamage } from '../server/combat.js';
import { spawnZombie } from '../server/Zombie.js';
import { makeHuman } from '../server/Survivor.js';

// (without the others: the lift waits for whoever walks under it)
const withPower = () => { const s = start(state(1, 0, { flags: { power: true } })); for (const p of Object.values(s.r.people)) s.w.humans.delete(p.id); s.up = s.r.at('yard').y; s.floor = s.r.at('table').y; return s; };
const settle = (s, to) => { s.r.lift.jump(to); s.r.tick(DT); };

test('the lift carries whoever stands on it, down and up', () => {
  const s = withPower(), { r, step, up, floor } = s, h = r.player;
  settle(s, 'up'); Object.assign(h, { x: 0, y: up, z: -14 });
  for (const [to, end] of [['down', floor], ['up', up]]) {
    assert.equal(r.lift.call(to), null);
    step(LIFT.TIME + 1, () => assert.ok(Math.abs(h.y - r.lift.y) <= 0.4, `${h.y} on ${r.lift.y}`));
    assert.equal(r.lift.at, to); assert.ok(Math.abs(h.y - end) < 0.1, `${h.y}, not ${end}`);
  }
});

test('nobody falls into the shaft, whether the lift is down or half way', () => {
  for (const half of [false, true]) {
    const s = withPower(), { w, r, step, up } = s, h = r.player;
    settle(s, 'down');
    if (half) { r.lift.call('up'); step(LIFT.TIME / 4); }
    const other = makeHuman(w, { x: -3.75, z: -12.25, faction: true }); Object.assign(other, { y: up, order: { type: 'post', x: 4.25, y: up, z: -12.25 } });
    Object.assign(h, { x: -4, y: up, z: -14, input: { x: 1, z: 0 } });
    step(3, () => { assert.ok(h.y > up - 0.1, `player at ${h.x}: ${h.y}`); assert.ok(other.y > up - 0.1, `survivor at ${other.x}: ${other.y}`); });
    assert.ok(h.x > 3 && other.x > 2, `across: ${h.x} ${other.x}`);
  }
});

test('the dead walk across the shut lift as over any ground', () => {
  const s = withPower(), { w, r, step, up } = s;
  settle(s, 'down'); Object.assign(r.player, { x: 8, y: up, z: -14, god: true });
  for (const p of Object.values(r.people)) w.humans.delete(p.id); // or they shoot it
  const z = Object.assign(spawnZombie(w, null, -6, -14), { y: up, relentless: true });
  step(8, () => assert.ok(z.y > up - 0.1));
  assert.ok(z.x > 5, `${z.x}`);
});

test('the lift stops above somebody and goes on once they have left', () => {
  const s = withPower(), { r, step, floor } = s, h = r.player;
  settle(s, 'up'); Object.assign(h, { x: 0, y: floor, z: -14 });
  r.lift.call('down'); step(LIFT.TIME + 4, () => assert.ok(r.lift.y - floor >= 2.2 - 1e-6));
  assert.equal(r.lift.at, null); assert.equal(r.player.hp, h.maxHp);
  Object.assign(h, { x: 6 }); step(5);
  assert.equal(r.lift.at, 'down');
});

test('no power, no lift; and it is locked at the top in a siege', () => {
  const dark = start();
  assert.match(dark.r.lift.call('up'), /power/i);
  const { r } = start(state(3, 1, { flags: { power: true } }));
  assert.equal(r.goal.kind, 'hold'); assert.equal(r.lift.at, 'up');
  assert.match(r.lift.call('down'), /fence/); assert.equal(r.lift.at, 'up');
});

test('its buttons send it away or call it', () => {
  const s = withPower(), { r, put, step, up, floor } = s, press = () => r.handle(r.player, { action: 'use', id: 'lift' });
  settle(s, 'down');
  Object.assign(r.player, { x: 4.6, y: up, z: -14 }); press(); step(LIFT.TIME + 1); assert.equal(r.lift.at, 'up', 'called to the yard');
  press(); step(LIFT.TIME + 1); assert.equal(r.lift.at, 'down', 'sent off from there');
  Object.assign(r.player, { x: -2, y: floor, z: -16 }); press(); step(LIFT.TIME + 1);
  assert.equal(r.lift.at, 'up'); assert.ok(Math.abs(r.player.y - up) < 0.1, 'and from the platform it takes one along');
  put(r.at('table')); press(); assert.equal(r.lift.at, 'up', 'out of reach');
});

test('jumping off half way ends on the floor of the hall', () => {
  const s = withPower(), { w, r, step, up, floor } = s, h = r.player;
  settle(s, 'up'); Object.assign(h, { x: 2, y: up, z: -14 });
  r.lift.call('down'); step(LIFT.TIME * 0.6);
  h.input = { x: 1, z: 0 }; step(1.5); h.input = null; step(2);
  assert.ok(!h.dead && h.x > 3 && Math.abs(h.y - floor) < 0.1 && !w.isSolid(h.x, h.z, false, false, h.y), `${h.x} ${h.y}`);
});

test('nobody chooses the lift as a place to stand about', () => {
  const { r } = start(state(1, 0, { flags: { power: true } })), p = r.people.miriam;
  for (let i = 0; i < 400; i++) {
    Object.assign(p, { x: 3.6, y: r.lift.down, z: -14, rest: 0, away: 0, order: { type: 'post', x: 3.6, y: r.lift.down, z: -14 } });
    r._live(p, DT);
    assert.ok(!(p.order.x > -3 && p.order.x < 3 && p.order.z > -17 && p.order.z < -11), `${p.order.x},${p.order.z}`);
  }
});

test('coming back at any goal the lift is at rest and the player stands on something', () => {
  story.chapters.forEach((c, ch) => c.goals.forEach((g, goal) => {
    if (g.kind === 'carry' || g.if || g.gone) return;
    const { r, step } = start(state(ch, goal, { flags: { power: ch > 0 } }));
    r.player.god = true; const y = r.player.y;
    assert.ok(r.lift.at, `${c.id}/${g.id}`); step(0.4);
    assert.ok(Math.abs(r.player.y - y) < 0.6, `${c.id}/${g.id}: ${y} -> ${r.player.y}`);
  }));
});

test('the lid of the shaft holds, and no way leads through it', () => {
  const { w, r, step } = start(), top = r.at('shafttop'), foot = r.at('caves3');
  Object.assign(r.player, { x: 35, y: top.y, z: 21 }); step(1);
  assert.ok(Math.abs(r.player.y - top.y) < 0.1);
  assert.ok(!findHumanPath(w, { kind: 'human', ...foot }, top.x, top.z, top.y).done);
  Object.assign(r.player, { x: 35.25, y: foot.y, z: 20.9, input: { x: 0, z: -1 } }); step(8);
  assert.ok(r.player.y < top.y - 1.5 && r.player.y > foot.y + 5, `it cannot be pushed up from below: ${r.player.y}`);
  r.lock.cage = r.lock.outer = r.lock.inner = true; r.lock.apply(); step(0.1);
  assert.ok(findHumanPath(w, { kind: 'human', ...foot }, top.x, top.z, top.y).done, 'open');
  step(8); assert.ok(Math.abs(r.player.y - top.y) < 0.3, `${r.player.y}: climbed out`);
});

// ---- the flight ----
import { check } from '../shared/stories/index.js';

const LAST = { off: { power: true, decided: true, off: true, stopped: true }, loud: { power: true, decided: true, loud: true, stopped: true }, stay: { power: true, decided: true, stay: true, alltrials: true, subject: true } };
const quiet = story.chapters.findIndex((c) => c.id === 'quiet'), numberOf = (id) => story.chapters[quiet].goals.findIndex((g) => g.id === id);
// it waits for whoever walks under it, so not always 27 s
const arrived = ({ r, step }) => { for (let t = 0; t < 90 && r.lift.at !== 'down'; t++) step(1); };
const fleeing = (how) => start(state(quiet, numberOf('flee'), { flags: LAST[how] }));

test('a story whose flight starts or gathers nowhere is found out', () => {
  assert.deepEqual(check(story), []);
  const bad = structuredClone(story), g = bad.chapters[quiet].goals.find((x) => x.id === 'flee');
  g.from = 'nowhere'; g.do.push({ gather: 'nirvana' });
  assert.equal(check(bad).filter((l) => /nowhere|nirvana/.test(l)).length, 2);
});

test('the flight: eight on the lift, everything open, a way out', () => {
  for (const how of ['off', 'loud']) {
    const { w, r, step } = fleeing(how);
    assert.equal(r.goal.id, 'flee');
    const dead = [...w.zombies.values()], riders = dead.filter((z) => Math.abs(z.y - r.lift.up) < 0.1);
    assert.equal(riders.length, 8); assert.equal(dead.length, 13); assert.ok(dead.every((z) => !z.cave));
    assert.ok(r.lock.outer && r.lock.inner && r.lock.cage);
    const top = r.at('shafttop'), here = { kind: 'human', x: r.player.x, y: r.player.y, z: r.player.z };
    assert.ok(findHumanPath(w, here, top.x, top.z, top.y).done || findHumanPath(w, { kind: 'human', ...r.at('levers') }, top.x, top.z, top.y).done);
    assert.ok(![...w.structures.values()].some((s) => s.look === 'chainlink' && s.z === -20 && Math.abs(s.x) < 4), 'a hole in the fence');
    r.player.god = true; arrived({ r, step }); step(3);
    assert.equal(r.lift.at, 'down');
    assert.ok(riders.every((z) => !z.held && z.y < r.lift.up - 2), 'and off they go');
  }
});

test('nobody stops the lift in the flight', () => {
  const { r, step } = fleeing('off');
  Object.assign(r.player, { x: 4.6, y: r.lift.up, z: -14, god: true });
  r.handle(r.player, { action: 'use', id: 'lift' });
  assert.equal(r.lift.to, 'up'); assert.ok(r.lift.locked && r.message);
  arrived({ r, step }); assert.equal(r.lift.at, 'down', 'it comes by itself');
  r.handle(r.player, { action: 'use', id: 'lift' }); assert.equal(r.lift.to, 'down');
});

test('dying in the flight: it starts again, with as many of the dead as before', () => {
  const { w, r, step } = fleeing('off');
  step(20); applyDamage(r.player, 1e6); step(5);
  assert.equal(r.goal.id, 'flee'); assert.ok(!r.player.dead);
  assert.equal([...w.zombies.values()].length, 13); assert.ok(r.lock.outer && r.lock.cage && r.lift.at === 'up');
});

test('up the ladder: the goal is done, everybody is there and the shaft is shut behind them', () => {
  const { w, r, step } = fleeing('loud'), h = r.player, foot = r.at('caves3'), top = r.at('shafttop');
  for (const z of [...w.zombies.keys()]) w.zombies.delete(z);
  Object.assign(h, { x: 35.25, y: foot.y, z: 21, input: { x: 0, z: -1 } });
  for (let t = 0; t < 15 && r.goal?.id === 'flee'; t += 0.1) step(0.1);
  assert.equal(r.ending?.id, 'lighthouse');
  for (const p of Object.values(r.people)) assert.ok(Math.hypot(p.x - top.x, p.z - top.z) < 6 && Math.abs(p.y - top.y) < 0.3 && bodyOpenAt(w, p.x, p.z, false, p.y), `${p.cast} ${p.x} ${p.y} ${p.z}`);
  step(2); assert.ok(h.y > top.y - 0.1, 'not shut on the last one');
  h.input = null; assert.ok(!findHumanPath(w, { kind: 'human', ...foot }, top.x, top.z, top.y).done);
});

test('saves of the old map: they begin at a goal that fits their ending, and end in it', () => {
  for (const [how, goal, id, ending] of [['off', 3, 'flee', 'walkers'], ['loud', 3, 'flee', 'lighthouse'], ['stay', 6, 'listenagain', 'silence']]) {
    const { r, step, put } = start(state(quiet, goal, { flags: LAST[how] }));
    assert.equal(r.goal.id, id); r.player.god = true;
    for (let i = 0; i < 4 && r.goal; i++) {
      if (r.goal.sprint) { put(r.at('ramp')); step(0.2); }
      if (r.goal.kind === 'go') { const p = r.at(r.goal.to); Object.assign(r.player, { x: p.x, y: p.y, z: p.z }); step(0.2); } else r.complete();
    }
    assert.equal(r.ending?.id, ending);
  }
});

test('saves on the ridge or the road are at their end', () => {
  for (const [how, goal, ending] of [['off', 4, 'walkers'], ['loud', 5, 'lighthouse']]) {
    const { r } = start(state(quiet, goal, { flags: LAST[how] }));
    assert.equal(r.ending?.id, ending); assert.equal(r.view().ending.id, ending);
  }
});

test('whoever stays never opens the caves', () => {
  const { w, r } = start(state(quiet, numberOf('siege'), { flags: LAST.stay }));
  r.complete();
  assert.equal(r.goal.id, 'listenagain'); assert.ok(!r.flight && !r.lock.outer && !r.lock.cage);
  assert.ok([...w.zombies.values()].filter((z) => !z.held).every((z) => z.cave));
});

test('over the snow to the shaft is no way out: it goes through the caves, and the marker says so', () => {
  const { r, step, put } = fleeing('loud'), near = (id) => { const t = r.target(), p = r.at(id); return Math.hypot(t.x - p.x, t.z - p.z) < 0.1 && t.y === p.y; };
  r.player.god = true;
  put(r.at('yard')); step(0.1); assert.ok(near('hatch'));
  put(r.at('shafttop')); step(0.3);
  assert.equal(r.goal.id, 'flee'); assert.match(r.message.text, /caves/);
  put(r.at('table')); step(0.1); assert.ok(near('ramp'));
  put(r.at('ramp')); step(0.1); assert.ok(near('shafttop'));
  put(r.at('shafttop')); step(0.3); assert.equal(r.ending?.id, 'lighthouse');
});

// The compound is closed: whoever comes has to bite through it, and that must not cost a search of the whole wood.
import { findPath, pathStats } from '../server/path.js';
test('attackers find their way through the fence without searching everything around it', () => {
  const { w, r } = start(state(3, 1, { flags: { power: true } }));
  for (const from of ['east', 'north', 'south', 'west', 'road']) for (const to of ['yard', 'table']) {
    const p = r.at(from), t = r.at(to), before = pathStats.expansions;
    const path = findPath(w, { kind: 'zombie', x: p.x, y: p.y, z: p.z, relentless: true }, t.x, t.z, t.y), end = path.at(-1);
    assert.ok(Math.hypot(end.x - t.x, end.z - t.z) < 1 && Math.abs(end.y - t.y) < 1, `${from} to ${to}: ends at ${end.x},${end.y},${end.z}`);
    assert.ok(pathStats.expansions - before < 3200, `${from} to ${to}: ${pathStats.expansions - before} cells`);
  }
});

import { chaseMove } from '../server/path.js';
import { walkTo } from '../server/humanNav.js';
test('the dead and the living walk up the inner stairs step by step', () => {
  const { w, r } = start(), foot = r.at('ringeast'), top = r.at('hatch');
  for (const z of [...w.zombies.keys()]) w.zombies.delete(z);
  const z = Object.assign(spawnZombie(w, null, 11.5, -11), { y: foot.y }), h = makeHuman(w, { x: 9.5, z: -11.2, faction: true });
  Object.assign(h, { y: foot.y, order: { type: 'post', ...top } });
  const was = { z: z.y, h: h.y };
  for (let t = 0; t < 14; t += DT) {
    w.time += DT; w.pathBudget = 3; w.humanPathBudget = 1;
    chaseMove(w, z, top, DT); w.groundEntity(z);
    walkTo(w, h, top.x, top.z, 2.6, DT, 0.6, top.y); w.groundEntity(h);
    for (const [k, e] of [['z', z], ['h', h]]) { assert.ok(Math.abs(e.y - was[k]) < 0.8, `${k}: ${was[k]} -> ${e.y} at ${e.x.toFixed(1)},${e.z.toFixed(1)}`); was[k] = e.y; }
  }
  assert.ok(Math.abs(z.y - top.y) < 0.1 && Math.abs(h.y - top.y) < 0.1, `${z.y} ${h.y}`);
});
