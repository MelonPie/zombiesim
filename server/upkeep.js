// Whoever is at home in a base mends what is damaged in its area (#70): blocks of houses, doors and what people built.
// It takes time and no material, one person per piece, and what is destroyed stays destroyed. With nothing to mend they
// go round the gardens: `s.care` counts down the seconds in which one yields as with a gardener (World.tickStructures).
// Built like benchwork.js: look once a second, walk, work, and leave alone for a minute what cannot be reached.

import { STRUCTURES, DOOR, SURVIVOR, structHalf } from '../shared/constants.js';
import { UPKEEP, inBase, pastEdge } from '../shared/bases.js';
import { durabilityOf } from '../shared/blocks.js';
import { V, parseVkey, columnInfo, columnMaterialAt, isGround, floorRows, buildingAtCell, raycastVoxel, rowsY } from '../shared/voxel.js';
import { swing } from './bench.js';
import { walkTo, stopWalking } from './humanNav.js';
import { bodyOpenAt, dist, dist2 } from './combat.js';

const LOOK_EVERY = 1; // s between looks for something to do
const KEEP = 2; // s the list of damaged things holds: the health of blocks is one map for the whole world
const PATIENCE = 40; // s of walking before they give a piece up
const LEAVE_ALONE = 60; // s they then keep away from it
const TRIES = 5; // pieces a look asks for a place to stand
const STEP = 10; // hp given at a time: every change sends the whole structural message to everybody
const STRAY = 1.7; // m past the edge: further out `goHome` soon takes over
const EPS = 1e-6;

// ---- what there is to do ----

// Things placed by hand carry no `maxHp`.
export const fullHp = (s) => s.maxHp ?? STRUCTURES[s.type]?.health ?? 100;

// Feet inside the square of a house are never higher than this, or they would be on its roof.
const topFloor = (b) => (b.vox.baseVy + Math.max(...floorRows(b)) + 1) * V;

// piece = { key, x, y, z, half, block, hp(), heal(n), due() }; `y` is the height hands go to, hp() is null once it is gone.
function piece(key, x, y, z, half, full, hp, set, block = false) {
  return {
    key, x, y, z, half, block, hp,
    missing: () => (hp() === null ? 0 : full - hp()),
    due: () => hp() !== null && hp() < full,
    heal: (n) => set(Math.min(full, hp() + n), full),
  };
}

function damagedBlock(world, k) {
  const [gx, gy, gz] = parseVkey(k), ci = columnInfo(world.vctx, gx, gz);
  if (!ci.b || isGround(ci, gx, gy, gz) || world.destroyed.has(k)) return null;
  const m = columnMaterialAt(ci, gx, gy, gz), y = (gy + 0.5) * V;
  // over everybody's head, from the top floor and from the ground beside the house: after a rocket that is most of it
  if (!m || y > Math.max(topFloor(ci.b), (ci.tVy + 1) * V) + UPKEEP.REACH) return null;
  const full = durabilityOf(m), health = world.voxHealth;
  return piece(`v:${k}`, (gx + 0.5) * V, y, (gz + 0.5) * V, V / 2, full,
    () => (world.destroyed.has(k) ? null : health.get(k) ?? full),
    (hp) => { if (hp >= full) health.delete(k); else health.set(k, hp); world.dirty = true; }, k);
}

