// Zombie navigation: A* over the 2D voxel-column grid with CHEW COSTS.
// A blocked cell is not a wall to a zombie — it is traversable at the cost of
// the time it would take to gnaw through it (durability / bite damage * bite
// cooldown, ~9 s per wall voxel). A* therefore picks whichever is faster:
// walking around an obstacle (e.g. through a door) or eating through it.
// Shared by every zombie in every mode — there is no horde-specific pathing.
//
// Grid: 1 cell = 1 voxel column (0.5 m); costs are SECONDS. Height is handled
// per-node (a node carries the stand height it was reached at) so hills, roofs
// and dug pits work without a 3D search.

import { structHalf, STRUCTURES, PLAYER, ZOMBIE, DOOR } from '../shared/constants.js';
import { styledAim } from './moveStyle.js';
import {
  V,
  BEDROCK_VY,
  BODY_K,
  vkey,
  columnInfo,
  columnMaterialAt,
  windowWallColumn,
  perimeterColumn,
  supportY,
  groundSupportY,
} from '../shared/voxel.js';
import { durabilityOf } from '../shared/blocks.js';
import { dist2, moveToward, bodyOpenAt } from './combat.js';

let WALK = V / ZOMBIE.CHASE_SPEED; // seconds to cross one open cell
let CRAWL_T = V / ZOMBIE.CRAWL_SPEED; // seconds to crawl across one cell

// Re-derive costs that depend on the zombie speeds — called after the asset
// config's moveSpeeds overrides are (re)applied, so A* costs never desync from
// the actual movement speed.
export function recalcPathCosts() {
  WALK = V / ZOMBIE.CHASE_SPEED;
  CRAWL_T = V / ZOMBIE.CRAWL_SPEED;
}
const MAX_NODES = 3000; // A* expansion budget per search
export const MAX_DIST = 70; // don't even try to path further than this (m)
const REPATH_AGE = 2.5; // s before an en-route path refresh is requested
const RETARGET_DIST2 = 9; // refresh when the target moved > 3 m from the path goal
const WAYPOINT_RADIUS2 = 0.35 * 0.35;
const STUCK_CHEW_DELAY = 0.9; // s of continuous stuck before the blind chew fallback
const paceOf = (z) => (z.crawl ? ZOMBIE.CRAWL_SPEED : ZOMBIE.CHASE_SPEED * (z.pace || 1)); // `pace`: longsim's runners and brutes
const CRAWL_CHEW_MULT = 1.5; // chewing from the ground is slower per bite-second

const DIRS = [
  [1, 0], [-1, 0], [0, 1], [0, -1],
  [1, 1], [1, -1], [-1, 1], [-1, -1],
];

// Structure types you can walk through (mirrors World's WALKABLE_STRUCT).
const WALKABLE_STRUCT = new Set(['torch', 'lamp', ...Object.keys(STRUCTURES).filter((t) => STRUCTURES[t].walk)]);

// Cheap global counters for the /pathdebug telemetry.
export const pathStats = { searches: 0, expansions: 0 };

// Seconds to chew through `hp` of anything, in whole bites.
function chewSeconds(hp) {
  return Math.ceil(hp / ZOMBIE.BLOCK_DAMAGE) * ZOMBIE.ATTACK_COOLDOWN;
}

// cell -> blocking placed structure, resolved once per search.
function structureCells(world) {
  const map = new Map();
  for (const s of world.structures.values()) {
    if (WALKABLE_STRUCT.has(s.type) || s.walk || (s.type === 'gate' && s.open)) continue;
    const half = structHalf(s.type);
    const gx0 = Math.floor((s.x - half) / V), gx1 = Math.floor((s.x + half) / V);
    const gz0 = Math.floor((s.z - half) / V), gz1 = Math.floor((s.z + half) / V);
    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gz = gz0; gz <= gz1; gz++) map.set(`${gx},${gz}`, s);
    }
  }
  return map;
}

