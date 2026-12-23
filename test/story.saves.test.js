// Saves of every chapter, written before the bunker was drawn (#8) or after it: each loads, and the
// scripted pilot completes the goal it stands at.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../server/World.js';
import { generateStoryWorld } from '../shared/worldgen.js';
import { STORIES } from '../shared/stories/index.js';
import { StoryRunner, freshState } from '../server/story/StoryRunner.js';
import { Pilot, scripted } from '../server/story/pilot.js';
import { addToBelt, newBelt } from '../server/Survivor.js';
import { getItem } from '../shared/items.js';

const story = STORIES[0], DT = 1 / 15;
const early = { power: true }, later = { ...early, fused: true, lure: true, subject: true };
const FLAGS = { night: {}, top: early, bench: early, hatch: later, hear: later, hum: { ...later, clinicrun: true, silence: true, counter: true, alltrials: true }, quiet: { ...later, clinicrun: true, alltrials: true, hard: true, toldall: true } };

for (const [ch, chapter] of story.chapters.entries()) {
  test(`a save of "${chapter.title}" goes on`, async () => {
    const h = { belt: newBelt() };
    for (const [id, n] of Object.entries(ch > 1 ? { flashlight: 1, pistol: 1, bullet: 90, bat: 1, medkit: 2 } : { flashlight: 1 })) addToBelt(h, id, n, getItem(id));
    const state = JSON.parse(JSON.stringify({ ...freshState(story), ch, flags: FLAGS[chapter.id], bag: ch > 4 ? { recorder: 1 } : {}, notes: ['200 Hz draws them. You wrote it on your arm.'], body: { belt: h.belt, inventory: {}, mags: {}, equipped: -1 } }));
    const w = new World(story.seed, { wanderers: false, migration: false, water: false, populate: false, layout: generateStoryWorld(story.seed) });
    const r = new StoryRunner(w, story, { state }), first = r.goal, pilot = new Pilot(r, scripted('off'));
    r.spawnPlayer('c1', 'juna');
    for (let t = 0; t < 240 && r.goal === first; t += DT) {
      pilot.step(DT);
      while (pilot.asking) await new Promise((go) => setImmediate(go));
      w.tick(DT); r.tick(DT); w.events.length = 0;
    }
    assert.notEqual(r.goal, first, `stuck at "${first.text}"`);
  });
}
