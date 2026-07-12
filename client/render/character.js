import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { loadGLTF } from './models.js';
import { makeHumanoid } from './assets.js';

// An animated skinned character (zombie / player / survivor). Loads a rigged
// GLB, clones it per-instance (SkeletonUtils — skinned meshes can't instance),
// and cross-fades between locomotion clips driven by movement speed + an attack
// flag. A procedural capsule shows until the model streams in.

const TARGET_HEIGHT = 1.8; // scale every model to this world height (m)

// logical state -> candidate clip names (first match in the GLB wins).
// Exported so the debug viewer can show exactly the clip the game would play.
export const CLIP_CANDIDATES = {
  idle: ['ZombieIdle', 'Idle', 'Idle_Weapon'],
  walk: ['ZombieWalk', 'Walk'],
  run: ['ZombieRun', 'Run', 'Run_Holding'],
  attack: ['ZombieAttack', 'ZombieBite', 'Punch', 'Dagger_Attack', 'Bow_Shoot'],
};

// Resolve the clip the game would use for a logical state, or null.
export function clipForState(clips, state) {
  const names = CLIP_CANDIDATES[state] || [];
  return names.map((n) => THREE.AnimationClip.findByName(clips, n)).find(Boolean) || null;
}

export class Character {
  constructor(scene, modelName, kind) {
    this.group = new THREE.Group();
    this.kind = kind;
    // procedural placeholder until the rig loads
    this.fallback = makeHumanoid(kind);
    this.group.add(this.fallback);
    this.mixer = null;
    this.actions = {};
    this.state = null;
    this._yawOffset = 0;
    this.shadowMeshes = [];
    this._shadow = true;
    this.fallback.traverse((o) => { if (o.isMesh) this.shadowMeshes.push(o); });

    loadGLTF(modelName).then((gltf) => this._init(gltf)).catch(() => {});
  }

  _init(gltf) {
    const model = cloneSkinned(gltf.scene);
    this.shadowMeshes = [];
    model.traverse((o) => {
      if (o.isMesh || o.isSkinnedMesh) {
        o.castShadow = this._shadow;
        this.shadowMeshes.push(o);
        // let three.js cull off-screen characters (big perf win with ~90 zombies);
        // widen the bounds a touch so animated poses don't pop at screen edges
        if (o.geometry?.boundingSphere) o.geometry.boundingSphere.radius *= 1.6;
      }
    });
    // The shipped rigs (Mixamo zombie + KayKit player/survivor) face +Z, which
    // matches the game's forward convention (yaw = atan2(dx,dz) → +Z at yaw 0),
    // so no rotation offset is needed. A previous 180° flip made every character
    // face backward relative to its movement.
    this._yawOffset = 0;
    model.rotation.y = this._yawOffset;

    // Build the mixer and POSE the idle clip BEFORE measuring. A skinned mesh at
    // its bind pose measures identically with the precise and non-precise box
    // (bind bone matrices are identity), so grounding at bind left the animated
    // pose floating. Measuring the posed mesh with a precise, skinning-aware box
    // grounds the actual feet.
    this.mixer = new THREE.AnimationMixer(model);
    const clips = gltf.animations || [];
    for (const state of Object.keys(CLIP_CANDIDATES)) {
      const clip = clipForState(clips, state);
      if (clip) this.actions[state] = this.mixer.clipAction(clip);
    }
    this._play('idle', 0);
    this.mixer.update(0); // apply the idle pose to the bones
    model.updateMatrixWorld(true); // refresh bone world matrices
    model.traverse((o) => { if (o.isSkinnedMesh) o.skeleton.update(); }); // refresh boneMatrices

    // scale to game height + rest the posed feet on the ground
    const box = new THREE.Box3().setFromObject(model, true);
    const h = box.max.y - box.min.y || 1;
    const s = TARGET_HEIGHT / h;
    model.scale.setScalar(s);
    model.position.y = -box.min.y * s;

    this.group.remove(this.fallback);
    this.fallback = null;
    this.group.add(model);
    this.model = model;
  }

  _play(state, fade = 0.25) {
    if (state === this.state || !this.actions[state]) return;
    // hysteresis: hold each clip briefly so borderline speeds can't flap
    // between clips every few frames (attacks always cut through)
    const now = performance.now();
    if (state !== 'attack' && this._switchedAt && now - this._switchedAt < 250) return;
    this._switchedAt = now;
    const next = this.actions[state];
    next.reset();
    next.enabled = true;
    next.setEffectiveWeight(1);
    next.play();
    if (this.state && this.actions[this.state]) {
      this.actions[this.state].crossFadeTo(next, fade, false);
    }
    this.state = state;
  }

  // Only nearby characters cast shadows (each caster is an extra shadow-pass draw).
  setShadow(on) {
    if (this._shadow === on) return;
    this._shadow = on;
    for (const m of this.shadowMeshes) m.castShadow = on;
  }

  // Drive the animation from server-derived movement (speed in m/s) + attack flag.
  update(dt, speed, attacking) {
    if (!this.mixer) return;
    let want = 'idle';
    if (attacking && this.actions.attack) want = 'attack';
    else if (speed > 3.2 && this.actions.run) want = 'run';
    else if (speed > 0.25) want = this.actions.walk ? 'walk' : 'run';
    this._play(want);
    this.mixer.update(dt);
  }

  get yawOffset() { return this._yawOffset; }
}
