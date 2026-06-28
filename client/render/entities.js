import * as THREE from 'three';
import { makeHumanoid, makeArrow } from './assets.js';
import { terrainHeight } from '@shared/terrain.js';
import { getCraters } from '../craters.js';
import { getItem } from '@shared/items.js';

const ARROW_UP = new THREE.Vector3(0, 1, 0); // arrow shaft's local axis
const _dir = new THREE.Vector3(); // scratch vector (avoid per-frame allocation)

// Renders dynamic entities (humans, zombies, projectiles) and smoothly
// interpolates their transforms between server state snapshots (~15 Hz).
export class EntityView {
  constructor(scene) {
    this.scene = scene;
    this.humans = new Map(); // id -> { group, target:{x,z,yaw}, data }
    this.zombies = new Map();
    this.projectiles = new Map();
    this.corpses = []; // transient death markers: { group, life }
    this.localId = null;
    this.seed = 1337;
  }

  setSeed(seed) { this.seed = seed; }
  groundY(x, z) { return terrainHeight(x, z, this.seed, getCraters()); }

  // Spawn a toppled, fading corpse where an entity died (visual death indicator).
  spawnCorpse(x, z, y, kind = 'human') {
    const group = makeHumanoid(kind === 'zombie' ? 'zombie' : 'human');
    const tint = kind === 'zombie' ? 0x47611f : 0x556070;
    group.traverse((o) => {
      if (o.material) {
        o.material = o.material.clone(); // don't tint shared materials
        o.material.color.setHex(tint);
        o.material.transparent = true;
      }
    });
    group.position.set(x, (y ?? this.groundY(x, z)) + 0.3, z);
    group.rotation.x = Math.PI / 2; // lying down
    this.scene.add(group);
    this.corpses.push({ group, life: 2.5 });
  }

  // Expanding fireball flash for an explosion (reuses the corpse fade ticker).
  spawnExplosion(x, y, z, radius = 4) {
    const group = new THREE.Group();
    const ball = new THREE.Mesh(
      new THREE.SphereGeometry(radius * 0.6, 12, 12),
      new THREE.MeshBasicMaterial({ color: 0xff7a18, transparent: true, opacity: 0.85 })
    );
    group.add(ball);
    group.position.set(x, y, z);
    group.userData.grow = radius; // expand to this over its life
    this.scene.add(group);
    this.corpses.push({ group, life: 0.5, explosion: true });
  }

  setLocalId(id) {
    this.localId = id;
  }

  applyState(state) {
    this._sync(state.players, this.humans, (p) => makeHumanoid('human', p.controlled));
    this._sync(state.zombies, this.zombies, () => makeHumanoid('zombie'));
    this._syncProjectiles(state.projectiles);
    this._syncDropped(state.droppedItems || []);
  }

  _syncDropped(list) {
    if (!this.dropped) this.dropped = new Map(); // id -> mesh
    const seen = new Set();
    for (const it of list) {
      seen.add(it.id);
      let m = this.dropped.get(it.id);
      if (!m) {
        const def = getItem(it.itemId);
        const color = def?.color ?? 0xdddddd;
        m = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 0.3), new THREE.MeshStandardMaterial({ color }));
        m.castShadow = true;
        m.userData = { id: it.id, itemId: it.itemId, qty: it.qty };
        this.scene.add(m);
        this.dropped.set(it.id, m);
      }
      m.position.set(it.x, it.y + 0.15, it.z);
    }
    for (const [id, m] of this.dropped) {
      if (!seen.has(id)) { this.scene.remove(m); this.dropped.delete(id); }
    }
  }

  _sync(list, map, make) {
    const seen = new Set();
    for (const e of list) {
      seen.add(e.id);
      let entry = map.get(e.id);
      if (!entry) {
        const group = make(e);
        // recolour controlled players dynamically
        this.scene.add(group);
        entry = { group, target: { x: e.x, y: e.y ?? this.groundY(e.x, e.z), z: e.z, yaw: e.yaw }, data: e };
        group.position.set(e.x, entry.target.y, e.z);
        map.set(e.id, entry);
      }
      entry.target.x = e.x;
      entry.target.y = e.y ?? this.groundY(e.x, e.z);
      entry.target.z = e.z;
      entry.target.yaw = e.yaw;
      entry.data = e;
      // hide the local player's own body in first person (toggled by camera code)
      entry.group.visible = !(e.id === this.localId && this._hideLocal);
    }
    for (const [id, entry] of map) {
      if (!seen.has(id)) {
        this.scene.remove(entry.group);
        map.delete(id);
      }
    }
  }

  _syncProjectiles(list) {
    const seen = new Set();
    for (const p of list) {
      seen.add(p.id);
      let m = this.projectiles.get(p.id);
      if (!m) {
        m = makeArrow();
        this.scene.add(m);
        this.projectiles.set(p.id, m);
      }
      m.position.set(p.x, p.y, p.z);
      m.userData.grounded = p.grounded;
      m.userData.id = p.id;
      // orient the shaft along the velocity; grounded arrows lie flat along travel
      _dir.set(p.vx || 0, p.grounded ? 0 : (p.vy || 0), p.vz || 0);
      if (_dir.lengthSq() > 1e-4) {
        _dir.normalize();
        m.quaternion.setFromUnitVectors(ARROW_UP, _dir);
      }
    }
    for (const [id, m] of this.projectiles) {
      if (!seen.has(id)) {
        this.scene.remove(m);
        this.projectiles.delete(id);
      }
    }
  }

  setHideLocal(v) {
    this._hideLocal = v;
  }

  // Called every render frame for smoothing.
  interpolate(dt) {
    const k = Math.min(1, dt * 12);
    for (const map of [this.humans, this.zombies]) {
      for (const { group, target } of map.values()) {
        group.position.x += (target.x - group.position.x) * k;
        group.position.z += (target.z - group.position.z) * k;
        group.position.y += (target.y - group.position.y) * k; // server-authoritative height
        // shortest-arc yaw lerp
        let dy = target.yaw - group.rotation.y;
        while (dy > Math.PI) dy -= Math.PI * 2;
        while (dy < -Math.PI) dy += Math.PI * 2;
        group.rotation.y += dy * k;
      }
    }
    // spin dropped items so they're noticeable
    if (this.dropped) for (const m of this.dropped.values()) m.rotation.y += dt * 1.5;
    // fade out corpses + explosion flashes
    for (let i = this.corpses.length - 1; i >= 0; i--) {
      const c = this.corpses[i];
      c.life -= dt;
      if (c.explosion) {
        const t = Math.max(0, c.life / 0.5);
        const s = 1 + (1 - t) * 1.4; // expand
        c.group.scale.setScalar(s);
        c.group.traverse((m) => { if (m.material) m.material.opacity = t * 0.85; });
      } else {
        const o = Math.max(0, c.life / 2.5);
        c.group.traverse((m) => { if (m.material) m.material.opacity = o; });
      }
      if (c.life <= 0) {
        this.scene.remove(c.group);
        this.corpses.splice(i, 1);
      }
    }
  }

  getLocal() {
    return this.localId ? this.humans.get(this.localId) : null;
  }
}
