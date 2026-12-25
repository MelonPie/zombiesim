// The buildings of the settlement: the house they started in and the ones next door they took over
// (takeover.js). Each with what it covers, its doors and doorways, its rooms and its ground. Who asks
// for "our house" asks here for all of them; the first one answers as shared/homeplan.js draws it.
// The houses next door have a front door only, towards the lane: the back door to the gardens is
// knocked when they are taken.

import { HOME } from '../../shared/homeplan.js';
import { STRUCTURES } from '../../shared/constants.js';
import { V, buildingBlockedAt } from '../../shared/voxel.js';
import { bedHalves } from '../../shared/solids.js';
import { boundsOf, joinPolys } from '../../shared/poly.js';
import { laneGap } from '../../shared/lanes.js';
import { bodyOpenAt } from '../combat.js';
import { footprintsOf, NTH } from './defence.js';

export const TAKE = { BESIDE: 2, BEHIND: 3, BEDS: 3, DOOR: 1.5 }; // m of free ground beside and behind, beds that must fit, m the back door is wide
const LANE = 12; // m from the middle of the home to the lane
export const NOT_FOR_BEDS = ['hall', 'kitchen', 'bathroom'];

// Does a thing of { hx, hz } stand clear of everything at (x, z)? `long`: long enough to end in a wall.
export function clearAt(world, x, z, { hx, hz }) {
  for (const s of world.structures.values()) {
    if (s.clear) continue; // a hedge or an old shed: cleared first (Plans.blockersOf)
    if (s.type === 'bed') continue; // a box, below
    const h = (STRUCTURES[s.type]?.half ?? 0.7) - 0.05;
    if (Math.abs(s.x - x) < h + hx && Math.abs(s.z - z) < h + hz) return false;
  }
  if (world.solids.meeting(x, z, hx - 0.03, hz - 0.03)) return false;
  if (hx !== hz) for (const a of [-1, 0, 1]) for (const b of [-1, 0, 1]) if (buildingBlockedAt(world.vctx, x + a * (hx - 0.1), z + b * (hz - 0.1))) return false; // a bed is long enough to end in the wall
  return true;
}
// Where a bed would stand along the walls of a room, either way round.
export function bedsAlong(r) {
  const out = [];
  for (const rot of [0, Math.PI / 2]) {
    const { hx, hz } = bedHalves(rot), X = [r.x0 + hx, r.x1 - hx], Z = [r.z0 + hz, r.z1 - hz];
    for (let x = X[0]; x <= X[1] + 0.01; x += 0.25) for (let z = Z[0]; z <= Z[1] + 0.01; z += 0.25) if (x < X[0] + 0.2 || x > X[1] - 0.2 || z < Z[0] + 0.2 || z > Z[1] - 0.2) out.push({ x: +x.toFixed(2), z: +z.toFixed(2), rot });
  }
  return out;
}
// The world with every door open: a closed one shuts nobody out.
export const doorless = (world) => ({ isSolid: (x, z, crawl, _, y) => world.isSolid(x, z, crawl, true, y) });

export class Homes {
  // `yard`: the ground of the run as it was drawn (layout.yard); it is never changed
  constructor(world, yard) { this.world = world; this.base = yard; this.taken = []; this.doors = {}; this._free = {}; this._memo = new Map(); this._yards = new Map(); }

