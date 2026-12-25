import * as THREE from 'three';
import { loadGLTF, modelGroup } from './models.js';
import { makeGrenadePin } from './assets.js';
import { makeFlame } from './flame.js';
import { modelFor, animOverride, animSpeed } from './assetConfig.js';
import { WEAPONS } from '@shared/constants.js';

// First-person viewmodel: the equipped weapon rendered as a child of the
// camera (bottom-right), with a small recoil kick on attack. Weapons without
// a model (crossbow, knuckles, ...) simply show empty hands like before.
//
// A weapon GLB may ship animation clips; if it does, the clip mapped to each
// logical action in /debug is played instead of the procedural kick. None of
// the shipped weapon models have clips today, so the procedural path is what
// you normally see — the /debug viewer previews the exact same curve.

// Viewmodel meshes live on their own layer: the frame is rendered twice
// (world without this layer, then depth-cleared viewmodel-only pass — see
// renderFrame in main.js) so nearby walls never clip the weapon while depth
// testing stays on (self-occlusion, and world decals can't draw over it).
export const VIEWMODEL_LAYER = 1;

// per-weapon placement: position (camera space) + euler so the weapon reads as
// held at an angle (dead-straight-ahead shows only its end-on cross-section).
// anim: 'recoil' kicks back+up (guns); 'swing' chops forward-down (melee/throw).
// Exported so the /debug viewer can show the weapon in its exact held pose.
export const PLACEMENTS = {
  // gun muzzles point along local −Z (measured from the grip's vertex
  // distribution): identity is already "away", plus a tiny inward cant
  pistol: { pos: [0.3, -0.26, -0.55], rot: [0, 0.15, 0], scale: 1.0, anim: 'recoil' },
  rifle: { pos: [0.28, -0.3, -0.72], rot: [0, 0.12, 0], scale: 0.8, anim: 'recoil' },
  grenade: { pos: [0.3, -0.28, -0.5], rot: [0.3, 0.6, 0.1], scale: 1.6, anim: 'swing' },
  // launcher tube is centred on its own origin (unlike the rifle, which sits on
  // its grip), so pushing it forward by half its length puts the rear over the
  // shoulder and leaves the grip, tube and warhead across the lower right —
  // push it much further and the 1.1 m tube shrinks to a distant stick
  rpg: { pos: [0.31, -0.28, -0.5], rot: [0.06, 0.15, 0], scale: 1.15, anim: 'recoil' },
  pickaxe: { pos: [0.34, -0.5, -0.62], rot: [0.35, Math.PI * 0.7, -0.15], scale: 0.75, anim: 'swing' },
  // bat GLB is Y-up with the knob at the origin — tilt it up-right into a
  // ready pose (x tips the barrel forward, z cants it across the view)
  bat: { pos: [0.34, -0.42, -0.6], rot: [0.7, 0.2, -0.45], scale: 1.0, anim: 'swing' },
  // gripped at its origin, blade along −Z: point it up and across the view
  knife: { pos: [0.27, -0.25, -0.5], rot: [0.45, 0.35, 0], scale: 1.0, anim: 'swing' },
  // stock on the right, bow across the view, aimed ahead
  crossbow: { pos: [0.24, -0.3, -0.5], rot: [0, 0.1, 0], scale: 1.0, anim: 'recoil' },
  // worn on the fist: finger holes across the view, studs forward
  knuckles: { pos: [0.2, -0.19, -0.4], rot: [-0.95, 0.3, 0.1], scale: 1.35, anim: 'swing' },
  // the 1.2 m stake, held by its lower half
  torch: { pos: [0.32, -0.42, -0.6], rot: [0.12, 0.2, 0.1], scale: 0.45, anim: 'swing' },
  // pinched close to the camera so a small berry still reads, and swung toward
  // the mouth when eaten
  strawberry: { pos: [0.2, -0.2, -0.32], rot: [0.2, 0, 0.2], scale: 0.8, anim: 'swing' },
  // turned so its front cross faces the camera, swung forward as it is applied
  medkit: { pos: [0.27, -0.34, -0.55], rot: [0.12, -0.3, 0.08], scale: 1.0, anim: 'swing' },
  // food, made in code (HELD): held up and brought to the mouth
  food: { pos: [0.24, -0.24, -0.48], rot: [0.1, 0.4, 0.05], scale: 0.8, anim: 'swing' },
  meat: { pos: [0.24, -0.22, -0.45], rot: [0.3, 0.5, 0.35], scale: 1.0, anim: 'swing' },
  rawmeat: { pos: [0.24, -0.22, -0.45], rot: [0.3, 0.5, 0.35], scale: 1.0, anim: 'swing' },
  flashlight: { pos: [0.26, -0.22, -0.42], rot: [0.06, 0.12, 0], scale: 1.0, anim: 'swing' },
};

