// The town around the home of /longsim: a main street from the two gates north and south,
// two cross streets, houses along them with rooms inside, a supermarket and a school at the
// edge, a park with a fountain in the west, a wood in the east, street lamps, cars, and
// pines all round. Deterministic from the seed like everything in worldgen.js.
//
// A building is drawn in its own frame first: i along the wall with the door, j into the
// depth, both in voxel cells, j = ND - 1 the front wall with the door in the middle. Inner
// walls are runs of whole columns (shared/voxel.js `inner`), the gaps in them doorways.
// The frame is then turned to where the door looks.

import { computeBuildingVox, V } from './voxel.js';
import { carContainer, carFits, parkCars, CAR } from './cars.js';

export const TOWN = {
  ST: 3.5, // half the width of a street (m)
  WALK: 2, // pavement beside it
  CROSS: 44, // the cross streets run at z = ±CROSS
  END: 96, // where the streets stop
  YARD: 23, // nothing of the town comes closer to the middle than this
  SPAWN: 112, // attacks come from this far out
  PARK: { x0: -84, x1: -27, z0: -24, z1: 24 },
  WOOD: { x0: 27, x1: 86, z0: -24, z1: 24 },
};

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
};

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
  for (const e of extra) { take(e); items.push(e); }
  for (const r of p.rooms) {
    for (const [what, type, chance = 1, w = 2] of FURNISH[r.kind] || []) {
      if (rng() > chance) continue;
      const free = slots(p, r, w).filter((s) => !s.cells.some(([i, j]) => used.has(`${i},${j}`)));
      if (!free.length) break;
      const s = free[Math.floor(rng() * free.length)];
      take(s);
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

export function generateTown(rng, seed, terrain) {
  const { ST, WALK, CROSS, END } = TOWN, buildings = [], paint = [], lamps = [], props = [];
  // the lots: where a house stands, which way its door looks. Outer rows face the cross
  // street from beyond it, inner ones from the side of the home.
  const lots = [];
  for (const C of [-CROSS, CROSS]) {
    const s = Math.sign(C);
    for (const x of s < 0 ? [-52, -34, -16, 16] : [-16, 16, 34, 52]) lots.push({ x, row: 'outer', z: C + s * (ST + WALK + 3), door: { axis: 'z', side: -s } });
    for (const x of [-36, 36]) lots.push({ x, row: 'inner', z: C - s * (ST + WALK + 2), door: { axis: 'z', side: s } });
  }
  lots.push({ x: -(ST + WALK + 3), z: -78, row: 'main', door: { axis: 'x', side: 1 } }, { x: ST + WALK + 3, z: 78, row: 'main', door: { axis: 'x', side: -1 } });
  let number = 0;
  for (const lot of lots) {
    const W = 2 * Math.round(rangeOf(rng, 6, 7.5)), D = 2 * Math.round(rangeOf(rng, 5, 6.3)); // even metres
    const depth = D / 2, n = lot.door.axis === 'z' ? { x: 0, z: lot.door.side } : { x: lot.door.side, z: 0 };
    const x = lot.door.axis === 'z' ? lot.x : lot.x - n.x * depth, z = lot.door.axis === 'z' ? lot.z - n.z * depth : lot.z;
    number++;
    buildings.push(townBuilding(rng, {
      id: `ls-h${number}`, number, kind: 'house', name: `the ${NAMES[(number * 5 + seed) % NAMES.length]}s' house`, x, z, W, D, door: lot.door,
      wall: rng() < 0.55 ? 'brick' : 'wood', draw: (a, b) => housePlan(rng, a, b),
    }, seed, terrain));
  }
  const MARKET = { x: 40, z: -(CROSS + ST + WALK + 12 + 10), W: 30, D: 20 }, SCHOOL = { x: -42, z: CROSS + ST + WALK + 8 + 11, W: 34, D: 22 };
  buildings.push(townBuilding(rng, { id: 'ls-market', number: ++number, kind: 'supermarket', name: 'the supermarket', x: MARKET.x, z: MARKET.z, W: MARKET.W, D: MARKET.D, door: { axis: 'z', side: 1 }, back: true, wall: 'brick', draw: marketPlan, extra: marketShelves }, seed, terrain));
  buildings.push(townBuilding(rng, { id: 'ls-school', number: ++number, kind: 'school', name: 'the school', x: SCHOOL.x, z: SCHOOL.z, W: SCHOOL.W, D: SCHOOL.D, door: { axis: 'z', side: -1 }, back: true, wall: 'brick', draw: schoolPlan }, seed, terrain));

  // ---- the ground: paths and pavements first, the streets over them ----
  const G = (x0, z0, x1, z1) => paint.push([Math.min(x0, x1), Math.min(z0, z1), Math.max(x0, x1), Math.max(z0, z1), 'gravel']);
  const P = (x0, z0, x1, z1) => paint.push([Math.min(x0, x1), Math.min(z0, z1), Math.max(x0, x1), Math.max(z0, z1), 'paving']);
  const A = (x0, z0, x1, z1) => paint.push([Math.min(x0, x1), Math.min(z0, z1), Math.max(x0, x1), Math.max(z0, z1), 'asphalt']);
  const LINE = (x0, z0, x1, z1) => paint.push([Math.min(x0, x1), Math.min(z0, z1), Math.max(x0, x1), Math.max(z0, z1), 'line']);
  const { PARK } = TOWN, px = (PARK.x0 + PARK.x1) / 2;
  G(PARK.x0 + 3, -1, PARK.x1, 1); G(px - 1, PARK.z0 + 2, px + 1, PARK.z1 - 2); G(px - 4, -4, px + 4, 4); // paths across the park, round the fountain
  for (const sz of [-1, 1]) { P(-ST - WALK, sz * TOWN.YARD, ST + WALK, sz * END); } // pavements of the main street
  for (const C of [-CROSS, CROSS]) P(-END, C - ST - WALK, END, C + ST + WALK);
  for (const b of buildings) { // a path from every front door to the pavement
    const d = b.vox.doors[0], n = d.axis === 'z' ? { x: 0, z: d.side } : { x: d.side, z: 0 }, half = d.axis === 'z' ? b.size.d / 2 : b.size.w / 2;
    const fx = b.pos.x + n.x * half, fz = b.pos.z + n.z * half, len = b.kind === 'house' ? 3.5 : 0;
    if (len) P(fx - 0.75 * Math.abs(n.z) , fz - 0.75 * Math.abs(n.x), fx + n.x * len + 0.75 * Math.abs(n.z), fz + n.z * len + 0.75 * Math.abs(n.x));
  }
  P(SCHOOL.x - SCHOOL.W / 2, CROSS + ST + WALK, SCHOOL.x + SCHOOL.W / 2, SCHOOL.z - SCHOOL.D / 2); // the schoolyard
  for (const sz of [-1, 1]) A(-ST, sz * TOWN.YARD, ST, sz * END);
  for (const C of [-CROSS, CROSS]) A(-END, C - ST, END, C + ST);
  A(MARKET.x - MARKET.W / 2, -(CROSS + ST + WALK), MARKET.x + MARKET.W / 2, MARKET.z + MARKET.D / 2); // the car park
  G(-1.5, 15.5, 1.5, TOWN.YARD); G(-1.5, -TOWN.YARD, 1.5, -15.5); // the way out of the gates
  for (let t = -END + 2; t < END - 2; t += 6) { // the middle line, broken
    for (const C of [-CROSS, CROSS]) if (Math.abs(t) > ST + 2) LINE(t, C, t + 3, C + 0.5);
    if (Math.abs(t) > TOWN.YARD + 1 && Math.abs(Math.abs(t) - CROSS) > ST + 3) LINE(0, t, 0.5, t + 3);
  }
  for (let x = MARKET.x - MARKET.W / 2 + 3; x < MARKET.x + MARKET.W / 2 - 2; x += 3) LINE(x, MARKET.z + MARKET.D / 2 + 1, x + 0.5, MARKET.z + MARKET.D / 2 + 5.5); // the bays

  // ---- street lamps, on the pavements, every one in three or so dead ----
  const lit = () => rng() < 0.7;
  for (const C of [-CROSS, CROSS]) for (let x = -END + 8, k = 0; x < END - 4; x += 16, k++) {
    if (Math.abs(x) < ST + 3) continue;
    const s = k % 2 ? 1 : -1;
    lamps.push({ x, z: C + s * (ST + WALK - 0.4), rot: s > 0 ? Math.PI : 0, on: lit() });
  }
  for (const sz of [-1, 1]) for (let t = TOWN.YARD + 4, k = 0; t < END - 4; t += 15, k++) {
    if (Math.abs(t - CROSS) < ST + WALK + 2) continue;
    const s = k % 2 ? 1 : -1;
    lamps.push({ x: s * (ST + WALK - 0.4), z: sz * t, rot: s > 0 ? -Math.PI / 2 : Math.PI / 2, on: lit() });
  }
  for (const [x, z] of [[px - 5, -5], [px + 5, 5], [PARK.x0 + 8, 2], [PARK.x1 - 4, -2]]) lamps.push({ x, z, rot: 0, on: lit() });

  // ---- the park: a fountain, benches, bins; a bus stop and hydrants by the streets ----
  props.push({ look: 'fountain', x: px, z: 0, rot: 0 });
  for (const [x, z, rot] of [[px - 3.2, 2.6, Math.PI], [px + 3.2, -2.6, 0], [px - 12, 2, Math.PI], [px + 12, -2, 0], [px - 2, 14, Math.PI / 2], [px + 2, -14, -Math.PI / 2]]) props.push({ look: 'parkbench', x, z, rot });
  for (const [x, z] of [[px + 2.6, 3.4], [px - 2, -15], [PARK.x1 - 3, 2]]) props.push({ look: 'bin', x, z, rot: 0 });
  props.push({ look: 'busstop', x: 10, z: CROSS - ST - WALK + 0.6, rot: 0 }, { look: 'busstop', x: -10, z: -CROSS + ST + WALK - 0.6, rot: Math.PI });
  for (const [x, z] of [[-25, CROSS - ST - WALK + 0.4], [25, -CROSS + ST + WALK - 0.4], [ST + WALK - 0.4, -62], [-ST - WALK + 0.4, 62]]) props.push({ look: 'hydrant', x, z, rot: 0 });
  for (const b of buildings) for (const pr of b.props) props.push({ ...pr, b: b.id });

  // ---- cars ----
  const solidAt = (x, z) => lamps.some((l) => Math.hypot(l.x - x, l.z - z) < 2.6) || props.some((q) => !q.b && Math.hypot(q.x - x, q.z - z) < 2.6) || Math.max(Math.abs(x), Math.abs(z)) < TOWN.YARD + 2;
  const market = buildings.find((b) => b.kind === 'supermarket'), school = buildings.find((b) => b.kind === 'school');
  const near = (x, z) => buildings.reduce((best, b) => (Math.hypot(b.pos.x - x, b.pos.z - z) < Math.hypot(best.pos.x - x, best.pos.z - z) ? b : best));
  const cars = () => buildings.flatMap((b) => b.containers.filter((c) => c.car).map((c) => c.car));
  const add = (b, x, z, rot) => { if (!carFits(x, z, rot, { buildings, cars: cars(), blocked: solidAt })) return false; b.containers.push(carContainer(b, b.containers.filter((c) => c.car).length, x, z, rot, Math.floor(rng() * CAR.LOOKS), seed, terrain)); return true; };
  for (let x = MARKET.x - MARKET.W / 2 + 4.5; x < MARKET.x + MARKET.W / 2 - 2; x += 3) if (rng() < 0.45) add(market, x + 0.25, MARKET.z + MARKET.D / 2 + 3.9, rng() < 0.5 ? 0 : Math.PI);
  for (const dx of [-12, -8, 8, 12]) if (rng() < 0.6) add(school, SCHOOL.x + dx, CROSS + ST + WALK + 3, Math.PI / 2 + (rng() - 0.5) * 0.2);
  parkCars(rng, buildings.filter((b) => b.kind === 'house'), seed, terrain, { share: 0.55, trees: false, blocked: solidAt });
  // left in the middle of the road when it began, at an angle
  for (let k = 0, tries = 0; k < 7 && tries < 60; tries++) {
    const along = rangeOf(rng, -END + 8, END - 8), onMain = rng() < 0.35, C = rng() < 0.5 ? -CROSS : CROSS;
    if (onMain && Math.abs(along) < TOWN.YARD + 4) continue;
    if (!onMain && Math.abs(along) < ST + 6) continue;
    const x = onMain ? rangeOf(rng, -1.5, 1.5) : along, z = onMain ? along : C + rangeOf(rng, -1.5, 1.5);
    const rot = (onMain ? 0 : Math.PI / 2) + (rng() < 0.5 ? 0 : Math.PI) + (rng() - 0.5) * 0.6;
    if (Math.abs(Math.abs(z) - CROSS) < ST + 5 && Math.abs(x) < ST + 5) continue; // not on a crossing
    // nor where the walkers turn (server/longsim/streets.js: every 12 m along the cross streets)
    if (onMain ? [25, 34, 44, 56, 68, 80, 92].some((c) => Math.abs(Math.abs(z) - c) < 5) : Math.abs(x - Math.round(x / 12) * 12) < 5) continue;
    if (add(near(x, z), x, z, rot)) k++;
  }

  // ---- trees: the park, the wood in the east, gardens, and the woods all round ----
  const trees = [], allCars = cars(), paved = paint.filter((p) => p[4] !== 'gravel' && p[4] !== 'line');
  const free = (x, z, gap = 2.6) => {
    if (Math.max(Math.abs(x), Math.abs(z)) < TOWN.YARD) return false;
    if (buildings.some((b) => Math.abs(x - b.pos.x) < b.size.w / 2 + 2.5 && Math.abs(z - b.pos.z) < b.size.d / 2 + 2.5)) return false;
    if (paint.some(([x0, z0, x1, z1, k]) => x > x0 - (k === 'gravel' ? 1 : 1.6) && x < x1 + (k === 'gravel' ? 1 : 1.6) && z > z0 - 1.6 && z < z1 + 1.6)) return false;
    if (allCars.some((c) => Math.hypot(c.x - x, c.z - z) < 3.6) || lamps.some((l) => Math.hypot(l.x - x, l.z - z) < 1.8) || props.some((q) => Math.hypot(q.x - x, q.z - z) < 2)) return false;
    return !trees.some((t) => Math.hypot(t.x - x, t.z - z) < gap);
  };
  const plant = (x, z, lo = 0.65, hi = 1.15) => trees.push({ id: `t${trees.length}`, x: +x.toFixed(2), z: +z.toFixed(2), scale: +rangeOf(rng, lo, hi).toFixed(2) });
  const scatter = (n, at, gap, tries = n * 40) => { for (let k = 0, t = 0; k < n && t < tries; t++) { const [x, z] = at(); if (free(x, z, gap)) { plant(x, z); k++; } } };
  scatter(30, () => [rangeOf(rng, PARK.x0 + 2, PARK.x1 - 1), rangeOf(rng, PARK.z0 + 1, PARK.z1 - 1)], 4.2);
  const { WOOD } = TOWN;
  scatter(55, () => [rangeOf(rng, WOOD.x0, WOOD.x1), rangeOf(rng, WOOD.z0, WOOD.z1)], 2.7);
  for (const b of buildings.filter((q) => q.kind === 'house')) { // behind the house, away from the street
    const d = b.vox.doors[0], n = d.axis === 'z' ? { x: 0, z: -d.side } : { x: -d.side, z: 0 }, half = d.axis === 'z' ? b.size.d / 2 : b.size.w / 2, wide = d.axis === 'z' ? b.size.w / 2 : b.size.d / 2;
    scatter(2, () => { const out = half + rangeOf(rng, 3, 6), side = rangeOf(rng, -wide, wide); return [b.pos.x + n.x * out + n.z * side, b.pos.z + n.z * out + n.x * side]; }, 3.2, 20);
  }
  scatter(120, () => { const a = rng() * Math.PI * 2, r = rangeOf(rng, END - 2, END + 30); return [Math.sin(a) * r, Math.cos(a) * r]; }, 3.2, 3000);
  void paved;
  return { buildings, paint, lamps, props, trees };
}
