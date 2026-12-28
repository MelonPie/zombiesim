// Searching containers. The server owns all of it: how long a search takes, what
// turns up, and who gets it — so two players at one fridge can't both walk away
// with the same medkit.
//
// State on the World:
//   searches        humanId -> { b, c, t, quick }   searches in progress
//   openContainers  humanId -> { b, c }             who has which loot window open
//   containerItems  containerId -> [[itemId, qty]]  what is left in an opened one
//   containerUpdates humanId -> { containerId, items|null }  to send this tick
//
// `containerItems` deliberately lives beside the layout rather than on the
// container record: the layout is sent to every client, the loot must not be.
//
// A story stocks its containers in advance (story/stock.js): one with an entry in `containerItems`
// is not rolled again when it is searched, and one stocked with nothing is mere furniture.

import { PLAYER, SEARCH } from '../shared/constants.js';
import { isMaterial } from '../shared/items.js';
import { CART_BONUS } from '../shared/yard.js';
import { owns } from './yard.js';
import { openStore, closeStore, tickStores, inStorage, isOpenStore } from './stash.js';

const itemsOf = (w, c) => w.containerItems.get(c.id) || [];
const isEmpty = (w, c) => (!!c.searched || w.containerItems.has(c.id)) && !itemsOf(w, c).length;

function inReach(w, h, b, c) {
  const p = w._containerWorld(b, c);
  return (h.x - p.x) ** 2 + (h.z - p.z) ** 2 <= PLAYER.INTERACT_RANGE ** 2 * 1.5 && w.atHand(h, p.y);
}

// Doors stand open while someone looks inside, and for good once it is empty. With
// things left in it, it shuts again (report pnr2s).
const isOpen = (w, c) => !!c.searched && (!itemsOf(w, c).length || isOpenStore(w, c.id) || [...w.openContainers.values()].some((o) => o.c === c));

const show = (w, h, c) => w.containerUpdates.set(h.id, { containerId: c.id, items: itemsOf(w, c).map((i) => [...i]) });

export function containerState(w, c) {
  return { id: c.id, searched: !!c.searched, open: isOpen(w, c), empty: isEmpty(w, c) };
}

// Begin (hold) searching. A container that is already open skips the wait.
export function startSearch(w, h, msg) {
  if (h.dead) return;
  const b = w.buildings[msg.buildingId];
  const c = b?.containers.find((x) => x.id === msg.containerId);
  if (!c || !inReach(w, h, b, c)) return;
  if (h.controller && inStorage(w, b, c)) { openStore(w, h, c.id); return; } // storage of a base, empty or not
  if (isEmpty(w, c)) return;
  const s = { b, c, t: SEARCH.TIME, quick: !!msg.quick };
  if (c.searched) finish(w, h, s); else w.searches.set(h.id, s);
}

// Two rolls can land on the same item.
export function addUp(rolled) {
  const merged = new Map();
  for (const [id, qty] of rolled) merged.set(id, (merged.get(id) || 0) + qty);
  return [...merged];
}

function finish(w, h, { b, c, quick }) {
  w.searches.delete(h.id);
  if (!h.controller && inStorage(w, b, c)) return; // somebody was quicker, and it is a base's now
  if (!c.searched) {
    c.searched = true;
    if (!w.containerItems.has(c.id)) w.containerItems.set(c.id, addUp(w._rollLoot(c.type)));
    w.dirty = true;
  }
  if (quick) { take(w, h, c, null); return; }
  closeStore(w, h);
  w.openContainers.set(h.id, { b, c });
  w.dirty = true;
  show(w, h, c);
}

// Move one stack (or, with itemId null, everything) to the player.
function take(w, h, c, itemId) {
  const items = itemsOf(w, c);
  let taken = itemId === null ? items : items.filter(([id]) => id === itemId);
  if (!taken.length) return;
  w.containerItems.set(c.id, items.filter((i) => !taken.includes(i)));
  const cart = h.controller && !c.stored && (h.inventory?.handcart > 0 || (h.belt || []).some((s) => s?.id === 'handcart'));
  const more = h.controller && !c.stored ? Math.max(cart ? CART_BONUS : 0, owns(h, 'carry') * 0.02) : 0;
  // a quarter more fits on a cart; the fraction is a matter of luck
  if (more) taken = taken.map(([id, n]) => [id, isMaterial(id) ? Math.floor(n * (1 + more) + Math.random()) : n]);
  for (const [id, qty] of taken) w.addPlayerMaterial(h, id, qty);
  w.events.push({ kind: 'scavenge', containerId: c.id, loot: taken, by: h.id });
  if (!itemsOf(w, c).length) w.dirty = true; // now empty: the prompt goes for everyone
  refreshContainer(w, c);
}
// What is in it has changed: everybody with its loot window open sees that.
export function refreshContainer(w, c) {
  for (const [id, o] of w.openContainers) {
    const viewer = o.c === c && w.humans.get(id);
    if (viewer) show(w, viewer, c);
  }
}

export function takeFromContainer(w, h, msg) {
  const o = w.openContainers.get(h.id);
  if (!o || h.dead || o.c.id !== msg.containerId || !inReach(w, h, o.b, o.c)) return;
  if (msg.all) take(w, h, o.c, null);
  else if (typeof msg.itemId === 'string') take(w, h, o.c, msg.itemId);
}

// Per tick: run the timers, and drop anyone who died, left or walked off.
export function tickSearches(w, dt) {
  tickStores(w);
  for (const [id, s] of w.searches) {
    const h = w.humans.get(id);
    if (!h || h.dead || !inReach(w, h, s.b, s.c)) { w.searches.delete(id); continue; }
    s.t -= dt;
    if (s.t <= 0) finish(w, h, s);
  }
  for (const [id, o] of w.openContainers) {
    const h = w.humans.get(id);
    if (h && !h.dead && inReach(w, h, o.b, o.c)) continue;
    closeContainer(w, id);
    if (h) w.containerUpdates.set(id, { containerId: o.c.id, items: null });
  }
}

export function closeContainer(w, humanId) {
  if (w.openContainers.delete(humanId)) w.dirty = true; // its doors may shut
}

// The connection is gone: forget this body without telling anyone.
export function leaveContainers(w, h) {
  w.searches.delete(h.id);
  closeContainer(w, h.id);
  closeStore(w, h);
  w.containerUpdates.delete(h.id);
}
