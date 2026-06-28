import * as THREE from 'three';
import { makeContainer, makeStructure } from './assets.js';
import { localToWorld, pointInBuilding } from '@shared/worldgen.js';
import { buildTerrain, rebuildTerrain } from './scene.js';
import { TreeView } from './trees.js';
import { setCraters } from '../craters.js';
import { terrainHeight } from '@shared/terrain.js';
import { V, key, localDims, solidLocal, cellLocalPos, isBuildingSolidAt, raycastVoxel } from '@shared/voxel.js';
import { BLOCK_MATERIALS, materialOf, variantOf, crackStage } from '@shared/blocks.js';
import { getAtlas } from './textures.js';

const EMPTY = new Set();

const WALL_PALETTE = [0xb8a98c, 0xc9bfa8, 0xa89878, 0xd0c4a8];
function hashStr(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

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

let _voxelMat = null, _crackMat = null;
function materials() {
  if (!_voxelMat) {
    const atlas = getAtlas();
    _voxelMat = new THREE.MeshStandardMaterial({ map: atlas.tex, roughness: 0.95 });
    _crackMat = new THREE.MeshStandardMaterial({
      map: atlas.tex, transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
  }
  return { atlas: getAtlas(), voxelMat: _voxelMat, crackMat: _crackMat };
}

// Push the 6 corner positions of a face + UVs (into atlas rect) into buffers.
function pushFace(positions, normals, uvs, ctr, f, rect, inflate = 0) {
  const [a, bb, c, d] = f.c;
  const corners = [a, bb, c, a, c, d];
  // quad UVs matching the a,bb,c,d corner order
  const uvA = [rect.u0, rect.v0], uvB = [rect.u0, rect.v1], uvC = [rect.u1, rect.v1], uvD = [rect.u1, rect.v0];
  const cuv = [uvA, uvB, uvC, uvA, uvC, uvD];
  for (let m = 0; m < 6; m++) {
    const v = corners[m];
    positions.push(ctr.x + v[0] + f.n[0] * inflate, ctr.y + v[1] + f.n[1] * inflate, ctr.z + v[2] + f.n[2] * inflate);
    normals.push(f.n[0], f.n[1], f.n[2]);
    uvs.push(cuv[m][0], cuv[m][1]);
  }
}

// Build ONE merged, textured voxel mesh for a building (exposed faces only).
function buildVoxelMesh(b, destroyed) {
  const dims = localDims(b);
  const { nx, ny, nz } = dims;
  const { atlas, voxelMat } = materials();
  const solid = (i, k, j) => solidLocal(b, i, k, j, dims) && !destroyed.has(key(i, k, j));

  const positions = [], normals = [], uvs = [];
  for (let k = 0; k < ny; k++) {
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        if (!solid(i, k, j)) continue;
        const type = k === 0 ? 'floor' : k === ny - 1 ? 'roof' : 'wall';
        const mat = materialOf(type);
        const variant = variantOf(i, k, j, BLOCK_MATERIALS[mat].variants);
        const rect = atlas.uv[`${mat}:${variant}`];
        const ctr = cellLocalPos(b, i, k, j, dims);
        for (const f of FACES) {
          if (solid(i + f.off[0], k + f.off[1], j + f.off[2])) continue; // hidden face
          pushFace(positions, normals, uvs, ctr, f, rect);
        }
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  const mesh = new THREE.Mesh(geo, voxelMat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.position.set(b.pos.x, b.baseY, b.pos.z);
  mesh.rotation.y = b.rot;
  return mesh;
}

// Build the crack overlay for a building from its damaged-block health map
// (key -> fraction). Returns a mesh or null if nothing is damaged.
function buildCrackMesh(b, destroyed, health) {
  if (!health || health.size === 0) return null;
  const dims = localDims(b);
  const { atlas, crackMat } = materials();
  const solid = (i, k, j) => solidLocal(b, i, k, j, dims) && !destroyed.has(key(i, k, j));
  const positions = [], normals = [], uvs = [];
  for (const [kkey, frac] of health) {
    const stage = crackStage(frac);
    if (stage <= 0) continue;
    const [i, k, j] = kkey.split(',').map(Number);
    if (!solid(i, k, j)) continue;
    const rect = atlas.uv[`crack:${stage}`];
    const ctr = cellLocalPos(b, i, k, j, dims);
    for (const f of FACES) {
      if (solid(i + f.off[0], k + f.off[1], j + f.off[2])) continue;
      pushFace(positions, normals, uvs, ctr, f, rect, 0.01);
    }
  }
  if (positions.length === 0) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  const mesh = new THREE.Mesh(geo, crackMat);
  mesh.position.set(b.pos.x, b.baseY, b.pos.z);
  mesh.rotation.y = b.rot;
  return mesh;
}

// Renders terrain + voxel buildings and keeps structural state in sync.
export class WorldView {
  constructor(scene) {
    this.scene = scene;
    this.buildings = {}; // id -> { mesh, building, marker, destroyed:Set, containers }
    this.structures = {};
    this.structureData = {};
    this.containerPositions = {};
    this.buildingList = [];
    this.seed = 1337;
  }

  buildLayout(layout) {
    this.seed = layout.seed;
    this.terrain = buildTerrain(this.scene, layout.seed);
    this.digSig = '';
    for (const city of layout.cities) {
      for (const b of city.buildings) {
        this.buildingList.push(b);
        const destroyed = new Set();
        const mesh = buildVoxelMesh(b, destroyed);
        this.scene.add(mesh);

        const marker = new THREE.Mesh(
          new THREE.SphereGeometry(0.6, 12, 12),
          new THREE.MeshBasicMaterial({ color: 0x2ecc71 })
        );
        marker.position.set(b.pos.x, b.baseY + b.height + 3.5, b.pos.z);
        this.scene.add(marker);

        const containers = {};
        for (const c of b.containers) {
          const cm = makeContainer(c.type);
          const wp = localToWorld(b, c.lx, c.lz);
          cm.position.set(wp.x, b.baseY + 0.45, wp.z);
          cm.userData = { containerId: c.id, buildingId: b.id, type: c.type };
          this.scene.add(cm);
          containers[c.id] = cm;
          this.containerPositions[c.id] = { x: wp.x, y: b.baseY + 0.45, z: wp.z, buildingId: b.id, type: c.type };
        }
        this.buildings[b.id] = { mesh, crack: null, building: b, marker, destroyed, health: new Map(), containers };
      }
    }
    // solid, destructible trees (deterministic, shared with the server)
    this.treeView = new TreeView(this.scene, layout.seed, this.buildingList);
  }

  // Remesh a building's base voxel mesh from its current destroyed set.
  _remesh(bv) {
    this.scene.remove(bv.mesh);
    bv.mesh.geometry.dispose();
    bv.mesh = buildVoxelMesh(bv.building, bv.destroyed);
    if (this._buildView) this._applyBuildViewTo(bv.mesh, true);
    this.scene.add(bv.mesh);
  }

  // Rebuild a building's crack overlay from its damaged-block health map.
  _remeshCracks(bv) {
    if (bv.crack) { this.scene.remove(bv.crack); bv.crack.geometry.dispose(); bv.crack = null; }
    const m = buildCrackMesh(bv.building, bv.destroyed, bv.health);
    if (m) { bv.crack = m; this.scene.add(m); }
  }

  applyWorld(world) {
    if (world.buildings) {
      for (const [id, bs] of Object.entries(world.buildings)) {
        const bv = this.buildings[id];
        if (!bv) continue;
        bv.safety = bs.safety;
        bv.marker.material.color.setHex(bs.safety === 'safe' ? 0x2ecc71 : 0xe74c3c);
        for (const cs of bs.containers || []) {
          const cm = bv.containers[cs.id];
          if (cm) {
            cm.material = cm.material.clone();
            cm.material.transparent = cs.looted;
            cm.material.opacity = cs.looted ? 0.3 : 1;
            cm.userData.looted = cs.looted;
          }
        }
        // remesh the base when the destroyed-voxel set changed (by content, so a
        // same-length-but-different set still triggers a rebuild)
        const d = bs.destroyed || [];
        const dsig = d.length + '|' + (d.length ? d[d.length - 1] : '');
        const destroyedChanged = dsig !== bv._dsig;
        if (destroyedChanged) {
          bv._dsig = dsig;
          bv.destroyed = new Set(d);
          this._remesh(bv);
        }
        // refresh crack overlay when block health changed (or base remeshed)
        const hsig = (bs.health || []).map((e) => `${e[0]}:${e[1]}`).join('|');
        if (destroyedChanged || hsig !== bv._hsig) {
          bv._hsig = hsig;
          bv.health = new Map(bs.health || []);
          this._remeshCracks(bv);
        }
      }
    }
    if (world.structures) {
      const seen = new Set();
      for (const s of world.structures) {
        seen.add(s.id);
        this.structureData[s.id] = s;
        if (!this.structures[s.id]) {
          const mesh = makeStructure(s.type);
          mesh.position.set(s.x, terrainHeight(s.x, s.z, this.seed), s.z);
          mesh.rotation.y = s.rot || 0;
          mesh.userData.type = s.type;
          mesh.userData.id = s.id;
          this.scene.add(mesh);
          this.structures[s.id] = mesh;
        }
      }
      for (const id of Object.keys(this.structures)) {
        if (!seen.has(id)) {
          this.scene.remove(this.structures[id]);
          delete this.structures[id];
          delete this.structureData[id];
        }
      }
    }
    if (world.destroyedTrees && this.treeView) this.treeView.applyDestroyed(world.destroyedTrees);
    if (world.digs) {
      // signature captures count AND depth (pickaxe hits deepen an existing dig)
      const sig = world.digs.length + ':' + world.digs.reduce((s, d) => s + d.depth, 0).toFixed(2);
      if (sig !== this.digSig) {
        this.digSig = sig;
        setCraters(world.digs);
        if (this.terrain) rebuildTerrain(this.terrain, world.digs);
      }
    }
  }

  isSafe(buildingId) {
    return this.buildings[buildingId]?.safety === 'safe';
  }

  // Is the straight line from a→b blocked by a building voxel? (line-of-sight for
  // interaction, so you can't reach through walls/floors).
  lineBlocked(ax, ay, az, bx, by, bz) {
    const dx = bx - ax, dy = by - ay, dz = bz - az;
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 0.001) return false;
    for (const b of this.buildingList) {
      const bv = this.buildings[b.id];
      const hit = raycastVoxel(b, ax, ay, az, dx, dy, dz, dist - 0.3, bv ? bv.destroyed : EMPTY);
      if (hit) return true;
    }
    return false;
  }

  // Client mirror of World.isSolid: is this cell occupied by a wall voxel or a
  // placed structure? Used to validate build placement.
  cellSolid(x, z) {
    for (const b of this.buildingList) {
      if (!pointInBuilding(b, x, z)) continue;
      const bv = this.buildings[b.id];
      if (isBuildingSolidAt(b, x, z, bv ? bv.destroyed : EMPTY)) return true;
    }
    for (const mesh of Object.values(this.structures)) {
      const t = mesh.userData.type;
      if (t === 'garden') continue;
      const half = (t === 'wall' || t === 'gate') ? 0.35 : 0.7;
      if (Math.abs(x - mesh.position.x) <= half && Math.abs(z - mesh.position.z) <= half) return true;
    }
    return false;
  }

  _applyBuildViewTo(mesh, on) {
    mesh.material = on ? mesh.material.clone() : materials().voxelMat;
    if (on) { mesh.material.transparent = true; mesh.material.opacity = 0.35; mesh.material.depthWrite = false; }
  }

  // In build mode, make building voxels see-through so you can place inside.
  setBuildView(on) {
    this._buildView = on;
    for (const bv of Object.values(this.buildings)) this._applyBuildViewTo(bv.mesh, on);
  }

  pickStructure(raycaster) {
    const meshes = Object.values(this.structures);
    const hits = raycaster.intersectObjects(meshes, true);
    if (!hits.length) return null;
    let o = hits[0].object;
    while (o && o.userData.id === undefined) o = o.parent;
    return o ? o.userData.id : null;
  }

  nearestStructure(x, z, type, range) {
    let best = null;
    let bd = range * range;
    for (const mesh of Object.values(this.structures)) {
      if (mesh.userData.type !== type) continue;
      const dx = x - mesh.position.x;
      const dz = z - mesh.position.z;
      const d = dx * dx + dz * dz;
      if (d < bd) { bd = d; best = mesh; }
    }
    return best;
  }
}
