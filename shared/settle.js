// The last look at a world that has just been drawn: is any container out of reach now that they are
// solid, or in the way of something (#24)? Those are moved a little, everything else stays exactly
// where it is. No random numbers in here and no new ids: every world of a seed comes out the same, and a
// saved game keeps what was searched.
//
// Looked at are houses of one storey. What is made by hand (the home of /longsim, the fortress, the
// bunker) is right as it is, and a test says so.

import { V, BODY_K, makeVoxContext, buildingBlockedAt, buildingAtCell } from './voxel.js';
import { structHalf } from './constants.js';
import { containerBox, solidHit } from './solids.js';

const BODY = 0.35, NEAR = 0.9, FAR = 1.7; // m: half a body; from the edge of a container and from its middle to whoever opens it
const ROUND = [[0, 0], [BODY, 0], [-BODY, 0], [0, BODY], [0, -BODY]];
const EDGE = 3; // cells of the ground round a house

// The furniture in and right round a house, and the boxes of its containers.
export function propsOf(layout, b) {
  const rx = b.vox.nx * V / 2 + 1, rz = b.vox.nz * V / 2 + 1;
  return (layout.props || []).filter((p) => Math.abs(p.x - b.pos.x) < rx && Math.abs(p.z - b.pos.z) < rz);
}
export function boxesOf(b, y, things = b.containers.filter((c) => !c.car)) {
  const co = Math.cos(b.rot), si = Math.sin(b.rot);
  return things.map((c) => containerBox(b, c, { x: b.pos.x + c.lx * co - c.lz * si, y, z: b.pos.z + c.lx * si + c.lz * co }));
}

// What fits into a house and what shuts something off in it: { y, wrong, stands, places }. `gaps`: the middles of
// its doorways and `spots`: where nothing may stand, when they are known better than by the look of the walls.
// `keep`: places that have to be reached, unless something stands on them.
export function lookAt(vctx, b, props, { gaps = null, spots = b.spots || [], keep = [] } = {}) {
  const v = b.vox, W = v.nx + 2 * EDGE, D = v.nz + 2 * EDGE, y = (v.baseVy + 1) * V, half = structHalf('prop');
  const X = (i) => (v.gx0 - EDGE + i + 0.5) * V, Z = (j) => (v.gz0 - EDGE + j + 0.5) * V;
  const voxel = (x, z) => buildingBlockedAt(vctx, x, z, BODY_K, y);
  const inWay = (x, z) => voxel(x, z) || props.some((p) => Math.abs(p.x - x) <= half && Math.abs(p.z - z) <= half);
  const free = new Uint8Array(W * D), solid = new Uint8Array(W * D);
  for (let i = 0; i < W; i++) for (let j = 0; j < D; j++) { solid[i * D + j] = voxel(X(i), Z(j)); free[i * D + j] = ROUND.every(([dx, dz]) => !inWay(X(i) + dx, Z(j) + dz)); }
  // the doorways: gaps of three cells between two walls. Their middle, where a body goes through
  const doorways = gaps || [], wall = (i, j) => i >= 0 && j >= 0 && i < W && j < D && solid[i * D + j];
  if (!gaps) for (let i = 0; i < W; i++) for (let j = 0; j < D; j++) {
    if (!free[i * D + j]) continue;
    for (const [dx, dz] of [[1, 0], [0, 1]]) if (wall(i + 2 * dx, j + 2 * dz) && wall(i - 2 * dx, j - 2 * dz) && !wall(i + dx, j + dz) && !wall(i - dx, j - dz) && !wall(i + 2 * dz, j + 2 * dx) && !wall(i - 2 * dz, j - 2 * dx)) doorways.push([X(i), Z(j)]);
  }
  // everything reached from outside, by whoever keeps off the boxes
  const flood = (boxes) => {
    const seen = new Uint8Array(W * D), q = [0], shut = (c) => boxes.some((o) => solidHit(o, X((c / D) | 0), Z(c % D), BODY));
    seen[0] = 1;
    while (q.length) {
      const c = q.pop(), i = (c / D) | 0, j = c % D;
      for (const [a, e] of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]]) { const n = a * D + e; if (a >= 0 && e >= 0 && a < W && e < D && !seen[n] && free[n] && !shut(n)) { seen[n] = 1; q.push(n); } }
    }
    return seen;
  };
  const clear = (ax, az, bx, bz) => { const n = Math.ceil(Math.hypot(bx - ax, bz - az) / 0.1); for (let t = 1; t < n; t++) if (voxel(ax + ((bx - ax) * t) / n, az + ((bz - az) * t) / n)) return false; return true; };
  const all = flood([]);
  const reached = (o, seen) => {
    const i0 = Math.floor((o.x - X(0)) / V), j0 = Math.floor((o.z - Z(0)) / V);
    for (let i = Math.max(0, i0 - 4); i <= Math.min(W - 1, i0 + 5); i++) for (let j = Math.max(0, j0 - 4); j <= Math.min(D - 1, j0 + 5); j++) {
      if (seen[i * D + j] && Math.hypot(X(i) - o.x, Z(j) - o.z) <= FAR && solidHit(o, X(i), Z(j), NEAR) && clear(o.x, o.z, X(i), Z(j))) return true;
    }
    return false;
  };
  // how much is wrong with these boxes standing there: 0 = nothing
  const wrong = (boxes) => {
    const seen = flood(boxes);
    let lost = 0, bad = 0;
    for (let c = 0; c < all.length; c++) if (all[c] && !seen[c] && !boxes.some((o) => solidHit(o, X((c / D) | 0), Z(c % D), BODY))) lost++;
    for (const o of boxes) if (!reached(o, seen)) bad += 100;
    for (const [x, z] of spots) if (boxes.some((o) => solidHit(o, x, z, BODY))) bad += 10;
    for (const [x, z] of keep) if (!seen[Math.floor((x - X(0)) / V + 0.5) * D + Math.floor((z - Z(0)) / V + 0.5)] && !boxes.some((o) => solidHit(o, x, z, BODY))) bad += 10;
    for (const [x, z] of doorways) if (boxes.some((o) => solidHit(o, x, z, BODY))) bad += 100;
    return bad + Math.max(0, lost - 2);
  };
  // does a box stand in nothing: no wall, no furniture, no other box?
  const stands = (o, others) => {
    const s = Math.sin(o.rot), c = Math.cos(o.rot);
    for (let a = -1; a <= 1; a += 0.25) for (let e = -1; e <= 1; e += 0.25) {
      const x = o.x + s * a * o.hd + c * e * o.hw, z = o.z + c * a * o.hd - s * e * o.hw;
      if (inWay(x, z) || others.some((q) => solidHit(q, x, z)) || buildingAtCell(vctx, Math.floor(x / V), Math.floor(z / V)) !== b) return false;
    }
    return !others.some((q) => solidHit(o, q.x, q.z));
  };
  // other places for a container: along its own wall, then with its back to any wall it can see
  const places = (o) => {
    const s = Math.sin(o.rot), c = Math.cos(o.rot), out = [];
    for (let k = 1; k <= 6; k++) for (const e of [1, -1]) out.push({ x: o.x + c * e * k * V, z: o.z - s * e * k * V, rot: o.rot });
    const rest = [];
    for (let i = EDGE; i <= W - EDGE; i++) for (let j = EDGE; j <= D - EDGE; j++) {
      const x = X(i) - V / 2, z = Z(j) - V / 2, d = Math.hypot(x - o.x, z - o.z);
      if (d <= 5) for (const [dx, dz] of [[0, 1], [1, 0], [0, -1], [-1, 0]]) if ([-0.25, 0.25].every((e) => voxel(x - dx * 0.6 + dz * e, z - dz * 0.6 + dx * e) && !voxel(x - dx * 0.4 + dz * e, z - dz * 0.4 + dx * e))) rest.push({ x, z, rot: Math.atan2(dx, dz), d });
    }
    return [...out, ...rest.sort((p, q) => p.d - q.d || p.x - q.x || p.z - q.z || p.rot - q.rot)].filter((p) => clear(o.x, o.z, p.x, p.z));
  };
  return { y, wrong, stands, places };
}

