#!/usr/bin/env node
// Import realistic character rigs (Mixamo / Fab exports) into the game's model
// library.
//
//   node scripts/import-characters.mjs [name…] [--force] [--keep-temp]
//
// Marketplace low-poly characters read as fantasy — knights, mages, skeletons —
// which is wrong for a post-apocalyptic game, so the characters come from FBX
// exports you download rather than from the Poly Pizza search in
// scripts/fetch-models.mjs. See source/characters/README.md for the exact export
// settings.
//
// Layout (source/ is gitignored, so the raw FBX stays out of the repo):
//
//   source/characters/
//     _animations/idle.fbx walk.fbx run.fbx attack.fbx crawl.fbx   # shared
//     zombie_hazmat.fbx  player_soldier.fbx  survivor_medic.fbx    # T-pose
//
//   …or per character, when one shared animation set doesn't suit a rig:
//
//   source/characters/zombie_hazmat/
//     character.fbx  idle.fbx  walk.fbx  …
//
// Mixamo names every exported clip "mixamo.com", so the clip is renamed after
// the FILE it came from — that rename is what makes CLIP_CANDIDATES in
// client/render/character.js resolve idle/walk/run/attack. Channels are rebound
// to the target rig by node name; Mixamo rigs share `mixamorig:*` bone names, so
// one animation set drives every character.

import { readFile, writeFile, readdir, mkdir, rm, stat } from 'fs/promises';
import { existsSync } from 'fs';
import { join, dirname, basename, extname } from 'path';
import { fileURLToPath } from 'url';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune, dedup, textureCompress, resample, copyToDocument, simplify, weld } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

const exec = promisify(execFile);
const __dirname = dirname(fileURLToPath(import.meta.url));
const SRC = join(__dirname, '../source/characters');
const MODELS = join(__dirname, '../client/public/models');
const CREDITS = join(MODELS, 'credits.json');
const TMP = join(__dirname, '../.import-tmp');
const FBX2GLTF = join(__dirname, '../node_modules/fbx2gltf/bin/Linux/FBX2glTF');

// EVERY animation file in a clip directory is imported — a downloaded animation
// you can't select is a wasted download, and which shamble reads best is a
// judgement call made in /debug against the moving floor, not here. The names
// below are the only ones the game resolves BY ITSELF (they match
// CLIP_CANDIDATES in client/render/character.js); anything else lands under its
// own file name and is picked per state from the /debug Animation panel.
const CLIP_NAMES = {
  idle: 'Idle', walk: 'Walk', run: 'Run', attack: 'Punch', crawl: 'Crawl',
  death: 'Death',
};

// Clip name for any other animation file: `neck-bite.fbx` -> `NeckBite`. Kept
// distinct from the CLIP_CANDIDATES vocabulary so an extra can never silently
// outrank the canonical clip for a state.
function clipNameFor(key) {
  return CLIP_NAMES[key]
    || key.split(/[^a-z0-9]+/i).filter(Boolean)
      .map((w) => w[0].toUpperCase() + w.slice(1)).join('');
}
const ELEMENTS = ['zombie', 'player', 'survivor'];
// Budget for mesh + textures, NOT the whole file: animation clips are counted
// separately (see animationBytes). Alternatives aren't preloaded — preload.js
// skips anything in credits.json — so they can be heavier than the stock
// models, which every player downloads.
const MAX_BYTES = 2.5 * 1024 * 1024;
const MAX_TEXTURE = 512;
// The world can hold ~90 zombies at once and each is a separate skinned draw, so
// a scanned character at 50k triangles costs 4.5M triangles a frame. Simplify
// anything well above the stock rigs (~2k tris). This is a BUILD-time decimation
// — plain glTF comes out, so no runtime decoder is needed, unlike meshopt
// compression, which client/render/models.js has no decoder wired in for.
const MAX_TRIS = 12000;

const args = process.argv.slice(2);
const FORCE = args.includes('--force');
const KEEP_TEMP = args.includes('--keep-temp');
const only = args.filter((a) => !a.startsWith('--'));

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const kb = (n) => `${(n / 1024).toFixed(0)}KB`;

