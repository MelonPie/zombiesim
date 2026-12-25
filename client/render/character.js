import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { loadGLTF } from './models.js';
import { makeHumanoid } from './assets.js';
import { Ragdoll } from './ragdoll.js';
import { makeFlame } from './flame.js';
import { SitPose } from './sit.js';
import { LiePose } from './lie.js';
import { ClimbPose } from './climb.js';
import { animOverride, animSpeed, moveSpeed, modelFor } from './assetConfig.js';
import { PLAYER, ZOMBIE, SURVIVOR } from '@shared/constants.js';

// An animated skinned character (zombie / player / survivor). Loads a rigged
// GLB, clones it per-instance (SkeletonUtils — skinned meshes can't instance),
// and cross-fades between locomotion clips driven by movement speed + an attack
// flag. A procedural capsule shows until the model streams in.

const TARGET_HEIGHT = 1.8; // scale every model to this world height (m)

// logical state -> candidate clip names (first match in the GLB wins).
// Exported so the debug viewer can show exactly the clip the game would play.
// Covers the naming of every rig family we ship: Mixamo (ZombieWalk…), KayKit
// 1.0 (Walk, Punch…), current KayKit (Walking_A, 1H_Melee_Attack_Chop…) and
// Quaternius (Walk, Run, Punch, Idle). A rig whose clips match none of these
// can still be mapped per-model from /debug (animOverride wins over this list).
export const CLIP_CANDIDATES = {
  idle: ['ZombieIdle', 'Idle', 'Idle_Weapon', 'Idle_A', 'Idle_B', 'CharacterArmature|Idle'],
  walk: ['ZombieWalk', 'Walk', 'Walking_A', 'Walking_B', 'Walking_C', 'CharacterArmature|Walk'],
  run: ['ZombieRun', 'Run', 'Run_Holding', 'Running_A', 'Running_B', 'CharacterArmature|Run'],
  crawl: ['ZombieCrawl', 'Crawl', 'Crawling', 'Crawling_A', 'Lie_Idle'],
  attack: [
    'ZombieAttack', 'ZombieBite', 'Punch', 'Dagger_Attack', 'Bow_Shoot',
    '1H_Melee_Attack_Chop', '1H_Melee_Attack_Slice_Diagonal',
    'Unarmed_Melee_Attack_Punch_A', 'CharacterArmature|Punch',
  ],
  // played once on death and frozen on its last frame (see playDeath); a rig
  // without one falls back to the procedural toppling corpse in entities.js
  death: ['ZombieDeath', 'Death', 'Dying', 'Die', 'Death_A', 'Death_B', 'CharacterArmature|Death'],
};

// Nominal world speed (m/s) of each locomotion state — the speed its clip is
// calibrated for (the /debug treadmill runs at exactly this). Used to pick
// walk vs run per element and to scale playback when the entity is moving at
// something else. The server applies moveSpeeds overrides to its own copy of
// these constants, so the config wins over the shipped default.
export const NOMINAL_SPEEDS = {
  zombie: { walk: ZOMBIE.MOVE_SPEED, run: ZOMBIE.CHASE_SPEED, crawl: ZOMBIE.CRAWL_SPEED },
  player: { walk: PLAYER.WALK_SPEED, run: PLAYER.MOVE_SPEED },
  survivor: { walk: SURVIVOR.MOVE_SPEED, run: SURVIVOR.RUN_SPEED },
};

export function nominalSpeed(elementId, state) {
  return moveSpeed(elementId, state) ?? NOMINAL_SPEEDS[elementId]?.[state] ?? 0;
}

// States whose playback rate tracks actual movement (idle/attack are absolute).
const STRIDE_STATES = new Set(['walk', 'run', 'crawl']);

