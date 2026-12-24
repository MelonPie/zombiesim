// The trial desk is heard (#41): the real StoryUI and sounds on a worked-out loudspeaker.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { speaker, story as page } from './storySpeaker.js';
import { partsOf } from '../client/audio/sfx.js';

const DESK = { x: 32.75, y: 0, z: -14.75 };
const speakers = { left: { x: 37.25, y: 0, z: -21.75 }, right: { x: 37.25, y: 0, z: -13.75 }, back: { x: 41.25, y: 0, z: -17.75 } };
// somebody sitting at the desk, looking at the cell; `sent` is what went to the server
function desk(kind = 'threshold', more = {}, set = {}) {
  const s = page(DESK, { ear: () => ({ ...s.me, yaw: Math.atan2(4.5, -3) }) });
  s.ui.clock = () => speaker.now * 1000;
  s.sent = []; s.ui.net.send = (type, m) => s.sent.push(m);
  s.ui.view = { trial: { kind, rage: 0, log: [], solved: false, broke: false, speakers, ...more } };
  Object.assign(s.ui, { desk: true }, set);
  s.frame(3); // whatever the test before left behind
  return s;
}
const freqs = () => speaker.playing().filter((x) => x.frequency).map((x) => x.frequency.value);
const heard = (kind, more, set) => { const s = desk(kind, more, set); s.ui._play(); return s.frame(0.1); };
const sides = (id) => { heard('threshold', {}, { speaker: id }); return speaker.ears(); };
const silent = (s) => { s.frame(); s.frame(0.5); assert.equal(s.frame(), 0); assert.equal(speaker.running, 0); };

test('a low pitch gets overtones for small loudspeakers, and stays the strongest itself', () => {
  for (let p = 20; p <= 400; p += 10) {
    const parts = partsOf(p), sum = (l) => l.reduce((n, [, share]) => n + share, 0);
    assert.ok(Math.abs(sum(parts) - 1) < 1e-9, `${p}`);
    assert.equal(parts[0][0], p);
    for (const [, share] of parts.slice(1)) assert.ok(share < parts[0][1], `${p}`);
    if (p >= 160) assert.equal(parts.length, 1, `${p}`);
    if (p < 100) assert.ok(sum(parts.filter(([f]) => f >= 120)) >= 0.3, `${p}`);
  }
});

test('silent until Play, then the pitch that is set, and silent again afterwards', () => {
  const s = desk('threshold', {}, { pitch: 200 });
  assert.equal(s.frame(1), 0); assert.equal(speaker.running, 0);
  s.ui._play();
  assert.ok(s.frame(0.1) > 0); assert.deepEqual(freqs(), [200]);
  assert.equal(s.sent.length, 1); assert.equal(s.sent[0].pitch, 200);
  assert.ok(s.frame(1.5) > 0, 'about two seconds');
  s.frame(1.4); assert.equal(speaker.running, 0);
});

test('five steps of loudness', () => {
  const l = [1, 2, 3, 4, 5].map((loud) => heard('threshold', {}, { loud }));
  assert.ok(l[0] > 0);
  for (let i = 1; i < 5; i++) assert.ok(l[i] >= l[i - 1] * 1.3, `${l}`);
});

test('each speaker is on its side, the back one is quieter', () => {
  const [l, r, b] = ['left', 'right', 'back'].map(sides), sum = (e) => e[0] + e[1];
  assert.ok(l[0] > l[1] * 1.2, `${l}`); assert.ok(r[1] > r[0] * 1.2, `${r}`);
  assert.ok(sum(b) < sum(l) && sum(b) < sum(r));
});

test('the third trial always plays from the left', () => {
  heard('counter', {}, { speaker: 'right' });
  const [l, r] = speaker.ears(); assert.ok(l > r);
});

test('the second trial plays the pitch the server names; muffled is quieter', () => {
  const open = heard('silence', { pitch: 170 }, { pitch: 300 });
  assert.deepEqual(freqs(), [170]);
  const hush = heard('silence', { pitch: 170 }, { hush: true });
  assert.ok(hush > 0 && hush < open);
});

