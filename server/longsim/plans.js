// Where things go: the perimeter ring around the home, the trap strip in front of it, the
// rooms of the house and the yard, and where people stand when it gets serious. Where a
// new thing is put depends on what it is for (`place`): helpers of the strawberry beds
// between the beds, the rain barrel where people pass most, lights where it is dark, an
// alarm by the side they come from. Geometry only; what gets built and when is decided in
// autopilot.js and by the leader.

import { SIM, SIDES } from '../../shared/longsimDefs.js';
import { STRUCTURES } from '../../shared/constants.js';
import { HOME, annexesOf, inRoom } from '../../shared/homeplan.js';
import { DEFAULT_YARD } from '../../shared/gardens.js';
import { boundsOf } from '../../shared/poly.js';
import { V, buildingMaterialAt } from '../../shared/voxel.js';
import { bedHalves } from '../../shared/solids.js';
import { sideOfPoint, sideVec } from '../hordePlans.js';
import { bodyOpenAt } from '../combat.js';
import { shotStopped, nearestOpen } from '../solids.js';
import { Homes, clearAt, bedsAlong, doorless, NOT_FOR_BEDS } from './homes.js';
import { perimeterOf, squarePlan, checkPlan, insidePoly, polyDist } from './defence.js';

// The doorways of the house: the gaps in the plank walls, its two doors, and where the rooms
// that can be added are knocked through. Nothing is put in front of one (report: a tool shed
// in the doorway of the living room shut everybody out of the food, and four of them starved).
const DOORWAYS = Object.fromEntries(['north', 'south'].map((garden) => {
  const out = [[0, HOME.d / 2], [0, -HOME.d / 2]], has = new Set(HOME.inner.map(([x, z]) => `${x},${z}`));
  for (const [x, z] of HOME.inner) for (const [dx, dz] of [[0, 1], [1, 0]]) {
    // a gap is a stretch of missing boards between two of the same wall line
    for (let k = 1; k <= 2; k++) if (has.has(`${x + dx * (k + 1)},${z + dz * (k + 1)}`) && ![...Array(k)].some((_, i) => has.has(`${x + dx * (i + 1)},${z + dz * (i + 1)}`))) out.push([x + (dx * (k + 1)) / 2, z + (dz * (k + 1)) / 2]);
  }
  for (const a of Object.values(annexesOf(garden))) if (a.door) out.push([(a.door.x0 + a.door.x1) / 2, a.door.side * HOME.d / 2]);
  return [garden, out];
}));
const byDoorway = (P, x, z, pad = 1.4, padZ = pad) => [...DOORWAYS[P.yard.garden], ...P.homes.taken.flatMap((id) => P.homes.doorways(id))].some(([a, b]) => Math.abs(a - x) < pad && Math.abs(b - z) < padZ);
// Half of what a thing covers: { hx, hz }. All are squares but beds.
export const halvesOf = (type, rot, half = STRUCTURES[type]?.half ?? 0.49) => (type === 'bed' ? bedHalves(rot) : { hx: half, hz: half });
// rooms nothing is stored or slept in: the hall, and in a house they took over the kitchen and bathroom as well
const NO_STORE = new RegExp(`^hall$|house: (${NOT_FOR_BEDS.join('|')})\\d*$`);
const bedOrder = (name) => (name === 'bedroom' ? 0 : !name.includes('house: ') ? 1 : name.includes('bedroom') ? 2 : 3);
const both = (half) => (typeof half === 'number' ? { hx: half, hz: half } : half);

const HX = HOME.w / 2, HZ = HOME.d / 2;
const CELL = 0.5; // m, the grid what stands of the wall is flooded on
export { sideVec };
const dist = (a, b, x, z) => Math.hypot(a - x, b - z);
// The ground of a run (shared/gardens.js): the plot they may build on, the side the gardens are on.
export const yardOfWorld = (world) => world?.layout?.yard || DEFAULT_YARD;
// a yard with nothing planned in it
export const emptyPlan = (yard) => checkPlan({ wall: { sides: [] }, traps: { sides: [] }, outer: null, why: 'nothing decided yet' }, { yard }).plan;
// Where a gate is, `d` metres out of it (in, with d < 0).
export function gateAt(g, d) { return { x: g.x + g.n.x * d, z: g.z + g.n.z * d }; }
const at = (x, z, rot = 0) => ({ x, z, rot });
const ROOM = {
  bed: HOME.beds.map(([x, z]) => at(x, z, x < -5 ? Math.PI / 2 : -Math.PI / 2)),
  chest: HOME.chests.map(([x, z, r]) => at(x, z, r)),
  bench: [at(...HOME.bench)],
};

