import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { DAYNIGHT } from '../render/scene.js';
import { clipForState } from '../render/character.js';
import { PLACEMENTS, clipForWeaponAction, viewmodelPose } from '../render/viewmodel.js';
import { animSpeed } from '../render/assetConfig.js';
import { build, weaponKey } from './catalog.js';

// How long a procedural weapon-action preview takes, and which kick curve it
// uses. Mirrors ViewModel.update: recoil runs at 6/s, a swing at 3.2/s. The
// actions the game drives itself use the weapon's own placement anim
// (anim: null); reload and equip get a slower, readable pass.
const VM_PREVIEW = {
  shoot: { rate: 6, anim: null },
  melee: { rate: 3.2, anim: null },
  throw: { rate: 3.2, anim: null },
  place: { rate: 3.2, anim: null },
  reload: { rate: 1.2, anim: 'swing' },
  equip: { rate: 2.2, anim: 'swing' },
};

const BG = { dark: 0x1a1d21, light: 0xdfe4ea };

// Standalone asset/animation viewer. Builds its own minimal, well-lit scene
// (simple background + ground shadow catcher + grid/axes) and loads any catalog
// asset via the game's own factories. Exposes an imperative API (used by both
// the DOM controls and window.__viewer for scripted/headless verification).
export class Viewer {
  constructor(canvas) {
    this.canvas = canvas;
    this.onState = () => {};   // (info) => void — pushed each ~0.25s + on change
    this.onClips = () => {};   // (clipNames[], currentName) => void

    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer = renderer;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(BG.dark);
    this.scene = scene;
    this._bg = 'dark';

    const camera = new THREE.PerspectiveCamera(45, 1, 0.05, 500);
    camera.position.set(3, 2.4, 4);
    this.camera = camera;

    const controls = new OrbitControls(camera, canvas);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.target.set(0, 0.9, 0);
    controls.autoRotateSpeed = 2.2;
    this.controls = controls;

    // lights
    this.hemi = new THREE.HemisphereLight(0xbcd0e0, 0x4a4438, 0.85);
    scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xfff2dc, 1.3);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.camera.near = 0.1;
    this.sun.shadow.camera.far = 40;
    this.sun.shadow.bias = -0.0005;
    const s = 6;
    Object.assign(this.sun.shadow.camera, { left: -s, right: s, top: s, bottom: -s });
    scene.add(this.sun);
    scene.add(this.sun.target);
    // an optional warm point light to preview emissive / torch-style lighting
    this.torch = new THREE.PointLight(0xffa64d, 0, 12, 2);
    this.torch.position.set(0.6, 1.3, 0.6);
    this.torch.castShadow = true;
    this.torch.shadow.mapSize.set(512, 512);
    scene.add(this.torch);

    // ground shadow catcher (transparent — only shadows show, keeps bg simple)
    this.ground = new THREE.Mesh(
      new THREE.PlaneGeometry(60, 60),
      new THREE.ShadowMaterial({ opacity: 0.32 })
    );
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.receiveShadow = true;
    scene.add(this.ground);

    // textured treadmill floor: scrolls at groundSpeed (m/s) opposite the facing
    // so foot slip vs real in-game movement speed is visible. Sits just below
    // the shadow catcher, so shadows still land "on the grass".
    this._floorMeters = 60 / 30; // plane meters per texture repeat
    this.floorTex = new THREE.TextureLoader().load(
      `${import.meta.env.BASE_URL || '/'}textures/grass.jpg`);
    this.floorTex.wrapS = this.floorTex.wrapT = THREE.RepeatWrapping;
    this.floorTex.repeat.set(30, 30);
    this.floorTex.colorSpace = THREE.SRGBColorSpace;
    this.floor = new THREE.Mesh(
      new THREE.PlaneGeometry(60, 60),
      new THREE.MeshStandardMaterial({ map: this.floorTex, roughness: 1 })
    );
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.position.y = -0.01;
    scene.add(this.floor);
    this.groundSpeed = 0; // m/s the world would move under the character

