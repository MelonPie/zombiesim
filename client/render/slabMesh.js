import * as THREE from 'three';
import { V } from '@shared/voxel.js';
import { openHeight, rawHeight, touchedAt, LIFT } from '@shared/smooth.js';
import { SLAB, KERB, STONE, EDGING, OUT, EDGE, IN, PLAIN, carries } from '@shared/slabs.js';

// Slabs, kerb stones and edging of the pavements (#45), cut along the true lines of shared/slabs.js. Most cells
// are one square, cut where a straight line crosses them: first along the outline, then along the back of the
// kerb and of the edging. Where the line bends, a cell is made of SUB x SUB pieces. They lie on the smooth ground, 10 cm
// over it (#49), and an edge along which that is not straight has more points.
const SUB = 4, Q = V / SUB, H = V / 2;
const SINK = 0.05, BEND = 0.01, FAR = 0.25; // m the sides reach into the ground; how far off straight an edge may be, as in groundMesh.js; m for the slope
const NONE = { tops: { p: [], n: [], i: [] }, stones: { p: [], n: [], u: [] }, cracks: [] };
const AWAY = { s: -9, a: -9, e: -9, u: 0, v: 0, bare: false };
const DRAWN = 4; // stones side by side in the picture
// round a cell: [corner, way along the edge, way out], in units of a cell
const RING = [[0, 0, 0, 1, -1, 0], [0, 1, 1, 0, 0, 1], [1, 1, 0, -1, 1, 0], [1, 0, -1, 0, 0, -1]];
const above = (poly, k, to) => { for (const p of poly) if (p[k] < to) return false; return true; };

// The part of a polygon where f >= 0. The two ends of a cut edge are always taken in the same order, so that
// the triangles on both sides of it get the very same point.
function cut(poly, k, to, sign) { // where sign * (p[k] - to) >= 0
  const out = [], n = poly.length;
  let p = poly[n - 1], d = sign * (p[k] - to);
  for (let i = 0; i < n; i++) {
    const q = poly[i], e = sign * (q[k] - to);
    if ((d > 0 && e < 0) || (d < 0 && e > 0)) { // one that lies on the line is there already
      const turn = p.x < q.x || (p.x === q.x && p.z < q.z), a = turn ? p : q, b = turn ? q : p, t = turn ? d / (d - e) : e / (e - d);
      out.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, s: a.s + (b.s - a.s) * t, a: a.a + (b.a - a.a) * t, e: a.e + (b.e - a.e) * t, u: a.u + (b.u - a.u) * t, v: a.v + (b.v - a.v) * t, bare: false });
    }
    if (e >= 0) out.push(q);
    p = q; d = e;
  }
  return out;
}

// The place along the stones jumps where another stretch is nearer: no joint there, the middle of a stone.
function jumps(poly, k, size) {
  let lo = Infinity, hi = -Infinity;
  for (const p of poly) { if (p[k] < lo) lo = p[k]; if (p[k] > hi) hi = p[k]; }
  return hi - lo > size * 2;
}

