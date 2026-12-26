import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { modelGroup } from './models.js';
import { modelOverride, modelFor } from './assetConfig.js';
import { initContainer } from './container.js';
import { makeFlame } from './flame.js';
import { makeSettlerStructure } from './settlement.js';
import { makeBase } from './base.js';
import { makeMine } from './mine.js';
import { paneModel } from './glass.js';
import { DEFAULT_MODELS } from '@shared/looks.js';
import { POWER, WALL_TORCH } from '@shared/constants.js';

// Asset factory: GLB models (from the Fab packs in /source) where available,
// procedural geometry as the immediate fallback while they load / for the rest.

const matCache = {};
function mat(color, opts = {}) {
  const key = color + JSON.stringify(opts);
  if (!matCache[key]) {
    matCache[key] = new THREE.MeshStandardMaterial({ color, roughness: 0.85, ...opts });
  }
  return matCache[key];
}

// --- Buildings: a box body + a gabled (prism) roof ---
export function makeBuilding(b) {
  const group = new THREE.Group();
  const wallColor = [0xb8a98c, 0xc9bfa8, 0xa89878, 0xd0c4a8][Math.abs(hashStr(b.id)) % 4];

  const body = new THREE.Mesh(
    new THREE.BoxGeometry(b.size.w, b.height, b.size.d),
    mat(wallColor).clone() // cloned so build-mode transparency is per-building
  );
  body.position.y = b.height / 2;
  body.castShadow = true;
  body.receiveShadow = true;
  body.userData.isBody = true;
  group.add(body);

  // gabled roof: two slanted planes meeting at a ridge that runs along Z.
  // Each plane spans from an eave (x = ±w/2, y = height) up to the ridge (x = 0,
  // y = height + rise). Built explicitly so the apex always points up.
  const rise = Math.min(2.2, b.size.w * 0.35);
  const halfW = b.size.w / 2;
  const slant = Math.hypot(halfW, rise);
  const angle = Math.atan2(rise, halfW);
  const roofMat = mat(0x6b4a3a);
  const overhangZ = b.size.d + 0.8;
  const overhangX = 0.4; // slight eave overhang

  for (const side of [-1, 1]) {
    const plane = new THREE.Mesh(
      new THREE.BoxGeometry(slant + overhangX, 0.16, overhangZ),
      roofMat
    );
    // tilt about Z so the plane rises from the eave to the ridge
    plane.rotation.z = -side * angle;
    plane.position.set(side * halfW / 2, b.height + rise / 2, 0);
    plane.castShadow = true;
    plane.receiveShadow = true;
    plane.userData.isRoof = true;
    group.add(plane);
  }

  // door marker
  const door = new THREE.Mesh(new THREE.BoxGeometry(1.4, 2.2, 0.15), mat(0x3a2a1a));
  door.position.set(b.door.lx, 1.1, b.door.lz);
  group.add(door);

  group.position.set(b.pos.x, 0, b.pos.z);
  group.rotation.y = b.rot;
  group.userData.building = b;
  return group;
}

// Searchable container inside a building; container.js swings it open.
export function makeContainer(type) {
  if (BUILT[type]) { const g = new THREE.Group(); g.add(BUILT[type]()); return initContainer(g); }
  return initContainer(modelGroup(modelFor(type) || type, containerFallback(type)));
}

