import * as THREE from 'three';
import { drawConcrete, drawRock } from './stoneDrawing.js';
import { RELIEF, WOOD_JOINTS, reliefOf } from './relief.js';

// The pictures of all block materials: one array texture, a layer each, every one 2 m wide and laid out by
// the place in the world (blockMaterial.js), so that it runs on from block to block. That only works while
// left meets right and top meets bottom: whatever is drawn here goes through `wrap`, or fills whole rows.
// Layers of an array cannot bleed into each other in the distance, tiles of an atlas do.

const S = 512; // px for 2 m
export const LAYERS = ['grass', 'earth', 'asphalt', 'paving', 'gravel', 'line', 'soil', 'brick', 'concrete', 'rock', 'wood', 'cracks', 'mud'];
export const layerOf = (name) => LAYERS.indexOf(name);

// CC0 photos (ambientCG) that take the place of what is drawn once they are there.
// The one of earth is mossy, green for the most part: the bed of a pond is `mud`, which stays drawn (#73).
const PHOTOS = { grass: 'grass.jpg', earth: 'dirt.jpg', wood: 'planks.jpg' };

const rng = (a) => () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const rgb = (c, a = 1) => `rgba(${c.map((v) => Math.max(0, Math.min(255, Math.round(v)))).join(',')},${a})`;

// Draw something that reaches `q` px around (x, y) again on the other side, as often as it crosses an edge.
function wrap(x, y, q, draw) {
  for (const ox of [-S, 0, S]) {
    if (x + ox + q <= 0 || x + ox - q >= S) continue;
    for (const oy of [-S, 0, S]) if (y + oy + q > 0 && y + oy - q < S) draw(x + ox, y + oy);
  }
}
function specks(g, r, n, base, spread, size) {
  for (let i = 0; i < n; i++) {
    const d = (r() - 0.5) * spread, s = 1 + r() * size;
    g.fillStyle = rgb(base.map((c) => c + d), 0.7);
    wrap(r() * S, r() * S, s, (x, y) => g.fillRect(x, y, s, s));
  }
}
// soft light and dark patches
function blobs(g, r, n, size, strength) {
  for (let i = 0; i < n; i++) {
    const x = r() * S, y = r() * S, q = size * (0.5 + r()), c = r() > 0.5 ? [255, 250, 240] : [0, 0, 0], a = strength * r();
    wrap(x, y, q, (u, v) => {
      const h = g.createRadialGradient(u, v, 0, u, v, q);
      h.addColorStop(0, rgb(c, a)); h.addColorStop(1, rgb(c, 0));
      g.fillStyle = h; g.fillRect(u - q, v - q, 2 * q, 2 * q);
    });
  }
}
// stones in courses, every other one shifted by half; `joint` px between them
function courses(g, r, nx, ny, joint, stone) {
  const w = S / nx, h = S / ny;
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    g.fillStyle = stone(r());
    wrap((x + 0.5 + (y % 2) / 2) * w, (y + 0.5) * h, w / 2, (u, v) => g.fillRect(u - w / 2 + joint, v - h / 2 + joint, w - 2 * joint, h - 2 * joint));
  }
}
const toned = (c, from, spread) => (q) => rgb(c.map((v) => v * (from + q * spread)));

