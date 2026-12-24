// What stands in the bunker of story mode and in its compound (server/story/dressing.js), built
// from simple shapes like the cars. Everything of one colour in a thing is merged into one mesh.
// Origin: the middle of the footprint on the floor, long side along x, front towards +z.
// Windows and string lights glow, but they are no lights of the scene: those are pooled
// (render/world.js) and their number must not change.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { initContainer } from './container.js';

const mats = {};
const mat = (color, more = {}) => (mats[`${color}:${JSON.stringify(more)}`] ||= new THREE.MeshStandardMaterial({ color, roughness: 0.85, ...more }));
const glow = (color, k = 1) => mat(color, { emissive: color, emissiveIntensity: k });
const STEEL = [0x6f787c, { metalness: 0.6, roughness: 0.5 }], DARK = [0x24282b, { metalness: 0.4 }], RUST = [0x70432a], WOOD = [0x7b5c3a], PALE = [0xa88b5e];

// parts: [[color, more?], geometry-maker...]. The finished meshes are built once per look.
const B = (w, h, d, x, y, z, ry = 0, rz = 0, rx = 0) => { const g = new THREE.BoxGeometry(w, h, d); g.rotateX(rx); g.rotateZ(rz); g.rotateY(ry); g.translate(x, y, z); return g; };
const T = (r, h, x, y, z, axis = 'y', r2 = r, n = 12) => { const g = new THREE.CylinderGeometry(r2, r, h, n); if (axis === 'x') g.rotateZ(Math.PI / 2); if (axis === 'z') g.rotateX(Math.PI / 2); g.translate(x, y, z); return g; };
const S = (r, x, y, z) => { const g = new THREE.SphereGeometry(r, 8, 6); g.translate(x, y, z); return g; };
const line = (r, ax, ay, az, bx, by, bz) => {
  const a = new THREE.Vector3(ax, ay, az), b = new THREE.Vector3(bx, by, bz), d = b.clone().sub(a), g = new THREE.CylinderGeometry(r, r, d.length(), 5);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize())); const m = a.add(b).multiplyScalar(0.5); g.translate(m.x, m.y, m.z); return g;
};
const built = {};
function build(look, make) {
  const parts = (built[look] ||= make().map(([color, geos, shadow = true]) => [mergeGeometries(geos.map((g) => (g.index ? g.toNonIndexed() : g))), color, shadow]));
  const g = new THREE.Group();
  for (const [geo, color, shadow] of parts) { const m = new THREE.Mesh(geo, Array.isArray(color) ? mat(...color) : color); m.castShadow = shadow; m.receiveShadow = true; g.add(m); }
  return g;
}

// A sign painted by hand.
let signTex = null;
function sign() {
  if (!signTex) {
    const c = document.createElement('canvas'); c.width = 512; c.height = 96;
    const x = c.getContext('2d'); x.fillStyle = '#3b2a1b'; x.fillRect(0, 0, 512, 96);
    x.fillStyle = '#e9d7a6'; x.font = 'italic bold 60px Georgia, serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('The Last Resort', 256, 50);
    signTex = new THREE.CanvasTexture(c); signTex.colorSpace = THREE.SRGBColorSpace;
  }
  const m = new THREE.Mesh(new THREE.PlaneGeometry(2.1, 0.4), new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.9, emissive: 0x6a5a38, emissiveMap: signTex, emissiveIntensity: 0.6 }));
  return m;
}

