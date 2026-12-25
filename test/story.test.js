// Story mode: the story files lead somewhere, and its world can be walked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STORIES, check } from '../shared/stories/index.js';
import { generateStoryWorld, placeXYZ, SILO } from '../shared/worldgen.js';
import { World } from '../server/World.js';
import { findHumanPath, pathStats } from '../server/path.js';
import { bodyOpenAt } from '../server/combat.js';

const DRY = { wanderers: false, migration: false, water: false, populate: false };

test('every story is sound: nothing in it leads nowhere', () => {
  for (const s of STORIES) assert.deepEqual(check(s), [], s.id);
});

test('every place can be stood on, and reached from the yard and back', () => {
  for (const s of STORIES) {
    const layout = generateStoryWorld(s.seed), w = new World(s.seed, { ...DRY, layout });
    for (const d of w.doors.values()) d.open = true;
    const hub = placeXYZ(layout, s.places.yard), bad = [];
    let worst = [0];
    for (const [id, p] of Object.entries(s.places)) {
      const at = placeXYZ(layout, p);
      if (p.wall) Object.assign(at, [[0.5, 0], [-0.5, 0], [0, 0.5], [0, -0.5]].map(([x, z]) => ({ x: at.x + x, z: at.z + z })).find((q) => bodyOpenAt(w, q.x, q.z, false, at.y))); // in front of it
      if (!bodyOpenAt(w, at.x, at.z, false, at.y)) { bad.push(`${id} is blocked`); continue; }
      for (const [from, to, how] of [[hub, at, 'to'], [at, hub, 'from']]) {
        const n = pathStats.expansions;
        if (!findHumanPath(w, { ...from }, to.x, to.z, to.y).done) bad.push(`no way ${how} ${id}`);
        if (pathStats.expansions - n > worst[0]) worst = [pathStats.expansions - n, how, id];
      }
    }
    assert.deepEqual(bad, []);
    console.log(`the longest search: ${worst.join(' ')}`);
  }
});

// ---- the runner ----
import { StoryRunner, freshState } from '../server/story/StoryRunner.js';
import { Trial, PITCH } from '../server/story/trials.js';
import { applyDamage } from '../server/combat.js';
import { spawnZombie } from '../server/Zombie.js';
const DT = 1 / 15, story = STORIES[0];

function start(state = null) {
  const w = new World(story.seed, { ...DRY, layout: generateStoryWorld(story.seed) }), saves = [];
  const r = new StoryRunner(w, story, { state, onSave: (s) => saves.push(s) });
  r.spawnPlayer('c1', 'juna');
  const step = (secs) => { for (let t = 0; t < secs; t += DT) { w.tick(DT); r.tick(DT); for (const h of w.deadHumans) w.humans.delete(h.id); w.events.length = 0; } };
  const put = (p) => Object.assign(r.player, { x: p.x + 0.6, y: p.y, z: p.z });
  return { w, r, saves, step, put };
}
const at = (ch, goal, more = {}) => ({ ...freshState(story), ch, goal, ...more });

test('goals come one after the other, and walking away from a conversation leaves it open', () => {
  const { r, step, put } = start();
  assert.equal(r.goal.id, 'miriam');
  r.handle(r.player, { action: 'talk', id: 'miriam' });
  assert.equal(r.talk, null, 'too far away');
  put(r.people.miriam);
  r.handle(r.player, { action: 'talk', id: 'miriam' });
  r.handle(r.player, { action: 'answer', n: 0 });
  assert.equal(r.talk.node, 'night2');
  put(r.at('bunk')); step(0.2);
  assert.equal(r.talk, null); assert.equal(r.goal.id, 'miriam', 'still to do');
  put(r.people.miriam);
  r.handle(r.player, { action: 'talk', id: 'miriam' }); r.handle(r.player, { action: 'answer', n: 1 });
  assert.equal(r.goal.id, 'henning');
});

test('a choice taken back halfway has no effect', () => {
  const { r, put } = start(at(4, 3));
  put(r.people.pavel);
  r.handle(r.player, { action: 'talk', id: 'pavel' }); r.handle(r.player, { action: 'answer', n: 0 });
  r.handle(r.player, { action: 'leave' });
  assert.ok(!r.state.flags.stopped);
});

test('climbing takes both hands: nothing is used, and what one was at ends (#47)', () => {
  const { r, put } = start(at(0, 2)), use = () => r.handle(r.player, { action: 'use', id: 'beltbox' });
  put(r.at('tooldesk'));
  r.player.mantle = {}; use(); assert.equal(r.using, null);
  r.player.mantle = null; use(); assert.ok(r.using);
  r.player.mantle = {}; r.tick(DT); assert.equal(r.using, null);
});

