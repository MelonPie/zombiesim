// Turn a raw Meshy mesh (100k-2M triangles, 4K textures, 30-90 MB) into a game
// prop of a few thousand triangles with one small texture.
//
// Simplifying the mesh and keeping its UVs does not work: Meshy's atlas is cut
// into thousands of tiny islands, and collapsing across them smears the texture
// into stripes. So the shape is reduced from positions alone, the result gets a
// fresh UV layout, and the original colours are baked onto it by looking up the
// nearest point on the raw surface for every texel.

import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { unwrap } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import * as watlas from 'watlas';
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import sharp from 'sharp';

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const MID_TRIS = 30000; // detail level at which hidden inner walls are removed

// Meshy paints for a brightly lit viewer. This game lights upright surfaces with
// a dim ambient only, which turns those albedos into silhouettes, so mid-tones
// are raised on import (black and white stay put).
const LIFT = 0.7;
const LIFTED = Uint8Array.from({ length: 256 }, (_, v) => Math.round(255 * (v / 255) ** LIFT));
export function liftPixels(data) { for (let i = 0; i < data.length; i++) data[i] = LIFTED[data[i]]; return data; }
const CREASE = Math.cos((50 * Math.PI) / 180);

export async function readRaw(file) {
  const doc = await io.read(file);
  const prim = doc.getRoot().listMeshes()[0].listPrimitives()[0];
  const tex = prim.getMaterial().getBaseColorTexture();
  const { data, info } = await sharp(tex.getImage()).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return {
    pos: new Float32Array(prim.getAttribute('POSITION').getArray()),
    uv: new Float32Array(prim.getAttribute('TEXCOORD_0').getArray()),
    index: new Uint32Array(prim.getIndices().getArray()),
    tex: { data, w: info.width, h: info.height },
  };
}

// Merge vertices that share a position, whatever their UVs or normals.
function weldPositions(pos, index) {
  const seen = new Map(), remap = new Uint32Array(pos.length / 3), out = [];
  for (let i = 0; i < remap.length; i++) {
    const k = `${Math.round(pos[i * 3] * 1e5)},${Math.round(pos[i * 3 + 1] * 1e5)},${Math.round(pos[i * 3 + 2] * 1e5)}`;
    let v = seen.get(k);
    if (v === undefined) { v = out.length / 3; seen.set(k, v); out.push(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]); }
    remap[i] = v;
  }
  const tris = [];
  for (let i = 0; i < index.length; i += 3) {
    const a = remap[index[i]], b = remap[index[i + 1]], c = remap[index[i + 2]];
    if (a !== b && b !== c && a !== c) tris.push(a, b, c);
  }
  return { pos: new Float32Array(out), index: new Uint32Array(tris) };
}

function geometry(pos, index) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(new THREE.BufferAttribute(new Uint32Array(index), 1));
  return g;
}

// Drop triangles no outside viewer can see. The raw meshes carry inner shells
// that would otherwise eat most of the triangle budget.
function removeHidden(pos, index) {
  const bvh = new MeshBVH(geometry(pos, index));
  const order = bvh.geometry.index.array; // MeshBVH reorders triangles
  const ray = new THREE.Ray(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const n = new THREE.Vector3(), mid = new THREE.Vector3(), keep = [];
  const dirs = [];
  for (let i = 0; i < 48; i++) { // Fibonacci sphere
    const y = 1 - (2 * (i + 0.5)) / 48, r = Math.sqrt(1 - y * y), t = i * 2.399963;
    dirs.push(new THREE.Vector3(Math.cos(t) * r, y, Math.sin(t) * r));
  }
  for (let i = 0; i < order.length; i += 3) {
    a.fromArray(pos, order[i] * 3); b.fromArray(pos, order[i + 1] * 3); c.fromArray(pos, order[i + 2] * 3);
    mid.copy(a).add(b).add(c).divideScalar(3);
    n.copy(b).sub(a).cross(c.clone().sub(a)).normalize();
    const open = dirs.some((d) => {
      if (d.dot(n) < 0.1) return false;
      ray.direction.copy(d); ray.origin.copy(mid).addScaledVector(n, 1e-3);
      return !bvh.raycastFirst(ray, THREE.DoubleSide);
    });
    if (open) keep.push(order[i], order[i + 1], order[i + 2]);
  }
  return new Uint32Array(keep);
}

function simplify(pos, index, target, error = 0.05) {
  if (index.length / 3 <= target) return index;
  return MeshoptSimplifier.simplify(index, pos, 3, Math.floor(target) * 3, error, ['Prune'])[0];
}

// Split vertices along hard edges so flat faces shade flat and round ones smooth.
function creaseNormals(pos, index) {
  const faceN = [], byVert = new Map();
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let f = 0; f < index.length / 3; f++) {
    a.fromArray(pos, index[f * 3] * 3); b.fromArray(pos, index[f * 3 + 1] * 3); c.fromArray(pos, index[f * 3 + 2] * 3);
    const n = b.clone().sub(a).cross(c.clone().sub(a)); // length = 2x area: weights the average
    faceN.push({ n, u: n.clone().normalize() });
    for (let k = 0; k < 3; k++) {
      const v = index[f * 3 + k];
      if (!byVert.has(v)) byVert.set(v, []);
      byVert.get(v).push(f);
    }
  }
  const outP = [], outN = [], outI = [], seen = new Map();
  for (let i = 0; i < index.length; i++) {
    const f = Math.floor(i / 3), v = index[i], sum = new THREE.Vector3();
    for (const g of byVert.get(v)) if (faceN[g].u.dot(faceN[f].u) >= CREASE) sum.add(faceN[g].n);
    sum.normalize();
    const k = `${v},${Math.round(sum.x * 50)},${Math.round(sum.y * 50)},${Math.round(sum.z * 50)}`;
    let id = seen.get(k);
    if (id === undefined) {
      id = outP.length / 3; seen.set(k, id);
      outP.push(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]); outN.push(sum.x, sum.y, sum.z);
    }
    outI.push(id);
  }
  return { pos: new Float32Array(outP), normal: new Float32Array(outN), index: new Uint32Array(outI) };
}

