// Crews of players (#77): the rules in server/clans.js. In the code a crew of players is a clan.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Clans, CLAN, clanAction } from '../server/clans.js';
import { World } from '../server/World.js';
import { survivalWorld } from '../server/startOver.js';
import { generateSurvivorWorld } from '../shared/worldgen.js';
import { makeHuman } from '../server/Survivor.js';
import { recruit, claimBody, leaveBody } from '../server/Player.js';
import { restoreSurvivors } from '../server/stationed.js';

const ALL = ['Ann', 'Bob', 'Cleo', 'Tom', 'Eve'];
const copy = (c) => new Clans(JSON.parse(JSON.stringify(c.save())));
// Ann leads Mill Lane, `more` are members in that order
const mill = (...more) => {
  const c = new Clans(); assert.equal(c.found('Ann', 'Mill Lane'), null);
  for (const m of more) { assert.equal(c.invite('Ann', m, ALL, 0), null); assert.equal(c.accept(m, c.of('Ann').id, 1), null); }
  return c;
};
const names = (c, who) => c.of(who)?.members.map((m) => m.name + (m.leader ? '*' : '')).join(' ');

test('founding', () => {
  const c = new Clans();
  for (const bad of ['', '  \n ', 5, null, undefined, {}, { a: 1 }]) assert.equal(c.found('Ann', bad), 'A crew needs a name.');
  assert.equal(c.of('Ann'), null);
  assert.equal(c.found('Ann', '  Mill   Lane '), null);
  assert.equal(c.of('Ann').name, 'Mill Lane'); assert.equal(names(c, 'aNN'), 'Ann*', 'whatever the case');
  assert.equal(c.found('Bob', 'mill lane'), 'There is a crew of that name already.');
  assert.equal(c.found('Ann', 'Other'), 'You are in a crew already.');
  assert.equal(c.found('Bob', 'x'.repeat(500)), null); assert.equal(c.of('Bob').name.length, CLAN.NAME);
  assert.equal(c.found('__proto__', '__proto__'), null); assert.equal(c.of('constructor'), null);
});

test('inviting', () => {
  const c = mill('Bob'), id = c.of('Ann').id;
  assert.equal(c.invite('Bob', 'cleo', ALL, 0), null, 'any member may');
  assert.deepEqual(c.view('Cleo', ALL, 1).invites, [{ id, name: 'Mill Lane', from: 'Bob' }]);
  assert.equal(c.invite('Ann', 'Cleo', ALL, 1), 'Cleo was asked already.');
  assert.equal(c.accept('Tom', id, 1), 'That invitation is no longer open.', 'not Tom\'s');
  assert.equal(c.accept('Cleo', id, 2), null); assert.equal(names(c, 'Ann'), 'Ann* Bob Cleo');
  assert.equal(c.invite('Ann', 'Tom', ['Ann'], 2), 'Tom is not here.');
  assert.equal(c.invite('Ann', 'Cleo', ALL, 2), 'Cleo is in a crew already.');
  assert.ok(c.invite('Ann', 'ann', ALL, 2)); assert.ok(c.invite('Eve', 'Tom', ALL, 2));
  for (const bad of [undefined, null, 5, {}, '__proto__', 'y'.repeat(10000)]) { const no = c.invite('Ann', bad, ALL, 2); assert.ok(no && no.length < 80); }

  assert.equal(c.invite('Ann', 'Tom', ALL, 100), null);
  assert.equal(c.view('Tom', ALL, 161).invites.length, 0);
  assert.equal(c.accept('Tom', id, 161), 'That invitation is no longer open.');
  assert.equal(c.invite('Ann', 'Tom', ALL, 161), null, 'lapsed: once more');
  assert.equal(c.decline('Tom', id, 170), null); assert.equal(c.view('Tom', ALL, 170).invites.length, 0);
  assert.equal(c.invite('Bob', 'Tom', ALL, 200), 'Tom was asked already.');
  assert.equal(c.invite('Bob', 'Tom', ALL, 231), null);
});

test('invitations of two crews', () => {
  const c = mill('Bob'), a = c.of('Ann').id; c.found('Eve', 'Farm'); const e = c.of('Eve').id;
  c.invite('Bob', 'Tom', ALL, 0); c.invite('Eve', 'Tom', ALL, 0);
  assert.equal(c.view('Tom', ALL, 1).invites.length, 2);
  assert.equal(c.accept('Tom', e, 1), null);
  assert.equal(c.view('Tom', ALL, 1).invites.length, 0); assert.ok(c.accept('Tom', a, 1)); assert.equal(c.of('Tom').id, e);
  c.leave('Tom'); assert.ok(c.accept('Tom', a, 1), 'dropped for good');

  c.invite('Bob', 'Cleo', ALL, 1); assert.equal(c.kick('Ann', 'Bob'), null);
  assert.equal(c.accept('Cleo', a, 2), 'That invitation is no longer open.', 'Bob is no member any more');
  c.invite('Ann', 'Cleo', ALL, 3); assert.equal(c.found('Cleo', 'Own'), null); assert.ok(c.accept('Cleo', a, 4)); assert.equal(c.of('Cleo').name, 'Own');
  c.invite('Ann', 'Tom', ALL, 5); c.leave('Ann'); assert.ok(c.accept('Tom', a, 6), 'the crew is gone'); assert.equal(c.of('Tom'), null);
});