test('the needed item is asked for and used up', () => {
  const { r, w, step, put } = start(at(0, 2));
  put(r.at('tooldesk'));
  r.handle(r.player, { action: 'use', id: 'beltbox' }); step(1);
  r.handle(r.player, { action: 'release' }); step(1);
  assert.equal(r.goal.id, 'belt', 'let go too early');
  r.handle(r.player, { action: 'use', id: 'beltbox' }); step(1.8);
  assert.equal(r.goal.id, 'fit'); assert.equal(r.state.bag.belt, 1);
  put(r.at('engine'));
  r.handle(r.player, { action: 'use', id: 'deadengine' }); step(2.3);
  assert.ok(r.state.flags.power && !r.state.bag.belt);
  assert.ok([...w.structures.values()].some((s) => s.type === 'generator'), 'and the lights have something to burn on');
});

test('the broken generator stands exactly where the mended one will, and feeds nothing (#20)', () => {
  const { r, w, step, put } = start(at(0, 3, { bag: { belt: 1 } }));
  const sets = () => [...w.structures.values()].filter((s) => s.type === 'generator'), dead = () => r.view().objects.find((o) => o.id === 'deadengine');
  const before = dead();
  assert.equal(before.look, 'generator');
  assert.deepEqual(sets(), [], 'no power yet');
  put(r.at('engine')); r.handle(r.player, { action: 'use', id: 'deadengine' }); step(2.3);
  const after = w.structures.get('st-generator');
  assert.deepEqual([after.x, after.y, after.z, after.rot], [before.x, before.y, before.z, 0]);
  assert.equal(dead(), undefined, 'not two of them in one place');
});

test('the tool bench stays when the belt is taken, also after a reload', () => {
  const a = start(at(0, 2)), bench = (r) => r.view().objects.find((o) => o.id === 'beltbox');
  const before = bench(a.r);
  assert.ok(before.on);
  a.put(a.r.at('tooldesk'));
  a.r.handle(a.r.player, { action: 'use', id: 'beltbox' }); a.step(1.8);
  const loaded = start(JSON.parse(JSON.stringify(a.saves.at(-1))));
  const later = start(at(5, 0, { got: { beltbox: true }, flags: { power: true, subject: true } }));
  for (const [when, { r, put, step }] of Object.entries({ taken: a, loaded, later })) {
    const o = bench(r);
    assert.ok(o, `${when}: it is gone`);
    assert.equal(o.look, 'benchbare', when);
    assert.equal(o.on, false, `${when}: nothing to press E for`);
    assert.deepEqual([o.x, o.y, o.z], [before.x, before.y, before.z], when);
    const belts = r.state.bag.belt;
    put(r.at('tooldesk')); r.handle(r.player, { action: 'use', id: 'beltbox' }); step(1.8);
    assert.equal(r.state.bag.belt, belts, `${when}: no second belt`);
  }
});

test('the trial desk always stands in the laboratory, and is on only while a trial runs (#37)', () => {
  const goals = story.chapters.flatMap((c, ch) => c.goals.map((g, goal) => [ch, goal, g])).filter(([, , g]) => !g.gone);
  const desk = (r) => r.view().objects.find((o) => o.id === 'trialdesk');
  const looksAt = (name, r, w, on) => {
    const o = desk(r), p = r.at('desk');
    assert.ok(o, `${name}: it is gone`);
    assert.deepEqual([o.look, o.on], on ? ['desk', true] : ['deskoff', false], name);
    assert.ok(Math.hypot(o.x - p.x, o.z - p.z) < 0.01, `${name}: moved`);
    assert.equal(w.solidAt(p.x, p.z, 0, p.y)?.id, 'story:trialdesk', `${name}: not solid`);
  };
  for (const [ch, goal, g] of goals) {
    const { r, w, step } = start(at(ch, goal, { flags: { ...(ch > 0 && { power: true }), ...(ch === 5 && { off: true }), ...(/^\w+$/.test(g.if || '') && { [g.if]: true }), delivered: true } })), name = `${story.chapters[ch].id}/${g.id}`;
    step(0.1);
    looksAt(name, r, w, r.goal.kind === 'trial');
  }
  // the trials called off for Pavel: straight on to Edda, with the desk still there
  const off = start(at(4, 4, { flags: { power: true, subject: true, stopped: true } }));
  assert.equal(off.r.goal.id, 'close');
  looksAt('stopped', off.r, off.w, false);
});