export function settle(layout) {
  const moved = new Set(), failed = new Set(), list = Object.values(layout.buildings);
  const vctx = makeVoxContext({ buildings: list, seed: layout.seed, destroyed: new Set(), terrain: layout.terrain });
  for (const b of list) {
    const things = b.containers.filter((c) => !c.car);
    if (!things.length || b.kind === 'home' || b.vox.plan || b.vox.levels.length) continue;
    const co = Math.cos(b.rot), si = Math.sin(b.rot);
    const H = lookAt(vctx, b, propsOf(layout, b)), boxes = boxesOf(b, H.y, things);
    let now = H.wrong(boxes);
    for (let pass = 0, again = now > 0; again && pass < 4; pass++) { // moving one may be what another needed
      again = false;
      for (const [i, o] of boxes.entries()) {
        const others = boxes.filter((q) => q !== o), least = H.wrong(others);
        failed.delete(o.id);
        if (now <= least) continue;
        const to = H.places(o).find((p) => { const at = { ...o, ...p }; return H.stands(at, others) && H.wrong([...others, at]) <= least; });
        if (!to) { failed.add(o.id); continue; }
        Object.assign(o, to); now = H.wrong(boxes); again = true; moved.add(o.id);
        const dx = o.x - b.pos.x, dz = o.z - b.pos.z;
        Object.assign(things[i], { lx: +(dx * co + dz * si).toFixed(2), lz: +(dz * co - dx * si).toFixed(2), rot: +o.rot.toFixed(3) });
      }
    }
  }
  return { moved: [...moved], failed: [...failed] };
}

// The same as the last step of a generator: the layout, with `settled` saying what was done to it (it is
// not listed among its fields: a world nothing was moved in is the world it was).
export const settled = (layout) => Object.defineProperty(layout, 'settled', { value: settle(layout) });
