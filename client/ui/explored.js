// Which parts of the world a player has been to: the 8 m cells they walked through.
// Kept in this browser, per player name and world, like the login token.

export const CELL = 8; // metres
export const SIGHT = 30; // metres around a visited cell that get onto the map

const OFF = 2048; // cells either side of the origin that fit into a key
const key = (cx, cz) => (cx + OFF) * OFF * 2 + cz + OFF;

export class Explored {
  // store: localStorage or anything with getItem/setItem. A world with another seed
  // than the stored one (a fresh horde run) starts with an empty map, and so does the same seed started
  // over: `born` is its number (server/startOver.js), 0 or missing in what was stored before there was one.
  constructor(store, name, seed, born = 0) {
    this.store = store; this.name = name; this.seed = seed; this.born = born;
    this.cells = new Set();
    this.unsaved = false;
    this.last = null;
    try {
      const old = JSON.parse(store.getItem(name) || 'null');
      if (old?.seed === seed && (old.born || 0) === born && Array.isArray(old.cells)) {
        for (const k of old.cells) if (Number.isInteger(k) && k >= 0 && k < (OFF * 2) ** 2) this.cells.add(k);
      }
    } catch { /* unreadable: an empty map */ }
  }

  // Standing at (x, z). True when that uncovers something new.
  visit(x, z) {
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
    if (!(Math.abs(cx) < OFF && Math.abs(cz) < OFF)) return false;
    const k = key(cx, cz);
    if (k === this.last) return false;
    this.last = k;
    if (this.cells.has(k)) return false;
    this.cells.add(k);
    this.unsaved = true;
    return true;
  }

  // Centres of the visited cells.
  *points() {
    for (const k of this.cells) {
      yield { x: (Math.floor(k / (OFF * 2)) - OFF + 0.5) * CELL, z: ((k % (OFF * 2)) - OFF + 0.5) * CELL };
    }
  }

  knows(x, z) {
    for (const p of this.points()) if ((p.x - x) ** 2 + (p.z - z) ** 2 < SIGHT * SIGHT) return true;
    return false;
  }

  save() {
    if (!this.unsaved) return;
    this.unsaved = false;
    try { this.store.setItem(this.name, JSON.stringify({ seed: this.seed, ...(this.born ? { born: this.born } : {}), cells: [...this.cells] })); } catch { /* storage full or blocked */ }
  }
}

// The square the map sheet covers: every building, the woods and the spawn ring.
// `bounds`: a world that says itself how far it goes (Survival).
export function mapBounds(buildings, trees, ring = null, margin = 24, bounds = null) {
  if (bounds) { const size = Math.max(bounds.x1 - bounds.x0, bounds.z1 - bounds.z0) + 16; return { x: (bounds.x0 + bounds.x1 - size) / 2, z: (bounds.z0 + bounds.z1 - size) / 2, size }; }
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  const add = (x, z, r) => { x0 = Math.min(x0, x - r); x1 = Math.max(x1, x + r); z0 = Math.min(z0, z - r); z1 = Math.max(z1, z + r); };
  for (const b of buildings) add(b.pos.x, b.pos.z, Math.max(b.size.w, b.size.d) / 2);
  for (const t of trees) add(t.x, t.z, 2);
  if (ring) add(0, 0, ring);
  if (x0 === Infinity) add(0, 0, 100);
  const size = Math.max(x1 - x0, z1 - z0) + margin * 2;
  return { x: (x0 + x1) / 2 - size / 2, z: (z0 + z1) / 2 - size / 2, size };
}