  // From now on its back door stays where it is planned, whatever is put into the house.
  take(id, door = this.backDoor(id)) { if (!this.taken.includes(id) && id !== 'ls-home') { this.taken.push(id); this.doors[id] = door; } }
  save() { return { taken: this.taken, doors: this.doors }; }
  restore(o) { this.taken = o?.taken || []; this.doors = o?.doors || {}; }
  ids() { return ['ls-home', ...this.taken]; }
  // Whose it was: "the Webers' house" -> Webers; null where the name says nothing about it.
  family(id) { return /^the (.+)' house$/.exec(this.building(id)?.name || '')?.[1] || null; }
  nth(id) { return NTH[this.ids().indexOf(id)] || 'next'; }
  building(id) { return this.world.buildings[id]; }
  get _g() { return this.base.garden === 'north' ? -1 : 1; } // the way into the gardens along z
  _with(extra) { return extra && !this.taken.includes(extra) ? [...this.taken, extra] : this.taken; }

  // `extra`: a house they are thinking of, as if it were theirs
  footprints(extra = null) {
    return [...footprintsOf(this.base.garden).map((f) => ({ ...f, id: 'ls-home' })), ...this._with(extra).map((id) => {
      const { pos, size } = this.building(id), r = { x0: pos.x - size.w / 2, x1: pos.x + size.w / 2, z0: pos.z - size.d / 2, z1: pos.z + size.d / 2 }, D = this.backDoor(id);
      return { kind: 'taken', id, outer: Math.sign(pos.x), ...r, doors: [[pos.x, this._g > 0 ? r.z0 : r.z1], [D ? (D.x0 + D.x1) / 2 : pos.x, this._g > 0 ? r.z1 : r.z0]] };
    })];
  }
  // The ground they may build on: the plot, and the strip each taken house stands in.
  yard(extra = null) {
    const ids = this._with(extra), key = ids.join();
    if (!ids.length) return this.base;
    if (!this._yards.has(key)) {
      const g = this._g, strips = ids.map((id) => {
        const { pos, size } = this.building(id), e = Math.sign(pos.x), xs = [e * (HOME.w / 2), pos.x + e * (size.w / 2 + TAKE.BESIDE)].sort((a, b) => a - b), zs = [-LANE * g, pos.z + g * (size.d / 2 + TAKE.BEHIND)].sort((a, b) => a - b);
        const [x0, x1, z0, z1] = [Math.floor(xs[0]), Math.ceil(xs[1]), Math.floor(zs[0]), Math.ceil(zs[1])];
        return [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
      });
      const plot = joinPolys([this.base.plot, ...strips]), b = boundsOf(plot);
      this._yards.set(key, { garden: this.base.garden, plot, centre: [Math.round((b.x0 + b.x1) / 2), Math.round((b.z0 + b.z1) / 2)] });
    }
    return this._yards.get(key);
  }

  // The rooms of a taken house, a second one of a kind with a number.
  rooms(id) {
    const out = {};
    for (const { kind, ...r } of this.building(id).areas) { let name = kind; for (let n = 2; out[name]; n++) name = `${kind}${n}`; out[name] = r; }
    return out;
  }
  doorways(id) {
    const b = this.building(id), D = this.backDoor(id);
    // (and a step inside the back door: the way through the house to the gardens is not squeezed past a bed)
    return [...b.doorways, ...(D ? [[(D.x0 + D.x1) / 2, D.z - D.side]] : []), [b.pos.x, b.pos.z - (this._g * b.size.d) / 2], ...(D ? [[(D.x0 + D.x1) / 2, D.z]] : [])];
  }

  // Worked out once, and again when something stood up or fell in that house.
  _once(id, what, make) {
    const w = this.world, stamp = `${w.structures.version}:${w.destroyed.size}`, key = `${what}:${id}`, m = this._memo.get(key);
    if (m?.stamp === stamp) return m.value;
    const { pos, size } = this.building(id), sig = [...w.structures.values()].filter((s) => Math.abs(s.x - pos.x) < size.w / 2 && Math.abs(s.z - pos.z) < size.d / 2).map((s) => s.id).join();
    if (m?.sig === sig) { m.stamp = stamp; return m.value; }
    const value = make();
    this._memo.set(key, { stamp, sig, value });
    return value;
  }

  // Where the way to the gardens is knocked through: in the middle of the garden wall, or beside it
  // where a wall or furniture stands behind. { x0, x1, z, side, cells } or null.
  backDoor(id) { return this.doors[id] || this._once(id, 'door', () => this._backDoor(id)); }
  _backDoor(id) {
    const w = this.world, b = this.building(id), v = b.vox, g = this._g, z = b.pos.z + (g * b.size.d) / 2, gz = g > 0 ? v.gz0 + v.nz - 1 : v.gz0, W = TAKE.DOOR, seen = this._floor(id).reach([]).seen;
    const open = (x0) => {
      const cx = x0 + W / 2, cz = z - g * (V + 0.5);
      if (v.inner.some(([a, c, d, e]) => cx + W / 2 + 0.2 > a * V && cx - W / 2 - 0.2 < (d + 1) * V && cz + 0.5 > c * V && cz - 0.5 < (e + 1) * V)) return false;
      if (w.solids.meeting(cx, cz, W / 2 + 0.2, 0.5) || [...w.structures.values()].some((s) => { const h = STRUCTURES[s.type]?.half ?? 0.5; return !s.clear && Math.abs(s.x - cx) < h + W / 2 + 0.2 && Math.abs(s.z - cz) < h + 0.5; })) return false;
      return seen(cx, z - g * (V + 0.6)); // from the front door one gets there
    };
    const from = Math.round((b.pos.x - W / 2) / V) * V, most = b.size.w / 2 - W / 2 - 1;
    for (let d = 0; d <= most; d += V) for (const e of d ? [1, -1] : [1]) {
      const x0 = from + e * d;
      if (!open(x0)) continue;
      const cells = [];
      for (let gx = Math.round(x0 / V); gx < Math.round((x0 + W) / V); gx++) for (let k = 1; k <= 5; k++) cells.push(`${gx},${v.baseVy + k},${gz}`);
      return { x0, x1: x0 + W, z, side: g, cells };
    }
    return null;
  }

  // The floor of a house that can be walked to from its front door, on the half-metre grid.
  // reach(things) -> { n, seen(x, z) } with `things` [{ x, z, hx, hz }] standing on it.
  _floor(id) {
    const w = doorless(this.world), b = this.building(id), X = b.pos.x - b.size.w / 2, Z = b.pos.z - b.size.d / 2, M = Math.round(b.size.w / V), N = Math.round(b.size.d / V), open = new Uint8Array(M * N);
    for (let i = 0; i < M; i++) for (let j = 0; j < N; j++) open[i * N + j] = bodyOpenAt(w, X + (i + 0.5) * V, Z + (j + 0.5) * V) ? 1 : 0;
    const covers = (t, i, j) => Math.abs(X + (i + 0.5) * V - t.x) < t.hx + 0.35 && Math.abs(Z + (j + 0.5) * V - t.z) < t.hz + 0.35;
    const front = [Math.floor(M / 2), this._g > 0 ? 1 : N - 2]; // right inside the front door, which is on the lane's side
    const reach = (things) => {
      const seen = new Uint8Array(M * N), ok = (i, j) => open[i * N + j] === 1 && !things.some((t) => covers(t, i, j)), q = ok(...front) ? [front] : [];
      if (q.length) seen[front[0] * N + front[1]] = 1;
      let n = 0;
      while (q.length) { const [i, j] = q.pop(); n++; for (const [a, c] of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]]) if (a >= 0 && c >= 0 && a < M && c < N && !seen[a * N + c] && ok(a, c)) { seen[a * N + c] = 1; q.push([a, c]); } }
      return { n, seen: (x, z) => { const i = Math.floor((x - X) / V), j = Math.floor((z - Z) / V); return i >= 0 && j >= 0 && i < M && j < N && seen[i * N + j] === 1; }, at: seen };
    };
    // somewhere to stand beside it
    const beside = (t, seen) => { for (let i = 0; i < M; i++) for (let j = 0; j < N; j++) if (seen[i * N + j]) { const x = X + (i + 0.5) * V, z = Z + (j + 0.5) * V; if (Math.abs(x - t.x) < t.hx + 0.85 && Math.abs(z - t.z) < t.hz + 0.85 && Math.hypot(x - t.x, z - t.z) < 1.7 && !buildingBlockedAt(this.world.vctx, (x + t.x) / 2, (z + t.z) / 2)) return true; } return false; };
    return { reach, beside, foot: (t, seen) => { let n = 0; for (let i = 0; i < M; i++) for (let j = 0; j < N; j++) if (seen[i * N + j] && covers(t, i, j)) n++; return n; } };
  }
  // How many beds fit, one after the other: along the walls of the rooms one sleeps in, clear of
  // every doorway, with nothing cut off from the front door.
  bedRoom(id) {
    return this._once(id, 'beds', () => {
      const F = this._floor(id), ways = this.doorways(id), stand = [];
      let now = F.reach([]);
      for (const [name, r] of Object.entries(this.rooms(id)).sort(([a], [b]) => b.startsWith('bedroom') - a.startsWith('bedroom'))) {
        if (NOT_FOR_BEDS.includes(name.replace(/\d+$/, ''))) continue;
        for (const p of bedsAlong(r)) {
          const t = { ...p, ...bedHalves(p.rot) };
          if (ways.some(([a, c]) => Math.abs(a - t.x) < t.hx + 0.95 && Math.abs(c - t.z) < t.hz + 0.95) || stand.some((o) => Math.abs(o.x - t.x) < o.hx + t.hx && Math.abs(o.z - t.z) < o.hz + t.hz)) continue;
          if (!clearAt(this.world, t.x, t.z, t)) continue;
          const then = F.reach([...stand, t]);
          if (then.n < now.n - F.foot(t, now.at) - 2 || [...stand, t].some((o) => !F.beside(o, then.at))) continue;
          stand.push(t); now = then;
        }
      }
      return stand.length;
    });
  }

