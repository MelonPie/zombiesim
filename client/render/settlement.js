// What the settlers of /longsim build: palisades, loopholes, gates, spikes, chests, beds,
// saplings, and a look for every kind of thing they may invent. All of it procedural from
// the same weathered boards as the barricade, so an invention always has a body.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { modelGroup } from './models.js';
import { makeFlame } from './flame.js';
import { DEFAULT_MODELS } from '@shared/looks.js';
import { BUILD_RECIPES } from '@shared/recipes.js';

const mats = {};
export const flat = (color, more = {}) => (mats[color] ||= new THREE.MeshStandardMaterial({ color, roughness: 0.9, ...more }));
let _wood = null;
function wood() {
  if (!_wood) {
    const map = new THREE.TextureLoader().load(`${import.meta.env.BASE_URL || '/'}textures/planks.jpg`);
    map.colorSpace = THREE.SRGBColorSpace;
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    _wood = new THREE.MeshStandardMaterial({ map, color: 0xb3ab9e, roughness: 0.95 });
  }
  return _wood;
}

// The same boards bleached by sun and rain. The photo reflects 6% of the light as it is, and `wood()`
// darkens it further: out on the grass, which reflects three times as much, a bench looked black (#32).
let _bleached = null;
export function bleached() {
  if (!_bleached) { _bleached = wood().clone(); _bleached.color.setRGB(2.5, 2.5, 2.5); }
  return _bleached;
}

// Boards merged into one geometry: [w, h, d, x, y, z, rotation about z?, about x?]
export function boards(list) {
  return mergeGeometries(list.map(([w, h, d, x, y, z, rz = 0, rx = 0], n) => {
    const g = new THREE.BoxGeometry(w, h, d), uv = g.attributes.uv, up = h > w;
    for (let i = 0; i < uv.count; i++) {
      const u = uv.getX(i), v = uv.getY(i);
      uv.setXY(i, (up ? v : u) * Math.max(w, h) * 0.45 + n * 0.21, (n * 0.37) % 1 + (up ? u : v) * 0.14);
    }
    if (rx) g.rotateX(rx);
    if (rz) g.rotateZ(rz);
    return g.translate(x, y, z);
  }));
}
const geos = {};
const geo = (key, make) => (geos[key] ||= make());
export function mesh(g, m) { const o = new THREE.Mesh(g, m); o.castShadow = true; o.receiveShadow = true; return o; }
const group = (...parts) => { const g = new THREE.Group(); g.add(...parts); return g; };

// Pointed stakes side by side, each a little different.
function stakes(cut) {
  const parts = [];
  for (let i = 0; i < 4; i++) {
    const x = -0.375 + i * 0.25, h = 2.05 + ((i * 7) % 4) * 0.07;
    if (cut) { parts.push([0.235, 1.0, 0.15, x, 0.5, 0], [0.235, h - 1.72, 0.15, x, 1.72 + (h - 1.72) / 2, 0]); } else parts.push([0.235, h, 0.15, x, h / 2, 0]);
  }
  parts.push([1, 0.14, 0.08, 0, 0.42, -0.11], [1, 0.14, 0.08, 0, cut ? 0.93 : 1.6, -0.11]);
  if (cut) parts.push([0.12, 0.78, 0.14, -0.46, 1.35, 0], [1.02, 0.1, 0.24, 0, 1.0, 0]);
  return boards(parts);
}
const plates = () => mergeGeometries([[0.4, 0.5, -0.25, 0.62], [0.44, 0.4, 0.22, 0.72], [0.38, 0.36, -0.05, 1.95]].map(([w, h, x, y]) => new THREE.BoxGeometry(w, h, 0.04).translate(x, y, 0.11)));

