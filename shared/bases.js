// A base (#63) is the record of its marker: a structure of type `base`, with a `name`. Its area is a
// square along the axes with the marker in the middle, at every height. Server and page ask the
// same functions, so the ghost of build mode and the server's refusal cannot disagree.

export const TOO_CLOSE = 'Too close to another base';
export const BASE = { SIZE: 25, NAME: 24 }; // m a side; characters

const off = (a, x, z) => Math.max(Math.abs(a.x - x), Math.abs(a.z - z));

// How far outside of the area a place is, 0 or less inside.
export const pastEdge = (base, x, z) => off(base, x, z) - BASE.SIZE / 2;
export const inBase = (base, x, z) => pastEdge(base, x, z) <= 0;
export const basesOverlap = (a, b) => off(a, b.x, b.z) < BASE.SIZE; // they may touch

function find(structures, fits) {
  for (const s of structures) if (s.type === 'base' && fits(s)) return s;
  return null;
}
export const baseAt = (structures, x, z) => find(structures, (s) => inBase(s, x, z));
// The base a new marker at this place would run into.
export const baseInTheWay = (structures, x, z) => find(structures, (s) => basesOverlap(s, { x, z }));

// May somebody who belongs to the base `homeId` (or to none) be put on a post? `base`: the one the post stands in, or
// null. Nobody is taken from another base. Asked by the server and by the panel that counts who is available.
export const mayStaff = (base, homeId) => !homeId || homeId === base?.id;

// What its people do for it by themselves (server/upkeep.js, #70): hp a second, m over their feet they reach, m a zombie
// has to be away from the piece, s of work at a garden, s until it is due again, s that work counts.
export const UPKEEP = { HP: 5, REACH: 2.5, AWAY: 8, TEND: 10, ROUND: 120, CARE: 150 };
