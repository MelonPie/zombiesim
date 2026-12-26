// The border of every base while one builds (#63): a band on the ground with a low wall on it. The
// camera of build mode looks straight down, where the wall alone is a hair; and the band is drawn
// once more, fainter, through trees, houses and hills.

import * as THREE from 'three';
import { BASE } from '@shared/bases.js';
import { waterTop } from '@shared/lakes.js';

const STEP = 0.5, LIFT = 0.06, HIGH = 0.35, HALF = 0.15; // HALF: of the band, within the cell its point stands in the middle of
const OWN = 0xffb347, FREE = 0x2ecc71, TAKEN = 0xe74c3c;

// Round the square, a point every STEP: [x, y, z][], the last one beside the first.
export function borderPoints(base, groundY) {
  const n = BASE.SIZE / STEP, h = BASE.SIZE / 2, points = [];
  for (const [cx, cz, dx, dz] of [[-h, -h, 1, 0], [h, -h, 0, 1], [h, h, -1, 0], [-h, h, 0, -1]]) {
    for (let i = 0; i < n; i++) {
      const x = base.x + cx + dx * i * STEP, z = base.z + cz + dz * i * STEP;
      points.push([x, groundY(x, z) + LIFT, z]);
    }
  }
  return points;
}

// The band, and with `wall` what stands on it.
function shape(base, points, wall) {
  const at = [], index = [], n = points.length, k = wall ? 4 : 2, edge = BASE.SIZE / 2 - 1e-6;
  const side = (d) => (Math.abs(d) > edge ? Math.sign(d) * HALF : 0);
  points.forEach(([x, y, z], i) => {
    const ox = side(x - base.x), oz = side(z - base.z), a = i * k, b = ((i + 1) % n) * k;
    at.push(x - ox, y, z - oz, x + ox, y, z + oz);
    index.push(a, b, a + 1, b, b + 1, a + 1);
    if (!wall) return;
    at.push(x, y, z, x, y + HIGH, z);
    index.push(a + 2, b + 2, a + 3, b + 2, b + 3, a + 3);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
  g.setIndex(index);
  return g;
}

const paint = (color, opacity, depthTest) => new THREE.MeshBasicMaterial({ color, opacity, depthTest, transparent: true, depthWrite: false, side: THREE.DoubleSide });
const look = (color) => ({ ribbon: paint(color, 0.6, true), through: paint(color, 0.35, false) });

export class BaseBorders {
  constructor(scene, worldView) {
    this.world = worldView;
    this.group = new THREE.Group();
    this.group.visible = false;
    scene.add(this.group);
    this.looks = { own: look(OWN), free: look(FREE), taken: look(TAKEN) };
    this.rings = [];
    this.drawn = null; // which bases the rings are of
    this.ghost = null; // { ring, x, z }
  }

  show(on) {
    this.group.visible = on;
    this._clear(); // the ground may have changed since the last time
  }

  // In every frame of build mode. `ghost`: the marker about to be placed, { x, z, ok }.
  update(ghost) {
    if (!this.group.visible) return;
    const bases = Object.values(this.world.structureData).filter((s) => s.type === 'base');
    const key = bases.map((b) => `${b.id},${b.x},${b.z}`).join(';');
    if (key !== this.drawn) {
      this.rings.forEach((r) => this._remove(r));
      this.rings = bases.map((b) => this._ring(b, this.looks.own));
      this.drawn = key;
    }
    if (this.ghost && (!ghost || ghost.x !== this.ghost.x || ghost.z !== this.ghost.z)) {
      this._remove(this.ghost.ring);
      this.ghost = null;
    }
    if (!ghost) return;
    const mats = ghost.ok ? this.looks.free : this.looks.taken;
    this.ghost ||= { ring: this._ring(ghost, mats), x: ghost.x, z: ghost.z };
    [this.ghost.ring.children[0].material, this.ghost.ring.children[1].material] = [mats.ribbon, mats.through];
  }

  // The floor or the ground, and over a lake its surface.
  _height(x, z) {
    const y = this.world.groundY(x, z);
    return waterTop(this.world.water, x, y + 0.01, z) ?? y;
  }

  _ring(base, mats) {
    const points = borderPoints(base, (x, z) => this._height(x, z)), ring = new THREE.Group();
    const ribbon = new THREE.Mesh(shape(base, points, true), mats.ribbon), through = new THREE.Mesh(shape(base, points, false), mats.through);
    ribbon.name = 'ribbon';
    through.renderOrder = 5;
    ring.add(ribbon, through);
    this.group.add(ring);
    return ring;
  }

  _remove(ring) {
    this.group.remove(ring);
    for (const o of ring.children) o.geometry.dispose();
  }

  _clear() {
    this.rings.forEach((r) => this._remove(r));
    if (this.ghost) this._remove(this.ghost.ring);
    this.rings = []; this.drawn = null; this.ghost = null;
  }
}
