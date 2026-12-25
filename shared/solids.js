// What one bumps into that is neither voxel nor placed structure: boxes of any size, at any place and
// angle. Cars, containers, the things of the story, beds. A box is
//   { id, kind: 'car'|'container'|'story'|'bed', type, x, y, z, rot, hw, hd, h, ground, top? }
// rot turns local +z to (sin rot, cos rot), as for cars; hw is half the width across, hd half the depth
// along it, y the floor it stands on, `ground` whether that is the ground floor. `top(x, z)`: the world
// height of its skin where it is not flat (cars). Those of a world are kept in a `Solids` (below); ways round
// them are in server/solids.js.

// [width, depth, height] of the stock models (shared/looks.js). Another model chosen on /debug changes
// what one sees, not the box. A container type without a size makes test/solids.test.js fail.
export const SIZES = {
  crate: [1, 0.6, 0.5], toolbox: [0.6, 0.32, 0.31], fridge: [0.94, 0.68, 1.6], locker: [0.58, 0.5, 1.85],
  cupboard: [1.1, 0.44, 0.95], drawer: [0.88, 0.54, 0.95], shelf: [1.4, 0.48, 1.7], cooler: [1.2, 0.7, 1.9],
  medcab: [0.9, 0.4, 1.7], gunlocker: [0.8, 0.5, 1.85], desk: [1.3, 0.65, 0.78], sack: [0.94, 0.5, 0.8],
};

// The things of story mode, by their look (client/story/props.js): [width, depth, height, offset across].
export const STORY_SIZES = {
  generator: [1.4, 1.4, 1.2], engine: [1.9, 0.8, 0.9, 0.2], bench: [1.8, 0.7, 1.1], benchbare: [1.8, 0.7, 0.94], box: [0.7, 0.35, 1.4],
  canister: [0.35, 0.18, 0.5], sack: [0.7, 0.53, 0.56], panel: [0.9, 0.25, 1.75], desk: [1.6, 0.8, 1.2], deskoff: [1.6, 0.8, 1.2], fan: [2, 0.5, 3], pump: [1.3, 0.7, 1.1], levers: [1.3, 0.45, 0.8],
};
// The beds of the settlers: structures one walks through for everybody who counts squares, longer than a square.
export const BED_SIZE = [0.95, 1.95, 0.45];
export const bedBox = (s, y) => ({ id: `bed:${s.id}`, kind: 'bed', type: 'bed', x: s.x, y, z: s.z, rot: s.rot || 0, hw: BED_SIZE[0] / 2, hd: BED_SIZE[1] / 2, h: BED_SIZE[2], ground: s.y === undefined });
// Half of what a bed turned by `rot` (quarters) covers: { hx, hz }.
export const bedHalves = (rot = 0) => (Math.abs(Math.sin(rot)) > 0.7 ? { hx: BED_SIZE[1] / 2, hz: BED_SIZE[0] / 2 } : { hx: BED_SIZE[0] / 2, hz: BED_SIZE[1] / 2 });
// A bed stands square to the walls: the nearest quarter turn.
export const bedTurn = (rot) => { const q = Math.round((Number(rot) || 0) / (Math.PI / 2)) % 4; return (Number.isFinite(q) ? q : 0) * (Math.PI / 2); };
// May a bed stand there? `solid(x, z)` says so of a point, `meets(x, z, hx, hz)` whether a box reaches into the
// rectangle: World.handlePlace and the ghost of build mode ask the same.
export function bedFits(x, z, rot, solid, meets) {
  const { hx, hz } = bedHalves(rot), nx = Math.ceil((2 * hx) / 0.25), nz = Math.ceil((2 * hz) / 0.25);
  if (meets(x, z, hx, hz)) return false;
  for (let i = 0; i <= nx; i++) for (let k = 0; k <= nz; k++) if (solid(x + (hx - 0.01) * ((2 * i) / nx - 1), z + (hz - 0.01) * ((2 * k) / nz - 1))) return false;
  return true;
}
// What nobody bumps into, and why. Anything new has a size, blocks as a structure, or stands here:
// test/solids.test.js asks.
export const NOT_SOLID = {
  torch: 'a stick in the ground or a hook on the wall', ladder: 'one climbs through it', lamp: 'hangs from the ceiling', sapling: 'a twig',
  stakedtrench: 'a trap is walked into', tanglewire: 'a trap is walked into', spikes: 'a trap is walked into',
  mark: 'an invisible place', lure: 'a tool one drops', button: 'a thin post that changes places',
};
// `ground`: it stands in the open or on the ground floor of a house, not in the bunker.
export function storyBox(o, ground) {
  const [w, d, h, ox = 0] = STORY_SIZES[o.look];
  return { id: `story:${o.id}`, kind: 'story', type: o.look, x: o.x + ox, y: o.y, z: o.z, rot: o.rot || 0, hw: w / 2, hd: d / 2, h, ground };
}

