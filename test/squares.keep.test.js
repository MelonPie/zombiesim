// The order of one's own things lives as long as the things (#80): account, death, checkpoint of the story.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { World } from '../server/World.js';
import { generateBattleWorld, generateStoryWorld } from '../shared/worldgen.js';
import { STORIES } from '../shared/stories/index.js';
import { StoryRunner, freshState } from '../server/story/StoryRunner.js';
import { joinWorld, leaveBody } from '../server/Player.js';
import { makeHuman } from '../server/Survivor.js';
import { inheritGear, giveGear } from '../server/survivorGear.js';
import { squaresOf, sortSquare } from '../server/squares.js';

const FILE = process.env.PLAYERS_FILE = join(mkdtempSync(join(tmpdir(), 'zs-')), 'players.json');
const { claim, saveBelt, saveAccounts } = await import('../server/accounts.js');
const QUIET = { populate: false, wanderers: false, migration: false, water: false };
const make = () => new World(7, { ...QUIET, layout: generateBattleWorld(7) });
const leave = (w, token, h) => { saveBelt(token, h.belt, h.inventory, h.hunger, h.squares); leaveBody(h, w); };

test('leaving and joining again, also after a restart of the server', async () => {
  const w = make(), { profile } = claim('tok', 'Mo');
  let h = joinWorld(w, 'c1', profile);
  h.inventory.cloth = 1; h.inventory.wood = 5; sortSquare(h, 'wood', 39);
  leave(w, 'tok', h);
  assert.ok(!squaresOf(h).includes('wood'), 'the body left behind has none of it');
  h = joinWorld(w, 'c2', claim('tok').profile);
  assert.equal(squaresOf(h)[39], 'wood'); assert.equal(squaresOf(h)[0], 'cloth');
  leave(w, 'tok', h); await saveAccounts();
  const again = await import('../server/accounts.js?again'); await again.loadAccounts();
  assert.equal(squaresOf(joinWorld(w, 'c3', again.claim('tok').profile))[39], 'wood');
});

test('an account from before, or with rubbish in it, begins with the order of its things', async () => {
  const w = make(), all = JSON.parse(readFileSync(FILE, 'utf8')), one = (username, more) => ({ username, belt: [], inventory: { nails: 1, wood: 2 }, ...more });
  Object.assign(all, { old: one('Old'), odd: one('Odd', { squares: { a: 1 } }) }); writeFileSync(FILE, JSON.stringify(all));
  const again = await import('../server/accounts.js?old'); await again.loadAccounts();
  for (const token of ['old', 'odd']) assert.deepEqual(squaresOf(joinWorld(w, token, again.claim(token).profile)).slice(0, 3), ['nails', 'wood', null]);
});

test('whoever dies keeps the order, the things of the crew member fill the gaps', () => {
  const w = make(), dead = makeHuman(w, { x: 20, z: 20, faction: true }), body = makeHuman(w, { x: 22, z: 20, faction: true });
  dead.inventory = { wood: 5 }; sortSquare(dead, 'wood', 39);
  body.belt = body.belt.map(() => null); body.inventory = {}; giveGear(body, 'cloth', 2); body.squares = [null, null, 'cloth'];
  inheritGear(dead, body);
  assert.equal(squaresOf(body)[39], 'wood'); assert.equal(squaresOf(body)[0], 'cloth');
});

test('the story keeps it with the checkpoint', () => {
  const story = STORIES[0], w = new World(story.seed, { ...QUIET, layout: generateStoryWorld(story.seed) });
  const r = new StoryRunner(w, story, { state: freshState(story) });
  let h = r.spawnPlayer('c1', 'juna'); h.inventory = { medkit: 1, bullet: 9 };
  sortSquare(h, 'bullet', 39); r.checkpoint(); sortSquare(h, 'bullet', 7);
  h = r.spawnPlayer('c1', 'juna'); assert.equal(squaresOf(h)[39], 'bullet'); assert.equal(squaresOf(h)[0], 'medkit');
  sortSquare(h, 'bullet', 3); assert.equal(r.state.body.squares[39], 'bullet', 'the checkpoint stays as it was');
  delete r.state.body.squares;
  assert.deepEqual(squaresOf(r.spawnPlayer('c1', 'juna')).slice(0, 2), ['medkit', 'bullet']);
});
