// Reference for the spec beside it, not used by the game: the trial Alex saw and liked (#45).
// ==== shared/slabs.js
// TRIAL #45, throwaway.
import { V, vkey } from './voxel.js';
export const SLAB = 0.1, KERB = 0.15, EDGING = 0.07;
export const slabKey = (ci, gx, gz) => vkey(gx, ci.tVy + 1, gz);
const seg = (r, [ax, az, bx, bz], x, z) => { const dx = bx - ax, dz = bz - az, len = dx * dx + dz * dz || 1, t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len)); return [r - Math.hypot(x - ax - dx * t, z - az - dz * t), t * Math.sqrt(len)]; };
// at(x, z) => { s: depth inside the slab, a: depth inside the road, u: along the kerb, e: grass edge depth }
export function slabField(index) {
  return (x, z) => {
    const items = index.buckets.get(Math.floor(x / 8) * 131071 + Math.floor(z / 8));
    if (!items) return null;
    let P = -9, D = -9, u = 0, u2 = 0;
    const rects = [];
    for (const { n, e } of items) {
      const st = index.strokes[n];
      if (st.mark) continue;
      if (st.rect) { rects.push([n, st]); continue; }
      const [d, t] = seg(st.r, e, x, z);
      if (st.kind === 'paving') { if (d > P) { P = d; u2 = t; } } else if (d > D) { D = d; u = t; }
    }
    let s = Math.min(P, -D), a = D, e = P, inRect = false;
    for (const [, { kind, rect: [x0, z0, x1, z1] }] of rects.sort((p, q) => p[0] - q[0])) {
      const r = Math.min(x - x0, x1 - x, z - z0, z1 - z);
      if (kind === 'paving') { if (r > -0.5) { s = Math.max(s, r); a = Math.min(a, -r); e = Math.max(e, r); if (r >= -0.01) inRect = true; } } else { s = Math.min(s, -r); if (kind === 'asphalt' && r > a) { a = r; u = Math.abs(x - x0) < Math.abs(z - z0) || Math.abs(x1 - x) < 0.3 ? z : x; } }
    }
    return { s, a, u, u2, e: inRect ? 9 : e };
  };
}
export const slabThere = (vctx, ci, gx, gz) => !ci.b && !vctx.destroyed.has(vkey(gx, ci.tVy, gz)) && !vctx.destroyed.has(slabKey(ci, gx, gz));
export function slabTop(vctx, ci, x, z) { const f = (vctx.slabs?.(x, z)); return f && f.s > 0 && slabThere(vctx, ci, Math.floor(x / V), Math.floor(z / V)) ? SLAB : 0; }

