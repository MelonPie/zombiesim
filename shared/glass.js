// Panes of glass (#33): a layer of its own on the voxel grid, used by server and browser.
//
// A slot is a cell with an axis (the way the pane runs, 'x' or 'z') and a state. The slots of the houses
// follow from the building (`b.glass`); `vctx.glass.slots` holds only what differs from that, and that is
// what is saved and sent. Sight and aim (raycastVoxel, losBlocked) do not know glass, hands and bodies do.

import { V, BODY_K, CRAWL_BODY_K, vkey, parseVkey, windowCell, doorCell, buildingAtCell, perimeterColumn, solidVoxel, groundSupportY, floorFor, floorRows } from './voxel.js';

export const CLEARED = 0, INTACT = 1, BROKEN = 2;
export const MAX_ROWS = 6; // 3 m above the floor
const colKey = (gx, gz) => gx * 131071 + gz; // a number: every collision test asks

export const makeGlass = () => ({ slots: new Map(), cols: null, houses: null });

const hash = (...n) => {
  let h = 2166136261;
  for (const v of n) { h = Math.imul(h ^ v, 16777619); h ^= h >>> 13; h = Math.imul(h, 1540483477); h ^= h >>> 15; }
  return (h >>> 0) / 4294967296;
};

// The panes a house was made with. About one window in four is damaged: in half of those every pane is
// out, in the others one to three. By a hash of seed and place, so that no generator draws another number.
function houseSlots(b, seed) {
  const v = b.vox, windows = new Map(), out = [];
  const look = (gx, gz) => {
    for (const [lo, hi] of v.windows || []) for (let gy = v.baseVy + lo; gy <= v.baseVy + hi; gy++) {
      const axis = windowCell(b, gx, gy, gz);
      if (!axis || doorCell(b, gx, gy, gz)) continue;
      const s = { gx, gy, gz, axis, state: INTACT }, along = axis === 'x' ? gx - v.gx0 : gz - v.gz0;
      const key = `${axis}:${axis === 'x' ? gz : gx}:${Math.floor((along - 3) / 6)}:${lo}`;
      if (!windows.has(key)) windows.set(key, []);
      windows.get(key).push(s); out.push(s);
    }
  };
  for (let gx = v.gx0; gx < v.gx0 + v.nx; gx++) { look(gx, v.gz0); look(gx, v.gz0 + v.nz - 1); }
  for (let gz = v.gz0 + 1; gz < v.gz0 + v.nz - 1; gz++) { look(v.gx0, gz); look(v.gx0 + v.nx - 1, gz); }
  for (const list of windows.values()) {
    const { gx, gy, gz } = list[0], roll = (n) => hash(seed, gx, gy, gz, n);
    if (roll(1) >= 0.25) continue;
    const n = roll(2) < 0.5 ? list.length : Math.min(list.length - 1, 1 + Math.floor(roll(3) * 3)), rest = [...list];
    for (let i = 0; i < n; i++) rest.splice(Math.floor(roll(4 + i) * rest.length), 1)[0].state = BROKEN;
  }
  return out;
}

// Worked out at the first question: colKey -> the slots of the houses in that column, and all columns with glass.
function ready(vctx) {
  const g = vctx.glass;
  if (g.cols) return g;
  g.cols = new Set(); g.houses = new Map();
  for (const b of vctx.buildings) if (b.glass) for (const s of houseSlots(b, vctx.seed)) {
    const k = colKey(s.gx, s.gz);
    g.cols.add(k);
    if (g.houses.has(k)) g.houses.get(k).push(s); else g.houses.set(k, [s]);
  }
  for (const s of g.slots.values()) g.cols.add(colKey(s.gx, s.gz));
  return g;
}

// The only way anything is written. A slot is replaced, never changed: others may still hold the old one.
export function setSlot(vctx, gx, gy, gz, axis, state) {
  ready(vctx).cols.add(colKey(gx, gz));
  vctx.glass.slots.set(vkey(gx, gy, gz), { gx, gy, gz, axis, state });
}
// Back to how the houses were made (also after `b.glass` changed).
export function clearGlass(vctx) { vctx.glass.slots.clear(); vctx.glass.cols = null; }

// What is saved and sent: [[vkey, axis, state], ...], everything that differs from how the houses were made.
export const saveGlass = (vctx) => [...vctx.glass.slots].map(([k, s]) => [k, s.axis, s.state]);
// Takes over such a list; the keys of what is different now.
export function loadGlass(vctx, rows = []) {
  const { slots } = ready(vctx), changed = [], there = new Set();
  for (const [k, axis, state] of rows) {
    there.add(k);
    const old = slots.get(k);
    if (old?.axis === axis && old.state === state) continue;
    setSlot(vctx, ...parseVkey(k), axis, state); changed.push(k);
  }
  for (const k of slots.keys()) if (!there.has(k)) { slots.delete(k); changed.push(k); }
  return changed;
}

export const mayHaveGlass = (vctx, gx, gz) => ready(vctx).cols.has(colKey(gx, gz));