// cell -> blocking closed door, resolved once per search. Door cells sit in the
// material-null doorway gap, so the voxel loop below never double-counts them.
function doorCells(world) {
  const map = new Map();
  for (const d of world.doors?.values() ?? []) {
    if (d.open || d.broken) continue;
    const hx = d.axis === 'z' ? DOOR.HALF_ALONG : DOOR.HALF_ACROSS;
    const hz = d.axis === 'z' ? DOOR.HALF_ACROSS : DOOR.HALF_ALONG;
    const gx0 = Math.floor((d.x - hx) / V), gx1 = Math.floor((d.x + hx) / V);
    const gz0 = Math.floor((d.z - hz) / V), gz1 = Math.floor((d.z + hz) / V);
    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gz = gz0; gz <= gz1; gz++) map.set(`${gx},${gz}`, d);
    }
  }
  return map;
}

// The cells of every doorway GAP, whatever the door's state — the three cells
// the frame leaves open in the wall line. This is where the A* grid and the
// 0.35 m body disagree most: all three are walkable columns, but only the
// middle one takes a body (see cellEval).
export function doorwayCells(world) {
  const set = new Set();
  for (const d of world.doors?.values() ?? []) {
    const hx = d.axis === 'z' ? DOOR.HALF_ALONG : DOOR.HALF_ACROSS;
    const hz = d.axis === 'z' ? DOOR.HALF_ACROSS : DOOR.HALF_ALONG;
    // half-open bounds: the gap ends AT the next wall cell, which stays a
    // normal (chewable) wall
    const gx0 = Math.floor((d.x - hx) / V), gx1 = Math.floor((d.x + hx - 1e-6) / V);
    const gz0 = Math.floor((d.z - hz) / V), gz1 = Math.floor((d.z + hz - 1e-6) / V);
    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gz = gz0; gz <= gz1; gz++) set.add(`${gx},${gz}`);
    }
  }
  return set;
}

