import * as THREE from 'three';
import { makeContainer, makeStructure } from './assets.js';
import { localToWorld } from '@shared/worldgen.js';
import { TreeView } from './trees.js';
import {
  makeVoxContext,
  buildingBlockedAt,
  raycastVoxel,
  surfaceY,
  groundSupportY,
} from '@shared/voxel.js';
import { ChunkedVoxelWorld } from './voxelworld.js';
import { setGroupFaded } from './models.js';

const DRAW_DIST_DEFAULT = 80; // metres of ground streaming radius (≈ old RENDER_RADIUS 10)
const TREE_MARGIN = 14;       // trees draw slightly further than the ground

// Renders the voxel world (via the chunk manager) + building markers,
// containers, placed structures and trees; keeps structural state in sync.
export class WorldView {
  constructor(scene) {
    this.scene = scene;
    this._drawDist = DRAW_DIST_DEFAULT;
    this.buildings = {}; // id -> { building, marker, containers }
    this.structures = {};
    this.structureData = {};
    this.containerPositions = {};
    this.containerList = []; // same data as an array (hot path: interaction scan)
    this.buildingList = [];
    this.seed = 1337;
    this.destroyed = new Set(); // global destroyed voxel keys (mirrors server)
    this.water = new Map(); // vkey -> fill (mirrors server; deltas via S2C.WATER)
    this._healthSig = '';
  }

  // Full water state from WELCOME.
  setWater(list) {
    this.water.clear();
    for (const [k, f] of list || []) this.water.set(k, f);
    if (this.voxelWorld) this.voxelWorld.markDirtyByKeys(this.water.keys());
  }

  // Water deltas ([[vkey, fill]], fill 0 = removed).
  applyWaterChanges(list) {
    if (!list || !list.length) return;
    const changed = [];
    for (const [k, f] of list) {
      if (f > 0) this.water.set(k, f);
      else this.water.delete(k);
      changed.push(k);
    }
    if (this.voxelWorld) this.voxelWorld.markDirtyByKeys(changed);
  }