test('the trial desk goes dark when the trial is solved, stays lit when one breaks out, and does nothing when off (#37)', () => {
  const { r, w, step, put, saves } = start(at(2, 2, { flags: { delivered: true } })), desk = (run = r) => run.view().objects.find((o) => o.id === 'trialdesk');
  put(r.at('desk')); step(0.1);
  assert.ok(desk().on);
  r.trial.broke = true; step(0.2);
  assert.ok(!r.subject.held && desk().on, 'one is loose');
  applyDamage(r.subject, 1e6); step(9);
  assert.ok(r.lead && desk().on, 'while they bring the next one');
  step(90);
  assert.ok(r.subject.held && desk().on, 'the next one is in the cell');
  r.trial.solved = true; step(3);
  assert.equal(r.goal.id, 'talk');
  for (const [when, run] of [['solved', r], ['loaded', start(JSON.parse(JSON.stringify(saves.at(-1)))).r]]) assert.deepEqual([desk(run)?.look, desk(run)?.on], ['deskoff', false], when);
  const before = JSON.stringify(r.state);
  put(r.at('desk'));
  r.handle(r.player, { action: 'use', id: 'trialdesk' }); r.handle(r.player, { action: 'play', pitch: 200, loud: 2, speaker: 'left' }); step(0.2);
  assert.equal(JSON.stringify(r.state), before);
  assert.ok(!r.using && !r.view().trial);
});

test('the trial tells the desk where its speakers are, and only the second one its pitch (#41)', () => {
  const { r } = start(at(2, 2, { flags: { subject: true, delivered: true } }));
  Object.assign(r.player, r.at('desk'));
  const t = r.view().trial, c = r.at('cell'), by = (a, b) => assert.ok(Math.abs(a - b) < 0.1, `${a} is not ${b}`);
  by(t.speakers.left.z, c.z - 4); by(t.speakers.right.z, c.z + 4); by(t.speakers.back.x, c.x + 4);
  assert.equal(t.speakers.left.y, t.speakers.back.y);
  assert.equal(t.pitch, undefined, 'that would be the answer'); assert.equal(t.broke, false);
  r.trial = new Trial('counter', r.state.secret); assert.equal(r.view().trial.pitch, undefined);
  r.trial = new Trial('silence', r.state.secret); assert.equal(r.view().trial.pitch, r.state.secret.draw);
  r.trial.broke = true; assert.equal(r.view().trial.broke, true);
});

test('Edda stands beside the trial desk, not in it, and can be walked up to (#37)', () => {
  for (const [ch, goal] of [[2, 0], [2, 3], [4, 0], [4, 6]]) {
    const { r, w } = start(at(ch, goal, { flags: { power: true, subject: true } })), e = r.people.edda, lab = r.at('labdoor');
    for (const d of w.doors.values()) d.open = true;
    assert.ok(!w.solidAt(e.x, e.z, 0, e.y), 'in the desk');
    assert.ok(Math.hypot(e.x - r.at('desk').x, e.z - r.at('desk').z) < 2, 'near it');
    assert.ok(findHumanPath(w, { ...lab }, e.x, e.z, e.y).done, 'reached');
    Object.assign(r.player, { x: e.x, y: e.y, z: e.z });
    r.handle(r.player, { action: 'talk', id: 'edda' });
    assert.ok(r.talk?.goal);
  }
});

test('three things fit, and one is enough to go on', () => {
  const full = start(at(1, 1));
  for (const id of ['garagefuse', 'garagediesel', 'bakerysack']) { const { r, put, step } = full; put(r.at(story.objects[id].at)); for (const z of [...full.w.zombies.keys()]) full.w.zombies.delete(z); r.handle(r.player, { action: 'use', id }); step(1.7); }
  assert.equal(full.r.goal.id, 'home');
  const one = start(at(1, 1));
  for (const z of [...one.w.zombies.keys()]) one.w.zombies.delete(z);
  one.put(one.r.at('bakery')); one.r.handle(one.r.player, { action: 'use', id: 'bakerysack' }); one.step(1.3);
  assert.equal(one.r.goal.id, 'loot');
  one.put(one.r.at('yard')); one.step(0.2);
  assert.notEqual(one.r.goal.id, 'loot');
});

