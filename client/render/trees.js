import * as THREE from 'three';
import { V, surfaceVyTerrain } from '@shared/voxel.js';
import { generateTrees } from '@shared/trees.js';
import { loadModel } from './models.js';

const FALL_MAX = Math.PI / 2 - 0.08; // rest just short of flat (avoid z-fighting)
const REST_TIME = 1.6; // seconds a felled tree lies before disappearing

// Renders the deterministic shared tree set as ONE InstancedMesh built from the
// low-poly tree GLB (vertex-colored: bark + leaves in a single draw). Trees are
// solid + destructible server-side; destroyed ones tip over around their base,
// lie for a moment, then disappear.
export class TreeView {
  constructor(scene, seed, buildings) {
    this.scene = scene;
    this.seed = seed;
    this.trees = generateTrees(seed, buildings);
    this.index = new Map(); // tree id -> instance index
    this.hidden = new Set();
    this.falling = []; // { i, base, axis, angle, vel, rest }
    this.mesh = null;
    this._zero = new THREE.Matrix4().makeScale(0, 0, 0);
    this._tmp = new THREE.Matrix4();
    this._pos = new THREE.Vector3();
    this._quat = new THREE.Quaternion();
    this._scl = new THREE.Vector3();
    this._axis = new THREE.Vector3();
    this._baseY = 0; // model-space Y of the trunk base (set in _build)

    // distance culling (kept just past the ground draw distance)
    this.uprights = [];            // cached upright matrix per tree
    this.renderDist2 = Infinity;   // squared cull distance
    this._cullDirty = true;
    this._cullCam = new THREE.Vector3(1e9, 1e9, 1e9);

    loadModel('tree').then((gltf) => this._build(gltf)).catch(() => {});
  }

  _build(gltf) {
    // pull the single vertex-colored geometry + material out of the GLB
    let src = null;
    gltf.traverse((o) => { if (o.isMesh && !src) src = o; });
    if (!src) return;
    const geo = src.geometry;
    // The tree GLB is vertically CENTERED on its origin (min.y ≈ -3.3), so
    // placing the origin at ground level would bury the whole trunk. Record the
    // model-space base so _upright can lift each instance to sit on the ground.
    geo.computeBoundingBox();
    this._baseY = geo.boundingBox.min.y;
    const mat = src.material;
    mat.vertexColors = true;
    const n = this.trees.length;
    this.mesh = new THREE.InstancedMesh(geo, mat, n);
    // three computes the instanced bounding sphere ONCE (here: while every
    // matrix is still the zero placeholder → a point at the origin), so frustum
    // culling wrongly discarded ALL trees whenever the origin left the view
    // ("trees disappear when I rotate"). The whole forest is one draw call —
    // just never frustum-cull it.
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.trees.forEach((t, i) => {
      this.index.set(t.id, i);
      this.uprights[i] = this._upright(t); // cache for cheap show/hide culling
      this.mesh.setMatrixAt(i, this._zero); // start hidden; the first cull reveals in-range trees
    });
    this.mesh.instanceMatrix.needsUpdate = true;
    this._cullDirty = true;
    this.scene.add(this.mesh);
  }

  // Set the tree draw distance (metres). Trees beyond it are hidden so they don't
  // float in the distance past the streamed ground.
  setRenderDistance(m) {
    this.renderDist2 = m * m;
    this._cullDirty = true;
  }

  // Show trees within renderDist of the viewpoint, hide the rest. Cheap (a matrix
  // swap per tree) and only re-run when the camera moves or the distance changes.
  _cull(camPos) {
    if (!this.mesh) return;
    const cx = camPos.x, cz = camPos.z;
    const falling = new Set(this.falling.map((f) => f.i));
    for (let i = 0; i < this.trees.length; i++) {
      if (falling.has(i)) continue; // animated by the fall loop
      const t = this.trees[i];
      if (this.hidden.has(t.id)) { this.mesh.setMatrixAt(i, this._zero); continue; }
      const dx = t.x - cx, dz = t.z - cz;
      this.mesh.setMatrixAt(i, (dx * dx + dz * dz) <= this.renderDist2 ? this.uprights[i] : this._zero);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  // Ground height at a tree (blocky terrain top; trees never sit on footprints).
  _groundY(t) {
    return (surfaceVyTerrain(Math.floor(t.x / V), Math.floor(t.z / V), this.seed) + 1) * V;
  }

  // Upright instance matrix. The model origin is at the tree's vertical center,
  // so lift by -_baseY*scale to rest the trunk base on the ground.
  _upright(t, out = new THREE.Matrix4()) {
    this._pos.set(t.x, this._groundY(t) - this._baseY * t.scale, t.z);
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
    }
  }

  // Advance fall animations + distance culling (called once per frame from
  // WorldView.update).
  update(dt, camPos) {
    if (!this.mesh) return;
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
            this.mesh.setMatrixAt(f.i, this._zero);
            this.falling.splice(j, 1);
            this._cullDirty = true; // reveal a tree that may have been behind it
          }
        }
      }
      this.mesh.instanceMatrix.needsUpdate = true;
    }
    // re-cull when the distance changed or the camera moved > ~5 m
    if (camPos && (this._cullDirty || this._cullCam.distanceToSquared(camPos) > 25)) {
      this._cullDirty = false;
      this._cullCam.copy(camPos);
      this._cull(camPos);
    }
  }

  // Rotate the tree around its base point by the current fall angle.
  _setFallen(f) {
    const pivot = this._tmp
      .makeTranslation(f.base.x, f.base.y, f.base.z)
      .multiply(new THREE.Matrix4().makeRotationAxis(f.axis, f.angle))
      .multiply(new THREE.Matrix4().makeTranslation(-f.base.x, -f.base.y, -f.base.z));
    this.mesh.setMatrixAt(f.i, pivot.multiply(this._upright(f.t)));
  }
}
