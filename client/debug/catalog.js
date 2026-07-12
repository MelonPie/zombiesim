import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { loadGLTF, loadModel } from '../render/models.js';
import { makeStructure, makeContainer, makeBuilding, makeGrenade } from '../render/assets.js';

// Catalog of every viewable asset, grouped by kind. Each entry knows how to
// build its Object3D using the SAME factories the game uses, so what you see in
// the viewer matches in-game rendering. `build(entry)` returns a Promise of
// { object, gltf } — `gltf` is set only for animated characters (so the viewer
// can enumerate gltf.animations and drive a mixer).

const TARGET_HEIGHT = 1.8; // characters scale to this world height (mirrors character.js)

export const CATALOG = [
  {
    group: 'Characters', kind: 'character',
    items: [
      { id: 'zombie', label: 'Zombie', name: 'zombie' },
      { id: 'player', label: 'Player', name: 'player' },
      { id: 'survivor', label: 'Survivor', name: 'survivor' },
    ],
  },
  {
    group: 'Structures', kind: 'structure',
    items: [
      { id: 'bench', label: 'Workbench', type: 'bench' },
      { id: 'wall', label: 'Wall', type: 'wall' },
      { id: 'gate', label: 'Gate', type: 'gate' },
      { id: 'tower', label: 'Defense Tower', type: 'tower' },
      { id: 'garden', label: 'Garden', type: 'garden' },
      { id: 'torch', label: 'Torch', type: 'torch' },
    ],
  },
  {
    group: 'Containers', kind: 'container',
    items: [
      { id: 'cupboard', label: 'Cupboard', type: 'cupboard' },
      { id: 'fridge', label: 'Fridge', type: 'fridge' },
      { id: 'drawer', label: 'Drawer', type: 'drawer' },
      { id: 'locker', label: 'Locker', type: 'locker' },
      { id: 'crate', label: 'Crate', type: 'crate' },
      { id: 'toolbox', label: 'Toolbox', type: 'toolbox' },
    ],
  },
  {
    group: 'Items', kind: 'model',
    items: [
      { id: 'item_wood', label: 'Wood', name: 'item_wood' },
      { id: 'item_metal', label: 'Metal', name: 'item_metal' },
      { id: 'item_nails', label: 'Nails', name: 'item_nails' },
      { id: 'item_cloth', label: 'Cloth', name: 'item_cloth' },
      { id: 'item_electronics', label: 'Electronics', name: 'item_electronics' },
      { id: 'item_plastic', label: 'Plastic', name: 'item_plastic' },
    ],
  },
  {
    group: 'Weapons', kind: 'model',
    items: [
      { id: 'pistol', label: 'Pistol', name: 'pistol' },
      { id: 'rifle', label: 'Rifle', name: 'rifle' },
      { id: 'grenade', label: 'Grenade', name: 'grenade' },
      { id: 'pickaxe', label: 'Pickaxe', name: 'pickaxe' },
    ],
  },
  {
    group: 'World', kind: 'special',
    items: [
      { id: 'tree', label: 'Tree', special: 'tree' },
      { id: 'building', label: 'Building', special: 'building' },
    ],
  },
];

// Flat id -> { entry, kind } lookup for the scriptable API / deep links.
export const CATALOG_INDEX = (() => {
  const m = new Map();
  for (const g of CATALOG) for (const it of g.items) m.set(it.id, { entry: it, kind: g.kind });
  return m;
})();

// Build the Object3D for a catalog id. Resolves to { object, gltf|null, model|null }.
export async function build(id) {
  const found = CATALOG_INDEX.get(id);
  if (!found) throw new Error(`unknown catalog id: ${id}`);
  const { entry, kind } = found;

  if (kind === 'character') {
    const gltf = await loadGLTF(entry.name);
    const model = cloneSkinned(gltf.scene);
    // mirror character.js: scale to 1.8 m, feet on ground (precise/skinning-aware
    // box), and no facing offset (the rigs already face +Z = game forward).
    model.updateWorldMatrix(true, false);
    const box = new THREE.Box3().setFromObject(model, true);
    const h = box.max.y - box.min.y || 1;
    const s = TARGET_HEIGHT / h;
    model.scale.setScalar(s);
    model.position.y = -box.min.y * s;
    model.rotation.y = 0;
    model.traverse((o) => { if (o.isMesh || o.isSkinnedMesh) { o.castShadow = true; o.receiveShadow = true; } });
    return { object: model, gltf, model };
  }

  if (kind === 'structure') return { object: makeStructure(entry.type), gltf: null, model: null };
  if (kind === 'container') return { object: makeContainer(entry.type), gltf: null, model: null };

  if (kind === 'model') {
    if (entry.name === 'grenade') return { object: makeGrenade(), gltf: null, model: null };
    // static prop/weapon/item: wrap in a group, swap in the cloned scene on load
    const group = new THREE.Group();
    const scene = await loadModel(entry.name);
    const m = scene.clone(true);
    m.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    group.add(m);
    return { object: group, gltf: null, model: null };
  }

  if (kind === 'special' && entry.special === 'tree') {
    const gltf = await loadGLTF('tree');
    const group = new THREE.Group();
    let src = null;
    gltf.scene.traverse((o) => { if (o.isMesh && !src) src = o; });
    if (src) {
      const m = src.clone();
      m.geometry.computeBoundingBox();
      m.position.y = -m.geometry.boundingBox.min.y; // lift so the trunk base sits on the ground
      m.material = src.material;
      m.material.vertexColors = true;
      m.castShadow = true; m.receiveShadow = true;
      group.add(m);
    }
    return { object: group, gltf: null, model: null };
  }

  if (kind === 'special' && entry.special === 'building') {
    const b = {
      id: 'debug', size: { w: 6, d: 5 }, height: 3,
      door: { lx: 0, lz: -2.5 }, pos: { x: 0, z: 0 }, rot: 0,
    };
    const g = makeBuilding(b);
    g.position.set(0, 0, 0); // makeBuilding sets pos to b.pos; keep at origin
    return { object: g, gltf: null, model: null };
  }

  throw new Error(`cannot build catalog id: ${id}`);
}