// Everything in the area that is damaged and still stands.
export function damagedIn(world, base) {
  const out = [];
  for (const k of world.voxHealth.keys()) {
    const a = k.indexOf(','), x = (+k.slice(0, a) + 0.5) * V, z = (+k.slice(k.lastIndexOf(',') + 1) + 0.5) * V;
    const p = inBase(base, x, z) ? damagedBlock(world, k) : null;
    if (p?.due()) out.push(p);
  }
  for (const d of world.doors.values()) {
    if (d.broken || d.hp >= DOOR.HP || !inBase(base, d.x, d.z)) continue;
    out.push(piece(`d:${d.id}`, d.x, d.y + 1.2, d.z, DOOR.HALF_ALONG, DOOR.HP, () => (d.broken ? null : d.hp), (hp) => { d.hp = hp; world.dirty = true; }));
  }
  for (const s of world.structures.values()) {
    if (s.town || s.hp >= fullHp(s) || !inBase(base, s.x, s.z)) continue; // (street lamps, furniture and beds of the houses)
    out.push(piece(`s:${s.id}`, s.x, handsAt(world, s), s.z, structHalf(s.type), fullHp(s),
      () => (world.structures.get(s.id) === s ? s.hp : null), (hp) => { s.hp = hp; world.dirty = true; }));
  }
  return out;
}
// Half way up, but no higher than one hammers. What hangs on a wall or ceiling is worked on where it is.
const handsAt = (world, s) => world.baseOf(s) + (s.wall || s.type === 'lamp' ? 0 : Math.min(0.6, (STRUCTURES[s.type]?.height ?? 1.2) / 2));

// The gardens of the area, for a round. Nobody harvests: ripe strawberries wait for a player.
function gardensIn(world, base) {
  const out = [];
  for (const s of world.structures.values()) {
    if (s.type !== 'garden' || !inBase(base, s.x, s.z)) continue;
    const due = () => world.structures.get(s.id) === s && !s.garrison && (s.care || 0) <= UPKEEP.CARE - UPKEEP.ROUND;
    out.push({ key: `g:${s.id}`, x: s.x, y: handsAt(world, s), z: s.z, half: structHalf(s.type), garden: s, due });
  }
  return out;
}

const lists = new WeakMap(); // marker -> { at, damaged, gardens }
function known(world, base) {
  let l = lists.get(base);
  if (!l || !(world.time - l.at < KEEP)) lists.set(base, (l = { at: world.time, damaged: damagedIn(world, base), gardens: gardensIn(world, base) }));
  return l;
}

// ---- who does it, and from where ----

// h.mend: { key, piece, x, z, y, since, at, there, points }: what they are at and where they stand for it. Never saved.
const fresh = (world, q) => !!q && world.time - q.at < 1;
const barred = (list, world, p) => list?.get(p.key) > world.time;

// A zombie close to the piece. One that stands idle in the house next door does not count.
const awake = (world) => [...world.zombies.values()].filter((z) => !z.dead && z.hp > 0 && (z.target || (z.state && z.state !== 'idle')));
const teethNear = (p, zombies) => zombies.some((z) => dist2(z.x, z.z, p.x, p.z) < UPKEEP.AWAY ** 2);

const TAKEN = 'taken';
// The nearest cell somebody can stand in and reach the piece from, null if there is none, `TAKEN` if others are in the way for now.
function standAt(world, h, base, p) {
  const reach = p.half + 1.3, n = Math.ceil(reach / V), cx = Math.floor(p.x / V), cz = Math.floor(p.z / V), cells = [];
  for (let gx = cx - n; gx <= cx + n; gx++) for (let gz = cz - n; gz <= cz + n; gz++) {
    const x = (gx + 0.5) * V, z = (gz + 0.5) * V;
    // (not in it: a gate or door may stand open, a trap can be walked over)
    if (dist(x, z, p.x, p.z) > reach || pastEdge(base, x, z) > 1.9 || (!p.block && Math.max(Math.abs(x - p.x), Math.abs(z - p.z)) < p.half + 0.3)) continue;
    cells.push({ x, z, gx, gz, d: dist2(h.x, h.z, x, z) });
  }
  cells.sort((a, b) => a.d - b.d);
  const taken = [];
  for (const o of world.humans.values()) if (o !== h) for (const q of [o.mend, o.bench]) if (fresh(world, q)) taken.push(q);
  let none = null;
  for (const { x, z, gx, gz } of cells) {
    const y = world.supportHeight(x, z, p.y + 0.3), b = buildingAtCell(world.vctx, gx, gz);
    if (p.y - y > UPKEEP.REACH || (b && y > topFloor(b) + 0.6)) continue;
    if (!bodyOpenAt(world, x, z, false, rowsY(world.vctx, x, y, z)) || world.solids.tooNear(x, z, y, 0.35)) continue;
    const dx = p.x - x, dy = p.y - y - 1.2, dz = p.z - z, hit = raycastVoxel(world.vctx, x, y + 1.2, z, dx, dy, dz, Math.hypot(dx, dy, dz));
    if (p.block ? hit?.vkey !== p.block : hit) continue;
    if (!taken.some((q) => dist(q.x, q.z, x, z) < 0.8)) return { x, z, y };
    none = TAKEN;
  }
  return none;
}

