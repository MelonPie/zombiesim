import * as THREE from 'three';
import {
  V,
  vkey,
  parseVkey,
  columnInfo,
  columnMaterialAt,
} from '@shared/voxel.js';
import { CRACK_STAGES, crackStage, groundMaterial } from '@shared/blocks.js';
import { coverIndex, coverField } from '@shared/covers.js';
import { WATER } from '@shared/constants.js';
import { buildGlass, geometryOf, glassMaterials } from './glass.js';
import { getAtlas, getWaterNormal } from './textures.js';
import { slabKey, slabIn, OUT, EDGE, IN } from '@shared/slabs.js';
import { buildSlabs, stoneGeometry, stoneMaterial } from './slabMesh.js';
import { blockMaterial } from './blockMaterial.js';
import { layerOf } from './tiles.js';

const WATER_TOP_VY = Math.floor(WATER.LEVEL / V); // the water table; ponds in basins stand higher

// Chunked renderer for the global voxel world (ground + buildings in one grid).
// Chunks stream in around the player and remesh when their voxels change.
const CHUNK = 16; // columns per chunk side (8 m)
const RENDER_RADIUS = 10; // chunks (~80 m; keep scene fog ending inside this)
// Meshing is synchronous main-thread work, so it is budgeted in TIME, not in
// chunks: a fixed count stutters on slow machines (where one chunk can cost more
// than a whole frame) and starves fast ones. At least one chunk is always built
// so streaming can never stall.
const BUILD_BUDGET_MS = 5;

// Cube face templates (outward winding); neighbor offset used for face culling.
const H = V / 2;
const FACES = [
  { n: [1, 0, 0], off: [1, 0, 0], c: [[H, -H, -H], [H, H, -H], [H, H, H], [H, -H, H]] },
  { n: [-1, 0, 0], off: [-1, 0, 0], c: [[-H, -H, H], [-H, H, H], [-H, H, -H], [-H, -H, -H]] },
  { n: [0, 1, 0], off: [0, 1, 0], c: [[-H, H, -H], [-H, H, H], [H, H, H], [H, H, -H]] },
  { n: [0, -1, 0], off: [0, -1, 0], c: [[-H, -H, H], [-H, -H, -H], [H, -H, -H], [H, -H, H]] },
  { n: [0, 0, 1], off: [0, 0, 1], c: [[H, -H, H], [H, H, H], [-H, H, H], [-H, -H, H]] },
  { n: [0, 0, -1], off: [0, 0, -1], c: [[-H, -H, -H], [-H, H, -H], [H, H, -H], [H, -H, -H]] },
];

let _mats = null;
export function materials() {
  if (!_mats) {
    const atlas = getAtlas();
    _mats = {
      atlas,
      // separate earth/wood materials so build view can fade ONLY wood (walls +
      // roofs) while the ground and floor slabs stay opaque
      earthMat: blockMaterial({ roughness: 1 }),
      woodMat: blockMaterial({ roughness: 0.95 }),
      crackMat: new THREE.MeshStandardMaterial({
        map: atlas.tex, transparent: true, depthWrite: false,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      }),
      waterMat: new THREE.MeshStandardMaterial({
        color: 0x3f6fae, transparent: true, opacity: 0.55,
        roughness: 0.15, metalness: 0, depthWrite: false,
        normalMap: getWaterNormal(), normalScale: new THREE.Vector2(0.7, 0.7),
      }),
    };
  }
  return _mats;
}

// UV rects of the crack stages; stage 0 (undamaged) has none, which reads as "no overlay".
let _cracks = null;
const cracks = () => (_cracks ||= Array.from({ length: CRACK_STAGES + 1 }, (_, s) => getAtlas().uv[`crack:${s}`]));

