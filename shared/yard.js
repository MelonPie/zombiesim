// What the things around a camp do for whoever is near them: a compost bin for the garden,
// a laundry line for the wounded, a tool rack for crafting. They were invented by the
// survivors of the long time simulation and kept; the numbers live in STRUCTURES.
// Pure, shared by server (does it) and client (shows prices).

import { STRUCTURES } from './constants.js';

export const HELP_RANGE = 12; // m
export const BARREL = {
  MAX: 100, CUP: 10, // water, and what one drink takes
  FILL: 10 / 90, // a second: there is no rain yet, so it simply fills, a cup in a minute and a half
  SIM_FILL: 10 / 300, // the same in /longsim, where people get thirsty: three cups a day, enough for one and a half
  HEAL: 10, TIME: 1, // what a drink does where nobody gets thirsty, and how long it takes
};
export const CART_BONUS = 0.25; // a hand cart brings home this much more material
const MOST = { grow: 75, heal: 0.5, cheaper: 30, cook: 50, alarm: 30 };

// What one thing contributes: its kind's number, or its own if it is an invention that was
// applied to every mode (shared/inventions.js).
export const valueOf = (s, effect) => STRUCTURES[s.type]?.[effect] || s.fx?.[effect] || 0;

// The sum of one effect over everything within reach. Two of the same do not add up.
export function help(structures, x, z, effect, range = HELP_RANGE) {
  const seen = new Set();
  let sum = 0;
  for (const s of structures) {
    const v = valueOf(s, effect), kind = s.idea || s.name || s.type;
    if (!v || seen.has(kind) || Math.abs(s.x - x) > range || Math.abs(s.z - z) > range || Math.hypot(s.x - x, s.z - z) > range) continue;
    seen.add(kind);
    sum += v;
  }
  return Math.min(sum, MOST[effect] ?? Infinity);
}

// A price with `percent` off; nothing becomes free.
export function cheaper(cost, percent) {
  if (!percent) return cost;
  return Object.fromEntries(Object.entries(cost).map(([id, n]) => [id, Math.max(1, Math.round(n * (1 - percent / 100)))]));
}
