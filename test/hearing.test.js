// How loud and from which side the sounds of the world are heard, and that each has a reach.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { speaker } from './storySpeaker.js';

globalThis.fetch = async () => ({ ok: true, json: async () => new Proxy({}, { get: (_, k) => (k === 'then' ? undefined : true) }) });
const { hear, worldSound, WORLD_SOUNDS } = await import('../client/audio/hearing.js');
const { sfx } = await import('../client/audio/sfx.js');

const ear = (yaw = 0) => ({ x: 0, y: 0, z: 0, yaw }); // yaw 0 looks to +z, its right hand is -x
const near = (a, b, why) => assert.ok(Math.abs(a - b) < 1e-9, `${why || ''} ${a} is not ${b}`);

test('full volume within 3 m, then quieter and quieter, nothing from the reach on', () => {
  for (const d of [0, 1, 3]) near(hear({ x: 0, y: 0, z: d }, ear(), 40).volume, 1);
  let last = 1, step = Infinity;
  for (let d = 8; d < 40; d += 5) {
    const v = hear({ x: 0, y: 0, z: d }, ear(), 40).volume;
    assert.ok(v < last && last - v < step, `at ${d} m`); // falls quickly at first, then gently
    step = last - v; last = v;
  }
  assert.equal(hear({ x: 0, y: 0, z: 40 }, ear(), 40), null);
  assert.equal(hear({ x: 90, y: 0, z: 40 }, ear(), 40), null);
});

test('height counts where the place has one', () => {
  assert.equal(hear({ x: 0, y: 30, z: 0 }, ear(), 20), null);
  near(hear({ x: 0, z: 2 }, { ...ear(), y: 30 }, 20).volume, 1);
});

test('it comes from the side it is on, whichever way one looks', () => {
  const east = { x: 10, y: 0, z: 0 }, pan = (yaw) => hear(east, ear(yaw), 40).pan;
  assert.ok(pan(Math.PI) > 0.5, 'looking north, east is on the right');
  assert.ok(pan(0) < -0.5, 'looking south, on the left');
  near(pan(Math.PI / 2), 0, 'straight ahead');
  near(pan(-Math.PI / 2), 0, 'behind');
});

test('never in one ear only, and closer than 3 m it moves to the middle', () => {
  const pan = (d) => hear({ x: d, y: 0, z: 0 }, ear(Math.PI), 40).pan;
  assert.ok(pan(30) < 0.9);
  near(pan(30), pan(3));
  assert.ok(pan(1) < pan(2) && pan(2) < pan(3));
  near(pan(0), 0);
});

test('every event with a place either has a sound with a reach or is known to be silent', () => {
  const SILENT = ['drop', 'gardenProduce', 'harvest', 'hit']; // harvest is for the one who did it
  const dir = new URL('../server/', import.meta.url), seen = new Set();
  for (const f of readdirSync(dir, { recursive: true }).filter((n) => n.endsWith('.js'))) {
    const src = readFileSync(new URL(f, dir), 'utf8');
    for (const m of src.matchAll(/kind: '(\w+)',[^;]*?\b(?:x|from: \{ x)\b[^;]*;/g)) if (/events\.push\(\{\s*$/.test(src.slice(0, m.index))) seen.add(m[1]);
  }
  assert.ok(seen.size > 12, [...seen].join());
  for (const kind of seen) assert.ok(WORLD_SOUNDS[kind]?.reach > 0 || SILENT.includes(kind), `no reach: ${kind}`);
  for (const [kind, { sound }] of Object.entries(WORLD_SOUNDS)) {
    assert.ok(seen.has(kind), `nobody sends ${kind}`);
    assert.equal(typeof sfx[sound], 'function', sound);
  }
});

test('a door 50 m away is silent, an explosion there is quieter than one close by', () => {
  assert.equal(worldSound({ kind: 'doorToggle', x: 50, z: 0 }, ear(), 1), null);
  const far = worldSound({ kind: 'explosion', x: 50, y: 0, z: 0 }, ear(), 1), close = worldSound({ kind: 'explosion', x: 5, y: 0, z: 0 }, ear(), 1);
  assert.ok(far.volume > 0 && far.volume < close.volume);
});

test('a tower is heard from where it stands', () => {
  assert.ok(worldSound({ kind: 'towerFire', from: { x: 10, z: 0 }, to: { x: -60, z: 0 } }, ear(Math.PI), 1).pan > 0.5);
});

test('own hits are heard in full at any distance, those of others are not', () => {
  const hit = { kind: 'arrowHit', x: 60, y: 1, z: 0, by: 1 };
  assert.deepEqual(worldSound(hit, ear(), 1), { sound: 'arrowHit', volume: 1, pan: 0 });
  assert.deepEqual(worldSound({ ...hit, head: 1 }, ear(), 1), { sound: 'headshot', volume: 1, pan: 0 });
  assert.deepEqual(worldSound({ ...hit, kind: 'meleeHit' }, ear(), 1), { sound: 'meleeHit', volume: 1, pan: 0 });
  assert.equal(worldSound({ ...hit, head: 1 }, ear(), 2), null);
  assert.equal(worldSound({ kind: 'meleeHit', x: 60, z: 0 }, ear(), undefined), null, 'nobody hit it, and we are nobody yet');
});

test('what has no place is not a sound of the world', () => {
  assert.equal(worldSound({ kind: 'waveStart', wave: 1 }, ear(), 1), null);
});

// ---- out of the loudspeaker ----
const play = (name, volume, pan) => { speaker.now += 10; sfx.at(name, { volume, pan }); return speaker.ears(); };

test('in the middle a sound of the world is as loud as the sound itself', () => {
  speaker.now += 10; sfx.dig();
  const plain = speaker.ears(), [l, r] = play('dig', 1, 0);
  near(l, plain[0]); near(r, plain[1]);
});

test('volume and side reach the ears, the far one still hears it faintly', () => {
  const full = play('dig', 1, 0), half = play('dig', 0.5, 0);
  near(half[0], full[0] / 2);
  const [l, r] = play('dig', 1, hear({ x: 10, y: 0, z: 0 }, ear(Math.PI), 40).pan);
  assert.ok(r > l * 2 && l > r * 0.05, `${l} ${r}`);
});

test('the later strokes of the bell keep volume and side', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  play('bell', 0.5, 0.7);
  const strokes = [0, 420, 420].map((ms) => { speaker.now += 1; t.mock.timers.tick(ms); return speaker.ears(); });
  assert.ok(strokes[0][1] > strokes[0][0]);
  for (const s of strokes) assert.deepEqual(s, strokes[0]);
});

test('a call comes from its side and keeps its volume', async () => {
  const { sayAt, voiceReady } = await import('../client/audio/voice.js?calls');
  await voiceReady();
  let made;
  globalThis.Audio = class { constructor() { made = this; } play() { return Promise.resolve(); } };
  speaker.now += 10; speaker.sources.length = 0;
  assert.equal(sayAt('v', 'Help!', 14, 0.8, 0.7), true);
  near(made.volume, 0.8 * 0.5 ** 1.5);
  const [l, r] = speaker.ears();
  assert.ok(r > l && l > 0);
  assert.equal(sayAt('v', 'Help!', 29, 0.8, 0.7), false);
});