test('muffled pen and thumper are switches of the second trial and do not reach into the third', () => {
  const plain = heard('counter', {}, { pitch: 200 });
  assert.equal(heard('counter', {}, { pitch: 200, hush: true, thumper: true }), plain);
  assert.deepEqual(freqs(), [200]);
});

test('the thumper thuds four times and has no steady tone', () => {
  const s = desk('silence', { pitch: 170 }, { thumper: true }), before = speaker.sources.length, on = [];
  s.ui._play();
  for (let t = 0; t < 2.2; t += 0.05) on.push(s.frame(0.05) > 0);
  assert.equal(on.filter((x, i) => x && !on[i - 1]).length, 4);
  for (const x of speaker.sources.slice(before)) assert.ok(x.to - x.from <= 0.4);
});

test('pressed again and again there is one burst at a time', () => {
  for (const set of [{}, { thumper: true }]) {
    const s = desk('silence', { pitch: 100 }, set);
    s.ui._play(); s.frame(0.25); const one = speaker.running;
    if (!set.thumper) assert.ok(one > 0);
    s.frame(3);
    for (let i = 0; i < 10; i++) { s.ui._play(); s.frame(0.15); }
    s.frame(0.1); assert.equal(speaker.running, one);
    assert.equal(s.sent.length, 11);
    s.frame(3); assert.equal(speaker.running, 0);
  }
});

test('Enter on the focused button is one attempt, not two', () => {
  const s = desk('threshold', {}, { pitch: 200 });
  s.ui._play(); s.ui._play(); s.frame(0.05);
  assert.equal(s.sent.length, 1); assert.deepEqual(freqs(), [200]);
  s.frame(0.1); s.ui._play(); assert.equal(s.sent.length, 2);
});

test('on a machine that hardly draws, two presses are still two', () => {
  const s = desk(); s.ui._play(); speaker.now += 0.5; s.ui._play(); // no frame in between
  assert.equal(s.sent.length, 2);
});

test('in another tab, without pictures, it ends by itself', () => {
  const s = desk(); s.ui._play();
  assert.ok(speaker.loud(1) > 0); assert.equal(speaker.loud(5), 0);
});

test('nothing sounds once it is solved or broken out, but the attempt that solves it is heard to its end', () => {
  for (const over of ['solved', 'broke']) {
    assert.equal(heard('threshold', { [over]: true }), 0); assert.equal(speaker.running, 0);
    const s = desk(); s.ui._play(); s.frame(0.3);
    s.ui.view.trial[over] = true; assert.ok(s.frame(1) > 0, over);
  }
});

test('it stops on getting up, walking away and with the ending', () => {
  for (const end of [(ui) => ui._leaveDesk(), (ui) => { ui.view.trial = null; }, (ui) => { ui.view.ending = {}; }]) {
    for (const set of [{}, { thumper: true }]) {
      const s = desk('silence', { pitch: 100 }, set); s.ui._play(); assert.ok(s.frame(0.1) > 0);
      end(s.ui); silent(s);
      assert.equal(speaker.loud(1), 0, 'no thud afterwards');
    }
  }
});

test('it steps back while somebody speaks', () => {
  const s = desk(); s.ui._play();
  const alone = s.frame(0.1); s.ui.voices.lines.now = {};
  const under = s.frame(0.1); assert.ok(under > 0 && under < alone);
});

test('the lamp clicks and leaves the tone alone', () => {
  const s = desk('silence', { pitch: 170 }); s.ui._play();
  const tone = s.frame(0.1), n = speaker.sources.length;
  s.ui._lamp(true); assert.equal(s.ui.dark, true); assert.equal(speaker.sources.length, n + 1);
  assert.equal(s.frame(0.1), tone);
  s.ui._lamp(true); assert.equal(speaker.sources.length, n + 1, 'it is off already');
});