const LOOKS = {
  camper: () => [
    [[0xd8cfb4, { roughness: 0.6 }], [B(6.6, 1.75, 2.5, 0, 1.42, 0), B(6.3, 0.22, 2.3, 0, 2.4, 0), B(0.5, 1.2, 2.3, 3.4, 1.2, 0, 0, -0.18)]],
    [[0x7a4a2a], [B(6.64, 0.2, 2.54, 0, 1.12, 0), B(6.64, 0.08, 2.54, 0, 1.34, 0)]],
    [DARK, [B(6.4, 0.2, 2.3, 0, 0.48, 0), T(0.36, 0.22, -0.6, 0.36, 1.12, 'z'), T(0.36, 0.22, 0.25, 0.36, 1.12, 'z'), T(0.36, 0.22, -0.6, 0.36, -1.12, 'z'), T(0.36, 0.22, 0.25, 0.36, -1.12, 'z'), B(0.7, 0.12, 0.12, -3.6, 0.5, 0), T(0.06, 0.5, -3.75, 0.25, 0, 'y')]],
    [glow(0xffd38a, 0.9), [B(1.1, 0.6, 0.03, -2, 1.75, 1.26), B(1.1, 0.6, 0.03, 0.1, 1.75, 1.26), B(1.1, 0.6, 0.03, -1.6, 1.75, -1.26)], false],
    [[0x5b4632], [B(0.8, 1.65, 0.05, 1.7, 1.38, 1.26), B(0.9, 0.12, 0.4, 1.7, 0.36, 1.5)]],
    // the awning, on two poles over the patio
    [[0x9c5b3a, { side: THREE.DoubleSide }], [B(4.6, 0.03, 1.9, -0.6, 2.28, 2.15, 0, 0, 0.14)]],
    [STEEL, [T(0.03, 2.1, -2.8, 1.05, 3.05), T(0.03, 2.1, 1.6, 1.05, 3.05), B(1.2, 0.5, 0.9, 0.9, 2.72, -0.2)]],
  ],
  patio: () => {
    const chair = (x, z, ry) => { const c = Math.cos(ry), s = Math.sin(ry), at = (a, b) => [x + a * c + b * s, z - a * s + b * c]; const [sx, sz] = at(0, 0.05), [bx, bz] = at(0, -0.42); return [[B(0.56, 0.03, 0.62, sx, 0.4, sz, ry), B(0.56, 0.75, 0.03, bx, 0.75, bz, ry, 0, -0.35)], [[-0.29, 0.3], [0.29, 0.3], [-0.29, -0.3], [0.29, -0.3]].map(([a, b]) => { const [px, pz] = at(a, b); return T(0.02, 0.6, px, 0.3, pz, 'y', 0.02, 6); })]; };
    const [c1, l1] = chair(-1.5, -0.45, 0.5), [c2, l2] = chair(1.4, -0.05, -0.6);
    const poles = [[-3, 1.9], [0.2, 2.6], [3.6, 1.6]], bulbs = [], wire = [];
    const run = [[-3.2, -3.0, 2.6], ...poles.map(([x, z]) => [x, z, 2.5]), [3.4, -3.0, 2.6]];
    run.slice(1).forEach(([x, z, y], i) => { const [ax, az, ay] = run[i]; let was = [ax, ay, az]; for (let t = 1; t <= 8; t++) { const k = t / 8, p = [ax + (x - ax) * k, ay + (y - ay) * k - Math.sin(k * Math.PI) * 0.35, az + (z - az) * k]; wire.push(line(0.008, ...was, ...p)); if (t < 8) bulbs.push(S(0.045, p[0], p[1] - 0.06, p[2])); was = p; } });
    return [
      [[0xb0563a], c1], [[0x3f6a72], c2], [STEEL, [...l1, ...l2]],
      [WOOD, [B(0.85, 0.05, 0.6, 0, 0.62, 0.35), T(0.05, 0.6, 0, 0.3, 0.35), B(0.5, 0.05, 0.5, 0, 0.03, 0.35), ...poles.map(([x, z]) => T(0.035, 2.5, x, 1.25, z))]],
      [[0x8e2f28], [B(0.36, 0.22, 0.12, -0.15, 0.76, 0.35)]], [[0x111111], [T(0.075, 0.02, -0.24, 0.76, 0.42, 'z'), T(0.05, 0.12, 0.25, 0.7, 0.4), ...wire], false],
      [STEEL, [line(0.006, -0.3, 0.87, 0.35, -0.5, 1.25, 0.35)], false],
      [glow(0xffb95e, 1.6), bulbs, false],
      [[0x5e5038], [B(5.6, 0.02, 3, 0, 0.012, 0.2)], false],
    ];
  },
  cart: () => [
    [[0xcfd0c4, { roughness: 0.5 }], [B(0.75, 0.45, 1.1, 0.72, 0.5, 0), B(1.0, 0.3, 1.1, -0.6, 0.45, 0), B(1.75, 0.06, 1.2, -0.1, 1.76, 0)]],
    [DARK, [B(2.1, 0.1, 1.05, 0, 0.27, 0), ...[[0.72, 0.5], [0.72, -0.5], [-0.7, 0.5], [-0.7, -0.5]].map(([x, z]) => T(0.23, 0.16, x, 0.23, z, 'z')), T(0.16, 0.03, 0.28, 0.95, 0.25, 'x')]],
    [[0x6b4a34], [B(0.5, 0.14, 1, -0.35, 0.66, 0), B(0.1, 0.5, 1, -0.62, 0.92, 0)]],
    [STEEL, [...[[0.7, 0.52], [0.7, -0.52], [-0.9, 0.52], [-0.9, -0.52]].map(([x, z]) => T(0.02, 1.2, x, 1.16, z)), line(0.015, 0.5, 0.6, 0.25, 0.28, 0.95, 0.25)]],
  ],
  crates: () => {
    const crate = (w, h, d, x, y, z, ry = 0) => [B(w, h, d, x, y + h / 2, z, ry), [B(w + 0.04, 0.09, d + 0.04, x, y + 0.08, z, ry), B(w + 0.04, 0.09, d + 0.04, x, y + h - 0.08, z, ry)]];
    const all = [crate(0.95, 0.75, 0.85, -0.65, 0, 0), crate(0.95, 0.75, 0.85, 0.5, 0, 0.02, 0.08), crate(0.8, 0.65, 0.7, -0.3, 0.75, 0, 0.2)];
    return [[PALE, all.map((c) => c[0])], [WOOD, all.flatMap((c) => c[1])], [[0x4c5a48], [T(0.24, 0.8, 1.05, 0.4, -0.2)]]];
  },
  files: () => {
    const boxes = [], pale = []; let n = 0;
    for (const y of [0.12, 0.6, 1.08, 1.56]) for (let x = -1.32; x < 1.35; x += 0.29) { n = (n * 7 + 3) % 11; if (n === 4) continue; (n % 3 ? pale : boxes).push(B(0.25, 0.28 + (n % 4) * 0.025, 0.4, x, y + 0.17, 0, (n % 5 - 2) * 0.03)); }
    return [[STEEL, [...[0.1, 0.58, 1.06, 1.54, 2.05].map((y) => B(3, 0.03, 0.5, 0, y, 0)), ...[-1.48, 0, 1.48].flatMap((x) => [B(0.04, 2.08, 0.04, x, 1.04, 0.23), B(0.04, 2.08, 0.04, x, 1.04, -0.23)])]], [[0x8b7a55], boxes], [[0xb6a782], pale]];
  },
  longtable: () => [
    [WOOD, [B(6, 0.06, 0.8, 0, 0.8, 0), ...[-2.6, 0, 2.6].flatMap((x) => [B(0.08, 0.78, 0.6, x, 0.39, 0)])]],
    [PALE, [B(5.6, 0.05, 0.26, 0, 0.45, 0.66), B(5.6, 0.05, 0.26, 0, 0.45, -0.66)]],
    [STEEL, [...[-2.3, 0, 2.3].flatMap((x) => [B(0.05, 0.44, 0.2, x, 0.22, 0.66), B(0.05, 0.44, 0.2, x, 0.22, -0.66)]), ...[-2.2, -1.1, 0.4, 1.7].map((x, i) => T(0.11, 0.05, x, 0.855, i % 2 ? 0.2 : -0.18)), T(0.04, 0.1, 0.9, 0.88, 0.1), T(0.04, 0.1, -1.6, 0.88, 0.12)]],
  ],
  operating: () => [
    [STEEL, [B(2, 0.06, 0.7, 0, 0.88, 0), T(0.09, 0.8, 0, 0.45, 0), B(0.9, 0.08, 0.6, 0, 0.05, 0), T(0.025, 1.9, 1.15, 0.95, -0.35), line(0.02, 1.15, 1.9, -0.35, 0.35, 2.05, 0)]],
    [[0x9fae9d], [B(1.85, 0.05, 0.62, 0, 0.935, 0)]], [[0x5b1f1a], [B(0.5, 0.004, 0.3, -0.3, 0.963, 0.05, 0.4)], false],
    [[0x3a2a20], [B(0.08, 0.07, 0.72, -0.55, 0.95, 0), B(0.08, 0.07, 0.72, 0.4, 0.95, 0)]], [glow(0xf2f6ff, 0.7), [T(0.2, 0.06, 0.35, 2.0, 0, 'y', 0.26)], false],
  ],
  gurney: () => [
    [STEEL, [B(1.9, 0.04, 0.6, 0, 0.72, 0), ...[[-0.8, 0.25], [0.8, 0.25], [-0.8, -0.25], [0.8, -0.25]].flatMap(([x, z]) => [T(0.018, 0.66, x, 0.4, z), T(0.06, 0.04, x, 0.06, z, 'z')])]],
    [[0xb9bdb4], [B(1.8, 0.06, 0.56, 0, 0.77, 0), B(1.5, 0.2, 0.42, -0.05, 0.88, 0), T(0.13, 0.24, 0.82, 0.9, 0, 'z')]], // a sheet, and somebody under it
  ],
  wreck: () => [ // a helicopter that will not fly again: burnt out, one skid gone, the tail broken off
    [[0x3d4238, { roughness: 1 }], [B(2.5, 1.2, 1.6, 0.9, 0.95, 0, 0, -0.07), B(0.9, 0.8, 1.4, 2.4, 0.72, 0, 0, -0.25), B(2.2, 0.42, 0.5, -1.3, 1.1, 0.12, 0.08, 0.16), B(0.1, 1.0, 0.5, -2.75, 0.55, 0.6, 0.4, 0.5)]],
    [RUST, [B(1.2, 0.5, 1.2, 0.6, 1.72, 0), B(1.0, 0.06, 0.9, -2.0, 0.12, -0.5, 0.7), T(0.07, 0.6, 0.6, 2.1, 0)]],
    [DARK, [B(0.05, 0.7, 1.2, 2.72, 1.1, 0, 0, 0.45), B(0.9, 0.6, 0.04, 1.4, 1.2, 0.82, 0, -0.07), B(3, 0.03, 0.22, 1.9, 2.35, 0.3, 0.2, -0.16), B(2.2, 0.03, 0.22, -0.4, 2.1, -0.4, 0.2, 0.3)]],
    [STEEL, [T(0.04, 2.6, 0.9, 0.1, 0.8, 'x'), line(0.03, 0.2, 0.1, 0.8, 0.3, 0.6, 0.6), line(0.03, 1.6, 0.1, 0.8, 1.5, 0.5, 0.6), T(0.04, 1.4, 0.2, 0.08, -1.0, 'x')]],
  ],
  switchbox: () => [
    [[0x5d6b63, { metalness: 0.4 }], [B(0.8, 1.5, 0.45, 0, 0.75, 0)]], [DARK, [B(0.02, 1.3, 0.02, 0, 0.78, 0.235), B(0.05, 0.22, 0.05, 0.12, 0.8, 0.25), T(0.05, 1.4, -0.25, 2.1, -0.1), T(0.05, 1.4, 0, 2.1, -0.1)]],
    [[0xd9b230], [B(0.2, 0.2, 0.01, -0.2, 1.15, 0.23)], false], [glow(0x7ee787, 1.4), [B(0.05, 0.05, 0.02, 0.25, 1.3, 0.23)], false],
  ],
};