// The slabs of the n x n cells from (gx0, gz0). colAt(gx, gz): their columnInfo, and of one more all round.
//   tops    what looks like paving: positions, normals, and three numbers of them per triangle
//   stones  triangles of the stones and of all sides: positions, normals, uvs. Over worn ground an underside too
//   cracks  { gx, gz, polys } of the cells that are `cracked(gx, gz)`: all that is up there
export function buildSlabs(vctx, colAt, gx0, gz0, n, cracked = null) {
  const F = vctx.slabs;
  if (!F) return NONE;
  const kinds = new Uint8Array(n * n);
  let any = false;
  for (let dz = 0, i = 0; dz < n; dz++) for (let dx = 0; dx < n; dx++, i++) if ((kinds[i] = F.cell(gx0 + dx, gz0 + dz)) !== OUT) any = true;
  if (!any) return NONE;
  const out = { tops: { p: [], n: [], i: [] }, stones: { p: [], n: [], u: [] }, cracks: [] };
  const { p: P, n: N, u: U } = out.stones, { p: T, n: M, i: I } = out.tops;
  let polys = null; // of the cell at work
  let level = null; // the height of the cell at work and all round it, if that is one and the same: most pavements lie in towns
  const LEVEL = 0.001;
  const levelAt = (gx, gz) => {
    const h = rawHeight(vctx, gx, gz);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) if (Math.abs(rawHeight(vctx, gx + i, gz + j) - h) > 1e-9) return Math.abs(rawHeight(vctx, gx + i, gz + j) - h) > LEVEL ? null : NaN;
    return h + LIFT;
  };
  const height = (x, z) => (level === level && level !== null ? level : openHeight(vctx, x, z));
  const Y = (p) => (p.y ??= height(p.x, p.z) + SLAB);
  const slope = (p) => {
    if (p.nx === undefined && level !== null) { p.nx = p.nz = 0; p.ny = 1; }
    if (p.nx === undefined) { const h = (i, j) => openHeight(vctx, p.x + i, p.z + j), x = h(-FAR, 0) - h(FAR, 0), z = h(0, -FAR) - h(0, FAR), l = Math.sqrt(x * x + 4 * FAR * FAR + z * z); p.nx = x / l; p.ny = (2 * FAR) / l; p.nz = z / l; }
    return p;
  };
  // An upward polygon. One with points in the middle of an edge is opened from its own middle: from a corner
  // they would lie on a triangle of no width, and the edge without them.
  const fan = (poly, mid) => {
    if (!mid) return poly;
    let x = 0, z = 0, u = 0, w = 0, a = 0, e = 0;
    for (const p of poly) { x += p.x; z += p.z; u += p.u; w += p.v; a += p.a; e += p.e; }
    const m = poly.length;
    return [{ x: x / m, z: z / m, u: u / m, v: w / m, a: a / m, e: e / m }, ...poly, poly[0]];
  };
  const paved = (poly) => {
    const at = T.length / 3;
    for (const p of poly) { T.push(p.x, Y(p), p.z); slope(p); M.push(p.nx, p.ny, p.nz); }
    for (let k = 1; k < poly.length - 1; k++) I.push(at, at + k, at + k + 1);
  };
  const laid = (poly, k, still, across) => {
    const one = (p) => { P.push(p.x, Y(p), p.z); slope(p); N.push(p.nx, p.ny, p.nz); U.push((still ? STONE / 2 : p[k]) / STONE / DRAWN, (across === 'a' ? -p.a : p.e) * 3); };
    for (let i = 1; i < poly.length - 1; i++) { one(poly[0]); one(poly[i]); one(poly[i + 1]); }
  };
  const side = (px, pz, qx, qz, k0, k1) => {
    const lx = qx - px, lz = qz - pz, l = Math.sqrt(lx * lx + lz * lz);
    if (l < 1e-6) return;
    const nx = -lz / l, nz = lx / l, yp = height(px, pz) + SLAB, yq = height(qx, qz) + SLAB, down = SLAB + SINK;
    P.push(px, yp - down, pz, qx, yq - down, qz, qx, yq, qz, px, yp - down, pz, qx, yq, qz, px, yp, pz);
    N.push(nx, 0, nz, nx, 0, nz, nx, 0, nz, nx, 0, nz, nx, 0, nz, nx, 0, nz);
    U.push(k0, 0.6, k1, 0.6, k1, 1, k0, 0.6, k1, 1, k0, 1);
  };
  // seen from a hole beside it, where the ground under it has gone down
  const below = (poly) => { for (let i = 1; i < poly.length - 1; i++) for (const p of [poly[0], poly[i + 1], poly[i]]) { P.push(p.x, Y(p) - SLAB, p.z); N.push(0, -1, 0); U.push(0.05, 0.8); } };
  // is the ground along an edge of a cell more than a straight line?
  const bends = (ax, az, bx, bz) => level === null && Math.abs(openHeight(vctx, (ax + bx) / 2, (az + bz) / 2) - (openHeight(vctx, ax, az) + openHeight(vctx, bx, bz)) / 2) > BEND;
  const has = new Int8Array((n + 2) * (n + 2)); // does the block carry a slab: 0 not asked yet
  const holds = (gx, gz, c) => { const i = (gz - gz0 + 1) * (n + 2) + gx - gx0 + 1; return (has[i] ||= !c.b && carries(vctx, c, gx, gz) ? 1 : -1) > 0; };
  const W = n * SUB + 1, corners = new Array(W * W); // each is asked for by up to four cells
  const corner = (i, j) => { const k = j * W + i; let c = corners[k]; if (!c) { const x = gx0 * V + i * Q, z = gz0 * V + j * Q; c = F(x, z) || { ...AWAY }; c.x = x; c.z = z; corners[k] = c; } return c; };
  const fine = (gx, gz) => { const k = F.cell(gx, gz); return (k === EDGE || k === IN) && F.bent(gx, gz); };

  for (let dz = 0, at = 0; dz < n; dz++) for (let dx = 0; dx < n; dx++, at++) {
    const kind = kinds[at];
    if (kind === OUT) continue;
    const gx = gx0 + dx, gz = gz0 + dz, ci = colAt(gx, gz);
    if (!holds(gx, gz, ci)) continue;
    const x0 = gx * V, z0 = gz * V, x1 = x0 + V, z1 = z0 + V;
    level = levelAt(gx, gz);
    polys = cracked?.(gx, gz) ? [] : null;
    if (polys) out.cracks.push({ gx, gz, polys });
    const worn = touchedAt(vctx, gx, gz);
    // Has the edge of the cell between (px, pz) and (qx, qz) nothing beside it? (i, j): the way out
    const open = (px, pz, qx, qz, i, j) => {
      const c = colAt(gx + i, gz + j);
      return !holds(gx + i, gz + j, c) || !F.covers((px + qx) / 2 + i * 1e-4, (pz + qz) / 2 + j * 1e-4, c.cover === 'paving');
    };
    if (kind === PLAIN) {
      let split = 0;
      for (let r = 0; r < 4; r++) {
        const [cx, cz, i, j, ox, oz] = RING[r], x = x0 + cx * V, z = z0 + cz * V, k = dx + ox >= 0 && dx + ox < n && dz + oz >= 0 && dz + oz < n ? kinds[at + ox + oz * n] : 0;
        if (k === PLAIN) { const c = colAt(gx + ox, gz + oz); if (holds(gx + ox, gz + oz, c)) { if (bends(x, z, x + i * V, z + j * V)) split |= 1 << r; continue; } }
        if (open(x, z, x + i * V, z + j * V, ox, oz)) side(x, z, x + i * V, z + j * V, 0.05, 0.2);
        if (fine(gx + ox, gz + oz) || bends(x, z, x + i * V, z + j * V)) split |= 1 << r;
      }
      if (!split && !polys) {
        const quad = [{ x: x0, z: z0 }, { x: x0, z: z1 }, { x: x1, z: z1 }, { x: x1, z: z0 }];
        const off = height(x0 + H, z0 + H) + SLAB;
        if (Math.abs((Y(quad[0]) + Y(quad[2])) / 2 - off) > BEND) paved([{ x: x0 + H, z: z0 + H }, ...quad, quad[0]]); else paved(quad);
        if (worn) below(quad);
        continue;
      }
      const round = [];
      for (let r = 0; r < 4; r++) {
        const [cx, cz, i, j] = RING[r];
        // a finer cell next door has points on this edge: without them here the seam would sparkle
        for (let k = 0; k < (split & (1 << r) ? SUB : 1); k++) round.push({ x: x0 + cx * V + i * Q * k, z: z0 + cz * V + j * Q * k });
      }
      if (split) round.unshift({ x: x0 + V / 2, z: z0 + V / 2 }), round.push(round[1]);
      paved(round); polys?.push(round); for (const p of round) Y(p);
      if (worn) below(round);
      continue;
    }
    const piece = (poly, size, mid) => {
      const all = kind === EDGE && !above(poly, 's', 0) ? cut(poly, 's', 0, 1) : poly;
      if (all.length < 3) return;
      const stillU = jumps(all, 'u', size), stillV = jumps(all, 'v', size), bare = poly.every((p) => p.bare);
      for (let k = 0; k < all.length; k++) {
        const p = all[k], q = all[(k + 1) % all.length];
        let shut;
        if (p.x === x0 && q.x === x0) shut = !open(x0, p.z, x0, q.z, -1, 0);
        else if (p.x === x1 && q.x === x1) shut = !open(x1, p.z, x1, q.z, 1, 0);
        else if (p.z === z0 && q.z === z0) shut = !open(p.x, z0, q.x, z0, 0, -1);
        else if (p.z === z1 && q.z === z1) shut = !open(p.x, z1, q.x, z1, 0, 1);
        else shut = !(Math.abs(p.s) < 1e-7 && Math.abs(q.s) < 1e-7) || goesOn(F, poly, p, q);
        if (shut) continue;
        const kerb = (p.a + q.a) / 2 > -KERB - 0.01, key = kerb ? 'u' : 'v', still = kerb ? stillU : stillV;
        side(p.x, p.z, q.x, q.z, (still ? STONE / 2 : p[key]) / STONE / DRAWN, (still ? STONE / 2 : q[key]) / STONE / DRAWN);
      }
      for (const p of all) Y(p);
      polys?.push(all);
      if (worn) below(all);
      let rest = all;
      if (all.some((p) => p.a > -KERB)) {
        const kerb = cut(all, 'a', -KERB, 1);
        if (kerb.length > 2) laid(fan(kerb, mid), 'u', stillU, 'a');
        rest = cut(all, 'a', -KERB, -1);
      }
      if (!bare && rest.some((p) => p.e < EDGING)) {
        const edging = cut(rest, 'e', EDGING, -1);
        if (edging.length > 2) laid(fan(edging, mid), 'v', stillV, 'e');
        rest = cut(rest, 'e', EDGING, 1);
      }
      if (rest.length > 2) paved(fan(rest, mid));
    };
    const i0 = dx * SUB, j0 = dz * SUB;
    if (!fine(gx, gz)) {
      const round = [];
      let mid = false;
      for (let r = 0; r < 4; r++) {
        const [cx, cz, i, j, ox, oz] = RING[r], split = fine(gx + ox, gz + oz) || bends(x0 + cx * V, z0 + cz * V, x0 + cx * V + i * V, z0 + cz * V + j * V);
        mid ||= split;
        for (let k = 0; k < (split ? SUB : 1); k++) round.push(corner(i0 + cx * SUB + i * k, j0 + cz * SUB + j * k));
      }
      if (round.some((p) => p.s > 0)) piece(round, V, mid);
      continue;
    }
    for (let j = 0; j < SUB; j++) for (let i = 0; i < SUB; i++) {
      const a = corner(i0 + i, j0 + j), b = corner(i0 + i, j0 + j + 1), c = corner(i0 + i + 1, j0 + j + 1), d = corner(i0 + i + 1, j0 + j);
      if (a.s <= 0 && b.s <= 0 && c.s <= 0 && d.s <= 0) continue;
      piece([a, b, c], Q, false); piece([a, c, d], Q, false);
    }
  }
  return out;
}

