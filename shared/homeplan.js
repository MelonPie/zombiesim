// The house the settlers of /longsim start in: a hallway from door to door, a kitchen and a
// living room on the east, bedroom and bathroom on the west. The outer shell is voxels
// (shared/worldgen.js), the inner walls are plank boards on whole metres, so that they
// can be torn down like anything else they built. Doorways in them are two boards wide:
// one is narrower than a body.

export const HOME = {
  w: 16, d: 12, // m
  rooms: {
    hall: { x0: -1.5, x1: 1.5, z0: -5.5, z1: 5.5 }, kitchen: { x0: 2.5, x1: 7.5, z0: -5.5, z1: -0.5 },
    living: { x0: 2.5, x1: 7.5, z0: 0.5, z1: 5.5 }, bedroom: { x0: -7.5, x1: -2.5, z0: -5.5, z1: 0.5 }, bathroom: { x0: -7.5, x1: -2.5, z0: 1.5, z1: 5.5 },
  },
  // [x, z]: boards, the gaps in them are doorways
  inner: [
    ...[-5, -4, -1, 0, 1, 2, 5].map((z) => [-2, z]), ...[-7, -6, -5, -4, -3].map((x) => [x, 1]),
    ...[-5, -4, -1, 0, 1, 4, 5].map((z) => [2, z]), ...[3, 4, 5, 6, 7].map((x) => [x, 0]),
  ],
  // [look, x, z, rot]: what stands in the rooms
  props: [
    ['counter', 7, -3, -Math.PI / 2], ['sink', 7, -2, -Math.PI / 2], ['stove', 7, -1.1, -Math.PI / 2], ['table', 4.6, -2.5, 0],
    ['sofa', 3.9, 5, Math.PI], ['sofa', 4.9, 5, Math.PI], ['lowtable', 4.4, 3.6, 0],
    ['toilet', -7, 5, Math.PI], ['basin', -4.5, 5, Math.PI], ['bathtub', -7, 2.6, Math.PI / 2],
  ],
  // the furniture that does something, and where it goes
  containers: [['fridge', 7, -5], ['cupboard', 3, -5], ['drawer', -3.1, -0.2]],
  beds: [[-6.6, -4.6], [-6.6, -2.8], [-6.6, -1], [-4.6, -4.6], [-4.6, -0.6], [-4.65, -2.6]],
  chests: [[7, 1.3, -Math.PI / 2], [7, 2.4, -Math.PI / 2], [7, 3.5, -Math.PI / 2], [-3.1, 2.4, -Math.PI / 2], [3.1, -1.4, Math.PI]],
  bench: [3.9, 1.3, Math.PI],
  shelter: [[0, -3], [0, -1], [0, 1], [0, 3], [-0.8, 0], [0.8, -2], [0.8, 2], [-0.8, -4]],
};
export const inRoom = (r, x, z, pad = 0) => x > r.x0 - pad && x < r.x1 + pad && z > r.z0 - pad && z < r.z1 + pad;

// Rooms one can add later, all on the side of the gardens (the lane is in front): two against the
// house and one behind each of them. A wall line in the yard, and where the house wall is knocked
// through: a stretch of wall with nothing standing in front of it inside. The yard side keeps a
// doorway too, or whoever nails the last plank is shut in; the room behind (`after`) is reached
// through it and needs no knocking (`door: null`).
const run = (a, b) => Array.from({ length: Math.abs(b - a) + 1 }, (_, i) => a + i * Math.sign(b - a));
const ANNEXES = Object.fromEntries([['south', 1, { west: [-4, -2.5], east: [5.5, 7] }], ['north', -1, { west: [-4, -2.5], east: [4, 5.5] }]].map(([garden, s, doors]) => {
  const out = {};
  for (const [end, e] of [['west', -1], ['east', 1]]) {
    // a room between z = near and z = far (counted into the garden): outer wall, back wall with its doorway, wall towards the middle
    const walls = (near, far) => [...run(near, far).map((z) => [e * 8, z * s]), ...[3, 4, 7].map((x) => [e * x, far * s]), ...run(near, far - 1).map((z) => [e * 2, z * s])];
    const room = (z0, z1) => ({ x0: e < 0 ? -7.5 : 2.5, x1: e < 0 ? -2.5 : 7.5, z0: Math.min(z0 * s, z1 * s), z1: Math.max(z0 * s, z1 * s) });
    out[`${garden}${end}`] = { walls: walls(7, 11), door: { x0: doors[end][0], x1: doors[end][1], side: s }, room: room(6.5, 10.5) };
    out[`far${garden}${end}`] = { walls: walls(12, 16), door: null, room: room(11.5, 15.5), after: `${garden}${end}` };
  }
  return [garden, out];
}));
export const annexesOf = (garden = 'south') => ANNEXES[garden] || ANNEXES.south;