const MAKE = {
  palisade: (s) => corner(withPlates(mesh(geo('pal', () => stakes(false)), wood()), s), s, () => mesh(geo('pal', () => stakes(false)), wood())),
  loophole: (s) => corner(withPlates(mesh(geo('loop', () => stakes(true)), wood()), s), s, () => mesh(geo('pal', () => stakes(false)), wood())),
  partition: () => mesh(geo('plankwall', () => boards([...[0, 1, 2, 3].map((i) => [0.25, 2.35, 0.1, -0.375 + i * 0.25, 1.17, 0]), [1, 0.12, 0.06, 0, 0.5, 0.07], [1, 0.12, 0.06, 0, 1.9, 0.07]])), wood()),
  prop: (s) => (PROPS[s?.look] || PROPS.table)(),
  // a mound of earth with a cross of two boards, which stands out in the light: bleached
  grave: (s) => {
    const cross = mesh(geo('cross', () => boards([[0.1, 1, 0.06, 0, 0.45, 0, 0.03], [0.56, 0.1, 0.05, 0, 0.66, 0.05, -0.04]])), bleached());
    if (s?.look === 'wall') return cross;
    return group(cross, mesh(geo('mound', () => { const g = new THREE.SphereGeometry(1, 14, 6, 0, Math.PI * 2, 0, Math.PI / 2); g.scale(0.42, 0.24, 0.85); return g.translate(0, -0.03, 1); }), flat(0x6b4f38)));
  },
  // the old gardens: a hedge nobody has cut for a while, a shed of grey boards
  hedge: (s) => {
    const n = Math.abs(Math.round((s?.x || 0) * 3 + (s?.z || 0) * 5)) % 4, g = mesh(geo(`hedge${n}`, () => mergeGeometries(Array.from({ length: 9 }, (_, i) => {
      const r = (k) => Math.abs(Math.sin((n + 1) * 37.7 + i * 12.3 + k * 5.1)), q = 0.27 + r(1) * 0.13;
      return new THREE.IcosahedronGeometry(q, 1).scale(1, 0.9 + r(2) * 0.3, 1).translate(-0.4 + (i % 3) * 0.4 + (r(3) - 0.5) * 0.12, 0.27 + Math.floor(i / 3) * 0.29, (r(4) - 0.5) * 0.24);
    }))), flat([0x35522a, 0x3c5a2c, 0x304a27, 0x405c33][n]));
    g.rotation.y = 0; return group(g);
  },
  oldshed: () => group(frame('oldshed', [[0.08, 1.9, 2, -1, 0.95, 0], [0.08, 1.9, 2, 1, 0.95, 0], [2, 1.9, 0.08, 0, 0.95, -1], [0.62, 1.9, 0.08, -0.69, 0.95, 1], [0.62, 1.9, 0.08, 0.69, 0.95, 1], [0.74, 1.8, 0.05, 0, 0.9, 0.97], [2.3, 0.08, 2.4, 0, 2.02, 0, 0, 0.13]])),
  // a street lamp of the town: a mast, an arm over the street, the lamp at its end
  streetlamp: (s) => {
    const steel = flat(0x4b5257, { metalness: 0.5, roughness: 0.5 });
    const g = group(cyl(0.1, 4.4, 2.2, 0x4b5257, 0.07), mesh(geo('lamparm', () => new THREE.BoxGeometry(0.06, 0.06, 1.1).translate(0, 4.35, 0.5)), steel),
      mesh(geo('lamphead', () => new THREE.BoxGeometry(0.34, 0.12, 0.5).translate(0, 4.3, 1.05)), steel));
    const glass = mesh(geo('lampglass', () => new THREE.BoxGeometry(0.28, 0.03, 0.42).translate(0, 4.23, 1.05)), new THREE.MeshStandardMaterial({ color: s?.on ? 0xfff1c8 : 0x55585a, emissive: s?.on ? 0xffd98a : 0x000000, emissiveIntensity: s?.on ? 1.6 : 0 }));
    g.add(glass);
    if (s?.on) g.userData.streetlight = { y: 4.15, out: 1.05, glass: glass.material };
    return g;
  },
  barricade: (s) => corner(mesh(geo('barricade', () => boards([[1.02, 0.16, 0.12, 0, 0.74, 0], [1.02, 0.16, 0.12, 0, 0.34, 0.02], ...[-0.34, 0.34].flatMap((x) => [[0.12, 1.05, 0.1, x, 0.43, 0.12, 0, 0.5], [0.12, 1.05, 0.1, x, 0.43, -0.12, 0, -0.5]])])), wood()), s, () => mesh(geo('barricade'), wood())),
  spikes: () => mesh(geo('spikes', () => boards([
    [1, 0.1, 0.1, 0, 0.16, 0], ...[-0.38, -0.13, 0.13, 0.38].flatMap((x, i) => [[0.07, 1.05, 0.07, x, 0.42, 0.18, 0, 0.75], ...(i % 2 ? [[0.07, 0.8, 0.07, x + 0.06, 0.3, -0.16, 0, -0.8]] : [])]),
  ])), wood()),
  bed: () => group(
    mesh(geo('bedframe', () => boards([[0.95, 0.16, 1.95, 0, 0.2, 0], [0.95, 0.62, 0.08, 0, 0.36, -0.97], [0.95, 0.4, 0.08, 0, 0.26, 0.97], ...[-0.42, 0.42].flatMap((x) => [[0.09, 0.3, 0.09, x, 0.1, -0.9], [0.09, 0.3, 0.09, x, 0.1, 0.9]])])), wood()),
    mesh(geo('mattress', () => new THREE.BoxGeometry(0.86, 0.14, 1.82).translate(0, 0.34, 0)), flat(0xb8ad97)),
    mesh(geo('blanket', () => new THREE.BoxGeometry(0.9, 0.07, 1.15).translate(0, 0.42, 0.34)), flat(0x5d6f5a)),
    mesh(geo('pillow', () => new THREE.BoxGeometry(0.6, 0.1, 0.34).translate(0, 0.45, -0.68)), flat(0xd8d2c4)),
  ),
  chest: () => modelGroup(DEFAULT_MODELS.crate, mesh(geo('chest', () => boards([[0.85, 0.6, 0.55, 0, 0.3, 0], [0.9, 0.1, 0.6, 0, 0.65, 0]])), wood())),
  sapling: (s) => { const g = modelGroup(DEFAULT_MODELS.tree, mesh(geo('sprout', () => new THREE.ConeGeometry(0.25, 0.7, 6).translate(0, 0.35, 0)), flat(0x4a6b35))); g.userData.onModel = () => rootTree(g); g.scale.setScalar(0.12 + (s?.stage || 1) * 0.11); return g; },
  idea: (s) => {
    const own = OWN[String(s?.name || '').toLowerCase()];
    if (own) return OWN_MAKE(own);
    const look = LOOKS[s?.look] || LOOKS.crate, g = look(); if (['campfire', 'lantern', 'smoker', 'pot'].includes(s?.look) || s?.fx?.light) g.userData.glows = true; return g; },
};
// the pine's origin is the middle of its crown, not its foot
function rootTree(g) { const b = new THREE.Box3().setFromObject(g); const y = (b.min.y - g.getWorldPosition(new THREE.Vector3()).y) / g.scale.y; for (const c of g.children) c.position.y -= y; }

