import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { publicUrl } from '../publicUrl.js';

// GLB model registry + async loader. Factories call modelGroup() and get a
// group IMMEDIATELY (containing the procedural fallback, if any); when the GLB
// arrives it replaces the fallback in place. Models are fetched once and cloned.

const loader = new GLTFLoader();
const cache = new Map(); // name -> Promise<gltf>

// Build-stamped: a re-imported model keeps its file name, so without the stamp
// a returning player renders the old GLB — an updated character would still be
// animating with its old clips. See client/publicUrl.js.
function url(name) {
  return publicUrl(`models/${name}.glb`);
}

// Some source GLBs (survivor, player) are exported with KHR_materials_unlit,
// which GLTFLoader maps to MeshBasicMaterial — those ignore scene lights and
// stay full-bright at night. Convert to the lit material the rest of the game
// uses so they darken with the day/night cycle.
function toLit(m) {
  if (Array.isArray(m)) return m.map(toLit);
  if (!m?.isMeshBasicMaterial) return m;
  return new THREE.MeshStandardMaterial({
    map: m.map, color: m.color, transparent: m.transparent, opacity: m.opacity,
    alphaTest: m.alphaTest, side: m.side, roughness: 1, metalness: 0,
  });
}

// Mixamo/Fab clips are usually exported WITH root motion: the hips track walks
// the rig forward over the clip (zombie_romero Walk travels 1.4 m, Run 2.5 m)
// and snaps back to the start when it loops. Every character here is placed by
// the server, so that travel is pure error — the body slides out of its own
// collider and jumps back each cycle. Bake the clips in place: subtract the NET
// horizontal drift of the root bone's position track, ramped linearly over the
// clip, which leaves the cyclic weight shift and the vertical bob intact.
// Vertical drift stays — a death/stand-up clip is meant to end at a new height.
const ROOT_MOTION_EPS = 0.02; // m of net travel below which a clip is already in place

// Topmost bone of the rig (parented to the armature object, not to another
// bone) — the one root motion lives on. Null for anything unrigged.
function rootBoneName(scene) {
  let name = null;
  scene.traverse((o) => {
    if (name === null && o.isBone && !o.parent?.isBone) name = o.name;
  });
  return name;
}

function bakeClipsInPlace(gltf) {
  const root = rootBoneName(gltf.scene);
  if (!root) return; // weapons/props: no rig, nothing to strip
  for (const clip of gltf.animations || []) {
    const track = clip.tracks.find((t) => t.name === `${root}.position`);
    const n = track?.times.length || 0;
    if (n < 2) continue;
    // 3 values per key for linear/step tracks, 9 for CUBICSPLINE
    // ([inTangent, value, outTangent], each a vec3)
    const stride = track.values.length / n;
    if (stride !== 3 && stride !== 9) continue;
    const off = stride === 9 ? 3 : 0;
    const v = track.values, last = (n - 1) * stride + off;
    const dx = v[last] - v[off], dz = v[last + 2] - v[off + 2];
    if (Math.hypot(dx, dz) < ROOT_MOTION_EPS) continue;
    const span = track.times[n - 1] - track.times[0];
    if (span <= 0) continue;
    for (let i = 0; i < n; i++) {
      const f = (track.times[i] - track.times[0]) / span;
      v[i * stride + off] -= dx * f;
      v[i * stride + off + 2] -= dz * f;
      if (stride === 9) {
        // the ramp changes the curve's slope, so the tangents (value/second)
        // have to lose it too or the spline bulges back out between keys
        for (const t of [0, 6]) { v[i * 9 + t] -= dx / span; v[i * 9 + t + 2] -= dz / span; }
      }
    }
    clip.userData = { ...clip.userData, rootMotion: +Math.hypot(dx, dz).toFixed(2) };
  }
}

// Load the full glTF once (cached). Meshes get shadows enabled.
export function loadGLTF(name) {
  if (!cache.has(name)) {
    cache.set(name, new Promise((resolve, reject) => {
      loader.load(url(name), (gltf) => {
        gltf.scene.traverse((o) => {
          if (o.isMesh) {
            o.castShadow = true;
            o.receiveShadow = true;
            o.material = toLit(o.material);
          }
        });
        bakeClipsInPlace(gltf);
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
    // state applied while the fallback was showing must carry over (container.js)
    group.userData.onModel?.();
  }).catch(() => { /* keep the fallback */ });
  return group;
}
