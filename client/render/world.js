import * as THREE from 'three';
import { makeContainer, makeStructure, makeDoor } from './assets.js';
import { makeCar } from './car.js';
import { initContainer } from './container.js';
import { CAR } from '@shared/cars.js';
import { localToWorld, containerY } from '@shared/worldgen.js';
import { makeWater, makeSteeple } from './village.js';
import { TreeView } from './trees.js';
import {
  makeVoxContext,
  buildingBlockedAt,
  raycastVoxel,
  surfaceY,
  groundSupportY,
  ceilingY,
  solidVoxel,
} from '@shared/voxel.js';
import { ChunkedVoxelWorld } from './voxelworld.js';
import { setContainerOpen, tickContainer } from './container.js';
import { VIEWMODEL_LAYER } from './viewmodel.js';
import { tickFlames } from './flame.js';
import { structHalf, STRUCTURES, POWER } from '@shared/constants.js';
import { isPowered } from '@shared/power.js';

const DRAW_DIST_DEFAULT = 80; // metres of ground streaming radius (≈ old RENDER_RADIUS 10)
const TREE_MARGIN = 14;       // trees draw slightly further than the ground

// Torch lighting runs on a FIXED-SIZE POOL of point lights that gets re-pointed
// at the nearest torches, instead of one light per planted torch.
//
// three.js bakes the light COUNT into every material's shader program, so any
// scene where lights come and go — torches streaming past the draw distance,
// shadow casters being budgeted per frame — makes the renderer link a brand new
// program for EVERY material each time the count changes. Each link is a
// synchronous driver stall of a few ms to tens of ms on weak GPUs: measured on a
// walk past a dozen planted torches, the program count climbed 17 -> 176, which
// is what report nguor felt as "occasional micro lags". With a pool the count is
// constant, so the programs are compiled once and reused; as a bonus the
// per-pixel lighting cost no longer grows with every torch the players plant.
// Torches and ceiling lamps share the POINT pool; floodlights need a cone, so
// they get their own (equally fixed) SPOT pool.
const POINT_LIGHT_POOL = 6;
const SPOT_LIGHT_POOL = 2;
const TORCH_LIGHT_RANGE = 11; // m (matches the old per-torch light)
const LIGHT_REFRESH = 0.25;   // s between nearest-emitter rescans (nothing here moves)

// Turn a container's front (+Z) away from the wall it stands nearest to, so its
// doors open into the room.
function containerYaw(b, c) {
  const toX = b.size.w / 2 - Math.abs(c.lx), toZ = b.size.d / 2 - Math.abs(c.lz);
  const local = toX < toZ ? (c.lx > 0 ? -Math.PI / 2 : Math.PI / 2) : (c.lz > 0 ? Math.PI : 0);
  return local - b.rot;
}

