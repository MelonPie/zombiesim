import * as THREE from 'three';
import { terrainHeight } from '@shared/terrain.js';
import { generateTrees } from '@shared/trees.js';

// Renders the deterministic shared tree set as two InstancedMeshes. Trees are
// solid + destructible server-side; destroyed ones are hidden here (zero-scale).
export class TreeView {
  constructor(scene, seed, buildings) {
    this.scene = scene;
    this.trees = generateTrees(seed, buildings);
    this.index = new Map(); // tree id -> instance index
    this.hidden = new Set();

    const trunkGeo = new THREE.CylinderGeometry(0.18, 0.26, 2.4, 5);
    const foliageGeo = new THREE.ConeGeometry(1.4, 3.2, 6);
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5a3d24, roughness: 1 });
    const foliageMat = new THREE.MeshStandardMaterial({ color: 0x3f6b34, roughness: 1, flatShading: true });

    const n = this.trees.length;
    this.trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, n);
    this.foliage = new THREE.InstancedMesh(foliageGeo, foliageMat, n);
    this.trunks.castShadow = this.foliage.castShadow = true;

    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const sc = new THREE.Vector3();
    const pos = new THREE.Vector3();
    this.trees.forEach((t, i) => {
      this.index.set(t.id, i);
      const y = terrainHeight(t.x, t.z, seed);
      sc.set(t.scale, t.scale, t.scale);
      pos.set(t.x, y + 1.2 * t.scale, t.z);
      m.compose(pos, q, sc);
      this.trunks.setMatrixAt(i, m);
      pos.set(t.x, y + (2.4 + 1.4) * t.scale, t.z);
      m.compose(pos, q, sc);
      this.foliage.setMatrixAt(i, m);
    });
    this.trunks.instanceMatrix.needsUpdate = true;
    this.foliage.instanceMatrix.needsUpdate = true;
    scene.add(this.trunks);
    scene.add(this.foliage);
    this._zero = new THREE.Matrix4().makeScale(0, 0, 0);
  }

  // Hide destroyed trees (called with the server's destroyedTrees list).
  applyDestroyed(ids) {
    let changed = false;
    for (const id of ids || []) {
      if (this.hidden.has(id)) continue;
      const i = this.index.get(id);
      if (i === undefined) continue;
      this.trunks.setMatrixAt(i, this._zero);
      this.foliage.setMatrixAt(i, this._zero);
      this.hidden.add(id);
      changed = true;
    }
    if (changed) {
      this.trunks.instanceMatrix.needsUpdate = true;
      this.foliage.instanceMatrix.needsUpdate = true;
    }
  }
}
