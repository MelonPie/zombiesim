// Zombie navigation: A* over the 2D voxel-column grid with CHEW COSTS.
// A blocked cell is not a wall to a zombie — it is traversable at the cost of
// the time it would take to gnaw through it (durability / bite damage * bite
// cooldown, ~9 s per wall voxel). A* therefore picks whichever is faster:
// walking around an obstacle (e.g. through a door) or eating through it.
// Shared by every zombie in every mode — there is no horde-specific pathing.
//
// Grid: 1 cell = 1 voxel column (0.5 m) at the height one stands there, so the same
// square can be crossed on several floors; costs are SECONDS. Between floors lead the
// ladders (floors.js) and, for whoever dares, the edges.

import { yardWay } from './yardWay.js';
import { goalCell, squeeze } from './solids.js';
import { inTheWay } from './glass.js';
import { structHalf, STRUCTURES, PLAYER, ZOMBIE, DOOR, SURVIVOR, LADDER } from '../shared/constants.js';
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
  blockSupportY,
  blockGroundY,
  rowsY,
  buildingAtCell,
  floorRows,
} from '../shared/voxel.js';
import { durabilityOf } from '../shared/blocks.js';
import { dist2, moveToward, tryMove, bodyOpenAt, rowsOf } from './combat.js';
import { planGuess } from './planField.js';
import { STOREY, ladderLinks, stairways, manyFloors, queues, floorsApart, mount, standOnBlock, blockSupportOf } from './floors.js';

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
const THIN = new Set(['streetlamp', 'lanterns', 'mirror', 'scarecrow']); // posts narrower than a cell
// The town of /longsim is wider than that, and its streets are open: further, with more room.
// Only those who cross it need that: an attack coming in, people (who go street corner by
// street corner, streets.js), not the dead in a house after somebody next door.
// At the foot of the horde's hill trees and houses stand in the way of those who start behind them.
const farOf = (world, ent) => (world.sim && (ent.relentless || ent.kind === 'human') ? 150 : world.layout?.spawnRing?.points && ent.relentless ? 95 : MAX_DIST);
// The bunker of story mode and the wood round it: people need a little more than the usual budget.
const nodesOf = (world, ent, n) => (world.story && ent.kind === 'human' ? n * 1.6 : world.sim && ent.relentless ? n * 2.5 : world.sim && ent.kind === 'human' ? n * 1.5 : n);
const REPATH_AGE = 2.5; // s before an en-route path refresh is requested
const RETARGET_DIST2 = 9; // refresh when the target moved > 3 m from the path goal
const QUEUE2 = 5 * 5; // m²: this close to its ladder a zombie that cannot move is in the queue
const WAYPOINT_RADIUS2 = 0.35 * 0.35;
const TIGHT = 2; // s: what a cell costs in which a body does not fit squarely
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

