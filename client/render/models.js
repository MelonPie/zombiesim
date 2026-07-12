import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

// GLB model registry + async loader. Factories call modelGroup() and get a
// group IMMEDIATELY (containing the procedural fallback, if any); when the GLB
// arrives it replaces the fallback in place. Models are fetched once and cloned.

const loader = new GLTFLoader();
const cache = new Map(); // name -> Promise<gltf>

function url(name) {
  return `${import.meta.env.BASE_URL || '/'}models/${name}.glb`;
}

// Load the full glTF once (cached). Meshes get shadows enabled.
export function loadGLTF(name) {
  if (!cache.has(name)) {
    cache.set(name, new Promise((resolve, reject) => {
      loader.load(url(name), (gltf) => {
        gltf.scene.traverse((o) => {
          if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; }
        });
        resolve(gltf);
      }, undefined, reject);
    }));
  }
  return cache.get(name);
}

// Just the scene graph (static models). Animated characters use loadGLTF.
export function loadModel(name) {
  return loadGLTF(name).then((gltf) => gltf.scene);
}

// Group that shows `fallback` (optional Object3D) until the model loads.
export function modelGroup(name, fallback = null, opts = {}) {
  const group = new THREE.Group();
  if (fallback) group.add(fallback);
  loadModel(name).then((scene) => {
    const m = scene.clone(true);
    if (opts.scale) m.scale.setScalar(opts.scale);
    if (opts.rotY) m.rotation.y = opts.rotY;
    if (opts.y) m.position.y = opts.y;
    group.clear();
    group.add(m);
    // state applied while the fallback was showing must carry over
    if (group.userData.looted) setGroupFaded(group, true);
  }).catch(() => { /* keep the fallback */ });
  return group;
}

// Fade a whole group (e.g. a looted container) — works for meshes and models.
export function setGroupFaded(group, faded) {
  group.traverse((o) => {
    if (!o.isMesh || !o.material) return;
    if (!o.userData._origMat) o.userData._origMat = o.material;
    if (faded) {
      if (o.material === o.userData._origMat) {
        o.material = o.userData._origMat.clone();
        o.material.transparent = true;
        o.material.opacity = 0.3;
        o.material.depthWrite = false;
      }
    } else if (o.material !== o.userData._origMat) {
      o.material.dispose?.();
      o.material = o.userData._origMat;
    }
  });
}