export class Plans {
  // `plan`: the defence plan (defence.js); without one the old square
  constructor(world, plan = null) {
    this.world = world; this._windows = null;
    // the world with every door open: a closed one shuts nobody out, and the flood below stopped at it
    this._doorless = doorless(world);
    this.lived = new Set(); // houses they took over that are furnished and lived in (takeover.js)
    this.homes = new Homes(world, yardOfWorld(world)); this.yard = this.homes.yard(); this.annexes = annexesOf(this.yard.garden);
    this.setPlan(plan || squarePlan(15, undefined, this.yard) || emptyPlan(this.yard));
  }
  setPlan(plan) {
    this.yard = this.homes.yard(); // with the ground of every house that is theirs
    const g = perimeterOf(plan), stands = (l) => l.filter((s) => !this._taken(s.x, s.z)); // the plan itself knows no neighbours
    Object.assign(this, { plan, g, slots: g.slots, front: stands(g.front), outer: stands(g.outer), Y: g.Y, gates: g.gates, box: g.box });
    this._spots = null; this._reach = null; this._wall = null; this._anchors = null;
  }
  // Ground outside the wall where no trap or barricade can go: a house, a car, a lamp, water.
  _taken(x, z) {
    const w = this.world, L = w.layout || {};
    return Object.values(w.buildings).some((b) => b.number && Math.abs(x - b.pos.x) < b.size.w / 2 + 0.6 && Math.abs(z - b.pos.z) < b.size.d / 2 + 0.6)
      || !!w.solidAt?.(x, z, 0.6) || !!w.waterAt?.(x, z, 0.5) || [...(L.lamps || []), ...(L.props || [])].some((q) => Math.abs(q.x - x) < 0.9 && Math.abs(q.z - z) < 0.9);
  }
  // Which side of the yard a point lies on, counted from the middle of the plot, not from the house.
  sideAt(x, z) { return sideOfPoint(this.yard.centre[0], this.yard.centre[1], x, z); }
  onPlot(x, z) { return insidePoly(this.yard.plot, x, z); }
  // The point `d` metres outside the plot on a side, straight out from the middle of the wall there.
  offPlot(side, d) {
    const a = this.sideAnchor(side), v = sideVec(side);
    let x = a.x, z = a.z, k = 0;
    while (this.onPlot(x, z) && k++ < 80) { x += v.x; z += v.z; }
    return { x: x + v.x * d, z: z + v.z * d };
  }
  // inside the wall; how far outside it; which ring one is in (0 inside the wall, 1 between it
  // and the barricades further out, 2 beyond)
  inside(x, z) { return this.g.inside(x, z); }
  beyond(x, z, pad = 0.6) { return !this.g.inside(x, z) && polyDist(this.g.poly, x, z) > pad; }
  depth(x, z) { return (this.g.inside(x, z) ? 1 : -1) * polyDist(this.g.poly, x, z); } // metres inside the wall line
  zone(x, z) { return this.g.inside(x, z) ? 0 : this.g.outerPoly && insidePoly(this.g.outerPoly, x, z) ? 1 : 2; }
  // The middle of a side, `inset` metres inside it: of the longest stretch of it with open ground in
  // front. Beside a neighbour's house there are two metres of dark: nobody sees them come there.
  sideAnchor(side, inset = 0) {
    const A = (this._anchors ??= {})[side] ??= this._anchor(side);
    return { x: A.x - A.n.x * inset, z: A.z - A.n.z * inset, n: A.n, along: A.along };
  }
  _anchor(side) {
    const mine = this.g.edges.filter((e) => e.side === side), house = (x, z) => Object.values(this.world.buildings).some((b) => b.number && Math.abs(x - b.pos.x) < b.size.w / 2 + 0.6 && Math.abs(z - b.pos.z) < b.size.d / 2 + 0.6);
    let best = null, most = 0;
    for (const E of mine) for (let k = 0, from = null; k <= E.L; k++) {
      const x = E.a[0] + E.d.x * k, z = E.a[1] + E.d.z * k, open = k < E.L && ![1.5, 3, 5].some((d) => house(x + E.n.x * d, z + E.n.z * d));
      if (open) from ??= k;
      else if (from !== null) { if (k - from > most) { most = k - from; const m = Math.round((from + k) / 2); best = { x: E.a[0] + E.d.x * m, z: E.a[1] + E.d.z * m, n: E.n, along: E.d }; } from = null; }
    }
    const E = mine.sort((a, b) => b.L - a.L)[0] || this.g.edges[0];
    return most >= 5 ? best : { x: (E.a[0] + E.b[0]) / 2, z: (E.a[1] + E.b[1]) / 2, n: E.n, along: E.d };
  }
  slotById(id) { return this.slots.find((s) => s.id === id) || this.front.find((s) => s.id === id) || this.outer.find((s) => s.id === id) || null; }

  // What stands at a slot, if it is of the kind the plan wants there (a new plan may want a gate
  // where a palisade stands: that is built anew, and until then it does not count).
  at(slot) {
    const s = this.world.structures.get(slot.id);
    return s && (!slot.kind || slot.kind === 'barricade' || s.type === slot.kind) ? s : null;
  }
  // The gates one can really walk through: the plan's that stand, else whichever stand.
  openGates() {
    const built = this.gates.filter((g) => this.at(g.slot));
    if (built.length) return built;
    const any = this.world.structures.gates.map((s) => { const n = { x: Math.round(Math.sin(s.rot || 0)), z: Math.round(Math.cos(s.rot || 0)) }; return { x: s.x, z: s.z, n, al: { x: -n.z, z: n.x }, slot: s }; });
    return any.length ? any : this.gates;
  }
  // `half`: half a side of it, or { hx, hz }.
  free(x, z, half = 0.5) {
    if (!clearAt(this.world, x, z, both(half))) return false;
    const t = this.world.treeAt(x, z);
    return !t || this.onPlot(t.x, t.z);
  }
  // What has to be cleared before a thing of `half` can stand at p: hedges, old sheds, and trees on
  // their own ground. None of it ever makes a place impossible.
  blockersOf(p, half = 0.5) {
    const w = this.world, out = [];
    // A gate: and the way through it, three metres on either side. The other pieces of the wall: and two
    // metres along its inside, or an old hedge from wall to wall shuts a corner of the yard off
    if (p.kind && p.id?.startsWith('ring:')) {
      const n = sideVec(p.side), seen = new Map(), gate = p.kind === 'gate';
      for (const d of gate ? [-3, -2, -1, 0, 1, 2, 3] : [0, -1, -2]) for (const b of this.blockersOf({ x: p.x + n.x * d, z: p.z + n.z * d }, gate ? 0.8 : d ? 0.3 : half)) seen.set(b.id, b);
      return [...seen.values()];
    }
    for (const s of w.structures.values()) if (s.clear) { const h = (STRUCTURES[s.type]?.half ?? 0.5) + half - 0.05; if (Math.abs(s.x - p.x) < h && Math.abs(s.z - p.z) < h) out.push(s); }
    for (const t of w.trees) if (Math.abs(t.x - p.x) < half + 1 && Math.abs(t.z - p.z) < half + 1 && !w.destroyedTrees.has(t.id) && this.onPlot(t.x, t.z) && Math.hypot(t.x - p.x, t.z - p.z) < half + 0.55) out.push(t);
    return out;
  }
  _felled(x, z) { const t = this.world.treeAt(x, z); return !t || this.onPlot(t.x, t.z); } // no tree there, or one that can go

