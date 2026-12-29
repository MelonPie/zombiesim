import * as THREE from 'three';
import { makeHumanoid, makeArrow, makeGrenade } from './assets.js';
import { modelGroup } from './models.js';
import { Character } from './character.js';
import { Animal } from './animal.js';
import { modelFor } from './assetConfig.js';
import { makeBubble } from './bubble.js';
import { TORCH_LIGHT, carriedLight } from './carried.js';
import { Straight } from './straight.js';
import { supportY } from '@shared/voxel.js';
import { getItem } from '@shared/items.js';
import { ZOMBIE, NET } from '@shared/constants.js';
import { seatOf } from '@shared/seats.js';

const ANIM_DISTANCE = 46; // only step mixers within this range of the camera (perf)
const SHADOW_DISTANCE = 30; // only nearby characters cast shadows (perf)
const BAR_DISTANCE = 32; // hp bars are unreadable beyond this anyway

// Dropped-item world models (survival pack / gun packs); others use a color box.
export const ITEM_MODELS = {
  wood: 'item_wood', metal: 'item_metal', nails: 'item_nails',
  cloth: 'item_cloth', electronics: 'item_electronics', plastic: 'item_plastic',
  pistol: 'pistol', rifle: 'rifle', grenade: 'grenade', pickaxe: 'pickaxe',
  bat: 'bat', rpg: 'rpg', knife: 'knife', crossbow: 'crossbow', knuckles: 'knuckles',
  torch: 'torch', medkit: 'medkit', strawberry: 'strawberry', flashlight: 'flashlight', food: 'item_food',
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

const CORPSE_LIFE = 60; // seconds a body lies there before it is gone (report xhy53)
const CORPSE_MAX = 30; // more bodies than this and the oldest go early: each is a skinned draw
const CORPSE_SETTLE = 8; // seconds after which the death clip has long finished
const CORPSE_FADE = 1.5; // last seconds of that, spent fading out

// Height of the floor under a body lying at height y.
const supportBelow = (world, x, y, z) => supportY(world.vctx, x, z, y + 0.4);

const ARROW_UP = new THREE.Vector3(0, 1, 0); // arrow shaft's local axis
const _dir = new THREE.Vector3(); // scratch vector (avoid per-frame allocation)

// Renders dynamic entities (humans, zombies, projectiles) and smoothly
// interpolates their transforms between server state snapshots (~15 Hz).
export class EntityView {
  constructor(scene, world = null) {
    this.scene = scene;
    this.world = world; // WorldView: what dead bodies fall onto
    this.humans = new Map(); // id -> { group, target:{x,z,yaw}, data }
    this.zombies = new Map();
    this.animals = new Map(); // id -> { group, animal, target, speed, state }
    this.projectiles = new Map();
    this.corpses = []; // transient death markers: { group, life }
    // bodies that vanished from the last snapshot, held for one message so the
    // death event right behind it can claim the rig (see _claimCorpse)
    this.retired = new Map(); // id -> entry
    this.localId = null;
    this.pace = 1; // fast forward (/longsim): how many ticks an update covers, runners go 4 m in 16
    this.seed = 1337;
    this.cullDist = 80; // matches the draw-distance setting (fog hides them anyway)
  }

  setCullDistance(m) { this.cullDist = m; }

  setSeed(seed) { this.seed = seed; }
  // Fallback only — the server sends authoritative y for all entities.
  groundY(x, z) { return this.world?.vctx ? this.world.groundY(x, z) : 0; }

  // Mark an entity's death. The entity's OWN rig becomes a ragdoll, shoved by `push`
  // (`id` names the body that just left the snapshot); a rig physics can't handle plays
  // its death clip; everything else gets the procedural toppling corpse below.
  spawnCorpse(x, z, y, kind = 'human', id = null, push = null) {
    if (id != null && this._claimCorpse(id, x, y, z, push)) return;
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
    this.corpses.push({ group, life: CORPSE_LIFE, fade: CORPSE_FADE });
  }

  // Turn the dead entity's own animated rig into the corpse: keep the GLB in
  // the scene and let it fall (or play its death clip), instead of swapping the character for
  // the procedural blocky humanoid (which read as "it turns into the old model
  // when it dies", report hf0uu). Returns false when the body is already gone
  // or its rig can do neither, so the caller can fall back.
  _claimCorpse(id, x, y, z, push) {
    const entry = this.retired.get(id);
    if (!entry?.character) return false;
    // smoothing leaves it a step behind the server; only a big gap is worth a jump
    const at = entry.group.position;
    const here = Math.hypot(at.x - x, at.z - z) < 1 && Math.abs(at.y - (y ?? at.y)) < 0.6;
    if (!here) at.set(x, y ?? this.groundY(x, z), z);
    const yaw = entry.target.yaw, speed = Math.min(4, entry.speed);
    const fell = this.world?.vctx && entry.character.ragdoll({
      ...this.world.obstacles(x, z), push,
      velocity: { x: Math.sin(yaw) * speed, y: 0, z: Math.cos(yaw) * speed },
    });
    if (!fell && !entry.character.playDeath()) return false;
    this.retired.delete(id);
    const { group, character } = entry;
    character.dropTorch();
    if (entry.bar) group.remove(entry.bar); // no hp bar over a corpse
    if (entry.bubble) this._bubble(entry, null);
    if (!fell) group.position.set(x, y ?? this.groundY(x, z), z);
    group.visible = true; // it may have died while distance-culled
    this.corpses.push({ id, human: character.kind !== 'zombie', group, character, life: CORPSE_LIFE, fade: CORPSE_FADE });
    return true;
  }

  // A fallen human comes back (report 4yr4u): the body lying there gets up as it lies.
  // Without one (joined later, already faded) somebody looking the same just stands there.
  _rise(z) {
    const [element, key, id] = z.from;
    const i = this.corpses.findIndex((c) => c.id === id && c.character && !c.mats);
    if (i < 0) return new Character(this.scene, modelFor(element, key), 'zombie', 'zombie');
    const { character } = this.corpses.splice(i, 1)[0];
    character.turn('zombie');
    character.rise((x, y, zz) => this.world?.vctx ? supportBelow(this.world, x, y, zz) : y);
    return character;
  }

  // Make a loaded GLB's materials safe to fade. SkeletonUtils.clone shares the
  // material instances with every other copy of that model, so fading in place
  // would fade the whole horde; and a fading mesh must not write depth or it
  // punches invisible holes into the water drawn after it.
  _makeFadable(group) {
    const mats = [];
    group.traverse((o) => {
      if (!o.material) return;
      o.material = Array.isArray(o.material) ? o.material.map((m) => m.clone()) : o.material.clone();
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        m.transparent = true;
        m.depthWrite = false;
        mats.push(m);
      }
    });
    return mats;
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
    for (const c of this.corpses) c.character?._ragdoll?.blast(x, y, z, radius + 1); // bodies lying around fly too
  }

  setLocalId(id) {
    this.localId = id;
  }

  applyState(state) {
    // bodies retired by the PREVIOUS message were not claimed by a death event
    // (they despawned, or the room reset) — drop them now
    for (const entry of this.retired.values()) this.scene.remove(entry.group);
    this.retired.clear();
    // the look comes from something every client agrees on: a player's name (so
    // it survives respawning into another body), an NPC's or zombie's entity id
    this._sync(state.players, this.humans, (p) => {
      const el = p.controlled ? 'player' : 'survivor';
      return new Character(this.scene, p.look || modelFor(el, p.controlled ? p.name : p.id), p.controlled ? 'player' : 'human', el);
    });
    this._sync(state.zombies, this.zombies, (z) => (z.from ? this._rise(z)
      : new Character(this.scene, modelFor('zombie', z.id), 'zombie', 'zombie')));
    if (state.animals) this._syncAnimals(state.animals, state.animalsAll);
    this._syncProjectiles(state.projectiles);
    this._syncDropped(state.droppedItems || []);
  }

  // Only those that changed are in the list; with `all` it is everybody there is.
  _syncAnimals(list, all) {
    const now = performance.now();
    for (const a of list) {
      let e = this.animals.get(a.id);
      if (!e) {
        const animal = new Animal(a.t === 'd' ? 'deer' : 'rabbit', a.id);
        e = { group: animal.group, animal, target: { x: a.x, y: a.y, z: a.z, yaw: a.yaw }, speed: 0, at: now, first: true };
        e.group.position.set(a.x, a.y, a.z); e.group.rotation.y = a.yaw;
        this.scene.add(e.group); this.animals.set(a.id, e);
      }
      const m = Math.hypot(a.x - e.target.x, a.z - e.target.z), dt = Math.max(1 / NET.TICK_HZ, (now - e.at) / 1000);
      if (m > 0.001) { e.speed += (Math.min(8, m / dt) - e.speed) * 0.5; e.at = now; }
      Object.assign(e.target, { x: a.x, y: a.y, z: a.z, yaw: a.yaw });
      e.state = a.s; e.type = a.t;
      if (a.dead) e.animal.die(e.first);
      e.dead = !!a.dead; e.first = false;
    }
    if (!all) return;
    const there = new Set(list.map((a) => a.id));
    for (const [id, e] of this.animals) if (!there.has(id)) { this.scene.remove(e.group); this.animals.delete(id); }
  }

  _moveAnimals(dt, camPos) {
    const k = Math.min(1, dt * 12), now = performance.now();
    for (const e of this.animals.values()) {
      const g = e.group, t = e.target;
      g.position.x += (t.x - g.position.x) * k; g.position.y += (t.y - g.position.y) * k; g.position.z += (t.z - g.position.z) * k;
      let dy = t.yaw - g.rotation.y;
      while (dy > Math.PI) dy -= Math.PI * 2;
      while (dy < -Math.PI) dy += Math.PI * 2;
      g.rotation.y += dy * Math.min(1, dt * 7);
      if (now - e.at > 250) e.speed *= Math.max(0, 1 - dt * 6); // no news: it stands
      const d2 = camPos ? (g.position.x - camPos.x) ** 2 + (g.position.z - camPos.z) ** 2 : 0;
      g.visible = d2 < this.cullDist * this.cullDist;
      if (!g.visible) continue;
      e.animal.setShadow(d2 < SHADOW_DISTANCE * SHADOW_DISTANCE);
      if (d2 < ANIM_DISTANCE * ANIM_DISTANCE || e.dead) e.animal.update(dt, e.speed, e.state);
    }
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
        // the catalog element id for a dropped item is its ITEM_MODELS glb name
        const el = ITEM_MODELS[it.itemId];
        if (it.itemId === 'grenade') m = makeGrenade();
        else m = el ? modelGroup(modelFor(el) || el, fallback) : fallback;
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
        if (!character.rising) character.group.position.set(e.x, y, e.z);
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
      // people step back facing what they fight, players walk back with S: their legs then
      // run backwards. Smoothed like the speed, with a gap between the two thresholds so
      // that a direction on the edge does not flap; standing still changes nothing.
      if (map === this.humans) {
        const raw = Math.hypot(sdx, sdz);
        const ahead = raw ? ((sdx * Math.sin(e.yaw) + sdz * Math.cos(e.yaw)) / raw) * netSpeed : 0;
        entry.ahead = (entry.ahead ?? 0) + (ahead - (entry.ahead ?? 0)) * 0.5;
        if (netSpeed > 0.25) entry.back = entry.ahead < entry.speed * (entry.back ? -0.2 : -0.5);
      }
      entry.target.x = e.x;
      const rose = Math.abs((e.y ?? 0) - entry.target.y);
      entry.target.y = e.y ?? this.groundY(e.x, e.z);
      entry.target.z = e.z;
      entry.target.yaw = e.yaw;
      const far = Math.hypot(sdx, sdz, rose) > Math.max(e.fly ? 8 : 3, this.pace / 2);
      this._fly(entry, e, far);
      if (far) entry.group.position.set(e.x, entry.target.y, e.z); // put somewhere else: not a glide through the walls (#71)
      // whoever loses health flinches, whatever it was (report f2ru8)
      if (e.hp < entry.data.hp) entry.character?.flinch((entry.data.hp - e.hp) / (e.maxHp ?? ZOMBIE.MAX_HEALTH));
      entry.data = e;
      // visibility (distance cull + first-person hide) is owned by interpolate()
      if (e.id !== this.localId) updateHpBar(entry.bar, e.hp, e.maxHp ?? ZOMBIE.MAX_HEALTH);
    }
    for (const [id, entry] of map) {
      if (!seen.has(id)) {
        // hold the body instead of removing it: the death event explaining this
        // removal rides in the SAME message, just after applyState, and claims
        // the rig to play its death clip on (see _claimCorpse)
        this.retired.set(id, entry);
        map.delete(id);
      }
    }
  }

  // In the air and climbing a body is where the server says, in a straight line from update to update (#47):
  // gliding after it swallowed the push of a jump. The first update on the ground still counts, that is the
  // landing. `far`: put somewhere else. Whoever flies (`fly`, the cheat) goes 1.7 m in a tick: straight in every
  // direction as well, gliding would trail 2 m behind.
  _fly(entry, e, far) {
    const climbs = !!e.mantle, flies = !!e.air || climbs, straight = climbs || !!e.fly;
    if (!flies && !entry.flies) return;
    const { position } = entry.group;
    if (!far && (flies || entry.flies)) (entry.lineY ||= new Straight()).to(position.y, entry.target.y);
    else if (far) entry.lineY = null;
    if (!far && (straight || entry.straight)) { (entry.lineX ||= new Straight()).to(position.x, e.x); (entry.lineZ ||= new Straight()).to(position.z, e.z); }
    else if (far) entry.lineX = entry.lineZ = null;
    if (climbs) {
      const [x, y, z, yaw, k] = e.mantle, on = entry.climb ||= { edge: new THREE.Vector3(), yaw, k: 0, line: new Straight(), floor: entry.group.position.y };
      on.edge.set(x, y, z); on.yaw = yaw; on.line.to(on.k, k);
    } else entry.climb = null;
    entry.flies = flies; entry.straight = straight;
  }

  // Somebody climbing with their hands: { edge, yaw, k: how far along, evenly between updates, floor: the height
  // they began at }, or null.
  climbOf(entry) { return entry?.climb || null; }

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
      case 'grenade': {
        // a live grenade lies around for its fuse now — give it a blinking
        // light so players can see the thing is still cooking
        const g = makeGrenade();
        const led = new THREE.Mesh(
          new THREE.SphereGeometry(0.03, 6, 5),
          new THREE.MeshBasicMaterial({ color: 0xff3d00 })
        );
        led.position.y = 0.14;
        led.name = 'fuseLed';
        g.add(led);
        return g;
      }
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
        if (!p.grounded) m.rotation.x += 0.2; // tumble through the air, lie still once it drops
        const led = m.getObjectByName('fuseLed');
        if (led) {
          // blink, twice as fast over the last second before it goes off
          const rate = (p.fuse ?? 2) < 1 ? 10 : 5;
          led.visible = ((performance.now() / 1000) * rate) % 1 < 0.5;
        }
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

  // What somebody sits or lies on, for their pose: { high, look, lie } or null.
  seatUnder(entry) {
    const [id, , ...look] = entry.data.sit || [];
    const def = id && seatOf(this.world?.structureData[id]);
    return def ? { high: def.high, look, lie: !!def.lie } : null;
  }
  // Is that place on a bench free, as far as we have heard?
  placeFree(id, n) {
    for (const e of this.humans.values()) if (e.data.sit?.[0] === id && e.data.sit[1] === n) return false;
    return true;
  }

  setHideLocal(v) {
    this._hideLocal = v;
  }

  // Someone says something: a bubble over their head for a few seconds. A standing
  // call for help (data.call) keeps its own red one up for as long as it lasts.
  say(id, text) {
    const entry = this.humans.get(id);
    if (entry && text !== 'Help!') this._bubble(entry, text, 3.2);
  }

  _bubble(entry, text, time, alarm = false) {
    if (entry.bubble) { entry.group.remove(entry.bubble); entry.bubble.userData.dispose(); entry.bubble = null; }
    if (!text) return;
    entry.bubble = makeBubble(text, { alarm });
    entry.bubbleTime = time;
    entry.bubbleAlarm = alarm;
    entry.group.add(entry.bubble);
  }

  _tickBubble(entry, dt) {
    const joining = !!entry.data.arriving && entry !== this.getLocal(); // still at the loading screen
    if (joining && !entry.bubble) { this._bubble(entry, 'joining…', Infinity); entry.joining = true; }
    if (!joining && entry.joining) { entry.joining = false; this._bubble(entry, null); }
    const calling = !!entry.data.call;
    if (calling && !entry.bubble) this._bubble(entry, 'Help!', Infinity, true);
    if (!entry.bubble) return;
    entry.bubbleTime -= dt;
    if (entry.bubbleAlarm ? !calling : entry.bubbleTime <= 0) this._bubble(entry, null);
  }

  // Called every render frame for smoothing.
  interpolate(dt, camPos) {
    const kAll = Math.min(1, dt * 12);
    const cull2 = this.cullDist * this.cullDist;
    for (const entry of this.humans.values()) {
      this._tickBubble(entry, dt);
      entry.character.hold(entry.data.torch ? 'torch' : entry.data.weapon);
    }
    for (const map of [this.humans, this.zombies]) {
      for (const entry of map.values()) {
        const { group, target } = entry;
        if (entry.climb) entry.climb.k = entry.climb.line.step(dt);
        const px = group.position.x, pz = group.position.z;
        // a body does not lie exactly where the server has it: over there while it gets up
        const k = entry.character?.rising ? Math.min(1, dt * 1.6) : kAll;
        group.position.x = entry.lineX ? entry.lineX.step(dt) : px + (target.x - px) * k;
        group.position.z = entry.lineZ ? entry.lineZ.step(dt) : pz + (target.z - pz) * k;
        // server-authoritative height; a rig that cannot lie in bed falls over instead, onto the mattress
        const on = entry.data.sit && this.seatUnder(entry), up = on?.lie && entry.character && !entry.character.lies ? on.high : 0;
        group.position.y = entry.lineY ? entry.lineY.step(dt) : group.position.y + (target.y + up - group.position.y) * k;
        if (!entry.flies && entry.lineY && !entry.lineY.running) entry.lineY = null; // landed: gliding again
        if (!entry.straight && entry.lineX && !entry.lineX.running) entry.lineX = entry.lineZ = null;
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
        const isLocal = entry.data.id === this.localId, seat = this.seatUnder(entry);
        group.visible = d2 < cull2 && !(isLocal && this._hideLocal);
        entry.bar.visible = !isLocal && d2 < BAR_DISTANCE * BAR_DISTANCE;
        entry.bar.position.y = seat ? (seat.lie ? 1.1 : 1.8) : 2.3;
        // animation: snapshot-derived speed (see _sync) → walk/run/idle; zombies bite in range
        if (entry.character) {
          entry.character.setShadow(d2 < SHADOW_DISTANCE * SHADOW_DISTANCE);
          if (group.visible && d2 < ANIM_DISTANCE * ANIM_DISTANCE) {
            const attacking = (entry.data.state === 'chase' && entry.speed < 0.4) || !!entry.data.hit;
            entry.character.update(dt, entry.data.fly ? 0 : entry.speed, attacking, !!entry.data.crawl, !!(entry.data.aim || entry.data.torch), !!entry.data.down, entry.back, seat, this.climbOf(entry));
          } else entry.character.stand(); // animations rest out here, positions do not
        }
      }
    }
    this._moveAnimals(dt, camPos);
    // spin dropped items so they're noticeable
    if (this.dropped) for (const m of this.dropped.values()) m.rotation.y += dt * 1.5;
    // fade out corpses + explosion flashes
    let bodies = 0;
    for (let i = this.corpses.length - 1; i >= 0; i--) {
      const c = this.corpses[i];
      c.life -= dt;
      if (!c.explosion && !c.human && ++bodies > CORPSE_MAX) c.life = Math.min(c.life, c.fade); // newest are last
      if (c.explosion) {
        const t = Math.max(0, c.life / 0.5);
        const s = 1 + (1 - t) * 1.4; // expand
        c.group.scale.setScalar(s);
        c.group.traverse((m) => { if (m.material) m.material.opacity = t * 0.85; });
      } else {
        // a rigged corpse keeps falling (a ragdoll goes to sleep by itself, a death clip
        // clamps on its last frame) and lies there solid until the fade window opens
        if (c.character && (c.character._ragdoll || c.life > CORPSE_LIFE - CORPSE_SETTLE)) c.character.update(dt, 0, false);
        if (camPos) c.group.visible = c.group.position.distanceToSquared(camPos) < cull2;
        if (c.life > c.fade) continue;
        // a fading body must stop casting, or its shadow outlives it
        if (c.character && !c.mats) { c.character.setShadow(false); c.mats = this._makeFadable(c.group); }
        const o = Math.max(0, c.life / c.fade);
        if (c.mats) for (const m of c.mats) m.opacity = o;
        else c.group.traverse((m) => { if (m.material) m.material.opacity = o; });
      }
      if (c.life <= 0) {
        this.scene.remove(c.group);
        this.corpses.splice(i, 1);
      }
    }
  }

  // The torches in people's hands as emitters for lightpick.js, one object each whose place changes
  // in every frame. `own` is the player's, by their own belt (`ownHolds`) and not by the state, which
  // comes later; `others` those of everybody in view. Call after interpolate().
  carriedLights(ownHolds) {
    let own = null;
    const others = [];
    for (const [id, entry] of this.humans) {
      const mine = id === this.localId;
      if (mine ? !ownHolds : !entry.data.torch || !entry.group.visible) continue;
      const { position: p, rotation } = entry.group;
      entry.light ??= { id: `carried-${id}`, ...TORCH_LIGHT, moves: true };
      Object.assign(entry.light, carriedLight({ x: p.x, y: p.y, z: p.z, yaw: rotation.y, crouch: entry.data.crouch }));
      if (mine) own = entry.light; else others.push(entry.light);
    }
    return { own, others };
  }

  getLocal() {
    return this.localId ? this.humans.get(this.localId) : null;
  }
}
