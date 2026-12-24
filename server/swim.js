// In the water (#36). Everybody is slower in it, by how deep it is where they are; only players swim: too
// deep to stand they float with the eyes just above the surface, crouch takes them down, jump up again.
// It asks the water around the body (world.water), never where a lake was drawn: a pit can fill, a pond run out.

import { PLAYER, PROJECTILE, WATER } from '../shared/constants.js';
import { waterTop } from '../shared/lakes.js';
import { V, solidVoxel } from '../shared/voxel.js';

const { HIPS, FLOAT, SWIM } = WATER;
const DRAG = 5;     // 1/s: how fast the water takes on its own speed what moves up or down in it
const LIFT = 0.8;   // m/s up, for who has fallen in and does nothing
const SINK = 2;     // m/s: no faster than that down through water one can stand in
const NEAR = 0.15;  // m around the height one floats at: from there it is a calm glide
const BANK = 0.8;   // m over the water: so high a rim one gets out over

// Water over the feet, in metres.
export function depthAt(world, x, y, z) {
  const top = waterTop(world.water, x, y + 0.05, z);
  return top === null ? 0 : top - y;
}
// What is left of anybody's speed that deep in it.
export const slowed = (depth) => (depth > HIPS ? WATER.DEEP : depth > WATER.KNEES ? WATER.SHALLOW : 1);
export const wade = (world, e) => (world.water?.size && e.y !== undefined ? slowed(depthAt(world, e.x, e.y, e.z)) : 1);

// Is the body stopped at (x, z) between those heights? On land earth stops nobody, one is lifted onto it
// (columnBlocked). Whoever swims would end up inside the bank.
function shut(world, x, z, from, to) {
  const gx = Math.floor(x / V), gz = Math.floor(z / V);
  for (let gy = Math.floor(from / V); gy * V < to - 1e-3; gy++) if (solidVoxel(world.vctx, gx, gy, gz)) return true;
  return world.solidSpan(x, z, from, to);
}
// The same for a step sideways, for who is in the water to the hips or jumping out of it.
export const bankStops = (world, h, x, z, feet, head) => (h.leapt ? h.outOfWater : depthAt(world, h.x, h.y, h.z) > HIPS) && shut(world, x, z, feet, head) && !shut(world, h.x, h.z, feet, head);

const roomToStand = (world, h) => !shut(world, h.x, h.z, h.y + PLAYER.CROUCH_HEIGHT, h.y + PLAYER.HEIGHT);

// The rim right ahead (where one swims, else where one looks), if it is one to get out over.
function bankAhead(world, h, top) {
  const mv = h.input || { x: 0, z: 0 }, l = Math.hypot(mv.x, mv.z), dx = l > 0.01 ? mv.x / l : Math.sin(h.yaw || 0), dz = l > 0.01 ? mv.z / l : Math.cos(h.yaw || 0);
  for (const d of [0.45, 0.8]) {
    const x = h.x + dx * d, z = h.z + dz * d, y = world.supportHeight(x, z, top + BANK);
    if (y <= h.y + PLAYER.STEP || y < top - 0.3) continue;
    if (!shut(world, x, z, y + 0.05, y + PLAYER.HEIGHT) && !shut(world, h.x, h.z, h.y + PLAYER.STEP, y + PLAYER.HEIGHT - PLAYER.STEP)) return y;
  }
  return null;
}

// Up and down in the water for a player, in place of jump and gravity. False: those hold as on land.
export function tickSwim(world, h, dt) {
  const top = waterTop(world.water, h.x, h.y + 0.05, h.z), was = h.swim;
  h.swim = false;
  if (top === null) { h.dive = false; return false; }
  if (h.leapt && h.vy > 0) return false; // on the way out
  const level = top - FLOAT, depth = top - h.y;
  if ((h.jump || h.up) && depth > HIPS && h.y > level - NEAR) {
    const rim = bankAhead(world, h, top);
    if (rim !== null) { // as high as it takes: the feet find a hold a step below the rim
      h.vy = Math.sqrt(2 * PROJECTILE.GRAVITY * (rim - PLAYER.STEP + 0.25 - h.y)) + PROJECTILE.GRAVITY * dt;
      h.jump = h.dive = h.grounded = false; h.leapt = h.outOfWater = true;
      return false;
    }
  }
  const bottom = world.supportHeight(h.x, h.z, h.y + PLAYER.STEP);
  if (bottom >= level - 0.02 || h.y > level + NEAR) { // one can stand here, or is still falling in
    if (bottom >= level - 0.02) h.dive = false;
    if (depth > HIPS && h.vy < -SINK) h.vy += (-SINK - h.vy) * Math.min(1, DRAG * dt);
    return false;
  }

  h.swim = h.grounded = true; h.leapt = h.jump = false;
  if (!was) h.dive = false;
  const down = h.down && !h.up, up = h.up && !h.down;
  if (down) h.dive = true;
  const want = up ? SWIM : down ? -SWIM : h.dive ? 0 : LIFT;
  h.vy = (h.vy || 0) + (want - (h.vy || 0)) * Math.min(1, DRAG * dt);
  let y = h.y + h.vy * dt;
  if (!down && !(h.dive && !up) && h.vy > -1 && y > level - NEAR) { y = h.y + (level - h.y) * 0.3; h.vy = 0; h.dive = false; }
  const head = h.crouch ? PLAYER.CROUCH_HEIGHT : PLAYER.HEIGHT;
  if (y > h.y && shut(world, h.x, h.z, h.y + head - 0.05, y + head)) { y = h.y; h.vy = 0; }
  // flat on the bottom, and so for as long as one stays down there
  if (y <= bottom) { y = bottom; h.vy = 0; if (down) h.crouch = true; }
  h.y = y;
  if (h.crouch && !down && (up || !h.dive) && roomToStand(world, h)) h.crouch = false;
  return true;
}
