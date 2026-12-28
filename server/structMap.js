// The placed structures of a world: a Map that also knows what stands where. Every
// collision test asks that, and with a few hundred walls around a settlement looking at
// all of them each time would be most of the tick.

import { STRUCTURES, structHalf } from '../shared/constants.js';
import { bedBox } from '../shared/solids.js';

const CELL = 4; // m
const NONE = [];
const key = (x, z) => Math.floor(x / CELL) * 100003 + Math.floor(z / CELL);

export class StructMap extends Map {
  // Beds are solid as boxes of their own (`world.solids`): longer than the square of a structure.
  _lay(id, s) {
    const old = this.get(id), S = this.world?.solids;
    if (!S || old === s) return;
    if (old?.type === 'bed') S.remove(`bed:${id}`);
    if (s?.type === 'bed') S.add(bedBox(s, this.world.baseOf(s)));
  }
  // `version` changes with every structure that comes or goes (the ladder links of floors.js)
  set(id, s) { this._lay(id, s); if (this.get(id) !== s) this.version = (this.version || 0) + 1; if (this._cells && this.get(id) !== s) this._cells = null; return super.set(id, s); }
  // The only way a structure goes: what lies on a workbench or in a chest falls to the ground (`clear` is for loading).
  delete(id) { const s = this.get(id); if (s) this.world?.benchGone?.(s); this._lay(id, null); this._cells = null; this.version = (this.version || 0) + 1; const gone = super.delete(id); if (s) this.world?.chestGone?.(s); return gone; }
  clear() { for (const id of this.keys()) this._lay(id, null); this._cells = null; this.version = (this.version || 0) + 1; super.clear(); }

  _index() {
    this._cells = new Map();
    this._gates = [];
    this._opaque = 0;
    for (const s of this.values()) {
      if (s.type === 'gate') this._gates.push(s);
      if (STRUCTURES[s.type]?.opaque) this._opaque++;
      const r = Math.max(structHalf(s.type), 0.65) + 0.01, seen = new Set(); // thin posts too: people keep a body's width off them (path.js THIN)
      for (const x of [s.x - r, s.x + r]) for (const z of [s.z - r, s.z + r]) seen.add(key(x, z));
      for (const k of seen) { const c = this._cells.get(k); if (c) c.push(s); else this._cells.set(k, [s]); }
    }
  }

  // Everything whose square may cover (x, z). Structures never move once placed.
  near(x, z) { if (!this._cells) this._index(); return this._cells.get(key(x, z)) || NONE; }
  get gates() { if (!this._cells) this._index(); return this._gates; }
  get opaque() { if (!this._cells) this._index(); return this._opaque; }
}