// cell -> blocking placed structures (one per floor at most), resolved once per search.
const cellsOf = new WeakMap(); // structures -> { stamp, map }: the same for every search until something is built, falls or a gate moves
function structureCells(world) {
  const S = world.structures, stamp = world.town && S.version ? `${S.version}:${S.gates.filter((g) => g.open).map((g) => g.id)}` : null, old = cellsOf.get(S); // (only towns have hundreds of them)
  if (stamp && old?.stamp === stamp) return old.map;
  const map = new Map();
  if (stamp) cellsOf.set(S, { stamp, map });
  for (const s of world.structures.values()) {
    if (WALKABLE_STRUCT.has(s.type) || s.walk || (s.type === 'gate' && s.open)) continue;
    const half = structHalf(s.type);
    const gx0 = Math.floor((s.x - half) / V), gx1 = Math.floor((s.x + half) / V);
    const gz0 = Math.floor((s.z - half) / V), gz1 = Math.floor((s.z + half) / V);
    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gz = gz0; gz <= gz1; gz++) {
        const k = `${gx},${gz}`, there = map.get(k);
        if (there) there.push(s); else map.set(k, [s]);
      }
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
// Where a body fits is asked as if there were no glass: a pane costs one blow, and only where nothing else is
// left to chew, so that a glazed house is entered the way it would be without. Priced as shut, no breach
// under a window could be finished.
const unglazed = new WeakMap(); // world -> the same without panes
const withoutGlass = (world) => { let w = unglazed.get(world); if (!w) unglazed.set(world, w = { isSolid: (x, z, crawl, doors, y) => world.isSolid(x, z, crawl, doors, y, true) }); return w; };

function cellEval(world, structMap, doorMap, doorwaySet, gx, gz, fromY) {
  const bare = withoutGlass(world);
  const wx = (gx + 0.5) * V, wz = (gz + 0.5) * V;
  if (world.treeAt(wx, wz)) return { cost: Infinity }; // zombies can't chew trees
  // The village of /longsim stands in a wood: cells a body cannot slide past a trunk in
  // look free one by one, and zombies got stuck on them for whole nights.
  if (world.town && world.treeAt(wx, wz, 0.48)) return { cost: Infinity };
  const near = world.solids?.tooNear(wx, wz, fromY, world.town ? 0.45 : 0.3);
  if (near && (near.kind === 'car' || !squeeze(world, wx, wz, fromY))) return { cost: Infinity }; // nor cars and containers: round them (in a town with room for a body between a car and the corner of a house)
  // a street lamp is thinner than a cell: one stood pushed against it for a whole attack
  if (world.town && world.structures.near(wx, wz).some((q) => THIN.has(q.type) && Math.abs(q.x - wx) < 0.62 && Math.abs(q.z - wz) < 0.62)) return { cost: Infinity };
  let base = 0;
  let baseChew = false;
  const key = `${gx},${gz}`;
  const s = structMap.get(key)?.findLast((one) => world.sameFloor(one, fromY));
  if (s) {
    if (s.hp > 1e6) return { cost: Infinity }; // steel: the shutters and bars of story mode
    if (s.type === 'garden') return { cost: Infinity }; // too low to bite: walk round it
    base += chewSeconds(s.hp);
    baseChew = true;
  }
  let dr = doorMap.get(key);
  if (dr && (fromY > dr.y + DOOR.HEIGHT - 0.1 || fromY + PLAYER.HEIGHT + 1 < dr.y)) dr = null; // on another floor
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
  const ci = columnInfo(world.vctx, gx, gz);
  // the row of the building's shell the feet are on, and the floor that belongs to it
  const feet = ci.b ? Math.round(fromY / V) - ci.b.vox.baseVy : 0;
  if (!dr && feet <= 2 && doorwaySet.has(key) && !bodyOpenAt(bare, wx, wz, false, fromY)) return { cost: Infinity };
  // In a house with rooms the doorways inside have edges too, and between a counter and the wall a cell
  // looks free that a body only gets into, never past. Dear, not forbidden: somebody pressed into a
  // corner still has to be reached, and got out of one. (/longsim plans its nights without it.)
  const tight = !world.sim && feet >= 0 && feet <= 2 && !!ci.b?.vox.inner && !bodyOpenAt(bare, wx, wz, false, fromY);
  const rowY = fromY;
  // chew seconds of intact voxels in the vertical span [fromY+lo, fromY+hi]
  const spanChew = (lo, hi) => {
    let c = 0;
    const gyLo = Math.floor((rowY + lo) / V);
    const gyHi = Math.floor((rowY + hi) / V);
    for (let gy = gyLo; gy <= gyHi; gy++) {
      const m = columnMaterialAt(ci, gx, gy, gz);
      if (!m) continue;
      const k = vkey(gx, gy, gz);
      if (world.destroyed.has(k)) continue;
      if (gy <= BEDROCK_VY || m === 'concrete' || m === 'rock') return Infinity; // indestructible, or as good as
      c += chewSeconds(world.voxHealth.get(k) ?? durabilityOf(m));
    }
    return c;
  };
  // seconds a WHOLE wall would charge for the cells a designed opening leaves
  // clear in that span — the sill rows a window is missing, at stock durability
  const portChew = (lo, hi) => {
    let c = 0;
    const gyLo = Math.floor((rowY + lo) / V);
    const gyHi = Math.floor((rowY + hi) / V);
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
  const standChew = bodyChew > 0 && ci.b?.vox.windows
    && windowWallColumn(ci.b, gx, gz, feet > 2 ? floorRows(ci.b).findLast((k) => k < feet) : 0)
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
  const wallLine = !!ci.b && feet < ci.b.vox.ny && feet > -BODY_K && perimeterColumn(ci.b, gx, gz);
  const alongZ = wallLine && (gx === ci.b.vox.gx0 || gx === ci.b.vox.gx0 + ci.b.vox.nx - 1);
  const wallFits = (crawl) => [0, V / 2, -V / 2].some((t) =>
    bodyOpenAt(bare, wx + (alongZ ? 0 : t), wz + (alongZ ? t : 0), crawl, fromY));
  const passable = (chews, crawl) =>
    chews > 0 || baseChew || !wallLine || wallFits(crawl);
  const pane = (chews, crawl) => (chews > 0 || !inTheWay(world, gx, gz, fromY, crawl).length ? 0 : ZOMBIE.ATTACK_COOLDOWN);
  const standGlass = pane(standChew, false), crawlGlass = pane(crawlChew, true);
  const standCost = passable(standChew, false) ? base + standChew + standGlass + WALK : Infinity;
  // biting from the ground is awkward — crawl-chew costs extra, so crawling
  // is a CLEARANCE advantage (free through existing holes, or finishing a
  // partly-dug one), never a cheaper way to breach an intact wall than the
  // door route (report d8xrl regression)
  const crawlCost = passable(crawlChew, true)
    ? base + crawlChew * CRAWL_CHEW_MULT + crawlGlass + CRAWL_T
    : Infinity;
  if (standCost === Infinity && crawlCost === Infinity) return { cost: Infinity };
  if (crawlCost < standCost) {
    // crawl never auto-steps: arrival height stays at the entry height
    return { cost: crawlCost, chew: baseChew || crawlChew > 0 || crawlGlass > 0, crawl: true, standY: fromY };
  }
  const chew = baseChew || standChew > 0 || standGlass > 0;
  // stand height on arrival: normal step-up when open; a chewed-through cell
  // is entered at ~the height you chewed at
  const standY = chew ? fromY : blockSupportOf(world, wx, wz, fromY + PLAYER.STEP);
  return { cost: standCost + (tight && !chew ? TIGHT : 0), chew, crawl: false, standY };
}

// A search goes from block to block, not over the smooth ground (smooth.js): whoever starts and what is looked for
// come in through here, and the `y` of a waypoint is the top of a block.
const feetOf = (world, ent) => (ent.y === undefined ? blockGroundY(world.vctx, ent.x, ent.z) : rowsY(world.vctx, ent.x, ent.y, ent.z));
const goalRow = (world, tx, tz, ty) => (ty === undefined ? undefined : rowsY(world.vctx, tx, ty, tz));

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
    path.push({ x: (n.gx + 0.5) * V, z: (n.gz + 0.5) * V, y: n.y, chew: n.chew, crawl: n.crawl, ...(n.climb ? { climb: n.climb } : {}) });
  }
  return path.length ? path.reverse() : null;
}