// ---- FBX -> glTF ------------------------------------------------------------

async function toDocument(file) {
  if (/\.(glb|gltf)$/i.test(file)) return io.read(file);
  const out = join(TMP, basename(file, extname(file)));
  // --binary keeps it one file; --keep-attribute trims what the game never reads
  await exec(FBX2GLTF, ['--binary', '--input', file, '--output', out], { maxBuffer: 32 * 1024 * 1024 });
  return io.read(`${out}.glb`);
}

// ---- animation transplant ---------------------------------------------------

// The bones that actually deform the mesh: the skin's joints, plus their
// ancestors so a root-motion channel on the skeleton root still lands. Built
// once from the ORIGINAL rig and reused for every transplant — looking bones up
// by scanning listNodes() breaks after the first copy, because the copied
// skeletons share their names and a last-one-wins map then points at an orphan.
function rigBones(doc) {
  const byName = new Map();
  const add = (node) => {
    const nm = node?.getName();
    if (!nm || byName.has(nm)) return;
    byName.set(nm, node);
    add(node.getParentNode?.());
  };
  for (const skin of doc.getRoot().listSkins()) {
    add(skin.getSkeleton());
    for (const j of skin.listJoints()) add(j);
  }
  // no skin (unrigged prop): fall back to every node
  if (!byName.size) for (const n of doc.getRoot().listNodes()) if (n.getName()) byName.set(n.getName(), n);
  return byName;
}

// Copy one animation from `src` into `dst`, renaming it and rebinding every
// channel onto dst's real bone of the same name. Returns the channel count kept.
function transplantAnimation(dst, src, name, bones) {
  const anim = src.getRoot().listAnimations()
    // Mixamo exports one real clip plus an empty "Take 001"
    .filter((a) => a.listChannels().length > 0)
    .sort((a, b) => b.listChannels().length - a.listChannels().length)[0];
  if (!anim) return 0;

  const map = copyToDocument(dst, src, [anim]);
  const copied = map.get(anim);
  copied.setName(name);

  let kept = 0;
  for (const ch of copied.listChannels()) {
    const target = ch.getTargetNode();
    const match = target && bones.get(target.getName());
    if (match) {
      ch.setTargetNode(match);
      kept++;
    } else {
      // a bone this rig doesn't have — drop the channel rather than leave it
      // pointing at a node that's about to be disposed
      ch.dispose();
    }
  }

  // copyToDocument brings the source's whole scene graph along: its skeleton,
  // skin and mesh. Once the channels point at the target rig those are dead
  // weight, and leaving them in means the next transplant sees duplicate bone
  // names (the rig grew to 385 bones over five clips) and binds to the wrong
  // copy — which showed up as a character stuck in its T-pose.
  for (const [source, target] of map) {
    if (source === anim) continue;
    const type = source.propertyType;
    if (type === 'Node' || type === 'Skin' || type === 'Mesh' || type === 'Scene') target.dispose();
  }
  return kept;
}

// ---- geometry budget --------------------------------------------------------

function triangleCount(doc) {
  let tris = 0;
  for (const m of doc.getRoot().listMeshes()) {
    for (const p of m.listPrimitives()) {
      const n = p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount();
      tris += n / 3;
    }
  }
  return Math.round(tris);
}

// Decimate a heavy scanned character down to something a horde can afford.
// `weld` first: simplification needs shared vertices to collapse across, and an
// FBX export is usually fully split.
async function simplifyGeometry(doc, notes) {
  const before = triangleCount(doc);
  if (before <= MAX_TRIS) return before;
  await MeshoptSimplifier.ready;
  await doc.transform(
    weld(),
    simplify({ simplifier: MeshoptSimplifier, ratio: MAX_TRIS / before, error: 0.002, lockBorder: true }),
  );
  const after = triangleCount(doc);
  notes.push(`tris ${(before / 1000).toFixed(0)}k->${(after / 1000).toFixed(1)}k`);
  return after;
}

// ---- size budget ------------------------------------------------------------