// Resolve the clip the game would use for a logical state, or null. An
// elementId lets a /debug-configured override win over the candidate list.
export function clipForState(clips, state, elementId = null) {
  const override = elementId ? animOverride(elementId, state) : null;
  if (override) {
    const clip = THREE.AnimationClip.findByName(clips, override);
    if (clip) return clip;
  }
  const names = CLIP_CANDIDATES[state] || [];
  return names.map((n) => THREE.AnimationClip.findByName(clips, n)).find(Boolean) || null;
}

// How a weapon sits in the fist, in the hand bone's frame (metres): y runs towards
// the fingers, z is the weapon's up. Offsets bring the grip into the palm. `upright`
// models stand on their handle (+Y) instead of pointing along -Z. `scale` shrinks the model, `flame`
// ({ y, size } in the model's own metres) burns on it, `shadow: false` keeps it from casting one.
const GRIP = {
  pistol: { at: [0, 0.17, -0.07] }, rifle: { at: [0, 0.25, -0.09] }, rpg: { at: [0, 0.13, 0.13] },
  crossbow: { at: [0, 0.2, -0.1] }, bat: { at: [0, 0.02, 0.02] }, knife: { at: [0, 0.08, 0.02] },
  knuckles: { at: [0, 0.09, 0] }, pickaxe: { at: [0, -0.12, 0.02], upright: true },
  // turned like the others, its +Y points up in the raised hand; a shadow would darken what it lights
  torch: { at: [0, 0.08, -0.16], scale: 0.5, flame: { y: 1.02, size: 0.55 }, shadow: false },
};
const _q = new THREE.Quaternion(), _p = new THREE.Quaternion(), _a = new THREE.Vector3(), _b = new THREE.Vector3();
const _fwd = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0), _m = new THREE.Matrix4();

export class Character {
  constructor(scene, modelName, kind, elementId = null) {
    this.group = new THREE.Group();
    this.kind = kind;
    this.elementId = elementId;
    // procedural placeholder until the rig loads
    this.fallback = makeHumanoid(kind);
    this.group.add(this.fallback);
    this.mixer = null;
    this.actions = {};
    this.state = null;
    this.dead = false; // once dead the death clip owns the rig (see playDeath)
    this._yawOffset = 0;
    this.shadowMeshes = [];
    this._shadow = true;
    // walk→run handover halfway between the element's own two gait speeds. A
    // fixed 3.2 m/s threshold sat ABOVE the zombie chase speed (3.0), so every
    // chasing zombie ran the 2.2 m/s wander clip and skated across the ground.
    const walkRef = nominalSpeed(elementId, 'walk');
    const runRef = nominalSpeed(elementId, 'run');
    this._runAt = runRef > walkRef && walkRef > 0 ? (walkRef + runRef) / 2 : 3.2;
    this._stride = 1; // smoothed playback multiplier (see _syncStride)
    this._strideState = null;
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
      const clip = clipForState(clips, state, this.elementId);
      if (!clip) continue;
      const action = this.mixer.clipAction(clip);
      // /debug-configured compensation so foot speed matches world movement
      // (reset() in _play doesn't touch timeScale, so setting it once is enough)
      action.setEffectiveTimeScale(animSpeed(this.elementId, state));
      this.actions[state] = action;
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
    if (this.kind !== 'zombie') { this._sit = SitPose.create(model, this.group); this._lie = LiePose.create(model, this.group); this._climb = ClimbPose.create(model, this.group); } // now, while it stands on its feet
  }