// A* from the entity to (tx,tz) at height ty (none: on the ground there). Returns
// waypoints [{x,z,y,chew,crawl,climb?}] (world-space cell centers, start cell
// excluded) or null (too far / no progress possible).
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
export function findPath(world, ent, tx, tz, ty = undefined) {
  ty = goalRow(world, tx, tz, ty);
  ({ x: tx, z: tz } = goalCell(world, tx, tz, ty));
  if (dist2(ent.x, ent.z, tx, tz) > farOf(world, ent) ** 2) return null;
  const structMap = structureCells(world);
  const doorMap = doorCells(world);
  const doorwaySet = doorwayCells(world);
  pathStats.searches++;
  const cell = (gx, gz, y) => cellEval(world, structMap, doorMap, doorwaySet, gx, gz, y);
  const floors = floorPlan(world, ent, tx, tz, ty, true);
  // a wave of /longsim walks a hundred metres through a village: from afar a way a few steps longer
  // is good enough, and found with a fraction of the cells
  const rough = world.sim && ent.relentless && dist2(ent.x, ent.z, tx, tz) > 40 * 40 ? 1.3 : 1;
  // Story mode: those who attack the compound bite through its fence, which costs more than all of
  // the wood around it: an even-handed search floods that first. A short one (somebody may have
  // left the gate open), then one so eager that it takes the fence as it comes.
  if (world.story && ent.relentless && !world.underground(ent.x, ent.z, ent.y)) {
    const short = searchPath(world, cell, ent, tx, tz, 1.3, STORM.LOOK, floors);
    if (short.done || !short.exhausted) return short.path;
    ent.searchCd = STORM.CD;
    const eager = searchPath(world, cell, ent, tx, tz, STORM.WEIGHT, STORM.NODES, floors);
    return eager.done || eager.progress > short.progress ? eager.path : short.path;
  }
  const primary = searchPath(world, cell, ent, tx, tz, rough, nodesOf(world, ent, MAX_NODES), floors);
  // exhausted only ever means the budget tripped — an emptied open set means
  // no route exists at all, and the retry could not do better
  if (primary.done || !primary.exhausted) return primary.path;
  // budget-tripping searches are the expensive case (a sealed target floods
  // A*) — rate-limit this entity so a stuck horde can't burn the tick on
  // fruitless re-searches; the chew fallback bridges the cooldown
  ent.searchCd = SEARCH_COOLDOWN;
  const retry = searchPath(world, cell, ent, tx, tz, GREEDY_WEIGHT, RETRY_NODES, floors);
  if (retry.done) return retry.path;
  return retry.progress > primary.progress ? retry.path : primary.path;
}