  // The houses next door they could take: with ground for a wall, a way to the gardens and room to sleep.
  candidates() {
    return Object.values(this.world.buildings).filter((b) => b.area === 'next' && !this.taken.includes(b.id) && (this._free[b.id] ??= this._ground(b)) && this.backDoor(b.id))
      .map((b) => ({ id: b.id, number: b.number, name: b.name, beds: this.bedRoom(b.id), side: b.pos.x < 0 ? 'west' : 'east' }))
      .filter((c) => c.beds >= TAKE.BEDS).sort((a, b) => b.beds - a.beds);
  }
  _ground(b) {
    const w = this.world, L = w.layout, e = Math.sign(b.pos.x), g = this._g, X = b.size.w / 2, Z = b.size.d / 2;
    const free = (x, z) => laneGap(L.lanes || [], x, z) >= 0 && !w.waterAt(x, z) && !Object.values(w.buildings).some((o) => o !== b && Math.abs(x - o.pos.x) < o.size.w / 2 && Math.abs(z - o.pos.z) < o.size.d / 2);
    for (let z = -Z; z <= Z + TAKE.BEHIND; z += 0.5) for (let x = -X; x <= X + TAKE.BESIDE; x += 0.5) if ((x > X || z > Z) && !free(b.pos.x + e * Math.min(x, X + TAKE.BESIDE - 0.1), b.pos.z + g * z)) return false;
    return true;
  }
}