// Cost of ENTERING cell (gx,gz) from stand height fromY:
//   { cost (s), chew, crawl, standY } — cost Infinity = impassable (trees, bedrock).
// Two body modes are priced and the cheaper wins:
//   stand — full body span (auto-step skips the bottom row), WALK traverse;
//   crawl — low span from the feet (no auto-step), slower CRAWL_T traverse.
// Blocking voxels in the chosen span are priced at their chew time, so a
// 2-voxel wall hole reads as a free CRAWL cell while standing would chew — and
// a solid wall is cheapest breached as a crawl-hole (2 voxels) rather than a
// full stand-height one (3).
function cellEval(world, structMap, doorMap, doorwaySet, gx, gz, fromY) {
  const wx = (gx + 0.5) * V, wz = (gz + 0.5) * V;
  if (world.treeAt(wx, wz)) return { cost: Infinity }; // zombies can't chew trees
  // The village of /longsim stands in a wood: cells a body cannot slide past a trunk in
  // look free one by one, and zombies got stuck on them for whole nights.
  if (world.sim && world.treeAt(wx, wz, 0.48)) return { cost: Infinity };
  let base = 0;
  let baseChew = false;
  const key = `${gx},${gz}`;
  const s = structMap.get(key);
  if (s) {
    if (s.type === 'garden') return { cost: Infinity }; // too low to bite: walk round it
    base += chewSeconds(s.hp);
    baseChew = true;
  }
  const dr = doorMap.get(key);
  if (dr) {
    base += chewSeconds(dr.hp);
    baseChew = true;
  }
  // AT a doorway, walk only where the BODY fits. The gap is 3 cells wide but
  // only the middle one takes a 0.7 m body, so an edge cell reads as a free
  // route the zombie can never actually take: it presses into the frame at a
  // dead angle and gnaws there forever (report 7t495). The waypoint nudge
  // downstream can't rescue that — from a wedged spot every body-open nudge
  // points back the way it came. A CLOSED door (dr) is excluded: it blocks the
  // whole gap and is meant to be priced as chewable above, not sealed off.
  if (!dr && doorwaySet.has(key) && !bodyOpenAt(world, wx, wz)) return { cost: Infinity };
  const ci = columnInfo(world.vctx, gx, gz);
  // chew seconds of intact voxels in the vertical span [fromY+lo, fromY+hi]
  const spanChew = (lo, hi) => {
    let c = 0;
    const gyLo = Math.floor((fromY + lo) / V);
    const gyHi = Math.floor((fromY + hi) / V);
    for (let gy = gyLo; gy <= gyHi; gy++) {
      const m = columnMaterialAt(ci, gx, gy, gz);
      if (!m) continue;
      const k = vkey(gx, gy, gz);
      if (world.destroyed.has(k)) continue;
      if (gy <= BEDROCK_VY) return Infinity; // indestructible
      c += chewSeconds(world.voxHealth.get(k) ?? durabilityOf(m));
    }
    return c;
  };
  // seconds a WHOLE wall would charge for the cells a designed opening leaves
  // clear in that span — the sill rows a window is missing, at stock durability
  const portChew = (lo, hi) => {
    let c = 0;
    const gyLo = Math.floor((fromY + lo) / V);
    const gyHi = Math.floor((fromY + hi) / V);
    for (let gy = gyLo; gy <= gyHi; gy++) {
      if (!columnMaterialAt(ci, gx, gy, gz)) c += chewSeconds(durabilityOf('wood'));
    }
    return c;
  };
  // A WINDOW column is priced by the rows a body actually needs cleared (the
  // ones buildingBlockedAt tests) rather than by the stand span, which starts
  // above the sill and reads a firing port as a half-price way in — and the
  // rows the port itself leaves clear are charged as if the wall were whole.
  // Without that second half the 1 m sill (see WIN_SILL_K) prices a window
  // column at 2 voxels against a door's 13 s, and A* sends the horde in through
  // the windows of any wall whose door is more than a few metres away (report
  // d8xrl's regression). A firing port is not a discount; only a HOLE is, so
  // the fiction lifts the moment nothing in the body rows still stands, and the
  // horde walks through a breach it really made for free.
  const bodyChew = spanChew(0.05, BODY_K * V - 0.1);
  const standChew = bodyChew > 0 && windowWallColumn(ci.b, gx, gz)
    ? Math.max(spanChew(PLAYER.STEP, PLAYER.HEIGHT),
      bodyChew + portChew(0.05, BODY_K * V - 0.1))
    : spanChew(PLAYER.STEP, PLAYER.HEIGHT);
  const crawlChew = spanChew(0.05, ZOMBIE.CRAWL_HEIGHT - 0.05);
  // A cleared WALL column is only a way through if a BODY fits in it. One
  // 0.5 m column is narrower than the 0.7 m body, so the hole a single breacher
  // gnaws — or the rows a window leaves under its sill once someone has eaten
  // them — reads as an ordinary open cell while nothing can actually pass. That
  // free-looking slot undercuts the 13 s door, so the whole horde abandons the
  // doorway for it, presses into the mouth of the gap and gnaws at the air
  // behind it (reports crari, s2dgp). Only the wall LINE is judged this
  // strictly: elsewhere a tight cell is fine because a body slides along the
  // wall, but a gap in the wall has nothing to slide along — which is why the
  // doorway rule above is the same test. Cells that still have something to
  // CHEW are exempt, or no zombie could ever start a breach.
  //
  // Fit is sampled ACROSS the cell (centre and both edges, along the wall):
  // a window band is two columns wide and the only lane a body can thread runs
  // down the seam BETWEEN them, which no cell centre sits on. Nudging
  // perpendicular — what the steering does downstream — deliberately does not
  // count: a body-open spot on the far SIDE of the wall is not a lane through
  // it, and accepting one is how the horde ends up in the slot again.
  const wallLine = !!ci.b && perimeterColumn(ci.b, gx, gz);
  const alongZ = wallLine && (gx === ci.b.vox.gx0 || gx === ci.b.vox.gx0 + ci.b.vox.nx - 1);
  const wallFits = (crawl) => [0, V / 2, -V / 2].some((t) =>
    bodyOpenAt(world, wx + (alongZ ? 0 : t), wz + (alongZ ? t : 0), crawl));
  const passable = (chews, crawl) =>
    chews > 0 || baseChew || !wallLine || wallFits(crawl);
  const standCost = passable(standChew, false) ? base + standChew + WALK : Infinity;
  // biting from the ground is awkward — crawl-chew costs extra, so crawling
  // is a CLEARANCE advantage (free through existing holes, or finishing a
  // partly-dug one), never a cheaper way to breach an intact wall than the
  // door route (report d8xrl regression)
  const crawlCost = passable(crawlChew, true)
    ? base + crawlChew * CRAWL_CHEW_MULT + CRAWL_T
    : Infinity;
  if (standCost === Infinity && crawlCost === Infinity) return { cost: Infinity };
  if (crawlCost < standCost) {
    // crawl never auto-steps: arrival height stays at the entry height
    return { cost: crawlCost, chew: baseChew || crawlChew > 0, crawl: true, standY: fromY };
  }
  const chew = baseChew || standChew > 0;
  // stand height on arrival: normal step-up when open; a chewed-through cell
  // is entered at ~the height you chewed at
  const standY = chew ? fromY : supportY(world.vctx, wx, wz, fromY + PLAYER.STEP);
  return { cost: standCost, chew, crawl: false, standY };
}

