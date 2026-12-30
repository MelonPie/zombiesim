// Panes break, are cleared away and placed (#33). Where glass is: shared/glass.js.

import { PLAYER } from '../shared/constants.js';
import { rowsOf } from './combat.js';
import { V, BODY_K, CRAWL_BODY_K, vkey, parseVkey, perimeterColumn, buildingAtCell, buildingBlockedAt } from '../shared/voxel.js';
import { slotAt, slotsIn, setSlot, held, beside, intactOn, panesOn, panesInWay, mayHaveGlass, glassFloor, placeSpot, axisOf, INTACT, BROKEN, CLEARED } from '../shared/glass.js';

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
  const y = rowsOf(world, z), here = inTheWay(world, gx, gz, y, z.crawl);
  if (!here.length) return false;
  const i = here[0].axis === 'x' ? 1 : 0, all = [-1, 0, 1].flatMap((k) => panesInWay(world.vctx, gx + k * i, gz + k * (1 - i), y, z.crawl));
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

// Loading a world saved before there was glass: windows with a piece of their wall gone are empty.
export function clearRuins(world) {
  const { vctx } = world, seen = new Set(), at = (s) => vkey(s.gx, s.gy, s.gz);
  if (!vctx.destroyed.size) return;
  for (const first of slotsIn(vctx, -8192, -8192, 16384)) {
    if (seen.has(at(first))) continue;
    const win = [first]; let ruined = false;
    seen.add(at(first));
    for (let i = 0; i < win.length; i++) for (const c of Object.values(beside(win[i]))) {
      if (vctx.destroyed.has(vkey(...c))) ruined = true;
      const n = slotAt(vctx, ...c);
      if (n?.axis === first.axis && !seen.has(at(n))) { seen.add(at(n)); win.push(n); }
    }
    if (ruined) for (const s of win) setSlot(vctx, s.gx, s.gy, s.gz, s.axis, CLEARED);
  }
}

// Is there anything in the cell of this pane: a body, a door, a tree, a thing somebody built?
function occupied(world, s) {
  const c = mid(s), y0 = s.gy * V, y1 = y0 + V;
  if (world.waterAt(c.x, c.z) || world.solidPointAt(c.x, c.y, c.z)) return true;
  for (const o of world.structures.near(c.x, c.z)) if (Math.abs(o.x - c.x) < V / 2 && Math.abs(o.z - c.z) < V / 2 && Math.abs((o.y ?? world.baseOf(o)) - y0) < 1.5) return true;
  for (const all of [world.humans, world.zombies, world.animals]) for (const e of all.values()) {
    if (e.dead || e.spectator || Math.abs(e.x - c.x) > V / 2 + 0.3 || Math.abs(e.z - c.z) > V / 2 + 0.3) continue;
    const feet = e.y ?? 0;
    if (feet < y1 && feet + PLAYER.HEIGHT > y0) return true;
  }
  return false;
}

// Build mode: the next pane of the column that was clicked (placeSpot says which).
export function placeGlass(world, h, msg, cost, free = false) {
  const gx = Math.floor(msg.x / V), gz = Math.floor(msg.z / V), x = (gx + 0.5) * V, z = (gz + 0.5) * V;
  if (!Number.isFinite(x + z)) return;
  const spot = placeSpot(world.vctx, gx, gz, glassFloor(world.vctx, h, x, z), axisOf(msg.rot));
  if (!spot || occupied(world, spot)) { world.events.push({ kind: 'placeBlocked', target: h.id, reason: 'No place for a pane here' }); return; }
  if (!free && !world.canAffordCombined(h, cost)) { world.events.push({ kind: 'cantAfford', recipe: 'glass', target: h.id }); return; }
  if (!free) world.payCostCombined(h, cost);
  setSlot(world.vctx, spot.gx, spot.gy, spot.gz, spot.axis, INTACT);
  world.events.push({ kind: 'place', structure: 'glass', x, z });
  world.dirty = true;
}