// What lies on a face: `lay` the bottom layer and up to two over it (-1: none), `over` how deep those are at
// the corners, `mark` a road marking (shared/covers.js, whose cell this is). Only the open ground follows the
// true lines. Everything else, a hole in the road too, shows the material of its block. `crisp`: nothing frays,
// there is a kerb.
const NONE = [];
const plain = {}; // material -> its answer, the same object for every face
const only = (m) => (plain[m] ||= { lay: [layerOf(m), -1, -1], over: NONE, mark: null });
export function faceLayers(ci, m, gy, normalY, cell) {
  if (normalY !== 1 || (ci.b && !ci.b.vox.buried)) return only(m);
  if (gy !== ci.tVy || m !== groundMaterial(ci.cover)) return only(m === 'earth' && !ci.cover && gy >= ci.tVy - 1 ? 'grass' : m); // grass is not only skin deep
  const { base, over, mark, crisp } = cell;
  if (!over.length && !mark) return only(base);
  return { lay: [layerOf(base), over[0] ? layerOf(over[0].kind) : -1, over[1] ? layerOf(over[1].kind) : -1], over, mark, crisp };
}

// The ground under the pavements (slabs.js). `covers` leaves them out, or a flat picture of paving would lie
// beside the slabs. Where the road meets one its edge is crisp, as against paving; where a slab was dug up
// the block is bare earth, but for the part of it that is road.
const EARTH = { base: 'earth', over: NONE, mark: null };
function underSlab(vctx, ci, gx, gz, cell) {
  const F = vctx.slabs, kind = F && !ci.b ? F.cell(gx, gz) : OUT;
  if (kind === OUT) return cell;
  const gone = ci.cover === 'paving' && !slabIn(vctx, ci, gx, gz);
  if (!gone && !cell.over.length) return cell;
  // what a slab reaches over, or would without the road
  const at = kind === EDGE ? [0, 1, 2, 3].map((i) => F((gx + (i & 1)) * V, (gz + (i >> 1)) * V)) : [];
  if (gone && at.every((q) => q && q.s > -1e-6)) return EARTH;
  if (gone) return { base: 'earth', over: cell.over, mark: cell.mark, crisp: true };
  return at.length && at.every((q) => q && (q.bare || q.e > 0)) ? { ...cell, base: 'paving', crisp: true } : cell;
}

// Push one axis-aligned quad (4 explicit corners, triangulated a,b,c / a,c,d)
// with a constant normal and dummy UVs — used for variable-height water faces.
function pushQuad(bucket, a, b, c, d, n) {
  const corners = [a, b, c, a, c, d];
  for (const v of corners) {
    bucket.p.push(v[0], v[1], v[2]);
    bucket.n.push(n[0], n[1], n[2]);
    bucket.u.push(0, 0);
  }
}

// Push the 6 corner positions of a face + UVs (into atlas rect) into buffers, for the crack overlay.
function pushFace(positions, normals, uvs, ctr, f, rect, inflate = 0) {
  const [a, bb, c, d] = f.c;
  const corners = [a, bb, c, a, c, d];
  const uvA = [rect.u0, rect.v0], uvB = [rect.u0, rect.v1], uvC = [rect.u1, rect.v1], uvD = [rect.u1, rect.v0];
  const cuv = [uvA, uvB, uvC, uvA, uvC, uvD];
  for (let m = 0; m < 6; m++) {
    const v = corners[m];
    positions.push(ctr.x + v[0] + f.n[0] * inflate, ctr.y + v[1] + f.n[1] * inflate, ctr.z + v[2] + f.n[2] * inflate);
    normals.push(f.n[0], f.n[1], f.n[2]);
    uvs.push(cuv[m][0], cuv[m][1]);
  }
}

function makeGeo(positions, normals, uvs) {
  if (positions.length === 0) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  return geo;
}

