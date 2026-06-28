import * as THREE from 'three';
import { terrainHeight } from '@shared/terrain.js';

// Builds the renderer, scene, lights, sky and ground. Returns the core handles.
export function createScene(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x9aa7b0); // overcast post-apocalyptic sky
  scene.fog = new THREE.Fog(0x9aa7b0, 60, 280);

  const camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.1, 1000);
  camera.position.set(0, 1.7, 0);

  // Lighting
  const hemi = new THREE.HemisphereLight(0xc4cdd4, 0x404038, 0.9);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff0d8, 0.8);
  sun.position.set(80, 120, 40);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 400;
  const s = 200;
  sun.shadow.camera.left = -s;
  sun.shadow.camera.right = s;
  sun.shadow.camera.top = s;
  sun.shadow.camera.bottom = -s;
  scene.add(sun);

  // Ground is built from the terrain heightfield once the world seed is known
  // (see buildTerrain, called from WorldView with the server seed).

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  return { renderer, scene, camera, sun };
}

// Build a sloped terrain mesh from the heightfield. Vertices are displaced by
// terrainHeight and colored by elevation (dirt low → grass high) so steps read as
// slopes, never vertical cliffs.
export function buildTerrain(scene, seed, center = { x: 110, z: 130 }, size = 620, segs = 248) {
  const geo = new THREE.PlaneGeometry(size, size, segs, segs);
  geo.rotateX(-Math.PI / 2); // lie flat (XZ plane)
  const colors = new Float32Array(geo.attributes.position.count * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: false });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(center.x, 0, center.z);
  mesh.receiveShadow = true;
  mesh.name = 'terrain';
  mesh.userData.center = center;
  mesh.userData.seed = seed;
  scene.add(mesh);
  rebuildTerrain(mesh, null);
  return mesh;
}

// (Re)compute terrain vertex heights + colors, applying any craters.
export function rebuildTerrain(mesh, craters) {
  const { center, seed } = mesh.userData;
  const geo = mesh.geometry;
  const pos = geo.attributes.position;
  const colors = geo.attributes.color.array;
  const low = new THREE.Color(0x6b5a3a); // dirt
  const high = new THREE.Color(0x5f7a44); // grass
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) + center.x;
    const z = pos.getZ(i) + center.z;
    const h = terrainHeight(x, z, seed, craters);
    pos.setY(i, h);
    const t = Math.max(0, Math.min(1, (h + 2.5) / 5));
    c.copy(low).lerp(high, t);
    colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b;
  }
  pos.needsUpdate = true;
  geo.attributes.color.needsUpdate = true;
  geo.computeVertexNormals();
}