// Containers of the big buildings of /longsim that have no model: built from boxes. Doors
// carry `open` like the ones of the models (container.js).
const BUILT = {
  // a shop shelf, three boards, goods on them
  shelf: () => {
    const g = new THREE.Group(), m = mat(0x8f9aa0, { metalness: 0.4, roughness: 0.5 });
    const part = (w, h, d, x, y, z, mm = m) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mm); o.position.set(x, y, z); o.castShadow = true; g.add(o); return o; };
    part(1.4, 1.7, 0.04, 0, 0.85, -0.22);
    for (const x of [-0.69, 0.69]) part(0.03, 1.7, 0.48, x, 0.85, 0);
    for (const y of [0.12, 0.6, 1.08, 1.56]) part(1.38, 0.03, 0.46, 0, y, 0);
    const goods = [0xc0392b, 0xe6b422, 0x2e86c1, 0x27ae60, 0xd35400, 0xecf0f1];
    for (const [i, y] of [0.14, 0.62, 1.1].entries()) for (let k = 0; k < 5; k++) part(0.18, 0.22 + ((i + k) % 3) * 0.06, 0.2, -0.52 + k * 0.26, y + 0.14, 0.02, mat(goods[(i * 2 + k) % goods.length]));
    return g;
  },
  // a glass door fridge of a supermarket
  cooler: () => {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.9, 0.7), mat(0xe8ecee, { roughness: 0.4 }));
    body.position.y = 0.95; body.castShadow = true; g.add(body);
    const door = new THREE.Group();
    door.position.set(-0.58, 0, 0.36);
    const pane = new THREE.Mesh(new THREE.BoxGeometry(1.14, 1.75, 0.03), mat(0x9fc3d1, { transparent: true, opacity: 0.45, roughness: 0.1 }));
    pane.position.set(0.57, 0.97, 0); door.add(pane);
    door.userData.open = { kind: 'rotate', axis: 'y', amount: -1.6 };
    g.add(door);
    return g;
  },
  // a pharmacy's white cabinet, a glass door
  medcab: () => {
    const g = new THREE.Group(), body = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.7, 0.4), mat(0xeef1f2, { roughness: 0.5 }));
    body.position.y = 0.85; body.castShadow = true; g.add(body);
    const cross = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.06, 0.01), mat(0x2e9e57)), cross2 = cross.clone(); cross.position.set(0, 1.45, 0.21); cross2.rotation.z = Math.PI / 2; cross2.position.copy(cross.position); g.add(cross, cross2);
    const door = new THREE.Group(); door.position.set(-0.44, 0, 0.21);
    const pane = new THREE.Mesh(new THREE.BoxGeometry(0.86, 1.2, 0.02), mat(0xb9d6de, { transparent: true, opacity: 0.4 })); pane.position.set(0.43, 0.72, 0); door.add(pane);
    door.userData.open = { kind: 'rotate', axis: 'y', amount: -1.5 }; g.add(door);
    return g;
  },
  // the police station's gun locker: dark steel, a heavy door
  gunlocker: () => {
    const g = new THREE.Group(), steel = mat(0x3c4348, { metalness: 0.55, roughness: 0.45 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.8, 1.85, 0.5), steel); body.position.y = 0.92; body.castShadow = true; g.add(body);
    const door = new THREE.Group(); door.position.set(-0.4, 0, 0.26);
    const leaf = new THREE.Mesh(new THREE.BoxGeometry(0.78, 1.8, 0.04), mat(0x2e3438, { metalness: 0.6 })); leaf.position.set(0.39, 0.92, 0); door.add(leaf);
    const knob = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.16, 0.05), mat(0xb0b4b8, { metalness: 0.8 })); knob.position.set(0.68, 1.0, 0.04); door.add(knob);
    door.userData.open = { kind: 'rotate', axis: 'y', amount: -1.7 }; g.add(door);
    return g;
  },
  // sacks of seed in the barn
  sack: () => {
    const g = new THREE.Group();
    for (const [x, z, s] of [[-0.25, 0, 1], [0.25, 0.05, 0.9], [0, -0.1, 0.8]]) { const b = new THREE.Mesh(new THREE.CapsuleGeometry(0.22 * s, 0.35 * s, 3, 8), mat(0xb59a6a, { roughness: 1 })); b.position.set(x, 0.4 * s, z); b.castShadow = true; g.add(b); }
    return g;
  },
  // a teacher's desk with a drawer
  desk: () => {
    const g = new THREE.Group(), wood = mat(0x9c7a52), steel = mat(0x5b6266, { metalness: 0.4 });
    const top = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.05, 0.65), wood); top.position.y = 0.75; top.castShadow = true; g.add(top);
    for (const [x, z] of [[-0.6, -0.28], [0.6, -0.28], [-0.6, 0.28], [0.6, 0.28]]) { const l = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.73, 0.05), steel); l.position.set(x, 0.37, z); g.add(l); }
    const drawer = new THREE.Group(); drawer.position.set(0.3, 0.62, 0.02);
    const d = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.16, 0.6), wood); drawer.add(d);
    drawer.userData.open = { kind: 'slide', axis: 'z', amount: 0.4 };
    g.add(drawer);
    return g;
  },
};

