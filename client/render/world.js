import * as THREE from 'three';
import { makeContainer, makeStructure, makeDoor } from './assets.js';
import { makeCar } from './car.js';
import { initContainer } from './container.js';
import { carLean } from '@shared/cars.js';
import { Solids, containerBox, containerYaw, bedBox, bedFits, meetsSquare } from '@shared/solids.js';
import { CAR } from '@shared/cars.js';
import { localToWorld, containerY } from '@shared/worldgen.js';
import { makeSteeple } from './village.js';
import { TreeView } from './trees.js';
import {
  makeVoxContext,
  buildingBlockedAt,
  raycastVoxel,
  surfaceY,
  columnInfo,
  groundSupportY,
  groundOf,
  groundValue,
  isGround,
  ceilingY,
  solidVoxel,
  parseVkey,
  V,
} from '@shared/voxel.js';
import { ChunkedVoxelWorld } from './voxelworld.js';
import { setContainerOpen, tickContainer } from './container.js';
import { VIEWMODEL_LAYER } from './viewmodel.js';
import { tickFlames, makeFlame } from './flame.js';
import { structHalf, STRUCTURES, POWER } from '@shared/constants.js';
import { isPowered } from '@shared/power.js';
import { initWater } from '@shared/lakes.js';
import { LightRanker, LightSlots } from './lightpick.js';
import { loadGlass, intactOn, glassBlocks, glassFloor, placeSpot, axisOf } from '@shared/glass.js';
import { TORCH_LIGHT } from './carried.js';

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
// Which emitters get one is worked out in lightpick.js. Every pooled light casts a shadow, or it
// would shine through walls. Never more than 8: a fragment shader is only guaranteed 16 textures, and
// 8 + 2 floodlights + the sun + up to 4 of a model make 15. It is 6 because every one that reaches a
// pixel costs shadow lookups there; what 6 leave out in the silo is 5% of the light in view at most.
const POINT_LIGHT_POOL = 6;
const SPOT_LIGHT_POOL = 2;
const LIGHT_REFRESH = 0.25;   // s between two looks at what burns (what is carried moves by itself)
const SHADOW_TURN = 0.2;      // s between two redraws of the shadows that take turns
const LOOK = 1 / 30;          // s between two looks at which light is in view
const SHADOW_STEP = 0.25;     // m a carried light may move away from its last shadow
const WARM_UP = 3;            // s, see preparePointLights
const JUMP = 6;               // m in one frame: a teleport, a respawn, the first look around

