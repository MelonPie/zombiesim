// The hum of the mended generator, in the real StoryUI.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { speaker, story as page } from './storySpeaker.js';

const ENGINE = { x: -21.25, y: 1, z: -2.75 }, loud = speaker.loud;
const story = () => { const s = page(ENGINE, { engine: () => s.engine }); s.engine = null; return s; };

test('the broken generator is silent, and nothing is even started for it', () => {
  const s = story();
  assert.equal(s.at(1), 0);
  assert.equal(speaker.running, 0);
});

test('mended it hums, and there is only ever one hum', () => {
  const s = story();
  s.at(1); s.engine = ENGINE;
  assert.ok(s.at(1) > 0);
  const n = speaker.running;
  assert.ok(n > 0);
  for (let i = 0; i < 50; i++) s.at(i % 20);
  assert.equal(speaker.running, n);
});

test('it gets louder the closer one comes, and is gone far away', () => {
  const s = story(); s.engine = ENGINE;
  const heard = [20, 14, 10, 6, 3, 1].map((d) => s.at(d));
  assert.equal(heard[0], 0);
  for (let i = 2; i < heard.length; i++) assert.ok(heard[i] > heard[i - 1], `${heard}`);
});

test('it is not heard on another floor, and does not break off on the stairs', () => {
  const s = story(); s.engine = ENGINE;
  assert.equal(s.at(0, 3.5), 0);
  const beside = s.at(3), step = s.at(3, 1.75);
  assert.ok(step > 0 && step < beside);
});

test('it steps back while somebody speaks', () => {
  const s = story(); s.engine = ENGINE;
  const alone = s.at(3);
  s.ui.voices.lines.now = {};
  const under = s.at(3);
  assert.ok(under > 0 && under < alone);
});

test('it stops with the ending, without a body, and when the generator is gone', () => {
  const s = story(); s.engine = ENGINE;
  assert.ok(s.at(1) > 0);
  s.ui.view = { ending: {} }; assert.equal(s.frame(), 0);
  s.ui.view = {}; assert.ok(s.frame() > 0);
  s.me = null; assert.equal(s.frame(), 0);
  assert.ok(s.at(1) > 0);
  s.engine = null; assert.equal(s.frame(), 0);
});

test('it falls silent by itself when no picture is drawn any more (another tab)', () => {
  const s = story(); s.engine = ENGINE;
  assert.ok(s.at(1) > 0);
  assert.ok(loud(0.5) > 0);
  assert.equal(loud(5), 0);
});