export function slotAt(vctx, gx, gy, gz) {
  if (!mayHaveGlass(vctx, gx, gz)) return null;
  const own = vctx.glass.slots.size ? vctx.glass.slots.get(vkey(gx, gy, gz)) : undefined;
  if (own) return own.state === CLEARED ? null : own;
  for (const s of vctx.glass.houses.get(colKey(gx, gz)) || []) if (s.gy === gy) return s;
  return null;
}

const paneAt = (vctx, gx, gy, gz) => slotAt(vctx, gx, gy, gz)?.state === INTACT;

// Does an intact pane fill the cell of (x, z) somewhere between these heights?
export function glassSolid(vctx, x, z, yFeet, yHead) {
  const gx = Math.floor(x / V), gz = Math.floor(z / V);
  if (!mayHaveGlass(vctx, gx, gz)) return false;
  for (let gy = Math.floor(yFeet / V); gy * V < yHead; gy++) if (paneAt(vctx, gx, gy, gz)) return true;
  return false;
}

// Players are stopped by the pane itself (#60), a plane in the middle of its cell, everybody else by the cell.
export const PANE_GAP = 0.18; // m from it to the middle of the body: any nearer and the camera cuts into it
// Does a body going from a to b, between those heights, come into an intact pane?
export function paneStops(vctx, ax, az, bx, bz, yFeet, yHead) {
  const G = PANE_GAP, cell = (v) => Math.floor(v / V);
  for (let gx = cell(Math.min(ax, bx) - G); gx <= cell(Math.max(ax, bx) + G); gx++) for (let gz = cell(Math.min(az, bz) - G); gz <= cell(Math.max(az, bz) + G); gz++) {
    if (!mayHaveGlass(vctx, gx, gz)) continue;
    for (let gy = Math.floor(yFeet / V); gy * V < yHead; gy++) {
      const s = slotAt(vctx, gx, gy, gz);
      if (s?.state !== INTACT) continue;
      const onX = s.axis === 'x', lo = (onX ? gx : gz) * V, hi = lo + V, m = ((onX ? gz : gx) + 0.5) * V;
      const a = onX ? ax : az, b = onX ? bx : bz, n = (onX ? az : ax) - m, k = (onX ? bz : bx) - m; // along it; off it
      if (n * k < 0) { const at = a + ((b - a) * n) / (n - k); if (at >= lo && at < hi) return true; } // through it
      if (Math.abs(k) >= G - 1e-6) continue;
      if (b >= lo && b < hi && Math.abs(k) < Math.abs(n) - 1e-9) return true; // nearer to it, never away from it
      if ((a < lo && b > a && b > lo - G) || (a >= hi && b < a && b < hi + G)) return true; // into its end
    }
  }
  return false;
}

// The lowest row of a body with its feet at `y` in this column. In a house it is that of the floor, as for
// its walls (buildingBlockedAt): whoever stands outside may be a step lower. Without `y`: the ground floor.
export function feetRow(vctx, gx, gz, y) {
  const v = buildingAtCell(vctx, gx, gz)?.vox;
  if (!v || v.plan) return Math.round((y ?? groundSupportY(vctx, (gx + 0.5) * V, (gz + 0.5) * V)) / V);
  if (y === undefined) return v.baseVy + 1;
  const row = Math.round(y / V), up = row - v.baseVy;
  return up <= 2 && up > -BODY_K ? v.baseVy + 1 : row;
}

// The intact panes in the rows of a body, in one column.
export function panesInWay(vctx, gx, gz, y, crawl = false) {
  if (!mayHaveGlass(vctx, gx, gz)) return [];
  const out = [], from = feetRow(vctx, gx, gz, y);
  for (let k = 0; k < (crawl ? CRAWL_BODY_K : BODY_K); k++) { const s = slotAt(vctx, gx, from + k, gz); if (s?.state === INTACT) out.push(s); }
  return out;
}
export function glassBlocks(vctx, x, z, crawl, y) {
  const gx = Math.floor(x / V), gz = Math.floor(z / V);
  if (!mayHaveGlass(vctx, gx, gz)) return false;
  const from = feetRow(vctx, gx, gz, y);
  for (let k = 0; k < (crawl ? CRAWL_BODY_K : BODY_K); k++) if (paneAt(vctx, gx, from + k, gz)) return true;
  return false;
}

// The slots a segment crosses, nearest first: `t` is how far along. A pane is the plane in the middle of its
// cell. The start does not count and the end does, so that a shot cut into ticks meets each pane once.
export function panesOn(vctx, ax, ay, az, bx, by, bz) {
  const out = [], dx = bx - ax, dy = by - ay, dz = bz - az;
  const cross = (a, d, axis) => {
    if (Math.abs(d) < 1e-9 || !(Math.abs(a) < 1e5 && Math.abs(d) < 1e4)) return; // (a client may send any number: counting up from 1e300 never ends)
    const lo = Math.ceil(Math.min(a, a + d) / V - 0.5), hi = Math.floor(Math.max(a, a + d) / V - 0.5);
    for (let g = lo; g <= hi; g++) {
      const t = ((g + 0.5) * V - a) / d;
      if (t <= 0 || t > 1) continue;
      const gx = axis === 'x' ? Math.floor((ax + dx * t) / V) : g, gz = axis === 'x' ? g : Math.floor((az + dz * t) / V);
      if (!mayHaveGlass(vctx, gx, gz)) continue;
      const s = slotAt(vctx, gx, Math.floor((ay + dy * t) / V), gz);
      if (s && s.axis === axis) out.push({ ...s, t });
    }
  };
  cross(az, dz, 'x'); cross(ax, dx, 'z');
  return out.sort((p, q) => p.t - q.t);
}
export const intactOn = (...a) => panesOn(...a).filter((s) => s.state === INTACT);

