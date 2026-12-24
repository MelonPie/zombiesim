// Sitting down (#32): benches, sofas, pews, bus stops (shared/seats.js). Whoever sits holds a place in a
// piece of furniture, `h.seat`, and is inside its square for that long: nothing moves or pushes them.
// Beds (#27) are seats with `lie`. Taking a place and getting up know nothing of sitting: `take` wants the
// structure, the number of the place and where it is, `getUp` puts the body on free floor beside it.

import { PLAYER, structHalf } from '../shared/constants.js';
import { seatOf, placesOf } from '../shared/seats.js';
import { BED_SIZE } from '../shared/solids.js';
import { V, columnBlocked } from '../shared/voxel.js';
import { dist2, bodyOpenAt } from './combat.js';

const REACH = (PLAYER.INTERACT_RANGE * 1.2) ** 2;
const FRONT = 1; // m ahead of the place: where one would like to stand up
const LET_GO = 1; // s a key that was down already may stay down

// Everybody who sits. In the arena a player who leaves takes their body along.
function* sitting(world) { for (const h of world.sitters || []) if (world.humans.get(h.id) === h) yield h; else world.sitters.delete(h); }
const holder = (world, id, n) => { for (const h of sitting(world)) if (h.seat.id === id && h.seat.n === n) return h; return null; };
const wrap = (a) => a - Math.PI * 2 * Math.round(a / (Math.PI * 2));

export const taken = (world, id, n) => !!holder(world, id, n);
export const inBed = (world, h) => !!h.seat && !!seatOf(h.seat.s)?.lie;
// Does something else stand where the body would be? (The box of the bed itself does not count here, but
// for whoever wants to stand it does.)
function covered(world, s, p, y) {
  if (columnBlocked(world.vctx, p.x, p.z, y + 0.6, y + 1.4) || world.solids.at(p.x, p.z, 0, y, null, `bed:${s.id}`)) return true;
  return world.structures.near(p.x, p.z).some((o) => o !== s && Math.abs(o.x - p.x) <= structHalf(o.type) && Math.abs(o.z - p.z) <= structHalf(o.type) && world.sameFloor(o, y) && world.blocks(o));
}

// Does a body standing at `c` get away from there, or is it a pocket between two cupboards?
function leads(world, c, y) {
  const N = 6, G = 0.25, seen = new Set(['0,0']), q = [[0, 0]];
  while (q.length) {
    const [i, k] = q.pop();
    if (Math.abs(i) === N || Math.abs(k) === N) return true;
    for (const [a, b] of [[i + 1, k], [i - 1, k], [i, k + 1], [i, k - 1]]) if (!seen.has(`${a},${b}`)) { seen.add(`${a},${b}`); if (fits(world, { x: c.x + a * G, z: c.z + b * G }, y)) q.push([a, b]); }
  }
  return false;
}
const fits = (world, c, y) => bodyOpenAt(world, c.x, c.z, false, y) && !world.solids.at(c.x, c.z, 0.35, y);

// Free floor to stand on beside the furniture, rather in front of it: { x, y, z } or null. Looked for all
// round and not by the cells of the path search (as besideOf does): the way between two rows of pews is narrower.
// Out of a bed over a long side, where that is free, and rather the one towards `from`.
function floorBeside(world, s, p, y, from) {
  const fx = p.x + Math.sin(p.yaw) * FRONT, fz = p.z + Math.cos(p.yaw) * FRONT, list = [{ x: fx, z: fz }];
  for (const r of [0.85, 1, 1.2, 1.45]) for (let a = 0; a < 16; a++) list.push({ x: s.x + Math.sin(a * Math.PI / 8) * r, z: s.z + Math.cos(a * Math.PI / 8) * r });
  const lie = seatOf(s)?.lie, along = (c) => Math.abs((c.x - s.x) * Math.sin(p.yaw) + (c.z - s.z) * Math.cos(p.yaw));
  const far = lie ? (c) => Math.hypot(c.x - from.x, c.z - from.z) + (along(c) < BED_SIZE[1] / 2 ? 0 : 10) : (c) => Math.hypot(c.x - fx, c.z - fz);
  for (const c of list.sort((a, b) => far(a) - far(b))) {
    const at = world.supportHeight(c.x, c.z, y + 1);
    if (y - at < 1.2 && fits(world, c, y) && !world.solidSpan(c.x, c.z, at + 0.05, at + PLAYER.HEIGHT) && !world.losBlocked(p.x, y + 0.6, p.z, c.x, y + 0.6, c.z) && leads(world, c, y)) return { ...c, y: at };
  }
  return null;
}