// Stand-in while the GLB loads.
function containerFallback(type) {
  if (type === 'fridge') return makeFridge();
  if (type === 'drawer') return makeDresser();
  const colors = {
    cupboard: 0x8d6e63,
    locker: 0x607d8b, crate: 0x8d6e63, toolbox: 0xd32f2f,
  };
  const fallback = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.9, 0.5), mat(colors[type] || 0x888888));
  fallback.position.y = 0.45;
  fallback.castShadow = true;
  return fallback;
}

// A tall two-door refrigerator (base at y=0).
function makeFridge() {
  const g = new THREE.Group();
  const W = 0.6, H = 1.5, D = 0.6;
  const steel = mat(0xdfe3e6, { roughness: 0.35, metalness: 0.35 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(W, H, D), steel);
  body.position.y = H / 2; body.castShadow = true; body.receiveShadow = true;
  g.add(body);
  // horizontal seam splitting the freezer (top) from the fridge (bottom)
  const seam = new THREE.Mesh(new THREE.BoxGeometry(W + 0.01, 0.02, 0.01), mat(0x7a8085));
  seam.position.set(0, H * 0.62, D / 2 + 0.001);
  g.add(seam);
  // two vertical bar handles on the right side of each door
  const handleMat = mat(0x3a3f44, { roughness: 0.4, metalness: 0.6 });
  for (const [y, len] of [[H * 0.8, 0.42], [H * 0.3, 0.6]]) {
    const h = new THREE.Mesh(new THREE.BoxGeometry(0.04, len, 0.05), handleMat);
    h.position.set(W / 2 - 0.09, y, D / 2 + 0.03); h.castShadow = true;
    g.add(h);
  }
  return g;
}

// A chest of drawers / dresser (base at y=0).
function makeDresser() {
  const g = new THREE.Group();
  const W = 0.7, H = 0.85, D = 0.45;
  const wood = mat(0x8a5a2b);
  const body = new THREE.Mesh(new THREE.BoxGeometry(W, H, D), wood);
  body.position.y = H / 2; body.castShadow = true; body.receiveShadow = true;
  g.add(body);
  const frontMat = mat(0x6f4520);
  const knobMat = mat(0x2b2b2b, { roughness: 0.4, metalness: 0.6 });
  for (let i = 0; i < 3; i++) {
    const y = 0.16 + i * 0.26;
    const front = new THREE.Mesh(new THREE.BoxGeometry(W - 0.08, 0.2, 0.03), frontMat);
    front.position.set(0, y, D / 2 + 0.005);
    g.add(front);
    for (const x of [-0.12, 0.12]) {
      const knob = new THREE.Mesh(new THREE.SphereGeometry(0.022, 8, 8), knobMat);
      knob.position.set(x, y, D / 2 + 0.03);
      g.add(knob);
    }
  }
  return g;
}

// A grenade: the GLB body (which shipped without a pin) plus a procedural
// pull-ring + safety lever so it reads as a grenade. Used by the viewmodel,
// thrown projectiles, dropped items, and the asset viewer.
export function makeGrenade() {
  const g = new THREE.Group();
  const fallback = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 10), mat(0x33691e));
  fallback.position.y = 0.06; fallback.castShadow = true;
  const name = modelFor('grenade');
  g.add(modelGroup(name, fallback));
  if (name === 'grenade') g.add(makeGrenadePin()); // only the old body shipped without one
  return g;
}

// The procedural pin: a pull-ring + safety lever sized to the ~0.12 m body.
// Exported so the first-person viewmodel can add it alongside its own copy of
// the body (which needs viewmodel-specific material tweaks).
export function makeGrenadePin() {
  const g = new THREE.Group();
  const metal = mat(0x9aa0a6, { roughness: 0.4, metalness: 0.6 });
  const top = 0.12; // roughly the top of the body
  const lever = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.08, 0.024), metal);
  lever.position.set(0.035, top - 0.02, 0.01); lever.castShadow = true;
  g.add(lever);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.018, 0.005, 8, 16), metal);
  ring.rotation.x = Math.PI / 2;
  ring.position.set(0.05, top + 0.01, 0.01); ring.castShadow = true;
  g.add(ring);
  return g;
}

