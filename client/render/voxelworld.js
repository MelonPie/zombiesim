import * as THREE from 'three';
import {
  V,
  vkey,
  parseVkey,
  columnInfo,
  columnMaterialAt,
  isGround,
  BEDROCK_Y,
} from '@shared/voxel.js';
import { CRACK_STAGES, crackStage } from '@shared/blocks.js';
import { coverIndex, coverField, bedOf, withBed } from '@shared/covers.js';
import { WATER } from '@shared/constants.js';
import { rawHeight, openHeight } from '@shared/smooth.js';
import { buildGlass, geometryOf, glassMaterials } from './glass.js';
import { getAtlas, getWaterNormal } from './textures.js';
import { slabKey, slabIn, IN } from '@shared/slabs.js';
import { buildGround, faceLayers, groundLeaves } from './groundMesh.js';
import { buildSlabs, stoneGeometry, stoneMaterial } from './slabMesh.js';
import { blockMaterial } from './blockMaterial.js';
import { layerOf } from './tiles.js';

const WATER_TOP_VY = Math.floor(WATER.LEVEL / V); // the water table; ponds in basins stand higher

// Chunked renderer for the global voxel world (ground + buildings in one grid).
// Chunks stream in around the player and remesh when their voxels change.
const BANK = 3; // cells the water reaches under a bank at most (see _shores)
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

export { faceLayers };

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

