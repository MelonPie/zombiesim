// Climbing onto things with the hands (#47): players only, on Space, onto what is too high for a jump. The
// server runs it as a short move of its own, up along the edge and then over it, and asks at every step whether
// the thing is still there and the way still free. Its state is h.mantle (h.climb is the ladder of the AI):
//   { edge, to, from: { x, y, z }, yaw, low, box, high, t, time, at }
// `low`: up there only somebody crouching fits. `box`: the id of the solid box, null for a wall or a raised bed.
// `high`: the height at which it goes over. `at`: where the last tick left the body.

import { PLAYER, MANTLE, WATER } from '../shared/constants.js';
import { V, columnBlocked, rowsY } from '../shared/voxel.js';
import { solidHit, boxTop } from '../shared/solids.js';
import { PANE_GAP, paneStops, intactOn } from '../shared/glass.js';
import { shut } from './headroom.js';
import { depthAt } from './swim.js';

const FIT = 0.05;                // m of air under the feet when asking for room
const INWARD = [0.35, 0.25, 0.2]; // m from the edge to where one stands afterwards
const AHEAD = 0.2;               // m in front of the body that have to be free as well
const LEDGE = 0.6;               // m behind the edge a pane is looked for, to stand in front of it
const RIM = 0.1;                 // m below the highest part the edge may be
const EDGES = 5;                 // halvings to find the rim between two looks

export const mantleTime = (rise) => {
  const [low, high] = MANTLE.TIME, f = Math.min(1, Math.max(0, (rise - MANTLE.LOW) / (MANTLE.MAX - MANTLE.LOW)));
  return low + (high - low) * f;
};

// What there is to climb at (x, z) for the body `h`: { top, box, bed }. Null: nothing in the way. False:
// something nobody climbs.
function thingAt(world, h, x, z, under) {
  const { y } = h;
  const box = world.solids.within(x, z, y + FIT, y + MANTLE.MAX);
  if (box) {
    const top = boxTop(box, x, z);
    if (box.id === under && top - y < MANTLE.MIN) return null; // walking about on a car
    return (box.kind === 'car' || box.h <= MANTLE.BOX) && { top, box: box.id };
  }
  const bed = world.bedAt(x, z);
  if (bed && bed.top > y + FIT) return { top: bed.top, box: null, bed: bed.s.id };
  if (columnBlocked(world.vctx, x, z, rowsY(world.vctx, h.x, y, h.z) + PLAYER.STEP, y + PLAYER.HEIGHT)) return { top: world.supportHeight(x, z, y + MANTLE.MAX), box: null };
  return world.solidSpan(x, z, y + PLAYER.STEP, y + PLAYER.HEIGHT) || paneStops(world.vctx, h.x, h.z, x, z, y + FIT, y + PLAYER.HEIGHT) ? false : null;
}
// How high it is at (x, z), or null where that is not the same thing.
function topAt(world, thing, x, z, near) {
  if (thing.box !== null) { const b = world.solids.get(thing.box); return b && solidHit(b, x, z) ? boxTop(b, x, z) : null; }
  if (thing.bed) { const bed = world.bedAt(x, z); return bed?.s.id === thing.bed ? bed.top : null; }
  const top = world.supportHeight(x, z, near + FIT);
  return Math.abs(top - near) < 0.02 ? top : null;
}
// Is the air at (x, z) free between those heights, but for the box one climbs? Panes only stop who moves: paneStops.
const free = (world, x, z, from, to, box) => !shut(world, x, z, from, to) && !world.solids.within(x, z, from, to, box);
const heightOf = (h, low = false) => (h.crouch || low ? PLAYER.CROUCH_HEIGHT : PLAYER.HEIGHT);

// Up beside the thing and over to `to`, for a body that high.
function room(world, h, thing, to, high, body) {
  if (!free(world, h.x, h.z, rowsY(world.vctx, h.x, h.y, h.z) + FIT, high + body, thing.box)) return false;
  if (paneStops(world.vctx, h.x, h.z, to.x, to.z, high + FIT, high + body)) return false;
  const dx = to.x - h.x, dz = to.z - h.z, l = Math.hypot(dx, dz), n = Math.ceil((l + AHEAD) / 0.1);
  for (let i = 1; i <= n; i++) { const d = ((l + AHEAD) * i) / n / l; if (!free(world, h.x + dx * d, h.z + dz * d, high + FIT, high + body, thing.box)) return false; }
  return true;
}

// How far behind the edge one stands on the ledge in front of a whole pane, as near to it as one gets (#60).
function onLedge(world, edge, sin, cos) {
  const to = [edge.x + sin * LEDGE, edge.z + cos * LEDGE];
  const panes = [FIT, FIT + V].flatMap((up) => intactOn(world.vctx, edge.x, edge.y + up, edge.z, to[0], edge.y + up, to[1]));
  if (!panes.length) return [];
  const p = panes.reduce((a, b) => (b.t < a.t ? b : a)), m = p.t * LEDGE - (PANE_GAP + 0.005) / Math.abs(p.axis === 'x' ? cos : sin);
  return m > 0.02 ? [m] : [];
}

