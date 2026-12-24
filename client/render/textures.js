import * as THREE from 'three';
import { CRACK_STAGES } from '@shared/blocks.js';
import { tilesReady } from './tiles.js';

// The stages of a damaged block, side by side in one canvas, with the UV rect of each. They lie over the one
// block that is hit; the pictures of the blocks themselves are in tiles.js.

const TILE = 128; // px per tile

function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a * 1664525 + 1013904223) >>> 0; return a / 4294967296; };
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
function build() {
  const canvas = document.createElement('canvas');
  canvas.width = CRACK_STAGES * TILE;
  canvas.height = TILE;
  const ctx = canvas.getContext('2d'), uv = {}; // tile id -> {u0,v0,u1,v1}
  for (let s = 1; s <= CRACK_STAGES; s++) {
    ctx.save();
    ctx.beginPath(); ctx.rect((s - 1) * TILE, 0, TILE, TILE); ctx.clip();
    drawCrack(ctx, (s - 1) * TILE, 0, s);
    ctx.restore();
    uv[`crack:${s}`] = { u0: (s - 1) / CRACK_STAGES, u1: s / CRACK_STAGES, v0: 0, v1: 1 };
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  atlas = { tex, uv };
  return atlas;
}

// Resolves once the photos are in the pictures of the blocks (or have failed to load), so that they do
// not change in the middle of the game.
export function preloadTextures() {
  getAtlas();
  return tilesReady();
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