// Held things without a model of their own.
const part = (geo, color, more = {}) => new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color, roughness: 0.7, ...more }));
const drumstick = (color, fat) => () => {
  const g = new THREE.Group();
  g.add(part(new THREE.SphereGeometry(0.06, 14, 10).scale(1, 1.25, 0.85).translate(0, 0.05, 0), color), part(new THREE.SphereGeometry(0.045, 12, 8).scale(1, 1, 0.8).translate(0.02, 0.085, 0.012), fat),
    part(new THREE.CylinderGeometry(0.011, 0.013, 0.12, 8).translate(0, -0.06, 0), 0xe8dfcb), part(new THREE.SphereGeometry(0.018, 8, 6).translate(0.008, -0.12, 0), 0xe8dfcb), part(new THREE.SphereGeometry(0.018, 8, 6).translate(-0.008, -0.12, 0), 0xe8dfcb));
  return g;
};
const HELD = {
  food: () => {
    const g = new THREE.Group(), tin = { metalness: 0.7, roughness: 0.35 };
    g.add(part(new THREE.CylinderGeometry(0.045, 0.045, 0.115, 20), 0xa9afb3, tin), part(new THREE.CylinderGeometry(0.0458, 0.0458, 0.08, 20, 1, true), 0xb5432e), part(new THREE.CylinderGeometry(0.0462, 0.0462, 0.02, 20, 1, true), 0xe7d9b0), part(new THREE.TorusGeometry(0.044, 0.003, 6, 20).rotateX(Math.PI / 2).translate(0, 0.057, 0), 0xc9ced1, tin));
    return g;
  },
  meat: drumstick(0x7b4a2b, 0x95603a), rawmeat: drumstick(0xb3423f, 0xd98a80),
};

// logical weapon action -> candidate clip names in the GLB (first match wins),
// the weapon counterpart of CLIP_CANDIDATES in character.js. The game drives the
// use action (shoot/melee/throw/place) itself; reload and equip exist so an
// imported animated weapon can have them mapped and previewed in /debug.
export const WEAPON_CLIP_CANDIDATES = {
  idle: ['Idle', 'Weapon_Idle', 'Idle_Weapon', 'Rest'],
  shoot: ['Shoot', 'Fire', 'Attack', 'Weapon_Shoot'],
  reload: ['Reload', 'Weapon_Reload'],
  melee: ['Swing', 'Melee', 'Chop', 'Attack'],
  throw: ['Throw', 'Toss', 'Swing'],
  place: ['Place', 'Plant', 'Swing'],
  equip: ['Equip', 'Draw', 'Take'],
};

// The actions that make sense for one weapon — a bat has nothing to reload, a
// grenade is thrown rather than fired, and the torch is a placeable you plant
// (see the left-click branch in main.js) rather than a weapon at all. Derived
// from WEAPONS so a newly added weapon gets the right set without a second
// table to maintain. The middle entry is the action the game itself drives.
export function weaponActions(id) {
  if (!PLACEMENTS[id]) return [];
  const w = WEAPONS[id];
  if (!w) return ['idle', 'place', 'equip'];           // carried placeable (torch)
  if (w.type === 'melee') return ['idle', 'melee', 'equip'];
  return w.ammo === id                                 // thrown: consumes itself
    ? ['idle', 'throw', 'equip']
    : ['idle', 'shoot', 'reload', 'equip'];
}

