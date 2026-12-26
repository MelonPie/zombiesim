import * as THREE from 'three';
import { makeVoxContext, standsAt } from '@shared/voxel.js';
import { generateTrees } from '@shared/trees.js';
import { loadModel } from './models.js';
import { modelFor } from './assetConfig.js';
import { fruitTree } from './village.js';

const FALL_MAX = Math.PI / 2 - 0.08; // rest just short of flat (avoid z-fighting)
const ORIGIN = new THREE.Vector3();
const FOOT = 0.3; // m from the middle of a trunk to where it meets the ground
const REST_TIME = 1.6; // seconds a felled tree lies before disappearing

// Renders the deterministic shared tree set as ONE InstancedMesh built from the
// tree GLB (one material: bark + needles in a single draw). Trees are
// solid + destructible server-side; destroyed ones tip over around their base,
// lie for a moment, then disappear.
export class TreeView {
  // `list`: the trees of a map that brings its own; `terrain`: its ground; `vctx`: the ground as it is now
  constructor(scene, seed, buildings, list = null, terrain = undefined, vctx = null) {
    this.scene = scene;
    this.seed = seed;
    this.terrain = terrain;
    this.vctx = vctx || makeVoxContext({ buildings: [], seed, destroyed: new Set(), terrain });
    this.trees = list ? [...list] : generateTrees(seed, buildings);
    this.known = new Set(this.trees.map((t) => t.id));
    this.index = new Map(); // tree id -> instance index
    this.hidden = new Set();
    this.falling = []; // { i, base, axis, angle, vel, rest }
    this.mesh = null;
    this._tmp = new THREE.Matrix4();
    this._pos = new THREE.Vector3();
    this._quat = new THREE.Quaternion();
    this._scl = new THREE.Vector3();
    this._axis = new THREE.Vector3();
    this._base = new THREE.Vector3(); // model-space trunk base (set in _build)

    // distance culling (kept just past the ground draw distance)
    this.uprights = [];            // cached upright matrix per tree
    this.renderDist2 = Infinity;   // squared cull distance
    this._cullDirty = true;
    this._cullCam = new THREE.Vector3(1e9, 1e9, 1e9);

    loadModel(modelFor('tree') || 'tree').then((gltf) => this._build(gltf)).catch(() => {});
  }

  _build(gltf) {
    // pull the single vertex-colored geometry + material out of the GLB
    let src = null;
    gltf.traverse((o) => { if (o.isMesh && !src) src = o; });
    if (!src) return;
    const geo = src.geometry;
    // The tree GLB's origin is not its trunk base: it is vertically CENTERED
    // (min.y ≈ -3.3) and the stock tree also sits ~2 m off in Z (z spans -4..0).
    // The server's trunk collider is a cylinder on the tree's (x,z), so drawing
    // the model at that raw origin put the visible stem metres away from what
    // actually blocked you. Record the model-space trunk base — horizontal
    // center of the bounding box, bottom in Y — and place THAT on the point.
    geo.computeBoundingBox();
    const bb = geo.boundingBox;
    this._base.set((bb.min.x + bb.max.x) / 2, bb.min.y, (bb.min.z + bb.max.z) / 2);
    const mat = src.material;
    mat.vertexColors = !!geo.attributes.color; // the old stock tree has no texture
    const n = this.trees.length + (this.terrain ? 400 : 0); // room for the ones planted later
    this.mesh = new THREE.InstancedMesh(geo, mat, n);
    // three computes the instanced bounding sphere ONCE (here: while every
    // matrix is still the zero placeholder → a point at the origin), so frustum
    // culling wrongly discarded ALL trees whenever the origin left the view
    // ("trees disappear when I rotate"). The whole forest is one draw call —
    // just never frustum-cull it.
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    // the fruit trees of a garden (`look: 'fruit'`) look different: a second forest of a few
    this.fruit = null;
    const few = this.trees.filter((t) => t.look === 'fruit').length;
    if (few) {
      const f = fruitTree();
      this.fruit = new THREE.InstancedMesh(f.geo, f.mat, few);
      this.fruit.frustumCulled = false; this.fruit.castShadow = this.fruit.receiveShadow = true; this.fruit.count = 0;
      this.scene.add(this.fruit);
    }
    this.trees.forEach((t, i) => {
      this.index.set(t.id, i);
      this.uprights[i] = this._upright(t); // cache for cheap show/hide culling
    });
    this.mesh.count = 0; // the first cull reveals the ones in range
    this._cullDirty = true;
    this.scene.add(this.mesh);
  }

  // Trees that have grown since (planted in /longsim).
  applyPlanted(list) {
    for (const t of list) {
      if (this.known.has(t.id)) continue;
      this.known.add(t.id);
      this.trees.push(t);
      const i = this.trees.length - 1;
      if (!this.mesh) continue; // _build takes them along
      this.index.set(t.id, i);
      this.uprights[i] = this._upright(t);
      this._cullDirty = true;
    }
  }

