// Bug reports say what the game was doing (#74): the story's goal, the people nearby, taken when the button is pressed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../server/World.js';
import { generateStoryWorld } from '../shared/worldgen.js';
import { STORIES } from '../shared/stories/index.js';
import { StoryRunner } from '../server/story/StoryRunner.js';
import { makeHuman } from '../server/Survivor.js';
import { spawnZombie } from '../server/Zombie.js';
import { oldTown } from './oldTown.js';
import { C2S } from '../shared/protocol.js';
import { Situations, situationOf, placeOf, actionDetail, clientFacts, NEAR } from '../server/situation.js';
import { reportText } from '../shared/reportText.js';

const roomOf = (id, world, more = {}) => ({ id, world, clients: new Map(), ...more });
const roomsOf = (...rooms) => new Map(rooms.map((r) => [r.id, r]));
function town() {
  const w = new World(7, { layout: oldTown(7), populate: false, wanderers: false, migration: false, water: false });
  w.humans.clear(); w.zombies.clear();
  const me = makeHuman(w, { x: 0, z: 0, faction: true, name: 'Ann' });
  me.controller = 'conn1'; me.username = 'Ann';
  return { w, me };
}
function storyRoom(state = null) {
  const story = STORIES[0];
  const w = new World(story.seed, { layout: generateStoryWorld(story.seed), wanderers: false, migration: false, water: false, populate: false });
  const runner = new StoryRunner(w, story, { state });
  runner.spawnPlayer('conn1', 'Ann');
  return { w, runner, room: roomOf('story:0123456789abcdef:quiet', w, { story: runner }) };
}
const silently = (f) => { const was = console.warn; console.warn = () => {}; try { return f(); } finally { console.warn = was; } };

test('who is nearby: kind, distance, what they are up to', () => {
  const { w, me } = town();
  const crew = makeHuman(w, { x: 3, z: 4, faction: true, name: 'Bert' });
  Object.assign(crew, { mind: 'follow', order: { type: 'follow', leader: 'Ann', x: 1, z: 1 }, nav: { goal: { x: 1, y: 0, z: 1 }, blocked: true, stuck: 0.7 } });
  const z = spawnZombie(w, null, 10, 0);
  Object.assign(z, { state: 'alarm', alarm: { x: 2, z: 2, y: 0, pace: 3, until: 99 } });
  spawnZombie(w, null, NEAR.RADIUS + 5, 0);
  const { nearby } = situationOf({ room: roomOf('survival', w), body: me });
  assert.deepEqual(nearby.map((n) => n.id), [crew.id, z.id]); // the nearest first, neither oneself nor who is far off
  const [b, d] = nearby;
  assert.equal(b.kind, 'survivor'); assert.equal(b.name, 'Bert'); assert.equal(b.dist, 5); assert.equal(b.mind, 'follow');
  assert.equal(b.order.type, 'follow'); assert.deepEqual(b.to, { x: 1, y: 0, z: 1 }); assert.equal(b.blocked, true); assert.equal(b.stuck, 0.7);
  assert.equal(d.kind, 'zombie'); assert.equal(d.state, 'alarm'); assert.equal(d.alarm.x, 2); assert.ok(d.hp > 0);
});

test('a horde does not make the report endless', () => {
  const { w, me } = town();
  for (let i = 0; i < 80; i++) spawnZombie(w, null, 5 + i * 0.1, 0);
  assert.equal(situationOf({ room: roomOf('horde', w), body: me }).nearby.length, NEAR.MOST);
});

test('the story: chapter, goal, flags, and all of its people however far', () => {
  const { w, runner, room } = storyRoom();
  runner.state.flags.power = true;
  for (let i = 0; i < 60; i++) spawnZombie(w, null, runner.player.x + 1, runner.player.z + 1);
  const { story, nearby, mode } = situationOf({ room, body: runner.player });
  assert.equal(mode, 'story');
  assert.equal(story.id, STORIES[0].id); assert.equal(story.chapter.n, 1); assert.equal(story.chapter.title, STORIES[0].chapters[0].title);
  assert.equal(story.goal.id, runner.goal.id); assert.equal(story.goal.kind, runner.goal.kind); assert.ok(story.goal.text);
  assert.deepEqual(story.flags, ['power']);
  assert.ok(story.lift && story.gates);
  const cast = nearby.filter((n) => n.cast).map((n) => n.cast).sort();
  assert.deepEqual(cast, Object.keys(runner.people).sort());
  assert.equal(nearby.length, NEAR.MOST);
});

test('no trial and no note gives the hidden pitches away, and no room its owner', () => {
  const { runner, room } = storyRoom();
  const ch = STORIES[0].chapters.findIndex((c) => c.goals.some((g) => g.kind === 'trial'));
  let looked = 0;
  for (const kind of ['threshold', 'silence', 'counter']) {
    Object.assign(runner.state, { ch, goal: STORIES[0].chapters[ch].goals.findIndex((g) => g.kind === 'trial') });
    runner.state.secret = { draw: 987, counter: 986 };
    runner.begin(true);
    assert.ok(runner.trial); looked++;
    runner.trial.kind = kind; runner.trial.log.push('987 Hz, left: it walks to the bars'); runner.trial.seen = { left: 987 };
    runner.note('987 Hz draws them.');
    const s = situationOf({ room, body: runner.player }), text = JSON.stringify(s);
    assert.equal(s.story.trial.kind, kind); assert.equal(s.story.trial.found, 1);
    assert.doesNotMatch(text, /987|986|secret/);
    assert.doesNotMatch(text, /0123456789abcdef/);
  }
  assert.equal(looked, 3);
  const play = actionDetail({ t: C2S.STORY, action: 'play', pitch: 987, loud: 3, speaker: 'left', dark: true });
  assert.doesNotMatch(JSON.stringify(play), /987/); assert.equal(play.loud, 3); assert.equal(play.speaker, 'left');
});