// Textures a MeshStandardMaterial can do without at this art level. models.js
// already discards everything but `map` when it converts unlit materials.
const OPTIONAL_SLOTS = ['normalTexture', 'occlusionTexture', 'metallicRoughnessTexture', 'emissiveTexture'];

// Scanned/PBR characters arrive with a metallic-roughness map — and FBX exporters
// routinely feed a *glossiness* map into that slot. A metallic surface needs an
// environment map to read correctly, and this scene has none, so the character
// renders near-black. The game's own toLit() (client/render/models.js) forces
// metalness 0 for the same reason, but only for unlit source materials, so do it
// here for the lit ones. Ambient occlusion goes too: it also wants IBL.
function makeMatteLit(doc) {
  let fixed = 0;
  for (const mat of doc.getRoot().listMaterials()) {
    if (mat.getMetallicRoughnessTexture()) { mat.setMetallicRoughnessTexture(null); fixed++; }
    if (mat.getOcclusionTexture()) { mat.setOcclusionTexture(null); fixed++; }
    if (mat.getMetallicFactor() !== 0) { mat.setMetallicFactor(0); fixed++; }
    mat.setRoughnessFactor(0.9);
    // FBX often bakes a grey tint into the factor; let the texture speak
    const c = mat.getBaseColorFactor();
    if (c[0] < 1 && c[0] === c[1] && c[1] === c[2] && mat.getBaseColorTexture()) {
      mat.setBaseColorFactor([1, 1, 1, c[3]]);
      fixed++;
    }
  }
  return fixed;
}

function dropOptionalTextures(doc) {
  let dropped = 0;
  for (const mat of doc.getRoot().listMaterials()) {
    for (const slot of OPTIONAL_SLOTS) {
      const setter = `set${slot[0].toUpperCase()}${slot.slice(1)}`;
      const getter = `get${slot[0].toUpperCase()}${slot.slice(1)}`;
      if (typeof mat[getter] !== 'function' || !mat[getter]()) continue;
      mat[setter](null);
      dropped++;
    }
  }
  // now-unreferenced textures go on the next prune
  return dropped;
}

// Bytes the animation clips occupy — every accessor reached only through a
// sampler. The budget below is measured NET of this: each extra clip costs
// ~70KB and no amount of texture squeezing buys it back, so counting animation
// against the texture budget would make "the user picked 24 clips" come out as
// "shrink the textures to 256px", which degrades the model to fix the wrong
// thing. Clip count is a deliberate choice; texture bloat is an accident.
function animationBytes(doc) {
  const seen = new Set();
  let bytes = 0;
  for (const anim of doc.getRoot().listAnimations()) {
    for (const s of anim.listSamplers()) {
      for (const acc of [s.getInput(), s.getOutput()]) {
        if (!acc || seen.has(acc)) continue;
        seen.add(acc);
        bytes += acc.getArray().byteLength;
      }
    }
  }
  return bytes;
}

// Try progressively harder until the file fits, reporting what it cost.
async function fitToBudget(doc, name, notes) {
  const steps = [
    { label: `textures<=${MAX_TEXTURE}`, run: async () => {
      await doc.transform(textureCompress({
        encoder: sharp, resize: [MAX_TEXTURE, MAX_TEXTURE], resizeFilter: 'lanczos3',
      }));
    } },
    { label: 'jpeg', run: async () => {
      await doc.transform(textureCompress({ encoder: sharp, targetFormat: 'jpeg', quality: 82 }));
    } },
    { label: 'baseColor only', run: async () => {
      const n = dropOptionalTextures(doc);
      await doc.transform(prune({ keepAttributes: false, keepLeaves: false }));
      if (!n) return false; // nothing to drop; don't claim credit for it
    } },
    { label: 'textures<=256', run: async () => {
      await doc.transform(textureCompress({ encoder: sharp, resize: [256, 256], resizeFilter: 'lanczos3' }));
    } },
  ];

  let data = Buffer.from(await io.writeBinary(doc));
  let anim = animationBytes(doc);
  for (const step of steps) {
    if (data.length - anim <= MAX_BYTES) return data;
    const applied = await step.run();
    if (applied !== false) notes.push(step.label);
    data = Buffer.from(await io.writeBinary(doc));
    anim = animationBytes(doc);
  }
  if (data.length - anim > MAX_BYTES) {
    console.log(`  x ${name}: ${kb(data.length - anim)} of mesh+textures > ${kb(MAX_BYTES)} cap even after ${notes.join(', ')}`);
    return null;
  }
  return data;
}

