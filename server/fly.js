// Flying, a switch of the Romero menu (#65, cheats.js): where one looks, through everything. `h.fly` holds the
// bounds one stays within; like `h.god` it sits on the body and is gone with it. While it is set the dead do not
// know of the player (World.prey), and nothing pushes, drowns or carries them.

import { PLAYER } from '../shared/constants.js';
import { V, BEDROCK_Y, groundSupportY, rowsY } from '../shared/voxel.js';
import { glassBlocks } from '../shared/glass.js';
import { shut } from './headroom.js';
import { getUp } from './seats.js';

// Five times walking, with Shift five times sprinting. HIGH: m over the ground, before the fog hides all of it.
export const FLY = { SPEED: PLAYER.WALK_SPEED * 5, FAST: PLAYER.MOVE_SPEED * 5, HIGH: 60, LOW: BEDROCK_Y + 1, MARGIN: 60 };

const EDGE = 0.3; // m from the middle of the body to its edge, as in World._moveHoriz
const around = (x, z, r, n) => Array.from({ length: n }, (_, i) => [x + Math.sin((i * 2 * Math.PI) / n) * r, z + Math.cos((i * 2 * Math.PI) / n) * r]);

// Where the map ends. Most worlds have no edge: a bit further than the last thing in them.
function boundsOf(world) {
  if (world.layout.bounds) return world.layout.bounds;
  const b = { x0: -FLY.MARGIN, z0: -FLY.MARGIN, x1: FLY.MARGIN, z1: FLY.MARGIN };
  for (const { x, z } of [...Object.values(world.buildings).map((o) => o.pos), ...world.trees]) {
    b.x0 = Math.min(b.x0, x - FLY.MARGIN); b.x1 = Math.max(b.x1, x + FLY.MARGIN);
    b.z0 = Math.min(b.z0, z - FLY.MARGIN); b.z1 = Math.max(b.z1, z + FLY.MARGIN);
  }
  return b;
}

export function takeOff(world, h) {
  if (h.seat) getUp(world, h);
  world.handleSearchStop(h); world.handleHoldStop(h);
  Object.assign(h, { fly: boundsOf(world), mantle: null, vy: 0, grounded: false, leapt: false, dropped: false, jump: false, swim: false, dive: false, crouch: false, ladderIdle: 0 });
}

// One tick of it, in place of everything else that moves a player.
export function tickFly(world, h, dt) {
  h.jump = h.grounded = false; h.vy = 0;
  const mv = h.input || { x: 0, z: 0 }, yaw = h.yaw || 0, pitch = h.pitch || 0, sin = Math.sin(yaw), cos = Math.cos(yaw);
  // the keys come as a direction in the world: ahead goes along the line of sight, sideways stays level
  const ahead = mv.x * sin + mv.z * cos, side = mv.z * sin - mv.x * cos, flat = ahead * Math.cos(pitch);
  const dx = flat * sin - side * cos, dz = flat * cos + side * sin, dy = ahead * Math.sin(pitch) + (h.up ? 1 : 0) - (h.down ? 1 : 0);
  const l = Math.hypot(dx, dy, dz);
  if (!(l > 0.01)) return;
  const step = ((h.sprint ? FLY.FAST : FLY.SPEED) * dt) / l, b = h.fly;
  // (whoever took off out there may stay out there, but gets no further)
  h.x = Math.max(Math.min(b.x0, h.x), Math.min(Math.max(b.x1, h.x), h.x + dx * step));
  h.z = Math.max(Math.min(b.z0, h.z), Math.min(Math.max(b.z1, h.z), h.z + dz * step));
  h.y = Math.max(FLY.LOW, Math.min(groundSupportY(world.vctx, h.x, h.z) + FLY.HIGH, h.y + dy * step));
}

// Does somebody standing fit there, with their feet at y? At the edge of the body a step is no obstacle.
const middleFree = (world, x, y, z, lo = 0.05) => {
  const from = rowsY(world.vctx, x, y, z) + lo, to = y + PLAYER.HEIGHT;
  return !shut(world, x, z, from, to) && !world.solids.within(x, z, from, to);
};
export function roomAt(world, x, y, z) {
  const bed = world.bedAt(x, z);
  return middleFree(world, x, y, z) && !(bed && y < bed.top - 0.05) && !glassBlocks(world.vctx, x, z, false, y)
    && around(x, z, EDGE, 8).every(([px, pz]) => middleFree(world, px, y, pz, PLAYER.STEP));
}

// The nearest floor with room to stand on, in any direction. Close by first: looking further costs more.
function nearestFloor(world, { x, y, z }) {
  for (const reach of [2, 6, 16, 80]) {
    let best = null, least = reach;
    for (let r = 0; r <= Math.min(reach, 8); r += 0.5) for (const [px, pz] of r ? around(x, z, r, r < 2 ? 8 : 16) : [[x, z]]) {
      for (let to = y + reach; to > y - reach && to > BEDROCK_Y;) {
        const at = world.supportHeight(px, pz, to), d = Math.hypot(r, at - y);
        if (d < least && roomAt(world, px, at, pz)) { least = d; best = { x: px, y: at, z: pz }; }
        to = Math.min(at, to) - V;
      }
    }
    if (best) return best;
  }
  return { x, y: groundSupportY(world.vctx, x, z), z };
}

// Out of whatever the body is in. Only its edge in a wall, high up: beside it, and it goes on falling.
export function setFree(world, h) {
  if (roomAt(world, h.x, h.y, h.z)) return;
  if (middleFree(world, h.x, h.y, h.z)) {
    for (const r of [0.1, 0.2, 0.3, 0.4]) for (const [x, z] of around(h.x, h.z, r, 8)) if (roomAt(world, x, h.y, z)) { h.x = x; h.z = z; return; }
  }
  Object.assign(h, nearestFloor(world, h), { vy: 0, grounded: true });
}

// Switched off. In the air one falls (`dropped` until they land: applyControlledInput looks once more whether there
// is room, a tree carries nobody). `down`: at once to the floor below, for a body whose player leaves.
export function stopFlying(world, h, down = false) {
  Object.assign(h, { fly: null, vy: 0, grounded: false, leapt: false, dropped: !down });
  if (down) h.y = world.supportHeight(h.x, h.z, h.y);
  setFree(world, h);
}