  // Set the tree draw distance (metres). Trees beyond it are hidden so they don't
  // float in the distance past the streamed ground.
  setRenderDistance(m) {
    this.renderDist2 = m * m;
    this._cullDirty = true;
  }

  // Show trees within renderDist of the viewpoint. Only those occupy instance slots
  // (mesh.count), so the hundreds out of range cost no vertex work at all — hiding
  // them with a zero matrix still ran the whole forest through the GPU twice a
  // frame. Cheap, and only re-run when the camera moves or the set changes.
  _cull(camPos) {
    if (!this.mesh) return;
    const cx = camPos.x, cz = camPos.z;
    let n = 0, k = 0;
    for (let i = 0; i < this.trees.length; i++) {
      const t = this.trees[i];
      if (this.hidden.has(t.id)) continue;
      const dx = t.x - cx, dz = t.z - cz;
      if (dx * dx + dz * dz > this.renderDist2) continue;
      if (t.look === 'fruit') this.fruit.setMatrixAt(k++, this.uprights[i]);
      else if (n < this.mesh.instanceMatrix.count) this.mesh.setMatrixAt(n++, this.uprights[i]);
    }
    for (const f of this.falling) { f.slot = f.t.look === 'fruit' ? k++ : n++; this._setFallen(f); } // animated by update()
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.fruit) { this.fruit.count = k; this.fruit.instanceMatrix.needsUpdate = true; }
  }

  // Ground height at a tree: the foot goes into a slope (trees never sit on footprints).
  _groundY(t) { return standsAt(this.vctx, t.x, t.z, FOOT); }

  // The ground went under some of them.
  reseat(near) {
    if (!this.mesh) return; // _build asks for the ground itself
    this.trees.forEach((t, i) => { if (near(t)) { this.uprights[i] = this._upright(t); this._cullDirty = true; } });
  }

  // Upright instance matrix: shift by -_base*scale so the model-space trunk
  // base lands exactly on (t.x, ground, t.z) — the server's collider point.
  _upright(t, out = new THREE.Matrix4()) {
    const b = t.look === 'fruit' ? ORIGIN : this._base; // drawn in code, standing on its foot
    this._pos.set(
      t.x - b.x * t.scale,
      this._groundY(t) - b.y * t.scale,
      t.z - b.z * t.scale,
    );
    this._quat.identity();
    this._scl.setScalar(t.scale);
    return out.compose(this._pos, this._quat, this._scl);
  }

  // Start the fall animation for newly destroyed trees.
  applyDestroyed(ids) {
    for (const id of ids || []) {
      if (this.hidden.has(id)) continue;
      const i = this.index.get(id);
      this.hidden.add(id);
      if (i === undefined) continue; // destroyed before the model loaded
      const t = this.trees[i];
      const dir = Math.random() * Math.PI * 2; // random fall direction
      this.falling.push({
        i, t,
        base: new THREE.Vector3(t.x, this._groundY(t), t.z),
        axis: new THREE.Vector3(Math.cos(dir), 0, Math.sin(dir)),
        angle: 0,
        vel: 0.3, // starts slow, gravity-ish acceleration below
        rest: REST_TIME,
      });
      this._cullDirty = true; // give it its own slot
    }
  }

  // Advance fall animations + distance culling (called once per frame from
  // WorldView.update).
  update(dt, camPos) {
    if (!this.mesh) return;
    // slots first: a tree that was just felled has none yet
    if (camPos && (this._cullDirty || this._cullCam.distanceToSquared(camPos) > 25)) {
      this._cullDirty = false;
      this._cullCam.copy(camPos);
      this._cull(camPos);
    }
    if (this.falling.length) {
      for (let j = this.falling.length - 1; j >= 0; j--) {
        const f = this.falling[j];
        if (f.angle < FALL_MAX) {
          f.vel += dt * 2.4;
          f.angle = Math.min(FALL_MAX, f.angle + f.vel * dt);
          this._setFallen(f);
        } else {
          f.rest -= dt;
          if (f.rest <= 0) {
            this.falling.splice(j, 1);
            this._cullDirty = true; // frees its slot
          }
        }
      }
      this.mesh.instanceMatrix.needsUpdate = true;
      if (this.fruit) this.fruit.instanceMatrix.needsUpdate = true;
    }
  }

  // Rotate the tree around its base point by the current fall angle.
  _setFallen(f) {
    const pivot = this._tmp
      .makeTranslation(f.base.x, f.base.y, f.base.z)
      .multiply(new THREE.Matrix4().makeRotationAxis(f.axis, f.angle))
      .multiply(new THREE.Matrix4().makeTranslation(-f.base.x, -f.base.y, -f.base.z));
    if (f.slot === undefined) return; // not culled in yet
    (f.t.look === 'fruit' ? this.fruit : this.mesh).setMatrixAt(f.slot, pivot.multiply(this._upright(f.t)));
  }
}