// Is (x, z) in the box, or within `pad` of it?
export function solidHit(b, x, z, pad = 0) {
  const dx = x - b.x, dz = z - b.z, s = b.sin ?? Math.sin(b.rot), c = b.cos ?? Math.cos(b.rot);
  return Math.abs(dx * s + dz * c) <= b.hd + pad && Math.abs(dx * c - dz * s) <= b.hw + pad;
}

// Does it touch the square (or rectangle) round (x, z), hx by hz half its sides?
export function meetsSquare(b, x, z, hx, hz = hx) {
  const s = Math.sin(b.rot), c = Math.cos(b.rot), dx = b.x - x, dz = b.z - z, as = Math.abs(s), ac = Math.abs(c);
  return Math.abs(dx) < hx + b.hd * as + b.hw * ac && Math.abs(dz) < hz + b.hd * ac + b.hw * as
    && Math.abs(dx * s + dz * c) < b.hd + hx * as + hz * ac && Math.abs(dx * c - dz * s) < b.hw + hx * ac + hz * as;
}

// How high one stands on it at (x, z).
export const boxTop = (b, x, z) => (b.top ? b.top(x, z) : b.y + b.h);

// Turn a container's front (+Z) away from the wall it stands nearest to, so its doors open into the room.
export function containerYaw(b, c) {
  const toX = b.size.w / 2 - Math.abs(c.lx), toZ = b.size.d / 2 - Math.abs(c.lz);
  const local = toX < toZ ? (c.lx > 0 ? -Math.PI / 2 : Math.PI / 2) : (c.lz > 0 ? Math.PI : 0);
  return local - b.rot;
}

// The box of container `c` of building `b`, standing at `at` ({ x, y, z } in the world).
export function containerBox(b, c, at) {
  const [w, d, h] = SIZES[c.type];
  return { id: c.id, kind: 'container', type: c.type, x: at.x, y: at.y, z: at.z, rot: c.rot ?? containerYaw(b, c), hw: w / 2, hd: d / 2, h, ground: !c.level && !b.vox?.buried };
}

// ---- the boxes of a world ----
// In buckets of 2 m: the question "what stands at (x, z)" is asked thousands of times a tick. The
// server has one (World.solids), and the client one of its own for the build ghost and falling bodies.
const CELL = 2, REACH = 0.9; // m; REACH: the widest `pad` that finds every box
const key = (x, z) => Math.floor(x / CELL) * 100003 + Math.floor(z / CELL);
const KEEP = 0.35; // m paths keep from a box: the radius of a body (combat.js)
// Near enough to look closer? Most of what is asked is not.
const close = (b, x, z, pad) => Math.abs(x - b.x) <= b.far + pad && Math.abs(z - b.z) <= b.far + pad;
// On the floor a body with its feet at `y` is on? Without `y` the ground floor is meant.
const level = (b, y) => (y === undefined ? b.ground : y - b.y > -2 && y - b.y < Math.max(b.h, 2) - 0.1);