  buildLayout(layout) {
    this.seed = layout.seed;
    for (const city of layout.cities) {
      for (const b of city.buildings) {
        this.buildingList.push(b);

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
          const cy = b.baseY + 0.5 + 0.2; // on the floor slab top
          cm.position.set(wp.x, cy, wp.z);
          cm.userData = { containerId: c.id, buildingId: b.id, type: c.type };
          this.scene.add(cm);
          containers[c.id] = cm;
          this.containerPositions[c.id] = { x: wp.x, y: cy, z: wp.z, buildingId: b.id, type: c.type };
          this.containerList.push({ id: c.id, ...this.containerPositions[c.id] });
        }
        this.buildings[b.id] = { building: b, marker, containers };
      }
    }
    // one global voxel context shared with all collision/raycast helpers
    this.vctx = makeVoxContext({ buildings: this.buildingList, seed: this.seed, destroyed: this.destroyed });
    this.voxelWorld = new ChunkedVoxelWorld(this.scene, this.vctx, this.water);
    // solid, destructible trees (deterministic, shared with the server)
    this.treeView = new TreeView(this.scene, layout.seed, this.buildingList);
    this._applyDrawDistance();
  }

  // Set the draw distance (metres of ground); trees draw slightly further and the
  // fog is retuned so the streamed edge still dissolves into the sky.
  setDrawDistance(m) {
    this._drawDist = Math.max(32, m);
    this._applyDrawDistance();
  }

  _applyDrawDistance() {
    const m = this._drawDist;
    if (this.voxelWorld) this.voxelWorld.setRenderDistanceMeters(m);
    if (this.treeView) this.treeView.setRenderDistance(m + TREE_MARGIN);
    if (this.scene.fog) { this.scene.fog.near = m * 0.4; this.scene.fog.far = m * 0.95; }
  }

  // Stream/remesh chunks around the player + advance tree-fall animations
  // (called once per frame).
  update(pos, dt = 0.016) {
    if (this.voxelWorld && pos) {
      this.voxelWorld.update(pos);
      this.voxelWorld.tickWaterSurface(dt);
    }
    if (this.treeView) this.treeView.update(dt, pos);
    if (pos) {
      this._updateTorchShadows(pos, dt);
      this._cullStatics(pos, dt);
    }
  }

  // Hide markers, containers and placed structures beyond the draw distance —
  // the fog swallows them visually, but each one still costs draw calls in the
  // main AND shadow passes. Rechecked ~2x/sec (cheap; nothing here moves).
  _cullStatics(pos, dt) {
    this._cullTimer = (this._cullTimer ?? 0) - dt;
    if (this._cullTimer > 0) return;
    this._cullTimer = 0.5;
    const rb = this._drawDist + 14; // margin: containers sit away from the building center
    const rb2 = rb * rb;
    for (const bv of Object.values(this.buildings)) {
      const b = bv.building;
      const dx = pos.x - b.pos.x, dz = pos.z - b.pos.z;
      const vis = dx * dx + dz * dz < rb2;
      if (bv.marker.visible !== vis) {
        bv.marker.visible = vis;
        for (const cm of Object.values(bv.containers)) cm.visible = vis;
      }
    }
    const rs2 = this._drawDist * this._drawDist;
    for (const mesh of Object.values(this.structures)) {
      const dx = pos.x - mesh.position.x, dz = pos.z - mesh.position.z;
      mesh.visible = dx * dx + dz * dz < rs2;
    }
  }

  // Point-light shadows use cube maps (6 renders each), so only the few torches
  // nearest the viewpoint cast shadows; the rest stay lit but shadowless.
  _updateTorchShadows(pos, dt) {
    const maxShadows = this.torchShadowMax ?? 2; // settings can lower this to 0
    const SHADOW_RANGE2 = 25 * 25; // beyond this a cube shadow is invisible detail
    const torches = [];
    for (const mesh of Object.values(this.structures)) {
      if (mesh.userData.type !== 'torch' || !mesh.userData.torchLight) continue;
      const dx = pos.x - mesh.position.x, dz = pos.z - mesh.position.z;
      torches.push({ light: mesh.userData.torchLight, flame: mesh.userData.torchFlame, d: dx * dx + dz * dz });
    }
    torches.sort((a, b) => a.d - b.d);
    this._flicker = (this._flicker || 0) + dt;
    const wobble = 1 + Math.sin(this._flicker * 11) * 0.08;
    torches.forEach((t, i) => {
      t.light.castShadow = i < maxShadows && t.d < SHADOW_RANGE2;
      t.light.intensity = 14 * wobble; // subtle flame flicker
      if (t.flame) t.flame.material.emissiveIntensity = 2.2 * wobble;
    });
  }

  // Dig-aware ground level (top of the highest solid voxel — the ROOF inside a
  // building footprint).
  surfaceY(x, z) {
    return this.vctx ? surfaceY(this.vctx, x, z) : 0;
  }

  // Ground-LEVEL standing height: floor slab inside a building, terrain outside.
  groundY(x, z) {
    return this.vctx ? groundSupportY(this.vctx, x, z) : 0;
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
          if (cm && cm.userData.looted !== cs.looted) {
            setGroupFaded(cm, cs.looted);
            cm.userData.looted = cs.looted;
          }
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
          mesh.position.set(s.x, this.groundY(s.x, s.z), s.z);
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
    if (world.vox && this.voxelWorld) {
      // diff the destroyed list against our set; mutate IN PLACE (vctx holds it)
      const next = new Set(world.vox.destroyed || []);
      const changed = [];
      for (const k of next) if (!this.destroyed.has(k)) { this.destroyed.add(k); changed.push(k); }
      for (const k of this.destroyed) if (!next.has(k)) { this.destroyed.delete(k); changed.push(k); }
      if (changed.length) this.voxelWorld.markDirtyByKeys(changed);
      // damaged-voxel cracks (signature-gated: entries are [vkey, frac])
      const health = world.vox.health || [];
      const sig = health.map((e) => `${e[0]}:${e[1]}`).join('|');
      if (sig !== this._healthSig) {
        this._healthSig = sig;
        this.voxelWorld.setHealth(new Map(health));
      }
    }
  }

  isSafe(buildingId) {
    return this.buildings[buildingId]?.safety === 'safe';
  }

  // Is the straight line from a→b blocked by a solid voxel? (line-of-sight for
  // interaction, so you can't reach through walls/floors/ground.)
  lineBlocked(ax, ay, az, bx, by, bz) {
    if (!this.vctx) return false;
    const dx = bx - ax, dy = by - ay, dz = bz - az;
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 0.001) return false;
    return !!raycastVoxel(this.vctx, ax, ay, az, dx, dy, dz, dist - 0.3);
  }

  // Client mirror of World.isSolid: is this cell occupied by a wall voxel or a
  // placed structure? Used to validate build placement.
  cellSolid(x, z) {
    if (this.vctx && buildingBlockedAt(this.vctx, x, z)) return true;
    for (const mesh of Object.values(this.structures)) {
      const t = mesh.userData.type;
      if (t === 'garden' || t === 'torch') continue; // walkable
      const half = (t === 'wall' || t === 'gate') ? 0.35 : 0.7;
      if (Math.abs(x - mesh.position.x) <= half && Math.abs(z - mesh.position.z) <= half) return true;
    }
    return false;
  }

  // In build mode, make walls/roofs see-through so you can place inside.
  setBuildView(on) {
    if (this.voxelWorld) this.voxelWorld.setBuildView(on);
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
