// The town around the home of /longsim, deterministic from the seed like everything in
// worldgen.js. The home and its yard are the middle of it: a ring road runs right outside
// the yard wall, and the centre faces it, house beside house and the shops (a bakery, a
// pharmacy, a hardware store, the police station). Four main streets lead out; along them
// the houses stand further apart the further out they are, the supermarket and the school
// among them. Between the main streets: a park, a wood, a farm with its fields and barn, a
// meadow, in an order of their own for every seed. Pines all round.
//
// A building is drawn in its own frame first: i along the wall with the door, j into the
// depth, both in voxel cells, j = ND - 1 the front wall with the door in the middle. Inner
// walls are runs of whole columns (shared/voxel.js `inner`), the gaps in them doorways.
// The frame is then turned to where the door looks.

import { computeBuildingVox, V } from './voxel.js';
import { carContainer, carFits, parkCars, CAR } from './cars.js';

export const TOWN = {
  ST: 3, // half the width of a street (m)
  WALK: 2, // pavement beside it
  END: 96, // where the streets stop
  SPAWN: 112, // attacks come from this far out
  Q: [50, 92], // the land between the main streets, from the middle out
};

// The yard of a run: how far its wall stands from the middle (`R`, the barricades `OUTER`
// further out) and where its two gates are. Drawn from the seed, so that no two runs build the
// same settlement. Everything of the town keeps clear of `edge`, which is where the ring road
// begins.
export function yardOf(rng) {
  const R = 14 + Math.floor(rng() * 5), sides = ['north', 'south', 'east', 'west'];
  const pairs = [['north', 'south'], ['east', 'west'], ['north', 'east'], ['south', 'west'], ['north', 'west'], ['south', 'east']], two = pairs[Math.floor(rng() * pairs.length)];
  const gates = two.map((side) => ({ side, i: Math.round((rng() - 0.5) * 2 * (R - 5)) }));
  void sides;
  return { R, OUTER: R + 4, gates, edge: R + 7 };
}

const NAMES = ['Becker', 'Hoffmann', 'Schulz', 'Weber', 'Krüger', 'Lange', 'Vogel', 'Brandt', 'Seidel', 'Fuchs', 'Kühn', 'Roth', 'Peters', 'Haas', 'Busch', 'Graf'];
const rangeOf = (rng, a, b) => a + rng() * (b - a);

// ---- drawing the rooms ----

function plan(NW, ND) { return { NW, ND, walls: [], rooms: [], gaps: [], low: [] }; }
// A straight run of wall columns from (i0, j0) to (i1, j1); `cuts` are [from, to] doorways.
// `top`: the highest row of a low one (a shop shelf, a counter), the ceiling otherwise.
function wall(p, i0, j0, i1, j1, cuts = [], top = undefined) {
  const alongI = j0 === j1, a0 = alongI ? i0 : j0, a1 = alongI ? i1 : j1;
  let s = a0;
  const push = (x, y) => (top !== undefined ? p.low : p.walls).push(alongI ? [x, j0, y, j0, top] : [i0, x, i0, y, top]);
  for (const [c0, c1] of [...cuts].sort((x, y) => x[0] - y[0])) {
    if (c0 > s) push(s, c0 - 1);
    for (let c = Math.max(c0, a0); c <= Math.min(c1, a1); c++) p.gaps.push(alongI ? [c, j0] : [i0, c]);
    s = Math.max(s, c1 + 1);
  }
  if (s <= a1) push(s, a1);
}
const room = (p, kind, i0, i1, j0, j1) => p.rooms.push({ kind, i0, i1, j0, j1 });
const door3 = (c) => [c - 1, c + 1];
const mid = (a, b) => (a + b) >> 1;

// A house: a hallway from the front door, rooms off it.
function housePlan(rng, NW, ND) {
  const p = plan(NW, ND), ic = NW >> 1, L = ic - 3, R = ic + 3, m = ND >> 1;
  const [left, right] = rng() < 0.5 ? ['l', 'r'] : ['r', 'l'];
  const k = (side, a, b) => (side === left ? a : b);
  if (rng() < 0.55) { // the hall runs to the back wall: two rooms on either side
    const front = [m + 1, ND - 2], back = [1, m - 1], bath = rng() < 0.7 ? 'bathroom' : 'bedroom';
    for (const [col, side, i0, i1] of [[L, 'l', 1, L - 1], [R, 'r', R + 1, NW - 2]]) {
      wall(p, col, 1, col, ND - 2, [door3(mid(...front)), door3(mid(...back))]);
      wall(p, i0, m, i1, m);
      room(p, k(side, 'living', 'kitchen'), i0, i1, ...front);
      room(p, k(side, 'bedroom', bath), i0, i1, ...back);
    }
    room(p, 'hall', L + 1, R - 1, 1, ND - 2);
  } else { // a short hall, and one big room across the back
    wall(p, 1, m, NW - 2, m, [[ic - 1, ic + 1]]);
    for (const [col, side, i0, i1] of [[L, 'l', 1, L - 1], [R, 'r', R + 1, NW - 2]]) {
      wall(p, col, m + 1, col, ND - 2, [door3(mid(m + 1, ND - 2))]);
      room(p, k(side, 'kitchen', rng() < 0.5 ? 'bathroom' : 'bedroom'), i0, i1, m + 1, ND - 2);
    }
    room(p, 'living', 1, NW - 2, 1, m - 1);
    room(p, 'hall', L + 1, R - 1, m + 1, ND - 2);
  }
  return p;
}

