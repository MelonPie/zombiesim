// The hum of the mended generator: the real StoryUI and sounds, on a loudspeaker that only notes
// how loud each sound is meant to be.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

const shared = new URL('../shared/', import.meta.url).href;
register(`data:text/javascript,${encodeURIComponent(`export const resolve = (s, c, next) => s.endsWith('/publicUrl.js')
  ? { url: 'data:text/javascript,export const publicUrl = (p) => p;', shortCircuit: true }
  : next(s.startsWith('@shared/') ? '${shared}' + s.slice(8) : s, c);`)}`);

const classList = { add() {}, remove() {}, toggle() {}, contains: () => false };
const node = () => ({ style: {}, classList, append() {}, appendChild: (e) => e, replaceChildren() {}, addEventListener() {} });
globalThis.document = { createElement: node, createTextNode: (t) => t, getElementById: (id) => (id === 'uiroot' ? node() : null) };
globalThis.requestAnimationFrame = () => {};
globalThis.localStorage = { getItem: () => null, setItem() {} };
globalThis.fetch = async () => ({ ok: false });

// ---- the loudspeaker ---- a volume is the list of what it was told: [value, when]
const speaker = { now: 0, state: 'running', running: 0, volumes: [] };
class Param {
  constructor() { this.value = 0; this.plan = []; }
  cancelScheduledValues(t) { this.plan = this.plan.filter((p) => p[1] < t); }
  setTargetAtTime(v, t) { this.plan.push([v, t]); }
  at(t) { return this.plan.filter((p) => p[1] <= t).at(-1)?.[0] ?? this.value; }
}
globalThis.window = { AudioContext: class {
  constructor() { this.state = 'running'; this.destination = {}; }
  get currentTime() { return speaker.now; }
  createOscillator() { return { frequency: new Param(), detune: new Param(), connect: (x) => x, start() { speaker.running++; }, stop() { speaker.running--; } }; }
  createBiquadFilter() { return { frequency: new Param(), Q: new Param(), connect: (x) => x }; }
  createGain() { const gain = new Param(); speaker.volumes.push(gain); return { gain, connect: (x) => x }; }
} };
// what comes out: the volume that was told something last
const loud = (after = 0) => Math.max(0, ...speaker.volumes.filter((g) => g.plan.length).map((g) => g.at(speaker.now + after)));

const { StoryUI } = await import('../client/story/ui.js');
const ENGINE = { x: -21.25, y: 1, z: -2.75 };
const scene = { children: [], add(...o) { scene.children.push(...o); return scene; }, remove() {} };
function story() {
  const s = { me: { ...ENGINE }, engine: null };
  s.ui = new StoryUI({ send() {} }, scene, null, { grab() {}, release() {}, setDay() {}, me: () => s.me, engine: () => s.engine });
  s.ui.view = {};
  s.frame = () => { speaker.now += 0.016; s.ui._frame(speaker.now * 1000); return loud(); };
  s.at = (away, up = 0) => { s.me = { x: ENGINE.x + away, y: ENGINE.y + up, z: ENGINE.z }; return s.frame(); };
  return s;
}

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
