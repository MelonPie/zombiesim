#!/usr/bin/env node
// Build the game's GLBs from raw Meshy downloads.
//
//   node scripts/import-meshy.mjs [name…]      # default: everything in the manifest
//   node scripts/credits.mjs                   # then refresh CREDITS.md
//
//   source/meshy/<name>.glb                    # props and weapons, as downloaded
//   source/meshy/characters/<name>.glb         # rigged characters
//   source/meshy/characters/clips/<Clip>.glb   # human clips on the Meshy rig
//
// source/ is gitignored. See scripts/meshy.manifest.mjs for what each model
// becomes, scripts/lib/bake.mjs for how a 2M-triangle prop turns into a 3k one
// and scripts/lib/retarget.mjs for how the zombies get their Mixamo clips.
//
// Containers come out as one GLB with moving parts: every node carrying
// `extras.open = { kind, axis, amount }` is a door, lid or drawer whose origin
// sits on its hinge. Nodes named `inside*` are the plain interior, which the
// client keeps hidden until the container is opened.

import { readFile, writeFile } from 'fs/promises';
import { existsSync } from 'fs';
import { cpus } from 'os';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { spawn } from 'child_process';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune, dedup, quantize, resample } from '@gltf-transform/functions';
import * as THREE from 'three';
import sharp from 'sharp';
import { bakeProp, loadLowPoly, liftPixels } from './lib/bake.mjs';
import { retargetClip } from './lib/retarget.mjs';
import { PROPS, CHARACTERS } from './meshy.manifest.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = join(HERE, '../source/meshy');
const MODELS = join(HERE, '../client/public/models');
const CREDITS = join(MODELS, 'credits.json');
const ZOMBIE_CLIP_RIG = join(MODELS, 'zombie_romero.glb'); // holds every imported Mixamo zombie clip
const PROP_TEXTURE = 1024, CHARACTER_TEXTURE = 1024;

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);

// ---- triangle soup helpers ---------------------------------------------------
// A soup is a flat list of corners: [x, y, z, nx, ny, nz, u, v], three per triangle.

function toSoup(m, transform, normalTransform) {
  const out = [], p = new THREE.Vector3(), n = new THREE.Vector3();
  for (const i of m.index) {
    p.fromArray(m.pos, i * 3).applyMatrix4(transform);
    n.fromArray(m.normal, i * 3).applyMatrix4(normalTransform).normalize();
    out.push([p.x, p.y, p.z, n.x, n.y, n.z, m.uv[i * 2], m.uv[i * 2 + 1]]);
  }
  return out;
}

// Split a soup by a plane. Returns { front, back }: axis value > at / <= at.
function clip(soup, axis, at) {
  const front = [], back = [];
  const emit = (dst, poly) => { for (let i = 1; i + 1 < poly.length; i++) dst.push(poly[0], poly[i], poly[i + 1]); };
  for (let t = 0; t < soup.length; t += 3) {
    const f = [], b = [];
    for (let k = 0; k < 3; k++) {
      const p = soup[t + k], q = soup[t + ((k + 1) % 3)], dp = p[axis] - at, dq = q[axis] - at;
      (dp > 0 ? f : b).push(p);
      if ((dp > 0) !== (dq > 0)) {
        const s = dp / (dp - dq), x = p.map((v, i) => v + (q[i] - v) * s);
        f.push(x); b.push(x);
      }
    }
    if (f.length > 2) emit(front, f);
    if (b.length > 2) emit(back, b);
  }
  return { front, back };
}

// Cut a set of half-spaces out of a soup: { inside, outside }.
function carve(soup, planes) {
  let inside = soup;
  const outside = [];
  for (const [axis, at, sign] of planes) {
    const r = clip(inside, axis, at);
    inside = sign > 0 ? r.front : r.back;
    outside.push(...(sign > 0 ? r.back : r.front));
  }
  return { inside, outside };
}

const UV0 = [0, 0];
function quad(out, a, b, c, d) { // counter-clockwise seen from the visible side
  const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a)).normalize();
  for (const p of [a, b, c, a, c, d]) out.push([p.x, p.y, p.z, n.x, n.y, n.z, ...UV0]);
}
const V = (x, y, z) => new THREE.Vector3(x, y, z);

