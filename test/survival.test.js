import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateWorld } from '../shared/worldgen.js';
import { World } from '../server/World.js';
import { modeOf } from '../server/modes.js';

test('the main mode is called survival, and pages from before the deploy still get in', () => {
  assert.equal(generateWorld(7).mode, 'survival');
  for (const m of ['survival', 'main', null, 'nonsense']) assert.equal(modeOf(m), 'survival', `${m}`);
  for (const m of ['horde', 'pathdebug', 'survivors', 'battle', 'longsim', 'story']) assert.equal(modeOf(m), m);
});
test('its doors stand open', () => assert.ok([...new World(7).doors.values()].every((d) => d.open)));
