// How much goes into a chest or a searched container (#68). One stack takes one place. Server and page.

import { getItem } from './items.js';

const PLACES = new Map([['chest', 24], ['crate', 24], ['locker', 12], ['fridge', 12], ['cupboard', 12], ['car', 12]]);
export const placesOf = (type) => PLACES.get(type) ?? 6;

const stackOf = (id) => getItem(id)?.stack || 1;

// `items`: [[id, qty]], one entry per kind.
export const placesUsed = (items) => items.reduce((n, [id, qty]) => n + Math.ceil(qty / stackOf(id)), 0);

// How many more pieces of `id` fit: the rest of the stack begun and the free places. None while there is
// more in it than it has places (a search may have turned up more).
export function roomFor(items, places, id) {
  const free = places - placesUsed(items), stack = stackOf(id);
  if (free < 0) return 0;
  const have = items.reduce((n, [i, qty]) => n + (i === id ? qty : 0), 0);
  return Math.ceil(have / stack) * stack - have + free * stack;
}