// Minimal binary min-heap on node.f (lazy deletion: stale entries skipped on pop).
class Heap {
  constructor() { this.a = []; }
  get size() { return this.a.length; }
  push(n) {
    const a = this.a;
    a.push(n);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p].f <= a[i].f) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  pop() {
    const a = this.a;
    const top = a[0];
    const last = a.pop();
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1, r = l + 1;
        let m = i;
        if (l < a.length && a[l].f < a[m].f) m = l;
        if (r < a.length && a[r].f < a[m].f) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
}

function octile(ax, az, bx, bz) {
  const dx = Math.abs(ax - bx), dz = Math.abs(az - bz);
  return Math.max(dx, dz) + (Math.SQRT2 - 1) * Math.min(dx, dz);
}

function reconstruct(node) {
  const path = [];
  for (let n = node; n.parent; n = n.parent) {
    path.push({ x: (n.gx + 0.5) * V, z: (n.gz + 0.5) * V, chew: n.chew, crawl: n.crawl });
  }
  return path.length ? path.reverse() : null;
}

// A* from the entity to (tx,tz). Returns waypoints [{x,z,chew}] (world-space
// cell centers, start cell excluded) or null (too far / no progress possible).
//
// When the expansion budget runs out before the goal is reached (a target
// behind walls makes A* flood every walking alternative cheaper than the chew
// route), the best PARTIAL path (closest approach to the goal) is returned.
// If not even that made progress — typical when the zombie already stands AT
// the wall of an enclosure — a second, heavily goal-weighted search runs: it
// sacrifices optimality to tunnel straight at the target within a small
// budget, so it finds the chew-through-the-DOOR route instead of degrading to
// blind wall-gnawing. Behavior therefore degrades door -> wall -> old blind
// chew, never to freezing.
export function findPath(world, ent, tx, tz) {
  if (dist2(ent.x, ent.z, tx, tz) > MAX_DIST * MAX_DIST) return null;
  const structMap = structureCells(world);
  const doorMap = doorCells(world);
  const doorwaySet = doorwayCells(world);
  pathStats.searches++;
  const cell = (gx, gz, y) => cellEval(world, structMap, doorMap, doorwaySet, gx, gz, y);
  const primary = searchPath(world, cell, ent, tx, tz, 1, MAX_NODES);
  // exhausted only ever means the budget tripped — an emptied open set means
  // no route exists at all, and the retry could not do better
  if (primary.done || !primary.exhausted) return primary.path;
  // budget-tripping searches are the expensive case (a sealed target floods
  // A*) — rate-limit this entity so a stuck horde can't burn the tick on
  // fruitless re-searches; the chew fallback bridges the cooldown
  ent.searchCd = SEARCH_COOLDOWN;
  const retry = searchPath(world, cell, ent, tx, tz, GREEDY_WEIGHT, RETRY_NODES);
  if (retry.done) return retry.path;
  return retry.progress > primary.progress ? retry.path : primary.path;
}

