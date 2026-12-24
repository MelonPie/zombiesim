import * as THREE from 'three';
import { PLAYER, WATER } from '@shared/constants.js';

const wrap = (a) => a - Math.PI * 2 * Math.round(a / (Math.PI * 2));

// First/third-person controller: pointer-lock mouse look + WASD. Produces a
// world-space movement intent for the server and positions the camera each frame.
export class FpsControls {
  constructor(canvas, camera) {
    this.canvas = canvas;
    this.camera = camera;
    this.keys = {};
    this.yaw = 0;
    this.pitch = 0;
    this.thirdPerson = false;
    this.enabled = true;
    this.locked = false;

    canvas.addEventListener('click', () => {
      if (this.enabled && !this.locked) this._lock();
    });
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === canvas;
    });
    document.addEventListener('mousemove', (e) => {
      if (!this.locked || !this.enabled) return;
      this.yaw -= e.movementX * 0.0025;
      this.pitch -= e.movementY * 0.0025;
      this.pitch = Math.max(-1.4, Math.min(1.4, this.pitch));
    });
    window.addEventListener('keydown', (e) => { this.keys[e.code] = true; });
    window.addEventListener('keyup', (e) => { this.keys[e.code] = false; });
  }

  // Panels switch the controller off to free the mouse and back on when they
  // close. If it was us who let go of the pointer, take it back too: otherwise
  // every loot window, workbench or inventory ends with a visible cursor and a
  // dead camera until you click into the game (report lbkxq). Browsers allow this
  // without a click exactly because the page, not the user, released it; if one
  // refuses anyway, clicking the canvas still works.
  setEnabled(v) {
    this.enabled = v;
    if (!v) {
      if (this.locked) { this._released = true; document.exitPointerLock(); }
    } else if (this._released) {
      this._released = false;
      this._lock();
    }
  }

  _lock() {
    // a promise in current browsers, undefined in older ones
    this.canvas.requestPointerLock()?.catch?.(() => {});
  }

  toggleView() {
    this.thirdPerson = !this.thirdPerson;
  }

  // Crouch is a TOGGLE, not a held key: you crawl through a tunnel for many
  // seconds, and the server may refuse to let you stand again while something
  // is overhead, so a held key would fight the simulation.
  // Not in water to the hips: there C is down and Space up, for as long as they are held.
  toggleCrouch() {
    if (!this.wet) this.crouch = !this.crouch;
  }
  get low() { return this.wet ? !!this.keys['KeyC'] : !!this.crouch; }
  get up() { return !!this.keys['Space']; }

  // Every frame: how deep the player stands in water, and what the server says of them. Whoever swims
  // has the eyes where the server has them; going down moves the body, not the eyes in it.
  inWater(depth, { swim, crouch } = {}) {
    this.wet = depth > WATER.HIPS || !!swim;
    if (this.wet) this.crouch = false;
    this.lowEyes = swim ? !!crouch : null;
  }

  // On a seat ({ eye: height of the eyes, yaw: the way it faces, back: m the eyes are behind its middle, at the
  // pillow of a bed }) or off it (null). Whoever sits down is
  // turned round to look the way the seat does, and from then on looks where they like.
  sit(seat) {
    if (seat && !this.seat) { this._toTurn = wrap(seat.yaw - this.yaw); this._toLift = seat.back ? 0.1 - this.pitch : 0; } // who lies down was looking at the bed
    if (!seat) this._toTurn = this._toLift = 0;
    this.seat = seat;
    if (seat) this._seatYaw = seat.yaw;
  }

  // World-space movement intent from WASD relative to current yaw.
  getMoveIntent() {
    let fz = 0, fx = 0;
    if (this.keys['KeyW']) fz += 1;
    if (this.keys['KeyS']) fz -= 1;
    if (this.keys['KeyA']) fx -= 1;
    if (this.keys['KeyD']) fx += 1;
    if (fx === 0 && fz === 0) return { x: 0, z: 0, sprint: false, crouch: this.low };
    // forward vector from yaw (z forward when yaw 0)
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    // forward = (sin, cos); screen-right = (-cos, sin). D (fx>0) strafes right.
    const wx = fz * sin - fx * cos;
    const wz = fz * cos + fx * sin;
    return { x: wx, z: wz, sprint: !!this.keys['ShiftLeft'], crouch: this.low };
  }

  // Position the camera from the local player's interpolated world position.
  updateCamera(playerPos) {
    // ease between stances so ducking into a hole is a movement, not a cut
    const want = this.seat ? this.seat.eye : this.lowEyes ?? this.low ? PLAYER.CROUCH_EYE_HEIGHT : PLAYER.EYE_HEIGHT;
    if (this._eye === undefined) this._eye = want;
    this._eye += (want - this._eye) * 0.25;
    const eye = this._eye;
    this._back = (this._back || 0) + ((this.seat?.back || 0) - (this._back || 0)) * 0.25;
    const bx = -Math.sin(this._seatYaw || 0) * this._back, bz = -Math.cos(this._seatYaw || 0) * this._back;
    if (this._toTurn) {
      const step = Math.abs(this._toTurn) < 0.01 ? this._toTurn : this._toTurn * 0.15;
      this.yaw += step; this._toTurn -= step;
    }
    if (this._toLift) {
      const step = Math.abs(this._toLift) < 0.01 ? this._toLift : this._toLift * 0.15;
      this.pitch += step; this._toLift -= step;
    }
    if (this.thirdPerson) {
      const dist = 5;
      const cx = playerPos.x - Math.sin(this.yaw) * dist;
      const cz = playerPos.z - Math.cos(this.yaw) * dist;
      this.camera.position.set(cx, playerPos.y + eye + 1.6 + this.pitch * -2, cz);
      this.camera.lookAt(playerPos.x, playerPos.y + eye, playerPos.z);
    } else {
      this.camera.position.set(playerPos.x + bx, playerPos.y + eye, playerPos.z + bz);
      const dir = new THREE.Vector3(
        Math.sin(this.yaw) * Math.cos(this.pitch),
        Math.sin(this.pitch),
        Math.cos(this.yaw) * Math.cos(this.pitch)
      );
      this.camera.lookAt(
        this.camera.position.x + dir.x,
        this.camera.position.y + dir.y,
        this.camera.position.z + dir.z
      );
    }
  }

  // Ray from the camera along the aim direction (for ranged attacks).
  getAim() {
    const dir = new THREE.Vector3(
      Math.sin(this.yaw) * Math.cos(this.pitch),
      Math.sin(this.pitch),
      Math.cos(this.yaw) * Math.cos(this.pitch)
    );
    return {
      origin: { x: this.camera.position.x, y: this.camera.position.y, z: this.camera.position.z },
      dir: { x: dir.x, y: dir.y, z: dir.z },
    };
  }
}
