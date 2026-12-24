// The torch somebody carries, as a light (#29). No three.js in here, so that the tests can load it.

// What the light of every torch is like, planted or carried.
export const TORCH_LIGHT = { color: 0xffa64d, range: 11, power: 14, flicker: true };

const AHEAD = 0.28, RIGHT = 0.2, UP = 1.62, UP_CROUCHED = 0.8; // m from the feet; above the raised arm, or its shadow covers the ground ahead

// Where it stands: towards the right hand, but within the radius of the body. The flame itself is further
// out, and with the nose to a wall it is inside of it, where a light would shine on nothing.
export function carriedLight({ x, y, z, yaw, crouch }) {
  const sin = Math.sin(yaw), cos = Math.cos(yaw);
  return { x: x + sin * AHEAD - cos * RIGHT, y: y + (crouch ? UP_CROUCHED : UP), z: z + cos * AHEAD + sin * RIGHT };
}
