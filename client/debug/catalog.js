import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { loadGLTF, loadModel } from '../render/models.js';
import { makeStructure, makeContainer, makeBuilding, makeGrenade, makeDoor } from '../render/assets.js';
import { makeHeldTorch, makeHeldStrawberry, makeHeldMedkit } from '../render/viewmodel.js';
import { modelOverride, modelFor, moveSpeed } from '../render/assetConfig.js';
import { LOOKS, DEFAULT_MODELS } from '@shared/looks.js';
import { NOMINAL_SPEEDS } from '../render/character.js';
import { CROP } from '@shared/constants.js';
import { Animal } from '../render/animal.js';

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
    group: 'Animals', kind: 'animal',
    items: [{ id: 'deer', label: 'Deer', name: 'deer' }, { id: 'rabbit', label: 'Rabbit', name: 'rabbit' }],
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
      { id: 'base', label: 'Base', type: 'base' },
      { id: 'ladder', label: 'Ladder', type: 'ladder' },
      { id: 'lamp', label: 'Ceiling Lamp', type: 'lamp' },
      { id: 'floodlight', label: 'Floodlight', type: 'floodlight' },
      { id: 'generator', label: 'Generator', type: 'generator' },
      { id: 'rainbarrel', label: 'Rain Barrel', type: 'rainbarrel' },
      { id: 'campfire', label: 'Campfire', type: 'campfire' },
      { id: 'compostbin', label: 'Compost Bin', type: 'compostbin' },
      { id: 'scarecrow', label: 'Scarecrow', type: 'scarecrow' },
      { id: 'medcabinet', label: 'Medicine Cabinet', type: 'medcabinet' },
      { id: 'laundry', label: 'Laundry Line', type: 'laundry' },
      { id: 'toolrack', label: 'Tool Rack', type: 'toolrack' },
      { id: 'toolshed', label: 'Tool Shed', type: 'toolshed' },
      { id: 'smokehouse', label: 'Smokehouse', type: 'smokehouse' },
      { id: 'ammocrate', label: 'Ammo Crate', type: 'ammocrate' },
      { id: 'weaponrack', label: 'Weapon Rack', type: 'weaponrack' },
      { id: 'lanterns', label: 'Night Lanterns', type: 'lanterns' },
      { id: 'bell', label: 'Alarm Bell', type: 'bell' },
      { id: 'mirror', label: 'Observation Mirror', type: 'mirror' },
      { id: 'stakedtrench', label: 'Staked Trench', type: 'stakedtrench' },
      { id: 'tanglewire', label: 'Tanglewire Trap', type: 'tanglewire' },
      { id: 'spikewall', label: 'Spike Wall', type: 'spikewall' },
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
      { id: 'item_food', label: 'Food', name: 'item_food' },
      { id: 'flashlight', label: 'Flashlight', name: 'flashlight' },
    ],
  },
  {
    // 'weapon' entries get the first-person actions panel (idle/shoot/reload/
    // melee/equip) — every id here must have a PLACEMENTS entry in viewmodel.js
    group: 'Weapons', kind: 'weapon',
    items: [
      { id: 'pistol', label: 'Pistol', name: 'pistol' },
      { id: 'rifle', label: 'Rifle', name: 'rifle' },
      { id: 'bat', label: 'Baseball Bat', name: 'bat' },
      { id: 'knife', label: 'Combat Knife', name: 'knife' },
      { id: 'grenade', label: 'Grenade', name: 'grenade' },
      { id: 'crossbow', label: 'Crossbow', name: 'crossbow' },
      { id: 'knuckles', label: 'Knuckles', name: 'knuckles' },
      { id: 'rpg', label: 'RPG Launcher', name: 'rpg' },
      { id: 'pickaxe', label: 'Pickaxe', name: 'pickaxe' },
      // the id 'torch' is already taken by the world structure, hence the separate
      // ids + weapon keys; these follow their element's model and are not swapped here
      { id: 'torch_held', label: 'Torch (held)', weapon: 'torch', procedural: true, build: makeHeldTorch },
      { id: 'strawberry_held', label: 'Strawberry (held)', weapon: 'strawberry', procedural: true, build: makeHeldStrawberry },
      { id: 'medkit_held', label: 'Medkit (held)', weapon: 'medkit', procedural: true, build: makeHeldMedkit },
    ],
  },
  {
    group: 'World', kind: 'special',
    items: [
      { id: 'tree', label: 'Tree', special: 'tree' },
      { id: 'door', label: 'Door', special: 'door' },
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

// Can this element's model be swapped via the asset config? (The World group is
// excluded: trees render instanced, buildings are procedural composites; so is
// the held torch, which the viewmodel builds from primitives.)
export function isSwappable(id) {
  const found = CATALOG_INDEX.get(id);
  return !!found && found.kind !== 'special' && !found.entry.procedural;
}

// The viewmodel.js PLACEMENTS key for a weapon entry (usually its catalog id).
export function weaponKey(id) {
  const found = CATALOG_INDEX.get(id);
  if (!found || found.kind !== 'weapon') return null;
  return found.entry.weapon || found.entry.id;
}

// ---- which GLBs belong to which element ----
// An element's models are named after it: `<key>.glb` plus any number of
// variants `<key>_something.glb` / `<key>-something.glb`. So dropping
// survivor_medic.glb into client/public/models automatically offers it on the
// Survivor element and nowhere else. The key is the element's stock model name,
// falling back to the entry's own name/type/id for procedural elements (so
// `wall_stone.glb` would show up on Wall even though Wall ships no GLB).
export function modelKey(id) {
  const found = CATALOG_INDEX.get(id);
  if (!found) return null;
  const { entry } = found;
  return id === 'bench' ? 'workbench' : entry.name || entry.type || entry.id;
}

// The subset of `available` GLB names that belong to this element, in the order
// the server listed them (alphabetical), stock model first.
export function modelsFor(id, available) {
  const key = modelKey(id);
  if (!key) return [];
  // an element may also borrow looks named after another (the player wears the
  // survivors' models)
  const mine = available.filter((n) => n === key || n.startsWith(`${key}_`) || n.startsWith(`${key}-`) || LOOKS[id]?.includes(n));
  return mine.sort((a, b) => (a === key ? -1 : b === key ? 1 : a.localeCompare(b)));
}

// Which action rows get a "Move speed" slider, and the config state each one
// writes. Mirrors the server's MOVE_TARGETS (server/assetConfig.js): zombie
// walk=wander / run=chase; survivor walk=wander/patrol / run=commanded moves;
// player walk=normal movement / run=sprint (Shift).
export const MOVE_TARGET_STATES = {
  zombie: { walk: 'walk', run: 'run', crawl: 'crawl' },
  survivor: { walk: 'walk', run: 'run' },
  player: { walk: 'walk', run: 'run' },
};

// Effective movement speed (m/s) for the treadmill floor: the /debug-configured
// override (applied live by the server) or the constant default. This is the
// speed the game calibrates the clip against too (see nominalSpeed) — in game
// it scales playback around it as the entity speeds up or slows down.
export function gameSpeedFor(id, state) {
  const cfgState = MOVE_TARGET_STATES[id]?.[state];
  return (cfgState && moveSpeed(id, cfgState)) ?? NOMINAL_SPEEDS[id]?.[state] ?? 0;
}

// The default (constant) speed a Move-speed slider resets to.
export function defaultMoveSpeed(id, state) {
  return NOMINAL_SPEEDS[id]?.[state] ?? 0;
}

// The GLB an element renders with when no override is set, or null when its
// default look is purely procedural (wall, fridge, ...).
export function defaultModelFor(id) {
  const found = CATALOG_INDEX.get(id);
  if (!found) return null;
  const { entry, kind } = found;
  if (LOOKS[id]) return LOOKS[id][0]; // previewed; in game each individual gets its own
  if (DEFAULT_MODELS[id]) return DEFAULT_MODELS[id];
  if (kind === 'character' || kind === 'model' || kind === 'weapon') {
    return entry.procedural || entry.name === 'grenade' ? null : entry.name;
  }
  return null;
}

// Build the Object3D for a catalog id. Resolves to { object, gltf|null, model|null }.
export async function build(id) {
  const found = CATALOG_INDEX.get(id);
  if (!found) throw new Error(`unknown catalog id: ${id}`);
  const { entry, kind } = found;

  if (kind === 'character') {
    const gltf = await loadGLTF(modelOverride(entry.id) || defaultModelFor(entry.id));
    const model = cloneSkinned(gltf.scene);
    // mirror character.js: scale to 1.8 m, feet on ground (precise/skinning-aware
    // box), and no facing offset (the rigs already face +Z = game forward).
    // The skeleton MUST be refreshed first: a fresh SkeletonUtils clone has
    // uninitialized boneMatrices, and the precise (CPU-skinned) box collapses to
    // garbage without it — the "zombie floats / wrong scale" viewer bug.
    model.updateMatrixWorld(true);
    model.traverse((o) => { if (o.isSkinnedMesh) o.skeleton.update(); });
    const box = new THREE.Box3().setFromObject(model, true);
    const h = box.max.y - box.min.y || 1;
    const s = TARGET_HEIGHT / h;
    model.scale.setScalar(s);
    model.position.y = -box.min.y * s;
    model.rotation.y = 0;
    model.traverse((o) => { if (o.isMesh || o.isSkinnedMesh) { o.castShadow = true; o.receiveShadow = true; } });
    return { object: model, gltf, model };
  }

  // made in code, or the GLB it was given: it goes through what it does, a few seconds each
  if (kind === 'animal') {
    const animal = new Animal(entry.id, 'a1'), DOES = [['graze', 0], ['walk', 1.2], ['run', 7], ['stand', 0]];
    let t = 0;
    animal.group.userData.tick = (dt) => { t += dt; const [state, speed] = DOES[Math.floor(t / 3.5) % DOES.length]; animal.update(dt, speed, state); };
    return { object: animal.group, gltf: null, model: null };
  }

  // first-person weapons: same GLB the viewmodel holds. `gltf`/`model` are only
  // returned when the file ships clips — that's exactly the condition the viewer
  // uses to build a mixer, so clip-less weapons keep the static-model path (and
  // preview the procedural recoil/swing instead).
  if (kind === 'weapon') {
    if (entry.procedural) return { object: entry.build(), gltf: null, model: null };
    const override = modelFor(entry.id);
    if (override === 'grenade') return { object: makeGrenade(), gltf: null, model: null };
    const gltf = await loadGLTF(override || entry.name);
    const animated = (gltf.animations || []).length > 0;
    const m = animated ? cloneSkinned(gltf.scene) : gltf.scene.clone(true);
    m.traverse((o) => { if (o.isMesh || o.isSkinnedMesh) { o.castShadow = true; o.receiveShadow = true; } });
    const group = new THREE.Group();
    group.add(m);
    return { object: group, gltf: animated ? gltf : null, model: animated ? m : null };
  }

  // the garden is previewed with a ripe crop — its bare-soil stage shows nothing
  if (kind === 'structure') {
    const s = entry.type === 'garden' ? { crop: CROP.STAGES - 1 } : null;
    return { object: makeStructure(entry.type, s), gltf: null, model: null };
  }
  if (kind === 'container') return { object: makeContainer(entry.type), gltf: null, model: null };

  if (kind === 'model') {
    const override = modelOverride(entry.id);
    // static prop/weapon/item: wrap in a group, swap in the cloned scene on load
    const group = new THREE.Group();
    const scene = await loadModel(override || defaultModelFor(entry.id) || entry.name);
    const m = scene.clone(true);
    m.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    group.add(m);
    return { object: group, gltf: null, model: null };
  }

  if (kind === 'special' && entry.special === 'tree') {
    const gltf = await loadGLTF(modelFor('tree') || 'tree');
    const group = new THREE.Group();
    let src = null;
    gltf.scene.traverse((o) => { if (o.isMesh && !src) src = o; });
    if (src) {
      const m = src.clone();
      m.geometry.computeBoundingBox();
      m.position.y = -m.geometry.boundingBox.min.y; // lift so the trunk base sits on the ground
      m.material = src.material;
      m.material.vertexColors = !!m.geometry.attributes.color;
      m.castShadow = true; m.receiveShadow = true;
      group.add(m);
    }
    return { object: group, gltf: null, model: null };
  }

  if (kind === 'special' && entry.special === 'door') return { object: makeDoor(), gltf: null, model: null };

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
