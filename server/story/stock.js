// A story has no building and no crafting, so it has no use for materials either (#64).

import { ITEMS } from '../../shared/items.js';
import { makeRng } from '../../shared/worldgen.js';
import { addUp } from '../search.js';

// By category: `isMaterial` leaves out glass, raw meat and hide.
export const isJunk = (id) => ITEMS[id]?.category === 'material';

// What a save from before still has of them, in the stash, the bag and the belt.
export function dropMaterials(state) {
  const keep = (things) => Object.fromEntries(Object.entries(things || {}).filter(([id]) => !isJunk(id)));
  state.wood = keep(state.wood);
  if (!state.body) return;
  state.body.inventory = keep(state.body.inventory);
  state.body.belt = state.body.belt.map((s) => (s && isJunk(s.id) ? null : s));
}

// What is in every container, with the tables and odds of the game and the materials thrown away.
// Those left with nothing cannot be opened (search.js). The same seed gives the same things.
export function stock(world, seed) {
  const rng = makeRng(seed);
  for (const b of Object.values(world.buildings)) for (const c of b.containers) {
    world.containerItems.set(c.id, addUp(world._rollLoot(c.type, rng)).filter(([id]) => !isJunk(id)));
  }
}
