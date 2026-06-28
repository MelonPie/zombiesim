import * as THREE from 'three';
import { PLAYER } from '@shared/constants.js';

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
      if (this.enabled && !this.locked) canvas.requestPointerLock();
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

  setEnabled(v) {
    this.enabled = v;
    if (!v && this.locked) document.exitPointerLock();
  }

  toggleView() {
    this.thirdPerson = !this.thirdPerson;
  }

  // World-space movement intent from WASD relative to current yaw.
  getMoveIntent() {
    let fz = 0, fx = 0;
    if (this.keys['KeyW']) fz += 1;
    if (this.keys['KeyS']) fz -= 1;
    if (this.keys['KeyA']) fx -= 1;
    if (this.keys['KeyD']) fx += 1;
    if (fx === 0 && fz === 0) return { x: 0, z: 0, sprint: false };
    // forward vector from yaw (z forward when yaw 0)
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    // forward = (sin, cos); screen-right = (-cos, sin). D (fx>0) strafes right.
    const wx = fz * sin - fx * cos;
    const wz = fz * cos + fx * sin;
    return { x: wx, z: wz, sprint: !!this.keys['ShiftLeft'] };
  }

  // Position the camera from the local player's interpolated world position.
  updateCamera(playerPos) {
    const eye = PLAYER.EYE_HEIGHT;
    if (this.thirdPerson) {
      const dist = 5;
      const cx = playerPos.x - Math.sin(this.yaw) * dist;
      const cz = playerPos.z - Math.cos(this.yaw) * dist;
      this.camera.position.set(cx, playerPos.y + eye + 1.6 + this.pitch * -2, cz);
      this.camera.lookAt(playerPos.x, playerPos.y + eye, playerPos.z);
    } else {
      this.camera.position.set(playerPos.x, playerPos.y + eye, playerPos.z);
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