// ---- per-character work -----------------------------------------------------

async function readClipDir(dir) {
  const clips = {};
  if (!existsSync(dir)) return clips;
  for (const f of await readdir(dir)) {
    if (!/\.(fbx|glb|gltf)$/i.test(f)) continue;
    clips[basename(f, extname(f)).toLowerCase()] = join(dir, f);
  }
  return clips;
}

// Either `<name>.fbx` beside a shared _animations/ dir, or `<name>/` holding its
// own character.fbx + clip files.
//
// Animation sets cascade, narrowest first: a character's own folder beats
// `_animations_<element>/` beats `_animations/`. The per-element tier exists
// because a zombie should not walk like a human — one `_animations_zombie/`
// shamble set covers every zombie without copying the files into each one.
async function collectSources() {
  if (!existsSync(SRC)) return { chars: [], shared: {}, perElement: {} };
  const entries = await readdir(SRC, { withFileTypes: true });

  const shared = await readClipDir(join(SRC, '_animations'));
  const perElement = {};
  for (const el of ELEMENTS) {
    const clips = await readClipDir(join(SRC, `_animations_${el}`));
    if (Object.keys(clips).length) perElement[el] = clips;
  }

  const chars = [];
  for (const e of entries) {
    if (e.name.startsWith('_') || e.name.startsWith('.')) continue;
    if (e.isDirectory()) {
      const files = await readdir(join(SRC, e.name));
      const charFile = files.find((f) => /^character\.(fbx|glb|gltf)$/i.test(f));
      if (!charFile) continue;
      const clips = {};
      for (const f of files) {
        if (f === charFile || !/\.(fbx|glb|gltf)$/i.test(f)) continue;
        clips[basename(f, extname(f)).toLowerCase()] = join(SRC, e.name, f);
      }
      chars.push({ name: e.name, file: join(SRC, e.name, charFile), clips });
    } else if (/\.(fbx|glb|gltf)$/i.test(e.name)) {
      chars.push({ name: basename(e.name, extname(e.name)), file: join(SRC, e.name), clips: {} });
    }
  }
  return { chars, shared, perElement };
}

