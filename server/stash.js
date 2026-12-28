// What is stored where somebody is (#68), and the only way to it. A stash answers `count`, `all`, `put`, `take`
// and `places`, whatever is behind it:
//
//   with bases (Survival)   every chest and every searched container in the area of the base at that place,
//                           together. No base there: null.
//   any other mode          `world.globalInventory`, one for the whole world, without a limit.
//
// In Survival `world.globalInventory` is only what is left of the stash from before: it waits there until a base
// has room for it, and nobody can use it.
//
// Whose place counts: for what a player does, where the player stands (`stashOf`); for crew helping
// themselves, gardens and cancelled jobs, where the crate, rack, garden or bench stands (`stashAt`).
//
// One store can be open by itself (E on it): then it is what a message means by 'global', for eating, dropping, moving
// and the crew's bags. Building and crafting always mean the whole base.
//
//   world.openStores   human id -> store id
//   s.items     what is in a chest, [[itemId, qty]], saved with the structure and never sent with it
//   c.stored    somebody has put something into this container: the hand cart adds nothing to it any more

import { PLAYER } from '../shared/constants.js';
import { baseAt, inBase } from '../shared/bases.js';
import { placesOf, placesUsed, roomFor } from '../shared/stores.js';
import { dist2 } from './combat.js';
import { addUp, refreshContainer, closeContainer } from './search.js';

// A count in a plain map, whatever a message asks for.
const own = (map, id) => (typeof id === 'string' && Object.hasOwn(map, id) && map[id] > 0 ? map[id] : 0);

// How many pieces a message asks for: all without a number, none with nonsense.
export const asked = (qty) => (qty === undefined || qty === null ? Infinity : Number.isInteger(qty) && qty > 0 ? qty : 0);

// A plain { id: qty } without a limit.
export function plainStash(map) {
  return {
    base: null,
    all: () => map,
    count: (id) => own(map, id),
    put(id, n) { if (n > 0) map[id] = own(map, id) + n; return 0; },
    take(id, n) {
      const got = Math.min(n, own(map, id));
      if (got > 0 && (map[id] -= got) <= 0) delete map[id];
      return got > 0 ? got : 0;
    },
    places: () => null,
  };
}

// Holds nothing and takes nothing, for whoever is at no base.
export const EMPTY = { base: null, all: () => ({}), count: () => 0, put: (id, n) => n, take: () => 0, places: () => null };

// ---- the stores ----

const chestStore = (w, s) => ({ id: s.id, type: 'chest', x: s.x, z: s.z, places: placesOf('chest'), structure: s, get items() { return s.items || []; } });
const containerStore = (w, b, c, p) => ({ id: c.id, type: c.type, x: p.x, z: p.z, places: placesOf(c.type), container: c, building: b, get items() { return w.containerItems.get(c.id) || []; } });

function write(w, store, items, put) {
  const c = store.container;
  if (!c) { if (items.length) store.structure.items = items; else delete store.structure.items; return; }
  if (!store.items.length !== !items.length) w.dirty = true; // its door shuts, or stands open
  w.containerItems.set(c.id, items);
  if (put) c.stored = true;
  refreshContainer(w, c);
}
const countIn = (store, id) => store.items.reduce((n, [i, q]) => n + (i === id ? q : 0), 0);

// Everything that holds things in the area of `base`, the nearest to `from` first.
export function storesOf(w, base, from = base) {
  const out = [];
  for (const s of w.structures.values()) if (s.type === 'chest' && inBase(base, s.x, s.z)) out.push(chestStore(w, s));
  for (const b of Object.values(w.buildings)) for (const c of b.containers) {
    if (!c.searched) continue;
    const p = w._containerWorld(b, c);
    if (inBase(base, p.x, p.z)) out.push(containerStore(w, b, c, p));
  }
  return out.sort((a, b) => dist2(a.x, a.z, from.x, from.z) - dist2(b.x, b.z, from.x, from.z));
}

function stashOver(w, base, stores) {
  return {
    base,
    all() { const t = {}; for (const [id, n] of addUp(stores.flatMap((s) => s.items))) t[id] = n; return t; },
    count: (id) => stores.reduce((n, s) => n + countIn(s, id), 0),
    // Where the same lies, else the nearest with room. Returns what did not fit.
    put(id, n) {
      const same = stores.filter((s) => countIn(s, id));
      for (const s of [...same, ...stores.filter((q) => !same.includes(q))]) {
        const fits = Math.min(n, roomFor(s.items, s.places, id));
        if (!(fits > 0)) continue;
        write(w, s, addUp([...s.items, [id, fits]]), true);
        n -= fits;
      }
      return n;
    },
    take(id, n) {
      let got = 0;
      for (const s of stores) {
        const have = countIn(s, id), some = Math.min(n - got, have);
        if (!(some > 0)) continue;
        write(w, s, addUp(s.items).map(([i, q]) => [i, i === id ? q - some : q]).filter(([, q]) => q > 0));
        got += some;
      }
      return got;
    },
    places: () => ({ used: stores.reduce((n, s) => n + placesUsed(s.items), 0), total: stores.reduce((n, s) => n + s.places, 0) }),
  };
}