// The action ViewModel.kick() plays for a weapon: the one the game drives.
export function weaponUseAction(id) {
  return weaponActions(id)[1] || null;
}

// The clip the game would play for a weapon action, or null. Mirrors
// clipForState() in character.js: a /debug override wins over the candidates.
export function clipForWeaponAction(clips, action, elementId = null) {
  const override = elementId ? animOverride(elementId, action) : null;
  if (override) {
    const clip = THREE.AnimationClip.findByName(clips, override);
    if (clip) return clip;
  }
  const names = WEAPON_CLIP_CANDIDATES[action] || [];
  return names.map((n) => THREE.AnimationClip.findByName(clips, n)).find(Boolean) || null;
}

// The procedural kick curve, shared with the /debug viewer so its preview is
// the motion the player actually sees. `k` runs 0 -> 1 over the animation;
// returns the offsets to add to the weapon's resting placement.
export function viewmodelPose(anim, k) {
  const arc = Math.sin(k * Math.PI); // out and back
  return anim === 'swing'
    // chop: tip the head forward-down and push slightly ahead
    ? { dz: -arc * 0.18, dy: -arc * 0.08, rotX: -arc * 1.0 }
    // recoil: kick back toward the shoulder, muzzle up
    : { dz: arc * 0.09, dy: 0, rotX: arc * 0.15 };
}

const HELD_FLAME = { y: 0.46, size: 0.26 }; // on the held torch, at its own scale

// Held items that are not weapons, for the /debug viewer: the same model the
// player holds (and, for the torch, its flame).
function heldModel(id, flame = false) {
  const g = new THREE.Group();
  const m = modelGroup(modelFor(id));
  m.scale.setScalar(PLACEMENTS[id].scale);
  g.add(m);
  if (flame) { const f = makeFlame(HELD_FLAME.size); f.position.y = HELD_FLAME.y; g.add(f); }
  return g;
}
export const makeHeldTorch = () => heldModel('torch', true);
export const makeHeldStrawberry = () => heldModel('strawberry');
export const makeHeldMedkit = () => heldModel('medkit');

export class ViewModel {
  constructor(scene, camera) {
    scene.add(camera); // children of the camera only render if it's in the scene
    this.root = new THREE.Group();
    camera.add(this.root);
    this.current = null; // weapon id shown
    this.kickT = 0;
    this.reloadT = 0;
    this.reloadDur = 0; // > 0 while the procedural reload dip runs
    this.stowed = false; this.stowK = 0; // put away while the hands are needed (stow)
    this.holder = new THREE.Group();
    this.root.add(this.holder);
    this.mixer = null;   // only for weapon GLBs that ship clips
    this.actions = {};
    // warm the caches so switching weapons shows the model instantly
    for (const id of Object.keys(PLACEMENTS)) if (!HELD[id]) loadGLTF(modelFor(id) || id).catch(() => {});
  }

  setWeapon(id) {
    if (id === this.current) return;
    this.current = id;
    this.reloadDur = 0; // switching weapons interrupts the reload (as on the server)
    this.holder.clear();
    this.mixer = null;
    this.actions = {};
    const p = PLACEMENTS[id];
    if (!p) return; // no model for this weapon — empty hands
    // in-hand weapons follow the same /debug model override as the world models
    const name = modelFor(id) || id;
    (HELD[id] ? Promise.resolve({ scene: HELD[id](), animations: [] }) : loadGLTF(name)).then((gltf) => {
      if (this.current !== id) return; // switched again while loading
      const m = gltf.scene.clone(true);
      // the old grenade GLB has no pin — add the procedural one so the
      // treatment loop below applies the same on-top rendering to it
      if (name === 'grenade') m.add(makeGrenadePin());
      if (id === 'torch') {
        const f = makeFlame(HELD_FLAME.size / p.scale);
        f.position.y = HELD_FLAME.y / p.scale;
        m.add(f);
      }
      m.traverse((o) => {
        if (o.isMesh) {
          o.castShadow = false;
          o.receiveShadow = false;
          o.layers.set(VIEWMODEL_LAYER);
          if (!o.userData.sharedMaterial) o.material = o.material.clone();
        }
      });
      m.scale.setScalar(p.scale);
      m.rotation.order = 'YXZ'; // yaw first, then pitch — keeps the muzzle level
      m.rotation.set(...p.rot);
      this.holder.clear();
      this.holder.add(m);
      this.holder.position.set(...p.pos);
      this.holder.rotation.set(0, 0, 0);
      this._setupClips(gltf, m, id);
    });
  }