test('death in a siege: back at the last goal with the same things and the whole yard', () => {
  const first = start(at(3, 0));
  first.put(first.r.people.miriam);
  first.r.handle(first.r.player, { action: 'talk', id: 'miriam' }); first.r.handle(first.r.player, { action: 'answer', n: 1 });
  const { r, w, step } = first;
  assert.equal(r.goal.id, 'hold');
  const bullets = () => r.player.belt.filter((s) => s?.id === 'bullet').reduce((n, s) => n + s.qty, 0);
  const had = bullets(), walls = [...w.structures.values()].filter((s) => s.type === 'wall').length;
  step(12);
  for (const s of [...w.structures.values()].filter((x) => x.type === 'wall').slice(0, 9)) w.structures.delete(s.id);
  r.player.belt[0] = null;
  applyDamage(r.player, 1e6);
  step(6);
  assert.equal(r.goal.id, 'hold'); assert.ok(!r.player.dead && w.humans.has(r.player.id));
  assert.equal(bullets(), had);
  assert.equal([...w.structures.values()].filter((s) => s.type === 'wall').length, walls);
  assert.equal(r.waves.i, 0);
});

test('a checkpoint is plain JSON and brings everything back', () => {
  const a = start(at(5, 0, { flags: { power: true, subject: true, alltrials: true }, bag: { recorder: 1, coil: 1 }, notes: ['x'] }));
  a.r.begin();
  const b = start(JSON.parse(JSON.stringify(a.saves.at(-1))));
  assert.equal(b.r.goal.id, 'listen'); assert.deepEqual(b.r.state.bag, a.r.state.bag); assert.deepEqual(b.r.state.secret, a.r.state.secret);
  assert.ok(b.r.subject?.held);
});

test('named people go down and get up again', () => {
  const { r, w, step } = start(at(3, 1));
  const t = r.people.tilo;
  applyDamage(t, 1e6);
  assert.ok(!t.dead && t.hp === 1 && t.knocked);
  assert.ok(!w.prey().includes(t), 'left alone while down');
  for (const z of [...w.zombies.keys()]) w.zombies.delete(z);
  r.waves.wait = 99; step(13);
  assert.ok(!t.knocked && t.hp > 30 && !t.dead);
});

test('the trials can be solved from their readings alone', () => {
  for (let i = 0; i < 40; i++) {
    const { secret } = freshState(story);
    const calm = (t) => { for (let k = 0; k < 8 * 15; k++) t.tick(DT); };
    const one = new Trial('threshold', secret);
    let hit = null;
    for (let p = PITCH.MIN; p <= PITCH.MAX && !hit; p += 20) { if (/walks to the bars/.test(one.play({ pitch: p, loud: 2, speaker: 'left' }))) hit = p; calm(one); }
    for (const p of hit ? [hit] : []) one.play({ pitch: p, loud: 2, speaker: 'right' });
    assert.ok(one.solved && Math.abs(hit - secret.draw) <= 20, `draw ${secret.draw}, found ${hit}`);
    const two = new Trial('silence', secret);
    two.play({ dark: true, hush: true, loud: 2 }); calm(two); two.play({ dark: true, hush: true, thumper: true, loud: 2 });
    assert.ok(two.solved);
    const three = new Trial('counter', secret);
    for (let p = PITCH.MIN; p <= PITCH.MAX && !three.solved; p += 10) { while (!three.solved && /corner/.test(three.play({ pitch: p, loud: 2 }))) calm(three); calm(three); }
    assert.ok(three.solved && !three.broke, `counter ${secret.counter}`);
  }
});

test('pushed too hard it breaks out, and the trial can be run again', () => {
  const { r, w, step, put } = start(at(2, 2, { flags: { subject: true, delivered: true } }));
  put(r.at('desk'));
  for (let i = 0; i < 12 && !r.trial.broke; i++) r.handle(r.player, { action: 'play', pitch: r.state.secret.draw, loud: 5, speaker: 'left' });
  assert.ok(r.trial.broke); step(0.2);
  const z = r.subject;
  assert.ok(!z.held);
  applyDamage(z, 1e6); step(100);
  assert.ok(r.subject !== z && r.subject.held && !r.trial.broke && !r.trial.solved);
  assert.equal(r.goal.id, 'threshold');
});