// ---- the same search for people ----
// Nothing is chewed: walls, trees and placed structures are simply in the way. A
// closed door costs a moment, because whoever walks this path opens it
// (humanNav.js). Returns { path, done }: `done` false means the goal cannot be
// reached and the path only leads as close as possible.
export function findHumanPath(world, ent, tx, tz) {
  if (dist2(ent.x, ent.z, tx, tz) > MAX_DIST * MAX_DIST) return { path: null, done: false };
  const lanes = new Map(); // doorway cell -> door
  for (const d of world.doors?.values() ?? []) {
    const along = d.axis === 'z' ? [DOOR.HALF_ALONG, 0.01] : [0.01, DOOR.HALF_ALONG];
    for (let gx = Math.floor((d.x - along[0]) / V); gx <= Math.floor((d.x + along[0] - 1e-6) / V); gx++) {
      for (let gz = Math.floor((d.z - along[1]) / V); gz <= Math.floor((d.z + along[1] - 1e-6) / V); gz++) lanes.set(`${gx},${gz}`, d);
    }
  }
  const gates = [...world.structures.values()].filter((s) => s.type === 'gate' && !s.open);
  const doorless = { isSolid: (x, z, crawl) => world.isSolid(x, z, crawl, true) };
  const cell = (gx, gz, fromY) => {
    const wx = (gx + 0.5) * V, wz = (gz + 0.5) * V;
    if (world.sim && world.treeAt(wx, wz, 0.48)) return { cost: Infinity };
    let cost = WALK;
    const d = lanes.get(`${gx},${gz}`);
    if (d && !d.open && !d.broken) cost += 1;
    if (gates.some((s) => Math.abs(s.x - wx) < 0.6 && Math.abs(s.z - wz) < 0.6)) cost += 0.5;
    if (world.sim && world.structures.near(wx, wz).some((s) => s.hurts && Math.abs(s.x - wx) < 0.7 && Math.abs(s.z - wz) < 0.7)) cost += 2; // their own traps
    // the whole body has to fit; beside a wall it may lean away from it, but in a
    // gap in the wall line it may not (see cellEval: that way lies no way through)
    const b = columnInfo(world.vctx, gx, gz).b;
    // The settlers of /longsim only lean in their own gates, which are as narrow as a body:
    // round the end of a row of barricades it left them hanging on the corner.
    const lean = !world.sim || world.structures.gates.some((s) => Math.abs(s.x - wx) < 0.6 && Math.abs(s.z - wz) < 1.2);
    const fits = bodyOpenAt(doorless, wx, wz)
      || (lean && !d && !(b && perimeterColumn(b, gx, gz)) && !doorless.isSolid(wx, wz)
        && [[0.25, 0], [-0.25, 0], [0, 0.25], [0, -0.25]].some(([ox, oz]) => bodyOpenAt(doorless, wx + ox, wz + oz)));
    return fits ? { cost, chew: false, crawl: false, standY: fromY } : { cost: Infinity };
  };
  const r = searchPath(world, cell, ent, tx, tz, 1, MAX_NODES);
  return { path: r.path, done: r.done };
}

const GREEDY_WEIGHT = 4; // heuristic inflation of the goal-directed retry
const RETRY_NODES = 2000; // its (smaller) expansion budget
const SEARCH_COOLDOWN = 1.5; // s an entity waits after a budget-tripping search