  _play(state, fade = 0.25) {
    if (this.dead) return; // nothing outranks the death clip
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

  // Kill this character: cross-fade into the death clip, play it ONCE and hold
  // the last frame (clampWhenFinished) so the body stays where the clip left it
  // instead of snapping back to the bind pose or looping the collapse forever.
  // Returns false when the rig ships no death clip (stock zombie.glb doesn't) —
  // the caller then falls back to the procedural toppling corpse.
  playDeath() {
    if (this.dead) return true;
    const action = this.actions.death;
    if (!action) return false;
    this.dead = true;
    action.reset();
    action.setLoop(THREE.LoopOnce, 1);
    action.clampWhenFinished = true;
    action.setEffectiveTimeScale(animSpeed(this.elementId, 'death'));
    action.setEffectiveWeight(1);
    action.enabled = true;
    action.play();
    // a short fade, or the corpse visibly slides out of its running pose
    if (this.state && this.actions[this.state]) this.actions[this.state].crossFadeTo(action, 0.15, false);
    this.state = 'death';
    return true;
  }

  // Kill this character and let physics have the body (client/render/ragdoll.js).
  // False when the rig is not one it knows; playDeath is the fallback then.
  ragdoll(opts) {
    if (this.dead || !this.model) return false;
    this._ragdoll = Ragdoll.create(this.model, opts);
    if (this._ragdoll) this.dead = true;
    return !!this._ragdoll;
  }

  // A hit: the upper body jerks back, harder the more it hurt (share of full health).
  flinch(share) {
    if (this.dead) return;
    this._flinchK = 1;
    this._flinchA = Math.min(0.75, 0.2 + share * 0.9);
    this._flinchSide = (Math.random() - 0.5) * 0.9;
  }

  _applyFlinch(dt) {
    if (!this._flinchK || !this.model) return;
    this._flinchK = Math.max(0, this._flinchK - dt / 0.4);
    if (this._torso === undefined) {
      this._torso = null;
      this.model.traverse((o) => { if (!this._torso && o.isBone && /(Spine1|Abdomen)$/.test(o.name)) this._torso = o; });
    }
    if (!this._torso) return;
    // out fast, back slowly
    const t = 1 - this._flinchK, k = t < 0.2 ? t / 0.2 : 1 - ((t - 0.2) / 0.8) ** 2 * (3 - 2 * ((t - 0.2) / 0.8));
    this.group.updateWorldMatrix(true, true);
    this.group.getWorldQuaternion(_q);
    _a.set(-1, this._flinchSide, this._flinchSide * 0.5).normalize().applyQuaternion(_q); // leaning back
    const world = this._torso.getWorldQuaternion(new THREE.Quaternion()).premultiply(_q.setFromAxisAngle(_a, this._flinchA * k));
    this._torso.parent.getWorldQuaternion(_p).invert();
    this._torso.quaternion.copy(_p.multiply(world));
  }

  // Knocked over by a blast: fall with the death clip, sped up, lie there, and get up
  // again with the same clip backwards. True while that has the body.
  _tumble(down) {
    const a = this.actions.death;
    if (!a) return false;
    const len = a.getClip().duration;
    if (down && this._fall !== 'down') {
      this._fall = 'down';
      a.reset();
      a.setLoop(THREE.LoopOnce, 1);
      a.clampWhenFinished = true;
      a.setEffectiveTimeScale(len / 0.75);
      a.setEffectiveWeight(1);
      a.play();
      if (this.state && this.actions[this.state]) this.actions[this.state].crossFadeTo(a, 0.12, false);
      this.state = null;
    } else if (!down && this._fall === 'down') {
      this._fall = 'up';
      a.paused = false;
      a.enabled = true;
      a.time = Math.min(a.time, len - 0.01);
      a.setEffectiveTimeScale(-len / 1.1);
      a.play();
    } else if (this._fall === 'up' && a.time <= len * 0.06) {
      this._fall = null;
      this._switchedAt = 0;
      this._play('idle', 0);
      const idle = this.actions[this.state];
      if (idle) a.crossFadeTo(idle, 0.2, false); else a.stop();
    }
    return !!this._fall;
  }

  // From now on this rig belongs to another kind of creature (a fallen human turned).
  turn(elementId) {
    this.kind = this.elementId = elementId;
    const walk = nominalSpeed(elementId, 'walk'), run = nominalSpeed(elementId, 'run');
    if (run > walk && walk > 0) this._runAt = (walk + run) / 2;
    this.hold('fists');
  }

  get rising() { return !!this._fall || !!this._from; }

  // Nobody is close enough to watch it get up (or fall): straight to its feet.
  stand() {
    if (!this.rising) return;
    this._fall = this._from = null;
    this.mixer.stopAllAction();
    this.state = null;
    this._switchedAt = 0;
    this._play('idle', 0);
  }

  // Get up out of whatever pose the ragdoll ended in: the death clip backwards, with the
  // ragdoll's pose fading out of it. `floor(x, y, z)` finds the ground under the body.
  rise(floor) {
    const a = this.actions.death, hips = this._ragdoll?.bones.Hips, head = this._ragdoll?.bones.HeadTop_End;
    const bones = [];
    this.model?.traverse((o) => { if (o.isBone) bones.push({ bone: o, from: o.quaternion.clone(), now: new THREE.Quaternion() }); });
    const at = hips?.getWorldPosition(new THREE.Vector3()), turned = hips?.getWorldQuaternion(new THREE.Quaternion());
    const lies = hips && head.getWorldPosition(new THREE.Vector3()).sub(at);
    const meshes = this._ragdoll?.meshes || [];
    this._ragdoll = null;
    this.dead = false;
    this.mixer?.stopAllAction();
    this.state = null;
    if (!a) { this._play('idle', 0); return; }
    this._fall = null;
    this._tumble(true);
    a.time = a.getClip().duration - 0.01;
    this.mixer.update(0);
    if (!hips) return;
    // turn and move the group until the clip's last frame lies where the body lies
    const { group } = this, v = new THREE.Vector3();
    const measure = () => { group.updateWorldMatrix(true, true); return hips.getWorldPosition(v); };
    const h = measure().clone(), d = head.getWorldPosition(new THREE.Vector3()).sub(h);
    group.rotation.y += Math.atan2(lies.x, lies.z) - Math.atan2(d.x, d.z);
    measure();
    group.position.x += at.x - v.x;
    group.position.z += at.z - v.z;
    group.position.y = floor(at.x, at.y, at.z);
    measure();
    for (const b of bones) b.now.copy(b.bone.quaternion);
    const up = hips.parent, inv = up.getWorldQuaternion(new THREE.Quaternion()).invert();
    bones.find((b) => b.bone === hips).from.copy(inv.multiply(turned));
    this._from = { bones, hips, at: up.worldToLocal(at.clone()), now: hips.position.clone(), t: 0 };
    for (const m of meshes) { // the ragdoll's culling sphere was around a body on the floor
      m.frustumCulled = true;
      m.boundingSphere ??= new THREE.Sphere();
      m.boundingSphere.center.copy(m.worldToLocal(new THREE.Vector3(group.position.x, group.position.y + 0.9, group.position.z)));
      m.boundingSphere.radius = 1.9 / m.matrixWorld.getMaxScaleOnAxis();
    }
  }

  // The mixer only writes what changed since it last did, so it gets its own values back
  // before it runs and the ragdoll's pose goes on top afterwards.
  _riseStep(dt) {
    const f = this._from;
    for (const b of f.bones) b.bone.quaternion.copy(b.now);
    f.hips.position.copy(f.now);
    this.mixer.update(dt);
    f.t += dt;
    const k = Math.min(1, f.t / 0.7), s = k * k * (3 - 2 * k);
    for (const b of f.bones) { b.now.copy(b.bone.quaternion); b.bone.quaternion.slerpQuaternions(b.from, b.now, s); }
    f.now.copy(f.hips.position);
    f.hips.position.lerpVectors(f.at, f.now, s);
    if (k >= 1) this._from = null;
  }

  // Put a weapon (WEAPONS id; 'fists' = nothing) or a torch into the right hand, so you can see
  // what someone is armed with. Only rigs with a Mixamo-style hand bone can hold one.
  hold(weapon) {
    if (!this.model || weapon === this._held) return;
    this._held = weapon;
    this._heldMesh?.removeFromParent();
    this._heldMesh = null;
    const name = weapon && weapon !== 'fists' && modelFor(weapon);
    let hand = null;
    if (name) this.model.traverse((o) => { if (!hand && o.isBone && /RightHand$/.test(o.name)) hand = o; });
    if (!hand) return;
    loadGLTF(name).then((gltf) => {
      if (this._held !== weapon) return; // changed again while loading
      const m = gltf.scene.clone(true), grip = GRIP[weapon] || { at: [0, 0.08, 0] };
      m.traverse((o) => {
        if (!o.isMesh) return;
        o.castShadow = this._shadow && grip.shadow !== false;
        if (grip.shadow !== false) this.shadowMeshes.push(o);
      });
      hand.updateWorldMatrix(true, false);
      // weapons are in metres with the muzzle/blade along -Z; the hand bone runs along
      // +Y towards the fingers and carries the rig's own scale
      const metre = 1 / (hand.getWorldScale(new THREE.Vector3()).y || 1);
      m.scale.setScalar(metre * (grip.scale || 1));
      if (!grip.upright) m.rotation.set(Math.PI / 2, 0, 0);
      m.position.set(...grip.at).multiplyScalar(metre);
      if (grip.flame) { const f = makeFlame(grip.flame.size); f.position.y = grip.flame.y; m.add(f); }
      hand.add(m);
      this._heldMesh = m;
    }).catch(() => {});
  }

  // Where the bone whose name ends in `name` is in the world, or null.
  bone(name) {
    const known = (this._bones ||= new Map());
    if (!this.model) return null;
    if (!known.has(name)) { let b = null; this.model.traverse((o) => { if (!b && o.isBone && o.name.endsWith(name)) b = o; }); known.set(name, b); }
    return known.get(name)?.getWorldPosition(new THREE.Vector3()) || null;
  }

  // The right arm points at a place in the world (a pole, client/story/poles.js) until told null.
  reach(to) { this._reaching = !!to; if (to) (this._reachTo ||= new THREE.Vector3()).copy(to); }

  // Raise the gun arm and point it straight ahead (or where reach() says), over whatever clip is playing: no
  // rig ships an aiming clip. `on` eases in and out. Call after the mixer ran.
  _aim(on, dt) {
    this._aimK = Math.max(0, Math.min(1, (this._aimK || 0) + (on ? dt * 6 : -dt * 4)));
    if (!this._aimK || this.dead || !this.model) return;
    if (this._arm === undefined) {
      const bone = (re) => { let b = null; this.model.traverse((o) => { if (!b && o.isBone && re.test(o.name)) b = o; }); return b; };
      const arm = [bone(/RightArm$/), bone(/RightForeArm$/), bone(/RightHand$/)];
      this._arm = arm.every(Boolean) ? arm : null;
    }
    if (!this._arm) return;
    const [upper, fore, hand] = this._arm;
    this.group.updateWorldMatrix(true, true);
    this.group.getWorldQuaternion(_q);
    _fwd.set(0, 0, 1).applyQuaternion(_q);
    if (this._reaching) _fwd.copy(this._reachTo).sub(upper.getWorldPosition(_a)).normalize();
    for (const [bone, child] of [[upper, fore], [fore, hand]]) {
      // turn the bone, in world space, until it points ahead
      bone.getWorldPosition(_a); child.getWorldPosition(_b);
      _b.sub(_a).normalize();
      _q.setFromUnitVectors(_b, _fwd).multiply(bone.getWorldQuaternion(_p));
      this._blend(bone, _q);
      bone.updateWorldMatrix(false, true);
    }
    // the hand completely: fingers ahead (y), weapon upright (z)
    _m.makeBasis(_a.crossVectors(_fwd, _up), _fwd, _up);
    this._blend(hand, _q.setFromRotationMatrix(_m));
  }

  _blend(bone, world) {
    bone.parent.getWorldQuaternion(_p).invert();
    bone.quaternion.slerp(_p.multiply(world), this._aimK);
  }

  // Dead hands: a torch goes out. Its flame shares one material, which fading the body would clone.
  dropTorch() { if (this._held === 'torch') this.hold('fists'); }

  // Only nearby characters cast shadows (each caster is an extra shadow-pass draw).
  setShadow(on) {
    if (this._shadow === on) return;
    this._shadow = on;
    for (const m of this.shadowMeshes) m.castShadow = on;
  }

  // Drive the animation from server-derived movement (speed in m/s) + attack
  // and crawl flags. Crawl wins over the speed-based clips (a crawler is slow
  // by definition); missing crawl clip falls through to the walk branch. `back`: the
  // body moves against its facing, so the legs run in reverse. `seat`: they sit (sit.js) or lie (lie.js). `climb`: { edge, k, floor },
  // onto something with their hands (climb.js).
  update(dt, speed, attacking, crawling = false, aiming = false, down = false, back = false, seat = null, climb = null) {
    if (!this.mixer) return;
    if (this._ragdoll) { this._ragdoll.update(dt); return; }
    if (this.dead) { this.mixer.update(dt); return; } // corpse: only run the death clip out
    if (this._tumble(down || (!!seat?.lie && !this._lie))) { if (this._from) this._riseStep(dt); else this.mixer.update(dt); return; }
    this._from = null;
    this._climb?.restore(); this._lie?.restore(); this._sit?.restore(); // the other way round than they were put on
    let want = 'idle';
    if (attacking && this.actions.attack) want = 'attack';
    else if (crawling && this.actions.crawl) want = 'crawl';
    else if (speed > this._runAt && this.actions.run) want = 'run';
    else if (speed > 0.25) want = this.actions.walk ? 'walk' : 'run';
    this._play(want);
    this._syncStride(this.state, speed, dt, back);
    this.mixer.update(dt);
    this._aim((aiming && !climb) || this._reaching, dt);
    this._applyFlinch(dt);
    for (const [pose, on] of [[this._sit, seat && !seat.lie], [this._lie, seat?.lie]]) if (on || pose?.active) pose?.apply(dt, on ? seat : null);
    if (climb || this._climb?.active) this._climb?.apply(dt, climb && { ...climb, high: 0, look: [0, 0] });
  }

  // Foot-speed sync: play a locomotion clip faster/slower in proportion to how
  // far the entity's real speed is from the clip's nominal one, on top of the
  // /debug compensation (which is calibrated at nominal). Without it anything
  // moving off-nominal — a zombie chasing at 3.0 m/s on a clip tuned for the
  // 2.2 m/s wander, a survivor pushed by a moveSpeeds override — slides.
  // Smoothed so snapshot jitter doesn't make the legs stutter, and clamped so
  // an extreme stays recognisable as a walk or a run instead of a blur.
  _syncStride(state, speed, dt, back) {
    const action = this.actions[state];
    if (!action) return;
    const ref = STRIDE_STATES.has(state) ? nominalSpeed(this.elementId, state) : 0;
    const want = ref > 0 ? Math.min(1.8, Math.max(0.6, speed / ref)) : 1;
    // snap on a clip change (the new clip starts at its own pace), else ease
    if (state !== this._strideState) this._stride = want;
    else this._stride += (want - this._stride) * Math.min(1, dt * 6);
    this._strideState = state;
    action.setEffectiveTimeScale(animSpeed(this.elementId, state) * this._stride * (back && ref > 0 ? -1 : 1));
  }

  // Has it got the bones to lie in bed (lie.js)?
  get lies() { return !!this._lie; }

  get yawOffset() { return this._yawOffset; }
}