// The corner piece of a ring belongs to one side; boards in only that direction left a gap
// at every corner you could see through. It gets them crosswise as well.
function corner(g, s, again) {
  if (!s?.corner) return g;
  const cross = again(); cross.rotation.y = Math.PI / 2;
  const out = group(g, cross); return out;
}

// What stands in the rooms of the house (shared/homeplan.js).
const metal = (c) => flat(c, { metalness: 0.4, roughness: 0.45 });
const box = (w, h, d, x, y, z, color, m = flat) => { const o = mesh(new THREE.BoxGeometry(w, h, d), m(color)); o.position.set(x, y, z); return o; };
const PROPS = {
  counter: () => group(box(0.95, 0.88, 0.6, 0, 0.44, 0, 0x8a6a4a), box(1, 0.05, 0.64, 0, 0.9, 0, 0xc9c3b5), box(0.85, 0.02, 0.02, 0, 0.7, 0.31, 0x5a4636)),
  sink: () => group(PROPS.counter(), box(0.5, 0.06, 0.38, 0, 0.92, 0, 0x9fb3bc, metal), cyl(0.02, 0.28, 1.05, 0x7d878c).translateZ(-0.2)),
  stove: () => group(box(0.7, 0.9, 0.62, 0, 0.45, 0, 0xe0ddd5), ...[[-0.17, -0.15], [0.17, -0.15], [-0.17, 0.15], [0.17, 0.15]].map(([x, z]) => box(0.18, 0.02, 0.18, x, 0.91, z, 0x2c2c2c)), box(0.6, 0.35, 0.02, 0, 0.45, 0.32, 0x3a3a3a)),
  table: () => frame('ptable', [[1.1, 0.06, 0.8, 0, 0.75, 0], ...[-0.48, 0.48].flatMap((x) => [[0.07, 0.74, 0.07, x, 0.37, -0.33], [0.07, 0.74, 0.07, x, 0.37, 0.33]])]),
  lowtable: () => frame('plow', [[0.8, 0.05, 0.5, 0, 0.42, 0], ...[-0.34, 0.34].flatMap((x) => [[0.05, 0.4, 0.05, x, 0.2, -0.2], [0.05, 0.4, 0.05, x, 0.2, 0.2]])]),
  sofa: () => group(box(1, 0.42, 0.85, 0, 0.21, 0, 0x5c6b4f), box(1, 0.5, 0.18, 0, 0.62, -0.34, 0x51603f), box(0.94, 0.12, 0.62, 0, 0.47, 0.08, 0x6f7f5c)),
  toilet: () => group(box(0.42, 0.42, 0.5, 0, 0.21, 0.05, 0xeeeeea), box(0.4, 0.4, 0.16, 0, 0.62, -0.2, 0xeeeeea), box(0.4, 0.04, 0.46, 0, 0.44, 0.05, 0xd7d4cc)),
  basin: () => group(box(0.12, 0.75, 0.12, 0, 0.38, 0, 0xeeeeea), box(0.55, 0.16, 0.42, 0, 0.82, 0, 0xeeeeea), box(0.4, 0.5, 0.03, 0, 1.4, -0.22, 0xb9cbd2, metal)),
  bathtub: () => group(box(1.7, 0.55, 0.8, 0, 0.28, 0, 0xf0efea), box(1.55, 0.05, 0.62, 0, 0.53, 0, 0xc4d6dc)),
  wardrobe: () => frame('pward', [[1, 1.95, 0.55, 0, 0.98, 0], [0.02, 1.8, 0.02, 0, 1, 0.28]]),
  workbench: () => frame('pwork', [[1, 0.1, 0.62, 0, 0.82, 0], ...[-0.42, 0.42].flatMap((x) => [[0.1, 0.8, 0.1, x, 0.4, -0.24], [0.1, 0.8, 0.1, x, 0.4, 0.24]]), [0.9, 0.06, 0.5, 0, 0.25, 0], [0.34, 0.07, 0.09, 0.2, 0.92, 0.05, 0.2]]),
  // the church
  pew: () => frame('ppew', [[1, 0.06, 0.42, 0, 0.45, 0.02], [1, 0.5, 0.05, 0, 0.72, -0.2, 0, -0.1], [0.06, 0.46, 0.42, -0.44, 0.22, 0], [0.06, 0.46, 0.42, 0.44, 0.22, 0]], bleached()),
  altar: () => group(box(1.7, 0.95, 0.8, 0, 0.48, 0, 0xb5ab9a), box(1.9, 0.08, 0.95, 0, 0.98, 0, 0xe4ddcf), box(0.07, 0.8, 0.07, 0, 1.4, 0, 0x5b4636), box(0.42, 0.07, 0.07, 0, 1.55, 0, 0x5b4636)),
  // the town outside: park benches, the fountain, bins, bus stops, hydrants
  parkbench: () => group(frame('pbench', [[1.6, 0.05, 0.42, 0, 0.45, 0], [1.6, 0.36, 0.05, 0, 0.72, -0.2, 0, -0.15]], bleached()), ...[-0.68, 0.68].map((x) => box(0.06, 0.45, 0.42, x, 0.22, 0, 0x767d80))),
  fountain: () => group(cyl(0.95, 0.45, 0.22, 0x8d8a83, 1.0), cyl(0.85, 0.05, 0.42, 0x4a6f82), cyl(0.16, 0.9, 0.85, 0x8d8a83), cyl(0.38, 0.12, 1.28, 0x8d8a83, 0.32)),
  bin: () => group(cyl(0.22, 0.85, 0.43, 0x2f5d3a, 0.25), cyl(0.27, 0.04, 0.87, 0x2a2d2f)),
  busstop: () => group(box(0.08, 2.3, 0.08, -0.85, 1.15, -0.4, 0x5a6066, metal), box(0.08, 2.3, 0.08, 0.85, 1.15, -0.4, 0x5a6066, metal), box(1.9, 0.06, 1.0, 0, 2.3, -0.05, 0x5a6066, metal),
    box(1.8, 1.6, 0.03, 0, 1.2, -0.42, 0x9fc3d1, (c) => flat(c, { transparent: true, opacity: 0.35 })), box(1.5, 0.06, 0.36, 0, 0.48, -0.2, 0x8a6a4a), box(0.06, 2.6, 0.06, 1.15, 1.3, 0.3, 0x5a6066, metal), box(0.5, 0.5, 0.03, 1.15, 2.6, 0.3, 0xd9b31f)),
  hydrant: () => group(cyl(0.12, 0.6, 0.3, 0xa8322a), cyl(0.15, 0.08, 0.62, 0xa8322a), box(0.36, 0.08, 0.08, 0, 0.4, 0, 0xa8322a)),
};

