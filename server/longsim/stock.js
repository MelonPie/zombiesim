// The stores: chests are placed structures with `items`, and everything the settlement
// owns lies in one of them. What people carry on them (`h.cargo`) is on its way.

import { CHEST_ROOM, GROUPS, groupOf, sizeOf } from '../../shared/longsimDefs.js';

export const sizeOfAll = (items) => Object.entries(items || {}).reduce((n, [id, q]) => n + q * sizeOf(id), 0);

export class Stock {
  constructor(world) { this.world = world; }

  chests() { return [...this.world.structures.values()].filter((s) => s.items); }

  total() {
    const t = {};
    for (const c of this.chests()) for (const [id, n] of Object.entries(c.items)) t[id] = (t[id] || 0) + n;
    return t;
  }

  count(id) { let n = 0; for (const c of this.chests()) n += c.items[id] || 0; return n; }

  canPay(cost) { return Object.entries(cost).every(([id, n]) => this.count(id) >= n); }

  // How full everything is, 0..1 and beyond: nothing is ever thrown away for lack of room.
  fullness() {
    const all = this.chests();
    if (!all.length) return 1;
    return all.reduce((n, c) => n + sizeOfAll(c.items), 0) / all.reduce((n, c) => n + (c.room || CHEST_ROOM), 0);
  }

  // The nearest chest holding any of these items.
  nearestWith(ids, x, z) {
    let best = null, bd = Infinity;
    for (const c of this.chests()) {
      if (!ids.some((id) => c.items[id] > 0)) continue;
      const d = Math.hypot(c.x - x, c.z - z);
      if (d < bd) { bd = d; best = c; }
    }
    return best;
  }

  // Take up to n out of one chest.
  take(chest, id, n) {
    const got = Math.min(n, chest.items[id] || 0);
    if (got <= 0) return 0;
    chest.items[id] -= got;
    if (chest.items[id] <= 0) delete chest.items[id];
    return got;
  }

  put(chest, id, n) { if (n > 0) chest.items[id] = (chest.items[id] || 0) + n; }

  // Where an item belongs: the chest labelled for it, else one that already has some, else
  // the emptiest. `x, z` breaks ties towards whoever is carrying it.
  chestFor(id, x = 0, z = 0) {
    const group = groupOf(id);
    let best = null, bs = -Infinity;
    for (const c of this.chests()) {
      const fill = sizeOfAll(c.items) / (c.room || CHEST_ROOM);
      const score = (c.label === group ? 4 : c.label ? -2 : 0) + (c.items[id] ? 1 : 0)
        - (fill >= 1 ? 5 + fill : fill * 1.5) - Math.hypot(c.x - x, c.z - z) * 0.02;
      if (score > bs) { bs = score; best = c; }
    }
    return best;
  }

  // Things lying in a chest of another kind although a better place with room exists.
  misplaced() {
    const out = [];
    for (const c of this.chests()) for (const [id, n] of Object.entries(c.items)) {
      const to = this.chestFor(id, c.x, c.z);
      if (to && to !== c && to.label === groupOf(id) && c.label !== to.label) out.push({ from: c, to, id, n });
    }
    return out;
  }

  // Give a new chest the label that is most needed: the group taking up most room per chest.
  nextLabel() {
    const t = this.total(), chests = this.chests();
    let best = 'building', bs = -1;
    for (const g of Object.keys(GROUPS)) {
      const size = GROUPS[g].reduce((n, id) => n + (t[id] || 0) * sizeOf(id), 0);
      const have = chests.filter((c) => c.label === g).length;
      const s = (size + 8) / (have * have * 3 + 0.5);
      if (s > bs) { bs = s; best = g; }
    }
    return best;
  }
}
