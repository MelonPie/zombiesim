import * as THREE from 'three';

// Procedural geometry asset factory. Every game object's mesh is created here so
// real GLTF models can later replace these functions one-for-one.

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

// Small box marker for a container inside a building (rendered at the door height).
export function makeContainer(type) {
  const colors = {
    cupboard: 0x8d6e63, fridge: 0xeceff1, drawer: 0xa1887f,
    locker: 0x607d8b, crate: 0x8d6e63, toolbox: 0xd32f2f,
  };
  const m = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.9, 0.5), mat(colors[type] || 0x888888));
  m.position.y = 0.45;
  m.castShadow = true;
  return m;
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
      return g;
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