// ==== client/render/slabMesh.js
// TRIAL #45, throwaway: slabs, kerb stones and edging of one chunk, as polygons cut along the true lines.
import * as THREE from 'three';
import { V } from '@shared/voxel.js';
import { SLAB, KERB, EDGING, slabThere } from '@shared/slabs.js';
const SUB = 4, Q = V / SUB;
let mat = null;
function stoneMat() {
  if (mat) return mat;
  const c = document.createElement('canvas'); c.width = 1024; c.height = 256; const g = c.getContext('2d');
  // four stones, half a metre each
  for (let i = 0; i < 4; i++) { const t = [168, 158, 176, 163][i]; g.fillStyle = `rgb(${t},${t - 2},${t - 7})`; g.fillRect(i * 256, 0, 256, 256); }
  for (let i = 0; i < 9000; i++) { const t = 130 + Math.random() * 80; g.fillStyle = `rgba(${t},${t},${t - 6},.35)`; g.fillRect(Math.random() * 1024, Math.random() * 256, 2 + Math.random() * 3, 2 + Math.random() * 3); }
  for (let i = 0; i < 4; i++) { g.fillStyle = 'rgba(40,38,34,.85)'; g.fillRect(i * 256 - 4, 0, 8, 256); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
  return (mat = new THREE.MeshStandardMaterial({ map: t, roughness: 0.9 }));
}
const cut = (poly, f) => { // the part with f >= 0
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length], a = f(p), b = f(q);
    if (a >= 0) out.push(p);
    if ((a >= 0) !== (b >= 0)) { const t = a / (a - b), m = {}; for (const k in p) m[k] = p[k] + (q[k] - p[k]) * t; out.push(m); }
  }
  return out;
};
export function buildSlabs(vctx, cols, N, gx0, gz0, CHUNK, pushTop) {
  const F = vctx.slabs, out = { p: [], n: [], u: [] };
  const colAt = (gx, gz) => cols[(gz - gz0 + 1) * N + gx - gx0 + 1];
  const stone = (P, n, uv) => { for (let i = 1; i < P.length - 1; i++) for (const k of [0, i, i + 1]) { out.p.push(...P[k]); out.n.push(...n); out.u.push(...uv[k]); } };
  for (let dz = 0; dz < CHUNK; dz++) for (let dx = 0; dx < CHUNK; dx++) {
    const gx = gx0 + dx, gz = gz0 + dz, ci = colAt(gx, gz);
    if (!slabThere(vctx, ci, gx, gz)) continue;
    const mid = F((gx + .5) * V, (gz + .5) * V);
    if (!mid || mid.s < -0.4) continue;
    const y0 = (ci.tVy + 1) * V, y = y0 + SLAB, x0 = gx * V, z0 = gz * V;
    const near = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([i, j]) => { const c = colAt(gx + i, gz + j); return c.tVy >= ci.tVy && slabThere(vctx, c, gx + i, gz + j); });
    const open = (p, q) => { // an edge of the cell with nothing beside it
      const e = 1e-6;
      if (Math.abs(p.x - x0 - V) < e && Math.abs(q.x - x0 - V) < e) return !near[0];
      if (Math.abs(p.x - x0) < e && Math.abs(q.x - x0) < e) return !near[1];
      if (Math.abs(p.z - z0 - V) < e && Math.abs(q.z - z0 - V) < e) return !near[2];
      if (Math.abs(p.z - z0) < e && Math.abs(q.z - z0) < e) return !near[3];
      return false;
    };
    const at = (i, j) => { const x = x0 + i * Q, z = z0 + j * Q; return { x, z, ...(F(x, z) || { s: -9, a: -9, u: 0, u2: 0, e: -9 }) }; };
    for (let j = 0; j < SUB; j++) for (let i = 0; i < SUB; i++) {
      const c = [at(i, j), at(i, j + 1), at(i + 1, j + 1), at(i + 1, j)];
      for (const tri of [[c[0], c[1], c[2]], [c[0], c[2], c[3]]]) {
        const whole = cut(tri, (p) => p.s);
        if (whole.length < 3) continue;
        for (let k = 0; k < whole.length; k++) { // sides
          const p = whole[k], q = whole[(k + 1) % whole.length];
          if (!(p.s < 1e-5 && q.s < 1e-5) && !open(p, q)) continue;
          const lx = q.x - p.x, lz = q.z - p.z, l = Math.hypot(lx, lz); if (l < 1e-5) continue;
          const low = Math.abs(p.s) < 1e-5 && Math.abs(q.s) < 1e-5 ? y0 - .02 : y0;
          const kerb = (p.a + q.a) / 2 > -KERB - .01, U = (r) => (kerb ? r.u : r.u2) / 2;
          stone([[p.x, low, p.z], [q.x, low, q.z], [q.x, y, q.z], [p.x, y, p.z]], [-lz / l, 0, lx / l], [[U(p), .6], [U(q), .6], [U(q), 1], [U(p), 1]]);
        }
        const kerb = cut(whole, (p) => p.a + KERB), rest = cut(whole, (p) => -p.a - KERB);
        const edging = cut(rest, (p) => EDGING - p.e), slab = cut(rest, (p) => p.e - EDGING);
        const top = (P, U, W) => P.length > 2 && stone(P.map((p) => [p.x, y, p.z]), [0, 1, 0], P.map((p) => [U(p) / 2, W(p)]));
        top(kerb, (p) => p.u, (p) => -p.a * 3); top(edging, (p) => p.u2, (p) => p.e * 3);
        if (slab.length > 2) pushTop(slab.map((p) => [p.x, y, p.z]));
      }
    }
  }
  if (!out.p.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(out.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(out.n, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(out.u, 2));
  const m = new THREE.Mesh(g, stoneMat()); m.castShadow = m.receiveShadow = true; return m;
}

/* ==== the hooks (voxelworld.js, voxel.js, World.js)
diff --git a/client/render/voxelworld.js b/client/render/voxelworld.js
index 2dc2cce..f9e6388 100644
--- a/client/render/voxelworld.js
+++ b/client/render/voxelworld.js
@@ -11,6 +11,8 @@ import { coverIndex, coverField } from '@shared/covers.js';
 import { WATER } from '@shared/constants.js';
 import { buildGlass, geometryOf, glassMaterials } from './glass.js';
 import { getAtlas, getWaterNormal } from './textures.js';
+import { slabField } from '@shared/slabs.js';
+import { buildSlabs } from './slabMesh.js';
 import { blockMaterial } from './blockMaterial.js';
 import { layerOf } from './tiles.js';
 
@@ -24,7 +26,7 @@ const RENDER_RADIUS = 10; // chunks (~80 m; keep scene fog ending inside this)
 // chunks: a fixed count stutters on slow machines (where one chunk can cost more
 // than a whole frame) and starves fast ones. At least one chunk is always built
 // so streaming can never stall.
-const BUILD_BUDGET_MS = 5;
+const BUILD_BUDGET_MS = 400;
 
 // Cube face templates (outward winding); neighbor offset used for face culling.
 const H = V / 2;
@@ -73,6 +75,7 @@ const plain = {}; // material -> its answer, the same object for every face
 const only = (m) => (plain[m] ||= { lay: [layerOf(m), -1, -1], over: NONE, mark: null });
 export function faceLayers(ci, m, gy, normalY, cell) {
   if (normalY !== 1 || (ci.b && !ci.b.vox.buried)) return only(m);
+  if (m === 'paving' && !(cell && cell.over.length)) return only('earth');
   if (gy !== ci.tVy || m !== groundMaterial(ci.cover)) return only(m === 'earth' && !ci.cover && gy >= ci.tVy - 1 ? 'grass' : m); // grass is not only skin deep
   const { base, over, mark } = cell;
   if (!over.length && !mark) return only(base);
@@ -153,7 +156,8 @@ export class ChunkedVoxelWorld {
   constructor(scene, vctx, water) {
     this.scene = scene;
     this.vctx = vctx;
-    this.covers = coverIndex(vctx.paintList, vctx.lanes);
+    this.covers = coverIndex((vctx.paintList || []).filter((r) => r[4] !== 'paving'), (vctx.lanes || []).map((l) => ({ ...l, walk: 0 })));
+    vctx.slabs = slabField(coverIndex(vctx.paintList, vctx.lanes));
     this.water = water || new Map(); // vkey -> fill 1..WATER.MAX (shared ref)
     this.waterTop = Math.max(WATER_TOP_VY, ...(vctx.terrain?.basins || []).map((b) => b.top)); // no water higher than this
     this.chunks = new Map(); // 'cx,cz' -> { earth, wood, crack, water, dirty, built }
@@ -309,12 +313,12 @@ export class ChunkedVoxelWorld {
   }
 
   _disposeChunk(ch) {
-    for (const m of [ch.earth, ch.wood, ch.crack, ch.water, ch.panes, ch.frames]) {
+    for (const m of [ch.earth, ch.wood, ch.crack, ch.water, ch.panes, ch.frames, ch.slabs]) {
       if (!m) continue;
       this.scene.remove(m);
       m.geometry.dispose();
     }
-    ch.earth = ch.wood = ch.crack = ch.water = ch.panes = ch.frames = null;
+    ch.earth = ch.wood = ch.crack = ch.water = ch.panes = ch.frames = ch.slabs = null;
   }
 
   _buildChunk(ch, cx, cz) {
@@ -394,6 +398,12 @@ export class ChunkedVoxelWorld {
     }
 
     this._disposeChunk(ch);
+    ch.slabs = buildSlabs(this.vctx, cols, N, gx0, gz0, CHUNK, (P) => {
+      const at = earth.p.length / 3;
+      for (const p of P) { earth.p.push(...p); earth.n.push(0, 1, 0, 0); earth.lay.push(layerOf('paving'), -1, -1, 0); }
+      for (let i = 1; i < P.length - 1; i++) earth.i.push(at, at + i, at + i + 1);
+    });
+    if (ch.slabs) this.scene.add(ch.slabs);
     const earthGeo = blockGeo(earth);
     if (earthGeo) {
       ch.earth = new THREE.Mesh(earthGeo, earthMat);
diff --git a/server/World.js b/server/World.js
index defa9f5..7d258f2 100644
--- a/server/World.js
+++ b/server/World.js
@@ -1,3 +1,5 @@
+import { slabField } from '../shared/slabs.js';
+import { coverIndex } from '../shared/covers.js';
 // Authoritative world: holds all state and advances the simulation each tick.
 
 import {
@@ -170,6 +172,7 @@ export class World {
     this.destroyed = new Set();
     this.voxHealth = new Map(); // vkey -> remaining hp
     this.vctx = makeVoxContext({ buildings: this.buildings, seed, destroyed: this.destroyed, terrain: layout.terrain, paint: layout.paint, lanes: layout.lanes });
+    this.vctx.slabs = slabField(coverIndex(layout.paint, layout.lanes));
 
     // water: sparse fill-state cells + fluid sim bookkeeping. All cells start
     // active so the sim settles once at boot (also heals snapshot-made holes).
diff --git a/shared/voxel.js b/shared/voxel.js
index 2601622..c0a4cfd 100644
--- a/shared/voxel.js
+++ b/shared/voxel.js
@@ -1,3 +1,4 @@
+import { slabTop } from './slabs.js';
 // Global cubic voxel grid. The whole world (ground + buildings) lives on ONE
 // grid of V-sized cells addressed by integer (gx,gy,gz). Solidity is derived:
 // terrain fills every column up to a noise height, buildings claim their
@@ -502,7 +503,7 @@ export function surfaceY(vctx, x, z) {
   const gx = Math.floor(x / V), gz = Math.floor(z / V);
   const ci = columnInfo(vctx, gx, gz);
   for (let gy = ci.topVy; gy > ci.botVy; gy--) {
-    if (columnSolid(vctx, ci, gx, gy, gz)) return (gy + 1) * V;
+    if (columnSolid(vctx, ci, gx, gy, gz)) return (gy + 1) * V + (gy === ci.tVy ? slabTop(vctx, ci, x, z) : 0);
   }
   return (ci.botVy + 1) * V;
 }
@@ -547,7 +548,7 @@ export function supportY(vctx, x, z, maxY) {
   const ci = columnInfo(vctx, gx, gz);
   let gy = Math.min(ci.topVy, Math.floor((maxY + 1e-3) / V) - 1);
   for (; gy > ci.botVy; gy--) {
-    if (columnSolid(vctx, ci, gx, gy, gz)) return (gy + 1) * V;
+    if (columnSolid(vctx, ci, gx, gy, gz)) return (gy + 1) * V + (gy === ci.tVy ? slabTop(vctx, ci, x, z) : 0);
   }
   return (ci.botVy + 1) * V;
 }
*/