// The corners of a face of a block, four for the two triangles. For a top face they are the corners 0, 2, 3
// and 1 of a cell in covers.js.
const TOP = [0, 2, 3, 1];
const blockBucket = () => ({ p: [], n: [], lay: [], i: [], borders: [] }); // borders: [first corner, over, mark] of the few faces that have any
function pushBlockFace(b, ctr, f, { lay, over, mark, crisp }) {
  const at = b.p.length / 3;
  for (let m = 0; m < 4; m++) {
    const v = f.c[m];
    b.p.push(ctr.x + v[0], ctr.y + v[1], ctr.z + v[2]);
    b.n.push(f.n[0], f.n[1], f.n[2], 0);
    b.lay.push(lay[0], lay[1], lay[2], crisp ? 1 : 0);
  }
  // cut along the deeper diagonal, or the corner of a square of paving loses a triangle
  const d = over.length ? over[over.length - 1].d : null;
  if (d || mark) b.borders.push([at, over, mark]);
  if (d && d[1] + d[2] > d[0] + d[3]) b.i.push(at + 1, at + 2, at + 3, at + 1, at + 3, at);
  else b.i.push(at, at + 1, at + 2, at, at + 2, at + 3);
}
function blockGeo(b) {
  if (!b.i.length) return null;
  const n = b.p.length / 3, edge = new Float32Array(n * 2).fill(-9), marks = new Float32Array(n * 4);
  for (const [at, over, mark] of b.borders) for (let m = 0; m < 4; m++) {
    const c = TOP[m];
    over.forEach((o, i) => { edge[(at + m) * 2 + i] = o.d[c]; });
    if (mark) marks.set([mark.across[c], mark.along[c], mark.halfW, mark.halfLen], (at + m) * 4);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(b.p, 3));
  geo.setAttribute('normal', new THREE.Int8BufferAttribute(b.n, 4)); // four bytes each, graphics cards want them aligned
  geo.setAttribute('lay', new THREE.Int8BufferAttribute(b.lay, 4));
  geo.setAttribute('edge', new THREE.BufferAttribute(edge, 2));
  geo.setAttribute('mark', new THREE.BufferAttribute(marks, 4));
  geo.setIndex(n > 65535 ? new THREE.Uint32BufferAttribute(b.i, 1) : new THREE.Uint16BufferAttribute(b.i, 1));
  return geo;
}

export class ChunkedVoxelWorld {
  constructor(scene, vctx, water) {
    this.scene = scene;
    this.vctx = vctx;
    this.covers = coverIndex((vctx.paintList || []).filter((r) => r[4] !== 'paving'), (vctx.lanes || []).map((l) => ({ ...l, walk: 0 })));
    this.water = water || new Map(); // vkey -> fill 1..WATER.MAX (shared ref)
    this.waterTop = Math.max(WATER_TOP_VY, ...(vctx.terrain?.basins || []).map((b) => b.top)); // no water higher than this
    this.chunks = new Map(); // 'cx,cz' -> { earth, wood, crack, water, dirty, built }
    this.health = vctx.health; // vkey -> hp fraction (cracks, and how full the ground is), changed in place
    this.digFloor = new Map(); // 'cx,cz' -> lowest gy dug out in it (see _buildChunk)
    this._buildView = false;
    this._roofless = false;
    this._cut = null; // voxel row from which up buildings are left out (setCutaway)
    this._chunkMs = 0; // running estimate of one chunk's mesh cost (see update)
    this.renderRadius = RENDER_RADIUS; // chunks; adjustable via draw-distance setting
  }

  // Set the ground streaming radius from a distance in metres (the next update()
  // adds/removes chunks to match). Clamped to a sane minimum.
  setRenderDistanceMeters(m) {
    this.renderRadius = Math.max(2, Math.round(m / (CHUNK * V)));
  }

  // Advance the water surface animation (scrolling normal map).
  tickWaterSurface(dt) {
    const n = materials().waterMat.normalMap;
    if (n) {
      n.offset.x += dt * 0.03;
      n.offset.y += dt * 0.021;
    }
  }

