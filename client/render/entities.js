import * as THREE from 'three';
import { makeHumanoid, makeArrow, makeGrenade } from './assets.js';
import { modelGroup } from './models.js';
import { Character } from './character.js';
import { V, surfaceVyTerrain } from '@shared/voxel.js';
import { getItem } from '@shared/items.js';
import { ZOMBIE, NET } from '@shared/constants.js';

const ANIM_DISTANCE = 46; // only step mixers within this range of the camera (perf)
const SHADOW_DISTANCE = 30; // only nearby characters cast shadows (perf)
const BAR_DISTANCE = 32; // hp bars are unreadable beyond this anyway

// Dropped-item world models (survival pack / gun packs); others use a color box.
const ITEM_MODELS = {
  wood: 'item_wood', metal: 'item_metal', nails: 'item_nails',
  cloth: 'item_cloth', electronics: 'item_electronics', plastic: 'item_plastic',
  pistol: 'pistol', rifle: 'rifle', grenade: 'grenade', pickaxe: 'pickaxe',
};

// Overhead health bar: two billboard sprites at the SAME local point above the
// head (a point offset is yaw-invariant, and sprites always face the camera).
// The fill is left-anchored in screen space via sprite.center so it drains
// toward the right like a classic hp bar.
const BAR_W = 0.85; // inner fill width at full hp (m)
function makeHpBar() {
  const group = new THREE.Group();
  const bg = new THREE.Sprite(new THREE.SpriteMaterial({
    color: 0x141414, transparent: true, opacity: 0.75, depthWrite: false,
  }));
  bg.scale.set(BAR_W + 0.06, 0.11, 1);
  const fill = new THREE.Sprite(new THREE.SpriteMaterial({ color: 0x2ecc71, depthWrite: false }));
  fill.scale.set(BAR_W, 0.065, 1);
  fill.renderOrder = 1;
  group.add(bg);
  group.add(fill);
  group.position.y = 2.3;
  group.userData.fill = fill;
  return group;
}