test('a lure calls zombies, the repeller keeps them off and wears out', () => {
  const { r, w, step, put } = start(at(3, 1, { tools: { lure: 1, repeller: 1 } }));
  for (const p of Object.values(r.people)) w.humans.delete(p.id); // the lookouts would shoot it
  r.waves.wait = 999;
  const yard = r.at('road');
  Object.assign(r.player, { x: yard.x, y: yard.y, z: yard.z, yaw: 0, god: true });
  const z = Object.assign(spawnZombie(w, null, yard.x + 9, yard.z), { y: yard.y, relentless: true });
  r.handle(r.player, { action: 'tool', tool: 'lure' });
  Object.assign(r.player, { x: yard.x - 8 });
  step(8);
  const l = r.tools.lures[0];
  assert.ok(Math.hypot(z.x - l.x, z.z - l.z) < 1.6, 'at the lure, not at the player');
  assert.equal(r.state.tools.lure, 0);
  r.tools.lures = [];
  Object.assign(z, { x: r.player.x + 2, z: r.player.z });
  r.handle(r.player, { action: 'tool', tool: 'repeller' });
  step(3);
  assert.ok(Math.hypot(z.x - r.player.x, z.z - r.player.z) > 5);
  const long = r.tools.repel.until; step(9);
  r.handle(r.player, { action: 'tool', tool: 'repeller' });
  assert.ok(r.tools.repel.until - w.time < 8 * 0.86 && long);
});

// Played from beginning to end: story.play.test.js
import { parsePick, parseTrial } from '../server/story/llmPilot.js';

test('a model answer is read strictly, and nonsense is not an answer', () => {
  assert.deepEqual(parsePick('2|Because he knows.', 3), { pick: 1, why: 'Because he knows.' });
  assert.equal(parsePick('7|too far', 3), null); assert.equal(parsePick('I think we should leave', 3), null);
  assert.deepEqual(parseTrial('pitch=150 loud=2 speaker=right|Closer.', 'trial-threshold'), { trial: { pitch: 150, loud: 2, speaker: 'right' }, why: 'Closer.' });
  assert.equal(parseTrial('lamp=off pen=muffled source=thumper loud=9|x', 'trial-silence').trial.loud, 5);
  assert.equal(parseTrial('louder please', 'trial-counter'), null);
});

test('the second trial says which half is missing', () => {
  const t = new Trial('silence', freshState(story).secret);
  assert.match(t.play({ dark: true, hush: true, thumper: true, loud: 2 }), /Now the speaker/);
  assert.match(t.play({ dark: true, hush: true, loud: 2 }), /through the ground/);
  assert.ok(t.solved);
});

// ---- the silo, its lock and its people ----

test('two floors, joined by stairs, and one ladder out of the old shaft', () => {
  const b = generateStoryWorld(story.seed).buildings.silo;
  assert.equal(b.vox.plan.length, 2); assert.equal(b.vox.stairs.length, 2);
  const { w } = start(), ladders = [...w.structures.values()].filter((s) => s.type === 'ladder');
  assert.equal(ladders.length, 1);
  const { x0, x1, z0, z1 } = SILO.SHAFT, [l] = ladders;
  assert.ok(l.x > x0 && l.x < x1 && l.z > z0 && l.z < z1);
});

test('the lock lets one through, and only as far as the shutters allow', () => {
  const { r, w, step, put } = start(at(2, 1));
  put(r.at('levers')); r.player.god = true;
  const pull = (what) => r.handle(r.player, { action: 'lock', what }), n = () => r.lock.count();
  pull('outer'); pull('horn');
  for (let i = 0; i < 60 && !n().chamber; i++) step(0.5);
  assert.ok(n().chamber >= 1, JSON.stringify(n()));
  assert.equal(n().pen, 0, 'the inner shutter holds');
  for (let i = 0; i < 10 && r.lock.outer; i++) { pull('outer'); step(0.3); }
  pull('horn');
  assert.equal(r.lock.outer, false); step(6);
  const inside = n().chamber;
  assert.equal(inside, 1, 'they come one by one'); assert.equal(n().pen, 0);
  pull('inner'); step(6);
  assert.ok(n().pen >= 1, 'through to the pen');
  for (let i = 0; i < 10 && r.lock.inner; i++) { pull('inner'); step(0.3); }
  step(0.5);
  assert.equal(r.goal.id, 'threshold'); assert.ok(r.subject?.held);
});