  // Stream chunks around the focus position; (re)build a bounded number per call.
  update(pos) {
    const R = this.renderRadius;
    const pcx = Math.floor(pos.x / (CHUNK * V));
    const pcz = Math.floor(pos.z / (CHUNK * V));
    const r2 = R * R;
    for (let dx = -R; dx <= R; dx++) {
      for (let dz = -R; dz <= R; dz++) {
        if (dx * dx + dz * dz > r2) continue;
        const k = `${pcx + dx},${pcz + dz}`;
        if (!this.chunks.has(k)) this.chunks.set(k, { dirty: true, built: false });
      }
    }
    // build/rebuild the nearest dirty chunks first
    const pending = [];
    for (const [k, ch] of this.chunks) {
      if (!ch.dirty) continue;
      const [cx, cz] = k.split(',').map(Number);
      const dx = cx - pcx, dz = cz - pcz;
      pending.push([dx * dx + dz * dz, k, ch, cx, cz]);
    }
    pending.sort((a, b) => a[0] - b[0]);
    const t0 = performance.now();
    for (let i = 0; i < pending.length; i++) {
      const [, , ch, cx, cz] = pending[i];
      // Stop BEFORE a chunk that would blow the budget. The check used to run
      // after the build, so a frame always overshot by one whole chunk — on a
      // weak CPU that single build is long enough to be felt as a hitch. The
      // estimate decays toward the cheap chunks but jumps straight to an
      // expensive one, so it stays on the conservative side.
      if (i > 0 && performance.now() - t0 + this._chunkMs > BUILD_BUDGET_MS) break;
      const t1 = performance.now();
      this._buildChunk(ch, cx, cz);
      this._chunkMs = Math.max(performance.now() - t1, this._chunkMs * 0.9);
      ch.dirty = false;
      ch.built = true;
      this.rebuilt = (this.rebuilt || 0) + 1; // perf counter (stats overlay)
    }
    // drop chunks well outside the radius
    for (const [k, ch] of this.chunks) {
      const [cx, cz] = k.split(',').map(Number);
      if (Math.max(Math.abs(cx - pcx), Math.abs(cz - pcz)) <= R + 1) continue;
      this._disposeChunk(ch);
      this.chunks.delete(k);
    }
  }

  // Mark the chunks containing these vkeys (and border neighbors) for remesh.
  markDirtyByKeys(keys) {
    for (const k of keys) {
      const [gx, gy, gz] = parseVkey(k);
      const cx = Math.floor(gx / CHUNK), cz = Math.floor(gz / CHUNK);
      this._markDirty(cx, cz);
      // Remember how deep digging has reached in this chunk: the mesher skips
      // fully buried voxels, and a dug-out cell is what exposes them.
      if (this.vctx.destroyed.has(k)) {
        const ck = `${cx},${cz}`;
        const cur = this.digFloor.get(ck);
        if (cur === undefined || gy < cur) this.digFloor.set(ck, gy);
      }
      const lx = gx - cx * CHUNK, lz = gz - cz * CHUNK;
      if (lx === 0) this._markDirty(cx - 1, cz);
      if (lx === CHUNK - 1) this._markDirty(cx + 1, cz);
      if (lz === 0) this._markDirty(cx, cz - 1);
      if (lz === CHUNK - 1) this._markDirty(cx, cz + 1);
    }
  }

  // Replace the damaged-voxel map (vkey -> hp fraction); remesh affected chunks.
  setHealth(map) {
    const changed = new Set();
    for (const k of this.health.keys()) if (this.health.get(k) !== map.get(k)) changed.add(k);
    for (const k of map.keys()) if (this.health.get(k) !== map.get(k)) changed.add(k);
    for (const k of changed) { const v = map.get(k); if (v === undefined) this.health.delete(k); else this.health.set(k, v); }
    if (changed.size) this.markDirtyByKeys(changed);
  }

  // Cutaway mode: omit the roof slab of every building entirely, so a top-down
  // camera looks straight into the interior (the /pathdebug page). Unlike build
  // view this leaves the walls fully opaque — on those courses the walls ARE the
  // thing being watched. Remeshes every chunk.
  setRoofless(on) {
    if (this._roofless === !!on) return;
    this._roofless = !!on;
    for (const ch of this.chunks.values()) ch.dirty = true;
  }