    this.grid = new THREE.GridHelper(20, 20, 0x556070, 0x33383f);
    scene.add(this.grid);
    this.axes = new THREE.AxesHelper(1.5);
    scene.add(this.axes);

    // pivot holds the current asset; its yaw is the entity facing. The forward
    // arrow is a child so it always points where the asset "faces" (+Z at yaw 0).
    this.pivot = new THREE.Group();
    scene.add(this.pivot);
    this.arrow = new THREE.ArrowHelper(new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0.05, 0), 1.6, 0x2ecc71, 0.4, 0.24);
    this.arrow.add(this._label('FORWARD', 0x2ecc71));
    this.pivot.add(this.arrow);

    // movement trail (world-space line)
    this._trailMax = 200;
    this._trailGeo = new THREE.BufferGeometry();
    this._trailPos = new Float32Array(this._trailMax * 3);
    this._trailGeo.setAttribute('position', new THREE.BufferAttribute(this._trailPos, 3));
    this._trailGeo.setDrawRange(0, 0);
    this.trail = new THREE.Line(this._trailGeo, new THREE.LineBasicMaterial({ color: 0x2ecc71 }));
    this.trail.visible = false;
    scene.add(this.trail);
    this._trailN = 0;

    // state
    this.current = null;      // catalog id
    this._loadSeq = 0;        // bumped per select(); stale loads bail on it
    this.object = null;       // current Object3D (child of pivot)
    this.model = null;        // skinned model (characters)
    this.gltf = null;
    this.mixer = null;
    this.action = null;
    this.clipName = null;
    this.clips = [];
    this.rootMotion = 0;   // metres of root motion baked out of the playing clip
    this.playing = true;
    this.speed = 1;
    this.clipMult = 1; // per-action compensation multiplier (from asset config)
    this.loop = true;
    this.yaw = 0;
    this.tod = 0.5;
    this.move = false;
    this.turntable = false;
    this.firstPerson = false; // weapons: hold the model exactly where the player sees it
    this.vmAction = null;     // weapon action previewed procedurally (no clip)
    this._vm = null;          // { anim, rate, t } while a procedural preview runs
    this._vmRest = null;      // resting transform the preview nudges around
    this.error = null;
    this.dims = { w: 0, h: 0, d: 0 };
    this.skelHelper = null;
    this.bboxHelper = null;
    this._wire = false;

    this.setTimeOfDay(0.5);
    this._resize();
    window.addEventListener('resize', () => this._resize());

    this._clock = new THREE.Clock();
    this._infoAccum = 0;
    this._loop = this._loop.bind(this);
    requestAnimationFrame(this._loop);
  }

  // ---- selection / loading ----
  async select(id) {
    this._clearObject();
    // Sequence, not just `current`: re-selecting the SAME id (picking a model
    // writes the config, which reselects) used to pass the id check, and since
    // the first load hadn't set this.object yet there was nothing for the second
    // _clearObject to remove — so both models ended up in the pivot. The
    // leftover stood in its bind pose over the animating one, which reads as a
    // rig that won't animate.
    const seq = ++this._loadSeq;
    this.current = id;
    this.error = null;
    this.clips = [];
    this.clipName = null;
    this.onClips([], null);
    try {
      const { object, gltf, model } = await build(id);
      if (this._loadSeq !== seq) return; // superseded
      this.object = object;
      this.gltf = gltf;
      this.model = model;
      this.pivot.add(object);
      if (gltf && model) {
        this._setupMixer(gltf, model);
        this.mixer.update(0); // deterministic t=0 pose for the one-time measure
      }
      // a first-person pose only makes sense for weapons; re-apply it for the
      // newly selected one, or drop out of it entirely
      if (this.firstPerson) {
        if (weaponKey(id)) {
          this.firstPerson = false; // re-pose: force setFirstPerson past its no-op guard
          this.setFirstPerson(true);
          this._applyWireframe();
          this._emitState();
          return;
        }
        this.setFirstPerson(false); // not a weapon — back to the orbit view
      }
      this._reframe();
      // Static model factories swap their GLB in async — re-measure shortly
      // after. Animated characters must NOT be re-measured: mid-clip poses move
      // the bounding box, so a later reframe visibly jumped the model.
      if (!this.mixer) {
        setTimeout(() => {
          if (this._loadSeq !== seq) return;
          this._frameCache = null; // the swapped-in GLB needs a fresh measure
          this._reframe();
        }, 700);
      }
      this._applyWireframe();
      this._emitState();
    } catch (e) {
      this.error = String(e && e.message || e);
      this._emitState();
    }
  }

  _clearObject() {
    // Everything but the forward arrow, not just this.object: a load that was
    // superseded before it finished still added its model to the pivot.
    for (const child of [...this.pivot.children]) {
      if (child !== this.arrow) this.pivot.remove(child);
    }
    this._removeSkeleton();
    this._removeBBox();
    this.object = null; this.model = null; this.gltf = null;
    this.mixer = null; this.action = null; this.rootMotion = 0;
    this._vm = null; this._vmRest = null; this.vmAction = null;
    this._frameCache = null;
    this.pivot.position.set(0, 0, 0);
    this._trailN = 0; this._trailGeo.setDrawRange(0, 0);
  }

  _setupMixer(gltf, model) {
    this.mixer = new THREE.AnimationMixer(model);
    this.clips = (gltf.animations || []).map((c) => c.name);
    this.onClips(this.clips, null);
    if (this.clips.length) this.playClip(this.clips[0]);
  }

  // Measure the object once per load and cache it (relative to the object's
  // transform, so repeat calls are idempotent) — re-measuring an animated model
  // mid-clip would shift it by the pose's bbox drift. Also refreshes `dims`,
  // which the info overlay shows even when the object isn't being framed.
  _measure() {
    if (this._frameCache) return this._frameCache;
    // precise so skinned characters are grounded/framed from their posed verts;
    // boneMatrices must be refreshed first (stale on a fresh clone even after
    // mixer.update(0)) or the CPU-skinned measure collapses
    this.object.updateMatrixWorld(true);
    this.object.traverse((o) => { if (o.isSkinnedMesh) o.skeleton.update(); });
    const box = new THREE.Box3().setFromObject(this.object, true);
    if (!isFinite(box.min.x)) return null;
    const size = new THREE.Vector3(); box.getSize(size);
    const center = new THREE.Vector3(); box.getCenter(center);
    this.dims = { w: +size.x.toFixed(2), h: +size.y.toFixed(2), d: +size.z.toFixed(2) };
    this._frameCache = {
      size,
      offset: center.sub(this.object.position), // bbox center relative to the object transform
      minY: box.min.y - this.object.position.y,
    };
    return this._frameCache;
  }

  // frame the object: recenter X/Z, rest on ground, fit the camera + shadow cam
  _reframe() {
    if (!this.object) return;
    const m = this._measure();
    if (!m) return;
    // in first-person the held pose owns the transform and the camera — measure
    // (so dims stay honest) but don't reframe
    if (this.firstPerson) return;
    const { size } = m;
    // place the object so it is centered on X/Z and its base sits at y=0
    this.object.position.x = -m.offset.x;
    this.object.position.z = -m.offset.z;
    this.object.position.y = -m.minY;

    const maxDim = Math.max(size.x, size.y, size.z) || 1;
    const fov = this.camera.fov * Math.PI / 180;
    const dist = (maxDim / 2) / Math.tan(fov / 2) * 1.7 + maxDim * 0.3;
    const cy = size.y * 0.55;
    this.camera.position.set(dist * 0.7, cy + maxDim * 0.4, dist);
    this.controls.target.set(0, cy, 0);
    this.controls.update();
    // keep the ground shadow camera tight around the object
    const s = Math.max(4, maxDim * 1.2);
    Object.assign(this.sun.shadow.camera, { left: -s, right: s, top: s, bottom: -s });
    this.sun.shadow.camera.far = maxDim * 6 + 20;
    this.sun.shadow.camera.updateProjectionMatrix();
    // arrow scales a touch with the object
    this._updateBBox();
  }

  // ---- animation ----
  // `mult` is the per-action compensation multiplier (asset config); manual
  // clip-list previews play at 1×, game-state previews pass the configured one.
  playClip(name, mult = 1) {
    if (!this.mixer || !this.gltf) return;
    const clip = THREE.AnimationClip.findByName(this.gltf.animations || [], name);
    if (!clip) return;
    this._stopVmPreview(); // a real clip supersedes the procedural preview
    if (this.action) this.action.fadeOut(0.2);
    this.clipMult = mult;
    this.action = this.mixer.clipAction(clip);
    this.action.reset();
    this.action.setLoop(this.loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
    this.action.clampWhenFinished = !this.loop;
    this.action.setEffectiveTimeScale(this.speed * this.clipMult);
    this.action.fadeIn(0.2).play();
    this.action.paused = !this.playing;
    this.clipName = name;
    // metres of forward travel the loader baked out of this clip (models.js) —
    // worth showing, since it is the difference between the clip as authored and
    // the in-place motion the game plays
    this.rootMotion = clip.userData?.rootMotion || 0;
    this.onClips(this.clips, name);
    this._emitState();
  }
  // Play what the GAME would show for a logical state, resolved through the
  // same mapping the game uses: a configured override for this element wins,
  // then the candidate list (CLIP_CANDIDATES for characters,
  // WEAPON_CLIP_CANDIDATES for weapons). Plays at the configured compensation
  // speed, exactly like the game will. Weapons whose GLB has no matching clip
  // fall back to the procedural viewmodel kick, which is what the player sees.
  // Returns { clip, procedural } — clip is null when nothing could be played.
  setGameState(state) {
    const wk = weaponKey(this.current);
    if (wk) {
      const clip = this.gltf
        ? clipForWeaponAction(this.gltf.animations || [], state, this.current) : null;
      if (clip) {
        this._stopVmPreview();
        this.playClip(clip.name, animSpeed(this.current, state));
        return { clip: clip.name, procedural: false };
      }
      return { clip: null, procedural: this._startVmPreview(wk, state) };
    }
    if (!this.gltf) return { clip: null, procedural: false };
    const clip = clipForState(this.gltf.animations || [], state, this.current);
    if (clip) this.playClip(clip.name, animSpeed(this.current, state));
    return { clip: clip ? clip.name : null, procedural: false };
  }

  // Can this element actually show the given state? Weapon actions always can
  // (procedural fallback); a character state needs a clip that resolves, so the
  // button for a state its model lacks can be greyed out.
  hasGameState(state) {
    if (weaponKey(this.current)) return true;
    if (!this.gltf) return false;
    return !!clipForState(this.gltf.animations || [], state, this.current);
  }

  // ---- procedural weapon preview ----
  // Loop the game's own recoil/swing curve (viewmodelPose) on the displayed
  // weapon so shoot/melee/reload/equip show something with the clip-less GLBs
  // that ship today. 'idle' just rests the weapon at its placement pose.
  _startVmPreview(wk, action) {
    const p = PLACEMENTS[wk];
    if (!p) return false;
    this._stopVmPreview(); // restore the rest pose before nudging it again
    if (action === 'idle') { this.vmAction = 'idle'; this._emitState(); return true; }
    const preset = VM_PREVIEW[action];
    if (!preset) return false;
    this._vm = { anim: preset.anim || p.anim, rate: preset.rate, t: 0 };
    this.vmAction = action;
    this._emitState();
    return true;
  }
  _stopVmPreview() {
    this._vm = null;
    this.vmAction = null;
    this._applyVmRest();
  }
  // reset the weapon to its resting offsets (the preview only nudges the object
  // relative to wherever _reframe or the first-person pose put it)
  _applyVmRest() {
    if (!this.object || !this._vmRest) return;
    this.object.position.copy(this._vmRest.pos);
    this.object.rotation.x = this._vmRest.rotX;
  }
  _tickVmPreview(dt) {
    if (!this._vm || !this.object || !this.playing) return;
    if (!this._vmRest) {
      this._vmRest = { pos: this.object.position.clone(), rotX: this.object.rotation.x };
    }
    this._vm.t += dt * this._vm.rate * this.speed;
    if (this._vm.t >= 1) this._vm.t -= 1; // loop so the motion is watchable
    const { dz, dy, rotX } = viewmodelPose(this._vm.anim, this._vm.t);
    this.object.position.z = this._vmRest.pos.z + dz;
    this.object.position.y = this._vmRest.pos.y + dy;
    this.object.rotation.x = this._vmRest.rotX + rotX;
  }

  // ---- first-person pose ----
  // Snap the camera to the player's eye (origin, looking −Z) and put the weapon
  // exactly where viewmodel.js holds it, so what you tune here is what the
  // player sees. Toggling off restores the orbit framing.
  setFirstPerson(v) {
    const on = !!v;
    if (on === this.firstPerson) return;
    this.firstPerson = on;
    this._vmRest = null;
    if (on) {
      const wk = weaponKey(this.current);
      const p = wk && PLACEMENTS[wk];
      if (!p || !this.object) { this.firstPerson = false; return; }
      this._measure(); // in its natural transform, before the held pose overwrites it
      this.controls.enabled = false;
      this.controls.autoRotate = false;
      this.setMove(false); // a translating pivot would walk the weapon out of frame
      this.camera.fov = 70; // matches the game camera
      this.camera.position.set(0, 0, 0);
      this.camera.lookAt(0, 0, -1);
      this.camera.updateProjectionMatrix();
      this.object.scale.setScalar(p.scale);
      this.object.rotation.order = 'YXZ';
      this.object.rotation.set(...p.rot);
      this.object.position.set(...p.pos);
      this.pivot.rotation.y = 0;
    } else {
      this.controls.enabled = true;
      this.controls.autoRotate = this.turntable;
      this.camera.fov = 45;
      this.camera.updateProjectionMatrix();
      if (this.object) { this.object.scale.setScalar(1); this.object.rotation.set(0, 0, 0); }
      this.pivot.rotation.y = this.yaw * Math.PI / 180;
      this._reframe();
    }
    // the world helpers are meaningless inside the eye — hide them, restoring
    // whatever the user had toggled when leaving first-person
    if (on) {
      // only on the first entry — re-posing for another weapon must not capture
      // the already-hidden helpers as the user's settings
      this._preFp ??= {
        arrow: this.arrow.visible, grid: this.grid.visible,
        axes: this.axes.visible, floor: this.floor.visible, ground: this.ground.visible,
      };
      this.arrow.visible = this.grid.visible = this.axes.visible = false;
      this.floor.visible = this.ground.visible = false;
    } else if (this._preFp) {
      this.arrow.visible = this._preFp.arrow;
      this.grid.visible = this._preFp.grid;
      this.axes.visible = this._preFp.axes;
      this.floor.visible = this._preFp.floor;
      this.ground.visible = this._preFp.ground;
      this._preFp = null;
    }
    this._emitState();
  }
  // Live-update the compensation multiplier of the playing clip (slider drag).
  setClipMult(m) {
    this.clipMult = +m || 1;
    if (this.action) this.action.setEffectiveTimeScale(this.speed * this.clipMult);
    this._emitState();
  }

  setPlaying(v) { this.playing = !!v; if (this.action) this.action.paused = !v; this._emitState(); }
  togglePlaying() { this.setPlaying(!this.playing); }
  setSpeed(v) { this.speed = +v; if (this.action) this.action.setEffectiveTimeScale(this.speed * this.clipMult); this._emitState(); }
  setLoop(v) {
    this.loop = !!v;
    if (this.action) { this.action.setLoop(v ? THREE.LoopRepeat : THREE.LoopOnce, Infinity); this.action.clampWhenFinished = !v; }
  }
  scrub(t01) { // 0..1 across the clip
    if (!this.action || !this.action.getClip()) return;
    this.action.paused = true; this.playing = false;
    this.action.time = t01 * this.action.getClip().duration;
    this.mixer.update(0);
    this._emitState();
  }
  clipProgress() {
    if (!this.action || !this.action.getClip()) return { t: 0, dur: 0 };
    const dur = this.action.getClip().duration || 0;
    return { t: dur ? (this.action.time % dur) : 0, dur };
  }

  // ---- movement / orientation ----
  setYaw(deg) { this.yaw = deg; this.pivot.rotation.y = deg * Math.PI / 180; this._emitState(); }
  setGroundSpeed(v) { this.groundSpeed = Math.max(0, +v || 0); this._emitState(); }
  setFloor(v) { this.floor.visible = !!v; }
  setMove(v) {
    this.move = !!v;
    this.trail.visible = this.move;
    if (!this.move) { this.pivot.position.set(0, 0, 0); this._trailN = 0; this._trailGeo.setDrawRange(0, 0); }
    this._emitState();
  }

  // ---- lighting ----
  setTimeOfDay(t) {
    this.tod = Math.min(1, Math.max(0, +t));
    const ang = (this.tod - 0.25) * Math.PI * 2;
    const elev = Math.sin(ang), horiz = Math.cos(ang);
    const day = elev > 0;
    const dir = new THREE.Vector3(day ? horiz : -horiz, Math.abs(elev) + 0.15, 0.35).normalize();
    this.sun.position.copy(dir).multiplyScalar(12);
    this.sun.target.position.set(0, 0.8, 0);
    this.sun.target.updateMatrixWorld();
    const c0 = new THREE.Color(), c1 = new THREE.Color();
    if (day) {
      const w = Math.min(1, elev / 0.35);
      this.sun.color.copy(c0.setHex(DAYNIGHT.sunWarm)).lerp(c1.setHex(DAYNIGHT.sunNoon), w);
      this.sun.intensity = 0.4 + elev * 1.0;
      this.hemi.intensity = 0.25 + elev * 0.7;
    } else {
      this.sun.color.setHex(DAYNIGHT.moon);
      this.sun.intensity = 0.18;
      this.hemi.intensity = 0.14;
    }
    this._emitState();
  }
  setSunIntensity(v) { this.sun.intensity = +v; }
  setAmbient(v) { this.hemi.intensity = +v; }
  setShadows(v) { this.renderer.shadowMap.enabled = !!v; this.scene.traverse((o) => { if (o.material) o.material.needsUpdate = true; }); }
  setTorch(v) { this.torch.intensity = v ? 18 : 0; }
  setBackground(kind) {
    this._bg = kind === 'light' ? 'light' : 'dark';
    this.scene.background.setHex(BG[this._bg]);
    this.grid.material.opacity = 1;
  }

  // ---- display toggles ----
  setWireframe(v) { this._wire = !!v; this._applyWireframe(); }
  _applyWireframe() {
    if (!this.object) return;
    this.object.traverse((o) => {
      if (!o.material) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      mats.forEach((m) => { if ('wireframe' in m) m.wireframe = this._wire; });
    });
  }
  setSkeleton(v) {
    this._removeSkeleton();
    if (v && this.model) { this.skelHelper = new THREE.SkeletonHelper(this.model); this.scene.add(this.skelHelper); }
  }
  _removeSkeleton() { if (this.skelHelper) { this.scene.remove(this.skelHelper); this.skelHelper = null; } }
  setBBox(v) {
    this._removeBBox();
    this._bboxOn = !!v;
    this._updateBBox();
  }
  _updateBBox() {
    if (!this._bboxOn || !this.object) return;
    this._removeBBox();
    const box = new THREE.Box3().setFromObject(this.object);
    this.bboxHelper = new THREE.Box3Helper(box, 0xffcc33);
    this.scene.add(this.bboxHelper);
  }
  _removeBBox() { if (this.bboxHelper) { this.scene.remove(this.bboxHelper); this.bboxHelper = null; } }
  setGrid(v) { this.grid.visible = !!v; }
  setAxes(v) { this.axes.visible = !!v; }
  setArrow(v) { this.arrow.visible = !!v; }
  setTurntable(v) { this.turntable = !!v; this.controls.autoRotate = !!v; }
  resetView() { this._reframe(); }

  // ---- screenshot ----
  screenshot() {
    this.renderer.render(this.scene, this.camera);
    return this.canvas.toDataURL('image/png');
  }

  // ---- info ----
  getInfo() {
    const p = this.clipProgress();
    const info = this.renderer.info.render;
    // world position of the displayed object AND its animated root bone — the
    // bone reveals root motion (clips that translate the rig) that the object
    // transform alone can't show. Used by headless stability checks.
    let pos = null, rootPos = null;
    if (this.object) {
      const v = this.object.getWorldPosition(new THREE.Vector3());
      pos = { x: +v.x.toFixed(3), y: +v.y.toFixed(3), z: +v.z.toFixed(3) };
      let root = null;
      this.object.traverse((o) => { if (!root && o.isBone) root = o; });
      if (root) {
        const rv = root.getWorldPosition(new THREE.Vector3());
        rootPos = { x: +rv.x.toFixed(3), y: +rv.y.toFixed(3), z: +rv.z.toFixed(3) };
      }
    }
    return {
      model: this.current, clip: this.clipName, clips: this.clips,
      playing: this.playing, speed: this.speed, clipMult: this.clipMult,
      groundSpeed: this.groundSpeed, yaw: this.yaw, tod: this.tod,
      move: this.move, dims: this.dims, time: +p.t.toFixed(2), duration: +p.dur.toFixed(2),
      rootMotion: this.rootMotion,
      drawCalls: info.calls, tris: info.triangles, error: this.error,
      background: this._bg, pos, rootPos,
      // weapon preview: which action is showing and whether it is clip-driven
      vmAction: this.vmAction, firstPerson: this.firstPerson,
    };
  }
  _emitState() { this.onState(this.getInfo()); }

  // ---- helpers ----
  _label(text, color) {
    const c = document.createElement('canvas');
    c.width = 256; c.height = 64;
    const g = c.getContext('2d');
    g.fillStyle = '#' + color.toString(16).padStart(6, '0');
    g.font = 'bold 40px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, 128, 34);
    const tex = new THREE.CanvasTexture(c);
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }));
    sp.scale.set(0.9, 0.22, 1);
    sp.position.set(0, 0, 1.75); // near the arrow tip (arrow points +Z)
    return sp;
  }

  _resize() {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  _loop() {
    const dt = Math.min(0.05, this._clock.getDelta());
    if (this.mixer && this.playing) this.mixer.update(dt * this.speed);
    this.object?.userData.tick?.(this.playing ? dt * this.speed : 0); // what is animated without clips (deer, rabbit)
    this._tickVmPreview(dt);

    // treadmill: scroll the floor texture opposite the facing at groundSpeed,
    // scaled by the preview speed so slow-motion inspection stays in sync
    if (this.groundSpeed > 0 && this.floor.visible && this.playing) {
      const th = this.pivot.rotation.y;
      const d = this.groundSpeed * this.speed * dt / this._floorMeters;
      this.floorTex.offset.x += Math.sin(th) * d;
      this.floorTex.offset.y -= Math.cos(th) * d;
    }

    if (this.move) {
      const th = this.pivot.rotation.y;
      const v = 1.4; // m/s walk-ish
      this.pivot.position.x += Math.sin(th) * v * dt;
      this.pivot.position.z += Math.cos(th) * v * dt;
      if (this.pivot.position.length() > 6) { this.pivot.position.set(0, 0, 0); this._trailN = 0; }
      // record trail (world base of the pivot)
      const i = this._trailN % this._trailMax;
      this._trailPos[i * 3] = this.pivot.position.x;
      this._trailPos[i * 3 + 1] = 0.03;
      this._trailPos[i * 3 + 2] = this.pivot.position.z;
      this._trailN++;
      this._trailGeo.setDrawRange(0, Math.min(this._trailN, this._trailMax));
      this._trailGeo.attributes.position.needsUpdate = true;
    }

    // OrbitControls.update() has no `enabled` guard and ends with
    // object.lookAt(target) — running it in first-person would re-aim the camera
    // away from the held weapon every frame. Nothing else moves the camera there.
    if (!this.firstPerson) this.controls.update();
    this.renderer.render(this.scene, this.camera);

    this._infoAccum += dt;
    if (this._infoAccum > 0.2) { this._infoAccum = 0; this._emitState(); }
    requestAnimationFrame(this._loop);
  }
}