// --- Humanoids: a capsule body + sphere head, tinted by role ---
export function makeHumanoid(kind, controlled = false) {
  const group = new THREE.Group();
  let color;
  if (kind === 'zombie') color = 0x6b8e23;
  else if (controlled) color = 0x2980b9; // player-controlled
  else color = 0x27ae60; // friendly survivor / wandering

  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.32, 0.9, 4, 8), mat(color));
  body.position.y = 0.9;
  body.castShadow = true;
  group.add(body);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.26, 12, 12), mat(kind === 'zombie' ? 0x556b1a : 0xd2a679));
  head.position.y = 1.7;
  head.castShadow = true;
  group.add(head);

  // facing indicator (nose)
  const nose = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.25), mat(0x222222));
  nose.position.set(0, 1.7, 0.28);
  group.add(nose);

  group.userData.kind = kind;
  return group;
}

// --- Structures ---
// `s` is the structure record when there is one, so per-instance variants can
// change the build (currently only the pathdebug course's `post` walls).
export function makeStructure(type, s = null) {
  if (type === 'wall' && s?.post) return wallPost();
  const mine = s?.look && (type === 'wall' || type === 'generator' || type === 'gate') && makeMine(s.look); // the bunker of story mode
  if (mine) return mine;
  const own = makeSettlerStructure(type, s); // palisades, beds, what they invented (/longsim)
  if (own) return own;
  // /debug-configured GLB replaces the default look; the default build stays as
  // the loading fallback. A torch carries no light of its own — world.js points
  // its pooled point lights at the nearest ones — so the swap is just visuals.
  const override = modelOverride(type);
  if (!override || override === DEFAULT_MODELS[type]) return buildStructure(type, s);
  return modelGroup(override, buildStructure(type, s));
}

