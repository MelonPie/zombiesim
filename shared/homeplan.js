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
  beds: [[-6.6, -4.6], [-6.6, -2.8], [-6.6, -1], [-4.6, -4.6], [-4.6, -0.6], [-4.5, -2.6]],
  chests: [[7, 1.3, -Math.PI / 2], [7, 2.4, -Math.PI / 2], [7, 3.5, -Math.PI / 2], [-3.1, 2.4, -Math.PI / 2], [3.1, -1.4, Math.PI]],
  bench: [3.9, 1.3, Math.PI],
  shelter: [[0, -3], [0, -1], [0, 1], [0, 3], [-0.8, 0], [0.8, -2], [0.8, 2], [-0.8, -4]],
  // Rooms one can add later: a wall line in the yard, and where the house wall is knocked through:
  // a stretch of wall with nothing standing in front of it inside. The yard side keeps a doorway
  // too, or whoever nails the last plank is shut in.
  annexes: {
    northwest: { walls: [...[-11, -10, -9, -8, -7].map((z) => [-8, z]), ...[-7, -4, -3].map((x) => [x, -11]), ...[-10, -9, -8, -7].map((z) => [-2, z])], door: { x0: -4, x1: -2.5, side: -1 }, room: { x0: -7.5, x1: -2.5, z0: -10.5, z1: -6.5 } },
    northeast: { walls: [...[-11, -10, -9, -8, -7].map((z) => [8, z]), ...[3, 4, 7].map((x) => [x, -11]), ...[-10, -9, -8, -7].map((z) => [2, z])], door: { x0: 4, x1: 5.5, side: -1 }, room: { x0: 2.5, x1: 7.5, z0: -10.5, z1: -6.5 } },
    southwest: { walls: [...[7, 8, 9, 10, 11].map((z) => [-8, z]), ...[-7, -4, -3].map((x) => [x, 11]), ...[7, 8, 9, 10].map((z) => [-2, z])], door: { x0: -4, x1: -2.5, side: 1 }, room: { x0: -7.5, x1: -2.5, z0: 6.5, z1: 10.5 } },
    southeast: { walls: [...[7, 8, 9, 10, 11].map((z) => [8, z]), ...[3, 4, 7].map((x) => [x, 11]), ...[7, 8, 9, 10].map((z) => [2, z])], door: { x0: 5.5, x1: 7, side: 1 }, room: { x0: 2.5, x1: 7.5, z0: 6.5, z1: 10.5 } },
  },
};
export const inRoom = (r, x, z, pad = 0) => x > r.x0 - pad && x < r.x1 + pad && z > r.z0 - pad && z < r.z1 + pad;
