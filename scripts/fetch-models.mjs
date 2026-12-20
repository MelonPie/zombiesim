#!/usr/bin/env node
// Fetch alternative models for the /debug element catalog.
//
//   POLY_PIZZA_TOKEN=… node scripts/fetch-models.mjs [element…] [--force] [--dry]
//
// Sources: the Poly Pizza API (CC0 + CC-BY) for props/weapons, and pinned KayKit
// URLs (CC0) for the animated character rigs. Every file is normalised before it
// lands so it is a dimensional drop-in for the element's stock model — the game
// only auto-scales characters (client/render/character.js), so a raw download
// would otherwise appear ten times too big.
//
// Idempotent: files already on disk are skipped unless --force, so a failed run
// resumes instead of re-downloading everything.

import { readFile, writeFile, mkdir, stat } from 'fs/promises';
import { existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { NodeIO, getBounds } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune, dedup, textureCompress, resample } from '@gltf-transform/functions';
import sharp from 'sharp';
import { MANIFEST, PROCEDURAL_SIZE, REJECT_IDS } from './models.manifest.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MODELS_DIR = join(__dirname, '../client/public/models');
const CREDITS = join(MODELS_DIR, 'credits.json');

const TOKEN = process.env.POLY_PIZZA_TOKEN;
const API = 'https://api.poly.pizza/v1.1';
const PER_ELEMENT = 3;
// Caps apply after shrinking. Characters get more room — a rig carries a
// skeleton and several clips — but still land well under the stock rigs
// (zombie 0.8MB, player 1.28MB, survivor 1.45MB).
const MAX_BYTES = 512 * 1024;
const MAX_BYTES_CHARACTER = 900 * 1024;
const MAX_TRIS = 20000;         // only applied when the API reports a count
const MAX_TEXTURE = 512;

const args = process.argv.slice(2);
const FORCE = args.includes('--force');
const DRY = args.includes('--dry');
const only = args.filter((a) => !a.startsWith('--'));

// register the extensions so nothing (e.g. KHR_materials_unlit, which the
// KayKit rigs use) is silently dropped on rewrite
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);

// ---- helpers ----------------------------------------------------------------

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 18) || 'model';
const kb = (n) => `${(n / 1024).toFixed(0)}KB`;

async function api(path) {
  const res = await fetch(`${API}${path}`, { headers: { 'x-auth-token': TOKEN } });
  if (!res.ok) throw new Error(`poly.pizza ${res.status} on ${path}`);
  return res.json();
}

