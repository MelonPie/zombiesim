// Panes break, are cleared away and placed (#33). Where glass is: shared/glass.js.

import { V, BODY_K, CRAWL_BODY_K, parseVkey, perimeterColumn, buildingAtCell, buildingBlockedAt } from '../shared/voxel.js';
import { slotAt, slotsIn, setSlot, held, beside, intactOn, panesOn, panesInWay, mayHaveGlass, INTACT, BROKEN, CLEARED } from '../shared/glass.js';

const mid = (s) => ({ x: (s.gx + 0.5) * V, y: (s.gy + 0.5) * V, z: (s.gz + 0.5) * V });
const SHOWN = 12; // panes of one event the client lets splinters fly from

// One event for the lot, however many panes it is.
function shatter(world, slots) {
  if (!slots.length) return;
  const { x, y, z } = mid(slots[0]);
  world.events.push({ kind: 'glassBreak', x, y, z, n: slots.length, at: slots.slice(0, SHOWN).map((s) => { const m = mid(s); return [m.x, m.y, m.z, s.axis]; }) });
}

// The intact ones of these become empty frames. How many it were.
export function breakPanes(world, slots) {
  const hit = slots.filter((s) => slotAt(world.vctx, s.gx, s.gy, s.gz)?.state === INTACT);
  for (const s of hit) setSlot(world.vctx, s.gx, s.gy, s.gz, s.axis, BROKEN);
  if (hit.length) world.dirty = true;
  shatter(world, hit);
  return hit.length;
}

// Everything a shot flying from a to b passes. The shot loses nothing by it.
export const shotThrough = (world, a, b) => breakPanes(world, intactOn(world.vctx, a.x, a.y, a.z, b.x, b.y, b.z));

// A hand from a to b, both { x, y, z }: breaks the first pane in its way. True if there was one, and the blow is spent.
export function smash(world, a, b) {
  const s = intactOn(world.vctx, a.x, a.y, a.z, b.x, b.y, b.z)[0];
  return !!s && breakPanes(world, [s]) > 0;
}
export const handOf = (e, up = 1.2) => ({ x: e.x, y: (e.y ?? 0) + up, z: e.z });

// What lies round this cell and is not held any more falls, and all that hung on it.
export function settle(world, gx, gy, gz) {
  const { vctx } = world, fallen = [];
  for (const [i, j, k] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
    if (!mayHaveGlass(vctx, gx + i, gz + k)) continue;
    const first = slotAt(vctx, gx + i, gy + j, gz + k);
    if (!first || held(vctx, first.gx, first.gy, first.gz)) continue;
    for (const todo = [first]; todo.length;) {
      const s = todo.pop();
      if (!slotAt(vctx, s.gx, s.gy, s.gz)) continue;
      setSlot(vctx, s.gx, s.gy, s.gz, s.axis, CLEARED);
      world.dirty = true;
      if (s.state === INTACT) fallen.push(s);
      for (const c of Object.values(beside(s))) { const n = slotAt(vctx, ...c); if (n?.axis === s.axis) todo.push(n); }
    }
  }
  shatter(world, fallen);
}

export function clearFrame(world, s) {
  setSlot(world.vctx, s.gx, s.gy, s.gz, s.axis, CLEARED);
  world.dirty = true;
  settle(world, s.gx, s.gy, s.gz);
}

// A player's blow with nobody to hit: breaks the pane under the crosshair or clears an empty frame, if no
// wall or door is nearer. What it did, or null.
export function strike(world, origin, dir, reach) {
  const l = Math.hypot(dir.x, dir.y, dir.z) || 1, to = (r) => [origin.x + (dir.x / l) * r, origin.y + (dir.y / l) * r, origin.z + (dir.z / l) * r];
  const s = panesOn(world.vctx, origin.x, origin.y, origin.z, ...to(reach))[0];
  if (!s || world.losBlocked(origin.x, origin.y, origin.z, ...to(s.t * reach))) return null;
  if (s.state === INTACT) breakPanes(world, [s]); else clearFrame(world, s);
  return s.state === INTACT ? 'broke glass' : 'cleared a frame';
}

// All panes a blast reaches.
export function blast(world, x, y, z, r) {
  const g = Math.ceil(r / V) + 1, near = slotsIn(world.vctx, Math.floor(x / V) - g, Math.floor(z / V) - g, 2 * g + 1);
  breakPanes(world, near.filter((s) => { const m = mid(s); return Math.hypot(m.x - x, m.y - y, m.z - z) <= r; }));
}

// The panes a body has to break to pass this column: in its rows, here and, in the wall of a house, in the
// columns beside it that are open as well (a hole takes two), or a shoulder hangs on them.
export function inTheWay(world, gx, gz, y, crawl) {
  const here = panesInWay(world.vctx, gx, gz, y, crawl), b = buildingAtCell(world.vctx, gx, gz);
  if (!perimeterColumn(b, gx, gz)) return here;
  const alongZ = gx === b.vox.gx0 || gx === b.vox.gx0 + b.vox.nx - 1;
  return [-1, 1].reduce((all, i) => {
    const x = gx + (alongZ ? 0 : i), z = gz + (alongZ ? i : 0), panes = panesInWay(world.vctx, x, z, y, crawl);
    return !panes.length || buildingBlockedAt(world.vctx, (x + 0.5) * V, (z + 0.5) * V, crawl ? CRAWL_BODY_K : BODY_K, y) ? all : all.concat(panes);
  }, here);
}

// One bite at a column: its panes and those of the two columns beside it. True if there were any.
export function biteGlass(world, z, gx, gz) {
  const here = inTheWay(world, gx, gz, z.y, z.crawl);
  if (!here.length) return false;
  const i = here[0].axis === 'x' ? 1 : 0, all = [-1, 0, 1].flatMap((k) => panesInWay(world.vctx, gx + k * i, gz + k * (1 - i), z.y, z.crawl));
  return breakPanes(world, all.length ? all : here) > 0;
}

// They took a piece out of the wall themselves (/longsim): nothing of a window stays in the doorway.
export function cutOut(world, keys) {
  const cells = keys.map(parseVkey), rows = cells.map((c) => c[1]), lo = Math.min(...rows), hi = Math.max(...rows);
  for (const c of new Set(cells.map(([gx, , gz]) => `${gx},${gz}`))) {
    const [gx, gz] = c.split(',').map(Number);
    for (let gy = lo; gy <= hi; gy++) { const s = slotAt(world.vctx, gx, gy, gz); if (s) setSlot(world.vctx, gx, gy, gz, s.axis, CLEARED); }
  }
  for (const c of cells) settle(world, ...c);
}
