// What one bumps into that is neither voxel nor placed structure: boxes of any size, at any place and
// angle. Cars, containers, the things of the story, beds. A box is
//   { id, kind: 'car'|'container'|'story'|'bed', type, x, y, z, rot, hw, hd, h, ground, top? }
// rot turns local +z to (sin rot, cos rot), as for cars; hw is half the width across, hd half the depth
// along it, y the floor it stands on, `ground` whether that is the ground floor. `top(x, z)`: the world
// height of its skin where it is not flat (cars). The boxes of a world are kept in server/solids.js.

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
  canister: [0.35, 0.18, 0.5], sack: [0.7, 0.53, 0.56], panel: [0.9, 0.25, 1.75], desk: [1.6, 0.8, 1.2], fan: [2.14, 0.5, 2.27], pump: [1.3, 0.7, 1.1], levers: [1.3, 0.45, 0.8],
};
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
  return { id: `story:${o.id}`, kind: 'story', type: o.look, x: o.x + ox, y: o.y, z: o.z, rot: 0, hw: w / 2, hd: d / 2, h, ground };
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