test('a story action says what was done and which answer was chosen', () => {
  assert.deepEqual(actionDetail({ t: C2S.STORY, action: 'talk', id: 'edda' }), { action: 'talk', id: 'edda' });
  const { runner } = storyRoom();
  const g = STORIES[0].chapters.flatMap((c) => c.goals).find((o) => o.kind === 'talk');
  runner.talk = { who: g.who, node: g.node, goal: true, effects: [] };
  const d = actionDetail({ t: C2S.STORY, action: 'answer', n: 0 }, runner);
  assert.equal(d.n, 0); assert.equal(d.choice, runner.answers()[0].t);
  assert.deepEqual(actionDetail({ t: C2S.STORY, action: 'answer', n: 99 }, runner), { action: 'answer', n: 99 });
});

test('commit, seed, time of day and tick time', () => {
  const { w, me } = town();
  const s = situationOf({ room: roomOf('survival', w), body: me, commit: 'abc123', tickMs: 4.256 });
  assert.equal(s.commit, 'abc123'); assert.equal(s.seed, 7); assert.equal(s.tickMs, 4.26); assert.match(s.clock, /^\d\d:\d\d$/);
  assert.equal(s.player.hp, Math.round(me.hp));
});

test('one broken part costs only itself', () => {
  const { w, me } = town();
  Object.defineProperty(w, 'zombies', { get() { throw new Error('broken'); } });
  const s = silently(() => situationOf({ room: roomOf('survival', w), body: me }));
  assert.equal(s.nearby, undefined); assert.equal(s.seed, 7); assert.ok(s.player);
  assert.match(s.failed.nearby, /broken/);
  assert.doesNotThrow(() => silently(() => situationOf({ room: null, body: null })));
});

test('whose report it is: by the connection, also without a body', () => {
  const { w, me } = town(), { runner, room } = storyRoom();
  const horde = roomOf('horde', new World(3, { layout: oldTown(3), populate: false })), town1 = roomOf('survival', w);
  const rooms = roomsOf(town1, horde, room), of = (conn, page) => placeOf(rooms, { conn, page });
  town1.clients.set('c1', { humanId: me.id }); room.clients.set('c2', { humanId: runner.player.id });
  assert.equal(of('c1', 'survival').body, me);
  assert.equal(of('c2', 'story').body, runner.player); assert.equal(of('c2', 'story').room, room);
  const dead = runner.player; dead.dead = true; room.world.humans.delete(dead.id); // the story: about to begin again
  Object.assign(room.clients.get('c2'), { humanId: null, fell: dead });
  assert.equal(of('c2', 'story').body, dead);
  assert.deepEqual(of('gone', 'survival'), { room: town1, body: null });
  assert.deepEqual(of('gone', 'story'), { room: null, body: null });
  assert.deepEqual(of('gone', 'bugs'), { room: null, body: null });
});

test('what was taken at the press is what the report gets, once, and not for ever', () => {
  let t = 0, n = 0;
  const s = new Situations({ look: () => ({ n: ++n }), now: () => t });
  const id = s.take({});
  s.take({});
  assert.equal(s.give(id, {}).n, 1);
  assert.equal(s.give(id, {}).late, true); // given away: taken anew, and it says so
  const old = s.take({}); t += 2 * 3600e3; s.take({});
  assert.equal(s.give(old, {}).late, true);
  for (let i = 0; i < 500; i++) s.take({});
  assert.ok(s.kept.size <= 100);
});

test('a look that throws still leaves a situation', () => {
  const s = new Situations({ look: () => { throw new Error('dead'); } });
  silently(() => assert.match(s.give(s.take({}), {}).failed.all, /dead/));
});

test('what the browser says of itself is kept small and flat', () => {
  assert.deepEqual(clientFacts({ fps: 58.234, shadows: 'low', deep: { a: 1 }, long: 'x'.repeat(500), on: true }), { fps: 58.23, shadows: 'low', long: 'x'.repeat(80), on: true });
  assert.equal(clientFacts('nonsense'), undefined); assert.equal(clientFacts(null), undefined);
  assert.ok(Object.keys(clientFacts(Object.fromEntries(Array.from({ length: 90 }, (_, i) => [`k${i}`, i])))).length <= 20);
});

test('it reads like text, and an old report has nothing to say', () => {
  const { runner, room } = storyRoom();
  const text = reportText({ page: 'story', game: situationOf({ room, body: runner.player, commit: 'abcdef1234567' }), client: { fps: 40 } }).join('\n');
  assert.match(text, new RegExp(STORIES[0].chapters[0].title)); assert.match(text, new RegExp(runner.goal.id)); assert.match(text, /edda/); assert.match(text, /40/);
  assert.deepEqual(reportText({ page: 'survival', report: 'x' }), []);
});
