import * as THREE from 'three';
import { modelGroup } from './models.js';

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

// Searchable container inside a building. Most loot types have a GLB from the
// survival-tools pack; a colored box stands in while it loads. `fridge` and
// `drawer` are built procedurally — the survival pack had no appliance/furniture
// mesh, so those GLBs were unrelated crates/boxes.
export function makeContainer(type) {
  if (type === 'fridge') return makeFridge();
  if (type === 'drawer') return makeDresser();
  const colors = {
    cupboard: 0x8d6e63,
    locker: 0x607d8b, crate: 0x8d6e63, toolbox: 0xd32f2f,
  };
  const fallback = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.9, 0.5), mat(colors[type] || 0x888888));
  fallback.position.y = 0.45;
  fallback.castShadow = true;
  return modelGroup(type, fallback);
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
  g.add(modelGroup('grenade', fallback));
  g.add(makeGrenadePin());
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
export function makeStructure(type) {
  switch (type) {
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
      return modelGroup('workbench', g);
    }
    case 'wall': {
      const m = new THREE.Mesh(new THREE.BoxGeometry(2, 2.2, 0.4), mat(0x7f8c8d));
      m.position.y = 1.1; m.castShadow = true; return wrap(m);
    }
    case 'gate': {
      const g = new THREE.Group();
      for (const x of [-0.8, 0.8]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.4, 2.4, 0.4), mat(0x5d4037));
        post.position.set(x, 1.2, 0); post.castShadow = true; g.add(post);
      }
      const bar = new THREE.Mesh(new THREE.BoxGeometry(2, 0.3, 0.3), mat(0x8d6e63));
      bar.position.y = 2.2; g.add(bar);
      return g;
    }
    case 'tower': {
      const g = new THREE.Group();
      const base = new THREE.Mesh(new THREE.BoxGeometry(1.4, 3, 1.4), mat(0x546e7a));
      base.position.y = 1.5; base.castShadow = true; g.add(base);
      const turret = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.6, 0.7, 8), mat(0x37474f));
      turret.position.y = 3.3; g.add(turret);
      const barrel = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.15, 1), mat(0x263238));
      barrel.position.set(0, 3.3, 0.6); g.add(barrel);
      return g;
    }
    case 'garden': {
      const g = new THREE.Group();
      const soil = new THREE.Mesh(new THREE.BoxGeometry(3, 0.3, 3), mat(0x4e342e));
      soil.position.y = 0.15; soil.receiveShadow = true; g.add(soil);
      for (let i = 0; i < 9; i++) {
        const plant = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.5, 5), mat(0x558b2f));
        plant.position.set((i % 3 - 1) * 0.8, 0.5, (Math.floor(i / 3) - 1) * 0.8);
        g.add(plant);
      }
      return g;
    }
    case 'torch': {
      const g = new THREE.Group();
      // wooden post
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 1.1, 6), mat(0x5b3a21));
      post.position.y = 0.55; post.castShadow = true; g.add(post);
      // glowing flame (emissive so it reads as bright even in darkness)
      const flameMat = new THREE.MeshStandardMaterial({
        color: 0xff7a18, emissive: 0xff8a2a, emissiveIntensity: 2.2, roughness: 0.6,
      });
      const flame = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.4, 8), flameMat);
      flame.position.y = 1.25; g.add(flame);
      // point light — shadow settings toggled per-frame by the shadow budget
      const light = new THREE.PointLight(0xffa64d, 14, 11, 2);
      light.position.y = 1.25;
      light.shadow.mapSize.set(256, 256); // cube shadow = 6 passes; keep them tiny
      light.shadow.bias = -0.005;
      light.shadow.camera.near = 0.15;
      g.add(light);
      g.userData.torchLight = light;
      g.userData.torchFlame = flame;
      return g;
    }
    default:
      return wrap(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat(0x888888)));
  }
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

function hashStr(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return h;
}