function buildStructure(type, s = null) {
  switch (type) {
    case 'glass': return paneModel(); // only as the ghost of build mode
    case 'bench': {
      const g = new THREE.Group();
      const top = new THREE.Mesh(new THREE.BoxGeometry(2, 0.2, 1), mat(0x8b5a2b));
      top.position.y = 0.9; top.castShadow = true; g.add(top);
      for (const [x, z] of [[-0.8, -0.4], [0.8, -0.4], [-0.8, 0.4], [0.8, 0.4]]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.9, 0.15), mat(0x6b4423));
        leg.position.set(x, 0.45, z); g.add(leg);
      }
      const vise = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.3, 0.4), mat(0x607d8b));
      vise.position.set(0.6, 1.1, 0); g.add(vise);
      return modelGroup(DEFAULT_MODELS.bench, g);
    }
    case 'wall': {
      if (s?.look === 'shutter') { // steel slats that slide up into the ceiling (WorldView)
        const g = new THREE.Group(), leaf = new THREE.Group(), steel = new THREE.MeshStandardMaterial({ color: 0x7d868a, metalness: 0.7, roughness: 0.5 });
        // slats with gaps: from the laboratory one sees through pen and chamber
        for (let y = 0.12; y < 2.95; y += 0.3) { const b = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.17, 0.08), steel); b.position.y = y; b.castShadow = true; leaf.add(b); }
        for (const x of [-0.45, 0.45]) { const b = new THREE.Mesh(new THREE.BoxGeometry(0.06, 2.95, 0.1), steel); b.position.set(x, 1.48, 0); leaf.add(b); }
        g.add(leaf); g.userData.lift = leaf;
        return g;
      }
      if (s?.look === 'bars') { // the pen of story mode: one looks through it
        const g = new THREE.Group(), leaf = new THREE.Group(), steel = mat(0x59636a); // `leaf` slides up like the shutter
        for (let x = -0.4; x <= 0.41; x += 0.2) { const b = new THREE.Mesh(new THREE.BoxGeometry(0.045, 2.4, 0.045), steel); b.position.set(x, 1.2, 0); b.castShadow = true; leaf.add(b); }
        for (const y of [0.25, 2.2]) { const r = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.07, 0.07), steel); r.position.y = y; leaf.add(r); }
        g.add(leaf); g.userData.lift = leaf;
        return g;
      }
      const m = new THREE.Mesh(plankWallGeo(), plankMat());
      m.castShadow = true; m.receiveShadow = true; return wrap(m);
    }
    case 'gate': {
      const g = new THREE.Group();
      for (const x of [-0.8, 0.8]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.4, 2.4, 0.4), mat(0x5d4037));
        post.position.set(x, 1.2, 0); post.castShadow = true; g.add(post);
      }
      const bar = new THREE.Mesh(new THREE.BoxGeometry(2, 0.3, 0.3), mat(0x8d6e63));
      bar.position.y = 2.2; g.add(bar);
      return initContainer(modelGroup(DEFAULT_MODELS.gate, g)); // its leaves swing like a cupboard's doors
    }
    case 'tower': {
      const g = new THREE.Group();
      const base = new THREE.Mesh(new THREE.BoxGeometry(1.4, 3, 1.4), mat(0x546e7a));
      base.position.y = 1.5; base.castShadow = true; g.add(base);
      const turret = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.6, 0.7, 8), mat(0x37474f));
      turret.position.y = 3.3; g.add(turret);
      const barrel = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.15, 1), mat(0x263238));
      barrel.position.set(0, 3.3, 0.6); g.add(barrel);
      const tower = modelGroup(DEFAULT_MODELS.tower, g);
      // the gun swivels on its own node; world.js turns it towards what it shot at
      tower.userData.onModel = () => { tower.userData.turret = tower.getObjectByName('turret'); };
      return tower;
    }
    case 'garden': {
      const g = new THREE.Group();
      // two planters side by side fill the 3x3 m plot
      for (const z of [-0.75, 0.75]) {
        const soil = new THREE.Mesh(new THREE.BoxGeometry(3, 0.4, 1.5), mat(0x4e342e));
        soil.position.y = 0.2; soil.receiveShadow = true;
        const planter = modelGroup(DEFAULT_MODELS.garden, soil);
        planter.position.z = z;
        g.add(planter);
      }
      // Strawberry crop. The plants are rebuilt whenever the server reports a
      // new growth stage (world.js calls setCrop from applyWorld).
      const plants = new THREE.Group();
      plants.position.y = 0.41; // the planters' soil level
      g.add(plants);
      g.userData.setCrop = (stage) => {
        if (g.userData.crop === stage) return;
        g.userData.crop = stage;
        plants.clear();
        for (let i = 0; i < 12; i++) { // two rows of three per planter
          const p = makeStrawberryPlant(stage);
          p.position.set((i % 3 - 1) * 0.85, 0, [-1.02, -0.48, 0.48, 1.02][Math.floor(i / 3)]);
          p.rotation.y = i * 1.7; // no two plants face the same way
          plants.add(p);
        }
      };
      g.userData.setCrop(s?.crop || 0);
      return g;
    }
    case 'ladder': {
      // Rails along local ±X, rungs every 0.4 m; the group's rotation.y turns
      // the climbing face toward the room. Height comes from the structure
      // record (it spans the storey it serves) with a stock fallback.
      const g = new THREE.Group();
      const h = s?.h || 3.5;
      for (const x of [-0.25, 0.25]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.08, h, 0.08), plankMat());
        rail.position.set(x, h / 2, 0); rail.castShadow = true; g.add(rail);
      }
      for (let y = 0.3; y < h - 0.1; y += 0.4) {
        const rung = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.06, 0.06), plankMat());
        rung.position.set(0, y, 0); rung.castShadow = true; g.add(rung);
      }
      return g;
    }
    case 'base': return makeBase(makeStructure('torch'));
    case 'torch': {
      const g = new THREE.Group();
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 1.1, 6), mat(0x5b3a21));
      post.position.y = 0.55; post.castShadow = true;
      const stake = modelGroup(DEFAULT_MODELS.torch, post);
      stake.position.y = -0.1; // rammed into the ground
      g.add(stake);
      // No point light here: the lights live in a fixed-size pool owned by
      // WorldView, which parks them on the nearest torches (see POINT_LIGHT_POOL).
      const flame = makeFlame(0.55);
      flame.position.y = 0.95;
      g.add(flame);
      if (s?.wall) { // its foot against the wall, leaning out into the room (local +Z)
        const holder = new THREE.Group();
        holder.add(stake, flame);
        stake.position.y = 0;
        flame.position.y = 1.05;
        holder.scale.setScalar(WALL_TORCH.SCALE);
        holder.rotation.x = WALL_TORCH.TILT;
        g.add(holder);
        const l = 1.35 * WALL_TORCH.SCALE;
        g.userData.flameAt = new THREE.Vector3(0, Math.cos(WALL_TORCH.TILT) * l, Math.sin(WALL_TORCH.TILT) * l + 0.1);
      }
      return g;
    }
    // --- powered lighting (see POWER / shared/power.js) ---
    // All three park their glowing part in userData so world.js can switch it
    // on and off with the generator; the emissive material is built per
    // instance because mat() hands out a SHARED cached material and one lamp
    // losing power must not dim every other one.
    case 'lamp': {
      // Hangs DOWN from the group origin, which sits on the ceiling plane.
      const g = new THREE.Group();
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, POWER.LAMP_DROP, 5), mat(0x455a64));
      rod.position.y = -POWER.LAMP_DROP / 2;
      g.add(modelGroup(DEFAULT_MODELS.lamp, rod));
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 8), emissiveMat(0xfff3d0));
      bulb.position.y = -POWER.LAMP_DROP - 0.12; g.add(bulb); // over the model's own bulb
      if (s?.cord) { const c = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, s.cord, 5), mat(0x23282b)); c.position.y = s.cord / 2; g.add(c); } // in a high hall
      g.userData.lampGlow = bulb;
      return g;
    }
    case 'floodlight': {
      // Mast + a head facing local +Z, so the structure's placement rotation aims
      // the beam (world.js tilts it down by POWER.FLOOD_TILT).
      const g = new THREE.Group();
      const mast = new THREE.Mesh(
        new THREE.CylinderGeometry(0.07, 0.11, POWER.FLOOD_HEIGHT, 6), mat(0x546e7a)
      );
      mast.position.y = POWER.FLOOD_HEIGHT / 2; mast.castShadow = true;
      g.add(modelGroup(DEFAULT_MODELS.floodlight, mast));
      // the glowing glass, just in front of the model's lens and tilted like it
      const lens = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.44), emissiveMat(0xfff8e1));
      lens.position.set(0, 2.93, 0.44);
      lens.rotation.x = 0.48;
      g.add(lens);
      g.userData.lampGlow = lens;
      return g;
    }
    case 'generator': {
      const g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.8, 0.8), mat(0x8a7424));
      body.position.y = 0.4; body.castShadow = true;
      g.add(modelGroup(DEFAULT_MODELS.generator, body));
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.03, 8, 6), emissiveMat(0x76ff03));
      lamp.position.set(-0.36, 0.66, 0.3); g.add(lamp); // running light on the panel
      g.userData.lampGlow = lamp;
      return g;
    }
    default:
      return wrap(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat(0x888888)));
  }
}