// A supermarket: the shop floor with its rows of shelves and the tills, the store behind,
// an office in a corner. Doors at the front and the back.
function marketPlan(NW, ND) {
  const p = plan(NW, ND), ic = NW >> 1;
  wall(p, 1, 8, NW - 2, 8, [door3(12), door3(NW - 13)]);
  room(p, 'storage', 1, NW - 2, 1, 7);
  wall(p, NW - 12, ND - 10, NW - 12, ND - 2, [door3(ND - 6)]);
  wall(p, NW - 12, ND - 11, NW - 2, ND - 11);
  room(p, 'office', NW - 11, NW - 2, ND - 10, ND - 2);
  for (const j of [13, 18, 23]) wall(p, 8, j, NW - 16, j, [[ic - 2, ic]], 2);
  for (const [a, b] of [[10, 14], [18, 22]]) wall(p, a, ND - 7, b, ND - 7, [], 2);
  room(p, 'shop', 1, NW - 2, 9, ND - 2);
  return p;
}

// A school: a corridor from one end to the other, classrooms off it, the entrance hall in the
// front, the canteen with the back door behind.
function schoolPlan(NW, ND) {
  const p = plan(NW, ND), ic = NW >> 1, c0 = (ND >> 1) - 4, c1 = (ND >> 1) + 3;
  const back = [[1, 15], [17, 25], [27, 41], [43, 51], [53, NW - 2]], front = [[1, 15], [17, ic - 6], [ic + 6, 51], [53, NW - 2]];
  wall(p, 1, c0, NW - 2, c0, back.map(([a, b]) => door3(mid(a, b))));
  wall(p, 1, c1, NW - 2, c1, [...front.map(([a, b]) => door3(mid(a, b))), [ic - 3, ic + 2]]);
  for (const i of [16, 26, 42, 52]) wall(p, i, 1, i, c0 - 1);
  for (const i of [16, ic - 5, ic + 5, 52]) wall(p, i, c1 + 1, i, ND - 2);
  back.forEach(([a, b], n) => room(p, ['classroom', 'toilets', 'canteen', 'staff', 'classroom'][n], a, b, 1, c0 - 1));
  front.forEach(([a, b], n) => room(p, ['classroom', 'classroom', 'classroom', 'classroom'][n], a, b, c1 + 1, ND - 2));
  room(p, 'corridor', 1, NW - 2, c0 + 1, c1 - 1);
  room(p, 'entrance', ic - 4, ic + 4, c1 + 1, ND - 2);
  return p;
}

// What goes into a room, along its walls: [container | prop, type, chance, cells along the wall]
const FURNISH = {
  kitchen: [['c', 'fridge'], ['p', 'counter'], ['p', 'stove'], ['c', 'cupboard'], ['p', 'sink'], ['c', 'drawer', 0.4]],
  living: [['p', 'sofa'], ['c', 'drawer'], ['p', 'sofa', 0.6], ['c', 'cupboard', 0.5], ['p', 'table', 0.5]],
  bedroom: [['p', 'wardrobe'], ['c', 'drawer'], ['c', 'locker', 0.5], ['c', 'crate', 0.3]],
  bathroom: [['p', 'toilet'], ['p', 'basin'], ['c', 'cupboard'], ['p', 'bathtub', 0.6, 4]],
  hall: [['c', 'locker', 0.25], ['c', 'toolbox', 0.2]],
  storage: [['c', 'crate'], ['c', 'crate'], ['c', 'toolbox'], ['c', 'crate'], ['c', 'locker'], ['c', 'cooler'], ['c', 'crate', 0.6]],
  office: [['c', 'desk'], ['c', 'locker'], ['c', 'drawer']],
  shop: [],
  classroom: [['c', 'desk'], ['c', 'desk', 0.7], ['c', 'locker', 0.6], ['p', 'table'], ['p', 'table', 0.6]],
  toilets: [['p', 'toilet'], ['p', 'toilet'], ['p', 'basin'], ['c', 'cupboard']],
  canteen: [['c', 'fridge'], ['c', 'cupboard'], ['p', 'counter'], ['p', 'stove'], ['c', 'cupboard', 0.6], ['p', 'table'], ['p', 'table']],
  staff: [['c', 'fridge'], ['c', 'desk'], ['c', 'locker'], ['p', 'sofa'], ['c', 'cupboard', 0.5]],
  corridor: [['c', 'locker'], ['c', 'locker'], ['c', 'locker', 0.6], ['c', 'locker', 0.4]],
  entrance: [],
  // the shops of the centre: what is sold in front, the store behind
  bakery: [['c', 'shelf'], ['c', 'cupboard'], ['c', 'fridge'], ['p', 'counter'], ['c', 'shelf', 0.6]],
  'bakery-back': [['c', 'fridge'], ['c', 'crate'], ['p', 'stove'], ['c', 'cupboard', 0.6]],
  pharmacy: [['c', 'medcab'], ['c', 'medcab'], ['c', 'shelf'], ['p', 'counter'], ['c', 'medcab', 0.6]],
  'pharmacy-back': [['c', 'medcab'], ['c', 'cupboard'], ['c', 'drawer', 0.6]],
  hardware: [['c', 'toolbox'], ['c', 'shelf'], ['c', 'crate'], ['p', 'counter'], ['c', 'toolbox', 0.6]],
  'hardware-back': [['c', 'crate'], ['c', 'crate'], ['c', 'toolbox'], ['c', 'locker', 0.6]],
  police: [['c', 'desk'], ['c', 'desk'], ['c', 'locker'], ['p', 'counter']],
  'police-back': [['c', 'gunlocker'], ['c', 'gunlocker', 0.7], ['c', 'locker'], ['c', 'locker', 0.6]],
  barn: [['c', 'sack'], ['c', 'sack'], ['c', 'crate'], ['c', 'toolbox'], ['c', 'crate', 0.6], ['c', 'sack', 0.6]],
};