// Two corners of a square of paving lie on its outline, but what is between them does not.
function goesOn(F, poly, p, q) {
  if (!poly.includes(p) || !poly.includes(q)) return false;
  const l = Math.sqrt((q.x - p.x) ** 2 + (q.z - p.z) ** 2);
  return F((p.x + q.x) / 2 - ((q.z - p.z) / l) * 1e-3, (p.z + q.z) / 2 + ((q.x - p.x) / l) * 1e-3)?.s > 1e-9;
}

export function stoneGeometry({ p, n, u }) {
  if (!p.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2));
  return g;
}

// Four stones side by side with a joint between them, one material for all chunks.
let _stone = null;
export function stoneMaterial() {
  if (_stone) return _stone;
  const c = document.createElement('canvas'), w = 1024, h = 256, one = w / DRAWN;
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  let seed = 45;
  const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  [168, 158, 176, 163].forEach((t, i) => { g.fillStyle = `rgb(${t},${t - 2},${t - 7})`; g.fillRect(i * one, 0, one, h); });
  for (let i = 0; i < 9000; i++) { const t = 130 + Math.floor(random() * 80); g.fillStyle = `rgba(${t},${t},${t - 6},.35)`; g.fillRect(random() * w, random() * h, 2 + random() * 3, 2 + random() * 3); }
  g.fillStyle = 'rgba(40,38,34,.85)';
  for (let i = 0; i <= DRAWN; i++) g.fillRect(i * one - 4, 0, 8, h);
  const map = new THREE.CanvasTexture(c);
  map.wrapS = map.wrapT = THREE.RepeatWrapping; map.anisotropy = 8;
  return (_stone = new THREE.MeshStandardMaterial({ map, roughness: 0.9 }));
}
