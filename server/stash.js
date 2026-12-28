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
//   s.items     what is in a chest, [[itemId, qty]], saved with the structure and never sent with it
//   c.stored    somebody has put something into this container: the hand cart adds nothing to it any more

import { baseAt, inBase } from '../shared/bases.js';
import { placesOf, placesUsed, roomFor } from '../shared/stores.js';
import { dist2 } from './combat.js';
import { addUp, refreshContainer } from './search.js';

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
// The grid a message calls 'global'.
export const gridOf = (w, h) => stashOf(w, h) || EMPTY;