async function download(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`download ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

// The API's own ranking is loose — "bench" returns Crowbar, "locker" returns
// Padlock — so a candidate only counts if the keyword shows up in its title or
// tags. Higher is better; 0 means reject.
function relevance(model, keywords) {
  const title = (model.Title || '').toLowerCase();
  const tags = (model.Tags || []).map((t) => String(t).toLowerCase());
  let best = 0;
  keywords.forEach((kwRaw, i) => {
    const kw = kwRaw.toLowerCase();
    const positionBonus = keywords.length - i; // earlier keyword = better match
    if (title === kw) best = Math.max(best, 100 + positionBonus);
    else if (title.includes(kw)) best = Math.max(best, 60 + positionBonus);
    else if (tags.includes(kw)) best = Math.max(best, 40 + positionBonus);
    else if (kw.includes(' ') && kw.split(' ').every((w) => title.includes(w))) {
      best = Math.max(best, 50 + positionBonus);
    }
  });
  return best;
}

// ---- normalising ------------------------------------------------------------

// Target box for an element: its stock model's bounds, or the dimensions of the
// procedural factory when it ships no GLB. Characters are exempt — Character
// ._init() scales every rig to 1.8 m at runtime, so their authored size is
// irrelevant and the stock rigs measure 8 m tall in their own units.
async function targetSize(key, spec) {
  if (spec.animated) return null;
  const stock = join(MODELS_DIR, `${key}.glb`);
  if (existsSync(stock)) {
    const doc = await io.read(stock);
    const b = getBounds(doc.getRoot().getDefaultScene() || doc.getRoot().listScenes()[0]);
    return { w: b.max[0] - b.min[0], h: b.max[1] - b.min[1], d: b.max[2] - b.min[2] };
  }
  return PROCEDURAL_SIZE[key] || null;
}

// Keep only the clips the game can actually play. KayKit ships 75+ animations;
// dropping the rest is by far the biggest size win on a character (Knight:
// 3574KB -> 487KB). Channels and samplers must be disposed explicitly — an
// Animation.dispose() alone orphans them, and their accessors then survive
// prune() as "still referenced" (8272 stray accessors, 1.6MB, on that rig).
function stripUnusedAnimations(doc, keepNames) {
  const wanted = keepNames.map((n) => n.toLowerCase());
  let dropped = 0;
  for (const anim of doc.getRoot().listAnimations()) {
    const name = (anim.getName() || '').toLowerCase();
    if (wanted.some((w) => name === w || name.endsWith(`|${w}`))) continue;
    for (const ch of anim.listChannels()) ch.dispose();
    for (const s of anim.listSamplers()) s.dispose();
    anim.dispose();
    dropped++;
  }
  return dropped;
}

// Which axis a model is longest along: 0=X, 1=Y, 2=Z. For a weapon that is the
// barrel/handle, so matching it to the stock model's long axis is what stops a
// downloaded pistol from pointing sideways out of the player's hand.
const longestAxis = (size) => size.indexOf(Math.max(...size));

// A 90° rotation taking axis `from` onto axis `to` (or null if they match).
function axisAlignment(from, to) {
  if (from === to) return null;
  const R = Math.PI / 2;
  const pair = [from, to].sort().join('');
  if (pair === '02') return { rotY: R }; // X <-> Z
  if (pair === '12') return { rotX: R }; // Y <-> Z
  return { rotZ: R };                    // X <-> Y
}

// Bake a uniform scale (and any corrective rotation) into the scene root so the
// runtime needs no per-model transform.
function bakeTransform(doc, scale, fix) {
  const scene = doc.getRoot().getDefaultScene() || doc.getRoot().listScenes()[0];
  const root = doc.createNode('normalised');
  for (const node of scene.listChildren()) {
    scene.removeChild(node);
    root.addChild(node);
  }
  root.setScale([scale, scale, scale]);
  if (fix?.rotY || fix?.rotX || fix?.rotZ) {
    const [x, y, z] = [fix.rotX || 0, fix.rotY || 0, fix.rotZ || 0];
    // euler XYZ -> quaternion
    const [cx, cy, cz] = [Math.cos(x / 2), Math.cos(y / 2), Math.cos(z / 2)];
    const [sx, sy, sz] = [Math.sin(x / 2), Math.sin(y / 2), Math.sin(z / 2)];
    root.setRotation([
      sx * cy * cz + cx * sy * sz,
      cx * sy * cz - sx * cy * sz,
      cx * cy * sz + sx * sy * cz,
      cx * cy * cz - sx * sy * sz,
    ]);
  }
  scene.addChild(root);
}

// prune -> dedup -> drop clips -> shrink textures -> scale to the target box.
async function normalise(buf, { key, animated, keepClips, target, fix }) {
  const doc = await io.readBinary(new Uint8Array(buf));
  const notes = [];

  if (animated && keepClips) {
    const dropped = stripUnusedAnimations(doc, keepClips);
    if (dropped) notes.push(`-${dropped} clips`);
  }
  await doc.transform(
    resample(),
    prune({ keepAttributes: false, keepLeaves: false }),
    dedup(),
  );
  const bigTextures = doc.getRoot().listTextures().some((t) => {
    const s = t.getSize();
    return s && (s[0] > MAX_TEXTURE || s[1] > MAX_TEXTURE);
  });
  if (bigTextures) {
    await doc.transform(textureCompress({
      encoder: sharp, resize: [MAX_TEXTURE, MAX_TEXTURE], resizeFilter: 'lanczos3',
    }));
    notes.push(`textures<=${MAX_TEXTURE}`);
  }

  // Match the stock model: scale so the longest axis is the same length (which
  // keeps the model's own proportions rather than squashing it into the target
  // box), and rotate so the longest axis POINTS the same way — a pistol whose
  // barrel runs along X would otherwise stick out sideways from the player's
  // hand. An explicit `fix` from the manifest overrides the automatic guess.
  if (target) {
    const scene = doc.getRoot().getDefaultScene() || doc.getRoot().listScenes()[0];
    const b = getBounds(scene);
    const size = [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]];
    const longest = Math.max(...size);
    const wanted = Math.max(target.w, target.h, target.d);
    // A model that is flat in one axis is a plane, not a prop — it renders as an
    // invisible sliver edge-on (the "Bandage" that measured 0.35 x 0 x 0.09m).
    const longestDim = Math.max(...size);
    if (longestDim > 0 && Math.min(...size) < longestDim * 0.005) {
      throw new Error(`degenerate bounds ${size.map((n) => n.toFixed(3)).join('x')}`);
    }
    const align = fix || axisAlignment(longestAxis(size), longestAxis([target.w, target.h, target.d]));
    const scale = longest > 0 && wanted > 0 ? wanted / longest : 1;
    if (Math.abs(scale - 1) > 0.02 || align) {
      bakeTransform(doc, scale, align);
      if (Math.abs(scale - 1) > 0.02) notes.push(`x${scale.toFixed(2)}`);
      if (align) notes.push(`rot ${Object.keys(align)[0].slice(3)}`);
    }
  } else if (fix) {
    bakeTransform(doc, 1, fix);
  }

  return { data: Buffer.from(await io.writeBinary(doc)), notes };
}

// ---- per-element work -------------------------------------------------------

// One clip per logical state, in the same names CLIP_CANDIDATES resolves
// (client/render/character.js). Deliberately narrow: every extra clip kept is
// dead weight in a file the startup preload has to fetch.
const CHARACTER_CLIPS = [
  'ZombieIdle', 'Idle', 'Idle_A', 'Idle_Weapon',
  'ZombieWalk', 'Walk', 'Walking_A',
  'ZombieRun', 'Run', 'Running_A', 'Run_Holding',
  'ZombieCrawl', 'Crawl', 'Crawling', 'Crawling_A', 'Lie_Idle',
  'ZombieAttack', 'ZombieBite', 'Punch', 'Dagger_Attack', 'Bow_Shoot',
  '1H_Melee_Attack_Chop', 'Unarmed_Melee_Attack_Punch_A',
];

async function candidatesFor(key, spec) {
  const out = [];
  for (const p of spec.pinned || []) {
    out.push({ ...p, score: 1000, pinned: true });
  }
  if (!TOKEN) return out;
  const seen = new Set();
  for (const kw of spec.kw || []) {
    let results = [];
    try {
      const params = new URLSearchParams({ limit: '24' });
      if (spec.category) params.set('category', spec.category);
      if (spec.animated) params.set('animated', 'true');
      results = (await api(`/search/${encodeURIComponent(kw)}?${params}`)).results || [];
    } catch (e) {
      console.warn(`    ! search "${kw}": ${e.message}`);
      continue;
    }
    for (const m of results) {
      if (seen.has(m.ID) || REJECT_IDS.has(m.ID)) continue;
      seen.add(m.ID);
      const lic = m.Licence || '';
      if (!/^CC0|^CC-BY/.test(lic)) continue;
      if (spec.animated && !m.Animated) continue;
      const tris = m['Tri Count'] || 0;
      if (tris && tris > MAX_TRIS) continue;
      const score = relevance(m, spec.kw);
      if (!score) continue;
      out.push({
        url: m.Download,
        title: m.Title,
        creator: m.Creator?.Username || 'unknown',
        creatorUrl: `https://poly.pizza/u/${encodeURIComponent(m.Creator?.Username || '')}`,
        licence: lic,
        source: `https://poly.pizza/m/${m.ID}`,
        attribution: m.Attribution,
        tris,
        // CC0 before CC-BY at equal relevance: fewer obligations
        score: score + (lic.startsWith('CC0') ? 5 : 0) + (tris && tris < 3000 ? 2 : 0),
      });
    }
  }
  return out.sort((a, b) => b.score - a.score);
}