async function importCharacter({ name, file, clips }, shared, perElement, credits) {
  const element = ELEMENTS.find((el) => name === el || name.startsWith(`${el}_`));
  if (!element) {
    console.log(`  x ${name}: filename must start with zombie_, player_ or survivor_`);
    return null;
  }
  const outFile = join(MODELS, `${name}.glb`);
  if (!FORCE && existsSync(outFile)) {
    console.log(`  = ${name}.glb (exists)`);
    return null;
  }

  const doc = await toDocument(file);
  // narrowest wins: the character's own files, then its element's set, then shared
  const sourceClips = { ...shared, ...(perElement[element] || {}), ...clips };
  const notes = [];

  // drop whatever animation rode along with the T-pose export
  for (const a of doc.getRoot().listAnimations()) {
    for (const c of a.listChannels()) c.dispose();
    for (const s of a.listSamplers()) s.dispose();
    a.dispose();
  }

  const bones = rigBones(doc); // from the original rig, before any copy lands
  const taken = new Set();
  for (const [key, clipFile] of Object.entries(sourceClips)) {
    let clipName = clipNameFor(key);
    // two files resolving to the same clip name would make one unreachable by
    // name — both AnimationClip.findByName and the /debug dropdown key off it
    for (let i = 2; taken.has(clipName); i++) clipName = `${clipNameFor(key)}${i}`;
    taken.add(clipName);
    const src = await toDocument(clipFile);
    const kept = transplantAnimation(doc, src, clipName, bones);
    if (kept) notes.push(`${clipName}(${kept})`);
    else console.log(`    ! ${name}: no channels matched for ${key}`);
  }

  // copyToDocument brings each source's Buffer with it; a GLB may only have one,
  // so move every accessor onto the first and drop the rest
  const buffers = doc.getRoot().listBuffers();
  if (buffers.length > 1) {
    const main = buffers[0];
    for (const acc of doc.getRoot().listAccessors()) acc.setBuffer(main);
    for (const b of buffers.slice(1)) b.dispose();
  }

  await doc.transform(
    resample(),
    prune({ keepAttributes: false, keepLeaves: false }),
    dedup(),
  );
  // No scaling: Character._init() normalises every rig to 1.8m at runtime.

  const names = doc.getRoot().listAnimations().map((a) => a.getName());
  const has = (list) => list.some((w) => names.includes(w));
  if (!has(['Idle']) || !has(['Walk'])) {
    console.log(`  x ${name}: missing idle/walk after import (${names.join(', ') || 'no clips'})`);
    return null;
  }

  if (makeMatteLit(doc)) notes.push('matte');
  const tris = await simplifyGeometry(doc, notes);

  // Fit the budget in escalating steps rather than just failing. Scanned/PBR
  // characters ship 4K normal + AO/roughness maps that dominate the file while
  // adding little at this art level — the game lights characters simply and
  // draws them small — so those go before the base colour is degraded.
  const data = await fitToBudget(doc, name, notes);
  if (!data) return null;

  await writeFile(outFile, data);
  const anim = animationBytes(doc);
  console.log(`  + ${name}.glb  ${kb(data.length)} (${kb(data.length - anim)} mesh+tex, ${kb(anim)} in ${names.length} clips)  ${(tris/1000).toFixed(1)}k tris`);
  console.log(`      clips: ${names.join(', ')}`);
  console.log(`      ${notes.join(' ')}`);

  const src = await stat(file);
  credits.push({
    element,
    file: `${name}.glb`,
    title: name.replace(/^[a-z]+_/, '').replace(/(^|_)(\w)/g, (_, a, b) => (a ? ' ' : '') + b.toUpperCase()),
    creator: 'Mixamo (Adobe)',
    creatorUrl: 'https://www.mixamo.com',
    licence: 'Mixamo Terms',
    source: 'https://www.mixamo.com',
    attribution: `Character rig from Mixamo (Adobe), royalty-free under the Mixamo terms of use.`,
    bytes: data.length,
    imported: { from: basename(file), sourceBytes: src.size },
  });
  return outFile;
}

// ---- main -------------------------------------------------------------------

if (!existsSync(FBX2GLTF)) {
  console.error(`FBX2glTF binary not found at ${FBX2GLTF} — run: npm i -D fbx2gltf`);
  process.exit(1);
}
await mkdir(TMP, { recursive: true });
await mkdir(MODELS, { recursive: true });

const { chars, shared, perElement } = await collectSources();
const sharedList = Object.keys(shared);
console.log(`source/characters: ${chars.length} character file(s), shared clips: ${sharedList.join(', ') || 'none'}`);
if (!chars.length) {
  console.log('\nNothing to import. See source/characters/README.md for the export recipe.');
  process.exit(0);
}

const credits = existsSync(CREDITS) ? JSON.parse(await readFile(CREDITS, 'utf8')) : [];
const todo = only.length ? chars.filter((c) => only.includes(c.name)) : chars;
let n = 0;
for (const c of todo) {
  if (FORCE) {
    for (let i = credits.length - 1; i >= 0; i--) if (credits[i].file === `${c.name}.glb`) credits.splice(i, 1);
  }
  try {
    if (await importCharacter(c, shared, perElement, credits)) n++;
  } catch (e) {
    console.log(`  x ${c.name}: ${e.message}`);
  }
}

credits.sort((a, b) => a.element.localeCompare(b.element) || a.file.localeCompare(b.file));
await writeFile(CREDITS, JSON.stringify(credits, null, 2));
if (!KEEP_TEMP) await rm(TMP, { recursive: true, force: true });
console.log(`\nimported ${n} character(s); credits.json now lists ${credits.length} models`);
console.log('run `node scripts/credits.mjs` to refresh CREDITS.md');