// Somebody who knows nothing about the gates and only does what the goal text says.
const LEVER_WORDS = [[/horn/i, 'horn'], [/outer gate/i, 'outer'], [/inner gate/i, 'inner']];
function obey(r, text) {
  if (/^Wait/.test(text)) return;
  const order = text.split(': ').at(-1), l = r.lock;
  for (const [re, what] of LEVER_WORDS) if (re.test(order)) {
    const up = what === 'horn' ? /sound/i.test(order) : new RegExp(`raise the ${what}|${what} gate up`, 'i').test(order);
    if (l[what] !== up) r.handle(r.player, { action: 'lock', what });
  }
}
function follow({ r, step }, secs = 240) {
  const seen = [];
  for (let t = 0; t < secs && r.goal.id === 'catch'; t += 0.5) {
    const { text } = r.view().goal;
    if (seen.at(-1) !== text) seen.push(text);
    for (const z of r.world.zombies.values()) if (z.freed && /broken out: kill it/.test(text)) applyDamage(z, 1e6);
    obey(r, text); step(0.5);
  }
  return seen;
}
const atLevers = () => { const s = start(at(2, 1)); s.put(s.r.at('levers')); s.r.player.god = true; return s; };

test('the catch: whoever only follows the goal text catches one, and is told what becomes of it', () => {
  const s = atLevers(), seen = follow(s);
  assert.equal(s.r.goal.id, 'threshold', seen.join(' | '));
  const steps = ['Sound the horn and raise the outer gate', 'One is in the chamber: outer gate down', 'Inner gate up', 'It is in the cage: inner gate down'];
  assert.deepEqual(seen.filter((t) => steps.includes(t)), steps, seen.join(' | '));
  assert.equal(s.r.view().message.text, 'Emre and Henning put the collar on it.');
  assert.ok(![...s.w.zombies.values()].some((z) => z.freed));
});

test('the catch: the goal text names the next step in every state of gates, horn and dead', () => {
  const { r, w } = atLevers(), l = r.lock, { chamber, pen, wait } = l.places;
  const text = (levers, inChamber, inPen, loose = 0, outside = 0) => {
    w.zombies.clear();
    Object.assign(l, { outer: levers.includes('o'), inner: levers.includes('i'), hornUntil: levers.includes('h') ? w.time + 30 : 0 });
    for (const [n, p] of [[inChamber, chamber], [inPen, pen], [outside, wait]]) for (let k = 0; k < n; k++) Object.assign(spawnZombie(w, null, p.x, p.z), { y: p.y, lane: true });
    for (let k = 0; k < loose; k++) Object.assign(spawnZombie(w, null, pen.x - 4.5, pen.z), { y: pen.y, freed: true });
    return r.view().goal.text;
  };
  for (const [levers, c, p, want, loose, outside] of [
    ['', 0, 0, 'Sound the horn and raise the outer gate'],
    ['h', 0, 0, 'Raise the outer gate'],
    ['o', 0, 0, 'Sound the horn'],
    ['ho', 0, 0, 'Wait until one of them is in the chamber'],
    ['ho', 0, 0, 'Wait until one of them is in the chamber', 0, 2],
    ['o', 0, 0, 'Wait until they have gone back into the caves', 0, 2],
    ['', 0, 0, 'Wait until they have gone back into the caves', 0, 2],
    ['ho', 1, 0, 'One is in the chamber: outer gate down'],
    ['o', 1, 0, 'One is in the chamber: outer gate down'],
    ['', 1, 0, 'Inner gate up'],
    ['h', 1, 0, 'Inner gate up'],
    ['i', 1, 0, 'Wait until it is in the cage'],
    ['i', 0, 1, 'It is in the cage: inner gate down'],
    ['oi', 0, 1, 'It is in the cage: inner gate down'],
    ['i', 0, 0, 'The chamber is empty: inner gate down'],
    ['oi', 0, 0, 'Both gates are up: inner gate down'],
    ['hoi', 1, 0, 'Both gates are up: outer gate down'],
    ['hoi', 2, 0, 'Both gates are up: inner gate down'],
    ['i', 2, 0, 'More than one is in the chamber: inner gate down'],
    ['ho', 2, 0, 'More than one is in the chamber: silence the horn'],
    ['h', 2, 0, 'More than one is in the chamber: silence the horn'],
    ['', 2, 0, 'More than one is in the chamber: outer gate up, let them leave'],
    ['o', 2, 0, 'Wait until only one is left in the chamber'],
    ['', 0, 1, 'One has broken out: kill it', 1],
    ['oi', 0, 1, 'One has broken out: inner gate down, then kill it', 1],
  ]) assert.equal(text(levers, c, p, loose, outside), want, `${levers || 'all down'}, chamber ${c}, cage ${p}, loose ${loose || 0}`);
});

