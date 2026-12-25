// The air fan of the bunker is built into the west wall of its room, with a duct behind it that nobody
// gets into, and it is there for the whole story, as the water pumps are (#51, report stny1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { story as page } from './storySpeaker.js';
import { STORIES } from '../shared/stories/index.js';
import { generateStoryWorld } from '../shared/worldgen.js';
import { World } from '../server/World.js';
import { StoryRunner, freshState } from '../server/story/StoryRunner.js';
import { spawnZombie } from '../server/Zombie.js';
import { shotStopped, goalCell } from '../server/solids.js';
import { ceilingY, solidVoxel, cellOf } from '../shared/voxel.js';
import { walkTo } from '../server/humanNav.js';

const DT = 1 / 15, story = STORIES[0], WALL = -36, MID = 13; // the wall the fan is in, and its middle
function start(state = null) {
  const w = new World(story.seed, { wanderers: false, migration: false, water: false, populate: false, layout: generateStoryWorld(story.seed) }), saves = [];
  const r = new StoryRunner(w, story, { state, onSave: (s) => saves.push(structuredClone(s)) });
  r.spawnPlayer('c1', 'juna');
  return { w, r, saves };
}
const at = (chapter, goal, flags = {}, more = {}) => {
  const ch = story.chapters.findIndex((c) => c.id === chapter);
  return { ...freshState(story), ch, goal: story.chapters[ch].goals.findIndex((g) => g.id === goal), flags, ...more };
};
const seen = (r, id) => r.view().objects.find((o) => o.id === id);
const ON = { power: true, subject: true, delivered: true };

test('fan and pumps are there at every goal of the story, and solid', () => {
  let tried = 0;
  for (const c of story.chapters) for (const g of c.goals) {
    const { w, r } = start(at(c.id, g.id, { ...ON, decided: true, off: true }, { bag: { recorder: 1 } }));
    if (r.goal !== g) continue; // one of another ending: begun at the next that fits, or over
    r._solid(); tried++;
    for (const [id, look] of [['listenfans', 'fan'], ['listenpumps', 'pump']]) {
      assert.equal(seen(r, id)?.look, look, `${id} at ${c.id}/${g.id}`);
      assert.equal(seen(r, id).on, g.kind === 'find', `${id} to be used at ${c.id}/${g.id}`);
      assert.ok(w.solids.get(`story:${id}`), `${id} solid at ${c.id}/${g.id}`);
    }
    assert.equal(!!seen(r, 'listengenerator'), g.kind === 'find', 'the generator is only a place to listen at');
  }
  assert.ok(tried > 25, `${tried} goals`);
});

test('they stay after listening, and after a reload', () => {
  const { r, saves } = start(at('hum', 'listen', ON, { bag: { recorder: 1 } }));
  r.used('listenpumps'); assert.ok(seen(r, 'listenpumps'));
  r.used('listenfans'); assert.equal(r.goal.id, 'henning');
  for (const run of [r, start(saves.at(-1)).r]) for (const id of ['listenfans', 'listenpumps']) assert.equal(seen(run, id)?.on, false, id);
});

test('the recorder reaches the fan from the floor in front of it', () => {
  const { w, r } = start(at('hum', 'listen', ON, { bag: { recorder: 1 } })), fan = seen(r, 'listenfans');
  Object.assign(r.player, goalCell(w, fan.x, fan.z, fan.y), { y: fan.y });
  r.startUse('listenfans');
  assert.equal(r.using?.id, 'listenfans');
});

test('the fan fills its opening in the west wall, with a duct behind that bends up and is shut above', () => {
  const { w, r } = start(), y = r.at('fanside').y, solid = (x, up, z) => { const c = cellOf(x, y + up, z); return !!solidVoxel(w.vctx, c.gx, c.gy, c.gz); };
  const b = w.solids.get('story:listenfans');
  assert.ok(Math.abs(b.x + b.hd - WALL) < 0.01 && Math.abs(b.z - MID) < 0.01, 'flush with the wall');
  assert.ok(Math.abs(b.hw - 1) < 0.01 && Math.abs(Math.sin(b.rot) - 1) < 1e-9, 'across the opening, facing the room');
  assert.ok(Math.abs(b.y + b.h - ceilingY(w.vctx, WALL + 0.5, MID, 9, y)) < 0.01, 'up to the ceiling');
  for (const up of [0.25, 1.25, 2.75]) {
    for (const z of [11.75, 14.25]) for (const x of [-38.75, -37.25, -36.25]) assert.ok(solid(x, up, z), `wall beside it at ${x},${up},${z}`);
    for (const z of [12.25, 13.75]) { for (const x of [-38.75, -37.25, -36.25]) assert.ok(!solid(x, up, z), `duct at ${x},${up},${z}`); assert.ok(solid(-39.25, up, z), 'its end'); }
  }
  assert.ok(!solid(-38.5, 4.5, MID) && solid(-37.5, 4.5, MID), 'up at the far end only');
  let top = 3; while (!solid(-38.5, top, MID) && top < 40) top += 0.5;
  assert.ok(top < 8, `shut above, not ${top} m high`);
});