async function doElement(key, spec, credits) {
  const target = await targetSize(key, spec);
  const targetLabel = target
    ? `${target.w.toFixed(2)}×${target.h.toFixed(2)}×${target.d.toFixed(2)}m`
    : spec.animated ? 'runtime-scaled (1.8m)' : 'none';
  const cands = await candidatesFor(key, spec);
  console.log(`\n${key}  (${cands.length} candidates, target ${targetLabel})`);
  if (!cands.length) { console.log('    none found'); return { kept: 0, bytes: 0 }; }

  let kept = 0, bytes = 0;
  const usedSlugs = new Set();
  for (const c of cands) {
    if (kept >= PER_ELEMENT) break;
    let name = slug(c.title);
    if (name === key || usedSlugs.has(name)) name = `${name}${usedSlugs.size + 1}`;
    // A `stock: true` pin becomes the element's default model (<key>.glb), not
    // one of the alternatives the /debug picker offers — that is how an element
    // that ships no model of its own gets one.
    const fileName = c.stock ? `${key}.glb` : `${key}_${name}.glb`;
    const file = join(MODELS_DIR, fileName);
    if (!FORCE && existsSync(file)) {
      console.log(`    = ${fileName} (exists)`);
      usedSlugs.add(name); kept++;
      continue;
    }
    if (DRY) {
      console.log(`    ? ${fileName}  ${c.title} [${c.licence}] score=${c.score}`);
      usedSlugs.add(name); kept++;
      continue;
    }
    try {
      const raw = await download(c.url);
      const { data, notes } = await normalise(raw, {
        key, animated: spec.animated, keepClips: spec.animated ? CHARACTER_CLIPS : null,
        target, fix: c.fix || spec.fix?.[name],
      });
      const cap = spec.animated ? MAX_BYTES_CHARACTER : MAX_BYTES;
      if (data.length > cap) {
        console.log(`    x ${c.title}: ${kb(data.length)} > ${kb(cap)} cap (was ${kb(raw.length)})`);
        continue;
      }
      if (spec.animated) {
        const doc = await io.readBinary(new Uint8Array(data));
        const names = doc.getRoot().listAnimations().map((a) => a.getName());
        const has = (list) => list.some((w) => names.some((n) => n === w || n.endsWith(`|${w}`)));
        if (!has(['Idle', 'Idle_A', 'ZombieIdle']) || !has(['Walk', 'Walking_A', 'ZombieWalk'])) {
          console.log(`    x ${c.title}: no idle+walk clips (${names.slice(0, 6).join(', ') || 'none'})`);
          continue;
        }
      }
      await writeFile(file, data);
      usedSlugs.add(name); kept++; bytes += data.length;
      console.log(`    + ${fileName}  ${kb(raw.length)}->${kb(data.length)} ${notes.join(' ')}  "${c.title}" [${c.licence}]`);
      credits.push({
        element: key, file: fileName, stock: c.stock || undefined, title: c.title,
        creator: c.creator, creatorUrl: c.creatorUrl, licence: c.licence,
        source: c.source, attribution: c.attribution
          || `"${c.title}" by ${c.creator}${c.source ? `, ${c.source}` : ''}`,
        bytes: data.length,
      });
    } catch (e) {
      console.log(`    x ${c.title}: ${e.message}`);
    }
  }
  return { kept, bytes };
}