// ---- the same search for people ----
// Nothing is chewed: walls, trees and placed structures are simply in the way. A
// closed door costs a moment, because whoever walks this path opens it
// (humanNav.js). Returns { path, done }: `done` false means the goal cannot be
// reached and the path only leads as close as possible.
export function findHumanPath(world, ent, tx, tz, ty = undefined) {
  ty = goalRow(world, tx, tz, ty);
  ({ x: tx, z: tz } = goalCell(world, tx, tz, ty));
  if (dist2(ent.x, ent.z, tx, tz) > farOf(world, { kind: 'human' }) ** 2) return { path: null, done: false };
  const lanes = new Map(); // doorway cell -> door
  for (const d of world.doors?.values() ?? []) {
    const along = d.axis === 'z' ? [DOOR.HALF_ALONG, 0.01] : [0.01, DOOR.HALF_ALONG];
    for (let gx = Math.floor((d.x - along[0]) / V); gx <= Math.floor((d.x + along[0] - 1e-6) / V); gx++) {
      for (let gz = Math.floor((d.z - along[1]) / V); gz <= Math.floor((d.z + along[1] - 1e-6) / V); gz++) lanes.set(`${gx},${gz}`, d);
    }
  }
  const gates = [...world.structures.values()].filter((s) => s.type === 'gate' && !s.open);
  const doorless = { isSolid: (x, z, crawl, _, y) => world.isSolid(x, z, crawl, true, y) };
  const cell = (gx, gz, fromY) => {
    const wx = (gx + 0.5) * V, wz = (gz + 0.5) * V;
    if (world.town && world.treeAt(wx, wz, 0.48)) return { cost: Infinity };
    // a slanted car's corner, a thin post (a street lamp) poke out between the points a body
    // is tested at, and between two cells of the path: keep off them
    if (world.town && world.structures.near(wx, wz).some((q) => THIN.has(q.type) && Math.abs(q.x - wx) < 0.62 && Math.abs(q.z - wz) < 0.62)) return { cost: Infinity };
    const y = standOnBlock(world, wx, wz, fromY);
    const near = y === null ? null : world.solids?.tooNear(wx, wz, y, 0.45);
    if (y === null || fromY - y > SURVIVOR.MAX_DROP || (near && (near.kind === 'car' || !squeeze(world, wx, wz, y, doorless)))) return { cost: Infinity };
    if (world.rowAt?.(wx, wz, y)) return { cost: Infinity }; // a slit in the fence of story mode: no body gets through
    let cost = WALK;
    let d = lanes.get(`${gx},${gz}`);
    if (d && Math.abs(d.y - y) > STOREY) d = null;
    if (d && !d.open && !d.broken) cost += 1;
    if (gates.some((s) => Math.abs(s.x - wx) < 0.6 && Math.abs(s.z - wz) < 0.6 && world.sameFloor(s, y))) cost += 0.5;
    if (world.sim && world.structures.near(wx, wz).some((s) => s.hurts && Math.abs(s.x - wx) < 0.7 && Math.abs(s.z - wz) < 0.7)) cost += 2; // their own traps
    // the whole body has to fit; beside a wall it may lean away from it, but in a
    // gap in the wall line it may not (see cellEval: that way lies no way through)
    const b = columnInfo(world.vctx, gx, gz).b;
    // The settlers of /longsim only lean in their own gates, which are as narrow as a body:
    // round the end of a row of barricades it left them hanging on the corner. Nor does anybody in
    // Survival: the doorways between the rooms have edges as well.
    const lean = !world.town || !!inGate(world, wx, wz);
    const fits = near || bodyOpenAt(doorless, wx, wz, false, y)
      || (lean && !d && !(b && perimeterColumn(b, gx, gz)) && !doorless.isSolid(wx, wz, false, true, y)
        && [[0.25, 0], [-0.25, 0], [0, 0.25], [0, -0.25]].some(([ox, oz]) => bodyOpenAt(doorless, wx + ox, wz + oz, false, y)));
    return fits ? { cost, chew: false, crawl: false, standY: y } : { cost: Infinity };
  };
  const r = searchPath(world, cell, ent, tx, tz, 1, nodesOf(world, { kind: 'human' }, MAX_NODES), floorPlan(world, ent, tx, tz, ty, false));
  return { path: r.path, done: r.done };
}

// How far apart two places are at least, in cells: as the crow flies, but for people in story mode round
// the fence of the yard (`way`). The bunker lies under it, down there it is no hindrance.
function measure(world, way) {
  if (!way) return (ax, az, ay, bx, bz) => octile(ax, az, bx, bz);
  const mid = (g) => (g + 0.5) * V, below = (gx, gz, y) => world.underground(mid(gx), mid(gz), y);
  return (ax, az, ay, bx, bz, by) => (below(ax, az, ay) || below(bx, bz, by) ? octile(ax, az, bx, bz) : way(mid(ax), mid(az), mid(bx), mid(bz)) / V);
}