export class Solids {
  constructor() { this.boxes = new Map(); this.buckets = new Map(); this.version = 0; }

  get(id) { return this.boxes.get(id); }

  _keys(b) {
    const s = Math.abs(b.sin), c = Math.abs(b.cos), rx = b.hd * s + b.hw * c + REACH, rz = b.hd * c + b.hw * s + REACH, out = [];
    for (let x = Math.floor((b.x - rx) / CELL); x <= Math.floor((b.x + rx) / CELL); x++) for (let z = Math.floor((b.z - rz) / CELL); z <= Math.floor((b.z + rz) / CELL); z++) out.push(x * 100003 + z);
    return out;
  }

  add(box) {
    if (this.boxes.has(box.id)) this.remove(box.id);
    box.sin = Math.sin(box.rot); box.cos = Math.cos(box.rot); box.far = Math.hypot(box.hw, box.hd);
    this.boxes.set(box.id, box);
    for (const k of this._keys(box)) { const l = this.buckets.get(k); if (l) l.push(box); else this.buckets.set(k, [box]); }
    this.version++;
    return box;
  }

  remove(id) {
    const b = this.boxes.get(id);
    if (!b) return;
    this.boxes.delete(id);
    for (const k of this._keys(b)) { const l = this.buckets.get(k).filter((o) => o !== b); if (l.length) this.buckets.set(k, l); else this.buckets.delete(k); }
    this.version++;
  }

  // Put a box somewhere else: { x, y, z, rot }, what is missing stays.
  move(id, to) {
    const b = this.boxes.get(id);
    if (!b) return;
    this.remove(id);
    this.add(Object.assign(b, to));
  }

  // The box (of that kind) covering (x, z), with `pad` (0.9 at most) around it, or null. `skip`: the id of one that does not count.
  at(x, z, pad = 0, y = undefined, kind = null, skip = null) {
    const near = this.buckets.get(key(x, z));
    if (near !== undefined) for (let i = 0; i < near.length; i++) { const b = near[i]; if (close(b, x, z, pad) && (!kind || b.kind === kind) && level(b, y) && solidHit(b, x, z, pad) && b.id !== skip) return b; }
    return null;
  }

  // The box whose heights reach between `lo` and `hi` there (half a metre more for a car on a slope). `skip`: the id of one that does not count.
  within(x, z, lo, hi, skip = null) {
    const near = this.buckets.get(key(x, z));
    if (near !== undefined) for (let i = 0; i < near.length; i++) { const b = near[i]; if (close(b, x, z, 0) && b.y - (b.top ? 0.5 : 0) < hi && b.y + b.h + (b.top ? 0.5 : 0.01) > lo && b.id !== skip && solidHit(b, x, z)) return b; }
    return null;
  }

  // The box a way may not lead past at (x, z). A car stands askew in the street: more room, or bodies hang on its corners.
  tooNear(x, z, y, carPad) {
    const near = this.buckets.get(key(x, z));
    if (near !== undefined) for (let i = 0; i < near.length; i++) { const b = near[i]; if (close(b, x, z, 0.45) && level(b, y) && solidHit(b, x, z, b.kind === 'car' ? carPad : KEEP)) return b; }
    return null;
  }

  // A box that touches the square round (x, z) on that floor.
  meeting(x, z, hx, hz = hx, y = undefined) {
    for (let i = Math.floor((x - hx) / CELL); i <= Math.floor((x + hx) / CELL); i++) for (let k = Math.floor((z - hz) / CELL); k <= Math.floor((z + hz) / CELL); k++) {
      for (const b of this.buckets.get(i * 100003 + k) || []) if (level(b, y) && meetsSquare(b, x, z, hx, hz)) return b;
    }
    return null;
  }
}
