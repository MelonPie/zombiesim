import { oldTown } from './oldTown.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../server/World.js';
import { makeHuman } from '../server/Survivor.js';
import { localToWorld } from '../shared/worldgen.js';
import { SEARCH } from '../shared/constants.js';

// Container searching: hold to search (server-timed), then either a loot window
// (contents stay in the container until taken) or quick search (all at once).

function setup({ players = 1, items = [['wood', 3], ['nails', 5]] } = {}) {
  const w = new World(999, { layout: oldTown(999), layout: oldTown(999) });
  const b = Object.values(w.buildings)[0];
  const c = b.containers[0];
  const at = localToWorld(b, c.lx, c.lz);
  const humans = Array.from({ length: players }, () => makeHuman(w, { x: at.x, z: at.z, faction: true }));
  w._rollLoot = () => items.map((i) => [...i]);
  const ref = { buildingId: b.id, containerId: c.id };
  const wait = (s) => { for (let t = 0; t < s; t += 0.1) w.tickSearches(0.1); };
  return { w, b, c, at, humans, h: humans[0], ref, wait };
}
const inv = (h, id) => h.inventory?.[id] || 0;

test('a search takes SEARCH.TIME, then opens the container and shows its contents', () => {
  const { w, c, h, ref, wait } = setup();
  w.handleSearch(h, ref);
  wait(SEARCH.TIME - 0.3);
  assert.equal(c.searched, false, 'not open yet');
  wait(0.5);
  assert.equal(c.searched, true);
  assert.deepEqual(w.containerUpdates.get(h.id), { containerId: c.id, items: [['wood', 3], ['nails', 5]] });
  assert.equal(inv(h, 'wood'), 0, 'nothing taken until the player picks it');
});

test('releasing E, walking away or dying leaves the container unsearched', () => {
  for (const interrupt of [
    (w, h) => w.handleSearchStop(h),
    (w, h) => { h.x += 50; },
    (w, h) => { h.dead = true; },
    (w, h) => { w.humans.delete(h.id); },
  ]) {
    const { w, c, h, ref, wait } = setup();
    w.handleSearch(h, ref);
    wait(0.5);
    interrupt(w, h);
    wait(SEARCH.TIME + 1);
    assert.equal(c.searched, false);
    assert.equal(w.searches.size, 0);
  }
});

test('a search out of range never starts', () => {
  const { w, c, h, ref, wait } = setup();
  h.x += 100;
  w.handleSearch(h, ref);
  wait(SEARCH.TIME + 0.5);
  assert.equal(c.searched, false);
});

test('taking one item leaves the rest for anyone, without a second search', () => {
  const { w, c, humans: [a, b], ref, wait } = setup({ players: 2 });
  w.handleSearch(a, ref);
  wait(SEARCH.TIME + 0.2);
  w.handleTake(a, { containerId: c.id, itemId: 'wood' });
  assert.equal(inv(a, 'wood'), 3);
  w.handleCloseContainer(a);

  w.handleSearch(b, ref); // opens at once
  assert.deepEqual(w.containerUpdates.get(b.id).items, [['nails', 5]]);
  w.handleTake(b, { containerId: c.id, all: true });
  assert.equal(inv(b, 'nails'), 5);
  assert.equal(w.containerState(c).empty, true);
});

test('two players grabbing the same item: exactly one gets it, both windows update', () => {
  const { w, c, humans: [a, b], ref, wait } = setup({ players: 2 });
  w.handleSearch(a, ref);
  w.handleSearch(b, ref);
  wait(SEARCH.TIME + 0.2);
  w.containerUpdates.clear();
  w.handleTake(a, { containerId: c.id, itemId: 'wood' });
  w.handleTake(b, { containerId: c.id, itemId: 'wood' });
  assert.equal(inv(a, 'wood') + inv(b, 'wood'), 3);
  for (const h of [a, b]) assert.deepEqual(w.containerUpdates.get(h.id).items, [['nails', 5]]);
});

test('quick search hands everything over and opens no window', () => {
  const { w, c, h, ref, wait } = setup();
  w.handleSearch(h, { ...ref, quick: true });
  wait(SEARCH.TIME + 0.2);
  assert.equal(inv(h, 'wood'), 3);
  assert.equal(inv(h, 'nails'), 5);
  assert.equal(w.openContainers.size, 0);
  assert.equal(w.containerState(c).empty, true);
  const e = w.events.find((x) => x.kind === 'scavenge');
  assert.deepEqual(e.loot, [['wood', 3], ['nails', 5]]);
});

test('an emptied container cannot be searched again', () => {
  const { w, h, ref, wait } = setup();
  w.handleSearch(h, { ...ref, quick: true });
  wait(SEARCH.TIME + 0.2);
  w.handleSearch(h, { ...ref, quick: true });
  wait(SEARCH.TIME + 0.2);
  assert.equal(inv(h, 'wood'), 3, 'no second helping');
});

