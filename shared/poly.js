// Polygons on the ground: [[x, z], ...], closed by themselves. The plot a settlement may build on
// and the outline of its yard are rectilinear ones on whole metres.

export function insidePoly(poly, x, z) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i], [xj, zj] = poly[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
  }
  return c;
}
export function segDist(x, z, [ax, az], [bx, bz]) {
  const dx = bx - ax, dz = bz - az, l = dx * dx + dz * dz, t = l ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l)) : 0;
  return Math.hypot(x - ax - dx * t, z - az - dz * t);
}
export const polyDist = (poly, x, z) => { let d = Infinity; for (let i = 0; i < poly.length; i++) d = Math.min(d, segDist(x, z, poly[i], poly[(i + 1) % poly.length])); return d; };
export const edgesOf = (poly) => poly.map((a, i) => [a, poly[(i + 1) % poly.length]]);
export const areaOf = (poly) => Math.abs(edgesOf(poly).reduce((n, [a, b]) => n + a[0] * b[1] - b[0] * a[1], 0)) / 2;
export const boundsOf = (poly) => ({ x0: Math.min(...poly.map((p) => p[0])), x1: Math.max(...poly.map((p) => p[0])), z0: Math.min(...poly.map((p) => p[1])), z1: Math.max(...poly.map((p) => p[1])) });

const SHORT = 3; // m: no run of an outline is shorter

// The part of a rectilinear outline that lies inside the plot and holds the home (0, 0): clockwise
// seen from above (north up), whole metres, no run shorter than 3 m (what sticks out less is
// cut back to the line beside it, so the result never leaves the plot). Null if the home is not in it.
export function clipToPlot(plot, corners) {
  const b = boundsOf(plot), W = b.x1 - b.x0, D = b.z1 - b.z0, cells = new Uint8Array(W * D);
  const has = (i, j) => i >= 0 && j >= 0 && i < W && j < D && cells[i * D + j] === 1;
  for (let i = 0; i < W; i++) for (let j = 0; j < D; j++) { const x = b.x0 + i + 0.5, z = b.z0 + j + 0.5; if (insidePoly(plot, x, z) && insidePoly(corners, x, z)) cells[i * D + j] = 1; }
  const home = [-b.x0, -b.z0];
  const cut = (i0, i1, j0, j1) => { for (let i = Math.max(0, i0); i < Math.min(W, i1); i++) for (let j = Math.max(0, j0); j < Math.min(D, j1); j++) cells[i * D + j] = 0; };
  for (let round = 0; round < 200; round++) {
    if (!has(...home)) return null;
    // only what hangs together with the home, and no two pieces that touch at a corner only
    const seen = new Uint8Array(W * D), q = [home];
    seen[home[0] * D + home[1]] = 1;
    while (q.length) { const [i, j] = q.pop(); for (const [a, c] of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]]) if (has(a, c) && !seen[a * D + c]) { seen[a * D + c] = 1; q.push([a, c]); } }
    cells.set(seen);
    let pinch = false;
    for (let i = 0; i + 1 < W && !pinch; i++) for (let j = 0; j + 1 < D; j++) {
      const [p, r, s, t] = [has(i, j), has(i + 1, j), has(i, j + 1), has(i + 1, j + 1)];
      if ((p && t && !r && !s) || (r && s && !p && !t)) { const far = (p ? [[i, j], [i + 1, j + 1]] : [[i + 1, j], [i, j + 1]]).sort((u, v) => Math.hypot(v[0] - home[0], v[1] - home[1]) - Math.hypot(u[0] - home[0], u[1] - home[1]))[0]; cells[far[0] * D + far[1]] = 0; pinch = true; break; }
    }
    if (pinch) continue;
    const poly = trace(has, W, D);
    const n = poly.length, len = (k) => Math.hypot(poly[(k + 1) % n][0] - poly[k][0], poly[(k + 1) % n][1] - poly[k][1]);
    let e = -1;
    for (let k = 0; k < n; k++) if (len(k) < SHORT && (e < 0 || len(k) < len(e))) e = k;
    if (e < 0) return poly.map(([i, j]) => [i + b.x0, j + b.z0]);
    // the short run e from A to B, with the runs before (P to A) and after (B to N)
    const P = poly[(e - 1 + n) % n], A = poly[e], B = poly[(e + 1) % n], N = poly[(e + 2) % n];
    const dir = (u, v) => [Math.sign(v[0] - u[0]), Math.sign(v[1] - u[1])], before = dir(P, A), after = dir(B, N), along = dir(A, B);
    const strip = (u, v, s) => cut(Math.min(u[0], v[0], u[0] + s[0], v[0] + s[0]), Math.max(u[0], v[0], u[0] + s[0], v[0] + s[0]), Math.min(u[1], v[1], u[1] + s[1], v[1] + s[1]), Math.max(u[1], v[1], u[1] + s[1], v[1] + s[1]));
    const inward = (d) => [-d[1], d[0]]; // clockwise on the map (z down): the inside is on the right
    const L = len(e), step = (d, l) => [d[0] * l, d[1] * l];
    if (before[0] === after[0] && before[1] === after[1]) { // a step: the run further out is cut back by L
      if (along[0] === inward(before)[0] && along[1] === inward(before)[1]) strip(P, A, step(inward(before), L)); else strip(B, N, step(inward(after), L));
    } else if (along[0] === inward(before)[0] && along[1] === inward(before)[1]) { // a thin tongue: off with it
      strip(A, B, step(before, -Math.min(len((e - 1 + n) % n), len((e + 1) % n))));
    } else { // a thin notch: widened, on the side of its shorter wall
      const l0 = len((e - 1 + n) % n), l1 = len((e + 1) % n);
      if (l0 <= l1) strip(P, A, step(inward(before), SHORT - L)); else strip(B, N, step(inward(after), SHORT - L));
    }
  }
  return null;
}

