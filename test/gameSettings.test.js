// Which modes the main menu shows (#84): kept in a file, checked, and never lost to rubbish.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readHidden, writeHidden, validHidden, shownModes } from '../server/gameSettings.js';

const file = () => join(mkdtempSync(join(tmpdir(), 'settings-')), 'gameSettings.json');

test('hidden modes are kept, and rubbish hides nothing', async () => {
  const p = file();
  assert.deepEqual(await readHidden(p), []);
  await writeHidden(['story'], p); assert.deepEqual(await readHidden(p), ['story']);
  for (const s of ['{', 'null', '{}', '{"hidden":"story"}', '{"hidden":5}']) { writeFileSync(p, s); assert.deepEqual(await readHidden(p), []); }
  writeFileSync(p, '{"hidden":["story","gone"]}'); assert.deepEqual(await readHidden(p), ['story']);
});

test('what can be hidden', () => {
  for (const h of [[], ['story'], ['survival', 'llmzombie', 'story']]) assert.ok(validHidden(h));
  for (const h of [null, 'story', ['debug'], [5], ['story', 'story'], {}]) assert.ok(!validHidden(h));
  assert.deepEqual(shownModes(['llmzombie']), ['survival', 'story']); assert.deepEqual(shownModes([]), ['survival', 'llmzombie', 'story']);
});
