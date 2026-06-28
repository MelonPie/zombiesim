import * as THREE from 'three';

// Top-down aerial camera used in build mode. WASD pans, wheel zooms. A raycaster
// converts the mouse position to a ground point for structure placement.
export class BuildCamera {
  constructor(canvas, camera) {
    this.canvas = canvas;
    this.camera = camera;
    this.center = new THREE.Vector3(0, 0, 0);
    this.height = 40;
    this.keys = {};
    this.mouse = new THREE.Vector2();
    this.raycaster = new THREE.Raycaster();
    this.groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

    window.addEventListener('keydown', (e) => { this.keys[e.code] = true; });
    window.addEventListener('keyup', (e) => { this.keys[e.code] = false; });
    canvas.addEventListener('mousemove', (e) => {
      this.mouse.x = (e.clientX / window.innerWidth) * 2 - 1;
      this.mouse.y = -(e.clientY / window.innerHeight) * 2 + 1;
    });
    canvas.addEventListener('wheel', (e) => {
      if (!this.active) return;
      this.height = Math.max(15, Math.min(90, this.height + e.deltaY * 0.05));
    });
  }

  enter(focus) {
    this.active = true;
    if (focus) this.center.set(focus.x, 0, focus.z);
  }
  exit() {
    this.active = false;
  }

  update(dt) {
    if (!this.active) return;
    const speed = 24 * dt;
    if (this.keys['KeyW']) this.center.z -= speed;
    if (this.keys['KeyS']) this.center.z += speed;
    if (this.keys['KeyA']) this.center.x -= speed;
    if (this.keys['KeyD']) this.center.x += speed;
    this.camera.position.set(this.center.x, this.height, this.center.z + 0.01);
    this.camera.lookAt(this.center.x, 0, this.center.z);
  }

  // Where on the ground the mouse currently points (for placement).
  groundPoint() {
    this.raycaster.setFromCamera(this.mouse, this.camera);
    const pt = new THREE.Vector3();
    this.raycaster.ray.intersectPlane(this.groundPlane, pt);
    return pt;
  }

  // Raycaster configured from the current mouse position (for picking objects).
  raycast() {
    this.raycaster.setFromCamera(this.mouse, this.camera);
    return this.raycaster;
  }
}