// Give `h` place `n` of `s`, which is at `p` ({ x, z, yaw }). False when it is taken, blocked, or leaves no way out.
export function take(world, h, s, n, p) {
  const y = world.baseOf(s);
  if (holder(world, s.id, n) || covered(world, s, p, y)) return false;
  const out = floorBeside(world, s, p, y, h);
  if (!out) return false;
  const back = { x: h.x, y: h.y, z: h.z };
  h.seat = { id: s.id, s, n, yaw: p.yaw, out, back, hurt: h.lastDamage, held: !!(h.input?.x || h.input?.z), since: world.time };
  world.sitters.add(h);
  Object.assign(h, { x: p.x, y, z: p.z, vy: 0, grounded: true, jump: false });
  world.handleSearchStop(h); world.handleHoldStop(h);
  return true;
}

export function getUp(world, h) {
  const { s, out, back, yaw } = h.seat, open = (c) => fits(world, c, c.y);
  h.seat = null;
  world.sitters.delete(h);
  // looked up again: something may have been built or broken since
  const at = floorBeside(world, s, { x: h.x, z: h.z, yaw }, h.y, back) || [out, back].find(open) || back;
  Object.assign(h, { x: at.x, y: at.y, z: at.z, vy: 0, jump: false });
}

// E on a seat: the free place next to the player. Without a seat in the message: up again.
export function handleSit(world, h, msg) {
  if (h.seat) { getUp(world, h); return; }
  const s = world.structures.get(msg.structureId);
  if (!seatOf(s) || (seatOf(s).lie && world.sim) || h.dead || h.hp <= 0 || h.spectator || h.climb) return;
  const y = world.baseOf(s), far = (p) => dist2(h.x, h.z, p.x, p.z);
  const near = placesOf(s).map((p, n) => ({ p, n })).filter(({ p }) => far(p) <= REACH).sort((a, b) => far(a.p) - far(b.p));
  if (!near.length || !world.atHand(h, y) || world.losBlocked(h.x, (h.y ?? y) + 1.4, h.z, s.x, y + 1, s.z)) return;
  if (!near.some(({ p, n }) => take(world, h, s, n, p))) world.events.push({ kind: 'noSeat', target: h.id, ...(seatOf(s).lie ? { lie: true } : {}) });
}

// Once a tick for every player who sits (crew in bed: bedtime.js), and for the body of one who has left: is it time to get up? True while they stay.
export function tickSeat(world, h) {
  const seat = h.seat, moves = Math.hypot(h.input?.x || 0, h.input?.z || 0) >= 0.01;
  if (!moves || world.time - seat.since > LET_GO) seat.held = false; // the key they came with
  if (h.controller && h.hp > 0 && !h.jump && !(moves && !seat.held) && h.lastDamage === seat.hurt && world.structures.get(seat.id) === seat.s) return true;
  getUp(world, h);
  return false;
}

// For the clients: [seat, place, where the head is turned to against the body, up or down].
export const netSeat = (h) => [h.seat.id, h.seat.n, +wrap(h.yaw - h.seat.yaw).toFixed(2), +(h.pitch || 0).toFixed(2)];

// The floor beside whoever sits right there: where a way to them ends (solids.js).
export function besideSitter(world, x, z) {
  for (const h of sitting(world)) if (Math.abs(h.x - x) < V / 2 && Math.abs(h.z - z) < V / 2) return h.seat.out;
  return null;
}