function updateHpBar(bar, hp, maxHp) {
  const frac = Math.max(0, Math.min(1, (hp || 0) / (maxHp || 1)));
  const fill = bar.userData.fill;
  const w = Math.max(0.001, frac * BAR_W);
  fill.scale.x = w;
  // keep the fill's LEFT edge fixed at the bar's left border in screen space
  fill.center.set((BAR_W / 2) / w, 0.5);
  fill.material.color.setHSL(0.33 * frac, 0.75, 0.5); // green -> red
}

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
    this.cullDist = 80; // matches the draw-distance setting (fog hides them anyway)
  }

  setCullDistance(m) { this.cullDist = m; }

  setSeed(seed) { this.seed = seed; }
  // Fallback only — the server sends authoritative y for all entities.
  groundY(x, z) { return (surfaceVyTerrain(Math.floor(x / V), Math.floor(z / V), this.seed) + 1) * V; }

  // Spawn a toppled, fading corpse where an entity died (visual death indicator).
  spawnCorpse(x, z, y, kind = 'human') {
    const group = makeHumanoid(kind === 'zombie' ? 'zombie' : 'human');
    const tint = kind === 'zombie' ? 0x47611f : 0x556070;
    group.traverse((o) => {
      if (o.material) {
        o.material = o.material.clone(); // don't tint shared materials
        o.material.color.setHex(tint);
        o.material.transparent = true;
        // fading meshes must not write depth — they'd punch invisible holes
        // into transparent surfaces drawn after them (e.g. the water)
        o.material.depthWrite = false;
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
      // depthWrite would keep occluding the (later-drawn) water even after the
      // ball has faded to invisible — the "sea disappears in the explosion
      // radius" bug. Draw after water instead.
      new THREE.MeshBasicMaterial({ color: 0xff7a18, transparent: true, opacity: 0.85, depthWrite: false })
    );
    ball.renderOrder = 3;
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
    this._sync(state.players, this.humans, (p) =>
      new Character(this.scene, p.controlled ? 'player' : 'survivor', p.controlled ? 'player' : 'human'));
    this._sync(state.zombies, this.zombies, () => new Character(this.scene, 'zombie', 'zombie'));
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
        const fallback = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 0.3), new THREE.MeshStandardMaterial({ color }));
        fallback.castShadow = true;
        if (it.itemId === 'grenade') m = makeGrenade();
        else m = ITEM_MODELS[it.itemId] ? modelGroup(ITEM_MODELS[it.itemId], fallback) : fallback;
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

  _sync(list, map, makeChar) {
    const seen = new Set();
    for (const e of list) {
      seen.add(e.id);
      let entry = map.get(e.id);
      if (!entry) {
        const character = makeChar(e);
        this.scene.add(character.group);
        const y = e.y ?? this.groundY(e.x, e.z);
        entry = {
          group: character.group, character,
          target: { x: e.x, y, z: e.z, yaw: e.yaw }, data: e, speed: 0,
        };
        character.group.position.set(e.x, y, e.z);
        entry.bar = makeHpBar();
        character.group.add(entry.bar);
        map.set(e.id, entry);
      }
      // animation speed from successive server snapshots — stable at 15 Hz.
      // (Deriving it from per-frame interpolated movement spiked after every
      // snapshot and decayed until the next, flapping clips across the
      // idle/walk/run thresholds — the "zombies jigger" bug.)
      const sdx = e.x - entry.target.x, sdz = e.z - entry.target.z;
      const netSpeed = Math.min(8, Math.hypot(sdx, sdz) * NET.TICK_HZ); // clamp: respawn teleports aren't "running"
      entry.speed += (netSpeed - entry.speed) * 0.5;
      entry.target.x = e.x;
      entry.target.y = e.y ?? this.groundY(e.x, e.z);
      entry.target.z = e.z;
      entry.target.yaw = e.yaw;
      entry.data = e;
      // visibility (distance cull + first-person hide) is owned by interpolate()
      if (e.id !== this.localId) updateHpBar(entry.bar, e.hp, e.maxHp ?? ZOMBIE.MAX_HEALTH);
    }
    for (const [id, entry] of map) {
      if (!seen.has(id)) {
        this.scene.remove(entry.group);
        map.delete(id);
      }
    }
  }

  _makeProjectile(kind) {
    switch (kind) {
      case 'bullet': {
        // bright tracer streak
        const m = new THREE.Mesh(
          new THREE.CylinderGeometry(0.015, 0.015, 0.35, 4),
          new THREE.MeshBasicMaterial({ color: 0xffe082 })
        );
        return m;
      }
      case 'grenade':
        return makeGrenade();
      case 'rocket': {
        const m = new THREE.Mesh(
          new THREE.CylinderGeometry(0.05, 0.07, 0.5, 6),
          new THREE.MeshStandardMaterial({ color: 0x6d4c41 })
        );
        return m;
      }
      default:
        return makeArrow();
    }
  }

  _syncProjectiles(list) {
    const seen = new Set();
    for (const p of list) {
      seen.add(p.id);
      let m = this.projectiles.get(p.id);
      if (!m) {
        m = this._makeProjectile(p.kind);
        m.userData.kind = p.kind;
        this.scene.add(m);
        this.projectiles.set(p.id, m);
      }
      m.position.set(p.x, p.y, p.z);
      m.userData.grounded = p.grounded;
      m.userData.id = p.id;
      if (p.kind === 'grenade') {
        m.rotation.x += 0.2; // tumble
      } else {
        // orient the shaft along the velocity; grounded arrows lie flat along travel
        _dir.set(p.vx || 0, p.grounded ? 0 : (p.vy || 0), p.vz || 0);
        if (_dir.lengthSq() > 1e-4) {
          _dir.normalize();
          m.quaternion.setFromUnitVectors(ARROW_UP, _dir);
        }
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
  interpolate(dt, camPos) {
    const k = Math.min(1, dt * 12);
    const cull2 = this.cullDist * this.cullDist;
    for (const map of [this.humans, this.zombies]) {
      for (const entry of map.values()) {
        const { group, target } = entry;
        const px = group.position.x, pz = group.position.z;
        group.position.x += (target.x - px) * k;
        group.position.z += (target.z - pz) * k;
        group.position.y += (target.y - group.position.y) * k; // server-authoritative height
        // shortest-arc yaw lerp
        let dy = target.yaw - group.rotation.y;
        while (dy > Math.PI) dy -= Math.PI * 2;
        while (dy < -Math.PI) dy += Math.PI * 2;
        group.rotation.y += dy * k;
        // distance cull: far characters are inside the fog anyway, and every
        // visible one costs draw calls in both the shadow and the main pass
        const cdx = group.position.x - (camPos?.x ?? 0);
        const cdz = group.position.z - (camPos?.z ?? 0);
        const d2 = camPos ? cdx * cdx + cdz * cdz : 0;
        const isLocal = entry.data.id === this.localId;
        group.visible = d2 < cull2 && !(isLocal && this._hideLocal);
        entry.bar.visible = !isLocal && d2 < BAR_DISTANCE * BAR_DISTANCE;
        // animation: snapshot-derived speed (see _sync) → walk/run/idle; zombies bite in range
        if (entry.character) {
          entry.character.setShadow(d2 < SHADOW_DISTANCE * SHADOW_DISTANCE);
          if (group.visible && d2 < ANIM_DISTANCE * ANIM_DISTANCE) {
            const attacking = entry.data.state === 'chase' && entry.speed < 0.4;
            entry.character.update(dt, entry.speed, attacking);
          }
        }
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
