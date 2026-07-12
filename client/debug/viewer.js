import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { DAYNIGHT } from '../render/scene.js';
import { clipForState } from '../render/character.js';
import { build } from './catalog.js';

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
    this.object = null;       // current Object3D (child of pivot)
    this.model = null;        // skinned model (characters)
    this.gltf = null;
    this.mixer = null;
    this.action = null;
    this.clipName = null;
    this.clips = [];
    this.playing = true;
    this.speed = 1;
    this.loop = true;
    this.yaw = 0;
    this.tod = 0.5;
    this.move = false;
    this.turntable = false;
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
    this.current = id;
    this.error = null;
    this.clips = [];
    this.clipName = null;
    this.onClips([], null);
    try {
      const { object, gltf, model } = await build(id);
      if (this.current !== id) return; // superseded
      this.object = object;
      this.gltf = gltf;
      this.model = model;
      this.pivot.add(object);
      if (gltf && model) {
        this._setupMixer(gltf, model);
        this.mixer.update(0); // deterministic t=0 pose for the one-time measure
      }
      this._reframe();
      // Static model factories swap their GLB in async — re-measure shortly
      // after. Animated characters must NOT be re-measured: mid-clip poses move
      // the bounding box, so a later reframe visibly jumped the model.
      if (!this.mixer) {
        setTimeout(() => {
          if (this.current !== id) return;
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
    if (this.object) this.pivot.remove(this.object);
    this._removeSkeleton();
    this._removeBBox();
    this.object = null; this.model = null; this.gltf = null;
    this.mixer = null; this.action = null;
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

  // frame the object: recenter X/Z, rest on ground, fit the camera + shadow cam.
  // The measurement is taken ONCE per load and cached (relative to the object's
  // transform, so repeat calls are idempotent) — re-measuring an animated model
  // mid-clip would shift it by the pose's bbox drift.
  _reframe() {
    if (!this.object) return;
    let m = this._frameCache;
    if (!m) {
      // precise so skinned characters are grounded/framed from their posed verts
      this.object.updateWorldMatrix(true, true);
      const box = new THREE.Box3().setFromObject(this.object, true);
      if (!isFinite(box.min.x)) return;
      const size = new THREE.Vector3(); box.getSize(size);
      const center = new THREE.Vector3(); box.getCenter(center);
      m = this._frameCache = {
        size,
        offset: center.sub(this.object.position), // bbox center relative to the object transform
        minY: box.min.y - this.object.position.y,
      };
    }
    const { size } = m;
    // place the object so it is centered on X/Z and its base sits at y=0
    this.object.position.x = -m.offset.x;
    this.object.position.z = -m.offset.z;
    this.object.position.y = -m.minY;
    this.dims = { w: +size.x.toFixed(2), h: +size.y.toFixed(2), d: +size.z.toFixed(2) };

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
  playClip(name) {
    if (!this.mixer || !this.gltf) return;
    const clip = THREE.AnimationClip.findByName(this.gltf.animations || [], name);
    if (!clip) return;
    if (this.action) this.action.fadeOut(0.2);
    this.action = this.mixer.clipAction(clip);
    this.action.reset();
    this.action.setLoop(this.loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
    this.action.clampWhenFinished = !this.loop;
    this.action.setEffectiveTimeScale(this.speed);
    this.action.fadeIn(0.2).play();
    this.action.paused = !this.playing;
    this.clipName = name;
    this.onClips(this.clips, name);
    this._emitState();
  }
  // Play the clip the GAME would use for a logical state (idle/walk/run/attack),
  // resolved through the same CLIP_CANDIDATES mapping as character.js.
  setGameState(state) {
    if (!this.gltf) return null;
    const clip = clipForState(this.gltf.animations || [], state);
    if (clip) this.playClip(clip.name);
    return clip ? clip.name : null;
  }

  setPlaying(v) { this.playing = !!v; if (this.action) this.action.paused = !v; this._emitState(); }
  togglePlaying() { this.setPlaying(!this.playing); }
  setSpeed(v) { this.speed = +v; if (this.action) this.action.setEffectiveTimeScale(v); this._emitState(); }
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
      playing: this.playing, speed: this.speed, yaw: this.yaw, tod: this.tod,
      move: this.move, dims: this.dims, time: +p.t.toFixed(2), duration: +p.dur.toFixed(2),
      drawCalls: info.calls, tris: info.triangles, error: this.error,
      background: this._bg, pos, rootPos,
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

    this.controls.update();
    this.renderer.render(this.scene, this.camera);

    this._infoAccum += dt;
    if (this._infoAccum > 0.2) { this._infoAccum = 0; this._emitState(); }
    requestAnimationFrame(this._loop);
  }
}