// A shop: the room one walks into with its counter, the store behind it.
function shopPlan(kind) {
  return (NW, ND) => {
    const p = plan(NW, ND), m = Math.floor(ND * 0.45);
    wall(p, 1, m, NW - 2, m, [door3(NW - 4)]);
    room(p, kind, 1, NW - 2, m + 1, ND - 2);
    room(p, `${kind}-back`, 1, NW - 2, 1, m - 1);
    return p;
  };
}
// A barn: one big room, stalls along one side of it.
function barnPlan(NW, ND) {
  const p = plan(NW, ND);
  for (let i = 6; i < NW - 4; i += 6) wall(p, i, 1, i, 6, [], 2);
  room(p, 'barn', 1, NW - 2, 7, ND - 2);
  return p;
}

// Places along the walls of a room, a body clear of every doorway: { u, v, du, dv, cells }
// in the frame of the plan (u, v in cells, the middle of the thing; du, dv where it faces).
function slots(p, r, w = 2) {
  const out = [], near = (i, j) => p.gaps.some(([a, b]) => Math.abs(a - i) <= 2 && Math.abs(b - j) <= 2);
  const fits = (cells) => cells.every(([i, j]) => !near(i, j));
  const sides = [
    [r.i0, r.i1, (i) => [[i, r.j0], [i, r.j0 + 1]], (i) => ({ u: i + w / 2, v: r.j0 + 1, du: 0, dv: 1 })], // along the back of the room
    [r.i0, r.i1, (i) => [[i, r.j1], [i, r.j1 - 1]], (i) => ({ u: i + w / 2, v: r.j1, du: 0, dv: -1 })],
    [r.j0, r.j1, (j) => [[r.i0, j], [r.i0 + 1, j]], (j) => ({ u: r.i0 + 1, v: j + w / 2, du: 1, dv: 0 })],
    [r.j0, r.j1, (j) => [[r.i1, j], [r.i1 - 1, j]], (j) => ({ u: r.i1, v: j + w / 2, du: -1, dv: 0 })],
  ];
  for (const [a0, a1, cellsAt, place] of sides) {
    for (let a = a0 + (a0 === r.i0 || a0 === r.j0 ? 0 : 0); a + w - 1 <= a1; a += 2) {
      const cells = [];
      for (let k = 0; k < w; k++) cells.push(...cellsAt(a + k));
      if (fits(cells)) out.push({ ...place(a), cells });
    }
  }
  return out;
}

// Fill the rooms: containers and props along the walls, a few places to stand in the middle.
function furnish(rng, p, extra = []) {
  const used = new Set(), items = [], stand = [];
  const take = (s) => { if (s.cells.some(([i, j]) => used.has(`${i},${j}`))) return false; for (const [i, j] of s.cells) used.add(`${i},${j}`); return true; };
  for (const [i0, j0, i1, j1] of [...p.walls, ...p.low]) for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) used.add(`${i},${j}`);
  // the floor in front of a container stays free: somewhere to stand while searching it
  // (two props beside it and one in front shut a cupboard in, and the looter waited for ever)
  const front = (s) => s.cells.map(([i, j]) => [i + s.du * 2, j + s.dv * 2]);
  const keep = (s) => { for (const [i, j] of front(s)) used.add(`${i},${j}`); };
  for (const e of extra) { take(e); items.push(e); if (e.what === 'c') keep(e); }
  for (const r of p.rooms) {
    for (const [what, type, chance = 1, w = 2] of FURNISH[r.kind] || []) {
      if (rng() > chance) continue;
      const inRoom = ([i, j]) => i >= r.i0 && i <= r.i1 && j >= r.j0 && j <= r.j1;
      const free = slots(p, r, w).filter((s) => !s.cells.some(([i, j]) => used.has(`${i},${j}`)) && (what !== 'c' || front(s).every((c) => inRoom(c) && !used.has(`${c[0]},${c[1]}`))));
      if (!free.length) break;
      const s = free[Math.floor(rng() * free.length)];
      take(s);
      if (what === 'c') keep(s);
      items.push({ ...s, what, type, room: r.kind });
    }
    for (let n = 0; n < 8; n++) { // in the middle of it, where nothing stands
      const i = Math.floor(rangeOf(rng, r.i0 + 2, r.i1 - 1)), j = Math.floor(rangeOf(rng, r.j0 + 2, r.j1 - 1));
      if (i > r.i0 && i < r.i1 && j > r.j0 && j < r.j1 && !used.has(`${i},${j}`)) stand.push({ u: i + 0.5, v: j + 0.5, room: r.kind });
    }
  }
  return { items, stand };
}