// ---- main -------------------------------------------------------------------

if (!TOKEN && !only.length) {
  console.warn('! POLY_PIZZA_TOKEN not set — only pinned (KayKit) models will be fetched.\n');
}
await mkdir(MODELS_DIR, { recursive: true });

const credits = existsSync(CREDITS) ? JSON.parse(await readFile(CREDITS, 'utf8')) : [];
const keys = only.length ? only : Object.keys(MANIFEST);
let totalKept = 0, totalBytes = 0;

for (const key of keys) {
  const spec = MANIFEST[key];
  if (!spec) { console.warn(`unknown element: ${key}`); continue; }
  // a re-run must not duplicate credit entries for files it rewrites
  for (let i = credits.length - 1; i >= 0; i--) if (credits[i].element === key && FORCE) credits.splice(i, 1);
  const { kept, bytes } = await doElement(key, spec, credits);
  totalKept += kept; totalBytes += bytes;
}

if (!DRY) {
  // stock model first within an element, then alphabetical
  credits.sort((a, b) => a.element.localeCompare(b.element)
    || (b.stock ? 1 : 0) - (a.stock ? 1 : 0)
    || a.file.localeCompare(b.file));
  await writeFile(CREDITS, JSON.stringify(credits, null, 2));
}

let dirBytes = 0;
for (const c of credits) dirBytes += c.bytes || 0;
console.log(`\n${'='.repeat(60)}`);
console.log(`kept ${totalKept} models this run, ${kb(totalBytes)} added`);
console.log(`${credits.length} fetched models tracked in credits.json, ${(dirBytes / 1024 / 1024).toFixed(1)}MB total`);
const stockBytes = (await stat(MODELS_DIR).catch(() => null)) ? null : null;
if (stockBytes === null) console.log('(run `du -sh client/public/models` for the full directory size)');