async function layoutUVs(m) {
  const doc = new Document();
  const buf = doc.createBuffer();
  const acc = (type, arr) => doc.createAccessor().setType(type).setArray(arr).setBuffer(buf);
  const prim = doc.createPrimitive().setIndices(acc('SCALAR', m.index))
    .setAttribute('POSITION', acc('VEC3', m.pos)).setAttribute('NORMAL', acc('VEC3', m.normal));
  doc.createScene().addChild(doc.createNode().setMesh(doc.createMesh().addPrimitive(prim)));
  await doc.transform(unwrap({ watlas, texcoord: 0, overwrite: true }));
  return {
    pos: new Float32Array(prim.getAttribute('POSITION').getArray()),
    normal: new Float32Array(prim.getAttribute('NORMAL').getArray()),
    uv: new Float32Array(prim.getAttribute('TEXCOORD_0').getArray()),
    index: new Uint32Array(prim.getIndices().getArray()),
  };
}

function bakeColour(low, raw, size) {
  const bvh = new MeshBVH(geometry(raw.pos, raw.index), { maxLeafTris: 8 });
  const order = bvh.geometry.index.array;
  const img = Buffer.alloc(size * size * 3), done = new Uint8Array(size * size);
  const p = new THREE.Vector3(), hit = {}, A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), w = new THREE.Vector3();
  const { data, w: tw, h: th } = raw.tex;
  const texel = (u, v, k) => data[(Math.min(th - 1, Math.max(0, v)) * tw + Math.min(tw - 1, Math.max(0, u))) * 3 + k];
  for (let t = 0; t < low.index.length; t += 3) {
    const [i, j, k] = [low.index[t], low.index[t + 1], low.index[t + 2]];
    const ux = [i, j, k].map((v) => low.uv[v * 2] * size), uy = [i, j, k].map((v) => low.uv[v * 2 + 1] * size);
    const den = (uy[1] - uy[2]) * (ux[0] - ux[2]) + (ux[2] - ux[1]) * (uy[0] - uy[2]);
    if (Math.abs(den) < 1e-9) continue;
    const x0 = Math.max(0, Math.floor(Math.min(...ux) - 1)), x1 = Math.min(size - 1, Math.ceil(Math.max(...ux) + 1));
    const y0 = Math.max(0, Math.floor(Math.min(...uy) - 1)), y1 = Math.min(size - 1, Math.ceil(Math.max(...uy) + 1));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const px = x + 0.5, py = y + 0.5;
      const a = ((uy[1] - uy[2]) * (px - ux[2]) + (ux[2] - ux[1]) * (py - uy[2])) / den;
      const b = ((uy[2] - uy[0]) * (px - ux[2]) + (ux[0] - ux[2]) * (py - uy[2])) / den;
      const c = 1 - a - b;
      if (a < -0.001 || b < -0.001 || c < -0.001 || done[y * size + x]) continue;
      p.set(0, 0, 0);
      for (const [v, f] of [[i, a], [j, b], [k, c]]) { p.x += low.pos[v * 3] * f; p.y += low.pos[v * 3 + 1] * f; p.z += low.pos[v * 3 + 2] * f; }
      bvh.closestPointToPoint(p, hit);
      const [ra, rb, rc] = [order[hit.faceIndex * 3], order[hit.faceIndex * 3 + 1], order[hit.faceIndex * 3 + 2]];
      A.fromArray(raw.pos, ra * 3); B.fromArray(raw.pos, rb * 3); C.fromArray(raw.pos, rc * 3);
      if (!THREE.Triangle.getBarycoord(hit.point, A, B, C, w)) w.set(1, 0, 0);
      const u = Math.round((raw.uv[ra * 2] * w.x + raw.uv[rb * 2] * w.y + raw.uv[rc * 2] * w.z) * tw - 0.5);
      const v = Math.round((raw.uv[ra * 2 + 1] * w.x + raw.uv[rb * 2 + 1] * w.y + raw.uv[rc * 2 + 1] * w.z) * th - 0.5);
      for (let ch = 0; ch < 3; ch++) { // 3x3 box: the raw texture is 4x finer than the bake
        let s = 0;
        for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) s += texel(u + ox, v + oy, ch);
        img[(y * size + x) * 3 + ch] = s / 9;
      }
      done[y * size + x] = 1;
    }
  }
  // bleed colour past the island edges, or mipmaps pull the background into seams
  let edge = [];
  for (let i = 0; i < done.length; i++) if (done[i]) edge.push(i);
  while (edge.length) {
    const next = [];
    for (const i of edge) {
      const x = i % size;
      for (const [j, ok] of [[i - 1, x > 0], [i + 1, x < size - 1], [i - size, i >= size], [i + size, i < size * (size - 1)]]) {
        if (!ok || done[j]) continue;
        done[j] = 1; img.copy(img, j * 3, i * 3, i * 3 + 3); next.push(j);
      }
    }
    edge = next;
  }
  return img;
}