test('walking away closes the window and blocks further takes', () => {
  const { w, c, h, ref, wait } = setup();
  w.handleSearch(h, ref);
  wait(SEARCH.TIME + 0.2);
  h.x += 50;
  w.handleTake(h, { containerId: c.id, all: true });
  assert.equal(inv(h, 'wood'), 0, 'out of reach');
  wait(0.2);
  assert.equal(w.openContainers.size, 0);
  assert.deepEqual(w.containerUpdates.get(h.id), { containerId: c.id, items: null });
});

test('a player leaving with a container open does not linger as a viewer', () => {
  const { w, h, ref, wait } = setup();
  w.handleSearch(h, ref);
  wait(SEARCH.TIME + 0.2);
  w.leaveContainers(h);
  assert.equal(w.openContainers.size, 0);
  assert.equal(w.containerUpdates.has(h.id), false);
  wait(1);
});

test('bogus takes are ignored', () => {
  const { w, c, h, ref, wait } = setup();
  w.handleTake(h, { containerId: c.id, all: true }); // never opened
  w.handleSearch(h, { buildingId: 'nope', containerId: 'nope' });
  w.handleSearch(h, ref);
  wait(SEARCH.TIME + 0.2);
  w.handleTake(h, { containerId: c.id, itemId: 'rpg' });
  w.handleTake(h, { containerId: 'other', all: true });
  assert.deepEqual(h.inventory || {}, {});
});

test('the world message tells everyone open/empty but never the contents', () => {
  const { w, b, c, h, ref, wait } = setup();
  w.handleSearch(h, ref);
  wait(SEARCH.TIME + 0.2);
  const net = w.netWorld().buildings[b.id].containers.find((x) => x.id === c.id);
  assert.deepEqual(net, { id: c.id, searched: true, open: true, empty: false });
  assert.ok(!JSON.stringify(w.netLayout()).includes('"items"'), 'layout leaks no loot');
});

test('leftovers survive a save; an old save with looted containers loads as emptied', () => {
  const { w, b, c, h, ref, wait } = setup();
  w.handleSearch(h, ref);
  wait(SEARCH.TIME + 0.2);
  w.handleTake(h, { containerId: c.id, itemId: 'wood' });
  const snap = JSON.parse(JSON.stringify(w.snapshot()));
  const w2 = new World(snap.seed, { layout: oldTown(snap.seed), layout: oldTown(snap.seed) });
  w2.applySnapshot(snap);
  const c2 = w2.buildings[b.id].containers.find((x) => x.id === c.id);
  assert.deepEqual(w2.containerState(c2), { id: c.id, searched: true, open: false, empty: false });
  assert.deepEqual(w2.containerItems.get(c.id), [['nails', 5]]);

  for (const x of Object.values(snap.buildings)) x.containers = x.containers.map(({ id }) => ({ id, looted: id === c.id }));
  const w3 = new World(snap.seed, { layout: oldTown(snap.seed), layout: oldTown(snap.seed) });
  w3.applySnapshot(snap);
  const c3 = w3.buildings[b.id].containers.find((x) => x.id === c.id);
  assert.deepEqual(w3.containerState(c3), { id: c.id, searched: true, open: true, empty: true });
  assert.equal(w3.buildings[b.id].containers.find((x) => x.id !== c.id).searched, false);
});

test('a container shuts while something is left in it, and stays open once empty (report pnr2s)', () => {
  const { w, c, h, ref, wait } = setup();
  const open = () => w.containerState(c).open;
  assert.equal(open(), false);
  w.handleSearch(h, ref);
  wait(SEARCH.TIME + 0.2);
  assert.equal(open(), true, 'open while looking inside');
  w.dirty = false;
  w.handleCloseContainer(h);
  assert.equal(open(), false, 'shut again: things are left');
  assert.equal(w.dirty, true, 'everyone is told');
  w.handleSearch(h, ref); // no second search needed
  assert.equal(open(), true);
  const x = h.x; h.x += 50; wait(0.2);
  assert.equal(open(), false, 'walking off shuts it too');
  h.x = x;
  w.handleSearch(h, ref);
  w.handleTake(h, { containerId: c.id, all: true });
  w.handleCloseContainer(h);
  assert.equal(open(), true, 'empty: stays open');
});

test('it stays open until the last one looking inside is gone', () => {
  const { w, c, h, ref, wait } = setup();
  const b = makeHuman(w, { x: h.x, z: h.z, faction: true });
  w.handleSearch(h, ref);
  wait(SEARCH.TIME + 0.2);
  w.handleSearch(b, ref);
  w.handleCloseContainer(h);
  assert.equal(w.containerState(c).open, true);
  w.leaveContainers(b);
  assert.equal(w.containerState(c).open, false);
});