  // If the GLB ships animations, map them to the logical weapon actions the
  // same way characters do (/debug override first, then the candidate list) and
  // rest on idle. Weapons without clips keep the procedural kick.
  _setupClips(gltf, model, id) {
    const clips = gltf.animations || [];
    if (!clips.length) return;
    this.mixer = new THREE.AnimationMixer(model);
    for (const action of weaponActions(id)) {
      const clip = clipForWeaponAction(clips, action, id);
      if (!clip) continue;
      const a = this.mixer.clipAction(clip);
      a.setEffectiveTimeScale(animSpeed(id, action));
      this.actions[action] = a;
    }
    this.actions.idle?.play();
  }

  // small recoil impulse when the player attacks/fires — or the mapped attack
  // clip, when the model has one
  kick() {
    const clipAction = this.actions[weaponUseAction(this.current)];
    if (clipAction) {
      clipAction.reset();
      clipAction.setLoop(THREE.LoopOnce, 1);
      clipAction.clampWhenFinished = false;
      clipAction.play();
      return;
    }
    this.kickT = 1;
  }

  // Reload over `seconds` (the server's reload time): the mapped clip when the
  // GLB has one, otherwise the weapon dips out of view and comes back up.
  playReload(seconds) {
    const clipAction = this.actions.reload;
    if (clipAction) {
      clipAction.reset();
      clipAction.setLoop(THREE.LoopOnce, 1);
      clipAction.clampWhenFinished = false;
      clipAction.play();
      return;
    }
    this.reloadT = 0;
    this.reloadDur = Math.max(0.2, seconds);
  }

  setVisible(v) {
    this.root.visible = v;
  }

  // Climbing takes both hands: what one holds sinks out of view and comes back. It ends a reload, as on the server.
  stow(on) {
    if (on && !this.stowed && this.reloadDur) { this.reloadT = this.reloadDur; this.actions.reload?.stop(); }
    this.stowed = on;
  }

  update(dt) {
    this.stowK = Math.max(0, Math.min(1, this.stowK + (this.stowed ? dt / 0.12 : -dt / 0.2)));
    this.root.position.y = -0.6 * this.stowK * this.stowK;
    if (this.mixer) this.mixer.update(dt);
    const p = PLACEMENTS[this.current];
    if (!p) return;
    if (this.reloadDur) {
      // dip down + roll the gun over, hold, then swing back up
      this.reloadT += dt;
      const k = Math.min(1, this.reloadT / this.reloadDur);
      const arc = Math.sin(k * Math.PI);
      this.holder.position.y = p.pos[1] - arc * 0.3;
      this.holder.rotation.x = -arc * 0.5;
      this.holder.rotation.z = arc * 0.35;
      if (k >= 1) {
        this.reloadDur = 0;
        this.holder.rotation.set(0, 0, 0);
        this.holder.position.set(...p.pos);
      }
      return; // a kick during the reload would fight this
    }
    if (this.kickT > 0) {
      const speed = p.anim === 'swing' ? 3.2 : 6; // a chop takes longer than recoil
      this.kickT = Math.max(0, this.kickT - dt * speed);
      const { dz, dy, rotX } = viewmodelPose(p.anim, 1 - this.kickT); // 0 -> 1
      this.holder.rotation.x = rotX;
      this.holder.position.z = p.pos[2] + dz;
      this.holder.position.y = p.pos[1] + dy;
      if (this.kickT === 0) {
        this.holder.rotation.x = 0;
        this.holder.position.set(...p.pos);
      }
    }
  }
}