// Axis-aligned box faces; `inward` turns it into a room you look into.
// `skip` leaves out faces: 'x-' 'x+' 'y-' 'y+' 'z-' 'z+'.
function box(out, [x0, y0, z0, x1, y1, z1], { inward = false, skip = [] } = {}) {
  const faces = {
    'x-': [V(x0, y0, z0), V(x0, y0, z1), V(x0, y1, z1), V(x0, y1, z0)],
    'x+': [V(x1, y0, z1), V(x1, y0, z0), V(x1, y1, z0), V(x1, y1, z1)],
    'y-': [V(x0, y0, z0), V(x1, y0, z0), V(x1, y0, z1), V(x0, y0, z1)],
    'y+': [V(x0, y1, z1), V(x1, y1, z1), V(x1, y1, z0), V(x0, y1, z0)],
    'z-': [V(x1, y0, z0), V(x0, y0, z0), V(x0, y1, z0), V(x1, y1, z0)],
    'z+': [V(x0, y0, z1), V(x1, y0, z1), V(x1, y1, z1), V(x0, y1, z1)],
  };
  for (const [k, f] of Object.entries(faces)) if (!skip.includes(k)) quad(out, ...(inward ? [...f].reverse() : f));
}

// Flat plate closing the hole a plane cut leaves: the convex outline of every
// point on the cut, with an optional rectangular hole for the cavity.
function plate(out, soup, axis, at, sign, hole = null) {
  const [a, b] = axis === 1 ? [0, 2] : [0, 1]; // in-plane axes
  const pts = [];
  for (const c of soup) if (Math.abs(c[axis] - at) < 1e-6) pts.push([c[a], c[b]]);
  pts.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const cross = (o, p, q) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
  const half = (list) => {
    const h = [];
    for (const p of list) {
      while (h.length > 1 && cross(h[h.length - 2], h[h.length - 1], p) <= 1e-9) h.pop();
      h.push(p);
    }
    return h.slice(0, -1);
  };
  const hull = [...half(pts), ...half([...pts].reverse())].map((p) => new THREE.Vector2(...p));
  const holes = hole ? [[[hole[0], hole[1]], [hole[0], hole[3]], [hole[2], hole[3]], [hole[2], hole[1]]].map((p) => new THREE.Vector2(...p))] : [];
  const all = [hull, ...holes].flat();
  const n = [0, 0, 0]; n[axis] = sign;
  for (const tri of THREE.ShapeUtils.triangulateShape(hull, holes)) {
    const c = tri.map((i) => { const p = [0, 0, 0]; p[axis] = at; p[a] = all[i].x; p[b] = all[i].y; return p; });
    const e = V(...c[1]).sub(V(...c[0])).cross(V(...c[2]).sub(V(...c[0])));
    if (e.getComponent(axis) * sign < 0) c.reverse();
    for (const p of c) out.push([...p, ...n, ...UV0]);
  }
}

// ---- glTF writing --------------------------------------------------------------

function indexSoup(soup) {
  const seen = new Map(), pos = [], nor = [], uv = [], index = [];
  for (const c of soup) {
    const k = c.map((v) => Math.round(v * 1e4)).join();
    let id = seen.get(k);
    if (id === undefined) {
      id = pos.length / 3; seen.set(k, id);
      pos.push(c[0], c[1], c[2]); nor.push(c[3], c[4], c[5]); uv.push(c[6], c[7]);
    }
    index.push(id);
  }
  return { pos: new Float32Array(pos), nor: new Float32Array(nor), uv: new Float32Array(uv), index: new Uint16Array(index) };
}

