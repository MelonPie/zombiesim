// Getting from one floor to another: where the ladders of a world lead, and the climbing
// itself for everybody who is not a player (those climb with their own keys, World._climbLadder).
//
// A link joins the cells one can stand on around a ladder's foot with those around its upper
// end. The pathfinder uses both directions; a waypoint that carries `climb` (the ladder's id)
// is the first one on the other floor.

import { LADDER, PLAYER } from '../shared/constants.js';
import { V, groundSupportY, supportY, blockSupportY, blockGroundY, rowsY, solidVoxel, buildingAtCell } from '../shared/voxel.js';
import { bodyOpenAt, dist2 } from './combat.js';

export const STOREY = 1.5; // m: less of a difference than this is the same floor
// Floors that are no voxels, such as a lift (World.platforms: { x0, x1, z0, z1, y }): the highest
// one at (x,z) that is not above maxY.
export function platformY(world, x, z, maxY) {
  let y = -Infinity;
  for (const p of world.platforms || []) if (p.y <= maxY + 1e-3 && p.y > y && x >= p.x0 && x < p.x1 && z >= p.z0 && z < p.z1) y = p.y;
  return y;
}
// What one stands on at (x,z), no higher than maxY.
export const supportOf = (world, x, z, maxY) => Math.max(supportY(world.vctx, x, z, maxY), platformY(world, x, z, maxY));
// The same by blocks, for the path search.
export const blockSupportOf = (world, x, z, maxY) => Math.max(blockSupportY(world.vctx, x, z, maxY), platformY(world, x, z, maxY));

const AROUND = 1.6; // m from the ladder's column to the cells one steps off onto
const HANG = 0.3; // m in front of the rungs
const DRIFT = 2; // m/s from the rungs to solid floor and back
const speedOf = (e) => (e.kind === 'zombie' ? LADDER.ZOMBIE_SPEED : LADDER.CLIMB_SPEED);

// Cells around (x,z) where a body can stand at height y, nearest first. Heights of blocks, as in all of the search.
function standing(world, s, y) {
  const out = [], g = Math.ceil(AROUND / V), cx = Math.floor(s.x / V), cz = Math.floor(s.z / V);
  for (let gx = cx - g; gx <= cx + g; gx++) {
    for (let gz = cz - g; gz <= cz + g; gz++) {
      const x = (gx + 0.5) * V, z = (gz + 0.5) * V, d = Math.hypot(x - s.x, z - s.z);
      if (d > AROUND) continue;
      const at = blockSupportY(world.vctx, x, z, y + 0.3);
      if (Math.abs(at - y) > 0.3 || !bodyOpenAt(world, x, z, false, at)) continue;
      // nothing in between: the ladder hangs on a wall, and the cells behind that are near too
      let clear = true;
      for (let t = 0.1; t < 1 && clear; t += 0.1) clear = !world.isSolid(s.x + (x - s.x) * t, s.z + (z - s.z) * t, false, false, at);
      if (!clear) continue;
      out.push({ gx, gz, y: at, d });
    }
  }
  return out.sort((a, b) => a.d - b.d);
}

// Every ladder that leads somewhere: { id, x, z, y0, y1, feet, landings }.
export function ladderLinks(world) {
  const stamp = `${world.structures.version || 0}:${world.destroyed.size}`;
  if (world._links?.stamp === stamp) return world._links.list;
  const list = [];
  for (const s of world.structures.values()) {
    if (s.type !== 'ladder' || s.shut) continue; // (a lid over it)
    const y0 = world.baseOf(s), y1 = y0 + (s.h || 3.5) - LADDER.TOP_MARGIN;
    const feet = standing(world, s, rowsY(world.vctx, s.x, y0, s.z)), landings = standing(world, s, y1);
    if (feet.length && landings.length) list.push({ id: s.id, x: s.x, z: s.z, y0, y1, feet, landings });
  }
  world._links = { stamp, list };
  return list;
}

// Stairs need no climbing, the search walks them like any floor. It only has to know where they
// begin and end to look in the right direction: { x0,z0,y0 } at the foot, { x1,z1,y1 } on top.
export function stairways(world) {
  return world._stairs ||= Object.values(world.buildings).flatMap((b) => (b.vox.stairs || []).map((s) => {
    const mx = ((s.gx0 + s.gx1 + 1) / 2) * V, mz = ((s.gz0 + s.gz1 + 1) / 2) * V, out = 0.75;
    const [dx, dz] = { e: [1, 0], w: [-1, 0], s: [0, 1], n: [0, -1] }[s.up];
    const half = ((dx ? s.gx1 - s.gx0 + 1 : s.gz1 - s.gz0 + 1) * V) / 2 + out;
    const y = (k) => (b.vox.baseVy + k + 1) * V;
    return { x0: mx - dx * half, z0: mz - dz * half, y0: y(s.k0), x1: mx + dx * half, z1: mz + dz * half, y1: y(s.k1), length: half * 2 };
  }));
}