// ---- asking ----

export function stashAt(w, x, z) {
  if (!w.opts.bases) return plainStash(w.globalInventory);
  const base = baseAt(w.structures.values(), x, z);
  return base && stashOver(w, base, storesOf(w, base, { x, z }));
}
// What this body may use where it stands. The one place that decides it (crews of players, #76).
export const stashOf = (w, h) => stashAt(w, h.x, h.z);
// The grid a message calls 'global': the open store, else all of the base.
export function gridOf(w, h) {
  const open = openOf(w, h);
  return open ? stashOver(w, null, [open]) : stashOf(w, h) || EMPTY;
}

// ---- one store by itself ----

// Does this container of a building belong to a base? Then crew leave it alone and E opens it as a store.
export function inStorage(w, b, c) {
  if (!w.opts.bases || !c.searched) return false;
  const p = w._containerWorld(b, c);
  return !!baseAt(w.structures.values(), p.x, p.z);
}

// A chest anywhere, a searched container only while it belongs to a base.
function storeById(w, id) {
  const s = w.structures.get(id);
  if (s) return s.type === 'chest' && w.opts.bases ? chestStore(w, s) : null;
  for (const b of Object.values(w.buildings)) for (const c of b.containers) if (c.id === id) return inStorage(w, b, c) ? containerStore(w, b, c, w._containerWorld(b, c)) : null;
  return null;
}
const inReach = (w, h, s) => dist2(h.x, h.z, s.x, s.z) <= PLAYER.INTERACT_RANGE ** 2 * 1.5
  && w.atHand(h, s.structure ? w.baseOf(s.structure) : w._containerWorld(s.building, s.container).y);

const openOf = (w, h) => (w.openStores.has(h.id) ? storeById(w, w.openStores.get(h.id)) : null);
export const isOpenStore = (w, id) => { for (const v of w.openStores.values()) if (v === id) return true; return false; };

export function openStore(w, h, id) {
  const s = h.dead || !h.controller ? null : storeById(w, id);
  if (!s || !inReach(w, h, s)) return false;
  closeContainer(w, h.id);
  closeStore(w, h);
  w.openStores.set(h.id, id);
  if (s.container) w.dirty = true; // its door stands open
  return true;
}
export function closeStore(w, h) { if (w.openStores.delete(h.id)) w.dirty = true; }

// Per tick: whoever died, left or walked off has it open no longer, nor has anybody one that is gone.
export function tickStores(w) {
  for (const id of w.openStores.keys()) {
    const h = w.humans.get(id), s = h && !h.dead && openOf(w, h);
    if (!s || !inReach(w, h, s)) closeStore(w, { id });
  }
}

// What the page of this player shows (S2C.INVENTORY). Nobody outside hears what a base holds.
export function viewOf(w, h) {
  const stash = stashOf(w, h), base = stash?.base, open = openOf(w, h), shown = open ? stashOver(w, null, [open]) : stash;
  return {
    global: shown ? shown.all() : {},
    base: base ? { id: base.id, name: base.name } : null,
    store: open ? { id: open.id, type: open.type } : null,
    places: shown ? shown.places() : null,
    ...(base && Object.keys(w.globalInventory).length ? { waiting: w.globalInventory } : {}),
  };
}

// ---- nothing gets lost ----

// What is left of the stash from before goes into the first base that has room, as much as fits. Once a second.
export function settleWaiting(w) {
  const left = w.globalInventory;
  if (!w.opts.bases || !Object.keys(left).length) return;
  for (const b of w.structures.values()) {
    if (b.type !== 'base') continue;
    const stash = stashOver(w, b, storesOf(w, b));
    for (const [id, n] of Object.entries(left)) { const rest = stash.put(id, n); if (rest > 0) left[id] = rest; else delete left[id]; }
  }
}

// A chest is gone: what was in it lies round its place, a pile of each kind, until somebody takes it.
const RING = 0.6; // m
export function spillChest(w, s) {
  if (s.type !== 'chest' || !w.opts.bases || !s.items) return;
  const y = w.baseOf(s), taken = new Set(), n = Math.max(8, s.items.length);
  for (const [id, qty] of addUp(s.items)) {
    let at = { x: s.x, z: s.z };
    for (let i = 0; i < n; i++) {
      const p = { x: s.x + Math.sin((i * 2 * Math.PI) / n) * RING, z: s.z + Math.cos((i * 2 * Math.PI) / n) * RING };
      if (taken.has(i) || w.isSolid(p.x, p.z, false, false, y)) continue;
      taken.add(i); at = p; break;
    }
    w.dropFrom({ ...at, y: s.y }, id, qty, { keep: true });
  }
  delete s.items;
}