  side(side) {
    const mine = this.slots.filter((s) => s.side === side), up = mine.filter((s) => this.at(s));
    const traps = this.front.filter((s) => s.side === side && this.at(s));
    const hp = up.length ? up.reduce((n, s) => { const t = this.at(s); return n + t.hp / (t.maxHp || STRUCTURES[t.type].health); }, 0) / up.length : 0;
    return { side, total: mine.length, up: up.length, share: mine.length ? up.length / mine.length : 1, hp, traps: traps.length, outer: this.outerShare(side), walled: this.g.edges.some((e) => e.side === side && e.walled) };
  }

  openOuter(side) { return this.outer.filter((s) => (!side || s.side === side) && !this.at(s) && this._felled(s.x, s.z)).sort((a, b) => Math.abs(a.i) - Math.abs(b.i)); }
  // nothing planned is nothing left to build: 1
  outerShare(side = null) { const l = this.outer.filter((s) => !side || s.side === side); return l.length ? l.filter((s) => this.at(s)).length / l.length : 1; }
  closed() { return this.slots.every((s) => this.at(s)); }
  share() { return this.slots.length ? this.slots.filter((s) => this.at(s)).length / this.slots.length : 1; }

  // ---- what stands of the wall: of this plan and of an older one not yet torn down ----
  // The protections go by this, not by the plan: a wall drawn anew on paper protects nobody, and an
  // old one protects until it is gone (review: a new line switched the old wall's protections off).
  refresh() { this._wall = null; }
  _standing() {
    if (this._wall) return this._wall;
    const pieces = [...this.world.structures.values()].filter((s) => s.id.startsWith('ring:') && (s.type === 'palisade' || s.type === 'loophole' || s.type === 'gate'));
    const b = boundsOf(this.yard.plot), X = b.x0 - 6, Z = b.z0 - 6, M = Math.ceil((b.x1 - b.x0 + 12) / CELL) + 1, N = Math.ceil((b.z1 - b.z0 + 12) / CELL) + 1, grid = new Int32Array(M * N).fill(-1);
    const cell = (x, z) => { const i = Math.floor((x - X) / CELL), j = Math.floor((z - Z) / CELL); return i < 0 || j < 0 || i >= M || j >= N ? -1 : i * N + j; };
    // every piece blocks the square metre centred on it (four cells; a reach past it would take the inner strip of the north and west walls from the yard)
    pieces.forEach((p, k) => { for (const a of [-0.25, 0.25]) for (const b of [-0.25, 0.25]) { const c = cell(p.x + a, p.z + b); if (c >= 0) grid[c] = k; } });
    // stretches: pieces a metre apart (or round a corner) belong together; how far each is from an end of its stretch
    const at = new Map(pieces.map((p, k) => [`${Math.round(p.x * 2)},${Math.round(p.z * 2)}`, k])), next = pieces.map((p) => {
      const out = [];
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const k = at.get(`${Math.round((p.x + dx) * 2)},${Math.round((p.z + dz) * 2)}`); if (k !== undefined) out.push(k); }
      return out;
    });
    const toEnd = pieces.map(() => Infinity), queue = [];
    next.forEach((n, k) => { if (n.length < 2) { toEnd[k] = 0; queue.push(k); } });
    while (queue.length) { const k = queue.shift(); for (const m of next[k]) if (toEnd[m] > toEnd[k] + 1) { toEnd[m] = toEnd[k] + 1; queue.push(m); } }
    // the flood from the house: enclosed when it never reaches the edge
    const seen = new Uint8Array(M * N), start = cell(0, 0), stack = [start];
    let open = false;
    seen[start] = 1;
    while (stack.length && !open) {
      const c = stack.pop(), i = Math.floor(c / N), j = c % N;
      if (i === 0 || j === 0 || i === M - 1 || j === N - 1) { open = true; break; }
      for (const d of [N, -N, 1, -1]) { const q = c + d; if (!seen[q] && grid[q] < 0) { seen[q] = 1; stack.push(q); } }
    }
    let enclosed = null;
    if (!open) {
      const inside = (x, z) => { const c = cell(x, z); return c >= 0 && seen[c] === 1; };
      const gates = pieces.filter((p) => p.type === 'gate').map((p) => {
        const mine = this.gates.find((g) => g.slot.id === p.id); // a gate of this plan; one of an older faces the side its id names
        if (mine) return mine;
        const side = p.id.split(':')[1], n = sideVec(side);
        return { x: p.x, z: p.z, n, al: { x: -n.z, z: n.x }, side, slot: p };
      }).filter((g) => inside(g.x - g.n.x * 1.2, g.z - g.n.z * 1.2));
      enclosed = { inside, gates };
    }
    return (this._wall = { pieces, grid, N, cell, toEnd, enclosed });
  }
  // Does what stands close a ring round the house? Then { inside(x, z), gates }, else null.
  enclosed() { return this._standing().enclosed; }
  // Do the pieces of this plan, without what is left of an older one, close a ring round these points?
  closedRound(points) {
    const W = this._standing(), M = Math.round(W.grid.length / W.N), N = W.N, mine = (k) => k >= 0 && this.g.ids.has(W.pieces[k].id), seen = new Uint8Array(M * N), stack = points.map(([x, z]) => W.cell(x, z));
    if (stack.some((c) => c < 0)) return false;
    for (const c of stack) seen[c] = 1;
    while (stack.length) {
      const c = stack.pop(), i = Math.floor(c / N), j = c % N;
      if (i === 0 || j === 0 || i === M - 1 || j === N - 1) return false;
      for (const d of [N, -N, 1, -1]) { const q = c + d; if (!seen[q] && !mine(W.grid[q])) { seen[q] = 1; stack.push(q); } }
    }
    return true;
  }
  // Does a standing stretch of wall cross the line from a to b, with its ends at least `reach` m
  // from the crossing, so that one cannot just step round it?
  wallCut(ax, az, bx, bz, reach = 4) {
    const W = this._standing(), n = Math.ceil(Math.hypot(bx - ax, bz - az) / 0.25);
    for (let i = 1; i < n; i++) { const c = W.cell(ax + (bx - ax) * (i / n), az + (bz - az) * (i / n)), k = c >= 0 ? W.grid[c] : -1; if (k >= 0 && W.toEnd[k] >= reach) return true; }
    return false;
  }
  openSlots(side, lost = new Set()) {
    const kept = this.world.sim?.takeover?.keepsOld ? (s) => s.kind !== 'gate' && this.world.structures.get(s.id)?.type === 'gate' : () => false; // the old gates are the way out until the new wall closes
    const all = this.slots.filter((s) => (!side || s.side === side) && !this.at(s) && !kept(s)), late = this._acrossOldGates();
    const open = late.size && this.slots.some((s) => !late.has(s.id) && !this.at(s) && !kept(s)) ? all.filter((s) => !late.has(s.id)) : all;
    // built from outside (jobs.js build): where a neighbour's wall leaves no room for that, first, while one still gets in between the two walls
    const first = this.world.sim?.takeover?.keepsOld ? (s) => (this.standsOutside(s) ? 0 : 1) : () => 0;
    // (and three pieces beside each other are left open for that until those stand)
    const inner = this.world.sim?.takeover?.keepsOld && this.slots.some((s) => !this.at(s) && first(s)) ? this._wayIn(first) : [];
    return open.filter((s) => !inner.includes(s.id)).sort((a, b) => first(b) - first(a) || lost.has(b.id) - lost.has(a.id) || Math.abs(a.i) - Math.abs(b.i));
  }
  // Three pieces in a row of the new wall, not built yet, with room on both sides, nearest to those that have to be built from inside.
  _wayIn(tight) {
    if (this._inlet && this._inlet.plan === this.plan) return this._inlet.ids;
    const late = this._acrossOldGates(), E = this.enclosed(), free = (s) => s && !s.corner && s.kind !== 'gate' && !this.at(s) && !late.has(s.id) && !tight(s) && !E?.inside(s.x - sideVec(s.side).x * 1.25, s.z - sideVec(s.side).z * 1.25) && bodyOpenAt(this._doorless, s.x - sideVec(s.side).x * 1.25, s.z - sideVec(s.side).z * 1.25);
    const at = this.slots.filter((s) => !this.at(s) && tight(s)), far = (s) => Math.min(...at.map((t) => dist(t.x, t.z, s.x, s.z)));
    let best = null;
    for (let i = 1; i + 1 < this.slots.length; i++) { const l = [this.slots[i - 1], this.slots[i], this.slots[i + 1]]; if (l.every(free) && l[0].edge === l[2].edge && (!best || far(l[1]) < far(best[1]))) best = l; }
    this._inlet = { plan: this.plan, ids: (best || []).map((s) => s.id) };
    return this._inlet.ids;
  }
  // Where a body stands just outside a piece of the wall: [x, z], or null.
  standsOutside(s) {
    const v = sideVec(s.side), x = s.x + v.x * 1.25, z = s.z + v.z * 1.25;
    return bodyOpenAt(this._doorless, x, z) && !this.world.solids.tooNear(x, z, undefined, 0.45) && !Object.values(this.world.buildings).some((b) => Math.abs(x - b.pos.x) < b.size.w / 2 && Math.abs(z - b.pos.z) < b.size.d / 2) ? [x, z] : null;
  }
  // While the old wall has to hold (takeover.js): pieces of the new one that would shut one of its gates. They come last.
  _acrossOldGates() {
    if (!this.world.sim?.takeover?.keepsOld) return new Set();
    const old = (this.enclosed()?.gates || []).filter((g) => !this.g.ids.has(g.slot.id)).map((g) => gateAt(g, 1.5));
    return new Set(old.length ? this.slots.filter((s) => old.some((p) => dist(p.x, p.z, s.x, s.z) < 2.6)).map((s) => s.id) : []);
  }
  openFront(side) {
    return this.front.filter((s) => s.side === side && !this.at(s) && this._felled(s.x, s.z))
      .sort((a, b) => a.row - b.row || (Math.abs(a.i) % 2) - (Math.abs(b.i) % 2) || Math.abs(a.i) - Math.abs(b.i));
  }

  // ---- the house ----

  // Boards and furniture of the house as it was found.
  furnishing() {
    return [...HOME.inner.map(([x, z]) => ({ type: 'partition', x, z, rot: Math.abs(x) === 2 ? Math.PI / 2 : 0, id: `inner:${x}:${z}` })),
      ...HOME.props.map(([look, x, z, rot], i) => ({ type: 'prop', look, x, z, rot, id: `prop:${i}` }))];
  }
  rooms() { return { ...HOME.rooms, ...Object.fromEntries(Object.entries(this.annexes).filter(([k]) => this.annexDone(k)).map(([k, a]) => [k, a.room])), ...Object.assign({}, ...[...this.lived].map((id) => this.roomsOf(id))) }; }
  // The rooms of a house they took over, by the names they have for the settlement.
  roomsOf(id) { return Object.fromEntries(Object.entries(this.homes.rooms(id)).map(([k, r]) => [`${this.homes.nth(id)} house: ${k}`, r])); }
  // The houses they live in, the first one always.
  livedIds() { return ['ls-home', ...this.homes.taken.filter((id) => this.lived.has(id))]; }
  // In which of their houses is (x, z)? An id, or null. Lived in or not.
  houseAt(x, z) { return this.homes.ids().find((id) => { const { pos, size } = this.homes.building(id); return Math.abs(x - pos.x) < size.w / 2 && Math.abs(z - pos.z) < size.d / 2; }) || null; }
  roomAt(x, z) { return Object.entries(this.rooms()).find(([, r]) => inRoom(r, x, z))?.[0] || null; }
  indoors(x, z) { return !!this.roomAt(x, z) || (this.homes.taken.length > 0 && ![null, 'ls-home'].includes(this.houseAt(x, z))); }

  // A room they can add to the house: boards in the yard, then a doorway knocked into the wall.
  annexWalls(k) { return this.annexes[k].walls.map(([x, z]) => ({ id: `annex:${k}:${x}:${z}`, type: 'partition', x, z, rot: Math.abs(x) === 8 || Math.abs(x) === 2 ? Math.PI / 2 : 0 })); }
  annexDone(k) { return this.annexWalls(k).every((s) => this.at(s)) && this.doorwayOpen(k); }
  doorCells(k) {
    const a = this.annexes[k], v = this.world.buildings['ls-home'].vox, gz = a.door?.side > 0 ? v.gz0 + v.nz - 1 : v.gz0, out = [];
    if (!a.door) return out; // a back room: the way in is the yard doorway of the one before it
    for (let gx = Math.floor(a.door.x0 / V); gx < Math.floor(a.door.x1 / V); gx++) for (let k2 = 1; k2 <= 5; k2++) out.push(`${gx},${v.baseVy + k2},${gz}`);
    return out;
  }
  doorwayOpen(k) { return this.doorCells(k).every((c) => this.world.destroyed.has(c)); }
  // What is in the way of an annex, so that it would have to be moved first.
  annexBlockers(k) {
    const r = this.annexes[k].room, pad = (s) => 0.5 + Math.max(0.5, s.type === 'bed' ? 0.98 : STRUCTURES[s.type]?.half ?? 0.5); // up to the middle of its walls
    return [...this.world.structures.values()].filter((s) => !s.id.startsWith('annex:') && !s.id.startsWith('ring:') && !s.clear && inRoom(r, s.x, s.z, pad(s) + 0.45));
  }

  // Whether there is room for it inside the outline (the back rooms: a tighter yard has none).
  annexFits(k) { const r = this.annexes[k].room; return [r.x0, r.x1].every((x) => [r.z0, r.z1].every((z) => this.inside(x, z) && this.depth(x, z) > 1.2)); }

  // ---- where a new thing goes ----

  // { x, z, rot, why } or null. `effect` is what an invention does; plain things go by type.
  // `house`: a bed or chest for that house they took over, nowhere else.
  place(type, effect = null, sim = null, { house = null } = {}) {
    const of = (p) => halvesOf(type, p.rot, type === 'garden' ? 1.5 : 0.45);
    const E = this.enclosed(); // where an old wall still holds, inside that one
    const ok = (p) => { const h = of(p); return (!E || E.inside(p.x, p.z)) && this.free(p.x, p.z, h) && !this._inAnnexToBe(p, type) && (type === 'garden' || !byDoorway(this, p.x, p.z, h.hx + 0.95, h.hz + 0.95)); };
    // the best few by their score, and of those the first that shuts nobody off from anything
    const pick = (list) => list.find((p) => !this.cutsOff(p, of(p)) && !(house && this._shutsUp(p, of(p), house))) || null;
    const first = (list, why) => { const p = pick(list.filter(ok)); return p && { ...p, why }; };
    const best = (list, score, why) => { const b = pick(list.filter(ok).map((p) => [p, score(p)]).sort((x, y) => y[1] - x[1]).map(([p]) => p)); return b && { ...b, why: typeof why === 'function' ? why(b) : why }; };
    // 30 m: nothing of the kind anywhere near (Infinity would make every spot equally bad)
    const near = (types, p) => { let d = 30; for (const s of this.world.structures.values()) if (types.includes(s.type) || types.includes(s.effect)) d = Math.min(d, dist(s.x, s.z, p.x, p.z)); return d; };
    const YARD = this.Y, yard = [...YARD.small, ...YARD.beside];
    const room = (name) => [...this._roomSpots()].filter((p) => !name || this.roomAt(p.x, p.z) === name);
    if (house) return first(type === 'bed' ? this._bedSpots(this.roomsOf(house)) : this._roomSpots(this.roomsOf(house)), `in the ${this.homes.nth(house)} house`);
    switch (effect || type) {
      case 'garden': return first(YARD.garden, 'where the plan has the strawberry beds');
      case 'bed': return first([...ROOM.bed, ...this._bedSpots()], 'in the bedroom') || first(yard, 'in the yard, the house is full');
      case 'chest': return first([...ROOM.chest, ...room('living'), ...room()], 'with the other stores') || best(yard, (p) => -near(['chest'], p), 'in the yard, the house is full');
      case 'bench': return first(ROOM.bench, 'in the living room') || best(yard, (p) => -Math.hypot(p.x, p.z), 'close to the house');
      case 'tower': return best(YARD.tower, (p) => (sim ? sim.threatOf(this.sideAt(p.x, p.z)) : 0), (p) => `at the ${this.sideAt(p.x, p.z)} wall, where they come from`);
      case 'torch': case 'light': return best([...YARD.torch, ...yard], (p) => Math.min(near(['torch', 'light'], p), 12) + (YARD.torch.includes(p) ? 3 : 0), 'where it is still dark');
      case 'water': case 'grow': return best([...YARD.beside, ...yard], (p) => -near(['garden'], p) + (YARD.beside.includes(p) ? 2 : 0), 'right beside the strawberry beds');
      case 'rainbarrel': return first(YARD.barrels, 'where the plan has it') || best([...yard, ...YARD.beside], (p) => (sim ? sim.trafficAt(p.x, p.z) : 0) * 2 - near(['garden'], p) * 0.15 - near(['rainbarrel'], p) * -0.1, 'where people pass most, close to the beds');
      case 'alarm': return best(yard, (p) => (sim ? sim.threatOf(this.sideAt(p.x, p.z)) : 0) * 3 - Math.min(Math.abs(p.x), Math.abs(p.z)) * 0.2, (p) => `by the ${this.sideAt(p.x, p.z)} wall, where they come from`);
      case 'heal': case 'comfort': return first(room('bedroom'), 'in the bedroom') || best(yard, (p) => -Math.hypot(p.x, p.z), 'next to the house');
      case 'workshop': return best([...room('living'), ...yard], (p) => -near(['bench'], p), 'next to the workbench');
      case 'storage': return best([...room(), ...yard], (p) => -near(['chest'], p), 'with the other stores');
      case 'campfire': return best(yard, (p) => -dist(p.x, p.z, 0, (this.yard.garden === 'north' ? -1 : 1) * (HZ + 1)), 'by the kitchen');
      case 'cook': return best([...room('kitchen'), ...yard], (p) => -dist(p.x, p.z, 0, (this.yard.garden === 'north' ? -1 : 1) * (HZ + 1)), 'by the kitchen');
      default: return best(yard, (p) => -Math.hypot(p.x, p.z) * 0.3, 'in the yard');
    }
  }
  // Free floor in the rooms: on a half-metre grid, away from walls and doorways.
  _roomSpots(rooms = null) {
    if (!rooms && this._spots) return this._spots;
    const out = [];
    for (const [name, r] of Object.entries(rooms || this.rooms())) {
      if (NO_STORE.test(name)) continue;
      for (let x = r.x0 + 0.6; x <= r.x1 - 0.5; x += 1.1) for (let z = r.z0 + 0.6; z <= r.z1 - 0.5; z += 1.1) {
        const edge = x < r.x0 + 1.2 || x > r.x1 - 1.2 || z < r.z0 + 1.2 || z > r.z1 - 1.2; // along the walls only
        if (edge && !byDoorway(this, x, z)) out.push(at(+x.toFixed(2), +z.toFixed(2)));
      }
    }
    if (!rooms) this._spots = out;
    return out;
  }
  // Where a bed would stand along the walls of a room, either way round, the bedroom first, the first house before the others.
  _bedSpots(rooms = this.rooms()) {
    const out = [];
    for (const [name, r] of Object.entries(rooms).sort(([a], [b]) => bedOrder(a) - bedOrder(b))) {
      if (NO_STORE.test(name)) continue;
      out.push(...bedsAlong(r));
    }
    return out;
  }
  forget() { this._spots = null; this._shelters = null; this._windows = null; this._wall = null; this._floor = null; this._reach = null; }

  // Would a thing of `half` at p cut part of the house and the yard off? The floor within the
  // ring that can be walked to from the hallway, on the half-metre grid, before and with it:
  // a few cells less are what it stands on, more is a room nobody gets into any more.
  cutsOff(p, half) {
    const { hx, hz } = both(half);
    const { reach, key, open, M, N, X, Z } = this._flood();
    // what it stands on, of what could be walked to: the rest that is lost is cut off
    let foot = 0;
    for (let a = 0; a < M; a++) for (let b = 0; b < N; b++) {
      const x = X + (a + 0.5) * V, z = Z + (b + 0.5) * V;
      if (Math.abs(x - p.x) < hx + 0.35 && Math.abs(z - p.z) < hz + 0.35 && this._reach.seen[key(a, b)] && open(a, b, x, z)) foot++;
    }
    this._then = reach({ p, hx, hz }); this._last = this._then.n;
    return this._last < this._reach.n - foot - 2;
  }
  // After cutsOff: would it leave a bed or chest in that house, or itself, with nowhere to stand beside it?
  _shutsUp(p, half, id) {
    const { hx, hz } = both(half), { key, open, M, N, X, Z } = this._flood(), { seen } = this._then, { pos, size } = this.homes.building(id);
    const things = [{ x: p.x, z: p.z, hx, hz }];
    for (const s of this.world.structures.values()) if ((s.type === 'bed' || s.type === 'chest') && Math.abs(s.x - pos.x) < size.w / 2 && Math.abs(s.z - pos.z) < size.d / 2) things.push({ x: s.x, z: s.z, ...halvesOf(s.type, s.rot, 0.45) });
    return things.some((t) => {
      for (let a = Math.max(0, Math.floor((t.x - 2 - X) / V)); a < M && X + a * V < t.x + 2; a++) for (let b = Math.max(0, Math.floor((t.z - 2 - Z) / V)); b < N && Z + b * V < t.z + 2; b++) {
        const x = X + (a + 0.5) * V, z = Z + (b + 0.5) * V;
        if (!seen[key(a, b)] || !open(a, b, x, z) || Math.abs(x - t.x) > t.hx + 0.85 || Math.abs(z - t.z) > t.hz + 0.85 || dist(x, z, t.x, t.z) > 1.75 || (Math.abs(x - p.x) < hx + 0.45 && Math.abs(z - p.z) < hz + 0.45) || this.world.solids.tooNear(x, z, undefined, 0.45)) continue; // (as jobs.js standBy looks for it)
        const y = this.world.baseOf(t) + 0.5;
        if (!this.world.losBlocked(t.x, y, t.z, x, y, z)) return false; // (not from behind an inner wall)
      }
      return true;
    });
  }
  // Can one walk from the hallway to (x, z), doors and gates aside? Outside the yard: yes, as far as
  // this knows. A few seconds old at most, it is asked often.
  reachable(x, z) {
    const now = this.world.time;
    if (!this._reach || !(now - this._reach.at < 5 && now >= this._reach.at)) { this._flood(); this._reach.at = now; }
    const R = this._reach, a = Math.floor((x - R.X) / V), b = Math.floor((z - R.Z) / V);
    return a < 0 || b < 0 || a >= R.M || b >= R.N || (R.seen[a * R.N + b] === 1 && R.cells[a * R.N + b] === 1);
  }
  _flood() {
    const X = this.box.x0 - 0.5, Z = this.box.z0 - 0.5, M = Math.ceil((this.box.x1 + 0.5 - X) / V), N = Math.ceil((this.box.z1 + 0.5 - Z) / V), key = (i, j) => i * N + j;
    // which cells take a body is worked out once for as long as nothing is built or torn down
    const sig = `${this.world.structures.size}:${this.world.destroyed.size}:${M}:${N}`;
    if (this._floor?.sig !== sig) this._floor = { sig, open: new Int8Array(M * N).fill(-1) };
    const cells = this._floor.open, open = (a, b, x, z) => { const k = key(a, b); if (cells[k] < 0) cells[k] = bodyOpenAt(this._doorless, x, z) ? 1 : 0; return cells[k] === 1; };
    const reach = (blocked) => {
      const seen = new Uint8Array(M * N), q = [[Math.floor((0.25 - X) / V), Math.floor((0.25 - Z) / V)]];
      let n = 0;
      seen[key(...q[0])] = 1;
      while (q.length) {
        const [i, j] = q.pop(); n++;
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const a = i + di, b = j + dj;
          if (a < 0 || b < 0 || a >= M || b >= N || seen[key(a, b)]) continue;
          const x = X + (a + 0.5) * V, z = Z + (b + 0.5) * V;
          seen[key(a, b)] = 1;
          if (!open(a, b, x, z) || (blocked && Math.abs(x - blocked.p.x) < blocked.hx + 0.35 && Math.abs(z - blocked.p.z) < blocked.hz + 0.35)) continue;
          q.push([a, b]);
        }
      }
      return { n, seen };
    };
    if (this._reach?.sig !== sig) this._reach = { sig, ...reach(null), M, N, X, Z, cells, at: this.world.time };
    return { reach, key, open, M, N, X, Z };
  }
  // (a back room only once the one before it stands: until then its ground is for beds)
  _inAnnexToBe(p, type) {
    if (type === 'partition') return false;
    const near = Object.entries(this.annexes).filter(([, a]) => inRoom(a.room, p.x, p.z, 0.6));
    return near.length > 0 && !near.some(([k, a]) => inRoom(a.room, p.x, p.z) && this.annexDone(k)) && near.some(([k, a]) => !a.after || (this.annexDone(a.after) && this.annexFits(k)));
  }

  // Places to stand and shoot from on a side, best first: behind the loopholes once the ring
  // is closed, the windows of the house before that.
  // `house`: the windows whatever stands (the house stance, Sim._defence)
  posts(side, { house = false } = {}) {
    const v = sideVec(side), face = { x: v.x * 60, z: v.z * 60 }, d = this.side(side);
    // the loopholes that stand on this side, of this plan or an older one, once the wall there holds
    const E = this.enclosed(), holes = this._standing().pieces.filter((p) => p.type === 'loophole' && p.id.split(':')[1] === side); // ring:side:x_z
    if (!house && holes.length && (this.enclosed() || (d.walled && d.share > 0.9))) {
      const mid = this.sideAnchor(side), along = (p) => Math.abs((p.x - mid.x) * mid.along.x + (p.z - mid.z) * mid.along.z);
      return holes.sort((a, b) => along(a) - along(b))
        .map((s) => ({ x: s.x - v.x * 0.95, z: s.z - v.z * 0.95, face: { x: s.x + v.x * 40, z: s.z + v.z * 40 }, at: 'wall' }))
        .filter((p) => !this.world.isSolid(p.x, p.z) && (!E || E.inside(p.x, p.z))); // (not at a piece of a new wall outside the one that holds)
    }
    return this.windows(side).map((p) => this._behind(p, v)).filter(Boolean).map((p) => ({ ...p, face, at: 'house' }));
  }
  // Where to stand at a window with something in front of it (a bed, the fridge): further back or a step aside,
  // as long as a shot still gets out. In the first days the windows are all the defence there is.
  _behind(p, v) {
    const w = this.world, y = w.baseOf(p), out = { x: p.x + v.x * 3, y: y + 1.1, z: p.z + v.z * 3 };
    const next = this.lived.size > 0 && this.lived.has(this.houseAt(p.x, p.z)); // in the small rooms next door the middle may be free and a body not: there has to be a cell close by that takes one (Sim._post goes there)
    if (!next && !w.isSolid(p.x, p.z)) return p;
    if (!this._posts || this._posts.v !== w.structures.version) this._posts = { v: w.structures.version, at: new Map() };
    const key = `${p.x},${p.z}`;
    if (!this._posts.at.has(key)) this._posts.at.set(key, next && this._cellBy(p) ? p : this._aside(p, v, out, y, next));
    return this._posts.at.get(key);
  }
  _cellBy(p, near = 0.6) { const c = nearestOpen(this.world, p.x, p.z); return !!c && dist(c.x, c.z, p.x, p.z) < near && this.houseAt(c.x, c.z) === this.houseAt(p.x, p.z); }
  _aside(p, v, out, y, cells = false) {
    const w = this.world, at = (q) => (cells ? (Math.floor(q / CELL) + 0.5) * CELL : q);
    for (let back = 0; back <= 2.5; back += 0.25) for (const aside of [0, 0.25, -0.25, 0.5, -0.5, 0.75, -0.75]) {
      const x = at(p.x - v.x * back + v.z * aside), z = at(p.z - v.z * back + v.x * aside);
      if (bodyOpenAt(w, x, z) && (cells ? this._cellBy({ x, z }, 0.1) : !w.solids.tooNear(x, z, undefined, 0.45)) && !w.losBlocked(x, y + 1.4, z, out.x, out.y, out.z) && !shotStopped(w, { x, y: y + 1.4, z }, out)) return { x, z };
    }
    return null;
  }
  // The windows of the houses they live in, read off the walls, and where to stand behind each. Of a
  // house they took not those that look at the first one.
  windows(side) {
    this._windows ||= Object.assign({}, ...SIDES.map((s) => ({ [s]: [] })));
    if (!this._windows.at) { this._windows.at = 1; for (const id of this.livedIds()) for (const [s, l] of Object.entries(this._windowsOf(id))) this._windows[s].push(...l); }
    return this._windows[side];
  }
  _windowsOf(id) {
      const b = this.world.buildings[id], v = b.vox, row = v.baseVy + 3, inside = 0.95, out = {}, own = id === 'ls-home', { x: cx, z: cz } = b.pos, D = own ? null : this.homes.backDoor(id);
      const isOpen = (gx, gz) => !this.world.vctx.buildings.length || !solidAt(this.world, b, gx, row, gz);
      for (const s of SIDES) {
        if (!own && s === (cx > 0 ? 'west' : 'east')) continue;
        const cells = [];
        if (s === 'north' || s === 'south') { const gz = s === 'north' ? v.gz0 : v.gz0 + v.nz - 1; for (let gx = v.gx0 + 1; gx < v.gx0 + v.nx - 1; gx++) if (isOpen(gx, gz)) cells.push((gx + 0.5) * V); }
        else { const gx = s === 'west' ? v.gx0 : v.gx0 + v.nx - 1; for (let gz = v.gz0 + 1; gz < v.gz0 + v.nz - 1; gz++) if (isOpen(gx, gz)) cells.push((gz + 0.5) * V); }
        const groups = [];
        for (const c of cells) { const g = groups.at(-1); if (g && c - g.at(-1) < 0.6) g.push(c); else groups.push([c]); }
        const vec = sideVec(s);
        const door = (m) => !own && !vec.x && D && vec.z === D.side && m > D.x0 && m < D.x1; // the back door is no window
        out[s] = groups.filter((g) => { const m = (g[0] + g.at(-1)) / 2; return g.length <= 3 && Math.abs(m - (vec.x ? cz : cx)) > 1.2 && !door(m); })
          .map((g) => { const m = (g[0] + g.at(-1)) / 2; return vec.x ? { x: cx + vec.x * (b.size.w / 2 - inside), z: m } : { x: m, z: cz + vec.z * (b.size.d / 2 - inside) }; });
      }
      return out;
  }

  // Somewhere indoors, out of the line of fire: the hallway; in a house they took over the free floor
  // away from its windows.
  shelter(n = 0, id = 'ls-home') {
    if (id !== 'ls-home' && this.lived.has(id)) { const l = ((this._shelters ||= {})[id] ||= this._shelterOf(id)); if (l.length) return l[n % l.length]; }
    const [x, z] = HOME.shelter[n % HOME.shelter.length]; return { x, z };
  }
  _shelterOf(id) {
    const at = (windows, gap) => {
      const out = [];
      for (const [, r] of Object.entries(this.homes.rooms(id)).sort(([a], [b]) => (b === 'hall') - (a === 'hall'))) for (let x = Math.ceil(r.x0) + 0.25; x < r.x1; x += 0.5) for (let z = Math.ceil(r.z0) + 0.25; z < r.z1; z += 0.5) {
        if (out.some((o) => dist(o.x, o.z, x, z) < gap) || windows.some((q) => dist(q.x, q.z, x, z) < 1.8) || !bodyOpenAt(this.world, x, z) || this.world.solids.tooNear(x, z, undefined, 0.45) || !this.reachable(x, z)) continue;
        out.push({ x, z });
      }
      return out;
    };
    const away = at(Object.values(this._windowsOf(id)).flat(), 1);
    return away.length >= 4 ? away : at([], 0.7);
  }

  weakest(side) {
    let best = null, bh = Infinity;
    for (const s of this.slots) {
      if (s.side !== side || s.corner || Math.abs(s.i) > s.L / 2 - 2) continue;
      const t = this.at(s), hp = t ? t.hp : 0;
      if (hp + Math.abs(s.i) * 2 < bh) { bh = hp + Math.abs(s.i) * 2; best = s; }
    }
    return best;
  }
}
// the voxel at a cell is wood or stone and not broken
function solidAt(world, b, gx, gy, gz) {
  return !!buildingMaterialAt(b, gx, gy, gz) && !world.destroyed.has(`${gx},${gy},${gz}`);
}
