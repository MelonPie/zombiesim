import * as THREE from 'three';
import { BLOCK_MATERIALS, CRACK_STAGES } from '@shared/blocks.js';

// Procedurally builds ONE texture atlas (a single canvas) holding wood-grain and
// dirt tiles (variants per material) plus crack-stage tiles, and exposes the UV
// rect for each tile. One material/draw-call for all building voxels.

const TILE = 128; // px per tile (real photo textures need more than 64)
const mats = Object.keys(BLOCK_MATERIALS); // ['wood','earth']
export const GRASS_VARIANTS = 3; // extra row: grass tops for surface earth voxels
const COLS = Math.max(
  mats.reduce((m, k) => Math.max(m, BLOCK_MATERIALS[k].variants), 0),
  GRASS_VARIANTS,
  CRACK_STAGES
);
const ROWS = mats.length + 2; // materials + grass row + crack row

// Shuttered concrete: the marks of the boards, stains, bolt holes.
function drawConcrete(ctx, x0, y0, variant) {
  const r = rng(3000 + variant), g = 124 + variant * 7;
  ctx.fillStyle = `rgb(${g},${g + 2},${g})`;
  ctx.fillRect(x0, y0, TILE, TILE);
  for (let i = 0; i < 500; i++) {
    ctx.fillStyle = r() > 0.5 ? 'rgba(70,72,70,0.16)' : 'rgba(190,192,186,0.14)';
    ctx.fillRect(x0 + r() * TILE, y0 + r() * TILE, 1 + r() * 3, 1 + r() * 3);
  }
  for (let i = 0; i < 4; i++) {
    ctx.fillStyle = 'rgba(58,52,44,0.10)';
    ctx.fillRect(x0 + r() * TILE, y0, 4 + r() * 14, TILE * (0.4 + r() * 0.6));
  }
  ctx.fillStyle = 'rgba(48,50,50,0.5)';
  ctx.fillRect(x0, y0 + TILE - 2, TILE, 2);
  if (variant === 1) for (const [x, y] of [[0.2, 0.25], [0.8, 0.25]]) { ctx.beginPath(); ctx.arc(x0 + x * TILE, y0 + y * TILE, 3.5, 0, 7); ctx.fill(); }
}

// Real CC0 textures (ambientCG) drawn over the procedural tiles once loaded.
const PHOTos = {
  wood: 'planks.jpg',
  earth: 'dirt.jpg',
  grass: 'grass.jpg',
};

function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a * 1664525 + 1013904223) >>> 0; return a / 4294967296; };
}

function drawWood(ctx, x0, y0, variant) {
  const r = rng(1000 + variant);
  ctx.fillStyle = `rgb(${120 + variant * 8},${88 + variant * 6},${52})`;
  ctx.fillRect(x0, y0, TILE, TILE);
  ctx.strokeStyle = 'rgba(60,40,20,0.5)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 7; i++) {
    const y = y0 + 4 + i * 9 + (r() - 0.5) * 4;
    ctx.beginPath();
    ctx.moveTo(x0, y);
    for (let x = 0; x <= TILE; x += 8) ctx.lineTo(x0 + x, y + Math.sin((x + variant * 10) * 0.2) * 2);
    ctx.stroke();
  }
}

function drawDirt(ctx, x0, y0, variant) {
  const r = rng(2000 + variant);
  ctx.fillStyle = `rgb(${96 + variant * 6},${74 + variant * 5},${48})`;
  ctx.fillRect(x0, y0, TILE, TILE);
  for (let i = 0; i < 220; i++) {
    const s = r();
    ctx.fillStyle = s > 0.5 ? 'rgba(60,44,28,0.5)' : 'rgba(140,110,70,0.4)';
    ctx.fillRect(x0 + r() * TILE, y0 + r() * TILE, 1 + r() * 2, 1 + r() * 2);
  }
}