// three.js softens the shadow of a point light with 9 lookups per pixel and light. Four, at the corners
// of a tetrahedron, look the same on maps this small and pay for all the lights casting one.
const NINE = /shadow = \(\s*texture2DCompare\( shadowMap, cubeToUV\([^;]*\) \* \( 1\.0 \/ 9\.0 \);/;
const lookup = (o) => `texture2DCompare( shadowMap, cubeToUV( bd3D + offset.${o}, texelSize.y ), dp )`;
THREE.ShaderChunk.shadowmap_pars_fragment = THREE.ShaderChunk.shadowmap_pars_fragment
  .replace(NINE, `shadow = ( ${['yyy', 'xxy', 'xyx', 'yxx'].map(lookup).join(' + ')} ) * 0.25;`);

// A light is a point, a flame is not: with the square of the distance, whatever is a hand's breadth away
// gets a hundred times too much, and the torch in the hand and the face behind it burn out to white.
// Nearer than this it gets no brighter (three.js stops at 0.1 m). One text for all, so no more programs.
const CLOSE = 0.9; // m
THREE.ShaderChunk.lights_pars_begin = THREE.ShaderChunk.lights_pars_begin
  .replace('max( pow( lightDistance, decayExponent ), 0.01 )', `max( pow( lightDistance, decayExponent ), ${(CLOSE ** 2).toFixed(3)} )`);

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
    this.solids = new Solids(); // cars, containers and the things of the story, as on the server
    this.containerList = []; // same data as an array (hot path: interaction scan)
    this.buildingList = [];
    this.seed = 1337;
    this.destroyed = new Set(); // global destroyed voxel keys (mirrors server)
    this.water = new Map(); // vkey -> fill (mirrors server; deltas via S2C.WATER)
    this._healthSig = '';
    this._roofless = false;
    this.torchShadows = true;
    this.nearShadows = 2; // see _paceShadows
    this.carried = { own: null, others: [] }; // torches in people's hands, see setCarried
  }

  // Full water state from WELCOME.
  setWater(list) {
    this.water.clear();
    if (list?.changed) { // the lakes as they were made, then what has changed since
      for (const [k, f] of initWater(this.vctx, this.seed, this.bounds)) this.water.set(k, f);
      for (const [k, f] of list.changed) if (f > 0) this.water.set(k, f); else this.water.delete(k);
    } else for (const [k, f] of list || []) this.water.set(k, f);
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
    this.layout = layout; this.seed = layout.seed; this.bounds = layout.bounds;
    this._cars = [];
    for (const city of layout.cities) {
      for (const b of city.buildings) {
        this.buildingList.push(b);

        const marker = new THREE.Mesh(
          new THREE.SphereGeometry(0.6, 12, 12),
          new THREE.MeshBasicMaterial({ color: 0x2ecc71 })
        );
        marker.position.set(b.pos.x, b.baseY + b.height + 3.5, b.pos.z);
        if (!b.vox?.buried) this.scene.add(marker); // it would hang in the air over the compound of story mode

        const containers = {};
        for (const c of b.containers) {
          const cm = c.car ? initContainer(makeCar(c.car.look)) : makeContainer(c.type);
          const wp = c.wx !== undefined ? { x: c.wx, z: c.wz } : localToWorld(b, c.lx, c.lz);
          const cy = containerY(b, c); // the top of the floor it stands on
          if (c.car) { // the body stands in the street, the boot is where it is searched
            cm.position.set(c.car.x, c.car.y, c.car.z);
            cm.rotation.y = c.car.rot;
            this._cars.push(cm);
            this.solids.add({ id: c.id, kind: 'car', type: 'car', x: c.car.x, y: c.car.y, z: c.car.z, rot: c.car.rot, hw: CAR.W / 2, hd: CAR.L / 2, h: CAR.H, ground: true });
          } else {
            cm.position.set(wp.x, cy, wp.z);
            cm.rotation.y = c.rot ?? containerYaw(b, c);
            this.solids.add(containerBox(b, c, { x: wp.x, y: cy, z: wp.z }));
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
    this._points = this._spots = null; // the rankers look through this vctx
    this.areas = layout.areas || [];
    this._landmarks = []; // they end with the ground they stand on, or they hang in the sky (_cullStatics)
    const land = (mesh, x, z) => { this.scene.add(mesh); this._landmarks.push({ mesh, x, z }); };
    for (const b of this.buildingList) if (b.kind === 'church') land(makeSteeple(b), b.pos.x, b.pos.z);
    // a car on a slope leans with it
    for (const cm of this._cars) this._lean(cm);
    if (this._roofless) this.voxelWorld.setRoofless(true);
    // solid, destructible trees (deterministic, shared with the server);
    // treeless maps (horde arena) skip the whole view
    this.treeView = layout.trees === false ? null : new TreeView(this.scene, layout.seed, this.buildingList, Array.isArray(layout.trees) ? layout.trees : null, Array.isArray(layout.trees) ? layout.terrain : undefined, this.vctx);
    this._applyDrawDistance();
  }

  _lean(cm) {
    const lean = carLean({ x: cm.position.x, z: cm.position.z, rot: cm.rotation.y }, (x, z) => this.groundY(x, z));
    cm.position.y = lean.y;
    cm.rotation.order = 'YXZ';
    cm.rotation.x = -Math.atan(lean.along);
    cm.rotation.z = Math.atan(lean.across);
  }

  // Somebody dug (or the first news came after things were put up): what stands there goes down with the ground.
  _reseat(changed) {
    const near = new Set();
    for (const k of changed) { const [x, , z] = parseVkey(k); near.add(Math.floor((x * V) / 4) * 100003 + Math.floor((z * V) / 4)); }
    const by = (x, z, r) => { for (let i = Math.floor((x - r) / 4); i <= Math.floor((x + r) / 4); i++) for (let j = Math.floor((z - r) / 4); j <= Math.floor((z + r) / 4); j++) if (near.has(i * 100003 + j)) return true; return false; };
    for (const [id, m] of Object.entries(this.structures)) { const s = this.structureData[id]; if (s && s.y === undefined && by(s.x, s.z, 2)) m.position.y = this.baseOf(s); }
    for (const cm of this._cars || []) if (by(cm.position.x, cm.position.z, 3)) this._lean(cm);
    this.treeView?.reseat((t) => by(t.x, t.z, 1));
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
  // `eye`: where the player looks from; it decides which lights matter (lightpick.js).
  update(pos, dt = 0.016, eye = pos && { x: pos.x, y: pos.y + 1.6, z: pos.z }, budget) {
    if (this.voxelWorld && pos) {
      this.voxelWorld.update(pos, budget);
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
      this._updateLights(pos, dt, eye);
      this._cullStatics(pos, dt);
    }
  }

  // How much of what is in sight is there (the loading screen): the ground, and one piece for the trees.
  progress() {
    if (!this.voxelWorld) return { done: 0, total: 1 };
    const { done, total } = this.voxelWorld.progress();
    return { done: done + (!this.treeView || this.treeView.mesh ? 1 : 0), total: total + 1 };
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
    if (this.bounds) for (const { mesh, x, z } of this._landmarks) mesh.visible = (pos.x - x) ** 2 + (pos.z - z) ** 2 < (this._drawDist + 10) ** 2; // only Survival is wide enough to need it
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

  // Do the pooled lights cast shadows (six renders for a lamp, one for a floodlight)? This changes
  // the program cache key, so it must stay a settings-only action and never be driven per frame.
  setTorchShadows(on) {
    this.torchShadows = on;
    for (const l of [...(this._pointLights || []), ...(this._spotLights || [])]) { l.castShadow = on; l.shadow.needsUpdate = true; }
  }

  // Street lamps burn after dark only (/longsim; without this call always).
  setDark(dark) { if (dark !== this.dark) { this.dark = dark; this._lightTimer = 0; } }

  // The torches people carry (EntityView.carriedLights), before every update(). `own` has a light of
  // the pool for itself, `others` are chosen among the lamps. One drawn or put away counts at once.
  setCarried({ own, others }) {
    const ids = others.map((e) => e.id).join();
    if (ids !== this._carriedIds) { this._carriedIds = ids; this._lightTimer = 0; }
    this.carried = { own, others };
  }

  // Make the lights before the first one burns: every material is compiled again for them, which
  // nobody should feel while drawing the torch. For the first seconds a dark light stands at the
  // player and a speck of flame burns there, so that shadow and flame are compiled as well.
  preparePointLights() {
    if (this._warm !== undefined) return;
    this._ensurePointPool();
    this._warm = WARM_UP;
    this._speck = makeFlame(0.001);
    this._speck.frustumCulled = false;
    this.scene.add(this._speck);
  }

  _warmUp(pos, dt) {
    if (!(this._warm > 0)) return;
    this._warm -= dt;
    this._speck.position.set(pos.x, pos.y + 1, pos.z);
    const i = this._points.slots.slots.findLastIndex((s) => !s.e), l = this._pointLights[i];
    if (l) { // dark still, it only draws its shadow
      l.position.set(pos.x, pos.y + 1.6, pos.z);
      l.distance = TORCH_LIGHT.range;
      l.shadow.needsUpdate = true;
    }
    if (this._warm > 0) return;
    this.scene.remove(this._speck);
    this._speck.geometry.dispose(); // the material belongs to every flame
  }

  // Which lamp shadows the next shadow frame draws again: the `nearShadows` lit ones nearest to the
  // eye always, those whose slot moved on, near which somebody dug or that were carried away
  // from their shadow at once, the others in turn. By day (setDark) none in turn. Touches neither the
  // number of lights nor `castShadow`.
  _paceShadows(moved, eye, dt) {
    const lights = this._pointLights, redraw = (l) => { l.shadow.needsUpdate = true; l.userData.drawnAt = l.position.clone(); };
    for (const i of moved) redraw(lights[i]);
    for (const [i, { e }] of this._points.slots.slots.entries()) {
      const l = lights[i];
      if (e?.moves && !(l.userData.drawnAt?.distanceTo(l.position) < SHADOW_STEP)) redraw(l);
    }
    const d = (l) => l.position.distanceToSquared(eye), lit = lights.filter((l) => l.intensity > 0).sort((a, b) => d(a) - d(b));
    for (const l of lit.splice(0, this.nearShadows)) redraw(l);
    this._shadowTimer = (this._shadowTimer ?? 0) - dt;
    this._dug = Math.max(0, (this._dug ?? 0) - dt); // the walls are meshed anew some frames after the change
    if (this._shadowTimer > 0 || !lit.length || (this.dark === false && !this._dug)) return;
    this._shadowTimer = SHADOW_TURN;
    this._shadowTurn = (this._shadowTurn ?? 0) + 1;
    redraw(lit.sort((a, b) => a.id - b.id)[this._shadowTurn % lit.length]);
  }

  // Create a light pool. Deferred until an emitter of that kind is actually in
  // the world so a world without any (the horde arena, a fresh map) pays
  // nothing for it — that keeps the light-count changes of a session down to
  // one per pool, each happening once.
  _ensurePointPool() {
    if (this._pointLights) return;
    this._pointLights = [];
    for (let i = 0; i < POINT_LIGHT_POOL; i++) {
      const l = new THREE.PointLight(TORCH_LIGHT.color, 0, TORCH_LIGHT.range, 2);
      l.layers.enable(VIEWMODEL_LAYER); // also lights the in-hand weapon pass
      l.shadow.mapSize.set(256, 256); // cube shadow = 6 passes; keep them tiny
      l.shadow.bias = -0.005;
      l.shadow.camera.near = 0.15;
      l.shadow.autoUpdate = false; // six renders each: _paceShadows says when
      l.shadow.needsUpdate = true;
      l.castShadow = this.torchShadows;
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
      l.castShadow = this.torchShadows;
      // a spot aims at its target object, so each pooled light owns one
      l.target = new THREE.Object3D();
      this.scene.add(l.target);
      this.scene.add(l);
      this._spotLights.push(l);
    }
  }

  // What burns, as emitters for lightpick.js: `power` is the intensity of the light, the position
  // that of the flame or bulb. Returns [for the point pool, for the spot pool].
  _emitters() {
    const records = Object.values(this.structureData), points = [], spots = [];
    for (const [id, mesh] of Object.entries(this.structures)) {
      const t = mesh.userData.type, p = mesh.position, r = mesh.rotation.y, street = mesh.userData.streetlight;
      if (street && !mesh.userData.glows) { // a street lamp of the town of /longsim that still burns
        if (street.glass) street.glass.emissiveIntensity = this.dark === false ? 0.15 : 1.6;
        this._ensurePointPool(); // by day already, or everything is compiled again at dusk
        if (this.dark === false) continue; // they go out by day (setDark)
        // the lamp hangs at the end of its arm, over the street
        points.push({ id, x: p.x + Math.sin(r) * street.out, y: p.y + street.y, z: p.z + Math.cos(r) * street.out, color: 0xffdca0, range: 17, power: 26 });
        continue;
      }
      if (!mesh.userData.glows && t !== 'torch' && t !== 'lamp' && t !== 'floodlight') continue;
      const flame = mesh.userData.glows || t === 'torch'; // glows: a fire or lantern the settlers came up with
      // powered fixtures go dark the moment their generator does
      const lit = flame || isPowered(records, p.x, p.z);
      const glow = mesh.userData.lampGlow;
      if (glow) glow.material.emissiveIntensity = lit ? 1.8 : 0;
      if (!lit) continue;
      if (flame) {
        const f = mesh.userData.flameAt; // on a wall: out in front of it
        const at = f ? f.clone().applyQuaternion(mesh.quaternion).add(p) : { x: p.x, y: p.y + 1.25, z: p.z }; // flame height
        points.push({ id, x: at.x, y: at.y, z: at.z, ...TORCH_LIGHT });
      } else if (t === 'lamp') { // the group sits ON the ceiling, the bulb hangs below it
        points.push({ id, x: p.x, y: p.y - POWER.LAMP_DROP - 0.16, z: p.z, color: 0xfff3d0, range: POWER.LAMP_RANGE, power: POWER.LAMP_INTENSITY });
      } else { // the beam runs along the structure's facing (local +Z), tilted down
        const ray = (yaw, down) => [Math.sin(r + yaw) * Math.cos(down), -Math.sin(down), Math.cos(r + yaw) * Math.cos(down)], tilt = POWER.FLOOD_TILT;
        spots.push({ id, x: p.x, y: p.y + POWER.FLOOD_HEIGHT, z: p.z, range: POWER.FLOOD_RANGE, power: POWER.FLOOD_INTENSITY,
          rays: [ray(0, tilt), ray(0.3, tilt), ray(-0.3, tilt), ray(0, tilt + 0.3), ray(0, tilt - 0.3)] });
      }
    }
    return [points, spots];
  }

  // Look at what burns now and then, let lightpick.js choose, and put the pooled lights there.
  _updateLights(pos, dt, eye) {
    if (!this.vctx) return;
    if (!this._points) {
      this._points = { ranker: new LightRanker(this.vctx), slots: new LightSlots(POINT_LIGHT_POOL) };
      this._spots = { ranker: new LightRanker(this.vctx), slots: new LightSlots(SPOT_LIGHT_POOL) };
      this._lightEye = null;
      this._lightTimer = 0;
    }
    this._lightTimer -= dt;
    if (this._lightTimer <= 0) {
      this._lightTimer = LIGHT_REFRESH;
      const [points, spots] = this._emitters();
      points.push(...this.carried.others);
      this._points.ranker.setEmitters(points);
      this._spots.ranker.setEmitters(spots);
      if (points.length) this._ensurePointPool();
      if (spots.length) this._ensureSpotPool();
    }
    // From above, with the roofs off, one sees into every room at once: then the nearest count.
    const above = this._roofless || this._buildView, from = above ? pos : eye, was = this._lightEye;
    const jumped = !was || this._lightAbove !== above || Math.hypot(from.x - was.x, from.y - was.y, from.z - was.z) > JUMP;
    this._lightEye = { x: from.x, y: from.y, z: from.z };
    this._lightAbove = above;
    this._lookTimer = (this._lookTimer ?? 0) - dt;
    const look = this._lookTimer <= 0;
    if (look) this._lookTimer = LOOK;
    const { own } = this.carried;
    if (own) this._ensurePointPool();
    const choose = ({ ranker, slots }, mine = null) => {
      const all = jumped || slots.slots.every((s) => !s.e);
      ranker.sight = !above;
      if (look || all) ranker.scan(from, all);
      if (jumped) slots.clear();
      return slots.step(ranker.ranked(), dt, mine);
    };
    const moved = choose(this._points, own);
    choose(this._spots);
    this._flicker = (this._flicker || 0) + dt;
    const wobble = 1 + Math.sin(this._flicker * 11) * 0.08; // subtle flame flicker

    for (const [i, light] of (this._pointLights || []).entries()) {
      const { e, level } = this._points.slots.slots[i];
      if (!e) { this._park(light, pos); continue; }
      light.position.set(e.x, e.y, e.z);
      light.color.setHex(e.color);
      light.distance = e.range;
      light.intensity = e.power * level * (e.flicker ? wobble : 1);
    }
    if (this._pointLights) this._paceShadows(moved, from, dt);
    this._warmUp(pos, dt);

    for (const [i, light] of (this._spotLights || []).entries()) {
      const { e, level } = this._spots.slots.slots[i];
      if (!e) { this._park(light, pos); continue; }
      const [dx, dy, dz] = e.rays[0];
      light.position.set(e.x, e.y, e.z);
      light.distance = e.range;
      light.intensity = e.power * level;
      light.target.position.set(e.x + dx * e.range, e.y + dy * e.range, e.z + dz * e.range);
      light.target.updateMatrixWorld();
    }
  }

  // Spare light: dark, and out of the world on a near-zero range so its shadow cube renders nothing.
  // castShadow is deliberately NOT touched — the shadow count is part of the program key too.
  _park(light, pos) {
    light.intensity = 0;
    light.distance = 0.1;
    light.position.set(pos.x, pos.y + 200, pos.z);
  }

  // Somebody dug or built: what the lamps light and the shadows they cast may be another now.
  _lightsNear(keys) {
    if (!this._points) return;
    for (const { ranker } of [this._points, this._spots]) ranker.voxelsChanged(keys);
    this._dug = 1;
    for (const l of this._pointLights || []) {
      if (l.intensity > 0 && keys.some((k) => { const [x, y, z] = parseVkey(k); return Math.hypot((x + 0.5) * V - l.position.x, (y + 0.5) * V - l.position.y, (z + 0.5) * V - l.position.z) < l.distance; })) l.shadow.needsUpdate = true;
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

  // The base of a structure without a height of its own, as World.baseOf has it.
  baseOf(s) { return this.vctx ? groundOf(this.vctx, s) : 0; }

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
          mesh.position.set(s.at?.[0] ?? s.x, s.y ?? this.baseOf(s), s.at?.[1] ?? s.z); // `at`: the middle of a large thing
          mesh.rotation.y = s.rot || 0;
          mesh.userData.type = s.type;
          mesh.userData.id = s.id;
          mesh.userData.shape = shape;
          this.scene.add(mesh);
          this.structures[s.id] = mesh;
          this._lightTimer = 0; // a new emitter (or generator) reshuffles the pools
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
      const gone = world.gone && new Set(world.gone); // then what it does not mention stands as it was
      for (const id of Object.keys(this.structures)) {
        if (!seen.has(id) && !(gone && this.structureData[id]?.town && !gone.has(id))) {
          this.scene.remove(this.structures[id]);
          this.turningTowers.delete(this.structures[id]);
          this.movingContainers.delete(this.structures[id]);
          delete this.structures[id];
          delete this.structureData[id];
          this._lightTimer = 0; // a pooled light may be standing at it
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
      if (changed.length) { this.voxelWorld.markDirtyByKeys(changed); this._lightsNear(changed); }
      const panes = loadGlass(this.vctx, world.vox.glass);
      if (panes.length) this.voxelWorld.markDirtyByKeys(panes);
      // damaged-voxel cracks (signature-gated: entries are [vkey, frac])
      const health = world.vox.health || [];
      const sig = health.map((e) => `${e[0]}:${e[1]}`).join('|');
      if (sig !== this._healthSig) {
        this._healthSig = sig;
        changed.push(...this.voxelWorld.setHealth(new Map(health)));
      }
      if (changed.length) this._reseat(changed);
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
    return !!raycastVoxel(this.vctx, ax, ay, az, dx, dy, dz, dist - 0.3) || intactOn(this.vctx, ax, ay, az, bx, by, bz).length > 0; // no hand goes through glass
  }

  // Client mirror of World.isSolid: is this cell occupied by a wall voxel or a
  // placed structure? Used to validate build placement.
  // `y`: the upper floor one builds on, if it is not the ground. `half`: half of what is to be built, which
  // may not reach into a container, a car, a bed or a thing of the story either. `over`: it hangs above them.
  cellSolid(x, z, y = undefined, half = 0, over = false) {
    if (this.vctx && (buildingBlockedAt(this.vctx, x, z, undefined, y) || glassBlocks(this.vctx, x, z, false, y))) return true;
    for (const mesh of Object.values(this.structures)) {
      const t = mesh.userData.type;
      if (t === 'bed' && !over && meetsSquare(this._bed(mesh), x, z, half + 0.01)) return true;
      if (t === 'torch' || t === 'ladder' || t === 'lamp' || STRUCTURES[t]?.walk) continue; // walkable
      const wide = structHalf(t);
      if (Math.abs(mesh.position.y - (y ?? this.groundY(mesh.position.x, mesh.position.z))) > 2) continue; // another floor
      if (Math.abs(x - mesh.position.x) <= wide && Math.abs(z - mesh.position.z) <= wide) return true;
    }
    return !over && !!this.solids.meeting(x, z, half + 0.01, half + 0.01, y);
  }
  // Build mode: is there room for a whole bed (World.bedFits)? `body`: whoever builds it is not to stand there.
  bedFree(x, z, rot, y = undefined, body = null) {
    const beds = Object.values(this.structures).filter((m) => m.userData.type === 'bed' && Math.abs(m.position.y - (y ?? this.groundY(x, z))) < 2).map((m) => this._bed(m));
    return bedFits(x, z, rot, (px, pz) => this.cellSolid(px, pz, y) || (!!body && Math.hypot(body.x - px, body.z - pz) < 0.2), (px, pz, hx, hz) => beds.some((b) => meetsSquare(b, px, pz, hx, hz)) || !!this.solids.meeting(px, pz, hx, hz, y));
  }
  // Build mode: where the next pane would go in this cell, or null (World.handlePlace asks the same).
  paneSpot(x, z, rot, body) {
    if (!this.vctx) return null;
    const s = placeSpot(this.vctx, Math.floor(x / V), Math.floor(z / V), glassFloor(this.vctx, body || {}, x, z), axisOf(rot));
    if (!s) return null;
    const y = s.gy * V, there = (m) => Math.abs(m.position.y - y) < 1.5 && Math.abs(x - m.position.x) < Math.max(V / 2, STRUCTURES[m.userData.type]?.walk ? 0 : structHalf(m.userData.type)) && Math.abs(z - m.position.z) < Math.max(V / 2, STRUCTURES[m.userData.type]?.walk ? 0 : structHalf(m.userData.type));
    return Object.values(this.structures).some(there) || this.solids.within(x, z, y, y + V) ? null : s;
  }
  _bed(mesh) { const s = this.structureData[mesh.userData.id]; return bedBox({ id: mesh.userData.id, x: mesh.position.x, z: mesh.position.z, rot: s?.rot }, mesh.position.y); }

  // What a falling body can hit around (x, z), for client/render/ragdoll.js.
  obstacles(x, z) {
    const boxes = [], add = (b, y0, y1, along = 0, hd = b.hd) => boxes.push({ x: b.x + Math.sin(b.rot) * along, z: b.z + Math.cos(b.rot) * along, hw: b.hw, hd, rot: b.rot, y0, y1 });
    for (const b of this.solids.boxes.values()) {
      if (Math.abs(x - b.x) > 6 || Math.abs(z - b.z) > 6) continue;
      if (b.kind !== 'car') add(b, b.y, b.y + b.h); else { add(b, b.y, b.y + 0.82); add(b, b.y + 0.82, b.y + 1.37, -0.2, 0.7); } // bonnet and boot, and the cabin
    }
    for (const mesh of Object.values(this.structures)) {
      const { type, id } = mesh.userData, own = this.structureData[id], p = own?.at ? { x: own.x, y: mesh.position.y, z: own.z } : mesh.position;
      if (Math.abs(x - p.x) > 6 || Math.abs(z - p.z) > 6) continue;
      if (type === 'bed') { const b = this._bed(mesh); add(b, b.y, b.y + b.h); continue; }
      const height = this.structureData[id]?.high || { wall: 2.2, gate: 2.2, tower: 2.4, generator: 0.9, bench: 0.9, garden: 0.46, palisade: 2.2, loophole: 2.2, chest: 0.7 }[type];
      if (!height || (type === 'gate' && this.structureData[id]?.open)) continue;
      boxes.push({ x: p.x, z: p.z, half: type === 'bench' || type === 'generator' || type === 'tower' ? 0.6 : structHalf(type), y0: p.y, y1: p.y + height });
    }
    const v = this.vctx;
    return { solid: (gx, gy, gz) => solidVoxel(v, gx, gy, gz) && !isGround(columnInfo(v, gx, gz), gx, gy, gz), ground: (px, py, pz) => groundValue(v, px, py, pz), boxes };
  }

  // In build mode, make walls/roofs see-through so you can place inside.
  setBuildView(on) {
    this._buildView = !!on;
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