test('the catch: after a mistake the goal text still leads to one in the cage', () => {
  const mistakes = {
    'both gates up': (r) => { for (const what of ['horn', 'outer', 'inner']) r.handle(r.player, { action: 'lock', what }); return 40; },
    'more than one in the chamber': (r) => { for (const what of ['horn', 'outer']) r.handle(r.player, { action: 'lock', what }); return 35; },
    'the horn silenced too early': (r, step) => { for (const what of ['horn', 'outer']) r.handle(r.player, { action: 'lock', what }); for (let i = 0; i < 80 && !r.lock.count().chamber; i++) step(0.5); r.handle(r.player, { action: 'lock', what: 'horn' }); return 3; },
  };
  for (const [name, make] of Object.entries(mistakes)) {
    const s = atLevers();
    s.step(make(s.r, s.step));
    const seen = follow(s);
    assert.equal(s.r.goal.id, 'threshold', `${name}: ${seen.join(' | ')}`);
  }
});

test('too many in the pen: the rest gets out, and the goal stays open until they are dealt with', () => {
  const { r, w, step } = start(at(2, 1));
  r.player.god = true;
  const pen = r.at('pen');
  for (const dz of [-0.6, 0.6]) Object.assign(spawnZombie(w, null, pen.x, pen.z + dz), { y: pen.y, lane: true });
  step(0.2);
  const free = [...w.zombies.values()].find((z) => z.freed);
  assert.ok(free && r.goal.id === 'catch');
  applyDamage(free, 1e6); step(0.4);
  assert.equal(r.goal.id, 'threshold');
});

test('the dead of the caves stay there and leave everybody alone', () => {
  const { r, w, step, put } = start(at(2, 1));
  put(r.at('levers')); r.player.god = true;
  const was = [...w.zombies.values()].map((z) => ({ z, x: z.x, y: z.z, far: 0 }));
  assert.equal(was.filter(({ z }) => z.cave).length, 5);
  for (let i = 0; i < 120; i++) {
    step(0.5);
    for (const q of was) {
      q.far = Math.max(q.far, Math.hypot(q.z.x - q.x, q.z.z - q.y));
      assert.ok(q.z.x > 16.5 && q.z.state !== 'chase' && !w.isSolid(q.z.x, q.z.z, false, true, q.z.y), `${q.z.x},${q.z.z} ${q.z.state}`);
    }
  }
  assert.ok(was.filter((q) => q.far > 2).length >= 3, was.map((q) => q.far.toFixed(1)).join(' '));
  assert.equal([...w.zombies.values()].length, 5);
});

test('there are always enough to catch', () => {
  const { r, w, step, put } = start(at(2, 1));
  put(r.at('levers')); r.player.god = true;
  for (const z of w.zombies.values()) applyDamage(z, 1e6);
  step(0.3);
  for (const z of w.zombies.values()) assert.ok(Math.hypot(z.x - 16.5, z.z - 13.25) > 8, 'none out of thin air in front of the gate');
  step(4.7);
  assert.ok([...w.zombies.values()].filter((z) => z.cave && z.hp > 0).length >= 4);
});

test('the caught one stands in the cell of the laboratory, and outside its bars once it breaks out', () => {
  const { r, w, step, put } = start(at(2, 1));
  put(r.at('levers'));
  const pen = r.at('pen'), cell = r.at('cell');
  Object.assign(spawnZombie(w, null, pen.x, pen.z), { y: pen.y, lane: true });
  step(0.2);
  assert.equal(r.goal.id, 'threshold');
  for (let t = 0; t < 100 && !r.state.flags.delivered; t++) step(1);
  assert.ok(Math.hypot(r.subject.x - cell.x, r.subject.z - cell.z) < 1 && Math.abs(r.subject.y - cell.y) < 0.1);
  put(r.at('desk'));
  for (let i = 0; i < 12 && !r.trial.broke; i++) r.handle(r.player, { action: 'play', pitch: r.state.secret.draw, loud: 5, speaker: 'left' });
  r.player.god = true; r.tick(DT);
  const z = r.subject;
  assert.ok(!z.held && r.lock.cell, 'the door is open');
  step(6);
  assert.ok(z.x < 34.5 && z.x > 24 && !w.isSolid(z.x, z.z, false, false, z.y));
});