// A grid of square metres over `b`, and which of them are marked.
function gridOver(b) {
  const W = b.x1 - b.x0, D = b.z1 - b.z0, cells = new Uint8Array(W * D);
  return { W, D, cells, has: (i, j) => i >= 0 && j >= 0 && i < W && j < D && cells[i * D + j] === 1, x: (i) => b.x0 + i, z: (j) => b.z0 + j };
}
// Do the marked cells hang together, edge to edge?
function whole({ W, D, cells, has }) {
  const first = cells.indexOf(1), seen = new Uint8Array(W * D), q = [first];
  if (first < 0) return false;
  seen[first] = 1;
  let n = 0;
  while (q.length) { const c = q.pop(), i = Math.floor(c / D), j = c % D; n++; for (const [a, d] of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]]) if (has(a, d) && !seen[a * D + d]) { seen[a * D + d] = 1; q.push(a * D + d); } }
  return n === cells.reduce((m, c) => m + c, 0);
}
// Polygons on whole metres that overlap or share an edge, as one: its outline, or null when they are apart.
export function joinPolys(polys) {
  const b = boundsOf(polys.flat()), G = gridOver(b);
  for (let i = 0; i < G.W; i++) for (let j = 0; j < G.D; j++) if (polys.some((p) => insidePoly(p, G.x(i) + 0.5, G.z(j) + 0.5))) G.cells[i * G.D + j] = 1;
  return whole(G) ? trace(G.has, G.W, G.D).map(([i, j]) => [G.x(i), G.z(j)]) : null;
}
// The outline round rectangles { x0, x1, z0, z1 } (or polygons on whole metres) that overlap: clockwise, whole metres (rounded
// outwards), no run shorter than 3 m. A shorter one is filled up on the outside, as far as the plot
// goes. Null where that is not possible, where they are apart or not on the plot.
export function unionOutline(rects, plot) {
  const G = gridOver(boundsOf(plot)), { W, D, cells, has } = G, own = (i, j) => i >= 0 && j >= 0 && i < W && j < D && insidePoly(plot, G.x(i) + 0.5, G.z(j) + 0.5);
  for (const p of rects.filter(Array.isArray)) for (let i = 0; i < W; i++) for (let j = 0; j < D; j++) if (own(i, j) && insidePoly(p, G.x(i) + 0.5, G.z(j) + 0.5)) cells[i * D + j] = 1; // (what of a polygon is off the plot is left out)
  for (const r of rects) if (!Array.isArray(r)) for (let x = Math.floor(r.x0); x < Math.ceil(r.x1); x++) for (let z = Math.floor(r.z0); z < Math.ceil(r.z1); z++) { const i = x - G.x(0), j = z - G.z(0); if (!own(i, j)) return null; cells[i * D + j] = 1; }
  if (!whole(G)) return null;
  // the cells of a strip `s` wide beside the run u-v, those not marked yet; null if one is off the plot
  const strip = (u, v, s) => {
    const out = [], [i0, i1] = [Math.min(u[0], v[0], u[0] + s[0], v[0] + s[0]), Math.max(u[0], v[0], u[0] + s[0], v[0] + s[0])], [j0, j1] = [Math.min(u[1], v[1], u[1] + s[1], v[1] + s[1]), Math.max(u[1], v[1], u[1] + s[1], v[1] + s[1])];
    for (let i = i0; i < i1; i++) for (let j = j0; j < j1; j++) { if (has(i, j)) continue; if (!own(i, j)) return null; out.push(i * D + j); }
    return out;
  };
  for (let round = 0; round < 200; round++) {
    const poly = trace(has, W, D), n = poly.length, len = (k) => Math.hypot(poly[(k + 1) % n][0] - poly[k][0], poly[(k + 1) % n][1] - poly[k][1]);
    let e = -1;
    for (let k = 0; k < n; k++) if (len(k) < SHORT && (e < 0 || len(k) < len(e))) e = k;
    if (e < 0) return Math.abs(areaOf(poly) - cells.reduce((m, c) => m + c, 0)) < 0.5 ? poly.map(([i, j]) => [G.x(i), G.z(j)]) : null; // (a hole in the middle: no)
    const P = poly[(e - 1 + n) % n], A = poly[e], B = poly[(e + 1) % n], N = poly[(e + 2) % n], L = len(e);
    const dir = (u, v) => [Math.sign(v[0] - u[0]), Math.sign(v[1] - u[1])], before = dir(P, A), after = dir(B, N), along = dir(A, B);
    const out = (d, l) => [d[1] * l, -d[0] * l], turnsIn = along[0] === -before[1] && along[1] === before[0]; // clockwise on the map: the inside is on the right
    let ways;
    if (before[0] === after[0] && before[1] === after[1]) ways = turnsIn ? [strip(B, N, out(after, L)), strip(P, A, out(before, SHORT - L))] : [strip(P, A, out(before, L)), strip(B, N, out(after, SHORT - L))]; // a step: filled, or made higher
    else if (turnsIn) ways = [strip(P, A, out(before, SHORT - L)), strip(B, N, out(after, SHORT - L))]; // a thin tongue: widened
    else ways = [strip(A, B, out(along, Math.min(len((e - 1 + n) % n), len((e + 1) % n))))]; // a thin notch: filled
    const best = ways.filter((w) => w?.length).sort((a, b) => a.length - b.length)[0];
    if (!best) return null;
    for (const c of best) cells[c] = 1;
  }
  return null;
}

// The edge of the marked cells, clockwise on the map, corners only.
function trace(has, W, D) {
  const next = new Map(), key = (i, j) => `${i},${j}`;
  for (let i = 0; i < W; i++) for (let j = 0; j < D; j++) {
    if (!has(i, j)) continue;
    if (!has(i, j - 1)) next.set(key(i, j), [i + 1, j]);
    if (!has(i + 1, j)) next.set(key(i + 1, j), [i + 1, j + 1]);
    if (!has(i, j + 1)) next.set(key(i + 1, j + 1), [i, j + 1]);
    if (!has(i - 1, j)) next.set(key(i, j + 1), [i, j]);
  }
  const first = [...next.keys()][0].split(',').map(Number), out = [];
  let p = first;
  do { out.push(p); p = next.get(key(...p)); } while (p[0] !== first[0] || p[1] !== first[1]);
  return out.filter((c, k) => { const a = out[(k - 1 + out.length) % out.length], d = out[(k + 1) % out.length]; return !((a[0] === c[0] && c[0] === d[0]) || (a[1] === c[1] && c[1] === d[1])); });
}