function builder(jpeg, doubleSided = false) {
  const doc = new Document(), buf = doc.createBuffer(), scene = doc.createScene();
  const acc = (type, arr) => doc.createAccessor().setType(type).setArray(arr).setBuffer(buf);
  const textured = doc.createMaterial('surface').setMetallicFactor(0).setRoughnessFactor(0.9).setDoubleSided(doubleSided)
    .setBaseColorTexture(doc.createTexture('color').setImage(jpeg).setMimeType('image/jpeg'));
  const plain = new Map();
  const material = (hex) => {
    if (hex == null) return textured;
    if (!plain.has(hex)) {
      const c = new THREE.Color(hex); // Color() converts sRGB to the linear values glTF wants
      plain.set(hex, doc.createMaterial(`plain_${hex.toString(16)}`).setMetallicFactor(0).setRoughnessFactor(1).setBaseColorFactor([c.r, c.g, c.b, 1]));
    }
    return plain.get(hex);
  };
  // `place` maps raw units to metres; `pivot` (raw) becomes the node's origin.
  const add = (name, soup, hex, place, { parent = scene, pivot = [0, 0, 0] } = {}) => {
    const m = indexSoup(soup);
    for (let i = 0; i < m.pos.length; i += 3) for (let k = 0; k < 3; k++) m.pos[i + k] = (m.pos[i + k] - pivot[k]) * place.scale[k];
    const prim = doc.createPrimitive().setMaterial(material(hex)).setIndices(acc('SCALAR', m.index))
      .setAttribute('POSITION', acc('VEC3', m.pos)).setAttribute('NORMAL', acc('VEC3', m.nor));
    if (hex == null) prim.setAttribute('TEXCOORD_0', acc('VEC2', m.uv));
    const at = parent === scene ? pivot.map((v, k) => v * place.scale[k] + place.offset[k]) : [0, 0, 0];
    const node = doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(prim)).setTranslation(at);
    parent.addChild(node);
    return node;
  };
  return { doc, add };
}

// ---- props ---------------------------------------------------------------------

