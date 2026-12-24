// What one can sit or lie on: furniture (structures of the type `prop`), by its look, and beds. No code in here that needs
// the server or three.js: both sides ask where the places are.

// `places`: metres across from the middle, one entry for each who fits; `ahead`: along the way it faces;
// `high`: the top of what one sits on, above the floor. Looks: PROPS in client/render/settlement.js.
export const SEATS = {
  parkbench: { places: [-0.4, 0.4], ahead: 0.02, high: 0.475 },
  sofa: { places: [0], ahead: -0.04, high: 0.53 },
  pew: { places: [0], ahead: 0.02, high: 0.48 },
  busstop: { places: [0], ahead: -0.18, high: 0.51 },
};
// A bed is a seat as well (#27), whoever built it: one lies on its middle, `yaw` from the headboard to the feet.
export const BED = { places: [0], ahead: 0, high: 0.42, lie: true };
export const seatOf = (s) => (s?.type === 'bed' ? BED : s?.type === 'prop' && Object.hasOwn(SEATS, s.look || '') ? SEATS[s.look] : null);

// How much further off a seat counts than it is, when E has to choose between things: behind doors and cupboards,
// a sofa stands beside most of them. Not a bed one looks straight at (`straight`: the cosine of the angle), whose
// edge is a metre nearer than its middle.
export const standsBack = (def, straight) => (def.lie && straight > 0.85 ? -1 : 0.7);

// The places of a seat in the world: [{ x, z, yaw }].
export function placesOf(s) {
  const def = seatOf(s), yaw = s.rot || 0, sin = Math.sin(yaw), cos = Math.cos(yaw);
  return (def?.places || []).map((across) => ({ x: s.x + sin * def.ahead + cos * across, z: s.z + cos * def.ahead - sin * across, yaw }));
}