// Remove what stands inside an open box (the planter's vegetables and soil):
// every triangle whose centre is within |x| < in.x, |z| < in.z and above the
// floor. Also reports the height of the rim.
function emptyBox(w, inner) {
  let rimY = -Infinity, floorY = Infinity;
  for (let i = 0; i < w.pos.length; i += 3) {
    floorY = Math.min(floorY, w.pos[i + 1]);
    if (Math.abs(w.pos[i]) > inner.x + 0.04 && Math.abs(w.pos[i + 2]) < inner.z) rimY = Math.max(rimY, w.pos[i + 1]);
  }
  const keep = [], mid = (t, k) => (w.pos[w.index[t] * 3 + k] + w.pos[w.index[t + 1] * 3 + k] + w.pos[w.index[t + 2] * 3 + k]) / 3;
  for (let t = 0; t < w.index.length; t += 3) {
    if (Math.abs(mid(t, 0)) < inner.x && Math.abs(mid(t, 2)) < inner.z && mid(t, 1) > floorY + 0.3) continue;
    keep.push(w.index[t], w.index[t + 1], w.index[t + 2]);
  }
  w.index = new Uint32Array(keep);
  return rimY;
}

// Image generators paint the studio background into the rim of thin leaves, which
// reads as snow on a pine. Pull every pale, colourless texel to the leaf green at
// its own brightness; bark and berries are far too saturated to be touched.
function cleanFoliage(data) {
  for (let i = 0; i < data.length; i += 3) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const hi = Math.max(r, g, b), lo = Math.min(r, g, b);
    if (hi < 70 || (hi - lo) / hi > 0.28) continue;
    const v = 24 + (hi - 70) * 0.17;
    data[i] = v * 0.82; data[i + 1] = v * 1.12; data[i + 2] = v * 0.62;
  }
  return data;
}

// Meshy's smart-topology models arrive at their final triangle count with a clean
// UV layout, so they skip the baking: only the texture is resized and lifted.
export async function loadLowPoly(file, { size = 512, quality = 82, foliage = false }) {
  const doc = await io.read(file);
  const prim = doc.getRoot().listMeshes()[0].listPrimitives()[0];
  const { data } = await sharp(prim.getMaterial().getBaseColorTexture().getImage()).removeAlpha()
    .resize(size, size, { kernel: 'lanczos3' }).raw().toBuffer({ resolveWithObject: true });
  if (foliage) cleanFoliage(data);
  const jpeg = await sharp(liftPixels(data), { raw: { width: size, height: size, channels: 3 } }).jpeg({ quality }).toBuffer();
  return {
    pos: new Float32Array(prim.getAttribute('POSITION').getArray()),
    normal: new Float32Array(prim.getAttribute('NORMAL').getArray()),
    uv: new Float32Array(prim.getAttribute('TEXCOORD_0').getArray()),
    index: new Uint32Array(prim.getIndices().getArray()),
    jpeg,
  };
}

// Returns { pos, normal, uv, index, jpeg, rimY } in the raw model's own space.
export async function bakeProp(file, { tris, size = 512, quality = 82, dropInside = null }) {
  await MeshoptSimplifier.ready;
  const raw = await readRaw(file);
  const w = weldPositions(raw.pos, raw.index);
  const rimY = dropInside ? emptyBox(w, dropInside) : null;
  const mid = simplify(w.pos, w.index, MID_TRIS, 0.01);
  const low = simplify(w.pos, removeHidden(w.pos, mid), tris);
  const m = await layoutUVs(creaseNormals(w.pos, low));
  const img = liftPixels(bakeColour(m, raw, size));
  const jpeg = await sharp(img, { raw: { width: size, height: size, channels: 3 } }).jpeg({ quality }).toBuffer();
  return { ...m, jpeg, rimY };
}