// Blocks of buildings; the ground is made in groundMesh.js, in the same form. Four corners for the two triangles of a face.
const blockBucket = () => ({ p: [], n: [], lay: [], i: [], borders: [] });
function pushBlockFace(b, ctr, f, { lay }) {
  const at = b.p.length / 3;
  for (let m = 0; m < 4; m++) {
    const v = f.c[m];
    b.p.push(ctr.x + v[0], ctr.y + v[1], ctr.z + v[2]);
    b.n.push(f.n[0] * 127, f.n[1] * 127, f.n[2] * 127, 0);
    b.lay.push(lay[0], lay[1], lay[2], 0);
  }
  b.i.push(at, at + 1, at + 2, at, at + 2, at + 3);
}
function blockGeo(b) {
  if (!b.i.length) return null;
  const n = b.p.length / 3, edge = new Float32Array(n * 2).fill(-9), marks = new Float32Array(n * 4);
  for (const e of b.borders) {
    edge[e[0] * 2] = e[1]; edge[e[0] * 2 + 1] = e[2];
    for (let m = 3; m < e.length; m++) marks[e[0] * 4 + m - 3] = e[m];
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(b.p, 3));
  geo.setAttribute('normal', new THREE.Int8BufferAttribute(b.n, 4, true)); // -127 to 127; four bytes each, graphics cards want them aligned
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
    this.bed = bedOf(vctx.terrain); // dirt under ponds and lakes
    this.water = water || new Map(); // vkey -> fill 1..WATER.MAX (shared ref)
    this.waterTop = Math.max(WATER_TOP_VY, ...(vctx.terrain?.basins || []).map((b) => b.top)); // no water higher than this
    this.chunks = new Map(); // 'cx,cz' -> { earth, wood, crack, water, dirty, built }
    this.wet = new Set(); // 'cx,cz' of the chunks with water in them; one that dried up may stay
    this._wetFrom(this.water.keys());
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

  // How much of the ground within the draw distance is built.
  progress() {
    let done = 0;
    for (const ch of this.chunks.values()) if (!ch.dirty) done++;
    return { done, total: this.chunks.size };
  }

  // Stream chunks around the focus position; (re)build as many per call as fit into `budget` ms.
  update(pos, budget = BUILD_BUDGET_MS) {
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
      if (i > 0 && performance.now() - t0 + this._chunkMs > budget) break;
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

  _wetFrom(keys) {
    let last = '';
    for (const k of keys) { const [gx, , gz] = parseVkey(k), c = `${Math.floor(gx / CHUNK)},${Math.floor(gz / CHUNK)}`; if (c !== last) this.wet.add(last = c); }
  }

  // Mark the chunks containing these vkeys (and border neighbors) for remesh.
  markDirtyByKeys(keys) {
    keys = [...keys]; // (of a map, for one: to be read once)
    if (this.water.size) this._wetFrom(keys.filter((k) => this.water.has(k)));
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
      // the smooth ground reaches over the corner as well
      if ((lx === 0 || lx === CHUNK - 1) && (lz === 0 || lz === CHUNK - 1)) this._markDirty(cx + (lx ? 1 : -1), cz + (lz ? 1 : -1));
    }
  }

  // Replace the damaged-voxel map (vkey -> hp fraction); remesh affected chunks. Returns the keys that changed.
  setHealth(map) {
    const changed = new Set();
    for (const k of this.health.keys()) if (this.health.get(k) !== map.get(k)) changed.add(k);
    for (const k of map.keys()) if (this.health.get(k) !== map.get(k)) changed.add(k);
    for (const k of changed) { const v = map.get(k); if (v === undefined) this.health.delete(k); else this.health.set(k, v); }
    if (changed.size) this.markDirtyByKeys(changed);
    return changed;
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

    // Is a face of a building shut from sight? The ground in front of it only does that where it reaches up to its edge.
    const covered = (gx, gy, gz, f) => {
      if (!solid(gx, gy, gz)) return false;
      const ci = cols[(gz - gz0 + 1) * N + (gx - gx0 + 1)];
      return !isGround(ci, gx, gy, gz) || !groundLeaves(this.vctx, gx, gz, -f.off[0], -f.off[2], (gy + 1) * V);
    };

    const crack = { p: [], n: [], u: [] };
    const water = { p: [], n: [], u: [] };
    const wet = this.wet.has(`${cx},${cz}`);
    if (wet || [-1, 0, 1].some((i) => [-1, 0, 1].some((j) => this.wet.has(`${cx + i},${cz + j}`)))) this._shores(water, cx, cz, digFloor);
    const stages = cracks();
    // nobody sees the ground under a whole slab
    const hidden = this.vctx.slabs && ((dx, dz) => { const ci = cols[(dz + 1) * N + dx + 1]; return ci.cover === 'paving' && this.vctx.slabs.cell(gx0 + dx, gz0 + dz) >= IN && slabIn(this.vctx, ci, gx0 + dx, gz0 + dz); });
    const earth = buildGround(this.vctx, (gx, gz) => cols[(gz - gz0 + 1) * N + (gx - gx0 + 1)], gx0, gz0, CHUNK, { covers: withBed(coverField(this.covers, gx0, gz0, CHUNK), this.bed, gx0, gz0), bed: this.bed, cut: this._cut !== null || this._roofless ? cutaway : null, hidden });
    const wood = blockBucket();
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
        if (wet) {
          for (let gy = startVy; gy <= Math.max(ci.topVy, this.waterTop); gy++) {
            const wf = this.water.get(vkey(gx, gy, gz));
            if (wf) this._pushWaterCell(water, gx, gy, gz, wf, solid);
          }
        }
        if (!ci.b) continue; // the ground is made below, as a whole
        for (let gy = Math.max(startVy, ci.b.vox.baseVy); gy <= ci.topVy; gy++) {
          const m = columnMaterialAt(ci, gx, gy, gz);
          if (m === null) continue;
          if (cutaway(ci, gy)) continue;
          if (dug && destroyed.has(vkey(gx, gy, gz))) continue;
          if (isGround(ci, gx, gy, gz)) continue;
          ctr.x = (gx + 0.5) * V; ctr.y = (gy + 0.5) * V; ctr.z = (gz + 0.5) * V;
          const bucket = m === 'wood' ? wood : earth;
          const hp = this.health.size ? this.health.get(vkey(gx, gy, gz)) : undefined;
          const crackRect = hp !== undefined ? stages[crackStage(hp)] : null;
          for (const f of FACES) {
            if (covered(gx + f.off[0], gy + f.off[1], gz + f.off[2], f)) continue;
            pushBlockFace(bucket, ctr, f, faceLayers(ci, m, gy, 0, null));
            if (crackRect) pushFace(crack.p, crack.n, crack.u, ctr, f, crackRect, 0.01);
          }
        }
      }
    }

    const hpOf = (gx, gz) => this.health.get(slabKey(cols[(gz - gz0 + 1) * N + (gx - gx0 + 1)], gx, gz));
    const slabs = buildSlabs(this.vctx, (gx, gz) => cols[(gz - gz0 + 1) * N + (gx - gx0 + 1)], gx0, gz0, CHUNK, this.health.size ? (gx, gz) => crackStage(hpOf(gx, gz) ?? 1) > 0 : null);
    const paving = layerOf('paving'), { p: top, n: up, i: tris } = slabs.tops, first = earth.p.length / 3;
    for (let i = 0; i < top.length; i++) earth.p.push(top[i]);
    for (let i = 0; i < top.length; i += 3) { earth.n.push(Math.round(up[i] * 127), Math.round(up[i + 1] * 127), Math.round(up[i + 2] * 127), 0); earth.lay.push(paving, -1, -1, 0); }
    for (let i = 0; i < tris.length; i++) earth.i.push(first + tris[i]);
    for (const { gx, gz, polys } of slabs.cracks) {
      const r = stages[crackStage(hpOf(gx, gz))];
      for (const poly of polys) for (let i = 1; i < poly.length - 1; i++) for (const { x, y, z } of [poly[0], poly[i], poly[i + 1]]) {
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

  // A bank slopes and the water ends at blocks, which would leave a rim of air: its top goes on under the bank, one cell,
  // and one more for every cell whose ground is lower than the water, up to BANK of them.
  _shores(bucket, cx, cz, digFloor) {
    const { vctx } = this, gx0 = cx * CHUNK, gz0 = cz * CHUNK, S = CHUNK + 2 * BANK, tops = new Map(); // column -> [row, height] of open water
    for (let dz = -BANK; dz < CHUNK + BANK; dz++) for (let dx = -BANK; dx < CHUNK + BANK; dx++) {
      const gx = gx0 + dx, gz = gz0 + dz, from = Math.min(Math.floor(rawHeight(vctx, gx, gz) / V) + 1, digFloor);
      for (let gy = this.waterTop; gy >= from; gy--) { const f = this.water.get(vkey(gx, gy, gz)); if (f) { tops.set((dz + BANK) * S + dx + BANK, [gy, (gy + f / WATER.MAX) * V]); break; } }
    }
    if (!tops.size) return;
    let edge = [...tops];
    const under = new Map(tops), low = Math.floor(BEDROCK_Y / V);
    for (let step = 0; step < BANK; step++) {
      const next = [];
      for (const [at, [gy, y]] of edge) for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
        const dx = (at % S) + i - BANK, dz = Math.floor(at / S) + j - BANK, k = (dz + BANK) * S + dx + BANK;
        if (dx < -BANK || dz < -BANK || dx >= CHUNK + BANK || dz >= CHUNK + BANK || under.has(k)) continue;
        const gx = gx0 + dx, gz = gz0 + dz, ci = columnInfo(vctx, gx, gz);
        if (gy <= low || ci.b || gy > ci.tVy || vctx.destroyed.has(vkey(gx, gy, gz))) continue;
        under.set(k, null);
        if (dx >= 0 && dz >= 0 && dx < CHUNK && dz < CHUNK) { const x0 = gx * V, z0 = gz * V; pushQuad(bucket, [x0, y, z0], [x0, y, z0 + V], [x0 + V, y, z0 + V], [x0 + V, y, z0], [0, 1, 0]); }
        if (openHeight(vctx, (gx + 0.5) * V, (gz + 0.5) * V) < y) next.push([k, [gy, y]]);
      }
      edge = next;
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
