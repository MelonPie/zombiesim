// All players in bed skip the night (server/night.js, #27), in Survival only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../server/World.js';
import { makeHuman } from '../server/Survivor.js';
import { leaveBody } from '../server/Player.js';
import { spawnZombie } from '../server/Zombie.js';
import { fixture } from '../server/furnish.js';
import { isNight, turnClock } from '../server/night.js';
import { DAYCYCLE } from '../shared/constants.js';
import { generateSurvivorWorld } from '../shared/worldgen.js';

const DT = 1 / 15;
const quiet = { wanderers: false, migration: false, water: false, populate: false, nights: true, hunger: true };
const house = (more = {}, phase = 0.9) => { const L = generateSurvivorWorld(7, 't', true); Object.values(L.buildings)[0].containers = []; const w = new World(7, { ...quiet, ...more, layout: L }); turnClock(w, phase); w.events.length = 0; return w; };
const bed = (w, k = 0) => { fixture(w, 'bed', k * 2.2 - 2.2, 0, { id: `b${k}` }); return w.structures.get(`b${k}`); };
const player = (w, k = 0, more = {}) => { const h = makeHuman(w, { name: `P${k}`, x: k * 2.2 - 1.1, z: 0, faction: true, hp: 100 }); w.groundEntity(h); return Object.assign(h, { controller: `c${k}`, yaw: 0, hunger: 80 }, more); };
const lie = (w, h, s) => { w.handleSit(h, { structureId: s.id }); assert.ok(h.seat, `${h.name} lies`); };
// all events of so many seconds, by kind
const run = (w, s) => { const out = []; for (let t = 0; t < s; t += DT) { w.tick(DT); out.push(...w.events); w.events.length = 0; } return (kind) => out.filter((e) => e.kind === kind); };
const morning = (w) => Math.abs(w.dayPhase() - DAYCYCLE.START) < 0.01;

test('night is before sunrise and after sunset', () => {
  for (const [p, dark] of [[0.1, true], [0.24, true], [0.3, false], [0.5, false], [0.74, false], [0.8, true]]) assert.equal(isNight(house({}, p)), dark, `${p}`);
});
test('alone in bed: morning after five seconds', () => {
  const w = house(), h = player(w);
  lie(w, h, bed(w));
  const first = run(w, 4.5);
  assert.ok(isNight(w));
  assert.deepEqual(first('sleepIn').map((e) => e.in), [5]);
  w.dirty = false;
  const then = run(w, 1);
  assert.ok(morning(w), `${w.dayPhase()}`);
  assert.equal(then('dayPhase').length, 1);
  assert.equal(then('dayPhase')[0].phase, DAYCYCLE.START);
  assert.ok(w.dirty && h.seat, 'saved, and still in bed');
  assert.equal(run(w, 8)('dayPhase').length, 0, 'once');
});
test('two of three are not enough, and everybody hears of it once', () => {
  const w = house(), [a, b, c] = [0, 1, 2].map((k) => player(w, k)), beds = [0, 1, 2].map((k) => bed(w, k));
  lie(w, a, beds[0]); lie(w, b, beds[1]);
  const heard = run(w, 20)('inBed');
  assert.deepEqual(heard.map((e) => [e.n, e.of, e.target]), [[2, 3, undefined]]);
  assert.ok(isNight(w));
  lie(w, c, beds[2]);
  run(w, 5.5);
  assert.ok(morning(w));
});
test('when the last one who is up leaves, the others need not wait for them', () => {
  const w = house(), a = player(w, 0), b = player(w, 1);
  lie(w, a, bed(w)); run(w, 6);
  assert.ok(isNight(w));
  leaveBody(b); run(w, 5.5);
  assert.ok(morning(w));
});
test('by day a bed skips nothing', () => {
  const w = house({}, 0.5);
  lie(w, player(w), bed(w));
  const e = run(w, 10);
  assert.ok(Math.abs(w.dayPhase() - 0.5) < 0.01);
  for (const kind of ['sleepIn', 'inBed', 'dayPhase', 'sleepOff']) assert.equal(e(kind).length, 0, kind);
});
test('a blow breaks it off, and back in bed it takes the full time again', () => {
  const w = house(), h = player(w), s = bed(w);
  lie(w, h, s); run(w, 3);
  h.hp -= 5; h.lastDamage = w.time;
  assert.equal(run(w, 1)('sleepOff').length, 1);
  assert.ok(!h.seat && isNight(w));
  lie(w, h, s); run(w, 4.5);
  assert.ok(isNight(w));
  run(w, 1);
  assert.ok(morning(w));
});
test('spectators, the dead, crew and bodies left behind do not count', () => {
  for (const more of [{ spectator: true }, { dead: true, hp: 0 }, { controller: null }]) {
    const w = house(), a = player(w, 0); player(w, 1, more);
    lie(w, a, bed(w)); run(w, 5.5);
    assert.ok(morning(w), JSON.stringify(more));
  }
  const w = house(), crew = player(w, 0, { controller: null }); // nobody is connected
  crew.frozen = true;
  assert.equal(run(w, 8)('dayPhase').length, 0);
  assert.ok(isNight(w));
});
test('only the clock jumps', () => {
  const w = house(), h = player(w), z = spawnZombie(w, null, 60, 60);
  fixture(w, 'garden', 20, 20, { id: 'g' });
  lie(w, h, bed(w));
  const look = () => [h.hunger, ...['hp', 'maxHp', 'growth', 'timer', 'crop', 'prod', 'cd'].map((k) => w.structures.get('g')[k] ?? 0), z.x, z.z, w.time], diff = (a, b) => b.map((v, i) => +(v - a[i]).toFixed(6));
  let a = look(), b, usual = null;
  for (let i = 0; i < 100 && !morning(w); i++) { w.tick(DT); w.events.length = 0; b = look(); if (!morning(w)) usual = diff(a, b); else assert.deepEqual(diff(a, b), usual); a = b; }
  assert.ok(morning(w));
});
test('not in the other modes', () => {
  const w = house({ nights: false });
  lie(w, player(w), bed(w));
  const e = run(w, 10);
  assert.ok(isNight(w) && !e('sleepIn').length && !e('inBed').length);
});
test('the picture is black when the morning comes, and light again after it', async () => {
  const { sleepDark } = await import('../client/ui/sleep.js'), el = { style: {} };
  sleepDark(5, el);
  assert.deepEqual([el.style.opacity, el.style.transition], [1, 'opacity 1.5s linear 3.5s']);
  sleepDark(null, el);
  assert.deepEqual([el.style.opacity, el.style.transition], [0, 'opacity 1.5s linear 0s']);
  sleepDark(null, null); // the pages of story and horde
});