test('no body gets into the duct from any spot in front of the fan', () => {
  const { w, r } = start(), y = r.at('fanside').y, inside = [];
  for (let z = 12.05; z <= 13.96; z += 0.1) for (const how of [{}, { sprint: true }, { sprint: true, jump: true }, { crouch: true }]) for (const slant of [0, 0.6, -0.6]) {
    const h = Object.assign(r.player, { x: WALL + 0.9, z, y, vy: 0, grounded: true, leapt: false, crouch: !!how.crouch, sprint: !!how.sprint, stamina: 100, yaw: Math.atan2(-1, slant), mantle: null, input: { x: -1, z: slant } });
    for (let t = 0; t < 1.5; t += DT) { h.jump = !!how.jump; w.applyControlledInput(h, DT); if (h.x < WALL) { inside.push(`player ${z.toFixed(2)} ${JSON.stringify(how)}`); break; } }
  }
  assert.deepEqual(inside, []);
});

test('a crowd of the dead and people sent into the duct stay in the room', () => {
  const { w, r } = start(), y = r.at('fanside').y, henning = r.people.henning;
  Object.assign(r.player, { x: 0, z: -8, y: r.at('hallbelow').y });
  const dead = [12.3, 12.7, 13, 13.3, 13.7].flatMap((z) => [0.6, 1.2, 1.8].map((d) => Object.assign(spawnZombie(w, null, WALL + d, z), { y })));
  for (let t = 0; t < 12; t += DT) {
    for (const z of dead) z.order = { x: -37.5, z: MID, hold: true };
    w.tick(DT); w.events.length = 0;
    for (const z of dead) assert.ok(z.x > WALL - 0.3, `one of the dead at ${z.x.toFixed(2)},${z.z.toFixed(2)}`);
  }
  for (const z of dead) w.zombies.delete(z.id);
  Object.assign(henning, { x: WALL + 1, z: MID, y, nav: null });
  for (let t = 0; t < 10; t += DT) { walkTo(w, henning, -37.5, MID, 2, DT, 0.3, y); w.groundEntity(henning); assert.ok(henning.x > WALL - 0.3, `Henning at ${henning.x}`); }
});

test('no shot goes through, at any height', () => {
  const { w, r } = start(), y = r.at('fanside').y;
  for (let z = 12.1; z < 14; z += 0.2) for (let up = 0.1; up < 3; up += 0.2) assert.ok(shotStopped(w, { x: -34, y: y + up, z }, { x: -38, y: y + up, z }), `${z},${up}`);
});

test('the blades turn with power, until the switch is thrown to stop them', () => {
  const turns = (r) => seen(r, 'listenfans').turns;
  assert.equal(turns(start().r), false, 'the first night');
  const night = start(at('night', 'fit', {}, { bag: { belt: 1 } })).r;
  night.used('deadengine'); assert.equal(turns(night), true, 'mended');
  for (const end of ['off', 'loud', 'stay']) {
    const { r, saves } = start(at('quiet', 'switch', { ...ON, decided: true, [end]: true }));
    assert.equal(turns(r), true, `${end}: decided, not done`);
    r.used('fanswitch');
    assert.equal(turns(r), end !== 'off', end);
    assert.equal(turns(start(saves.at(-1)).r), end !== 'off', `${end}, after a reload`);
  }
  assert.equal(turns(start(at('quiet', 'flee', { ...ON, decided: true, off: true })).r), false, 'a save from before the flag');
});

test('on the page they run up, turn, and run down to a stop', () => {
  const s = page({ x: 0, y: 0, z: 0 }), fan = (turns) => { s.ui._things({ objects: [{ id: 'listenfans', look: 'fan', x: -36.25, y: 0, z: 13, rot: Math.PI / 2, turns }], placed: [] }); return s.ui.props.get('listenfans'); };
  const g = fan(false), rotor = g.userData.rotor, moved = (secs) => { const a = rotor.rotation.z; for (let t = 0; t < secs; t += 0.05) s.frame(0.05); return Math.abs(rotor.rotation.z - a); };
  assert.equal(g.rotation.y, Math.PI / 2);
  assert.equal(moved(1), 0);
  fan(true); moved(5); assert.ok(moved(1) > 2, 'turning');
  fan(false); assert.ok(moved(0.2) > 0, 'not at once'); moved(15); assert.equal(moved(1), 0, 'stopped');
});
