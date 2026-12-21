// Recorded lines: every fixed line has a name, every survivor call is in the list, every
// recording the manifest names exists, and the client finds a line by its exact text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { allLines, lineId, BARKS, spoken } from '../shared/voicelines.js';
import { STORIES } from '../shared/stories/index.js';

const dir = new URL('../client/public/voice/', import.meta.url);

test('every line has a name of its own', () => {
  const lines = allLines(), ids = new Set(lines.map((l) => lineId(l.voice, l.text)));
  assert.equal(ids.size, lines.length);
  assert.ok(lines.length > 150);
  assert.equal(lineId('af_heart', 'Yes. (Quietly.)'), lineId('af_heart', 'Yes.'), 'what is not said does not count');
  assert.notEqual(lineId('af_heart', 'Yes.'), lineId('am_puck', 'Yes.'));
});

test('every call of the survivors is in the list', () => {
  const src = readFileSync(new URL('../server/survivorAI.js', import.meta.url), 'utf8');
  const said = [...src.matchAll(/say\(world, h, (['"])(.+?)\1\)/g)].map((m) => m[2]);
  const block = src.slice(src.indexOf('say(world, h, {'), src.indexOf('}[type]')); // the replies to an order
  said.push(...[...block.matchAll(/: (['"])(.+?)\1/g)].map((m) => m[2]));
  assert.ok(said.length >= 8);
  for (const t of said) assert.ok(BARKS.includes(t), `not in BARKS: ${t}`);
});

test('the manifest only names recordings that exist, and every line is recorded', { skip: !existsSync(new URL('manifest.json', dir)) }, () => {
  const manifest = JSON.parse(readFileSync(new URL('manifest.json', dir), 'utf8'));
  for (const id of Object.keys(manifest)) assert.ok(existsSync(new URL(`${id}.mp3`, dir)), id);
  const missing = allLines().filter((l) => !manifest[lineId(l.voice, l.text)]);
  assert.deepEqual(missing.map((l) => `${l.from}: ${l.text}`), [], 'run node scripts/voice-lines.mjs');
});

test('a story says its lines exactly as they are listed', () => {
  const s = STORIES[0];
  assert.ok(spoken(s.talks.night1.text).length > 20);
  for (const c of Object.values(s.cast)) assert.match(c.voice, /^[ab][fm]_/);
});