// Chain-link: posts, a rail and the net in one mesh, whose texture holds both.
let net = null;
function netMat() {
  if (!net) {
    const c = document.createElement('canvas'); c.width = c.height = 256;
    const x = c.getContext('2d'); x.clearRect(0, 0, 256, 256); x.strokeStyle = '#a4acae'; x.lineWidth = 2.6;
    for (let i = -256; i < 512; i += 21.33) { x.beginPath(); x.moveTo(i, 16); x.lineTo(i + 240, 256); x.stroke(); x.beginPath(); x.moveTo(i, 256); x.lineTo(i + 240, 16); x.stroke(); }
    x.fillStyle = '#7f898c'; x.fillRect(0, 0, 256, 14); // the steel of posts and rails
    const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4;
    net = new THREE.MeshStandardMaterial({ map, alphaTest: 0.4, side: THREE.DoubleSide, metalness: 0.5, roughness: 0.6 });
  }
  return net;
}
const netUv = (g, v0, v1, wide = 1) => { const u = g.attributes.uv; for (let i = 0; i < u.count; i++) u.setXY(i, u.getX(i) * wide, v0 + u.getY(i) * (v1 - v0)); return g.toNonIndexed(); };
// A net of w x h around (x, y), its meshes as large as in the fence whatever its size, and the steel that holds it.
const netGeo = (w, h, x, y, steel) => mergeGeometries([
  ...(w ? [netUv(new THREE.PlaneGeometry(w, h).translate(x, y, 0), 0.01, 0.01 + (0.92 * h) / 2.1, w / 1.02)] : []), ...steel.map((g) => netUv(g, 0.965, 0.985)),
]);
const wires = () => [line(0.01, -0.5, 2.38, 0, 0.5, 2.38, 0), line(0.01, -0.5, 2.3, 0.05, 0.5, 2.3, 0.05)];
const netGeos = {};
const netMesh = (key, make) => new THREE.Mesh(netGeos[key] ||= make(), netMat()); // no shadow: it would be a grey haze
const chainlink = () => new THREE.Group().add(netMesh('fence', () => netGeo(1.02, 2.1, 0, 1.1,
  [T(0.035, 2.4, -0.5, 1.2, 0, 'y', 0.035, 6), T(0.022, 1.02, 0, 2.16, 0, 'x', 0.022, 5), B(1.02, 0.02, 0.02, 0, 0.06, 0), ...wires()])));