// The shelves of the supermarket stand along their rows, the tills behind the counters.
function marketShelves(p, rng) {
  const out = [], ic = p.NW >> 1;
  for (const j of [13, 18, 23]) {
    for (const i of [9, 14, 19, 32, 37]) {
      if (rng() < 0.15) continue;
      const north = (i + j) % 2 === 0, jj = north ? j - 1 : j + 1; // against the row, facing the aisle
      out.push({ what: 'c', type: 'shelf', u: i + 1.5, v: jj + 0.5, du: 0, dv: north ? -1 : 1, cells: [[i, jj], [i + 1, jj], [i + 2, jj]], room: 'shop' });
    }
  }
  for (const j of [12, 16, 20, 24]) out.push({ what: 'c', type: 'cooler', u: 2, v: j + 1, du: 1, dv: 0, cells: [[1, j], [2, j], [1, j + 1], [2, j + 1]], room: 'shop' });
  for (const a of [12, 20]) out.push({ what: 'c', type: 'drawer', u: a + 1, v: p.ND - 7.5, du: 0, dv: -1, cells: [[a, p.ND - 8], [a + 1, p.ND - 8]], room: 'shop' }); // the tills
  void ic;
  return out;
}

// ---- the frame of a plan turned to where its door looks ----

function framer(door, NW, ND, w, d) {
  const pt = (u, v) => door.axis === 'z' ? (door.side > 0 ? [u, v] : [NW - u, ND - v]) : (door.side > 0 ? [v, NW - u] : [ND - v, u]);
  const dir = (du, dv) => door.axis === 'z' ? (door.side > 0 ? [du, dv] : [-du, -dv]) : (door.side > 0 ? [dv, -du] : [-dv, du]);
  return {
    local: (u, v) => { const [x, z] = pt(u, v); return [x * V - w / 2, z * V - d / 2]; },
    rot: (du, dv) => { const [x, z] = dir(du, dv); return Math.atan2(x, z); },
    cell: (i, j) => { const [x, z] = pt(i + 0.5, j + 0.5); return [Math.floor(x), Math.floor(z)]; },
  };
}

// A building of the town: shell, inner walls, furniture, the places its dead stand.
function townBuilding(rng, { id, number, kind, name, x, z, W, D, door, back = false, wall = 'wood', draw, extra }, seed, terrain) {
  const NW = W / V, ND = D / V, w = door.axis === 'z' ? W : D, d = door.axis === 'z' ? D : W;
  const b = {
    id, cityId: 'ls', name, kind, street: 'Dorf', number, pos: { x, z }, size: { w, d }, floors: 1, height: 3.5, rot: 0,
    doors: back ? [door, { axis: door.axis, side: -door.side }] : [door], door: { lx: 0, lz: d / 2 }, windows: true, wall, safety: 'safe', containers: [],
  };
  b.vox = computeBuildingVox(b, seed, terrain);
  b.baseY = b.vox.baseVy * V;
  if (wall !== 'wood') b.vox.wall = wall;
  const p = draw(NW, ND), f = framer(door, NW, ND, w, d);
  // the doorways of the shell are kept clear like the ones inside
  for (const jj of back ? [ND - 1, 0] : [ND - 1]) for (let i = (NW >> 1) - 2; i <= (NW >> 1) + 1; i++) p.gaps.push([i, jj]);
  const rect = ([i0, j0, i1, j1, top]) => {
    const [a, b0] = f.cell(i0, j0), [c, e] = f.cell(i1, j1), v = [];
    v.push(Math.min(a, c) + b.vox.gx0, Math.min(b0, e) + b.vox.gz0, Math.max(a, c) + b.vox.gx0, Math.max(b0, e) + b.vox.gz0);
    if (top !== undefined) v.push(top);
    return v;
  };
  b.vox.inner = [...p.walls, ...p.low].map(rect);
  const { items, stand } = furnish(rng, p, extra ? extra(p, rng) : []);
  b.props = [];
  for (const it of items) {
    const [lx, lz] = f.local(it.u, it.v), rot = +f.rot(it.du, it.dv).toFixed(3);
    if (it.what === 'c') b.containers.push({ id: `${id}:c${b.containers.length}`, type: it.type, lx: +lx.toFixed(2), lz: +lz.toFixed(2), rot, searched: false, room: it.room });
    else b.props.push({ look: it.type, x: +(x + lx).toFixed(2), z: +(z + lz).toFixed(2), rot });
  }
  b.spots = stand.map((s) => { const [lx, lz] = f.local(s.u, s.v); return [+(x + lx).toFixed(2), +(z + lz).toFixed(2)]; });
  b.rooms = p.rooms.map((r) => r.kind);
  return b;
}

// ---- the town ----

// The corners walkers go by along `streets`: the ends of every line and points on it at most
// 12 m apart. server/longsim/streets.js links them.
export const STEP = 12;
export function streetNodes(streets) {
  const out = new Map();
  for (const [x0, z0, x1, z1] of streets) {
    const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / STEP));
    for (let k = 0; k <= n; k++) { const x = +(x0 + ((x1 - x0) * k) / n).toFixed(2), z = +(z0 + ((z1 - z0) * k) / n).toFixed(2); out.set(`${x},${z}`, [x, z]); }
  }
  return [...out.values()];
}

