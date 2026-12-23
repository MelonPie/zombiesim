// The silo with its lamps and torches, for the tests of the lights (#10).
import { generateStoryWorld } from '../shared/worldgen.js';
import { makeVoxContext, raycastVoxel } from '../shared/voxel.js';
import { LAMPS, TORCHES } from '../server/story/StoryRunner.js';
import { LightRanker } from '../client/render/lightpick.js';

export const POOL = 6, FLOORS = [-5.5, -2];
export const layout = generateStoryWorld(), silo = layout.buildings.silo;
export const vctx = makeVoxContext({ buildings: layout.buildings, seed: layout.seed, destroyed: new Set(), terrain: layout.terrain });
export const EMITTERS = FLOORS.flatMap((y, f) => [
  ...LAMPS[f].map(([x, z], i) => ({ id: `lamp${f}-${i}`, floor: f, x, y: y + 2.39, z, range: 13, power: 26 })),
  ...TORCHES[f].map(([x, z], i) => ({ id: `torch${f}-${i}`, floor: f, x, y: y + 1.25, z, range: 11, power: 14 })),
]);
export const squares = (f) => silo.plan[f].flatMap((row, i) => [...row].flatMap((c, k) => (c === '.' ? [{ x: k - 22 + 0.5, z: i - 14 + 0.5 }] : [])));
export const eyeAt = (f, s) => ({ x: s.x, y: FLOORS[f] + 1.6, z: s.z });
export const free = (a, b) => { const d = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z); return !raycastVoxel(vctx, a.x, a.y, a.z, b.x - a.x, b.y - a.y, b.z - a.z, d); };

// The truth the ranking is held to, worked out in another way: the floor an emitter lights is in view.
export const litBy = [0, 1].map((f) => new Map(EMITTERS.filter((e) => e.floor === f).map((e) => [e.id, squares(f)
  .filter((s) => Math.hypot(s.x - e.x, s.z - e.z) <= 0.65 * e.range).map((s) => ({ x: s.x, y: FLOORS[f] + 0.1, z: s.z })).filter((p) => free(e, p))])));
export const needs = (f, s, id) => litBy[f].get(id)?.some((p) => free(eyeAt(f, s), p));

export function missing(f) {
  const r = new LightRanker(vctx);
  r.setEmitters(EMITTERS);
  let all = 0, withRoom = 0, share = 0; // share: of all the light in view, the most that is ever left out
  for (const s of squares(f)) {
    r.scan(eyeAt(f, s), true);
    const ranked = r.ranked(), sum = (l) => l.reduce((a, x) => a + Math.max(0, x.score), 0);
    share = Math.max(share, sum(ranked.slice(POOL)) / (sum(ranked) || 1)); // on some steps of the stairs none is in view
    if (!ranked.slice(POOL).some((x) => needs(f, s, x.e.id))) continue;
    all++;
    if (ranked.filter((x) => x.score > 0).length <= POOL) withRoom++;
  }
  return { all, withRoom, share };
}
