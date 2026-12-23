// The ground the settlers of /longsim may build on: the plot. `garden` is the side of the home
// the gardens lie on (the lane is on the other), `plot` a rectilinear polygon on whole metres
// that holds the home, `centre` the middle of it, from which the sides are counted.

import { insidePoly } from './poly.js';

export const DEFAULT_YARD = { garden: 'south', plot: [[-22, -22], [22, -22], [22, 22], [-22, 22]], centre: [0, 0] };

const range = (rng, a, b) => a + rng() * (b - a);
const between = (rng, a, b) => Math.floor(range(rng, a, b + 1));

// The plot of a run, drawn with the lane in the north (town.js turns it round): the strip the home
// stands in, between its two neighbours, and the joined gardens behind the row, as wide as the
// houses along the lanes left and right leave them. Null when they leave too little.
export function drawYard(rng, { lots }) {
  const next = lots.filter((l) => l.area === 'next').sort((a, b) => a.x - b.x), west = next[0].x + next[0].w / 2 + 2, east = next[1].x - next[1].w / 2 - 2;
  const zw = next[0].z + next[0].d / 2 + 2, ze = next[1].z + next[1].d / 2 + 2, back = 6 + between(rng, 26, 34);
  const clear = (x0, x1, z0, z1) => lots.every((l) => l.kind === 'home' || l.x + l.w / 2 + 2 <= x0 || l.x - l.w / 2 - 2 >= x1 || l.z + l.d / 2 + 2 <= z0 || l.z - l.d / 2 - 2 >= z1);
  let x0 = -between(rng, 21, 26), x1 = between(rng, 21, 26);
  while (x0 < -17 && !clear(x0, 0, zw, back)) x0++;
  while (x1 > 17 && !clear(0, x1, ze, back)) x1--;
  if (x1 - x0 < 38) return null;
  const plot = [[west, -12], [east, -12], [east, ze], [x1, ze]];
  // the far end is ragged: one of the old gardens was shorter than the others
  const cut = () => [between(rng, 5, 12), between(rng, 3, 7)], which = rng();
  if (which < 0.7) { const [a, b] = cut(); plot.push([x1, back - b], [x1 - a, back - b], [x1 - a, back]); } else plot.push([x1, back]);
  if (which < 0.3 || which > 0.7) { const [a, b] = cut(); if (plot.length < 9) plot.push([x0 + a, back], [x0 + a, back - b], [x0, back - b]); else plot.push([x0, back]); } else plot.push([x0, back]);
  plot.push([x0, zw], [west, zw]);
  return { garden: 'south', plot, centre: [Math.round((x0 + x1) / 2), Math.round((back - 12) / 2)] };
}

// What stands in the gardens when they come: hedges between the old properties with gaps a body
// fits through, a shed or two, fruit trees, old vegetable patches. All of it can be cleared.
export function drawGardens(rng, yard, { buildings }) {
  const s = yard.garden === 'south' ? 1 : -1, xs = yard.plot.map((p) => p[0]), back = Math.max(...yard.plot.map((p) => p[1] * s));
  const next = buildings.filter((b) => b.area === 'next').sort((a, b) => a.pos.x - b.pos.x), fixtures = [], trees = [], paint = [];
  const x0 = Math.min(...xs), x1 = Math.max(...xs), inside = (x, z, pad) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].every(([a, b]) => insidePoly(yard.plot, x + a * pad, (z + b * pad) * s));
  // nothing within 3 m of the home, nor in front of its doors
  const free = (x, z, gap) => !(Math.abs(x) < 11 && z < 9.5) && !(Math.abs(x) < 2.5 && z < 14) && ![...fixtures, ...trees].some((o) => Math.hypot(o.x - x, o.z * s - z) < gap);
  const hedge = (x, z, rot) => { if (inside(x, z, 0.5) && free(x, z, 0.9)) fixtures.push({ type: 'hedge', x, z: z * s, rot }); };
  // the old property lines run down between the houses of the row, now and then one across
  const lines = [[-1, next[0]], [1, next[1]]].map(([e, b]) => Math.round((e * 8 + b.pos.x - (e * b.size.w) / 2) / 2)), rows = back - 9;
  for (const x of lines) { const gap = between(rng, 3, rows - 5); for (let k = 0; k < rows; k++) if (k !== gap && k !== gap + 1) hedge(x, 9 + k, Math.PI / 2); }
  if (rng() < 0.6) { const z = between(rng, 19, back - 8), e = rng() < 0.5 ? -1 : 1, from = e < 0 ? lines[0] - 1 : lines[1] + 1, len = Math.abs((e < 0 ? x0 : x1) - from), gap = between(rng, 1, Math.max(1, len - 3)); for (let k = 0; k < len; k++) if (k !== gap && k !== gap + 1) hedge(from + e * k, z, 0); }
  const spot = (pad, gap) => { for (let t = 0; t < 60; t++) { const x = Math.round(range(rng, x0 + pad, x1 - pad)), z = Math.round(range(rng, 11, back - pad)); if (inside(x, z, pad) && free(x, z, gap) && ![...lines].some((l) => Math.abs(l - x) < pad + 0.6)) return [x, z]; } return null; };
  for (let k = between(rng, 1, 2); k > 0; k--) { const p = spot(2.2, 3.4); if (p) fixtures.push({ type: 'oldshed', x: p[0], z: p[1] * s, rot: rng() < 0.5 ? 0 : Math.PI / 2 }); }
  for (let k = between(rng, 5, 8); k > 0; k--) { const p = spot(1.5, 3.6); if (p) trees.push({ x: p[0], z: p[1] * s, scale: +range(rng, 0.5, 0.75).toFixed(2), look: 'fruit' }); }
  for (let k = between(rng, 2, 4); k > 0; k--) { const p = spot(2.5, 0), w = range(rng, 1.5, 2.5), d = range(rng, 1.5, 3); if (p) for (let z = -d; z < d; z += 1.5) paint.push([p[0] - w, p[1] * s + z, p[0] + w, p[1] * s + z + 1, 'soil']); }
  fixtures.forEach((f, i) => { f.id = `garden:${f.type === 'hedge' ? 'hedge' : 'shed'}:${i}`; });
  return { fixtures, trees, paint };
}