const SHOPS = { bakery: 'the bakery', pharmacy: 'the pharmacy', hardware: 'the hardware store', police: 'the police station' };

// `yard` from yardOf. Returns { buildings, paint, lamps, props, trees, streets }: `streets`
// are the lines walkers follow (server/longsim/streets.js), [x0, z0, x1, z1] that meet at
// their ends.
export function generateTown(rng, seed, terrain, yard) {
  const { ST, WALK, END } = TOWN, buildings = [], paint = [], lamps = [], props = [], streets = [];
  const rect = (kind) => (x0, z0, x1, z1) => paint.push([Math.min(x0, x1), Math.min(z0, z1), Math.max(x0, x1), Math.max(z0, z1), kind]);
  const G = rect('gravel'), P = rect('paving'), A = rect('asphalt'), LINE = rect('line'), SOIL = rect('soil');
  const sides = [['north', 0, -1], ['south', 0, 1], ['east', 1, 0], ['west', -1, 0]];
  // the ring road round the yard, its pavement, the line where the centre begins
  const R0 = yard.edge, R1 = R0 + 2 * ST, RC = (R0 + R1) / 2, P1 = R1 + WALK, F = P1 + 1;
  let number = 0;
  const put = (o) => { const n = ++number, b = townBuilding(rng, { ...o, number: n, id: o.id || `ls-h${n}` }, seed, terrain); if (o.area) b.area = o.area; buildings.push(b); return b; };
  // a building whose front wall stands on line `f` of a street running along `axis`, centred
  // at `c` along it, reaching `dir` away from the street
  const lot = (axis, f, dir, c, W, D, o) => put({ ...o, W, D, x: axis === 'x' ? c : f + dir * D / 2, z: axis === 'x' ? f + dir * D / 2 : c, door: axis === 'x' ? { axis: 'z', side: -dir } : { axis: 'x', side: -dir } });
  const name = () => `the ${NAMES[(number * 5 + seed) % NAMES.length]}s' house`;
  const width = (lo, hi) => 2 * Math.round(rangeOf(rng, lo / 2, hi / 2));

  // ---- the centre: house beside house along the ring road, four of them shops ----
  const frontages = [];
  for (const [, vx, vz] of sides) {
    const axis = vx ? 'z' : 'x', dir = vx || vz;
    for (const half of [-1, 1]) frontages.push({ axis, f: dir * F, dir, a0: half < 0 ? -(F - 1) : 5, a1: half < 0 ? -5 : F - 1 });
  }
  const core = [];
  for (const fr of frontages) {
    for (let a = fr.a0; ;) {
      const W = width(8, 12);
      if (a + W > fr.a1) break;
      core.push({ ...fr, c: a + W / 2, W, D: width(9, 11) });
      a += W + (rng() < 0.75 ? 1 : 3); // terraced, now and then a passage between two
    }
  }
  const shopAt = new Map();
  for (const k of Object.keys(SHOPS)) { let i; do i = Math.floor(rng() * core.length); while (shopAt.has(i)); shopAt.set(i, k); }
  core.forEach((l, i) => {
    const k = shopAt.get(i);
    lot(l.axis, l.f, l.dir, l.c, l.W, l.D, k ? { kind: k, name: SHOPS[k], wall: 'brick', draw: shopPlan(k) } : { kind: 'house', area: 'centre', name: name(), wall: rng() < 0.8 ? 'brick' : 'wood', draw: (a, b) => housePlan(rng, a, b) });
  });

  // ---- the main streets out of town, houses along them further apart the further out ----
  const big = { supermarket: { W: 30, D: 20, wall: 'brick', back: true, draw: marketPlan, extra: marketShelves, name: 'the supermarket' }, school: { W: 34, D: 22, wall: 'brick', back: true, draw: schoolPlan, name: 'the school' } };
  const out = [];
  for (const [side, vx, vz] of sides) for (const s of [-1, 1]) out.push({ side, axis: vx ? 'x' : 'z', vx, vz, s }); // a side of a main street
  const bigAt = { supermarket: out[Math.floor(rng() * out.length)] };
  do bigAt.school = out[Math.floor(rng() * out.length)]; while (bigAt.school.side === bigAt.supermarket.side);
  const near = Math.round(F + 12), parks = []; // where the centre ends
  for (const o of out) {
    // the street runs along o.axis (x for east/west): `along` is the distance from the middle
    const f = o.s * (ST + WALK + 3), r0 = Math.round(near + 2);
    let at = r0;
    const kinds = Object.entries(bigAt).filter(([, v]) => v === o).map(([k]) => k);
    for (const k of kinds) { // the big ones first, near the centre: with a car park beside the supermarket
      const B = big[k], dir = Math.sign(o.vx + o.vz), c = dir * (at + B.W / 2);
      const b = lot(o.axis, f, o.s, c, B.W, B.D, { kind: k, ...B, id: k === 'supermarket' ? 'ls-market' : 'ls-school' });
      if (k === 'supermarket') parks.push({ b, o, c, from: at, to: at + B.W });
      at += B.W + (k === 'supermarket' ? 16 : 8);
    }
    while (at < END - 12) {
      const W = width(10, 14), keep = 0.92 - 0.55 * (at - r0) / (END - r0);
      if (rng() < keep) {
        const dir = Math.sign(o.vx + o.vz), c = dir * (at + W / 2);
        lot(o.axis, f, o.s, c, W, width(9, 12), { kind: 'house', area: 'suburb', name: name(), wall: rng() < 0.45 ? 'brick' : 'wood', draw: (a, b) => housePlan(rng, a, b) });
      }
      at += W + Math.round(rangeOf(rng, 5, 14) + (at - r0) * 0.12); // whole metres: the walls stand on the voxel grid
    }
  }

  // ---- the land between them: a park, a wood, a farm, a meadow, in any order ----
  const [q0, q1] = TOWN.Q, qc = (q0 + q1) / 2, uses = ['park', 'wood', 'farm', 'meadow'].sort(() => rng() - 0.5);
  const quads = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sz], i) => ({ sx, sz, use: uses[i], x0: Math.min(sx * q0, sx * q1), x1: Math.max(sx * q0, sx * q1), z0: Math.min(sz * q0, sz * q1), z1: Math.max(sz * q0, sz * q1), cx: sx * qc, cz: sz * qc }));
  const diag = (q, short = 0) => { // a track from the corner of the ring road out to the middle of it
    const a = [q.sx * RC, q.sz * RC], b = [q.cx - q.sx * short, q.cz - q.sz * short];
    streets.push([...a, ...b]);
    for (let t = 0; t <= 1; t += 0.5 / Math.hypot(b[0] - a[0], b[1] - a[1])) { const x = a[0] + (b[0] - a[0]) * t, z = a[1] + (b[1] - a[1]) * t; G(x - 0.75, z - 0.75, x + 0.75, z + 0.75); }
  };
  let farm = null, park = null;
  for (const q of quads) {
    if (q.use !== 'meadow') diag(q, q.use === 'park' ? 6 : 0); // not into the fountain
    if (q.use === 'park') {
      park = q;
      G(q.x0 + 4, q.cz - 1, q.x1 - 4, q.cz + 1); G(q.cx - 1, q.z0 + 4, q.cx + 1, q.z1 - 4); G(q.cx - 4, q.cz - 4, q.cx + 4, q.cz + 4);
      props.push({ look: 'fountain', x: q.cx, z: q.cz, rot: 0 });
      for (const [dx, dz, rot] of [[-3.2, 2.6, Math.PI], [3.2, -2.6, 0], [-12, 2, Math.PI], [12, -2, 0], [-2, 14, Math.PI / 2], [2, -14, -Math.PI / 2]]) props.push({ look: 'parkbench', x: q.cx + dx, z: q.cz + dz, rot });
      for (const [dx, dz] of [[2.6, 3.4], [-2, -15]]) props.push({ look: 'bin', x: q.cx + dx, z: q.cz + dz, rot: 0 });
      for (const [dx, dz] of [[-5, -5], [5, 5], [-16, 2], [16, -2]]) lamps.push({ x: q.cx + dx, z: q.cz + dz, rot: 0, on: rng() < 0.7 });
    }
    if (q.use === 'farm') {
      farm = q;
      // where the track ends, the farmyard; beyond it the farmhouse and the barn, the fields to the side
      lot('x', q.cz + q.sz * 3, q.sz, q.cx - q.sx * 8, 12, 10, { kind: 'farm', name: 'the farm', wall: 'wood', draw: (a, b) => housePlan(rng, a, b) });
      lot('x', q.cz + q.sz * 3, q.sz, q.cx + q.sx * 9, 16, 12, { kind: 'barn', name: 'the barn', wall: 'wood', draw: barnPlan });
      G(q.cx - q.sx * 15, q.cz - 1, q.cx + q.sx * 18, q.cz + q.sz * 2);
      for (let k = 0; k < 7; k++) { const z = q.cz - q.sz * (5 + k * 2.2); SOIL(q.cx + q.sx * 4, z - 0.7, q.cx + q.sx * 20, z + 0.7); } // the fields, furrow by furrow
    }
  }

  // ---- the ground: tracks first, then pavements, then the streets over them ----
  for (const [side, vx, vz] of sides) {
    const a = vx || vz;
    if (vx) { P(a * R1, -ST - WALK, a * END, ST + WALK); A(a * R0, -ST, a * END, ST); } else { P(-ST - WALK, a * R1, ST + WALK, a * END); A(-ST, a * R0, ST, a * END); }
    streets.push(vx ? [a * RC, 0, a * (END - 4), 0] : [0, a * RC, 0, a * (END - 4)]);
    void side;
  }
  // the ring road: a square round the yard, the pavement outside it
  for (const s of [-1, 1]) { P(-P1, s * R1, P1, s * P1); P(s * R1, -P1, s * P1, P1); }
  for (const s of [-1, 1]) { A(-R1, s * R0, R1, s * R1); A(s * R0, -R1, s * R1, R1); }
  for (const [x0, z0, x1, z1] of [[-RC, -RC, 0, -RC], [0, -RC, RC, -RC], [RC, -RC, RC, 0], [RC, 0, RC, RC], [RC, RC, 0, RC], [0, RC, -RC, RC], [-RC, RC, -RC, 0], [-RC, 0, -RC, -RC]]) streets.push([x0, z0, x1, z1]);
  for (const b of buildings) { // a path from every front door to the pavement
    const d = b.vox.doors[0], n = d.axis === 'z' ? { x: 0, z: d.side } : { x: d.side, z: 0 }, half = d.axis === 'z' ? b.size.d / 2 : b.size.w / 2;
    const fx = b.pos.x + n.x * half, fz = b.pos.z + n.z * half;
    P(fx - 0.75 * Math.abs(n.z), fz - 0.75 * Math.abs(n.x), fx + n.x * 3 + 0.75 * Math.abs(n.z), fz + n.z * 3 + 0.75 * Math.abs(n.x));
  }
  for (const pk of parks) { // the car park beside the supermarket, with its bays
    const { o } = pk, dir = Math.sign(o.vx + o.vz), f0 = o.s * (ST + WALK), f1 = o.s * (ST + WALK + 3 + 20);
    const a0 = dir * (pk.to + 1), a1 = dir * (pk.to + 15);
    if (o.axis === 'x') A(a0, f0, a1, f1); else A(f0, a0, f1, a1);
    for (let k = 1; k < 5; k++) { const a = dir * (pk.to + 1 + k * 3); if (o.axis === 'x') LINE(a, f0 + o.s * 6, a + 0.5, f0 + o.s * 11); else LINE(f0 + o.s * 6, a, f0 + o.s * 11, a + 0.5); }
    pk.bay = (k) => { const a = dir * (pk.to + 2.5 + k * 3), b = o.s * (ST + WALK + 8.5); return o.axis === 'x' ? [a, b, 0] : [b, a, Math.PI / 2]; };
  }
  for (const g of yard.gates) { // out of the gates onto the ring road
    const [, vx, vz] = sides.find(([n]) => n === g.side), al = { x: -vz, z: vx }, x = al.x * g.i, z = al.z * g.i;
    if (vx) G(vx * (yard.R + 0.5), z - 1.5, vx * R0, z + 1.5); else G(x - 1.5, vz * (yard.R + 0.5), x + 1.5, vz * R0);
  }
  for (let t = R1 + 2; t < END - 2; t += 6) for (const [, vx, vz] of sides) { const a = vx || vz; if (vx) LINE(a * t, 0, a * (t + 3), 0.5); else LINE(0, a * t, 0.5, a * (t + 3)); } // the middle lines
  for (let t = -R1 + 3; t < R1 - 3; t += 6) for (const s of [-1, 1]) { LINE(t, s * RC, t + 3, s * RC + 0.5); LINE(s * RC, t, s * RC + 0.5, t + 3); }

  // ---- street lamps: thick in the centre, rarer out of town; some still burn ----
  const lit = () => rng() < 0.7;
  for (let t = -R1 + 4; t < R1 - 2; t += 13) for (const [, vx, vz] of sides) {
    if (Math.abs(t) < ST + 3) continue;
    const at = R1 + 0.35; // at the kerb: the pavement stays free to walk
    lamps.push(vx ? { x: vx * at, z: t, rot: vx > 0 ? -Math.PI / 2 : Math.PI / 2, on: lit() } : { x: t, z: vz * at, rot: vz > 0 ? Math.PI : 0, on: lit() });
  }
  for (const [, vx, vz] of sides) for (let t = near + 4, k = 0; t < END - 6; t += 16 + k * 2, k++) {
    if (rng() < (t - near) / 140) continue;
    const s = k % 2 ? 1 : -1, a = vx || vz, w = s * (ST + 0.35);
    lamps.push(vx ? { x: a * t, z: w, rot: s > 0 ? Math.PI : 0, on: lit() } : { x: w, z: a * t, rot: s > 0 ? -Math.PI / 2 : Math.PI / 2, on: lit() });
  }
  // the corners of the ring road: a little square each, a bench, a bin, a lamp
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const cx = sx * (P1 + 4), cz = sz * (P1 + 4);
    P(cx - 4, cz - 4, cx + 4, cz + 4);
    props.push({ look: 'parkbench', x: cx - sx * 2, z: cz + sz * 1.5, rot: sz > 0 ? Math.PI : 0 }, { look: 'bin', x: cx + sx * 2, z: cz - sz * 2, rot: 0 });
    lamps.push({ x: cx + sx * 2.5, z: cz - sz * 2.5, rot: Math.atan2(-sx, sz), on: lit() }); // beside the track out, not on it
  }
  for (const [, vx, vz] of sides) { // a bus stop where the centre ends, a hydrant or two
    const a = vx || vz, t = near + 3;
    props.push(vx ? { look: 'busstop', x: a * t, z: ST + WALK - 0.6, rot: Math.PI } : { look: 'busstop', x: -(ST + WALK - 0.6), z: a * t, rot: Math.PI / 2 });
    props.push(vx ? { look: 'hydrant', x: a * (t + 9), z: -(ST + WALK - 0.4), rot: 0 } : { look: 'hydrant', x: ST + WALK - 0.4, z: a * (t + 9), rot: 0 });
  }
  for (const b of buildings) for (const pr of b.props) props.push({ ...pr, b: b.id });

  // ---- cars: along the ring road, in the car park, left in the streets ----
  const inYard = (x, z) => Math.max(Math.abs(x), Math.abs(z)) < R0 - 0.5;
  const solidAt = (x, z) => lamps.some((l) => Math.hypot(l.x - x, l.z - z) < 2.6) || props.some((q) => !q.b && Math.hypot(q.x - x, q.z - z) < 2.6) || inYard(x, z);
  const nearest = (x, z) => buildings.reduce((best, b) => (Math.hypot(b.pos.x - x, b.pos.z - z) < Math.hypot(best.pos.x - x, best.pos.z - z) ? b : best));
  const cars = () => buildings.flatMap((b) => b.containers.filter((c) => c.car).map((c) => c.car));
  const add = (b, x, z, rot) => { if (!carFits(x, z, rot, { buildings, cars: cars(), blocked: solidAt })) return false; b.containers.push(carContainer(b, b.containers.filter((c) => c.car).length, x, z, rot, Math.floor(rng() * CAR.LOOKS), seed, terrain)); return true; };
  for (const pk of parks) for (let k = 0; k < 4; k++) if (rng() < 0.6) { const [x, z, rot] = pk.bay(k); add(pk.b, x, z, rot + (rng() < 0.5 ? 0 : Math.PI)); }
  for (let k = 0, tries = 0; k < 10 && tries < 80; tries++) { // at the kerb of the ring road
    const t = rangeOf(rng, -R1 + 4, R1 - 4), [, vx, vz] = sides[Math.floor(rng() * 4)], kerb = R1 - 1.1;
    if (Math.abs(t) < ST + 4) continue;
    if (add(nearest(vx ? vx * kerb : t, vz ? vz * kerb : t), vx ? vx * kerb : t, vz ? vz * kerb : t, vx ? 0 : Math.PI / 2)) k++;
  }
  parkCars(rng, buildings.filter((b) => b.area === 'suburb'), seed, terrain, { share: 0.5, trees: false, blocked: solidAt });
  for (let k = 0, tries = 0; k < 6 && tries < 60; tries++) { // left in the middle of the road when it began, at an angle
    const [, vx, vz] = sides[Math.floor(rng() * 4)], t = rangeOf(rng, near + 4, END - 8), w = rangeOf(rng, -1.2, 1.2);
    const x = vx ? vx * t : w, z = vz ? vz * t : w;
    if (streetNodes(streets).some((n) => Math.hypot(n[0] - x, n[1] - z) < 5)) continue; // not where the walkers turn (streets.js)
    const rot = (vx ? Math.PI / 2 : 0) + (rng() < 0.5 ? 0 : Math.PI) + (rng() - 0.5) * 0.6;
    if (add(nearest(x, z), x, z, rot)) k++;
  }

  // ---- trees ----
  const trees = [], allCars = cars();
  const free = (x, z, gap = 2.6) => {
    if (Math.max(Math.abs(x), Math.abs(z)) < R0) return false;
    if (buildings.some((b) => Math.abs(x - b.pos.x) < b.size.w / 2 + 2.5 && Math.abs(z - b.pos.z) < b.size.d / 2 + 2.5)) return false;
    if (paint.some(([x0, z0, x1, z1, k]) => k !== 'soil' && x > x0 - (k === 'gravel' ? 1 : 1.6) && x < x1 + (k === 'gravel' ? 1 : 1.6) && z > z0 - 1.6 && z < z1 + 1.6)) return false;
    if (paint.some(([x0, z0, x1, z1, k]) => k === 'soil' && x > x0 - 1 && x < x1 + 1 && z > z0 - 1 && z < z1 + 1)) return false;
    if (allCars.some((c) => Math.hypot(c.x - x, c.z - z) < 3.6) || lamps.some((l) => Math.hypot(l.x - x, l.z - z) < 1.8) || props.some((q) => Math.hypot(q.x - x, q.z - z) < 2)) return false;
    return !trees.some((t) => Math.hypot(t.x - x, t.z - z) < gap);
  };
  const plant = (x, z) => trees.push({ id: `t${trees.length}`, x: +x.toFixed(2), z: +z.toFixed(2), scale: +rangeOf(rng, 0.65, 1.15).toFixed(2) });
  const scatter = (n, at, gap, tries = n * 40) => { for (let k = 0, t = 0; k < n && t < tries; t++) { const [x, z] = at(); if (free(x, z, gap)) { plant(x, z); k++; } } };
  for (const q of quads) {
    const at = () => [rangeOf(rng, q.x0, q.x1), rangeOf(rng, q.z0, q.z1)];
    scatter({ park: 28, wood: 70, farm: 8, meadow: 14 }[q.use], at, { park: 4.2, wood: 2.7, farm: 5, meadow: 6 }[q.use]);
  }
  for (const b of buildings.filter((q) => q.kind === 'house')) { // behind the house, away from the street
    const d = b.vox.doors[0], n = d.axis === 'z' ? { x: 0, z: -d.side } : { x: -d.side, z: 0 }, half = d.axis === 'z' ? b.size.d / 2 : b.size.w / 2, wide = d.axis === 'z' ? b.size.w / 2 : b.size.d / 2;
    scatter(b.area === 'suburb' ? 2 : 1, () => { const o = half + rangeOf(rng, 3, 6), side = rangeOf(rng, -wide, wide); return [b.pos.x + n.x * o + n.z * side, b.pos.z + n.z * o + n.x * side]; }, 3.2, 20);
  }
  scatter(130, () => { const a = rng() * Math.PI * 2, r = rangeOf(rng, END - 2, END + 30); return [Math.sin(a) * r, Math.cos(a) * r]; }, 3.2, 3000);
  void farm; void park;
  return { buildings, paint, lamps, props, trees, streets };
}
