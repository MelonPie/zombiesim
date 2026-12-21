// The story played from its first line to its endings, with a player's own means: once per ending
// by a fixed plan, each in a process of its own so that they run side by side, and once with a
// model that only talks nonsense.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { World } from '../server/World.js';
import { generateStoryWorld } from '../shared/worldgen.js';
import { STORIES } from '../shared/stories/index.js';
import { StoryRunner } from '../server/story/StoryRunner.js';
import { Pilot, play } from '../server/story/pilot.js';
import { modelDecider, MAX_CALLS } from '../server/story/llmPilot.js';

const script = fileURLToPath(new URL('../scripts/story-play.mjs', import.meta.url));
const runs = Object.fromEntries(['off', 'loud', 'stay'].map((e) => [e, new Promise((done) => {
  execFile(process.execPath, [script, '--ending', e, '--limit', '3600'], (err, out) => done({ code: err?.code || 0, out }));
})]));
for (const [want, ending] of [['off', 'walkers'], ['loud', 'lighthouse'], ['stay', 'silence']]) {
  test(`played to the end: ${ending}`, async () => {
    const { code, out } = await runs[want];
    assert.equal(code, 0, out);
    assert.match(out, new RegExp(`ENDING ${ending}`));
  });
}

test('with a model that never makes sense the story still goes on, within the call limit', async () => {
  const story = STORIES[0], w = new World(story.seed, { wanderers: false, migration: false, water: false, populate: false, layout: generateStoryWorld(story.seed) });
  const r = new StoryRunner(w, story);
  r.spawnPlayer('c1', 'juna');
  const m = await modelDecider(story, { cfg: { leaderModel: 'x' }, ask: async () => ({ ok: true, raw: 'Brains.' }), log: () => {} });
  const p = await play(r, new Pilot(r, m.decide), { limit: 3600 });
  assert.ok(m.calls() <= MAX_CALLS && m.failed() > 0);
  assert.ok(p.ending, `stuck at "${r.goal?.text}"`);
});
