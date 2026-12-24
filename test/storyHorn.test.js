// The horn at the cave gates: what the server says about it, and what the real StoryUI makes of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { speaker, story as page } from './storySpeaker.js';
import { World } from '../server/World.js';
import { StoryRunner, freshState } from '../server/story/StoryRunner.js';
import { LOCK } from '../server/story/lock.js';
import { STORIES } from '../shared/stories/index.js';
import { generateStoryWorld } from '../shared/worldgen.js';

const HORN = { x: 3.8, y: -8, z: 10.3 };
const story = () => { const s = page(HORN); s.ui.view = { horn: HORN }; return s; };
// the loudest moment within some seconds, picture by picture
const peak = (s, secs) => { let m = 0; for (let t = 0; t < secs; t += 0.05) m = Math.max(m, s.frame(0.05)); return m; };
const quiet = (s) => { s.ui.view = {}; peak(s, 6); };

test('the server tells of the horn wherever one stands, until it is silenced or runs out', () => {
  const st = STORIES[0], w = new World(st.seed, { waves: false, layout: generateStoryWorld(st.seed) });
  const r = new StoryRunner(w, st, { state: { ...freshState(st), ch: 2, goal: 1 }, onSave() {} });
  r.spawnPlayer('c1', 'juna'); r.player.god = true;
  const levers = r.at('levers'), pull = () => { Object.assign(r.player, levers); r.handle(r.player, { action: 'lock', what: 'horn' }); };
  assert.ok(!r.view().horn);
  pull();
  Object.assign(r.player, r.at('camp'));
  assert.equal(r.view().lock, null, 'away from the levers');
  const { horn } = r.view();
  assert.ok(Math.hypot(horn.x - levers.x, horn.y - levers.y, horn.z - levers.z) < 0.2);
  pull(); assert.ok(!r.view().horn, 'silenced');
  pull(); assert.ok(r.view().horn);
  w.time += LOCK.HORN_TIME + 0.1; assert.ok(!r.view().horn, 'run out');
});

test('it is silent until somebody pulls the lever, then it sounds at once', () => {
  const s = page(HORN);
  assert.equal(peak(s, 3), 0); assert.equal(speaker.running, 0);
  s.ui.view = { horn: HORN };
  assert.ok(peak(s, 0.5) > 0);
  quiet(s);
});

test('one long blast after the other for as long as it is on', () => {
  const s = story(), on = [];
  for (let t = 0; t < LOCK.HORN_TIME; t += 0.05) on.push(s.frame(0.05) > 0);
  const starts = on.filter((x, i) => x && !on[i - 1]).length, share = on.filter(Boolean).length / on.length;
  assert.ok(starts >= 5 && starts <= 12, `${starts} blasts`);
  assert.ok(share > 0.5 && share < 0.9, `sounding ${share} of the time`);
  quiet(s);
});

test('silenced in the middle of a blast it stops, and nothing is left running', () => {
  const s = story(); assert.ok(peak(s, 1) > 0);
  s.ui.view = {}; s.frame(); s.frame(0.5);
  assert.equal(s.frame(), 0); assert.equal(speaker.running, 0);
  assert.equal(peak(s, 10), 0);
});

test('pulled again right away it sounds right away', () => {
  const s = story(); peak(s, 1);
  s.ui.view = {}; s.frame(); s.ui.view = { horn: HORN };
  assert.ok(peak(s, 0.5) > 0);
  quiet(s);
});

test('it gets quieter further away, but is still heard across the cavern and one floor up', () => {
  const s = story(); peak(s, 1); // all within one blast
  const heard = [0, 5, 12, 25].map((d) => s.at(d));
  for (let i = 1; i < heard.length; i++) assert.ok(heard[i] < heard[i - 1], `${heard}`);
  assert.ok(heard[2] > heard[0] * 0.4, 'a few steps back'); assert.ok(heard[3] > 0);
  const above = s.at(0, 3.5); assert.ok(above > 0 && above < heard[0]);
  assert.equal(s.at(200), 0);
  quiet(s);
});

test('it steps back while somebody speaks', () => {
  const s = story(); peak(s, 1);
  const alone = s.frame(); s.ui.voices.lines.now = {};
  const under = s.frame(); assert.ok(under > 0 && under < alone);
  quiet(s);
});

test('it stops with the ending, without a body, and when no picture is drawn any more', () => {
  const s = story(); assert.ok(peak(s, 1) > 0);
  s.ui.view = { horn: HORN, ending: {} }; s.frame(); assert.equal(peak(s, 3) && s.frame(), 0);
  s.ui.view = { horn: HORN }; assert.ok(peak(s, 1) > 0);
  s.me = null; s.frame(); s.frame(0.5); assert.equal(s.frame(), 0);
  s.me = { ...HORN }; assert.ok(peak(s, 1) > 0);
  assert.equal(speaker.loud(10), 0, 'another tab');
});
