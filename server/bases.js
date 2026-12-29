// What the server does with bases beyond placing the marker (`handlePlace` in World.js).
// Where they are and how far they reach is shared/bases.js.

import { PLAYER } from '../shared/constants.js';
import { BASE } from '../shared/bases.js';
import { dist2 } from './combat.js';

// "Base 1", "Base 2"...: the first one nobody has.
export function newBaseName(world) {
  const taken = new Set();
  for (const s of world.structures.values()) if (s.type === 'base') taken.add(s.name);
  let n = 1;
  while (taken.has(`Base ${n}`)) n++;
  return `Base ${n}`;
}

// A name somebody typed, one line of at most `most` letters; '' for anything that is none.
export const cleanName = (name, most) => (typeof name === 'string' ? name.replace(/[\s\p{Cc}]+/gu, ' ').trim().slice(0, most).replace(/[\ud800-\udbff]$/, '').trim() : '');

// Anybody at the marker may name the base. The text is untrusted and stays as typed apart from
// white space and length: whoever shows it adds it as text.
export function renameBase(world, h, msg) {
  const s = world.structures.get(msg?.id);
  if (s?.type !== 'base' || typeof msg.name !== 'string' || h.dead) return false;
  if (dist2(h.x, h.z, s.x, s.z) > (PLAYER.INTERACT_RANGE * 1.5) ** 2 || !world.atHand(h, world.baseOf(s))) return false;
  const name = cleanName(msg.name, BASE.NAME);
  if (!name) return false;
  if (name !== s.name) { s.name = name; world.dirty = true; }
  return true;
}