function choose(world, h, base) {
  const claimed = new Set();
  for (const o of world.humans.values()) if (o !== h && fresh(world, o.mend)) claimed.add(o.mend.key);
  const open = (list) => list.filter((p) => p.due() && !claimed.has(p.key) && !barred(h.noMend, world, p) && !barred(world.noMend, world, p))
    .map((p) => ({ p, d: dist2(h.x, h.z, p.x, p.z) })).sort((a, b) => a.d - b.d);
  const { damaged, gardens } = known(world, base);
  const zombies = awake(world);
  let tries = TRIES;
  for (const { p } of [...open(damaged), ...open(gardens)]) {
    if (teethNear(p, zombies)) continue;
    if (!tries--) return null;
    const at = standAt(world, h, base, p);
    if (at === TAKEN) continue;
    if (at) return { key: p.key, piece: p, ...at, since: world.time, at: world.time, there: false, points: 0 };
    bar((world.noMend ||= new Map()), world, p.key); // nobody can
  }
  return null;
}

function bar(list, world, key) {
  for (const [k, until] of list) if (until <= world.time) list.delete(k);
  list.set(key, world.time + LEAVE_ALONE);
}
const drop = (h) => { h.mend = null; stopWalking(h); return false; };
function giveUp(world, h) { bar((h.noMend ||= new Map()), world, h.mend.key); return drop(h); }

// ---- doing it ----

// True while they walk to a piece or work on it. Not to be asked while they see a zombie.
export function keepUp(world, h, base, dt) {
  if (h.mend && !fresh(world, h.mend)) {
    // the way led out of the area and they were sent home: it would again
    if (!h.mend.there && h.mend.out) bar((h.noMend ||= new Map()), world, h.mend.key);
    h.mend = null;
  }
  if (!h.mend) {
    if (h.mendLook > world.time) return false;
    h.mendLook = world.time + LOOK_EVERY;
    const m = choose(world, h, base);
    if (!m) return false;
    stopWalking(h);
    h.mend = m;
  }
  const m = h.mend, p = m.piece;
  if (!p.due() || teethNear(p, awake(world))) return drop(h);
  m.at = world.time; m.out = pastEdge(base, h.x, h.z) > STRAY;
  h.mind = p.garden ? 'garden' : 'mend';
  // (pushed aside a little they go on)
  if (!(m.there && dist(h.x, h.z, m.x, m.z) < 0.9) && !walkTo(world, h, m.x, m.z, SURVIVOR.MOVE_SPEED, dt, 0.35, m.y)) {
    if (m.there) { m.there = false; m.since = world.time; }
    return h.nav?.blocked || world.time - m.since > PATIENCE ? giveUp(world, h) : true;
  }
  m.there = true;
  stopWalking(h);
  h.yaw = Math.atan2(p.x - h.x, p.z - h.z);
  if (p.garden) {
    m.points += dt; // here seconds, lost when they are called away
    if (m.points >= UPKEEP.TEND - EPS) { p.garden.care = UPKEEP.CARE; h.mend = null; h.mendLook = 0; }
    return true;
  }
  m.points += UPKEEP.HP * dt;
  const n = Math.min(STEP, p.missing());
  if (m.points >= n - EPS) { p.heal(n); m.points -= n; }
  swing(world, { x: p.x, y: p.y - 1, z: p.z }, h);
  if (!p.due()) { h.mend = null; h.mendLook = 0; } // on to the next
  return true;
}