// Seeds under which the pictures looked right: another one puts the cracks and stains elsewhere.
const SEEDS = { asphalt: 1, gravel: 2, line: 3, soil: 4, paving: 5, brick: 6, cracks: 9, grass: 10, earth: 11, wood: 12, mud: 13 };
// name: [colour of the ground, what is drawn on it]
const DRAW = {
  grass: [[112, 128, 66], (g, r) => { specks(g, r, 14000, [112, 128, 66], 60, 2.5); blobs(g, r, 14, 80, 0.08); }],
  earth: [[96, 74, 48], (g, r) => { specks(g, r, 12000, [96, 74, 48], 60, 2.5); blobs(g, r, 14, 80, 0.1); }],
  wood: [[124, 92, 56], (g, r) => { // boards with some grain, where those of the photo lie: relief and shader count by them
    const h = S / 14, w = S / 3;
    WOOD_JOINTS.forEach((from, y) => { for (let k = 0; k < 3; k++) {
      g.fillStyle = rgb([124, 92, 56].map((v) => v * (0.85 + r() * 0.3)));
      wrap(from + (k + 0.5) * w, (y + 0.5) * h, w / 2, (u, v) => g.fillRect(u - w / 2 + 1, v - h / 2 + 1, w - 2, h - 2));
    } });
    for (let i = 0; i < 1600; i++) { const l = 20 + r() * 60; g.fillStyle = `rgba(60,40,20,${0.1 + r() * 0.25})`; wrap(r() * S, r() * S, l, (x, y) => g.fillRect(x, y, l, 1)); }
  }],
  asphalt: [[58, 60, 62], (g, r) => { specks(g, r, 16000, [60, 62, 64], 44, 1.6); blobs(g, r, 14, 90, 0.03); }],
  gravel: [[118, 108, 93], (g, r) => {
    for (let i = 0; i < 9000; i++) {
      g.fillStyle = toned([126, 116, 100], 0.72, 0.5)(r());
      const q = 1.5 + r() * 3.6, flat = 0.6 + r() * 0.4, turn = r() * 3;
      wrap(r() * S, r() * S, q, (x, y) => { g.beginPath(); g.ellipse(x, y, q, q * flat, turn, 0, 7); g.fill(); });
    }
  }],
  line: [[210, 208, 197], (g, r) => { // paint, worn off here and there
    specks(g, r, 9000, [205, 203, 192], 40, 1.5);
    for (let i = 0; i < 260; i++) { const w = 1 + r() * 5, h = 1 + r() * 4; g.fillStyle = `rgba(70,72,74,${0.2 + r() * 0.5})`; wrap(r() * S, r() * S, 6, (x, y) => g.fillRect(x, y, w, h)); }
  }],
  mud: [[96, 74, 48], (g, r) => { specks(g, r, 12000, [96, 74, 48], 60, 2.5); blobs(g, r, 14, 80, 0.1); }],
  soil: [[92, 66, 44], (g, r) => { // eight furrows
    specks(g, r, 12000, [92, 66, 44], 50, 2.5);
    for (let i = 0; i < 8; i++) {
      const y = (i * S) / 8, h = g.createLinearGradient(0, y, 0, y + S / 8);
      h.addColorStop(0, 'rgba(30,20,12,0.5)'); h.addColorStop(0.5, 'rgba(150,110,76,0.2)'); h.addColorStop(1, 'rgba(30,20,12,0.5)');
      g.fillStyle = h; g.fillRect(0, y, S, S / 8);
    }
  }],
  paving: [[96, 92, 85], (g, r) => { courses(g, r, 5, 10, 1.5, toned([150, 146, 138], 0.9, 0.18)); specks(g, r, 9000, [146, 142, 134], 46, 1.6); blobs(g, r, 16, 70, 0.08); }], // slabs of 40 x 20 cm
  brick: [[168, 157, 140], (g, r) => { courses(g, r, 12, 24, 1.2, toned([146, 74, 54], 0.78, 0.36)); specks(g, r, 6000, [120, 70, 52], 60, 1.4); }],
  // a few long cracks, laid 7 m wide over asphalt (over concrete 5 m, rare and faint): nobody shall see one twice in a street
  cracks: [[255, 255, 255], (g, r) => {
    g.lineCap = 'round';
    for (let i = 0; i < 6; i++) {
      let x = r() * S, y = r() * S, a = r() * 6.3;
      g.strokeStyle = `rgba(0,0,0,${0.45 + r() * 0.3})`;
      for (let s = 0; s < 26; s++) {
        g.lineWidth = 0.6 + r() * 1.1;
        a += (r() - 0.5) * 0.9;
        const dx = Math.cos(a) * 9, dy = Math.sin(a) * 9;
        wrap(x, y, 11, (u, v) => { g.beginPath(); g.moveTo(u, v); g.lineTo(u + dx, v + dy); g.stroke(); });
        x = (x + dx + S) % S; y = (y + dy + S) % S;
      }
    }
  }],
};

function canvas() {
  const c = document.createElement('canvas');
  c.width = c.height = S;
  return c.getContext('2d', { willReadFrequently: true });
}

let tex = null, bumps = null, ready = null;
function arrayOf(data, layers) {
  const t = new THREE.DataArrayTexture(data, S, S, layers); // no colour space, as the light of the game expects it
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}
export function tileTexture() {
  if (tex) return tex;
  const data = new Uint8Array(S * S * 4 * LAYERS.length);
  const size = S * S * 4, rock = drawRock();
  const put = (name, g) => data.set(g.getImageData(0, 0, S, S).data, size * layerOf(name));
  data.set(rock.rgba, size * layerOf('rock'));
  data.set(drawConcrete().rgba, size * layerOf('concrete'));
  for (const name of Object.keys(DRAW)) {
    const g = canvas(), [ground, draw] = DRAW[name];
    g.fillStyle = rgb(ground); g.fillRect(0, 0, S, S);
    draw(g, rng(SEEDS[name]));
    put(name, g);
  }
  tex = arrayOf(data, LAYERS.length);
  bumps = arrayOf(new Uint8Array(S * S * 4 * RELIEF.length).fill(128).map((v, i) => (i % 4 < 2 ? v : 255)), RELIEF.length); // flat for now
  const base = import.meta.env.BASE_URL || '/';
  ready = Promise.all(Object.entries(PHOTOS).map(([name, file]) => new Promise((done) => {
    const img = new Image();
    img.onload = () => { const g = canvas(); g.drawImage(img, 0, 0, S, S); put(name, g); done(); };
    img.onerror = () => done(); // what is drawn stays
    img.src = `${base}textures/${file}`;
  }))).then(() => { // sent to the graphics card once, not for every photo
    RELIEF.forEach((name, i) => { const at = size * layerOf(name); bumps.image.data.set(reliefOf(name, data.subarray(at, at + size), name === 'rock' ? rock.height : null), size * i); });
    tex.needsUpdate = bumps.needsUpdate = true;
  });
  return tex;
}

// The relief of the layers in RELIEF (relief.js): flat until the photos are in, or wood had that of its stand-in.
export function reliefTexture() {
  tileTexture();
  return bumps;
}

// Resolves once the photos are in their layers, or have failed to load, and the relief is made from them.
export function tilesReady() {
  tileTexture();
  return ready;
}
