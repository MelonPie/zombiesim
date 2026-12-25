// The buildings of the town and the country of /longsim, one at a time.
//
// A building is drawn in its own frame first: i along the wall with the door, j into the
// depth, both in voxel cells, j = ND - 1 the front wall with the door in the middle. Inner
// walls are runs of whole columns (shared/voxel.js `inner`), the gaps in them doorways.
// The frame is then turned to where the door looks.

import { computeBuildingVox, V } from './voxel.js';

export const rangeOf = (rng, a, b) => a + rng() * (b - a);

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
export function housePlan(rng, NW, ND) {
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
export function marketPlan(NW, ND) {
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
export function schoolPlan(NW, ND) {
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
  vestry: [['c', 'cupboard'], ['c', 'drawer']],
  church: [],
  lodge: [['c', 'cupboard'], ['p', 'stove'], ['p', 'table'], ['p', 'sofa'], ['c', 'drawer', 0.6]],
  'lodge-store': [['c', 'gunlocker'], ['c', 'crate'], ['p', 'workbench'], ['c', 'locker', 0.7]],
  barn: [['c', 'sack'], ['c', 'sack'], ['c', 'crate'], ['c', 'toolbox'], ['c', 'crate', 0.6], ['c', 'sack', 0.6]],
};

// A shop: the room one walks into with its counter, the store behind it.
export function shopPlan(kind) {
  return (NW, ND) => {
    const p = plan(NW, ND), m = Math.floor(ND * 0.45);
    wall(p, 1, m, NW - 2, m, [door3(NW - 4)]);
    room(p, kind, 1, NW - 2, m + 1, ND - 2);
    room(p, `${kind}-back`, 1, NW - 2, 1, m - 1);
    return p;
  };
}
// The village church: one hall, two blocks of pews with an aisle between them, the altar at the far
// end and the vestry in the corner beside it.
export function churchPlan(NW, ND) {
  const p = plan(NW, ND);
  wall(p, 9, 1, 9, 6, [door3(4)]);
  wall(p, 1, 7, 9, 7);
  room(p, 'vestry', 1, 8, 1, 6);
  room(p, 'church', 1, NW - 2, 8, ND - 2);
  return p;
}
export function churchPews(p) {
  const out = [], ic = p.NW >> 1, prop = (type, u, v, dv, i0, i1, j0, j1) => { const cells = []; for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) cells.push([i, j]); out.push({ what: 'p', type, u, v, du: 0, dv, cells, room: 'church' }); };
  prop('altar', ic + 4, 5, 1, ic + 1, ic + 6, 3, 6);
  // three to a row on either side, a body's way between the rows (nobody of the dead stands in there)
  for (let j = 14; j <= p.ND - 10; j += 4) for (const i of [ic - 8, ic - 6, ic - 4, ic + 2, ic + 4, ic + 6]) prop('pew', i + 1, j + 1, -1, i, i + 1, j - 1, j + 2);
  return out;
}
// A hunting lodge: the room one sleeps and eats in, and the store with the guns.
export function lodgePlan(NW, ND) {
  const p = plan(NW, ND), i = NW - 8;
  wall(p, i, 1, i, ND - 2, [door3(ND >> 1)]);
  room(p, 'lodge', 1, i - 1, 1, ND - 2);
  room(p, 'lodge-store', i + 1, NW - 2, 1, ND - 2);
  return p;
}
// A house near the common: fuller cupboards than further out. What lies within a minute of the home
// has to carry the settlement through its first days.
export function centrePlan(NW, ND, rng) {
  const p = housePlan(rng, NW, ND);
  p.more = { living: [['c', 'crate', 0.7], ['c', 'drawer', 0.5]], bedroom: [['c', 'locker', 0.7], ['c', 'toolbox', 0.4]], kitchen: [['c', 'cupboard', 0.8]], bathroom: [['c', 'medcab', 0.4]] };
  return p;
}
// A house far from the others: people lived on what they had stored.
export function lonelyPlan(NW, ND, rng) {
  const p = housePlan(rng, NW, ND);
  p.more = { hall: [['c', 'locker']], living: [['c', 'crate'], ['c', 'cupboard']], bedroom: [['c', 'locker'], ['c', 'toolbox']], kitchen: [['c', 'cupboard']] };
  return p;
}
// A barn: one big room, stalls along one side of it.
export function barnPlan(NW, ND) {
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

// The floor of a plan a body can stand on (it needs the cells round its own as well), and what of it
// is reached from the front door. `solid` are the cells something stands on, walls included.
function floorOf(p, solid) {
  const { NW, ND } = p, open = new Uint8Array(NW * ND), seen = new Uint8Array(NW * ND), q = [(NW >> 1) * ND + ND - 2];
  for (let i = 1; i < NW - 1; i++) for (let j = 1; j < ND - 1; j++) {
    let ok = 1;
    for (let a = i - 1; ok && a <= i + 1; a++) for (let b = j - 1; b <= j + 1; b++) if (((a === 0 || b === 0 || a === NW - 1 || b === ND - 1) && !(b === ND - 1 && Math.abs(a - (NW >> 1)) <= 1)) || solid.has(a * ND + b)) { ok = 0; break; }
    open[i * ND + j] = ok;
  }
  let reached = 0, all = 0;
  for (const o of open) all += o;
  if (open[q[0]]) seen[q[0]] = 1; else q.pop();
  while (q.length) { const c = q.pop(); reached++; for (const n of [c + ND, c - ND, c + 1, c - 1]) if (open[n] && !seen[n]) { seen[n] = 1; q.push(n); } }
  return { seen, lost: all - reached };
}

// Fill the rooms: containers and props along the walls, a few places to stand in the middle.
function furnish(rng, p, extra = []) {
  const used = new Set(), items = [], stand = [], solid = new Set();
  const take = (s) => { if (s.cells.some(([i, j]) => used.has(`${i},${j}`))) return false; for (const [i, j] of s.cells) used.add(`${i},${j}`); return true; };
  // what is counted as in the way here: furniture. Containers are solid too, but which house gets what was
  // drawn without them and stays that way; shared/settle.js moves the few that shut something off. Of a pew's
  // cells only the middle
  const bulk = (s) => (s.what === 'c' ? [] : s.cells.length > 4 && s.type === 'pew' ? s.cells.filter(([, j]) => Math.abs(j + 0.5 - s.v) < 1) : s.cells).map(([i, j]) => i * p.ND + j);
  for (const [i0, j0, i1, j1] of [...p.walls, ...p.low]) for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) { used.add(`${i},${j}`); solid.add(i * p.ND + j); }
  // the floor in front of a container stays free: somewhere to stand while searching it
  // (two props beside it and one in front shut a cupboard in, and the looter waited for ever)
  const front = (s) => s.cells.map(([i, j]) => [i + s.du * 2, j + s.dv * 2]);
  const keep = (s) => { for (const [i, j] of front(s)) used.add(`${i},${j}`); };
  for (const e of extra) { take(e); items.push(e); if (e.what === 'c') keep(e); for (const c of bulk(e)) solid.add(c); }
  // nothing may cut a corner of a room off: a sofa too much, and nobody got to the cupboard behind it
  let lost = floorOf(p, solid).lost;
  // and somebody can stand right at every container, in its own room (jobs.js cellFor)
  const beside = (o, seen) => { const r = p.rooms.find((q) => q.kind === o.room && o.u >= q.i0 && o.u <= q.i1 + 1 && o.v >= q.j0 && o.v <= q.j1 + 1); for (let i = Math.floor(o.u) - 2; i <= o.u + 1; i++) for (let j = Math.floor(o.v) - 2; j <= o.v + 1; j++) if (seen[i * p.ND + j] && (!r || (i >= r.i0 && i <= r.i1 && j >= r.j0 && j <= r.j1)) && Math.hypot(i + 0.5 - o.u, j + 0.5 - o.v) <= 2.2) return true; return false; };
  const passable = (s) => { const add = bulk(s).filter((c) => !solid.has(c)); for (const c of add) solid.add(c); const f = floorOf(p, solid); if (f.lost <= lost && [...items, s].every((o) => o.what !== 'c' || o.cells.length > 4 || beside(o, f.seen))) { lost = f.lost; return true; } for (const c of add) solid.delete(c); return false; };
  for (const r of p.rooms) {
    for (const [what, type, chance = 1, w = 2] of [...(FURNISH[r.kind] || []), ...(p.more?.[r.kind] || [])]) {
      if (rng() > chance) continue;
      const inRoom = ([i, j]) => i >= r.i0 && i <= r.i1 && j >= r.j0 && j <= r.j1;
      const free = slots(p, r, w).filter((s) => !s.cells.some(([i, j]) => used.has(`${i},${j}`)) && (what !== 'c' || front(s).every((c) => inRoom(c) && !used.has(`${c[0]},${c[1]}`))));
      let s = null;
      for (let t = 0; t < 8 && free.length && !s; t++) { const c = free.splice(Math.floor(rng() * free.length), 1)[0]; if (passable({ ...c, what, type, room: r.kind })) s = c; }
      if (!s) continue;
      take(s);
      if (what === 'c') keep(s);
      items.push({ ...s, what, type, room: r.kind });
    }
  }
  const { seen } = floorOf(p, solid);
  for (const r of p.rooms) {
    for (let n = 0; n < 8; n++) { // in the middle of it, where nothing stands
      const i = Math.floor(rangeOf(rng, r.i0 + 2, r.i1 - 1)), j = Math.floor(rangeOf(rng, r.j0 + 2, r.j1 - 1));
      if (i > r.i0 && i < r.i1 && j > r.j0 && j < r.j1 && !used.has(`${i},${j}`) && seen[i * p.ND + j]) stand.push({ u: i + 0.5, v: j + 0.5, room: r.kind });
    }
  }
  return { items, stand };
}

// The shelves of the supermarket stand along their rows, the tills behind the counters.
export function marketShelves(p, rng) {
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
export function townBuilding(rng, { id, number, kind, name, x, z, W, D, door, back = false, wall = 'wood', height = 3.5, draw, extra }, seed, terrain) {
  const NW = W / V, ND = D / V, w = door.axis === 'z' ? W : D, d = door.axis === 'z' ? D : W;
  const b = {
    id, cityId: 'ls', name, kind, street: 'Dorf', number, pos: { x, z }, size: { w, d }, floors: 1, height, rot: 0,
    doors: back ? [door, { axis: door.axis, side: -door.side }] : [door], door: { lx: 0, lz: d / 2 }, windows: true, glass: true, wall, safety: 'safe', containers: [],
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
  // for shared/beds.js and the settlers of /longsim, in metres of the world. Not listed: no layout and no save changes
  const corner = (u, v) => { const [lx, lz] = f.local(u, v); return [x + lx, z + lz]; };
  const gap = new Set(p.gaps.map(String)), is = (i, j) => gap.has(`${i},${j}`);
  Object.defineProperty(b, 'doorways', { value: p.gaps.filter(([i, j]) => (is(i - 1, j) && is(i + 1, j)) || (is(i, j - 1) && is(i, j + 1))).map(([i, j]) => corner(i + 0.5, j + 0.5)) }); // their middles
  Object.defineProperty(b, 'areas', { value: p.rooms.map((r) => { const [ax, az] = corner(r.i0, r.j0), [bx, bz] = corner(r.i1 + 1, r.j1 + 1); return { kind: r.kind, x0: Math.min(ax, bx), z0: Math.min(az, bz), x1: Math.max(ax, bx), z1: Math.max(az, bz) }; }) }); // every room (server/longsim/homes.js)
  Object.defineProperty(b, 'bedrooms', { value: p.rooms.filter((r) => r.kind === 'bedroom').map((r) => { const [ax, az] = corner(r.i0, r.j0), [bx, bz] = corner(r.i1 + 1, r.j1 + 1); return [Math.min(ax, bx), Math.min(az, bz), Math.max(ax, bx), Math.max(az, bz)]; }) });
  return b;
}