// The gate in it, as wide as one piece of the fence: two stout posts, rail and wire running on above, and a
// framed leaf on the left post that swings outwards (container.js moves it).
function chaingate() {
  const g = new THREE.Group(), W = 0.88;
  g.add(netMesh('gateposts', () => netGeo(0, 0, 0, 0, [
    ...[-0.5, 0.5].map((x) => T(0.05, 2.4, x, 1.2, 0, 'y', 0.05, 8)), T(0.022, 1, 0, 2.16, 0, 'x', 0.022, 5), ...wires(),
  ])));
  const leaf = netMesh('gateleaf', () => netGeo(W, 1.98, W / 2, 1.09, [
    ...[0, W].map((x) => T(0.025, 2.03, x, 1.09, 0, 'y', 0.025, 6)), ...[0.09, 1.09, 2.09].map((y) => T(0.025, W, W / 2, y, 0, 'x', 0.025, 6)),
    line(0.014, 0, 0.09, 0, W, 1.09, 0), // brace
    ...[0.4, 1.8].map((y) => T(0.036, 0.12, 0, y, 0, 'y', 0.036, 6)), B(0.09, 0.16, 0.05, W - 0.05, 1.16, 0), B(0.12, 0.025, 0.1, W - 0.09, 1.2, 0), // hinges, lock and handle
  ]));
  leaf.position.x = -W / 2;
  leaf.userData.open = { kind: 'rotate', axis: 'y', amount: -1.7 };
  g.name = 'chaingate'; g.add(leaf);
  return initContainer(g);
}