// The edge right in front of a player, if they can get up there.
export function findEdge(world, h) {
  const yaw = h.yaw || 0, sin = Math.sin(yaw), cos = Math.cos(yaw), under = world.solids.at(h.x, h.z, 0, h.y)?.id;
  const look = (d) => thingAt(world, h, h.x + sin * d, h.z + cos * d, under);
  let thing = null, d = 0;
  while (!thing) {
    d += 0.05;
    if (d > MANTLE.REACH + 1e-6) return null;
    thing = look(d);
    if (thing === false) return null;
  }
  let lo = d - 0.05, hi = d;
  for (let i = 0; i < EDGES; i++) { const mid = (lo + hi) / 2, t = look(mid); if (t && t.box === thing.box) { hi = mid; thing = t; } else lo = mid; }
  const edge = { x: h.x + sin * hi, y: thing.top, z: h.z + cos * hi }, rise = thing.top - h.y;
  if (rise < MANTLE.MIN || rise > MANTLE.MAX) return null;
  const spots = [...INWARD, ...onLedge(world, edge, sin, cos)].map((m) => {
    const x = edge.x + sin * m, z = edge.z + cos * m, y = topAt(world, thing, x, z, thing.top);
    if (y === null) return null;
    // the skin of a car is not flat: over its highest part, and the hands go where that begins
    const skin = [{ ...edge }];
    for (let s = 0.02; s < m; s += 0.02) { const px = edge.x + sin * s, pz = edge.z + cos * s; skin.push({ x: px, y: topAt(world, thing, px, pz, thing.top) ?? 0, z: pz }); }
    const high = Math.max(y, ...skin.map((p) => p.y));
    return high - h.y <= MANTLE.MAX && { to: { x, y, z }, high, edge: skin.find((p) => p.y >= high - RIM) || edge };
  }).filter(Boolean);
  for (const low of [false, true]) for (const { to, high, edge: rim } of spots) {
    if (room(world, h, thing, to, high, low ? PLAYER.CROUCH_HEIGHT : PLAYER.HEIGHT)) return { edge: rim, to, yaw, low, box: thing.box, bed: thing.bed, high };
  }
  return null;
}

// Space: true if a climb begins, otherwise it is a jump.
export function startMantle(world, h) {
  if (!h.controller || !h.grounded || h.swim || h.seat || h.dead || h.spectator || h.hp <= 0) return false;
  if (world.ladderAt(h.x, h.z, h.y) || depthAt(world, h.x, h.y, h.z) > WATER.HIPS) return false;
  const found = findEdge(world, h);
  if (!found) return false;
  const at = { x: h.x, y: h.y, z: h.z };
  h.mantle = { ...found, from: at, at, t: 0, time: mantleTime(found.high - h.y) };
  h.reload = null; // both hands
  world.handleSearchStop(h); world.handleHoldStop(h);
  if (found.low) { h.crouch = true; h.sprint = false; }
  return true;
}

// Where the body is at the share k of the way.
function placeAt({ from, to, high }, k) {
  if (k >= 1) return { ...to };
  if (k <= MANTLE.UP) return { x: from.x, y: from.y + ((high - from.y) * k) / MANTLE.UP, z: from.z };
  const f = (k - MANTLE.UP) / (1 - MANTLE.UP);
  return { x: from.x + (to.x - from.x) * f, y: high, z: from.z + (to.z - from.z) * f };
}

// One tick of it. False: it is off, and the body falls from where it is.
export function tickMantle(world, h, dt) {
  const m = h.mantle;
  h.jump = false;
  m.t += dt;
  const next = placeAt(m, m.t / m.time + 1e-6), top = topAt(world, m, m.to.x, m.to.z, m.to.y);
  if (Math.hypot(h.x - m.at.x, h.y - m.at.y, h.z - m.at.z) > 0.3 || top === null || Math.abs(top - m.to.y) > 0.02
    || paneStops(world.vctx, h.x, h.z, next.x, next.z, next.y + FIT, next.y + heightOf(h, m.low))
    || !free(world, next.x, next.z, rowsY(world.vctx, next.x, next.y, next.z) + FIT, next.y + heightOf(h, m.low), m.box)) {
    h.mantle = null;
    h.vy = 0; h.grounded = h.leapt = false;
    return false;
  }
  Object.assign(h, next, { vy: 0, grounded: true, leapt: false });
  m.at = next;
  if (m.t >= m.time - 1e-6) h.mantle = null;
  return true;
}

// For the clients: where the edge is, which way one faces it, and how far along one is.
export const netMantle = ({ mantle: m }) => [+m.edge.x.toFixed(2), +m.edge.y.toFixed(2), +m.edge.z.toFixed(2), +m.yaw.toFixed(2), +Math.min(1, m.t / m.time).toFixed(2)];