// Is there any way from one floor to another in this world?
export const manyFloors = (world) => stairways(world).length > 0 || ladderLinks(world).length > 0;

// How many are climbing or waiting at each ladder, without `self`.
export function queues(world, self) {
  const out = new Map();
  for (const m of [world.zombies, world.humans]) {
    for (const e of m.values()) {
      const id = e !== self && !e.dead && (e.climb?.id || e.waitsFor);
      if (id) out.set(id, (out.get(id) || 0) + 1);
    }
  }
  return out;
}

const ground = (world, e) => groundSupportY(world.vctx, e.x, e.z);

// Is `t` on another floor than `e`? Slopes do not count: for both of them standing on the
// ground, however far apart in height, the answer is no. A target without `y` is on the ground.
export function floorsApart(world, e, t) {
  const ty = t.y ?? ground(world, t), ey = e.y ?? ground(world, e);
  if (Math.abs(ty - ey) < STOREY) return false;
  return Math.abs(ty - ground(world, t)) > STOREY || Math.abs(ey - ground(world, e)) > STOREY;
}

// Start up (or down) the ladder of waypoint `wp`: 'on', 'wait' while another one is on it,
// 'far' when it is not within reach, 'gone' when there is no such ladder any more.
// Players hanging on it are no obstacle, or one of them could keep a whole horde out.
export function mount(world, e, wp) {
  const s = world.structures.get(wp.climb);
  e.waitsFor = null;
  if (!s) return 'gone';
  const base = world.baseOf(s), top = base + (s.h || 3.5) - LADDER.TOP_MARGIN, up = wp.y > (base + top) / 2;
  if (dist2(e.x, e.z, s.x, s.z) > (AROUND + 0.3) ** 2 || Math.abs((e.y ?? 0) - (up ? base : top)) > 0.8) return 'far';
  for (const m of [world.zombies, world.humans]) {
    for (const o of m.values()) if (o !== e && !o.dead && o.climb?.id === s.id) { e.waitsFor = s.id; return 'wait'; }
  }
  e.climb = { id: s.id, y: wp.y, x: wp.x, z: wp.z, stage: 'on' };
  e.crawl = false;
  return 'on';
}

// One step of a climb. Straight from the floor to the rungs, along them, and off onto the
// cell the link named, which is known to take a body. True while it goes on.
export function tickClimb(world, e, dt) {
  const c = e.climb, s = c && world.structures.get(c.id);
  if (!s) { e.climb = null; return false; } // the ladder is gone: groundEntity lets them fall
  const rot = s.rot || 0, hx = s.x + Math.sin(rot) * HANG, hz = s.z + Math.cos(rot) * HANG;
  const slide = (x, z) => {
    const dx = x - e.x, dz = z - e.z, d = Math.hypot(dx, dz), k = Math.min(1, (DRIFT * dt) / (d || 1));
    e.x += dx * k; e.z += dz * k;
    return d * (1 - k) < 0.05;
  };
  if (c.stage === 'on') { e.yaw = Math.atan2(s.x - e.x, s.z - e.z); if (slide(hx, hz)) c.stage = 'climb'; }
  else if (c.stage === 'climb') {
    e.yaw = rot + Math.PI; // facing the rungs
    const left = c.y - e.y, go = speedOf(e) * dt;
    if (Math.abs(left) <= go) { e.y = c.y; c.stage = 'off'; } else e.y += Math.sign(left) * go;
  } else {
    e.yaw = Math.atan2(c.x - e.x, c.z - e.z);
    if (slide(c.x, c.z)) { e.y = c.y; e.climb = null; e.climbs = (e.climbs || 0) + 1; return false; }
  }
  return true;
}

// Where a body ends up that walks onto (x,z) from height y: a step up or down, off an edge,
// or, in front of an earth bank it cannot step onto, on top of it (World.groundEntity). Null
// where there is only earth: deep below the ground, or inside the walls of a building.
export function standAt(world, x, z, y) {
  const at = supportOf(world, x, z, y + PLAYER.STEP);
  if (!world.buriedAt(x, at, z)) return at;
  if (buildingAtCell(world.vctx, Math.floor(x / V), Math.floor(z / V))) return null;
  const top = groundSupportY(world.vctx, x, z);
  return top - y > STOREY ? null : Math.max(at, top);
}
// The same from block to block, for the path search.
export function standOnBlock(world, x, z, y) {
  const at = blockSupportOf(world, x, z, y + PLAYER.STEP), gx = Math.floor(x / V), gz = Math.floor(z / V);
  if (!solidVoxel(world.vctx, gx, Math.floor((at + 0.05) / V), gz)) return at;
  if (buildingAtCell(world.vctx, gx, gz)) return null;
  const top = blockGroundY(world.vctx, x, z);
  return top - y > STOREY ? null : Math.max(at, top);
}