function withPlates(m, s) { return s?.tier ? group(m, mesh(geo('plates', plates), flat(0x6f777c, { metalness: 0.45, roughness: 0.55 }))) : group(m); }
const cyl = (r, h, y, color, r2 = r) => mesh(new THREE.CylinderGeometry(r2, r, h, 12).translate(0, y, 0), flat(color));
const frame = (key, list, m = wood()) => mesh(geo(key, () => boards(list)), m);
const fire = (y, size = 0.6) => { const f = makeFlame(size); f.position.y = y; return f; };
const stones = () => group(...Array.from({ length: 7 }, (_, i) => { const a = (i / 7) * Math.PI * 2, o = mesh(geo('stone', () => new THREE.DodecahedronGeometry(0.14)), flat(0x77736c)); o.position.set(Math.sin(a) * 0.38, 0.08, Math.cos(a) * 0.38); o.rotation.y = i; return o; }));

const LOOKS = {
  campfire: () => group(stones(), frame('logs', [[0.6, 0.1, 0.1, 0, 0.1, 0.05, 0.2], [0.1, 0.1, 0.6, 0.02, 0.14, 0], [0.5, 0.09, 0.09, 0, 0.2, -0.05, -0.3]]), fire(0.2)),
  pot: () => group(stones(), frame('tripod', [[0.06, 1.2, 0.06, -0.3, 0.55, 0, -0.5], [0.06, 1.2, 0.06, 0.3, 0.55, 0, 0.5]]), cyl(0.2, 0.28, 0.52, 0x2b2d2f, 0.24), fire(0.08, 0.4)),
  smoker: () => group(frame('smoker', [[0.8, 1.3, 0.06, 0, 0.75, -0.35], [0.06, 1.3, 0.7, -0.38, 0.75, 0], [0.06, 1.3, 0.7, 0.38, 0.75, 0], [0.9, 0.08, 0.85, 0, 1.42, 0, 0, 0.12]]), fire(0.1, 0.35)),
  barrel: () => group(cyl(0.34, 0.85, 0.43, 0x4f6f86), cyl(0.36, 0.05, 0.2, 0x39424a), cyl(0.36, 0.05, 0.66, 0x39424a), mesh(geo('funnel', () => new THREE.ConeGeometry(0.62, 0.3, 4, 1, true).rotateX(Math.PI).translate(0, 1.05, 0)), flat(0x8fa5ad, { side: THREE.DoubleSide }))),
  well: () => group(cyl(0.45, 0.6, 0.3, 0x77736c), frame('well', [[0.08, 1.5, 0.08, -0.42, 0.75, 0], [0.08, 1.5, 0.08, 0.42, 0.75, 0], [1, 0.08, 0.5, 0, 1.5, 0.15, 0, 0.5], [1, 0.08, 0.5, 0, 1.5, -0.15, 0, -0.5]])),
  bell: () => group(frame('bell', [[0.09, 1.8, 0.09, -0.4, 0.9, 0], [0.09, 1.8, 0.09, 0.4, 0.9, 0], [0.95, 0.1, 0.1, 0, 1.8, 0]]), mesh(geo('bellbody', () => new THREE.CylinderGeometry(0.09, 0.22, 0.34, 12).translate(0, 1.5, 0)), flat(0xa88436, { metalness: 0.6, roughness: 0.4 }))),
  sandbags: () => group(...[[0, 0.14, -0.3], [0, 0.14, 0.3], [0, 0.4, 0], [0, 0.66, 0]].map(([x, y, z], i) => { const o = mesh(geo('bag', () => new THREE.CapsuleGeometry(0.15, 0.62, 3, 8).rotateZ(Math.PI / 2)), flat(0x9a8a66)); o.position.set(x + (i % 2) * 0.05, y, z); return o; })),
  scarecrow: () => group(frame('scare', [[0.08, 1.7, 0.08, 0, 0.85, 0], [1.1, 0.07, 0.07, 0, 1.3, 0]]), mesh(geo('coat', () => new THREE.ConeGeometry(0.36, 0.9, 8).translate(0, 1.0, 0)), flat(0x6d4c3d)), mesh(geo('sack', () => new THREE.SphereGeometry(0.17, 10, 8).translate(0, 1.68, 0)), flat(0xb59f74))),
  rack: () => frame('rack', [[0.07, 1.4, 0.4, -0.45, 0.7, 0], [0.07, 1.4, 0.4, 0.45, 0.7, 0], ...[0.25, 0.7, 1.15].map((y) => [0.95, 0.05, 0.42, 0, y, 0])]),
  table: () => frame('table', [[1, 0.07, 0.75, 0, 0.78, 0], ...[-0.42, 0.42].flatMap((x) => [[0.08, 0.76, 0.08, x, 0.38, -0.3], [0.08, 0.76, 0.08, x, 0.38, 0.3]])]),
  tent: () => group(mesh(geo('tent', () => new THREE.ConeGeometry(0.85, 1.35, 4, 1, true).rotateY(Math.PI / 4).translate(0, 0.68, 0)), flat(0x7c7a55, { side: THREE.DoubleSide }))),
  crate: () => frame('icrate', [[0.8, 0.7, 0.7, 0, 0.35, 0], [0.86, 0.08, 0.76, 0, 0.1, 0], [0.86, 0.08, 0.76, 0, 0.66, 0]]),
  stakes: () => frame('istakes', [-0.35, -0.12, 0.12, 0.35].map((x, i) => [0.08, 0.95, 0.08, x, 0.36, (i % 2) * 0.2 - 0.1, 0.1 * (i % 2 ? 1 : -1), 0.6])),
  wire: () => group(frame('wireposts', [[0.07, 0.8, 0.07, -0.45, 0.4, 0], [0.07, 0.8, 0.07, 0.45, 0.4, 0]]), ...[0, 1, 2].map((i) => { const o = mesh(geo('coil', () => new THREE.TorusGeometry(0.26, 0.013, 5, 18).rotateY(Math.PI / 2)), flat(0x8b8f92, { metalness: 0.7, roughness: 0.4 })); o.position.set(-0.3 + i * 0.3, 0.34, 0); o.rotation.y = 0.3 * (i - 1); return o; })),
  flag: () => group(cyl(0.04, 2.2, 1.1, 0x5b4636), mesh(geo('cloth', () => new THREE.BoxGeometry(0.75, 0.45, 0.02).translate(0.4, 1.95, 0)), flat(0x9c3b2e))),
  lantern: () => group(cyl(0.05, 1.5, 0.75, 0x5b4636), cyl(0.12, 0.26, 1.6, 0xffd27a), fire(1.5, 0.25)),
  windmill: () => group(cyl(0.06, 2, 1, 0x5b4636), mesh(geo('blades', () => mergeGeometries([0, 1, 2, 3].map((i) => new THREE.BoxGeometry(0.14, 0.75, 0.03).translate(0, 0.4, 0).rotateZ((i * Math.PI) / 2).translate(0, 2, 0.1)))), flat(0xb9b2a0))),
};

