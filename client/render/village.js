// What the villages have besides houses and trees: the roof and the bell tower of the church, and the
// fruit trees in the gardens. Drawn in code. Ponds and lakes are voxel water (voxelworld.js).

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const mat = (color, more = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.92, ...more });

// The church is a hall of voxels six metres high. On top of it a pitched roof along its length and,
// over the end with the door, a small tower with a pointed roof.
export function makeSteeple(b) {
  const g = new THREE.Group(), tiles = mat(0x6d3b2e), stone = mat(0xa59b8b), dark = mat(0x2b2724), along = b.size.w > b.size.d ? 'x' : 'z';
  const L = Math.max(b.size.w, b.size.d) + 0.8, W = Math.min(b.size.w, b.size.d) + 1, H = W * 0.48;
  const roof = new THREE.Mesh(new THREE.ExtrudeGeometry(new THREE.Shape([new THREE.Vector2(-W / 2, 0), new THREE.Vector2(W / 2, 0), new THREE.Vector2(0, H)]), { depth: L, bevelEnabled: false }).translate(0, 0, -L / 2), tiles);
  const d = b.vox.doors[0].side, T = 3.4, at = d * (L / 2 - T / 2 - 0.4);
  const tower = new THREE.Mesh(new THREE.BoxGeometry(T, H + 4.5, T).translate(0, (H + 4.5) / 2, at), stone), cap = new THREE.Mesh(new THREE.ConeGeometry(T * 0.8, 5, 4).rotateY(Math.PI / 4).translate(0, H + 7, at), tiles);
  const holes = new THREE.Mesh(mergeGeometries([[0.9, T + 0.04], [T + 0.04, 0.9]].map(([w, k]) => new THREE.BoxGeometry(w, 1.4, k).translate(0, H + 3, at))), dark);
  for (const m of [roof, tower, cap, holes]) { m.castShadow = m.receiveShadow = true; g.add(m); }
  if (along === 'x') g.rotation.y = Math.PI / 2;
  g.position.set(b.pos.x, b.baseY + b.height - 0.02, b.pos.z);
  return g;
}

// An apple tree: a short trunk, a round crown. One geometry with its colours in it (trees.js).
export function fruitTree() {
  const paint = (g, hex) => { const c = new THREE.Color(hex), n = g.attributes.position.count, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) { const k = 0.85 + 0.3 * Math.abs(Math.sin(i * 12.9)); a[i * 3] = c.r * k; a[i * 3 + 1] = c.g * k; a[i * 3 + 2] = c.b * k; } g.setAttribute('color', new THREE.BufferAttribute(a, 3)); g.deleteAttribute('uv'); return g.index ? g.toNonIndexed() : g; };
  const parts = [paint(new THREE.CylinderGeometry(0.16, 0.26, 2.2, 7).translate(0, 1.1, 0), 0x5b4633)];
  for (const [x, y, z, r] of [[0, 3.6, 0, 1.55], [0.95, 3, 0.3, 1.05], [-0.8, 3.1, 0.55, 1.1], [0.05, 3.1, -0.95, 1.1]]) parts.push(paint(new THREE.IcosahedronGeometry(r, 1).translate(x, y, z), 0x5f8a3a));
  for (let i = 0; i < 11; i++) { const a = i * 2.4, h = 2.6 + (i % 4) * 0.5; parts.push(paint(new THREE.IcosahedronGeometry(0.13, 0).translate(Math.cos(a) * 1.5, h, Math.sin(a) * 1.5), 0xb5382c)); }
  const g = mergeGeometries(parts);
  g.computeVertexNormals();
  return { geo: g, mat: mat(0xffffff, { vertexColors: true }) };
}