async function buildProp(name, spec) {
  const baked = spec.lowpoly ? await loadLowPoly(join(SRC, `${name}.glb`), { size: spec.texture || 512, foliage: spec.foliage }) : await bakeProp(join(SRC, `${name}.glb`), { tris: spec.tris, size: PROP_TEXTURE, dropInside: spec.dropInside });
  const turn = new THREE.Matrix4().makeRotationY(spec.yaw || 0);
  if (spec.roll) turn.premultiply(new THREE.Matrix4().makeRotationZ(spec.roll));
  let body = toSoup(baked, turn, turn);

  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const c of body) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], c[k]); hi[k] = Math.max(hi[k], c[k]); }
  const size = hi.map((v, k) => v - lo[k]);
  const s = spec.width ? spec.width / size[0] : spec.height ? spec.height / size[1] : spec.length ? spec.length / size[2] : 1;
  const scale = spec.fit ? spec.fit.map((v, k) => v / size[k]) : [s, s, s];
  const mid = lo.map((v, k) => (v + hi[k]) / 2);
  const anchor = {
    base: [mid[0], lo[1], mid[2]],
    center: mid,
    back: [mid[0], mid[1], hi[2]],
    grip: [mid[0], mid[1], spec.grip],
    top: [mid[0], hi[1], mid[2]],
    post: [spec.post?.[0] ?? mid[0], lo[1], spec.post?.[1] ?? mid[2]], // stands on its pole, not its bounding box
  }[spec.origin || 'base'];
  const place = { scale, offset: anchor.map((v, k) => -v * scale[k]) };
  const { doc, add } = builder(baked.jpeg, spec.doubleSided);

  const inside = []; // interior that belongs to the body
  const parts = [];
  for (const part of spec.open || []) {
    const shell = [];
    let cut;
    if (part.strip) {
      cut = carve(body, [[0, part.strip[0], 1], [0, part.strip[1], -1]]);
    } else if (part.window) {
      const [x0, y0, x1, y1] = part.window, back = part.face - part.depth;
      cut = carve(body, [[0, x0, 1], [0, x1, -1], [1, y0, 1], [1, y1, -1], [2, back, 1]]);
      // Where the front surface really is along the cut: the manifest's `face` is
      // read off a render, and being a hair out leaves a see-through sliver.
      const rim = cut.inside.filter((c) => Math.min(Math.abs(c[0] - x0), Math.abs(c[0] - x1), Math.abs(c[1] - y0), Math.abs(c[1] - y1)) < 1e-6)
        .map((c) => c[2]).sort((a, b) => a - b);
      part.front = rim.length ? rim[Math.floor(rim.length / 2)] : part.face;
      const e = 0.006; // keep the slab off the cavity walls it slides past
      box(shell, [x0 + e, y0 + e, back, x1 - e, y1 - e, part.front - 0.004]);
      if (part.tray) { // a drawer: thin-walled open box behind its front
        const z0 = back - part.tray, w = 0.025, top = y1 - (y1 - y0) * 0.22;
        box(shell, [x0 + e, y0 + e, z0, x1 - e, y0 + e + w, back]);
        box(shell, [x0 + e, y0 + e, z0, x0 + e + w, top, back]);
        box(shell, [x1 - e - w, y0 + e, z0, x1 - e, top, back]);
        box(shell, [x0 + e, y0 + e, z0, x1 - e, top, z0 + w]);
      }
      if (spec.cavity.perPart) box(inside, [x0, y0, spec.cavity.back, x1, y1, part.front + 0.004], { inward: true, skip: ['z+'] });
    } else {
      const axis = part.plane.axis === 'y' ? 1 : 2, at = part.plane.at;
      const planes = [[axis, at, 1]];
      if (part.plane.minY !== undefined) planes.push([1, part.plane.minY, 1]);
      cut = carve(body, planes);
      const b = spec.cavity.box;
      plate(shell, cut.inside, axis, at, -1);
      plate(inside, cut.inside, axis, at, 1, axis === 1 ? [b[0], b[2], b[3], b[5]] : [b[0], b[1], b[3], b[4]]);
      if (part.plane.minY !== undefined) { // the ledge the door stood on, and the door's own underside
        plate(inside, cut.inside, 1, part.plane.minY, 1);
        plate(shell, cut.inside, 1, part.plane.minY, -1);
      }
    }
    body = cut.outside;
    parts.push({ part, soup: cut.inside, shell });
  }
  if (spec.cavity?.box) {
    const b = [...spec.cavity.box], lid = spec.open[0].plane?.axis === 'y';
    if (spec.open[0].window) b[5] = Math.max(...spec.open.map((p) => p.front)) + 0.004;
    box(inside, b, { inward: true, skip: [lid ? 'y+' : 'z+'] });
  }

  if (spec.turret) { // a part that swivels on top, for the game to aim
    const head = clip(body, 1, spec.turret[1]);
    body = head.back;
    add('turret', head.front, null, place, { pivot: spec.turret });
  }
  add('body', body, null, place);
  if (spec.soil != null) {
    // flat earth just below the rim, spanning the box the plants were cut from
    const y = baked.rimY - 0.07, soil = [];
    quad(soil, V(-spec.dropInside.x - 0.03, y, spec.dropInside.z + 0.05), V(spec.dropInside.x + 0.03, y, spec.dropInside.z + 0.05),
      V(spec.dropInside.x + 0.03, y, -spec.dropInside.z - 0.05), V(-spec.dropInside.x - 0.03, y, -spec.dropInside.z - 0.05));
    add('soil', soil, spec.soil, place);
  }
  if (inside.length) add('inside', inside, spec.interior, place);
  for (const y of spec.cavity?.shelves || []) {
    const b = spec.cavity.box, shelf = [];
    box(shelf, [b[0], y, b[2], b[3], y + 0.025, b[5] - 0.09]);
    add(`inside_shelf_${y}`, shelf, spec.edge, place);
  }
  parts.forEach(({ part, soup, shell }, i) => {
    const node = add(`open_${i}`, soup, null, place, { pivot: part.hinge });
    const unit = part.kind === 'slide' ? scale[['x', 'y', 'z'].indexOf(part.axis)] : 1;
    node.setExtras({ open: { kind: part.kind, axis: part.axis, amount: +(part.amount * unit).toFixed(4) } });
    if (shell.length) add(`inside_open_${i}`, shell, spec.edge, place, { parent: node, pivot: part.hinge });
  });

  await doc.transform(dedup(), prune({ keepExtras: true }), quantize({ pattern: /^(NORMAL|TEXCOORD_0)$/ }));
  return { doc, creator: 'Meshy AI' };
}

// ---- characters ------------------------------------------------------------------