  // Open every building at height `y` (and the ground over a buried one), to look at the
  // floor below; null puts them back.
  setCutaway(y) {
    const cut = y === null ? null : Math.round(y / V);
    if (this._cut === cut) return;
    this._cut = cut;
    for (const ch of this.chunks.values()) ch.dirty = true;
  }

  // Build mode: fade walls/roofs (wood) so you can see/place inside buildings.
  // Earth (ground + floor slabs) stays opaque.
  setBuildView(on) {
    this._buildView = on;
    const { woodMat } = materials();
    woodMat.transparent = on;
    woodMat.opacity = on ? 0.35 : 1;
    woodMat.depthWrite = !on;
    woodMat.needsUpdate = true;
  }

  _markDirty(cx, cz) {
    const ch = this.chunks.get(`${cx},${cz}`);
    if (ch) ch.dirty = true;
  }

  // Lowest dug-out cell in this chunk or any of its 8 neighbours (Infinity if
  // nothing here has ever been dug) — a dig one column outside the chunk still
  // uncovers faces just inside it.
  _digFloorNear(cx, cz) {
    if (!this.digFloor.size) return Infinity;
    let lo = Infinity;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const d = this.digFloor.get(`${cx + dx},${cz + dz}`);
        if (d !== undefined && d < lo) lo = d;
      }
    }
    return lo;
  }

  _disposeChunk(ch) {
    for (const m of [ch.earth, ch.wood, ch.crack, ch.water, ch.panes, ch.frames, ch.slabs]) {
      if (!m) continue;
      this.scene.remove(m);
      m.geometry.dispose();
    }
    ch.earth = ch.wood = ch.crack = ch.water = ch.panes = ch.frames = ch.slabs = null;
  }

  _buildChunk(ch, cx, cz) {
    const { earthMat, woodMat, crackMat } = materials();
    const gx0 = cx * CHUNK, gz0 = cz * CHUNK;
    const N = CHUNK + 2; // +1 ring for neighbor face tests
    // resolve building + terrain info once per column (chunk + ring)
    const cols = new Array(N * N);
    // air[i] = lowest cell that CAN be empty in that column: above the terrain
    // surface, or above a building's floor slab (its interior is hollow). Nothing
    // below is ever visible, and columns run all the way down to bedrock
    // (BEDROCK_VY = -24), so this is what keeps the mesher off ~25 buried rows
    // per column instead of testing 7 vkeys each.
    const air = new Int32Array(N * N);
    for (let dz = 0; dz < N; dz++) {
      for (let dx = 0; dx < N; dx++) {
        const ci = columnInfo(this.vctx, gx0 - 1 + dx, gz0 - 1 + dz);
        cols[dz * N + dx] = ci;
        air[dz * N + dx] = (ci.b ? ci.b.vox.baseVy : ci.tVy) + 1;
      }
    }
    // digs punch holes below the surface, so they lower the bound wholesale
    const digFloor = this._digFloorNear(cx, cz);
    // Most chunks were never dug in: no key has to be made for each of their voxels then. (Without any word
    // from markDirtyByKeys the set itself is asked.)
    const { destroyed } = this.vctx, dug = destroyed.size > 0 && (digFloor !== Infinity || !this.digFloor.size);
    // Cutaway: the roof slab (top row of a building's shell) is skipped both as
    // geometry and as an occluder, so the wall tops below it still get their
    // faces instead of a rim of holes.
    const cutaway = (ci, gy) => (this._cut !== null && ci.b && gy >= this._cut) ||
      this._roofless && ci.b && gy === ci.b.vox.baseVy + ci.b.vox.ny - 1;
    const solid = (gx, gy, gz) => {
      const ci = cols[(gz - gz0 + 1) * N + (gx - gx0 + 1)];
      if (gy <= ci.botVy) return true; // bedrock (indestructible)
      if (columnMaterialAt(ci, gx, gy, gz) === null) return false;
      if (cutaway(ci, gy)) return false;
      return !dug || !destroyed.has(vkey(gx, gy, gz));
    };

    const earth = blockBucket(), wood = blockBucket();
    const crack = { p: [], n: [], u: [] };
    const water = { p: [], n: [], u: [] };
    const stages = cracks(), cover = coverField(this.covers, gx0, gz0, CHUNK);
    const ctr = { x: 0, y: 0, z: 0 }; // reused per voxel (pushFace only reads it)
    for (let dz = 0; dz < CHUNK; dz++) {
      for (let dx = 0; dx < CHUNK; dx++) {
        const gx = gx0 + dx, gz = gz0 + dz;
        const i = (dz + 1) * N + (dx + 1);
        const ci = cols[i];
        // A voxel is only visible if one of its 6 neighbours is empty, so start
        // one row below the shallowest empty cell of this column and its four
        // neighbours (or below the deepest dig around here).
        const startVy = Math.max(ci.botVy, Math.min(
          air[i], air[i - 1], air[i + 1], air[i - N], air[i + N], digFloor,
        ) - 1);
        // water cells sit above the terrain, up to the water table or the brim of the highest pond
        if (this.water.size) {
          for (let gy = startVy; gy <= Math.max(ci.topVy, this.waterTop); gy++) {
            const wf = this.water.get(vkey(gx, gy, gz));
            if (wf) this._pushWaterCell(water, gx, gy, gz, wf, solid);
          }
        }
        // nobody sees the ground under a whole slab
        const hidden = ci.cover === 'paving' && this.vctx.slabs?.cell(gx, gz) >= IN && slabIn(this.vctx, ci, gx, gz);
        for (let gy = startVy; gy <= ci.topVy; gy++) {
          const m = columnMaterialAt(ci, gx, gy, gz);
          if (m === null) continue;
          if (cutaway(ci, gy)) continue;
          if (dug && destroyed.has(vkey(gx, gy, gz))) continue;
          ctr.x = (gx + 0.5) * V; ctr.y = (gy + 0.5) * V; ctr.z = (gz + 0.5) * V;
          const bucket = m === 'wood' ? wood : earth;
          const hp = this.health.size ? this.health.get(vkey(gx, gy, gz)) : undefined;
          const crackRect = hp !== undefined ? stages[crackStage(hp)] : null;
          for (const f of FACES) {
            if (hidden && f.n[1] === 1 && gy === ci.tVy) continue;
            if (solid(gx + f.off[0], gy + f.off[1], gz + f.off[2])) continue;
            pushBlockFace(bucket, ctr, f, faceLayers(ci, m, gy, f.n[1], f.n[1] === 1 && gy === ci.tVy ? underSlab(this.vctx, ci, gx, gz, cover(dx, dz)) : null));
            if (crackRect) pushFace(crack.p, crack.n, crack.u, ctr, f, crackRect, 0.01);
          }
        }
      }
    }

    const hpOf = (gx, gz) => this.health.get(slabKey(cols[(gz - gz0 + 1) * N + (gx - gx0 + 1)], gx, gz));
    const slabs = buildSlabs(this.vctx, (gx, gz) => cols[(gz - gz0 + 1) * N + (gx - gx0 + 1)], gx0, gz0, CHUNK, this.health.size ? (gx, gz) => crackStage(hpOf(gx, gz) ?? 1) > 0 : null);
    const paving = layerOf('paving'), { p: top, i: tris } = slabs.tops, first = earth.p.length / 3;
    for (let i = 0; i < top.length; i++) earth.p.push(top[i]);
    for (let i = 0; i < top.length; i += 3) { earth.n.push(0, 1, 0, 0); earth.lay.push(paving, -1, -1, 0); }
    for (let i = 0; i < tris.length; i++) earth.i.push(first + tris[i]);
    for (const { gx, gz, y, polys } of slabs.cracks) {
      const r = stages[crackStage(hpOf(gx, gz))];
      for (const poly of polys) for (let i = 1; i < poly.length - 1; i++) for (const { x, z } of [poly[0], poly[i], poly[i + 1]]) {
        crack.p.push(x, y + 0.004, z); crack.n.push(0, 1, 0);
        crack.u.push(r.u0 + (r.u1 - r.u0) * (x / V - gx), r.v0 + (r.v1 - r.v0) * (z / V - gz));
      }
    }

    this._disposeChunk(ch);
    const stones = stoneGeometry(slabs.stones);
    if (stones) {
      ch.slabs = new THREE.Mesh(stones, stoneMaterial());
      ch.slabs.castShadow = ch.slabs.receiveShadow = true;
      this.scene.add(ch.slabs);
    }
    const earthGeo = blockGeo(earth);
    if (earthGeo) {
      ch.earth = new THREE.Mesh(earthGeo, earthMat);
      ch.earth.receiveShadow = true;
      this.scene.add(ch.earth);
    }
    const woodGeo = blockGeo(wood);
    if (woodGeo) {
      ch.wood = new THREE.Mesh(woodGeo, woodMat);
      ch.wood.castShadow = true;
      ch.wood.receiveShadow = true;
      this.scene.add(ch.wood);
    }
    const crackGeo = makeGeo(crack.p, crack.n, crack.u);
    if (crackGeo) {
      ch.crack = new THREE.Mesh(crackGeo, crackMat);
      this.scene.add(ch.crack);
    }
    const waterGeo = makeGeo(water.p, water.n, water.u);
    if (waterGeo) {
      ch.water = new THREE.Mesh(waterGeo, materials().waterMat);
      ch.water.renderOrder = 2; // draw after opaque + cracks (translucent)
      this.scene.add(ch.water);
    }
    this._buildPanes(ch, gx0, gz0, this._cut !== null || this._roofless ? (gx, gy, gz) => cutaway(cols[(gz - gz0 + 1) * N + (gx - gx0 + 1)], gy) : null);
  }

  // Panes and frames (render/glass.js), as far as the cutaway leaves the walls round them.
  _buildPanes(ch, gx0, gz0, cutaway) {
    const { panes, frames } = buildGlass(this.vctx, gx0, gz0, CHUNK, cutaway), mats = glassMaterials();
    if (panes) {
      ch.panes = new THREE.Mesh(geometryOf(panes), mats.pane);
      ch.panes.renderOrder = 1; // before the water, which has 2
      this.scene.add(ch.panes);
    }
    if (frames) {
      ch.frames = new THREE.Mesh(geometryOf(frames), mats.frame);
      ch.frames.receiveShadow = true;
      this.scene.add(ch.frames);
    }
  }

  // Emit the visible faces of one water cell: a box from the cell floor up to
  // fill/MAX of the cell height. Top face is skipped under another water cell;
  // sides are skipped against solids and against water of equal/higher fill.
  _pushWaterCell(bucket, gx, gy, gz, f, solid) {
    const x0 = gx * V, x1 = x0 + V;
    const z0 = gz * V, z1 = z0 + V;
    const y0 = gy * V, y1 = y0 + (f / WATER.MAX) * V;
    if (!this.water.get(vkey(gx, gy + 1, gz))) {
      pushQuad(bucket, [x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [0, 1, 0]);
    }
    const sideHidden = (nx, nz) => {
      if (solid(nx, gy, nz)) return true;
      return (this.water.get(vkey(nx, gy, nz)) || 0) >= f;
    };
    if (!sideHidden(gx + 1, gz)) {
      pushQuad(bucket, [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1], [1, 0, 0]);
    }
    if (!sideHidden(gx - 1, gz)) {
      pushQuad(bucket, [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [x0, y0, z0], [-1, 0, 0]);
    }
    if (!sideHidden(gx, gz + 1)) {
      pushQuad(bucket, [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [x0, y0, z1], [0, 0, 1]);
    }
    if (!sideHidden(gx, gz - 1)) {
      pushQuad(bucket, [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0], [0, 0, -1]);
    }
    // bottom: only visible when hanging over air (mid-fall)
    if (!solid(gx, gy - 1, gz) && !this.water.get(vkey(gx, gy - 1, gz))) {
      pushQuad(bucket, [x0, y0, z1], [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [0, -1, 0]);
    }
  }
}