export function makeMine(look) {
  if (look === 'none') return new THREE.Group();
  if (look === 'chainlink') return chainlink();
  if (look === 'chaingate') return chaingate();
  if (!Object.hasOwn(LOOKS, look)) return null;
  const g = build(look, LOOKS[look]);
  if (look === 'camper') { const s = sign(); s.position.set(-0.6, 2.62, 1.3); g.add(s); }
  return g;
}

// The lift: { deck, lids: two leaves, frame } for a shaft of 6 x 6 m and `height` m, and the
// hatch over the old missile shaft. ui.js moves them.
export function makeLift(height) {
  const yellow = [0xd2a92c, { roughness: 0.6 }];
  const rail = (y) => [B(5.9, 0.05, 0.05, 0, y, -2.93), B(0.05, 0.05, 5.9, -2.93, y, 0)];
  const deck = build('deck', () => [
    [[0x596166, { metalness: 0.55, roughness: 0.55 }], [B(5.96, 0.2, 5.96, 0, -0.1, 0)]],
    [yellow, [B(5.96, 0.012, 0.22, 0, 0.004, 2.86), B(0.22, 0.012, 5.96, 2.86, 0.004, 0), B(5.96, 0.012, 0.22, 0, 0.004, -2.86), B(0.22, 0.012, 5.96, -2.86, 0.004, 0), ...rail(1.05)]],
    [STEEL, [...rail(0.55), ...[-2.9, -1.45, 0, 1.45, 2.9].flatMap((a) => [T(0.03, 1.05, a, 0.52, -2.93, 'y', 0.03, 6), T(0.03, 1.05, -2.93, 0.52, a, 'y', 0.03, 6)]), B(5.6, 0.18, 0.2, 0, -0.28, 1.5), B(5.6, 0.18, 0.2, 0, -0.28, -1.5)]],
  ]);
  const frame = build(`frame${height}`, () => [[RUST, [[-2.9, -2.9], [2.9, -2.9], [-2.9, 2.9], [2.9, 2.9]].map(([x, z]) => B(0.12, height, 0.12, x, height / 2, z))]]);
  const leaf = (key, w, d, side) => build(`leaf${key}${side}`, () => [[[0x6a7276, { metalness: 0.6, roughness: 0.5 }], [B(w, 0.1, d, 0, -0.05, 0)]], [yellow, [B(0.14, 0.012, d, side * (w / 2 - 0.07), 0.002, 0)]], [DARK, [B(w * 0.7, 0.03, 0.08, 0, 0.005, d * 0.25), B(w * 0.7, 0.03, 0.08, 0, 0.005, -d * 0.25)]]]);
  const pair = (key, w) => [leaf(key, w / 2, w, 1), leaf(key, w / 2, w, -1)].map((m, i) => Object.assign(new THREE.Group(), { name: String(i) }).add(m));
  return { deck, frame, lids: pair('lift', 6), hatch: pair('shaft', 2) };
}
