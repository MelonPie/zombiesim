#!/usr/bin/env node
// Plays a story from beginning to end without a browser.
//   node scripts/story-play.mjs [--ending off|loud|stay] [--verbose]   fixed decisions, no model
//   node scripts/story-play.mjs --llm [--out file.md]                  the model set on /llm decides
import { writeFileSync } from 'fs';
import { World } from '../server/World.js';
import { generateStoryWorld } from '../shared/worldgen.js';
import { STORIES } from '../shared/stories/index.js';
import { ANIMAL } from '../shared/constants.js';
import { StoryRunner } from '../server/story/StoryRunner.js';
import { Pilot, scripted, play } from '../server/story/pilot.js';

const flag = (n) => process.argv.includes(`--${n}`), arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i < 0 ? d : process.argv[i + 1]; };
const story = STORIES[0], clock = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const world = new World(story.seed, { layout: generateStoryWorld(story.seed), animals: ANIMAL.COUNT.story, wanderers: false, migration: false, water: false, populate: false });
const runner = new StoryRunner(world, story);
runner.spawnPlayer('pilot', 'Juna');
let decide = scripted(arg('ending', 'off')), model = null;
if (flag('llm')) { const { modelDecider } = await import('../server/story/llmPilot.js'); model = await modelDecider(story); decide = model.decide; }
const pilot = new Pilot(runner, decide), chapters = [], t0 = performance.now();
let goal = null;
const r = await play(runner, pilot, {
  limit: +arg('limit', 5400),
  onChapter: (c, t) => { chapters.push({ title: c.title, t, from: pilot.log.length }); console.log(`${clock(t)}  ${c.title}`); },
  onTick: (t) => { if (flag('verbose') && runner.goal !== goal) { goal = runner.goal; console.log(`   ${clock(t)}  ${goal?.text || ''}  (hp ${Math.round(runner.player.hp)})`); } },
});
console.log(r.ending ? `ENDING ${r.ending}` : `NOT FINISHED at "${runner.goal?.text}" player ${['x', 'y', 'z'].map((k) => runner.player[k]?.toFixed(1))}`, `after ${clock(r.time)}, ${r.deaths} deaths, ${r.log.length} decisions${model ? `, ${model.calls()} model calls (${model.failed()} without a usable answer)` : ''}, ${((performance.now() - t0) / 1000).toFixed(0)} s`);
if (arg('out', null)) {
  const lines = [`# ${story.title}, played by ${model ? model.name : 'a fixed plan'}`, '', `Ending: **${runner.ending?.title || 'none'}** after ${clock(r.time)} of story time, ${r.deaths} deaths, ${r.log.length} decisions.`, ''];
  chapters.forEach((c, i) => {
    lines.push(`## ${c.title} (${clock(c.t)})`, '');
    for (const d of r.log.slice(c.from, chapters[i + 1]?.from)) lines.push(`- **${d.trial ? JSON.stringify(d.trial) : d.pick}**${d.why ? `: ${d.why}` : ''}`);
    lines.push('');
  });
  if (runner.ending) lines.push(`## ${runner.ending.title}`, '', runner.ending.text, ...runner.view().ending.lines.map((l) => `\n${l}`));
  writeFileSync(arg('out'), lines.join('\n'));
}
process.exit(r.ending ? 0 : 1);