// A fresh (never cached) emissive material for the parts that have to glow or
// go dark per instance.
function emissiveMat(color) {
  return new THREE.MeshStandardMaterial({
    color, emissive: color, emissiveIntensity: 1.6, roughness: 0.5,
  });
}

// A hinged door: the group sits at the HINGE (doorway edge); the panel hangs
// off to one side so rotating the group's Y swings it open like a real door.
// world.js positions/orients the group and lerps `rotation.y` open<->closed.
export function makeDoor() {
  const g = new THREE.Group();
  const panel = new THREE.Mesh(new THREE.BoxGeometry(1.5, 2.4, 0.12), mat(0x6b5136));
  panel.position.y = 1.2;
  panel.castShadow = true;
  const leaf = modelGroup(modelFor('door'), panel);
  leaf.position.x = 0.75; // hinge at x=0, the leaf swings around it
  g.add(leaf);
  return g;
}

// One strawberry plant at a growth stage (0 sprouts .. CROP.STAGES-1 ripe): the
// same plant grows with the stage, flowers open halfway, and the ripe stage hangs
// berries under the leaves.
const FLOWER_GEO = new THREE.SphereGeometry(0.028, 6, 4).scale(1, 0.45, 1);
function makeStrawberryPlant(stage) {
  const g = new THREE.Group();
  const grow = 0.42 + stage * 0.24; // sprout -> full bush
  const bush = modelGroup(DEFAULT_MODELS.strawberryplant);
  bush.scale.setScalar(grow);
  g.add(bush);
  if (stage === 2) {
    for (let i = 0; i < 4; i++) {
      const a = i * 1.7 + 0.6;
      const flower = new THREE.Mesh(FLOWER_GEO, mat(0xe9e4d4));
      flower.position.set(Math.cos(a) * 0.13, 0.225 * grow, Math.sin(a) * 0.13);
      g.add(flower);
    }
  }
  if (stage >= 3) {
    for (let i = 0; i < 4; i++) {
      const a = i * 1.6 + 1.1;
      const berry = modelGroup(DEFAULT_MODELS.strawberry);
      berry.position.set(Math.cos(a) * 0.23, 0.015, Math.sin(a) * 0.23);
      berry.rotation.set(0.35, a, 0);
      g.add(berry);
    }
  }
  return g;
}