// One A* run with heuristic weight `weight`. Returns { path, done (goal
// reached), progress (start.h - best.h, cells), exhausted (budget tripped) }.
// `evalCell(gx, gz, fromY)` prices a cell: zombies chew, humans do not.
function searchPath(world, evalCell, ent, tx, tz, weight, maxNodes) {
  const sx = Math.floor(ent.x / V), sz = Math.floor(ent.z / V);
  const tgx = Math.floor(tx / V), tgz = Math.floor(tz / V);
  const startY = ent.y ?? groundSupportY(world.vctx, ent.x, ent.z);

  const open = new Heap();
  const nodes = new Map(); // "gx,gz" -> node
  const evals = new Map(); // per-search cell cost cache
  const evalAt = (gx, gz, fromY) => {
    const k = `${gx},${gz}`;
    let e = evals.get(k);
    if (!e) { e = evalCell(gx, gz, fromY); evals.set(k, e); }
    return e;
  };

  const h0 = octile(sx, sz, tgx, tgz);
  const start = { gx: sx, gz: sz, g: 0, f: h0 * WALK * weight, h: h0, y: startY, parent: null, chew: false, closed: false };
  nodes.set(`${sx},${sz}`, start);
  open.push(start);
  let expansions = 0;
  let exhausted = false;
  let best = start; // closest approach so far (for partial paths)

  while (open.size) {
    const cur = open.pop();
    if (cur.closed) continue;
    cur.closed = true;
    if (cur.h < best.h) best = cur;
    if (cur.gx === tgx && cur.gz === tgz) {
      pathStats.expansions += expansions;
      return { path: reconstruct(cur), done: true, progress: h0 - cur.h };
    }
    if (++expansions > maxNodes) { exhausted = true; break; }
    for (const [dx, dz] of DIRS) {
      const ngx = cur.gx + dx, ngz = cur.gz + dz;
      const key = `${ngx},${ngz}`;
      const existing = nodes.get(key);
      if (existing && existing.closed) continue;
      const ev = evalAt(ngx, ngz, cur.y);
      if (ev.cost === Infinity) continue;
      const diag = dx !== 0 && dz !== 0;
      if (diag) {
        // diagonals only across fully open STANDING cells — no corner-cutting
        // past chew targets or through tight crawl holes
        if (ev.chew || ev.crawl) continue;
        const a = evalAt(cur.gx + dx, cur.gz, cur.y);
        const b = evalAt(cur.gx, cur.gz + dz, cur.y);
        if (a.cost === Infinity || b.cost === Infinity || a.chew || b.chew || a.crawl || b.crawl) continue;
      }
      const g = cur.g + (diag ? ev.cost * Math.SQRT2 : ev.cost);
      if (existing && g >= existing.g) continue;
      const node = existing || { gx: ngx, gz: ngz, closed: false };
      node.g = g;
      node.y = ev.standY;
      node.chew = ev.chew;
      node.crawl = ev.crawl;
      node.parent = cur;
      node.h = octile(ngx, ngz, tgx, tgz);
      node.f = g + node.h * WALK * weight;
      if (!existing) nodes.set(key, node);
      open.push(node); // possibly a duplicate entry; closed check on pop handles it
    }
  }
  pathStats.expansions += expansions;
  return { path: best !== start ? reconstruct(best) : null, done: false, progress: h0 - best.h, exhausted };
}

// Body-fit aim point for a waypoint, cached on it. A* cells and the 0.35 m
// body test disagree at wall-flush cells: a DOORWAY EDGE cell is walkable in
// the grid, but a body centered on it overlaps the frame — steering at the
// raw cell center wedges the zombie against the frame forever (report xmlu2).
// Nudge the aim into body-open space; larger offsets first so the corrected
// heading actually clears the frame within one collision step.
const NUDGE = [
  [0.3, 0], [-0.3, 0], [0, 0.3], [0, -0.3],
  [0.3, 0.3], [0.3, -0.3], [-0.3, 0.3], [-0.3, -0.3],
  [0.2, 0], [-0.2, 0], [0, 0.2], [0, -0.2],
];
export function waypointAim(world, wp) {
  if (wp.ax === undefined) {
    wp.ax = wp.x;
    wp.az = wp.z;
    if (!wp.chew && !bodyOpenAt(world, wp.x, wp.z, wp.crawl)) {
      for (const [ox, oz] of NUDGE) {
        if (bodyOpenAt(world, wp.x + ox, wp.z + oz, wp.crawl)) {
          wp.ax = wp.x + ox;
          wp.az = wp.z + oz;
          break;
        }
      }
    }
  }
  return wp;
}

// Advance along the cached path. Returns false when there is none (caller
// falls back to straight steering). Sets the zombie's crawl mode from the
// current waypoint: it drops to the ground for CRAWL cells (low profile, slow)
// and stands back up on the next standing waypoint.
function followPath(world, z, dt) {
  const path = z.path;
  if (!path || !path.length) return false;
  while (path.length) {
    const wp = waypointAim(world, path[0]);
    if (dist2(z.x, z.z, wp.ax, wp.az) < WAYPOINT_RADIUS2) { path.shift(); continue; }
    // crowd shove can push a body PAST its waypoint — turning back into a
    // doorway to touch it exactly re-wedges the frame; skip ahead instead
    if (path.length >= 2 && !wp.chew &&
        dist2(z.x, z.z, path[1].x, path[1].z) < dist2(wp.x, wp.z, path[1].x, path[1].z)) {
      path.shift();
      continue;
    }
    break;
  }
  if (!path.length) { z.path = null; return false; }
  const wp = path[0];
  setCrawl(world, z, !!wp.crawl);
  // movement doctrine (organized horde) may weave the aim point sideways; the
  // raw waypoint is kept for the stuck test below
  z._aimRaw = { x: wp.ax, z: wp.az };
  const aim = styledAim(world, z, wp.ax, wp.az, z.pathTarget, world.time);
  moveToward(world, z, aim.x, aim.z, paceOf(z), dt);
  return true;
}