// The four cells round a slot in its own plane: before and after it in the line, below and above.
export const beside = ({ gx, gy, gz, axis }) => {
  const i = axis === 'x' ? 1 : 0, k = 1 - i;
  return { lo: [gx - i, gy, gz - k], hi: [gx + i, gy, gz + k], down: [gx, gy - 1, gz], up: [gx, gy + 1, gz] };
};

// Is there wall or floor at the edge of the glass this slot hangs together with? Empty frames carry as well.
const holds = (vctx, start) => {
  const seen = new Set([vkey(start.gx, start.gy, start.gz)]), todo = [start];
  while (todo.length) {
    for (const c of Object.values(beside(todo.pop()))) {
      if (solidVoxel(vctx, ...c)) return true;
      const k = vkey(...c), s = seen.has(k) ? null : slotAt(vctx, ...c);
      if (s?.axis === start.axis) { seen.add(k); todo.push(s); }
    }
  }
  return false;
};
export function held(vctx, gx, gy, gz) { const s = slotAt(vctx, gx, gy, gz); return !!s && holds(vctx, s); }

// All slots in a square of columns.
export function slotsIn(vctx, gx0, gz0, size) {
  const g = ready(vctx), out = [], inside = (s) => s.gx >= gx0 && s.gx < gx0 + size && s.gz >= gz0 && s.gz < gz0 + size;
  if (size <= 32) {
    for (let gx = gx0; gx < gx0 + size; gx++) for (let gz = gz0; gz < gz0 + size; gz++) for (const s of g.houses.get(colKey(gx, gz)) || []) if (!g.slots.has(vkey(s.gx, s.gy, s.gz))) out.push(s);
  } else for (const list of g.houses.values()) for (const s of list) if (inside(s) && !g.slots.has(vkey(s.gx, s.gy, s.gz))) out.push(s);
  for (const s of g.slots.values()) if (s.state !== CLEARED && inside(s)) out.push(s);
  return out;
}

// On which sides a slot has a frame: where no other pane of its line is next to it.
export function frameSides(vctx, slot) {
  const c = beside(slot), edge = (at) => slotAt(vctx, ...at)?.axis !== slot.axis;
  return { lo: edge(c.lo), hi: edge(c.hi), down: edge(c.down), up: edge(c.up) };
}

// The way a pane runs that was turned by `rot` in build mode.
export const axisOf = (rot) => (Math.abs(Math.sin(rot || 0)) < 0.7 ? 'x' : 'z');

// The floor somebody building at (x, z) means: of a house the storey nearest to their feet, else what
// they stand on, else the ground.
export function glassFloor(vctx, body, x, z) {
  const b = buildingAtCell(vctx, Math.floor(x / V), Math.floor(z / V)), ground = () => groundSupportY(vctx, x, z);
  if (b && !b.vox.plan) {
    const y = body.y ?? ground();
    if (y < (b.vox.baseVy + b.vox.ny - 1) * V) return floorRows(b).map((k) => (b.vox.baseVy + k + 1) * V).reduce((m, f) => (Math.abs(f - y) < Math.abs(m - y) ? f : m));
  }
  return floorFor(vctx, body, x, z) ?? ground();
}

// Where the next pane goes in this column: into a broken one first, else the lowest free cell. In the wall
// of a house it turns along the wall. Null when there is no place.
export function placeSpot(vctx, gx, gz, floorY, axis) {
  const from = Math.round(floorY / V), b = buildingAtCell(vctx, gx, gz);
  if (perimeterColumn(b, gx, gz)) {
    const v = b.vox, onX = gz === v.gz0 || gz === v.gz0 + v.nz - 1, onZ = gx === v.gx0 || gx === v.gx0 + v.nx - 1;
    if (onX !== onZ) axis = onX ? 'x' : 'z';
  }
  let free = null, broken = null;
  for (let gy = from; gy < from + MAX_ROWS; gy++) {
    if (b && !b.vox.plan && doorCell(b, gx, gy, gz)) return null;
    const s = slotAt(vctx, gx, gy, gz);
    if (s && s.axis !== axis) return null;
    if (s) { if (s.state === BROKEN) broken ??= { gx, gy, gz, axis }; continue; }
    if (free || solidVoxel(vctx, gx, gy, gz)) continue;
    const at = { gx, gy, gz, axis };
    if (holds(vctx, at)) free = at;
  }
  return broken || free;
}
