// Crafting is work at a bench (server/bench.js). Here are the numbers, and the sums the server and the
// menu both need. Pure.

import { getItem } from './items.js';

export const BENCH = {
  MAX: 10, // pieces in one job
  HANDS: 2, // people whose work counts at once
  CREW_RANGE: 25, // m idle crew come from
};

export const isBench = (s) => s?.type === 'bench' || s?.type === 'toolshed';

export const times = (cost, n) => Object.fromEntries(Object.entries(cost).map(([id, q]) => [id, q * n]));

// What of a price comes from where: own things first, then the stash.
export function splitCost(cost, own = {}, stash = {}) {
  const out = {};
  for (const [id, need] of Object.entries(cost)) {
    const mine = own[id] || 0, all = stash[id] || 0, takeOwn = Math.min(need, mine), takeStash = Math.min(need - takeOwn, all);
    out[id] = { need, own: mine, stash: all, takeOwn, takeStash, short: need - takeOwn - takeStash };
  }
  return out;
}

// How many pieces that is enough for.
export function mostOf(cost, own = {}, stash = {}) {
  let n = BENCH.MAX;
  for (const [id, need] of Object.entries(cost)) n = Math.min(n, Math.floor(((own[id] || 0) + (stash[id] || 0)) / need));
  return n;
}

export function categoryOf(itemId) {
  const d = getItem(itemId);
  if (d?.category === 'weapon') return 'weapons';
  if (d?.category === 'ammo') return 'ammo';
  return d?.heal ? 'medicine' : 'tools';
}

// Which items have a picture, client/public/icons/<item>.webp (scripts/item-icons.mjs). The others show their colour.
export const ICONS = new Set(['arrow', 'bat', 'bullet', 'crossbow', 'flashlight', 'grenade', 'knife', 'knuckles', 'medkit', 'pickaxe', 'pistol', 'rifle', 'rocket', 'rpg', 'torch']);
