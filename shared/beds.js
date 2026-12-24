// The beds in the bedrooms of Survival (#27). Worked out last, from the finished world and without random
// numbers: nothing else in the world of a seed changes, and a saved world gets the same ones.

import { V, makeVoxContext } from './voxel.js';
import { BED_SIZE, bedBox, bedHalves, solidHit } from './solids.js';
import { lookAt, propsOf, boxesOf } from './settle.js';

const GAP = 0.02, STEP = 0.25; // m between headboard and wall; how far apart the places are that are tried

// All places in a room ([x0, z0, x1, z1]) with the head at a wall, those far from its middle first.
function placesIn([x0, z0, x1, z1]) {
  const out = [], mx = (x0 + x1) / 2, mz = (z0 + z1) / 2, half = BED_SIZE[1] / 2 + GAP;
  for (const [rot, sx, sz] of [[0, 0, 1], [Math.PI / 2, 1, 0], [Math.PI, 0, -1], [-Math.PI / 2, -1, 0]]) { // from the head to the feet
    const { hx, hz } = bedHalves(rot), a0 = (sx ? z0 + hz : x0 + hx) + GAP, a1 = (sx ? z1 - hz : x1 - hx) - GAP;
    for (let a = a0; a <= a1 + 1e-6; a += STEP) {
      const x = sx ? (sx > 0 ? x0 : x1) + sx * half : a, z = sz ? (sz > 0 ? z0 : z1) + sz * half : a;
      if (x - hx >= x0 && x + hx <= x1 && z - hz >= z0 && z + hz <= z1) out.push({ x: +x.toFixed(2), z: +z.toFixed(2), rot });
    }
  }
  const far = (p) => +Math.hypot(p.x - mx, p.z - mz).toFixed(3);
  return out.sort((p, q) => far(q) - far(p) || p.x - q.x || p.z - q.z || p.rot - q.rot);
}

// [{ x, z, rot }]: one for each bedroom where one fits without shutting anything off.
export function bedsOf(layout) {
  const list = Object.values(layout.buildings), out = [];
  const vctx = makeVoxContext({ buildings: list, seed: layout.seed, destroyed: new Set(), terrain: layout.terrain });
  for (const b of list) {
    if (!b.bedrooms?.length) continue;
    // a bed may stand where one of the dead was meant to (they step off it), but not on the last such place
    const H = lookAt(vctx, b, propsOf(layout, b), { gaps: b.doorways, spots: [], keep: b.spots }), boxes = boxesOf(b, H.y);
    let spots = b.spots;
    for (const room of b.bedrooms) {
      const least = H.wrong(boxes);
      for (const p of placesIn(room)) {
        const box = bedBox({ id: out.length, ...p }, H.y);
        const left = spots.filter(([x, z]) => !solidHit(box, x, z, 0.35));
        if ((spots.length && !left.length) || !H.stands(box, boxes) || H.wrong([...boxes, box]) > least) continue;
        boxes.push(box); out.push(p); spots = left;
        break;
      }
    }
  }
  return out;
}