function drawCrack(ctx, x0, y0, stage) {
  ctx.clearRect(x0, y0, TILE, TILE);
  if (stage <= 0) return;
  const r = rng(42);
  ctx.strokeStyle = 'rgba(10,8,6,0.85)';
  const branches = 2 + stage * 2;
  for (let b = 0; b < branches; b++) {
    ctx.lineWidth = 1 + (stage > 2 ? 1 : 0);
    let x = x0 + TILE / 2 + (r() - 0.5) * 10;
    let y = y0 + TILE / 2 + (r() - 0.5) * 10;
    ctx.beginPath();
    ctx.moveTo(x, y);
    const segs = 3 + stage;
    for (let s = 0; s < segs; s++) {
      x += (r() - 0.5) * (TILE / 2);
      y += (r() - 0.5) * (TILE / 2);
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
}

let atlas = null;
let photoPromises = [];
function build() {
  const canvas = document.createElement('canvas');
  canvas.width = COLS * TILE;
  canvas.height = ROWS * TILE;
  const ctx = canvas.getContext('2d');
  const uv = {}; // tile id -> {u0,v0,u1,v1}
  const W = canvas.width, Hh = canvas.height;
  const rect = (col, row, id) => {
    // v is flipped (canvas top-left vs THREE bottom-left)
    uv[id] = {
      u0: (col * TILE) / W, u1: ((col + 1) * TILE) / W,
      v0: 1 - ((row + 1) * TILE) / Hh, v1: 1 - (row * TILE) / Hh,
    };
  };
  mats.forEach((mat, row) => {
    const variants = BLOCK_MATERIALS[mat].variants;
    for (let v = 0; v < variants; v++) {
      const x0 = v * TILE, y0 = row * TILE;
      ({ wood: drawWood, concrete: drawConcrete }[mat] || drawDirt)(ctx, x0, y0, v);
      rect(v, row, `${mat}:${v}`);
    }
  });
  const grassRow = mats.length;
  for (let v = 0; v < GRASS_VARIANTS; v++) {
    drawDirt(ctx, v * TILE, grassRow * TILE, v); // placeholder until the photo loads
    rect(v, grassRow, `grass:${v}`);
  }
  const crackRow = mats.length + 1;
  for (let s = 1; s <= CRACK_STAGES; s++) {
    drawCrack(ctx, (s - 1) * TILE, crackRow * TILE, s);
    rect(s - 1, crackRow, `crack:${s}`);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  atlas = { tex, uv };

  // overlay real photo textures asynchronously; variants crop different regions
  const base = import.meta.env.BASE_URL || '/';
  const rows = { wood: 0, earth: 1, grass: grassRow };
  photoPromises = Object.entries(PHOTos).map(([mat, file]) => new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const variants = mat === 'grass' ? GRASS_VARIANTS : BLOCK_MATERIALS[mat].variants;
      const row = rows[mat];
      for (let v = 0; v < variants; v++) {
        const crop = img.width / 2;
        const sx = (v % 2) * (img.width - crop);
        const sy = (v > 1 ? 1 : 0) * (img.height - crop);
        ctx.drawImage(img, sx, sy, crop, crop, v * TILE, row * TILE, TILE, TILE);
      }
      tex.needsUpdate = true;
      resolve();
    };
    img.onerror = () => resolve(); // missing photo: keep the procedural tile
    img.src = `${base}textures/${file}`;
  }));
  return atlas;
}

// Resolves once the real photo textures have overlaid the procedural atlas
// (or failed to). Called during startup preload so the atlas is fully ready
// before gameplay, instead of finishing its overlay mid-game.
export function preloadTextures() {
  getAtlas();
  return Promise.all(photoPromises);
}

// Small tiling "water surface" normal map (layered sine waves), generated at
// runtime — animated by scrolling its offset each frame.
let waterNormal = null;
export function getWaterNormal() {
  if (waterNormal) return waterNormal;
  const S = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = S;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(S, S);
  const h = (x, y) => {
    const t = Math.PI * 2;
    return (
      Math.sin((x / S) * t * 3 + Math.sin((y / S) * t * 2) * 1.5) * 0.5 +
      Math.sin((y / S) * t * 4 + Math.sin((x / S) * t * 3) * 1.2) * 0.35 +
      Math.sin(((x + y) / S) * t * 6) * 0.15
    );
  };
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const dx = h(x + 1, y) - h(x - 1, y);
      const dy = h(x, y + 1) - h(x, y - 1);
      const i = (y * S + x) * 4;
      img.data[i] = 128 + dx * 90;
      img.data[i + 1] = 128 + dy * 90;
      img.data[i + 2] = 255;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  waterNormal = tex;
  return waterNormal;
}

export function getAtlas() {
  return atlas || build();
}