// The inventions that became part of the game (shared/recipes.js) each look like themselves.
const sheet = (w, h, x, y, color) => mesh(new THREE.BoxGeometry(w, h, 0.02).translate(x, y, 0), flat(color));
const KEPT = {
  campfire: () => {
    const g = group(stones(), frame('fire', [[0.62, 0.11, 0.11, 0, 0.09, 0.06, 0.12], [0.11, 0.11, 0.62, 0.03, 0.12, 0], [0.52, 0.1, 0.1, 0, 0.2, -0.05, -0.25], [0.1, 0.1, 0.5, -0.05, 0.22, 0.02, 0, 0.2]]), mesh(geo('embers', () => new THREE.CylinderGeometry(0.27, 0.3, 0.05, 12).translate(0, 0.03, 0)), flat(0x35160a, { emissive: 0xff4a10, emissiveIntensity: 0.9 })), fire(0.12, 0.75));
    g.userData.flameAt = new THREE.Vector3(0, 0.75, 0); // where its light is: lower than that of a torch
    return g;
  },
  rainbarrel() {
    const staves = new THREE.CylinderGeometry(0.36, 0.33, 0.95, 14, 1, true).translate(0, 0.475, 0);
    const g = group(mesh(staves, flat(0x6b4a2c, { side: THREE.DoubleSide })), cyl(0.375, 0.05, 0.22, 0x39424a), cyl(0.39, 0.05, 0.74, 0x39424a), cyl(0.32, 0.04, 0.03, 0x3b2a1a), frame('spout', [[0.1, 0.07, 0.5, 0, 1.12, -0.28, 0, 0.35], [0.07, 1.15, 0.07, 0, 0.57, -0.44]]));
    const water = new THREE.Mesh(geo('water', () => new THREE.CircleGeometry(0.34, 18).rotateX(-Math.PI / 2)), flat(0x3f86b8, { roughness: 0.15, metalness: 0.1 }));
    g.add(water);
    g.userData.setFill = (cups) => { water.visible = cups > 0; water.position.y = 0.08 + (cups / 10) * 0.8; };
    g.userData.setFill(0);
    return g;
  },
  compostbin: () => group(frame('compost', [...[0.12, 0.34, 0.56].flatMap((y) => [[0.86, 0.15, 0.05, 0, y, 0.4], [0.86, 0.15, 0.05, 0, y, -0.4], [0.05, 0.15, 0.8, 0.41, y, 0], [0.05, 0.15, 0.8, -0.41, y, 0]]), ...[-0.4, 0.4].flatMap((x) => [[0.08, 0.75, 0.08, x, 0.37, 0.4], [0.08, 0.75, 0.08, x, 0.37, -0.4]])]), mesh(geo('heap', () => new THREE.SphereGeometry(0.42, 10, 6).scale(0.95, 0.42, 0.9).translate(0, 0.5, 0)), flat(0x3d2c1b))),
  scarecrow: () => LOOKS.scarecrow(),
  medcabinet: () => group(frame('cabinet', [[0.72, 1.45, 0.38, 0, 0.75, 0], [0.78, 0.06, 0.44, 0, 1.49, 0]]), sheet(0.3, 0.09, 0, 1, 0xb3312b).translateZ(0.2), sheet(0.09, 0.3, 0, 1, 0xb3312b).translateZ(0.2)),
  laundry: () => group(frame('poles', [[0.07, 1.6, 0.07, -0.46, 0.8, 0], [0.07, 1.6, 0.07, 0.46, 0.8, 0], [0.96, 0.04, 0.04, 0, 1.55, 0]]), sheet(0.34, 0.55, -0.22, 1.26, 0xcfc8b8), sheet(0.3, 0.42, 0.2, 1.33, 0x7d8f9a)),
  toolrack: () => group(LOOKS.rack(), frame('tools', [[0.05, 0.6, 0.05, -0.28, 1, 0.23, 0.15], [0.16, 0.07, 0.07, -0.33, 1.28, 0.23, 0.15], [0.05, 0.6, 0.05, 0.05, 1, 0.23, -0.1], [0.2, 0.2, 0.03, 0.3, 0.95, 0.23]])),
  toolshed: () => frame('shed', [[1.15, 1.9, 0.07, 0, 0.95, -0.5], [0.07, 1.9, 1, -0.55, 0.95, 0], [0.07, 1.9, 1, 0.55, 0.95, 0], [1.3, 0.07, 1.25, 0, 1.98, 0, 0, 0.14], [1.05, 0.06, 0.5, 0, 0.85, -0.2], [0.06, 0.5, 0.05, -0.2, 1.4, -0.43, 0.2], [0.06, 0.5, 0.05, 0.15, 1.4, -0.43, -0.2]]),
  smokehouse: () => LOOKS.smoker(),
  ammocrate: () => group(frame('ammobox', [[0.85, 0.5, 0.55, 0, 0.26, 0]]), mesh(geo('ammolid', () => new THREE.BoxGeometry(0.9, 0.08, 0.6).translate(0, 0.56, 0)), flat(0x4d5b39)), sheet(0.5, 0.12, 0, 0.3, 0xd9c36a).translateZ(0.28)),
  weaponrack: () => group(LOOKS.rack(), ...[-0.25, 0, 0.25].map((x) => { const o = cyl(0.025, 0.95, 0.72, 0x2e3235); o.position.set(x, 0.12, 0.2); o.rotation.x = -0.16; return o; })),
  lanterns: () => LOOKS.lantern(),
  bell: () => LOOKS.bell(),
  mirror: () => group(cyl(0.04, 1.8, 0.9, 0x5b4636), mesh(geo('disc', () => new THREE.CylinderGeometry(0.24, 0.24, 0.03, 18).rotateX(Math.PI / 2 - 0.25).translate(0, 1.85, 0.05)), flat(0xc9d6dd, { metalness: 0.9, roughness: 0.12 }))),
  stakedtrench: () => group(mesh(geo('ditch', () => new THREE.BoxGeometry(0.98, 0.03, 0.9).translate(0, 0.015, 0)), flat(0x2c2117)), LOOKS.stakes()),
  tanglewire: () => LOOKS.wire(),
  spikewall: () => frame('spikewall', [[1.02, 0.14, 0.1, 0, 0.3, -0.08], [1.02, 0.14, 0.1, 0, 0.62, -0.08], ...[-0.42, -0.21, 0, 0.21, 0.42].map((x, i) => [0.13, 1 + (i % 2) * 0.08, 0.1, x, 0.48, 0.05, 0, 0.28])]),
};
const OWN = Object.fromEntries(Object.keys(KEPT).map((k) => [BUILD_RECIPES[k].label.toLowerCase(), k]));
function OWN_MAKE(type) { const g = KEPT[type](); if (type === 'lanterns' || type === 'smokehouse' || type === 'campfire') g.userData.glows = true; return g; }

// null: not one of these, the normal game draws it.
export function makeSettlerStructure(type, s) {
  if (type === 'gate' && s?.slim) { // one metre wide, its leaf swings on the hinge
    const g = new THREE.Group(), leaf = mesh(geo('leaf', () => boards([...[0, 1, 2, 3].map((i) => [0.23, 2.0, 0.08, 0.12 + i * 0.24, 1.05, 0]), [0.96, 0.14, 0.06, 0.48, 0.5, 0.07], [0.96, 0.14, 0.06, 0.48, 1.6, 0.07], [1.2, 0.12, 0.05, 0.48, 1.05, 0.08, 0.82]])), wood());
    leaf.position.x = -0.48;
    g.add(leaf, mesh(geo('gateposts', () => boards([[0.14, 2.35, 0.2, -0.52, 1.17, 0], [0.14, 2.35, 0.2, 0.52, 1.17, 0]])), wood()));
    g.userData.leaf = leaf;
    return g;
  }
  return Object.hasOwn(MAKE, type) ? MAKE[type](s) : Object.hasOwn(KEPT, type) ? OWN_MAKE(type) : null;
}