// Weathered planks for the things built from boxes (the ladder): the same photo
// the wooden walls use.
let _plankMat = null;
function plankMat() {
  if (!_plankMat) {
    const map = new THREE.TextureLoader().load(`${import.meta.env.BASE_URL || '/'}textures/planks.jpg`);
    map.colorSpace = THREE.SRGBColorSpace;
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    _plankMat = new THREE.MeshStandardMaterial({ map, color: 0xb3ab9e, roughness: 0.95 });
  }
  return _plankMat;
}

// A barricade wall, 2 x 2.2 x 0.4 m: uneven upright boards held by beams on both
// sides. One merged geometry shared by every wall, so a wall is a single draw.
let _wallGeo = null;
function plankWallGeo() {
  if (_wallGeo) return _wallGeo;
  const parts = [];
  const board = (w, h, d, x, y, z, tilt, n) => {
    const g = new THREE.BoxGeometry(w, h, d);
    // each board shows its own strip of the photo, with the grain along its length
    const uv = g.attributes.uv, upright = h > w;
    for (let i = 0; i < uv.count; i++) {
      const u = uv.getX(i), v = uv.getY(i);
      const across = (n * 0.37) % 1 + (upright ? u : v) * 0.14, along = (upright ? v : u) + n * 0.21;
      uv.setXY(i, along, across);
    }
    g.rotateZ(tilt); g.translate(x, y, z);
    parts.push(g);
  };
  for (let i = 0; i < 8; i++) {
    const h = 2.02 + ((i * 7) % 5) * 0.045;
    board(0.235, h, 0.09, -0.875 + i * 0.25, h / 2, ((i * 3) % 4 - 1.5) * 0.018, ((i * 5) % 3 - 1) * 0.012, i);
  }
  for (const [z, s] of [[0.13, 1], [-0.13, -1]]) {
    board(2, 0.17, 0.1, 0, 0.45, z, s * 0.015, 9 + s);
    board(2, 0.17, 0.1, 0, 1.65, z, -s * 0.02, 12 + s);
  }
  board(2.1, 0.15, 0.06, 0, 1.05, 0.2, 0.53, 15); // diagonal brace
  _wallGeo = mergeGeometries(parts);
  return _wallGeo;
}

export function makeArrow() {
  // Shaft lies along local +Y; orientation is applied per-frame from velocity
  // (see entities._syncProjectiles).
  return new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.6, 6), mat(0x3e2723));
}

function wrap(mesh) {
  const g = new THREE.Group();
  g.add(mesh);
  return g;
}

// A wall drawn at the size it actually blocks: the 0.7 m square of the placed
// structure's collider. The pathdebug courses tile these into wall lines, so
// the top-down view shows the real corridor widths (and no GLB override — a
// course must look the same whatever /debug has selected for walls).
function wallPost() {
  const m = new THREE.Mesh(new THREE.BoxGeometry(0.7, 2.2, 0.7), mat(0x7f8c8d));
  m.position.y = 1.1;
  m.castShadow = true;
  return wrap(m);
}

function hashStr(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return h;
}