async function buildCharacter(name, spec) {
  const doc = await io.read(join(SRC, 'characters', `${name}.glb`));
  if (spec.element === 'zombie') {
    const src = await io.read(ZOMBIE_CLIP_RIG);
    for (const c of spec.clips) retargetClip(doc, src, c, c);
  } else {
    for (const c of spec.clips) {
      const src = await io.read(join(SRC, 'characters/clips', `${c}.glb`));
      const longest = src.getRoot().listAnimations().sort((a, b) => b.listChannels().length - a.listChannels().length)[0];
      retargetClip(doc, src, longest.getName(), c);
    }
  }
  for (const m of doc.getRoot().listMaterials()) {
    m.setMetallicRoughnessTexture(null).setOcclusionTexture(null).setNormalTexture(null).setEmissiveTexture(null)
      .setEmissiveFactor([0, 0, 0]).setMetallicFactor(0).setRoughnessFactor(0.9);
  }
  for (const m of doc.getRoot().listMaterials()) {
    const tex = m.getBaseColorTexture();
    const { data, info } = await sharp(tex.getImage()).removeAlpha().resize(CHARACTER_TEXTURE, CHARACTER_TEXTURE, { kernel: 'lanczos3' })
      .raw().toBuffer({ resolveWithObject: true });
    tex.setMimeType('image/jpeg')
      .setImage(await sharp(liftPixels(data), { raw: { width: info.width, height: info.height, channels: 3 } }).jpeg({ quality: 82 }).toBuffer());
  }
  await doc.transform(
    resample({ tolerance: 1e-3 }), dedup(), prune({ keepLeaves: true }),
    quantize({ pattern: /^(NORMAL|TEXCOORD_0|JOINTS_0|WEIGHTS_0)$/ }),
  );
  return { doc, creator: spec.element === 'zombie' ? 'Meshy AI, animation Mixamo (Adobe)' : 'Meshy AI' };
}

// ---- main ------------------------------------------------------------------------

async function buildOne(name) {
  const spec = PROPS[name] || CHARACTERS[name];
  const { doc, creator } = await (PROPS[name] ? buildProp : buildCharacter)(name, spec);
  const data = Buffer.from(await io.writeBinary(doc));
  await writeFile(join(MODELS, `${name}.glb`), data);
  let tris = 0;
  for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) tris += p.getIndices().getCount() / 3;
  return {
    element: spec.element, file: `${name}.glb`, title: spec.title, creator,
    creatorUrl: 'https://www.meshy.ai', licence: 'Meshy Terms', source: 'https://www.meshy.ai',
    attribution: `${spec.title}, generated with Meshy AI for this game.`, bytes: data.length, tris,
  };
}

if (process.argv[2] === '--worker') {
  process.send(await buildOne(process.argv[3]));
  process.disconnect();
} else {
  const all = [...Object.keys(PROPS), ...Object.keys(CHARACTERS)];
  const queue = process.argv.length > 2 ? process.argv.slice(2) : all;
  for (const n of queue) if (!all.includes(n)) { console.error(`unknown model ${n}`); process.exit(1); }
  const results = [], failed = [];
  // one process per model: baking is CPU-bound and each raw file needs ~1 GB
  const runNext = async () => {
    for (let name; (name = queue.shift());) {
      await new Promise((done) => {
        const child = spawn(process.execPath, [fileURLToPath(import.meta.url), '--worker', name], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
        child.on('message', (r) => { results.push(r); console.log(`+ ${r.file}  ${Math.round(r.bytes / 1024)}KB  ${r.tris} tris`); });
        child.on('exit', (code) => { if (code) failed.push(name); done(); });
      });
    }
  };
  await Promise.all(Array.from({ length: Math.min(6, Math.max(1, cpus().length - 2)) }, runNext));

  const credits = existsSync(CREDITS) ? JSON.parse(await readFile(CREDITS, 'utf8')) : [];
  const kept = credits.filter((c) => !results.some((r) => r.file === c.file));
  const merged = [...kept, ...results.map(({ tris, ...r }) => r)]
    .sort((a, b) => a.element.localeCompare(b.element) || a.file.localeCompare(b.file));
  await writeFile(CREDITS, JSON.stringify(merged, null, 2));
  if (failed.length) { console.error(`failed: ${failed.join(', ')}`); process.exit(1); }
}