// Enter/leave crawl mode. Leaving is gated on the STANDING body actually
// fitting at the current spot — a zombie whose next waypoint is upright but
// whose torso is still inside a crawl hole must keep crawling until it has
// fully cleared the low section, or it wedges under the lintel.
export function setCrawl(world, z, want) {
  z.crawl = want || (!!z.crawl && !bodyOpenAt(world, z.x, z.z, false));
}

// The chase-state movement step shared by ALL zombies (both modes):
// 1. follow the cached A* path, else steer straight at the target (cheap path;
//    an unobstructed chase never runs a search),
// 2. refresh a stale/diverged path IN PLACE — the old path keeps being
//    followed until a search wins budget, so nothing walks into a wall while
//    waiting,
// 3. when stuck, request an A* path (budgeted per world tick),
// 4. chew only when A*'s next waypoint says so, or after being continuously
//    stuck for STUCK_CHEW_DELAY with nothing better (the old blind fallback —
//    a transient doorway jam or budget wait must not produce wall bites).
export function chaseMove(world, z, target, dt) {
  if (z.searchCd > 0) z.searchCd -= dt;
  let wantRepath = false;
  if (z.path) {
    z.pathAge = (z.pathAge || 0) + dt;
    const t = z.pathTarget;
    if (z.pathAge > REPATH_AGE || !t || dist2(target.x, target.z, t.x, t.z) > RETARGET_DIST2) {
      wantRepath = true; // refresh, but keep following the old path meanwhile
    }
  }

  const px = z.x, pz = z.z;
  if (!followPath(world, z, dt)) {
    setCrawl(world, z, false); // upright unless still squeezed in a hole
    z._aimRaw = { x: target.x, z: target.z };
    const aim = styledAim(world, z, target.x, target.z, target, world.time);
    moveToward(world, z, aim.x, aim.z, paceOf(z), dt);
  }

  // Pressed against an obstacle? Measured as progress ALONG the intended
  // direction, not raw displacement: a zombie weaving (or sliding along a wall,
  // which tryMove does by design) covers ground without getting anywhere, and
  // raw displacement would read that as fine — it would then never trip the
  // chew fallback and would gnaw through nothing.
  const step = paceOf(z) * dt;
  const goal = z._aimRaw || { x: target.x, z: target.z };
  let gx = goal.x - px, gz = goal.z - pz;
  const gl = Math.hypot(gx, gz) || 1;
  gx /= gl; gz /= gl;
  const progress = (z.x - px) * gx + (z.z - pz) * gz;
  const stuck = progress < step * 0.25;
  z.stuckTime = stuck ? (z.stuckTime || 0) + dt : 0;
  if (!stuck && !wantRepath) return;

  // jammed on our own path (waypoint newly blocked / crowd shove): re-route
  if (stuck && z.path && !z.path[0]?.chew && z.stuckTime > 0.3) wantRepath = true;

  if ((wantRepath || !z.path) && world.pathBudget > 0 && !(z.searchCd > 0)) {
    world.pathBudget--;
    const path = findPath(world, z, target.x, target.z);
    if (path) {
      z.path = path;
      z.pathTarget = { x: target.x, z: target.z };
      z.pathAge = 0;
      if (stuck) return; // start following next tick
    }
  }
  if (!stuck) return; // still moving (path refresh only) — no need to chew

  // chew: A*'s explicit chew waypoint immediately (aimed slightly below body
  // height so low terrain steps are hit too); the blind straight-at-target
  // fallback only after being stuck for a while (no better route emerged)
  const wp = z.path && z.path[0] && z.path[0].chew ? z.path[0] : null;
  if (!wp && z.stuckTime < STUCK_CHEW_DELAY) return;
  const chewAt = wp ? { x: wp.x, y: (z.y ?? 0) - 0.5, z: wp.z } : target;
  if (z.attackCd <= 0 && world.zombieChew(z, chewAt)) {
    z.attackCd = ZOMBIE.ATTACK_COOLDOWN;
  }
}
