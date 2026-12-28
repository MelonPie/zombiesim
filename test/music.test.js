// Music of the main menu (#62): the tracks, who chooses, and how the menu plays it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TRACKS, validChoice, pick, readChoice, writeChoice } from '../server/music.js';
import { rangeOf } from '../server/range.js';
import { MenuMusic } from '../client/menu/music.js';

const DIR = new URL('../client/public/music/', import.meta.url);
const file = () => join(mkdtempSync(join(tmpdir(), 'music-')), 'musicConfig.json');

test('every track is credited, and every credit has its track', () => {
  const mp3 = readdirSync(DIR).filter((f) => f.endsWith('.mp3')).sort();
  assert.deepEqual(TRACKS.map((t) => t.file).sort(), mp3);
  for (const t of TRACKS) {
    assert.equal(t.file, `${t.id}.mp3`);
    for (const k of ['title', 'creator', 'licence', 'licenceUrl', 'source', 'attribution', 'changes']) assert.ok(t[k], `${t.id} ${k}`);
    assert.match(t.licence, /^CC(0|-BY \d)/);
  }
});

test('what can be chosen', () => {
  for (const c of ['who-will-listen', 'random', 'none']) assert.ok(validChoice(c));
  for (const c of ['', 'nope', '../x', null, 5, {}, ['who-will-listen']]) assert.ok(!validChoice(c));
});

test('the track to play', () => {
  assert.equal(pick('who-will-listen'), 'who-will-listen');
  assert.equal(pick('none'), null);
  for (let i = 0; i < 20; i++) assert.notEqual(pick('random', 'who-will-listen', () => i / 20), 'who-will-listen');
  assert.ok(pick('random', undefined, () => 0.999));
});

test('the choice is kept; rubbish in the file means the default', async () => {
  const p = file();
  assert.equal(await readChoice(p), 'left-unsaid');
  await writeChoice('none', p);
  assert.equal(await readChoice(p), 'none');
  for (const s of ['{', 'null', '{"choice":"gone"}', '{"choice":"bones"}']) { writeFileSync(p, s); assert.equal(await readChoice(p), 'left-unsaid'); }
});

test('a part of a file', () => {
  assert.equal(rangeOf(undefined, 100), null);
  assert.deepEqual(rangeOf('bytes=0-', 100), { start: 0, end: 99 });
  assert.deepEqual(rangeOf('bytes=10-19', 100), { start: 10, end: 19 });
  assert.deepEqual(rangeOf('bytes=90-500', 100), { start: 90, end: 99 });
  assert.deepEqual(rangeOf('bytes=-10', 100), { start: 90, end: 99 });
  for (const h of ['bytes=100-', 'bytes=-0']) assert.equal(rangeOf(h, 100), 'bad', h);
  for (const h of ['bytes=a-b', 'bytes=-', 'bytes=0-1,5-6', 'bytes=20-10', 'x']) assert.equal(rangeOf(h, 100), null, h);
});

// `allowed`: whether the browser lets sound through. It answers at once, a refused audio stays paused.
function stage({ allowed = true, off = false } = {}) {
  const page = new EventTarget(), button = {}, kept = new Map(off ? [['zs_menu_music', 'off']] : []);
  const store = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) };
  const s = { allowed, plays: 0, page, button, kept };
  s.audio = Object.assign(new EventTarget(), {
    paused: true,
    pause() { this.paused = true; this.dispatchEvent(new Event('pause')); },
    async play() { s.plays++; if (!s.allowed) throw new Error('NotAllowedError'); this.paused = false; this.dispatchEvent(new Event('play')); },
  });
  s.music = new MenuMusic({ audio: s.audio, store, page, button, fade: () => {} });
  s.press = async (type = 'keydown', { target, key = 'a' } = {}) => {
    const e = Object.assign(new Event(type), { key });
    if (target) Object.defineProperty(e, 'target', { value: target });
    page.dispatchEvent(e);
    if (type === 'click' && target === button) s.music.click();
    await new Promise(setImmediate);
  };
  s.is = (label, plays) => { assert.equal(button.textContent, label); assert.equal(!s.audio.paused, plays); };
  return s;
}
const WAITS = '♪ Click for music', ON = '♪ Music on', OFF = '♪ Music off';
async function blocked() {
  const s = stage({ allowed: false }); await s.music.start();
  s.is(WAITS, false);
  s.allowed = true;
  return s;
}

test('plays at once where it may, else with the first press that counts', async () => {
  const free = stage(); await free.music.start();
  free.is(ON, true);
  const s = stage({ allowed: false }); await s.music.start();
  await s.press('keydown', { key: 'Escape' }); // does not count as a gesture
  s.is(WAITS, false);
  s.allowed = true; await s.press();
  s.is(ON, true);
  const n = s.plays; await s.press(); assert.equal(s.plays, n); // no longer listening
});

test('a first press on the switch starts the music and does not switch it off', async () => {
  const ways = { mouse: [['pointerup'], ['click']], Enter: [['keydown', 'Enter'], ['click']], Space: [['keydown', ' '], ['click']] };
  for (const [way, events] of Object.entries(ways)) {
    const s = await blocked();
    for (const [type, key] of events) await s.press(type, { target: s.button, key });
    s.is(ON, true);
    assert.equal(s.kept.size, 0, way);
    await s.press('click', { target: s.button }); // now it is a switch
    s.is(OFF, false);
    assert.equal(s.kept.get('zs_menu_music'), 'off');
  }
});

test('any other key starts it too while the switch has the focus', async () => {
  const s = await blocked();
  await s.press('keydown', { target: s.button, key: 'Tab' });
  s.is(ON, true);
});

test('a click on the switch the browser does not count leaves it waiting', async () => {
  const s = await blocked(); s.allowed = false;
  await s.press('click', { target: s.button });
  s.is(WAITS, false);
  assert.equal(s.kept.size, 0);
});

test('switched off it stays silent, also next time', async () => {
  const s = stage(); await s.music.start();
  s.music.click(); await s.press();
  s.is(OFF, false);
  const next = stage({ off: true }); await next.music.start(); await next.press();
  next.is(OFF, false);
  assert.equal(next.plays, 0); // nothing is loaded either
  await next.press('click', { target: next.button });
  next.is(ON, true);
  assert.equal(next.kept.size, 0);
});

test('switched off while the browser is still thinking', async () => {
  const s = stage(); const p = s.music.start(); s.music.click(); await p;
  s.is(OFF, false);
});

test('left and come back to: the label says whether it plays', async () => {
  const s = stage(); await s.music.start();
  s.audio.pause(); s.is(WAITS, false);
  await s.music.start(); s.is(ON, true);
  s.audio.pause(); s.allowed = false; await s.music.start();
  s.is(WAITS, false);
  s.allowed = true; await s.press(); s.is(ON, true);
});
