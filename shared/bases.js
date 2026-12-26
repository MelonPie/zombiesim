// A base (#63) is the record of its marker: a structure of type `base`, with a `name`. Its area is a
// square along the axes with the marker in the middle, at every height. Server and page ask the
// same functions, so the ghost of build mode and the server's refusal cannot disagree.

export const TOO_CLOSE = 'Too close to another base';
export const BASE = { SIZE: 25, NAME: 24 }; // m a side; characters

const off = (a, x, z) => Math.max(Math.abs(a.x - x), Math.abs(a.z - z));

export const inBase = (base, x, z) => off(base, x, z) <= BASE.SIZE / 2;
export const basesOverlap = (a, b) => off(a, b.x, b.z) < BASE.SIZE; // they may touch

function find(structures, fits) {
  for (const s of structures) if (s.type === 'base' && fits(s)) return s;
  return null;
}
export const baseAt = (structures, x, z) => find(structures, (s) => inBase(s, x, z));
// The base a new marker at this place would run into.
export const baseInTheWay = (structures, x, z) => find(structures, (s) => basesOverlap(s, { x, z }));