// What a search has to know about floors, or null when only the square matters: there are
// no ladders here, or none that leads to the goal (then everybody gathers below or above
// it, as they always did, instead of looking everywhere for a way that does not exist).
//   goalY   the height of the floor the goal is on
//   edges   cell -> [{ to, cost, climb }], both ways along every ladder
//   guess   lower bound in cells from a place to the goal, by way of the ladders. Without
//           it the search would flood the floor right below the goal first.
function floorPlan(world, ent, tx, tz, ty, zombie) {
  const links = ladderLinks(world);
  // up on a floor whose ladders are gone there is still the hatch to fall through
  if (!manyFloors(world) && !(ent.y !== undefined && floorsApart(world, ent, { x: tx, y: ty, z: tz }) && feetOf(world, ent) > (ty ?? blockGroundY(world.vctx, tx, tz)))) return null;
  const level = blockGroundY(world.vctx, tx, tz);
  const goalY = ty === undefined ? level : blockSupportY(world.vctx, tx, tz, ty + 0.3);
  const startY = feetOf(world, ent);
  const speed = zombie ? LADDER.ZOMBIE_SPEED : LADDER.CLIMB_SPEED;
  const tgx = Math.floor(tx / V), tgz = Math.floor(tz / V), busy = queues(world, ent);

  const ends = [];
  for (const l of links) {
    const climb = ((l.y1 - l.y0) / speed) * (1 + (busy.get(l.id) || 0));
    const a = { gx: Math.floor(l.x / V), gz: Math.floor(l.z / V), y: l.y0, link: l, cost: climb, cells: l.feet };
    const b = { ...a, y: l.y1, cells: l.landings, cost: zombie ? WALK : climb }; // the dead just fall down the hatch
    a.other = b; b.other = a;
    ends.push(a, b);
  }
  // open hatches are a way down for the dead, with or without a ladder in them
  if (zombie) {
    for (const b of Object.values(world.buildings)) {
      const rows = floorRows(b);
      b.vox.levels.forEach((l, i) => l.hatches.forEach((h) => {
        const at = { gx: (h.hx0 + h.hx1) >> 1, gz: (h.hz0 + h.hz1) >> 1, cost: Infinity, cells: [] };
        const a = { ...at, y: (b.vox.baseVy + rows[i] + 1) * V }, t = { ...at, cost: WALK, y: (b.vox.baseVy + l.k + 1) * V };
        a.other = t; t.other = a;
        ends.push(a, t);
      }));
    }
  }
  for (const s of stairways(world)) {
    const cost = (s.length / V) * WALK, end = (x, z, y) => ({ gx: Math.floor(x / V), gz: Math.floor(z / V), y, cost, cells: [] });
    const a = end(s.x0, s.z0, s.y0), b = end(s.x1, s.z1, s.y1);
    a.other = b; b.other = a;
    ends.push(a, b);
  }
  // ends that stand on the ground: where a way in from outside begins, whatever the slope
  for (const e of ends) e.low = Math.abs(e.y - blockGroundY(world.vctx, (e.gx + 0.5) * V, (e.gz + 0.5) * V)) < STOREY;
  const yard = !zombie && world.story?.yard(), way = yard ? yardWay(yard, octile) : undefined, apart = measure(world, way);
  const flat = (a, b) => apart(a.gx, a.gz, a.y, b.gx, b.gz, b.y) * WALK;
  const goal = { gx: tgx, gz: tgz, y: goalY };
  for (const e of ends) e.left = Math.abs(e.y - goalY) < STOREY ? flat(e, goal) : Infinity;
  for (let again = true; again;) {
    again = false;
    for (const e of ends) {
      let left = e.cost + e.other.left;
      for (const o of ends) if (Math.abs(o.y - e.y) < STOREY) left = Math.min(left, flat(e, o) + o.left);
      if (left < e.left - 1e-6) { e.left = left; again = true; }
    }
  }
  const upstairs = Math.abs(goalY - level) > STOREY;
  if (upstairs && Math.abs(goalY - startY) > STOREY && !ends.some((e) => e.left < Infinity && Math.abs(e.y - goalY) > STOREY)) return null;

  const edges = new Map();
  for (const e of ends) {
    for (const from of e.cells) {
      const out = [];
      for (const to of e.other.cells) out.push({ to, cost: ((e.link.y1 - e.link.y0) / speed) * (1 + (busy.get(e.link.id) || 0)) + (from.d + to.d) / 2, climb: e.link.id });
      const k = nodeKey(from.gx, from.gz, from.y);
      edges.set(k, [...(edges.get(k) || []), ...out]);
    }
  }
  const level0 = Math.abs(startY - blockGroundY(world.vctx, ent.x, ent.z)) < STOREY; // setting out from the ground
  const rooms = planGuess(world, { x: ent.x, y: startY, z: ent.z }, { x: tx, y: goalY, z: tz }, way);
  const guess = (gx, gz, y) => {
    const direct = apart(gx, gz, y, tgx, tgz, goalY), known = rooms?.(gx, gz, y);
    if (known != null) return Math.max(direct, known);
    // on the slope outside one is far below the goal and still on its floor
    if (!upstairs && level0 && y < goalY + STOREY) return direct;
    if (Math.abs(y - goalY) < STOREY) return direct;
    let best = Infinity;
    for (const e of ends) if (Math.abs(e.y - y) < STOREY) best = Math.min(best, apart(gx, gz, y, e.gx, e.gz, e.y) + e.left / WALK);
    if (best === Infinity) for (const e of ends) if (e.low || Math.abs(e.y - y) < 4) best = Math.min(best, apart(gx, gz, y, e.gx, e.gz, e.y) + e.left / WALK);
    return best === Infinity ? direct : Math.max(direct, best);
  };
  return { goalY, edges, guess };
}

