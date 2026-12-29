// How far loading is, and the hints meanwhile (#79): client/ui/arrival.js, client/ui/hints.js.
import './viewHelpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
const { Arrival, STALL } = await import('../client/ui/arrival.js');
const { HINTS, hintsFor, Deck } = await import('../client/ui/hints.js');
const { ChunkedVoxelWorld } = await import('../client/render/voxelworld.js');
const { WorldView } = await import('../client/render/world.js');
const { flatCtx } = await import('./smoothHelpers.js');

const wait = (a, s) => { for (let i = 0; i < s; i++) a.tick(1); };
const building = () => { const a = new Arrival(); a.downloaded(49, 49); a.connecting(); a.welcomed(); return a; };

test('texts', () => {
  const a = new Arrival();
  a.downloaded(12, 49); assert.equal(a.text, 'Loading… 12 / 49');
  a.connecting(); assert.equal(a.text, 'Connecting…');
  wait(a, 9); assert.equal(a.text, 'Connecting…');
  wait(a, 2); assert.equal(a.text, 'The server does not answer. Still trying…');
  a.welcomed(); a.built(63, 100); assert.equal(a.text, 'Building the world… 63%');
  a.ready(); assert.equal(a.text, 'Click to enter'); assert.equal(a.fill, 1);
});
test('the bar never goes back', () => {
  const a = new Arrival();
  assert.equal(a.fill, 0);
  a.downloaded(49, 98); assert.equal(a.fill, 0.25);
  a.downloaded(98, 98); a.connecting(); assert.equal(a.fill, 0.5);
  a.welcomed(); a.built(10, 20); assert.equal(a.fill, 0.75);
  a.built(12, 40); assert.equal(a.fill, 0.75);
  a.built(40, 40); assert.equal(a.fill, 1);
});
test('stalled after a minute without news', () => {
  const a = new Arrival();
  a.downloaded(3, 49); wait(a, STALL - 1); assert.ok(!a.stalled);
  a.downloaded(3, 49); wait(a, 1); assert.ok(a.stalled, 'the same again is no news');
  const slow = new Arrival();
  for (let i = 0; i < 12; i++) { slow.downloaded(i, 49); wait(slow, 50); assert.ok(!slow.stalled); }
  slow.connecting(); wait(slow, 600); assert.ok(!slow.stalled, 'there is nothing to enter');
  slow.welcomed(); assert.ok(!slow.stalled); slow.built(1, 9); wait(slow, 61); assert.ok(slow.stalled);
});
test('the server away for minutes while building is no reason to go on without the rest', () => {
  const a = building();
  a.built(3, 9); wait(a, 200); a.welcomed(); assert.ok(!a.stalled); assert.equal(a.phase, 'build');
  wait(a, STALL); assert.ok(a.stalled);
});
test('an answer, even a refusal, is no silence', () => {
  const a = new Arrival(); a.connecting(); wait(a, 30); a.answered(); assert.equal(a.text, 'Connecting…');
});
test('only who is ready enters', () => {
  const a = building();
  assert.equal(a.enter(), false); assert.ok(a.up);
  a.ready(); assert.equal(a.enter(), true); assert.ok(!a.up); assert.equal(a.enter(), false);
});
test('a phase does not come twice', () => {
  const a = building();
  a.downloaded(1, 49); assert.equal(a.phase, 'build');
  a.ready(); a.welcomed(); a.connecting(); a.built(1, 9); assert.equal(a.phase, 'ready');
});
test('hints', () => {
  assert.equal(HINTS.all.length, 15);
  for (const [mode, n] of [['survival', 7], ['horde', 6], ['story', 5]]) {
    const all = hintsFor(mode);
    assert.equal(all.length, 15 + n); assert.equal(new Set(all).size, all.length);
    assert.ok(all.every((h) => h && !h.includes('★')));
    assert.deepEqual([...all].sort(), [...HINTS.all, ...HINTS[mode]].sort());
  }
  assert.ok(!hintsFor('horde').some((h) => HINTS.survival.includes(h)));
  assert.notDeepEqual(hintsFor('horde', () => 0), hintsFor('horde', () => 0.99));
});
test('how much of the ground is built', () => {
  const make = () => { const w = new ChunkedVoxelWorld({ add() {}, remove() {} }, flatCtx()); w.setRenderDistanceMeters(32); return w; };
  const all = make();
  all.update({ x: 0, z: 0 }, Infinity);
  const p = all.progress(); assert.ok(p.total > 0); assert.equal(p.done, p.total);
  const some = make(); some._chunkMs = 1000;
  some.update({ x: 0, z: 0 });
  const q = some.progress(); assert.equal(q.total, p.total); assert.ok(q.done < q.total && q.done > 0);
});
test('the trees are one piece more', () => {
  const progress = (view) => WorldView.prototype.progress.call(view), voxelWorld = { progress: () => ({ done: 3, total: 9 }) };
  assert.deepEqual(progress({}), { done: 0, total: 1 }, 'no world yet');
  assert.deepEqual(progress({ voxelWorld, treeView: null }), { done: 4, total: 10 });
  assert.deepEqual(progress({ voxelWorld, treeView: {} }), { done: 3, total: 10 });
  assert.deepEqual(progress({ voxelWorld, treeView: { mesh: {} } }), { done: 4, total: 10 });
});
test('one after the other, none twice before all were there', () => {
  const d = new Deck(['a', 'b', 'c', 'd']);
  let last = null;
  for (let round = 0; round < 50; round++) {
    const got = [0, 1, 2, 3].map(() => d.next());
    assert.equal(new Set(got).size, 4); assert.notEqual(got[0], last); last = got[3];
  }
  assert.equal(new Deck(['only']).next(), 'only'); assert.equal(new Deck([]).next(), undefined);
});

// The connection may drop at any moment: whoever clicked must never end up in a body that still arrives.
const { Net } = await import('../client/net.js');
class Socket {
  constructor(url) { this.url = url; this.readyState = 0; this.sent = []; Socket.all.push(this); }
  send(m) { this.sent.push(JSON.parse(m).t); }
  open() { this.readyState = 1; this.onopen(); }
}
function online() {
  Socket.all = [];
  globalThis.WebSocket = Socket; globalThis.location = { protocol: 'http:', host: 'x' };
  globalThis.document.body = { dataset: {} };
  const net = new Net(); net.arriving = true; net.connect('t', 'n');
  return { net, now: () => Socket.all.at(-1) };
}
test('it tells when it begins to connect', () => {
  const { net } = online(); let n = 0;
  net.on('connecting', () => n++); net.connect(); assert.equal(n, 1);
});
test('connecting says that one is arriving, until one enters', () => {
  const { net, now } = online();
  assert.match(now().url, /&arriving=1/); now().open();
  assert.deepEqual(now().sent, []);
  net.enter(); assert.deepEqual(now().sent, ['enter']);
  net.connect(); assert.doesNotMatch(now().url, /arriving/);
  assert.doesNotMatch((() => { const n = new Net(); n.connect('t', 'n'); return now().url; })(), /arriving/, 'other pages');
});
test('a click while a connection is only being opened is told once it is open', () => {
  const { net, now } = online();
  net.enter(); assert.deepEqual(now().sent, []);
  now().open(); assert.deepEqual(now().sent, ['enter']);
});