test('a gate does not come down on anybody, not even at its edge', () => {
  const { r, w, put } = start(at(2, 1)), { pen, gateOut, gateIn } = r.lock.places;
  put(r.at('levers'));
  for (const [what, x] of [['outer', gateOut], ['inner', gateIn]]) for (const z of [11.6, 13.25, 14.6]) {
    r.lock[what] = true; r.lock.apply();
    const body = Object.assign(spawnZombie(w, null, x, z), { y: pen.y, lane: true });
    assert.match(String(r.lock.pull(what)), /right under it/, `${what} at ${z}`);
    w.zombies.delete(body.id);
    assert.equal(r.lock.pull(what), null);
  }
});

test('nobody gets out of the caves while a gate or the cage is shut', () => {
  const { r, w } = start(at(2, 1)), from = { kind: 'human', ...r.at('ramp') }, to = r.at('levers');
  const way = (outer, inner, cage) => { Object.assign(r.lock, { outer, inner, cage }); r.lock.apply(); return findHumanPath(w, from, to.x, to.z, to.y).done; };
  assert.ok(!way(false, false, false)); assert.ok(!way(false, true, true)); assert.ok(!way(true, false, true)); assert.ok(!way(true, true, false));
  assert.ok(way(true, true, true), 'and all of them do once everything is open');
});

test('the levers are out of reach from anywhere else', () => {
  const { r } = start(at(2, 1));
  r.handle(r.player, { action: 'lock', what: 'outer' });
  assert.equal(r.lock.outer, false);
});

test('people walk about, stay out of walls, and can be found when they are wanted', () => {
  const { r, w, step } = start(at(0, 1));
  const was = Object.fromEntries(Object.entries(r.people).map(([k, p]) => [k, { x: p.x, z: p.z, far: 0, way: 0 }]));
  for (let t = 0; t < 90; t += 0.5) {
    step(0.5);
    for (const [k, p] of Object.entries(r.people)) {
      const q = was[k]; q.way += Math.hypot(p.x - (q.lx ?? p.x), p.z - (q.lz ?? p.z)); q.lx = p.x; q.lz = p.z; q.far = Math.max(q.far, Math.hypot(p.x - q.x, p.z - q.z));
      assert.ok(!w.isSolid(p.x, p.z, false, true, p.y), `${k} stands in a wall`);
      if (k === 'henning') assert.ok(Math.hypot(p.x - p.home.x, p.z - p.home.z) < 4, 'the one who is wanted stays near his place');
    }
  }
  const way = Object.values(was).map((q) => q.way);
  assert.ok(way.every((d) => d > 1.5), `everybody moves: ${way.map((d) => d.toFixed(0))}`);
  assert.ok(Object.values(was).filter((q) => q.far > 6).length >= 3, 'and some go for a longer walk');
});

test('a full chamber empties again when the horn falls silent', () => {
  const { r, w, step, put } = start(at(2, 1));
  put(r.at('levers')); r.player.god = true;
  const c = r.lock.places.chamber;
  for (const [dx, dz] of [[-1, -1], [1, 0], [0, 1]]) Object.assign(spawnZombie(w, null, c.x + dx, c.z + dz), { y: c.y, lane: true });
  r.handle(r.player, { action: 'lock', what: 'outer' });
  step(25);
  assert.deepEqual([r.lock.count().chamber, r.lock.count().tunnel], [0, 0], JSON.stringify(r.lock.count()));
});

// ---- voices ----
import { pickVoice, spoken } from '../shared/voicelines.js';

test('everybody keeps a voice of their own, of the right kind where there is one', () => {
  const v = (name, lang = 'en-GB') => ({ name, lang });
  const voices = [v('Daniel'), v('Samantha', 'en-US'), v('Karen', 'en-AU'), v('Thomas', 'fr-FR'), v('Google UK English Male'), v('Moira', 'en-IE')];
  for (const id of Object.keys(story.cast)) {
    const c = story.cast[id], female = /female/.test(c.look), a = pickVoice(voices, c.name, female);
    assert.deepEqual(a, pickVoice(voices, c.name, female), 'the same every time');
    assert.match(a.voice.name, female ? /Samantha|Karen|Moira/ : /Daniel|Male/, c.name);
  }
  assert.notEqual(pickVoice(voices, 'Tilo Wirth', false).pitch, pickVoice(voices, 'Henning Kroll', false).pitch);
  const none = pickVoice([v('Only One')], 'Miriam Osei', true);
  assert.ok(none.voice && none.pitch > 1.15, 'no woman among them: a higher pitch');
  assert.equal(pickVoice([], 'Ada', true).voice, null);
  assert.equal(spoken('Hm. (She looks away.) "Today."'), 'Hm. Today.');
});
