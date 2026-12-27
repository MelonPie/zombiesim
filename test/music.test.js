// Music of the main menu (#62): the tracks, who chooses, and how the menu plays it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TRACKS, validChoice, pick, readChoice, writeChoice } from '../server/music.js';
import { rangeOf } from '../server/range.js';
import { MenuMusic } from '../client/menu/music.js';
import { GROUPS } from '../client/music/groups.js';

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

test('every track stands under one of the headings of /music, and no heading is empty', () => {
  assert.deepEqual([...new Set(TRACKS.map((t) => t.group))].sort(), GROUPS.map((g) => g.id).sort());
});

test('what can be chosen', () => {
  for (const c of ['bones', 'random', 'none']) assert.ok(validChoice(c));
  for (const c of ['', 'nope', '../x', null, 5, {}, ['bones']]) assert.ok(!validChoice(c));
});

test('the track to play', () => {
  assert.equal(pick('bones'), 'bones');
  assert.equal(pick('none'), null);
  for (let i = 0; i < 20; i++) assert.notEqual(pick('random', 'bones', () => i / 20), 'bones');
  assert.ok(pick('random', undefined, () => 0.999));
});

test('the choice is kept; rubbish in the file means the default', async () => {
  const p = file();
  assert.equal(await readChoice(p), 'left-unsaid');
  await writeChoice('none', p);
  assert.equal(await readChoice(p), 'none');
  for (const s of ['{', 'null', '{"choice":"gone"}', '{"choice":"dust"}']) { writeFileSync(p, s); assert.equal(await readChoice(p), 'left-unsaid'); }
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

function stage({ allowed = true, off = false } = {}) {
  const page = new EventTarget(), button = {}, kept = new Map(off ? [['zs_menu_music', 'off']] : []);
  const store = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) };
  const s = { allowed, plays: 0, page, button, kept };
  s.audio = { paused: true, pause() { this.paused = true; }, async play() { s.plays++; if (!s.allowed) throw new Error('NotAllowedError'); this.paused = false; } };
  s.music = new MenuMusic({ audio: s.audio, store, page, button, fade: () => {} });
  s.press = async (type = 'keydown', target) => {
    const e = new Event(type);
    if (target) Object.defineProperty(e, 'target', { value: target });
    page.dispatchEvent(e);
    await new Promise(setImmediate);
  };
  return s;
}

test('plays at once where it may, else with the first press that counts', async () => {
  const free = stage(); await free.music.start();
  assert.equal(free.audio.paused, false);
  const s = stage({ allowed: false }); await s.music.start();
  await s.press(); // Escape: does not count as a gesture
  assert.equal(s.audio.paused, true);
  s.allowed = true; await s.press();
  assert.equal(s.audio.paused, false);
  const n = s.plays; await s.press(); assert.equal(s.plays, n); // no longer listening
});

test('switched off it stays silent, also next time', async () => {
  const s = stage({ allowed: false }); await s.music.start();
  s.allowed = true;
  await s.press('pointerdown', s.button); // the switch itself starts nothing
  assert.equal(s.audio.paused, true);
  s.music.toggle(); await s.press();
  assert.equal(s.audio.paused, true);
  assert.equal(s.kept.get('zs_menu_music'), 'off');
  s.music.toggle(); await s.press('x');
  assert.equal(s.audio.paused, false);
});

test('switched off while the browser is still thinking', async () => {
  const s = stage(); const p = s.music.start(); s.music.toggle(); await p;
  assert.equal(s.audio.paused, true);
});

test('off from the start: nothing is played or loaded', async () => {
  const s = stage({ off: true }); await s.music.start(); await s.press();
  assert.equal(s.plays, 0);
});