// One place to stand: the column and the voxel row under the feet, as one number.
const nodeKey = (gx, gz, y) => ((gx + 8192) * 16384 + (gz + 8192)) * 256 + (Math.round(y / V) + 64);

const GREEDY_WEIGHT = 4; // heuristic inflation of the goal-directed retry
const RETRY_NODES = 2000; // its (smaller) expansion budget
const STORM = { LOOK: 900, WEIGHT: 20, NODES: 2000, CD: 4 }; // findPath, story mode
const SEARCH_COOLDOWN = 1.5; // s an entity waits after a budget-tripping search

// One A* run with heuristic weight `weight`. Returns { path, done (goal
// reached), progress (start.h - best.h, cells), exhausted (budget tripped) }.
// `evalCell(gx, gz, fromY)` prices a cell: zombies chew, humans do not. `floors`: floorPlan.
function searchPath(world, evalCell, ent, tx, tz, weight, maxNodes, floors) {
  const sx = Math.floor(ent.x / V), sz = Math.floor(ent.z / V);
  const tgx = Math.floor(tx / V), tgz = Math.floor(tz / V);
  const startY = feetOf(world, ent);

  const open = new Heap();
  const nodes = new Map(); // nodeKey -> node
  const guess = floors ? floors.guess : (gx, gz) => octile(gx, gz, tgx, tgz);
  const evals = new Map(); // per-search cell cost cache
  const evalAt = (gx, gz, fromY) => {
    const k = nodeKey(gx, gz, fromY);
    let e = evals.get(k);
    if (!e) { e = evalCell(gx, gz, fromY); evals.set(k, e); }
    return e;
  };

  const h0 = guess(sx, sz, startY);
  const start = { gx: sx, gz: sz, g: 0, f: h0 * WALK * weight, h: h0, y: startY, parent: null, chew: false, closed: false };
  nodes.set(nodeKey(sx, sz, startY), start);
  open.push(start);
  let expansions = 0;
  let exhausted = false;
  let best = start; // closest approach so far (for partial paths)

  while (open.size) {
    const cur = open.pop();
    if (cur.closed) continue;
    cur.closed = true;
    if (cur.h < best.h) best = cur;
    if (cur.gx === tgx && cur.gz === tgz && (!floors || Math.abs(cur.y - floors.goalY) < STOREY)) {
      pathStats.expansions += expansions;
      return { path: reconstruct(cur), done: true, progress: h0 - cur.h };
    }
    if (++expansions > maxNodes) { exhausted = true; break; }
    for (const [dx, dz] of DIRS) {
      const ngx = cur.gx + dx, ngz = cur.gz + dz;
      const ev = evalAt(ngx, ngz, cur.y);
      if (ev.cost === Infinity) continue;
      const key = nodeKey(ngx, ngz, ev.standY);
      const existing = nodes.get(key);
      if (existing && existing.closed) continue;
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
      node.climb = null;
      node.parent = cur;
      node.h = guess(ngx, ngz, node.y);
      node.f = g + node.h * WALK * weight;
      if (!existing) nodes.set(key, node);
      open.push(node); // possibly a duplicate entry; closed check on pop handles it
    }
    for (const { to, cost, climb } of floors?.edges.get(nodeKey(cur.gx, cur.gz, cur.y)) || []) {
      const key = nodeKey(to.gx, to.gz, to.y), existing = nodes.get(key), g = cur.g + cost;
      if (existing && (existing.closed || g >= existing.g)) continue;
      const node = existing || { gx: to.gx, gz: to.gz, closed: false };
      Object.assign(node, { g, y: to.y, chew: false, crawl: false, climb, parent: cur, h: guess(to.gx, to.gz, to.y) });
      node.f = g + node.h * WALK * weight;
      if (!existing) nodes.set(key, node);
      open.push(node);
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
// Is (x, z) in the way through a gate, and how far off its middle (across the opening)?
// A gate faces (sin rot, cos rot); it may be on any side of a yard (/longsim: town.js yardOf).
export function inGate(world, x, z, deep = 1.2, wide = 0.6) {
  for (const g of world.structures?.gates || []) {
    const dx = x - g.x, dz = z - g.z;
    if (Math.abs(dx) > 1.5 || Math.abs(dz) > 1.5) continue;
    const vx = Math.sin(g.rot || 0), vz = Math.cos(g.rot || 0), across = dx * -vz + dz * vx, depth = dx * vx + dz * vz;
    if (Math.abs(across) < wide && Math.abs(depth) < deep) return { g, across, al: { x: -vz, z: vx } };
  }
  return null;
}

// Would `ent`, walking straight at (x, z) and sliding along what is in the way, get there?
function slidesTo(world, ent, x, z) {
  const e = { x: ent.x, y: ent.y, z: ent.z, crawl: ent.crawl };
  for (let i = Math.ceil(Math.hypot(x - e.x, z - e.z) / 0.1) + 6; i > 0; i--) {
    const px = e.x, pz = e.z, k = 0.1 / Math.hypot(x - px, z - pz); // 10 cm at a time, in water too
    if (k > 1) return true;
    tryMove(world, e, px + (x - px) * k, pz + (z - pz) * k);
    if (e.x === px && e.z === pz) return false;
  }
  return dist2(e.x, e.z, x, z) < 0.1 * 0.1;
}

// Of the places beside a waypoint the first that `ent` gets to: at the end of a wall the first that
// takes a body lies past the corner, and whoever walks at that hangs on the wall for good (#17).
export function waypointAim(world, wp, ent) {
  if (wp.ax === undefined) {
    wp.ax = wp.x;
    wp.az = wp.z;
    // through a gate: down the middle of it, the opening is hardly wider than a body
    const gate = !wp.chew && inGate(world, wp.x, wp.z);
    if (gate) { wp.ax = wp.x - gate.al.x * gate.across; wp.az = wp.z - gate.al.z * gate.across; return wp; }
    if (!wp.chew && !bodyOpenAt(world, wp.x, wp.z, wp.crawl, wp.y)) {
      const fit = NUDGE.map(([ox, oz]) => [wp.x + ox, wp.z + oz]).filter(([x, z]) => bodyOpenAt(world, x, z, wp.crawl, wp.y));
      const to = fit.find(([x, z]) => slidesTo(world, ent, x, z)) || fit[0];
      if (to) [wp.ax, wp.az] = to;
    }
  }
  return wp;
}

// Take the ladder if it is next on the path. Returns what mount() said, or null when there
// is nothing to climb yet. Getting on takes the waypoints up to the other floor off the path.
export function climbNext(world, ent, path) {
  const i = path[0]?.climb ? 0 : path[1]?.climb ? 1 : -1;
  if (i < 0) return null;
  const r = mount(world, ent, path[i]);
  if (r === 'on') path.splice(0, i + 1);
  return r === 'far' && i === 1 ? null : r;
}

// Advance along the cached path. Returns false when there is none (caller
// falls back to straight steering). Sets the zombie's crawl mode from the
// current waypoint: it drops to the ground for CRAWL cells (low profile, slow)
// and stands back up on the next standing waypoint.
export function followPath(world, z, dt, pace = 0) {
  const path = z.path;
  if (!path || !path.length) return false;
  const ladder = climbNext(world, z, path);
  if (ladder === 'on' || ladder === 'wait') { z._aimRaw = null; return true; }
  if (ladder === 'gone') { z.path = null; return false; }
  if (ladder === 'far') { // shoved away from its foot
    const s = world.structures.get(path[0].climb);
    z._aimRaw = { x: s.x, z: s.z };
    moveToward(world, z, s.x, s.z, paceOf(z), dt);
    return true;
  }
  while (path.length) {
    const wp = waypointAim(world, path[0], z);
    if (Math.abs((z.y ?? 0) - wp.y) > STOREY && !wp.chew) break; // still to fall onto: through a hatch, off an edge
    if (dist2(z.x, z.z, wp.ax, wp.az) < WAYPOINT_RADIUS2) { path.shift(); continue; }
    // crowd shove can push a body PAST its waypoint — turning back into a
    // doorway to touch it exactly re-wedges the frame; skip ahead instead
    if (path.length >= 2 && !wp.chew && !path[1].climb &&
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
  moveToward(world, z, aim.x, aim.z, pace || paceOf(z), dt);
  return true;
}

// Enter/leave crawl mode. Leaving is gated on the STANDING body actually
// fitting at the current spot — a zombie whose next waypoint is upright but
// whose torso is still inside a crawl hole must keep crawling until it has
// fully cleared the low section, or it wedges under the lintel.
export function setCrawl(world, z, want) {
  z.crawl = want || (!!z.crawl && !bodyOpenAt(world, z.x, z.z, false, rowsOf(world, z)));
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
  if (z.wedge) {
    if ((z.wedge.left -= dt) > 0) { moveToward(world, z, z.wedge.x, z.wedge.z, paceOf(z), dt); return; }
    z.wedge = null; z.path = null; z.stuckTime = 0;
  }
  if (z.searchCd > 0) z.searchCd -= dt;
  let wantRepath = false;
  if (z.path) {
    z.pathAge = (z.pathAge || 0) + dt;
    const t = z.pathTarget;
    if (z.pathAge > REPATH_AGE || !t || dist2(target.x, target.z, t.x, t.z) > RETARGET_DIST2
      || Math.abs((target.y ?? 0) - (t.y ?? 0)) > STOREY) {
      wantRepath = true; // refresh, but keep following the old path meanwhile
    }
  }

  // below or above the prey: straight at it leads nowhere, so plan before getting stuck
  // That only goes once it is in the same building. From outside the way in comes first, and
  // planning the stairs along with it, for a whole wave, over and over, cost five times as much.
  const cellB = (e) => buildingAtCell(world.vctx, Math.floor(e.x / V), Math.floor(e.z / V));
  const other = manyFloors(world) && floorsApart(world, z, target);
  const outside = other && cellB(target) !== cellB(z) && !cellB(z)?.vox.levels.length;
  const apart = other && !outside;
  if (apart && (!z.path || z.pathOutside)) wantRepath = true;

  const px = z.x, pz = z.z;
  if (!followPath(world, z, dt)) {
    setCrawl(world, z, false); // upright unless still squeezed in a hole
    z._aimRaw = { x: target.x, z: target.z };
    const aim = styledAim(world, z, target.x, target.z, target, world.time);
    moveToward(world, z, aim.x, aim.z, paceOf(z), dt);
  }

  if (z.climb || z.waitsFor) { z.stuckTime = 0; return; } // on a ladder, or next in line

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

  // in the crowd at the foot of a ladder: another search would only find the same one
  const ladder = stuck && z.path?.slice(0, 12).find((p) => p.climb), foot = ladder && world.structures.get(ladder.climb);
  if (foot && !wantRepath && dist2(z.x, z.z, foot.x, foot.z) < QUEUE2) { z.stuckTime = 0; return; }

  // Run into the corner of a car or container that stands askew, or a trunk: so close to it every way looks shut, or
  // leads through it. A step to where there is room, and then a new way from there.
  if (stuck && z.stuckTime > 0.8 && world.town && !world.sim && !z.path?.[0]?.chew && !z.crawl && (world.solidAt(z.x, z.z, 0.9, z.y) || world.treeAt(z.x, z.z, 0.9))) {
    let best = null, bs = -Infinity;
    const rows = rowsOf(world, z);
    for (const [dx, dz] of DIRS) {
      const l = Math.hypot(dx, dz), x = z.x + (dx / l) * 0.8, y = z.z + (dz / l) * 0.8;
      if (!bodyOpenAt(world, z.x + (dx / l) * 0.2, z.z + (dz / l) * 0.2, false, rows) || !bodyOpenAt(world, x, y, false, rows)) continue;
      const s = (world.solidAt(x, y, 0.45, z.y) || world.treeAt(x, y, 0.48) ? -2 : 0) + (dx * gx + dz * gz) / l + Math.random() * 0.5;
      if (s > bs) { bs = s; best = { x, z: y, left: 0.4 }; }
    }
    if (best) { z.wedge = best; return; }
  }

  // jammed on our own path (waypoint newly blocked / crowd shove): re-route
  if (stuck && z.path && !z.path[0]?.chew && z.stuckTime > 0.3) wantRepath = true;

  if ((wantRepath || !z.path) && world.pathBudget > 0 && !(z.searchCd > 0)) {
    world.pathBudget--;
    const path = findPath(world, z, target.x, target.z, outside ? undefined : target.y);
    if (!path && apart) z.searchCd = 1; // no way there from here
    if (path) {
      z.path = path;
      z.pathTarget = { x: target.x, y: target.y, z: target.z };
      z.pathAge = 0;
      z.pathOutside = outside;
      if (stuck) return; // start following next tick
    }
  }
  if (!stuck) return; // still moving (path refresh only) — no need to chew
  if (apart && !z.path && dist2(z.x, z.z, target.x, target.z) < 1.5 * 1.5) return; // right below it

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