// Renders the voxel world (via the chunk manager) + building markers,
// containers, placed structures and trees; keeps structural state in sync.
export class WorldView {
  constructor(scene) {
    this.scene = scene;
    this._drawDist = DRAW_DIST_DEFAULT;
    this.buildings = {}; // id -> { building, marker, containers }
    this.structures = {};
    this.structureData = {};
    this.doors = {}; // id -> hinged mesh group
    this.doorData = {}; // id -> last server state (interaction scan)
    this.turningTowers = new Set(); // sentry guns swinging onto a target
    this.movingContainers = new Set(); // doors and lids mid-swing
    this.lifting = new Set(); // shutters on their way up or down
    this.containerPositions = {};
    this.containerList = []; // same data as an array (hot path: interaction scan)
    this.buildingList = [];
    this.seed = 1337;
    this.destroyed = new Set(); // global destroyed voxel keys (mirrors server)
    this.water = new Map(); // vkey -> fill (mirrors server; deltas via S2C.WATER)
    this._healthSig = '';
    this._roofless = false;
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
    this._cars = [];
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
          const cm = c.car ? initContainer(makeCar(c.car.look)) : makeContainer(c.type);
          const wp = c.wx !== undefined ? { x: c.wx, z: c.wz } : localToWorld(b, c.lx, c.lz);
          const cy = containerY(b, c); // the top of the floor it stands on
          if (c.car) { // the body stands in the street, the boot is where it is searched
            cm.position.set(c.car.x, c.car.y, c.car.z);
            cm.rotation.y = c.car.rot;
            this._cars.push(cm);
          } else {
            cm.position.set(wp.x, cy, wp.z);
            cm.rotation.y = c.rot ?? containerYaw(b, c);
          }
          Object.assign(cm.userData, { containerId: c.id, buildingId: b.id, type: c.type });
          this.scene.add(cm);
          containers[c.id] = cm;
          this.containerPositions[c.id] = { x: wp.x, y: cy, z: wp.z, buildingId: b.id, type: c.type };
          this.containerList.push({ id: c.id, ...this.containerPositions[c.id] });
        }
        this.buildings[b.id] = { building: b, marker, containers };
      }
    }
    // one global voxel context shared with all collision/raycast helpers
    // (layout.terrain = optional per-map terrain modifier, e.g. the horde hill)
    this.vctx = makeVoxContext({ buildings: this.buildingList, seed: this.seed, destroyed: this.destroyed, terrain: layout.terrain, paint: layout.paint, lanes: layout.lanes });
    this.voxelWorld = new ChunkedVoxelWorld(this.scene, this.vctx, this.water);
    this.waters = layout.waters || []; this.areas = layout.areas || [];
    for (const w of this.waters) this.scene.add(makeWater(w, this.groundY(w.x, w.z))); // a pond, a lake
    for (const b of this.buildingList) if (b.kind === 'church') this.scene.add(makeSteeple(b));
    // a car on a slope leans with it
    for (const cm of this._cars) {
      const { x, z } = cm.position, s = Math.sin(cm.rotation.y), c = Math.cos(cm.rotation.y);
      const h = (a, b) => this.groundY(x + s * a + c * b, z + c * a - s * b);
      const front = h(CAR.L * 0.35, 0), back = h(-CAR.L * 0.35, 0), left = h(0, CAR.W * 0.4), right = h(0, -CAR.W * 0.4);
      cm.position.y = (front + back + left + right) / 4;
      cm.rotation.order = 'YXZ';
      cm.rotation.x = -Math.atan2(front - back, CAR.L * 0.7);
      cm.rotation.z = Math.atan2(left - right, CAR.W * 0.8);
    }
    if (this._roofless) this.voxelWorld.setRoofless(true);
    // solid, destructible trees (deterministic, shared with the server);
    // treeless maps (horde arena) skip the whole view
    this.treeView = layout.trees === false ? null : new TreeView(this.scene, layout.seed, this.buildingList, Array.isArray(layout.trees) ? layout.trees : null, Array.isArray(layout.trees) ? layout.terrain : undefined);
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

  // Trees, furniture, containers and people only this far, if nearer than the ground (null: the same):
  // for a camera that looks down and knows how far it sees.
  setDetailDistance(m) { if (m === this.detailDist) return; this.detailDist = m; this._cullTimer = 0; this.treeView?.setRenderDistance(Math.min(this._drawDist + TREE_MARGIN, m ?? Infinity)); }

  // Stream/remesh chunks around the player + advance tree-fall animations
  // (called once per frame).
  update(pos, dt = 0.016) {
    if (this.voxelWorld && pos) {
      this.voxelWorld.update(pos);
      this.voxelWorld.tickWaterSurface(dt);
    }
    if (this.treeView) this.treeView.update(dt, pos);
    tickFlames(dt);
    this._turnTurrets(dt);
    for (const cm of this.movingContainers) if (!tickContainer(cm, dt)) this.movingContainers.delete(cm);
    for (const l of this.lifting) {
      const left = l.userData.to - l.position.y, go = dt * (left > 0 ? 1.8 : 4.5); // up by the winch, down by its weight
      if (Math.abs(left) <= go) { l.position.y = l.userData.to; this.lifting.delete(l); } else l.position.y += Math.sign(left) * go;
      l.visible = l.position.y < 2.65;
    }
    // door swing animation toward the last server state
    for (const g of Object.values(this.doors)) {
      const target = g.userData.targetRot ?? g.userData.rot ?? 0;
      if (Math.abs((g.userData.rot ?? target) - target) > 0.001) {
        g.userData.rot += (target - g.userData.rot) * Math.min(1, dt * 8);
        g.rotation.y = g.userData.rot;
      }
    }
    if (pos) {
      this._updateLights(pos, dt);
      this._cullStatics(pos, dt);
    }
  }

  // A tower fired: remember which way, its gun swings round in _turnTurrets.
  aimTower(from, to) {
    for (const mesh of Object.values(this.structures)) {
      if (mesh.userData.type !== 'tower' || Math.hypot(mesh.position.x - from.x, mesh.position.z - from.z) > 0.6) continue;
      mesh.userData.aim = Math.atan2(to.x - from.x, to.z - from.z) - mesh.rotation.y;
      this.turningTowers.add(mesh);
      return;
    }
  }

  _turnTurrets(dt) {
    for (const mesh of this.turningTowers) {
      const gun = mesh.userData.turret;
      if (!gun) continue; // model still loading
      const d = Math.atan2(Math.sin(mesh.userData.aim - gun.rotation.y), Math.cos(mesh.userData.aim - gun.rotation.y)); // the short way round
      gun.rotation.y += Math.sign(d) * Math.min(Math.abs(d), dt * 9);
      if (Math.abs(d) < 0.01) this.turningTowers.delete(mesh);
    }
  }

  // Hide markers, containers and placed structures beyond the draw distance —
  // the fog swallows them visually, but each one still costs draw calls in the
  // main AND shadow passes. Rechecked ~2x/sec (cheap; nothing here moves).
  _cullStatics(pos, dt) {
    this._cullTimer = (this._cullTimer ?? 0) - dt;
    if (this._cullTimer > 0) return;
    this._cullTimer = 0.5;
    const detail = Math.min(this._drawDist, this.detailDist ?? Infinity);
    const rb = detail + 14; // margin: containers sit away from the building center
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
    const rs2 = detail * detail;
    for (const mesh of Object.values(this.structures)) {
      const dx = pos.x - mesh.position.x, dz = pos.z - mesh.position.z;
      mesh.visible = dx * dx + dz * dz < rs2;
    }
    for (const g of Object.values(this.doors)) {
      const dx = pos.x - g.position.x, dz = pos.z - g.position.z;
      g.visible = dx * dx + dz * dz < rs2;
    }
  }

  // How many pooled point lights cast (cube map) shadows — 6 renders each, so
  // the graphics setting can turn them down; the spots follow the same switch
  // (one pass each). This changes the program cache key, so it must stay a
  // settings-only action and never be driven per frame.
  setTorchShadows(n) {
    this.torchShadowMax = n;
    for (const [i, l] of (this._pointLights || []).entries()) l.castShadow = i < n;
    for (const l of this._spotLights || []) l.castShadow = n > 0;
  }

  // Street lamps burn after dark only (/longsim; without this call always).
  setDark(dark) { if (dark !== this.dark) { this.dark = dark; this._lightTimer = 0; } }

  // The shadows of the lamps one at a time, called for every shadow frame (`turn` counts them): each is
  // six renders of all that stands round it, and in /longsim two of them stand right at the house. By
  // day (`night` false) only when a lamp of the pool has moved to another place. Touches neither the
  // number of lights nor `castShadow`, so nothing is compiled again.
  paceLampShadows(turn, night) {
    const casting = (this._pointLights || []).filter((l) => l.castShadow);
    casting.forEach((l, i) => {
      const at = `${l.position.x.toFixed(1)},${l.position.z.toFixed(1)}`, moved = l.userData.shadowAt !== at;
      l.shadow.autoUpdate = false;
      if (moved || (night && turn % casting.length === i)) { l.shadow.needsUpdate = true; l.userData.shadowAt = at; }
    });
  }

  // Create a light pool. Deferred until an emitter of that kind is actually in
  // the world so a world without any (the horde arena, a fresh map) pays
  // nothing for it — that keeps the light-count changes of a session down to
  // one per pool, each happening once.
  _ensurePointPool() {
    if (this._pointLights) return;
    this._pointLights = [];
    for (let i = 0; i < POINT_LIGHT_POOL; i++) {
      const l = new THREE.PointLight(0xffa64d, 0, TORCH_LIGHT_RANGE, 2);
      l.layers.enable(VIEWMODEL_LAYER); // also lights the in-hand weapon pass
      l.shadow.mapSize.set(256, 256); // cube shadow = 6 passes; keep them tiny
      l.shadow.bias = -0.005;
      l.shadow.camera.near = 0.15;
      l.castShadow = i < (this.torchShadowMax ?? 2);
      this.scene.add(l);
      this._pointLights.push(l);
    }
  }

  _ensureSpotPool() {
    if (this._spotLights) return;
    this._spotLights = [];
    for (let i = 0; i < SPOT_LIGHT_POOL; i++) {
      const l = new THREE.SpotLight(0xfff8e1, 0, POWER.FLOOD_RANGE, POWER.FLOOD_ANGLE, 0.35, 1.4);
      l.layers.enable(VIEWMODEL_LAYER);
      l.shadow.mapSize.set(512, 512);
      l.shadow.bias = -0.004;
      l.castShadow = (this.torchShadowMax ?? 2) > 0;
      // a spot aims at its target object, so each pooled light owns one
      l.target = new THREE.Object3D();
      this.scene.add(l.target);
      this.scene.add(l);
      this._spotLights.push(l);
    }
  }

  // Re-scan which emitters are nearest (and, for the powered ones, whether a
  // generator is still feeding them), then point the pools at them.
  _updateLights(pos, dt) {
    this._lightTimer = (this._lightTimer ?? 0) - dt;
    if (!this._nearPoints || this._lightTimer <= 0) {
      this._lightTimer = LIGHT_REFRESH;
      const records = Object.values(this.structureData);
      const points = [];
      const spots = [];
      for (const mesh of Object.values(this.structures)) {
        const t = mesh.userData.type;
        if (mesh.userData.glows) { // a fire or lantern the settlers came up with
          const dx = pos.x - mesh.position.x, dz = pos.z - mesh.position.z;
          points.push({ mesh, torch: true, d: dx * dx + dz * dz });
          continue;
        }
        if (mesh.userData.streetlight) { // a street lamp of the town of /longsim that still burns
          const dx = pos.x - mesh.position.x, dz = pos.z - mesh.position.z;
          if (mesh.userData.streetlight.glass) mesh.userData.streetlight.glass.emissiveIntensity = this.dark === false ? 0.15 : 1.6;
          points.push({ mesh, street: mesh.userData.streetlight, d: dx * dx + dz * dz });
          continue;
        }
        if (t !== 'torch' && t !== 'lamp' && t !== 'floodlight') continue;
        // powered fixtures go dark the moment their generator does
        const lit = t === 'torch' || isPowered(records, mesh.position.x, mesh.position.z);
        const glow = mesh.userData.lampGlow;
        if (glow) glow.material.emissiveIntensity = lit ? 1.8 : 0;
        if (!lit) continue;
        const dx = pos.x - mesh.position.x, dz = pos.z - mesh.position.z;
        // what burns on another floor comes last: no light gets through the slab between
        const dy = mesh.position.y - pos.y, far = dy < -2.7 || dy > 3.7 ? 1e4 : 0;
        (t === 'floodlight' ? spots : points).push({ mesh, torch: t === 'torch', d: dx * dx + dz * dz + far });
      }
      points.sort((a, b) => a.d - b.d);
      spots.sort((a, b) => a.d - b.d);
      points.length = Math.min(points.length, POINT_LIGHT_POOL);
      spots.length = Math.min(spots.length, SPOT_LIGHT_POOL);
      this._nearPoints = points;
      this._nearSpots = spots;
      if (points.length) this._ensurePointPool();
      if (spots.length) this._ensureSpotPool();
    }
    this._flicker = (this._flicker || 0) + dt;
    const wobble = 1 + Math.sin(this._flicker * 11) * 0.08;

    for (const [i, light] of (this._pointLights || []).entries()) {
      const e = this._nearPoints[i];
      if (e) {
        const p = e.mesh.position;
        if (e.street) { // the lamp hangs at the end of its arm, over the street
          const r = e.mesh.rotation.y;
          light.position.set(p.x + Math.sin(r) * e.street.out, p.y + e.street.y, p.z + Math.cos(r) * e.street.out);
          light.color.setHex(0xffdca0);
          light.distance = 17;
          light.intensity = this.dark === false ? 0 : 26; // they go out by day (setDark), and an unlit pixel costs nothing
        } else if (e.torch) {
          const f = e.mesh.userData.flameAt; // on a wall: out in front of it
          if (f) light.position.copy(f).applyQuaternion(e.mesh.quaternion).add(p);
          else light.position.set(p.x, p.y + 1.25, p.z); // flame height
          light.color.setHex(0xffa64d);
          light.distance = TORCH_LIGHT_RANGE;
          light.intensity = 14 * wobble; // subtle flame flicker
        } else {
          // ceiling lamp: the group sits ON the ceiling, the bulb hangs below it
          light.position.set(p.x, p.y - POWER.LAMP_DROP - 0.16, p.z);
          light.color.setHex(0xfff3d0);
          light.distance = POWER.LAMP_RANGE;
          light.intensity = POWER.LAMP_INTENSITY; // mains power: no flicker
        }
      } else {
        // Spare light: dark, and parked out of the world on a near-zero range so
        // its shadow cube renders nothing. castShadow is deliberately NOT
        // touched — the shadow count is part of the program key too.
        light.intensity = 0;
        light.distance = 0.1;
        light.position.set(pos.x, pos.y + 200, pos.z);
      }
    }

    for (const [i, light] of (this._spotLights || []).entries()) {
      const e = this._nearSpots[i];
      if (e) {
        const p = e.mesh.position;
        const rot = e.mesh.rotation.y;
        const head = p.y + POWER.FLOOD_HEIGHT;
        light.position.set(p.x, head, p.z);
        light.distance = POWER.FLOOD_RANGE;
        light.intensity = POWER.FLOOD_INTENSITY;
        // beam runs along the structure's facing (local +Z), tilted down
        const reach = POWER.FLOOD_RANGE * Math.cos(POWER.FLOOD_TILT);
        light.target.position.set(
          p.x + Math.sin(rot) * reach,
          head - POWER.FLOOD_RANGE * Math.sin(POWER.FLOOD_TILT),
          p.z + Math.cos(rot) * reach
        );
        light.target.updateMatrixWorld();
      } else {
        light.intensity = 0;
        light.distance = 0.1;
        light.position.set(pos.x, pos.y + 200, pos.z);
      }
    }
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

  // Underside of the ceiling over this column, or null under open sky (client
  // mirror of the server's ceiling-fixture placement test).
  ceilingY(x, z, from) {
    return this.vctx ? ceilingY(this.vctx, x, z, 8, from) : null;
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
          if (!cm) continue;
          if (!!cm.userData.stands !== cs.open) {
            setContainerOpen(cm, cs.open, !this._worldSeen); // already open when we joined: no swing
            this.movingContainers.add(cm);
          }
          cm.userData.stands = cs.open;
          cm.userData.searched = cs.searched;
          cm.userData.empty = cs.empty;
        }
      }
    }
    if (world.buildings) this._worldSeen = true;
    if (world.structures) {
      const seen = new Set();
      for (const s of world.structures) {
        seen.add(s.id);
        this.structureData[s.id] = s;
        const shape = `${s.tier || ''}/${s.stage || ''}`; // longsim: plated walls, growing saplings
        if (this.structures[s.id] && (this.structures[s.id].userData.shape ?? '/') !== shape) {
          this.scene.remove(this.structures[s.id]);
          delete this.structures[s.id];
        }
        if (!this.structures[s.id]) {
          const mesh = makeStructure(s.type, s);
          // ceiling fixtures carry their own height; everything else stands on
          // the floor under it
          mesh.position.set(s.x, s.y ?? this.groundY(s.x, s.z), s.z);
          mesh.rotation.y = s.rot || 0;
          mesh.userData.type = s.type;
          mesh.userData.id = s.id;
          mesh.userData.shape = shape;
          this.scene.add(mesh);
          this.structures[s.id] = mesh;
          this._nearPoints = null; // a new emitter (or generator) reshuffles the pools
        }
        // gates swing open and shut like the containers' doors (container.js)
        if (s.type === 'gate') {
          const gate = this.structures[s.id];
          if (gate.userData.leaf) gate.userData.leaf.rotation.y = s.open ? -1.7 : 0;
          if (!!gate.userData.isOpen !== !!s.open && gate.userData.parts) {
            setContainerOpen(gate, !!s.open, gate.userData.isOpen === undefined);
            this.movingContainers.add(gate);
          }
          gate.userData.isOpen = !!s.open;
        }
        const lift = this.structures[s.id].userData.lift; // a shutter
        if (lift) { if (lift.userData.to === undefined) lift.position.y = s.open ? 2.7 : 0; lift.userData.to = s.open ? 2.7 : 0; this.lifting.add(lift); }
        // gardens re-grow their crop in place (the mesh itself is not rebuilt)
        this.structures[s.id].userData.setCrop?.(s.crop || 0);
        this.structures[s.id].userData.setFill?.(s.fill || 0); // rain barrel
      }
      for (const id of Object.keys(this.structures)) {
        if (!seen.has(id)) {
          this.scene.remove(this.structures[id]);
          this.turningTowers.delete(this.structures[id]);
          this.movingContainers.delete(this.structures[id]);
          delete this.structures[id];
          delete this.structureData[id];
          this._nearPoints = null; // a pooled light may be pointing at it
        }
      }
    }
    if (world.doors) {
      const seen = new Set();
      for (const d of world.doors) {
        this.doorData[d.id] = d;
        if (d.broken) continue; // stays in doorData (id known), mesh removed below
        seen.add(d.id);
        let g = this.doors[d.id];
        if (!g) {
          g = makeDoor();
          // hinge sits at one edge of the doorway; the closed panel spans it
          g.position.set(
            d.axis === 'z' ? d.x - 0.75 : d.x,
            d.y,
            d.axis === 'z' ? d.z : d.z + 0.75
          );
          g.userData.closedRot = d.axis === 'z' ? 0 : Math.PI / 2;
          this.scene.add(g);
          this.doors[d.id] = g;
        }
        g.userData.targetRot = g.userData.closedRot + (d.open ? 1.9 : 0);
        if (g.userData.rot === undefined) {
          g.userData.rot = g.userData.targetRot; // first sight: no swing animation
          g.rotation.y = g.userData.rot;
        }
      }
      for (const id of Object.keys(this.doors)) {
        if (!seen.has(id)) {
          this.scene.remove(this.doors[id]);
          delete this.doors[id];
        }
      }
    }
    if (world.planted && this.treeView) this.treeView.applyPlanted(world.planted);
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
  // `y`: the upper floor one builds on, if it is not the ground.
  cellSolid(x, z, y = undefined) {
    if (this.vctx && buildingBlockedAt(this.vctx, x, z, undefined, y)) return true;
    for (const mesh of Object.values(this.structures)) {
      const t = mesh.userData.type;
      if (t === 'torch' || t === 'ladder' || t === 'lamp' || STRUCTURES[t]?.walk) continue; // walkable
      const half = structHalf(t);
      if (Math.abs(mesh.position.y - (y ?? this.groundY(mesh.position.x, mesh.position.z))) > 2) continue; // another floor
      if (Math.abs(x - mesh.position.x) <= half && Math.abs(z - mesh.position.z) <= half) return true;
    }
    return false;
  }

  // What a falling body can hit around (x, z), for client/render/ragdoll.js.
  obstacles(x, z) {
    const boxes = [];
    for (const mesh of Object.values(this.structures)) {
      const { type, id } = mesh.userData, p = mesh.position;
      if (Math.abs(x - p.x) > 6 || Math.abs(z - p.z) > 6) continue;
      const height = { wall: 2.2, gate: 2.2, tower: 2.4, generator: 0.9, bench: 0.9, garden: 0.46, palisade: 2.2, loophole: 2.2, chest: 0.7 }[type];
      if (!height || (type === 'gate' && this.structureData[id]?.open)) continue;
      boxes.push({ x: p.x, z: p.z, half: type === 'bench' || type === 'generator' || type === 'tower' ? 0.6 : structHalf(type), y0: p.y, y1: p.y + height });
    }
    return { solid: (gx, gy, gz) => solidVoxel(this.vctx, gx, gy, gz), boxes };
  }

  // In build mode, make walls/roofs see-through so you can place inside.
  setBuildView(on) {
    if (this.voxelWorld) this.voxelWorld.setBuildView(on);
  }

  // Cutaway roofs for top-down views (/pathdebug). Safe to call before
  // buildLayout — the flag is re-applied to the voxel world when it is created.
  setRoofless(on) {
    this._roofless = !!on;
    if (this.voxelWorld) this.voxelWorld.setRoofless(this._roofless);
  }

  // See ChunkedVoxelWorld.setCutaway.
  setCutaway(y) {
    if (this.voxelWorld) this.voxelWorld.setCutaway(y);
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