test('leaders', () => {
  const c = mill('Bob', 'Tom'), only = 'Only a leader can do that.';
  assert.equal(c.kick('Bob', 'Tom'), only); assert.equal(c.rename('Bob', 'X'), only); assert.equal(c.makeLeader('Bob', 'Bob'), only); assert.equal(c.stepDown('Bob'), only);
  assert.ok(c.kick('Eve', 'Tom')); assert.ok(c.kick('Ann', 'Eve')); assert.ok(c.makeLeader('Ann', {}));
  assert.equal(c.stepDown('Ann'), 'Make somebody else leader first.');
  assert.equal(c.makeLeader('Ann', 'tom'), null); assert.equal(names(c, 'Ann'), 'Ann* Bob Tom*');
  assert.equal(c.kick('Ann', 'Tom'), 'Tom is a leader.');
  assert.equal(c.stepDown('Ann'), null); assert.equal(c.kick('Ann', 'Bob'), only); assert.ok(c.stepDown('Tom'));
  c.found('Eve', 'Farm');
  assert.equal(c.rename('Tom', 'farm'), 'There is a crew of that name already.'); assert.equal(c.rename('Tom', ' '), 'A crew needs a name.');
  assert.equal(c.rename('Tom', 'MILL lane'), null, 'its own name'); assert.equal(c.of('Ann').name, 'MILL lane');
});

test('leaving', () => {
  const c = mill('Bob', 'Tom');
  c.leave('Bob'); c.invite('Ann', 'Bob', ALL, 5); c.accept('Bob', c.of('Ann').id, 5); // Tom is there longer now
  assert.equal(c.leave('Ann'), null); assert.equal(names(c, 'Bob'), 'Tom* Bob');
  assert.ok(c.leave('Ann'));
  const was = c.of('Bob').id; c.leave('Tom'); c.leave('Bob'); assert.equal(c.of('Bob'), null);
  const later = copy(c); assert.equal(later.found('Eve', 'mill lane'), null, 'the name is free');
  assert.notEqual(later.of('Eve').id, was, 'an id never comes back');
});

test('kicked while away', () => {
  const c = mill('Bob'); assert.deepEqual(c.news('Bob'), []);
  c.kick('Ann', 'Bob'); const d = copy(c);
  for (const x of [c, d]) { assert.deepEqual(x.news('bob'), ['You are no longer in Mill Lane.']); assert.deepEqual(x.news('Bob'), []); assert.deepEqual(x.news('Ann'), []); }
});

test('what one sees', () => {
  const c = mill('Bob', 'Tom'); c.makeLeader('Ann', 'Tom');
  const v = c.view('Bob', ['Ann', 'Bob', 'bob', 'Eve', 'Eve', 'Cleo'], 0);
  assert.deepEqual(v.clan.members, [{ name: 'Ann', leader: true, online: true }, { name: 'Tom', leader: true, online: false }, { name: 'Bob', leader: false, online: true }]);
  assert.deepEqual(v.others, ['Cleo', 'Eve']); assert.deepEqual(v.invites, []);
  assert.deepEqual(c.view('Eve', ['Eve', 'Ann'], 0), { clan: null, invites: [], others: [] });
});

test('messages of a page', () => {
  const c = new Clans(), act = (who, msg) => clanAction(c, who, msg, ALL, 0);
  for (const msg of [{}, { action: '__proto__' }, { action: 'constructor' }, { action: 'save' }, { action: {} }, { action: ['found'], name: 'X' }]) assert.equal(act('Ann', msg), undefined);
  assert.equal(act('Ann', { action: 'found', name: 'Mill' }), null);
  assert.equal(act('Bob', { action: 'invite', name: 'Tom', who: 'Ann' }), 'You are in no crew.');
  assert.equal(act('Ann', { action: 'invite', name: 'Bob' }), null); assert.equal(act('Bob', { action: 'accept', id: c.of('Ann').id }), null);
  assert.equal(act('Ann', { action: 'leader', name: 'Bob' }), null); assert.equal(act('Bob', { action: 'stepDown' }), null);
  assert.equal(act('Ann', { action: 'rename', name: 'Hill' }), null); assert.equal(act('Ann', { action: 'kick', name: 'Bob' }), null);
  assert.equal(act('Ann', { action: 'invite', name: 'Tom' }), null); assert.equal(act('Tom', { action: 'decline', id: c.of('Ann').id }), null);
  assert.equal(act('Ann', { action: 'leave' }), null); assert.equal(c.of('Ann'), null);
});

