// How far it is from place to place for people in story mode, where a fence they cannot get through
// stands round the yard: by way of its gate and the gaps in it, and round its corners on the outside.
// The path search is led by this (path.js, planField.js); a straight line sends it against the fence,
// where it spends all it has.

const PAST = 0.75; // m a body keeps from the fence at a corner

// `yard`: { x0, x1, z0, z1, gaps: [[x, z]] }, `flat(ax, az, bx, bz)` the distance with nothing in between.
export function yardWay({ x0, x1, z0, z1, gaps }, flat) {
  const corners = [[x0 - PAST, z0 - PAST], [x1 + PAST, z0 - PAST], [x1 + PAST, z1 + PAST], [x0 - PAST, z1 + PAST]];
  const inside = (x, z) => x > x0 && x < x1 && z > z0 && z < z1;
  // Does the line stay out of the yard? What only touches the fence does.
  const clear = (ax, az, bx, bz) => {
    let from = 0, to = 1;
    for (const [a, d, lo, hi] of [[ax, bx - ax, x0 + 0.1, x1 - 0.1], [az, bz - az, z0 + 0.1, z1 - 0.1]]) {
      if (!d) { if (a <= lo || a >= hi) return true; continue; }
      const p = (lo - a) / d, q = (hi - a) / d;
      from = Math.max(from, Math.min(p, q)); to = Math.min(to, Math.max(p, q));
    }
    return from >= to;
  };
  const known = new Map(); // `x,z` of a goal -> how far it is from each corner, and from each gap
  const about = (x, z) => {
    const key = `${x},${z}`;
    let k = known.get(key);
    if (k) return k;
    const from = corners.map(([cx, cz]) => (inside(x, z) || !clear(cx, cz, x, z) ? Infinity : flat(cx, cz, x, z)));
    if (inside(x, z)) for (const [gx, gz] of gaps) corners.forEach(([cx, cz], i) => { if (clear(cx, cz, gx, gz)) from[i] = Math.min(from[i], flat(cx, cz, gx, gz) + flat(gx, gz, x, z)); });
    // round the yard, from corner to corner
    for (let n = 0; n < 2; n++) for (let i = 0; i < 4; i++) for (const j of [(i + 1) % 4, (i + 3) % 4]) from[i] = Math.min(from[i], flat(...corners[i], ...corners[j]) + from[j]);
    known.set(key, k = { from, gaps: null });
    return k;
  };
  const outside = (ax, az, bx, bz) => { // from a place outside, or in a gap
    let best = Infinity;
    if (inside(bx, bz)) { for (const [gx, gz] of gaps) if (clear(ax, az, gx, gz)) best = Math.min(best, flat(ax, az, gx, gz) + flat(gx, gz, bx, bz)); }
    else if (clear(ax, az, bx, bz)) return flat(ax, az, bx, bz);
    const { from } = about(bx, bz);
    corners.forEach(([cx, cz], i) => { if (from[i] < Infinity && clear(ax, az, cx, cz)) best = Math.min(best, flat(ax, az, cx, cz) + from[i]); });
    return best;
  };
  return (ax, az, bx, bz) => {
    const within = inside(ax, az);
    let best = Infinity;
    if (within && inside(bx, bz)) return flat(ax, az, bx, bz);
    if (!within) best = outside(ax, az, bx, bz);
    else {
      const k = about(bx, bz);
      k.gaps ||= gaps.map(([gx, gz]) => outside(gx, gz, bx, bz));
      gaps.forEach(([gx, gz], i) => { best = Math.min(best, flat(ax, az, gx, gz) + k.gaps[i]); });
    }
    return best < Infinity ? best : flat(ax, az, bx, bz); // never forbid anything: this is only a guess
  };
}
