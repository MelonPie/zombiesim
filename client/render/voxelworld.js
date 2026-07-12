import * as THREE from 'three';
import {
  V,
  vkey,
  parseVkey,
  columnInfo,
  columnMaterialAt,
} from '@shared/voxel.js';
import { BLOCK_MATERIALS, variantOf, crackStage } from '@shared/blocks.js';
import { WATER } from '@shared/constants.js';
import { getAtlas, getWaterNormal } from './textures.js';

const WATER_TOP_VY = Math.floor(WATER.LEVEL / V); // water never rises above the table

// Chunked renderer for the global voxel world (ground + buildings in one grid).
// Chunks stream in around the player and remesh when their voxels change.
const CHUNK = 16; // columns per chunk side (8 m)
const RENDER_RADIUS = 10; // chunks (~80 m; keep scene fog ending inside this)
const BUILD_BUDGET = 3; // (re)meshes per frame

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
      earthMat: new THREE.MeshStandardMaterial({ map: atlas.tex, roughness: 1 }),
      woodMat: new THREE.MeshStandardMaterial({ map: atlas.tex, roughness: 0.95 }),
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

// Push the 6 corner positions of a face + UVs (into atlas rect) into buffers.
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

export class ChunkedVoxelWorld {
  constructor(scene, vctx, water) {
    this.scene = scene;
    this.vctx = vctx;
    this.water = water || new Map(); // vkey -> fill 1..WATER.MAX (shared ref)
    this.chunks = new Map(); // 'cx,cz' -> { earth, wood, crack, water, dirty, built }
    this.health = new Map(); // vkey -> hp fraction (for crack overlay)
    this._buildView = false;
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
    for (let i = 0; i < Math.min(BUILD_BUDGET, pending.length); i++) {
      const [, , ch, cx, cz] = pending[i];
      this._buildChunk(ch, cx, cz);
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
      const [gx, , gz] = parseVkey(k);
      const cx = Math.floor(gx / CHUNK), cz = Math.floor(gz / CHUNK);
      this._markDirty(cx, cz);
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
    this.health = map;
    if (changed.size) this.markDirtyByKeys(changed);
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

  _disposeChunk(ch) {
    for (const m of [ch.earth, ch.wood, ch.crack, ch.water]) {
      if (!m) continue;
      this.scene.remove(m);
      m.geometry.dispose();
    }
    ch.earth = ch.wood = ch.crack = ch.water = null;
  }

  _buildChunk(ch, cx, cz) {
    const { atlas, earthMat, woodMat, crackMat } = materials();
    const gx0 = cx * CHUNK, gz0 = cz * CHUNK;
    const N = CHUNK + 2; // +1 ring for neighbor face tests
    // resolve building + terrain info once per column (chunk + ring)
    const cols = new Array(N * N);
    for (let dz = 0; dz < N; dz++) {
      for (let dx = 0; dx < N; dx++) {
        cols[dz * N + dx] = columnInfo(this.vctx, gx0 - 1 + dx, gz0 - 1 + dz);
      }
    }
    const solid = (gx, gy, gz) => {
      const ci = cols[(gz - gz0 + 1) * N + (gx - gx0 + 1)];
      if (gy <= ci.botVy) return true; // bedrock (indestructible)
      if (columnMaterialAt(ci, gx, gy, gz) === null) return false;
      return !this.vctx.destroyed.has(vkey(gx, gy, gz));
    };

    const earth = { p: [], n: [], u: [] };
    const wood = { p: [], n: [], u: [] };
    const crack = { p: [], n: [], u: [] };
    const water = { p: [], n: [], u: [] };
    for (let dz = 0; dz < CHUNK; dz++) {
      for (let dx = 0; dx < CHUNK; dx++) {
        const gx = gx0 + dx, gz = gz0 + dz;
        const ci = cols[(dz + 1) * N + (dx + 1)];
        // water cells sit above the terrain, up to the water table
        for (let gy = ci.botVy; gy <= Math.max(ci.topVy, WATER_TOP_VY); gy++) {
          const wf = this.water.get(vkey(gx, gy, gz));
          if (wf) this._pushWaterCell(water, gx, gy, gz, wf, solid);
        }
        for (let gy = ci.botVy; gy <= ci.topVy; gy++) {
          const m = columnMaterialAt(ci, gx, gy, gz);
          if (m === null) continue;
          const k = vkey(gx, gy, gz);
          if (this.vctx.destroyed.has(k)) continue;
          const ctr = { x: (gx + 0.5) * V, y: (gy + 0.5) * V, z: (gz + 0.5) * V };
          const rect = atlas.uv[`${m}:${variantOf(gx, gy, gz, BLOCK_MATERIALS[m].variants)}`];
          // natural surface tops get grass (not dug-out pit floors deep below)
          const grassRect = (m === 'earth' && !ci.b && gy >= ci.tVy - 1)
            ? atlas.uv[`grass:${variantOf(gx, gy, gz, 3)}`] : null;
          const bucket = m === 'wood' ? wood : earth;
          const hp = this.health.get(k);
          const crackRect = hp !== undefined ? atlas.uv[`crack:${crackStage(hp)}`] : null;
          for (const f of FACES) {
            if (solid(gx + f.off[0], gy + f.off[1], gz + f.off[2])) continue;
            const r = grassRect && f.n[1] === 1 ? grassRect : rect;
            pushFace(bucket.p, bucket.n, bucket.u, ctr, f, r);
            if (crackRect) pushFace(crack.p, crack.n, crack.u, ctr, f, crackRect, 0.01);
          }
        }
      }
    }

    this._disposeChunk(ch);
    const earthGeo = makeGeo(earth.p, earth.n, earth.u);
    if (earthGeo) {
      ch.earth = new THREE.Mesh(earthGeo, earthMat);
      ch.earth.receiveShadow = true;
      this.scene.add(ch.earth);
    }
    const woodGeo = makeGeo(wood.p, wood.n, wood.u);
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