test('never without a leader', () => {
  let s = 77; const rnd = (n) => { s = (s * 1103515245 + 12345) % 2147483648; return Math.floor((s / 2147483648) * n); };
  const who = [...ALL, 'Zoe'], done = {}; let c = new Clans();
  for (let i = 0; i < 2000; i++) {
    const a = who[rnd(6)], b = who[rnd(6)], some = c.save().clans, id = some[rnd(some.length || 1)]?.id;
    const action = ['found', 'rename', 'invite', 'invite', 'invite', 'accept', 'accept', 'accept', 'decline', 'leader', 'stepDown', 'kick', 'leave'][rnd(13)];
    const name = ['found', 'rename'].includes(action) ? ['Mill', 'mill', 'Farm', 'Hill', 'Lake'][rnd(5)] : b;
    if (clanAction(c, a, { action, name, id }, who, i) === null) done[action] = (done[action] || 0) + 1;
    if (i % 100 === 0) c = copy(c);
    const { clans } = c.save(), all = clans.flatMap((k) => k.members.map((m) => m.name));
    for (const k of clans) assert.ok(k.members.length && k.members.some((m) => m.leader), `step ${i} ${action}`);
    assert.equal(new Set(all).size, all.length); assert.equal(new Set(clans.map((k) => k.name.toLowerCase())).size, clans.length);
  }
  assert.equal(Object.keys(done).length, 9, JSON.stringify(done));
});

const make = (more = {}) => new World(7, { layout: generateSurvivorWorld(7, 't', false), wanderers: false, migration: false, water: false, populate: false, bases: true, ...more });
test('saved with the world', () => {
  const w = make({ clans: true }); w.clans.found('Ann', 'Mill Lane');
  const snap = JSON.parse(JSON.stringify(w.snapshot())), v = make({ clans: true });
  v.applySnapshot(snap); assert.equal(v.clans.of('Ann').name, 'Mill Lane');
  delete snap.clans; v.applySnapshot(snap); assert.equal(v.clans.of('Ann'), null);
  const none = make(); assert.equal(none.clans, null); assert.ok(!('clans' in none.snapshot()));
  assert.ok(survivalWorld(7, { layout: generateSurvivorWorld(7, 't', false) }).clans);
});

// ---- who built it, who recruited them ----

const body = (w, name, more = {}) => Object.assign(makeHuman(w, { x: 3, z: 0, faction: true, inventory: { wood: 90, cloth: 90 } }), { controller: `c${name}`, username: name, ...more });
const load = (w) => { const v = make({ clans: true }); v.applySnapshot(JSON.parse(JSON.stringify(w.snapshot()))); const had = new Set(v.humans.keys()); restoreSurvivors(v); return { v, people: [...v.humans.values()].filter((h) => !had.has(h.id)) }; };

test('a marker remembers who built it', () => {
  const w = make({ clans: true }), bases = (x) => [...x.structures.values()].filter((s) => s.type === 'base');
  w.handlePlace(body(w, 'Ann'), { recipeId: 'base', x: 5, z: 0 }); w.handlePlace(body(w, undefined), { recipeId: 'base', x: 60, z: 0 });
  assert.deepEqual(bases(w).map((s) => s.by), ['Ann', undefined]); assert.ok(!('by' in bases(w)[1]));
  assert.doesNotMatch(JSON.stringify(w.netWorld()), /"by"/);
  assert.deepEqual(bases(load(w).v).map((s) => s.by), ['Ann', undefined]);
});

test('a survivor remembers who recruited them, or whose body it was', () => {
  const w = make({ clans: true }), ann = body(w, 'Ann'), s = makeHuman(w, { x: 4, z: 0, wandering: true, name: 'Greta' }); w.groundEntity(ann); w.groundEntity(s);
  assert.equal(s.by, undefined); assert.ok(recruit(w, ann, s.id)); assert.equal(s.by, 'Ann');
  w.events.length = 0; assert.doesNotMatch(JSON.stringify(w.netState()), /"by"/);
  assert.equal(load(w).people.find((h) => h.name === 'Greta').by, 'Ann');
  assert.equal(claimBody(w, 'cBob'), s); assert.equal(s.by, undefined, 'taken over by Bob');
  s.username = 'Bob'; leaveBody(s, w); assert.equal(s.by, 'Bob');
  leaveBody(ann, w); assert.equal(ann.by, 'Ann'); assert.deepEqual(load(w).people.map((h) => h.by).sort(), ['Ann', 'Bob']);
  const old = w.snapshot(); old.survivors = old.survivors.map(({ by, ...o }) => o); const v = make({ clans: true }); v.applySnapshot(old); restoreSurvivors(v);
  assert.ok([...v.humans.values()].every((h) => !('by' in h)));
});
