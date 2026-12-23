// Reference for the spec beside it, not used by the game: the trial Alex saw and liked (#34). Road markings are wrong in it.
import * as THREE from 'three';
export const L = ['grass', 'earth', 'asphalt', 'paving', 'gravel', 'line', 'soil', 'brick', 'concrete', 'rock', 'wood', 'cracks'];
export const LI = Object.fromEntries(L.map((k, i) => [k, i]));
const S = 512, M = 2; // px, metres per picture
const rng = (a) => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
function layer(seed, base, fn) {
  const c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.fillStyle = base; g.fillRect(0, 0, S, S);
  for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) { g.save(); g.translate(ox, oy); fn(g, rng(seed)); g.restore(); }
  return g;
}
const speck = (g, r, n, base, spread, size) => { for (let i = 0; i < n; i++) { const d = (r() - 0.5) * spread, s = 1 + r() * size; g.fillStyle = `rgba(${base.map((c) => Math.max(0, Math.min(255, Math.round(c + d)))).join(',')},0.7)`; g.fillRect(r() * S, r() * S, s, s); } };
const blobs = (g, r, n, size, a) => { for (let i = 0; i < n; i++) { const x = r() * S, y = r() * S, q = size * (0.5 + r()), d = r() > 0.5 ? '255,250,240' : '0,0,0'; const h = g.createRadialGradient(x, y, 0, x, y, q); h.addColorStop(0, `rgba(${d},${a * r()})`); h.addColorStop(1, `rgba(${d},0)`); g.fillStyle = h; g.fillRect(x - q, y - q, 2 * q, 2 * q); } };
const draws = {
  asphalt: () => layer(1, 'rgb(58,60,62)', (g, r) => { speck(g, r, 16000, [60, 62, 64], 44, 1.6); blobs(g, r, 14, 90, 0.03); }),
  gravel: () => layer(2, 'rgb(118,108,93)', (g, r) => { for (let i = 0; i < 9000; i++) { const t = 0.72 + r() * 0.5, q = 1.5 + r() * 3.6; g.fillStyle = `rgb(${126 * t | 0},${116 * t | 0},${100 * t | 0})`; g.beginPath(); g.ellipse(r() * S, r() * S, q, q * (0.6 + r() * 0.4), r() * 3, 0, 7); g.fill(); } }),
  line: () => layer(3, 'rgb(210,208,197)', (g, r) => { speck(g, r, 9000, [205, 203, 192], 40, 1.5); for (let i = 0; i < 260; i++) { g.fillStyle = `rgba(70,72,74,${0.2 + r() * 0.5})`; g.fillRect(r() * S, r() * S, 1 + r() * 5, 1 + r() * 4); } }),
  soil: () => layer(4, 'rgb(92,66,44)', (g, r) => { speck(g, r, 12000, [92, 66, 44], 50, 2.5); for (let i = 0; i < 8; i++) { const y = i * S / 8, h = g.createLinearGradient(0, y, 0, y + S / 8); h.addColorStop(0, 'rgba(30,20,12,0.5)'); h.addColorStop(0.5, 'rgba(150,110,76,0.2)'); h.addColorStop(1, 'rgba(30,20,12,0.5)'); g.fillStyle = h; g.fillRect(0, y, S, S / 8); } }),
  paving: () => layer(5, 'rgb(96,92,85)', (g, r) => { const w = S / 5, h = S / 10; for (let y = 0; y < 10; y++) for (let x = 0; x < 5; x++) { const t = 0.9 + r() * 0.18, x0 = x * w + (y % 2) * w / 2; g.fillStyle = `rgb(${150 * t | 0},${146 * t | 0},${138 * t | 0})`; g.fillRect(x0 + 1.5, y * h + 1.5, w - 3, h - 3); } speck(g, r, 9000, [146, 142, 134], 46, 1.6); blobs(g, r, 16, 70, 0.08); }),
  brick: () => layer(6, '#a89d8c', (g, r) => { const w = S / 12, h = S / 24; for (let y = 0; y < 24; y++) for (let x = 0; x < 12; x++) { const t = 0.78 + r() * 0.36, x0 = x * w + (y % 2) * w / 2; g.fillStyle = `rgb(${146 * t | 0},${74 * t | 0},${54 * t | 0})`; g.fillRect(x0 + 1.2, y * h + 1.2, w - 2.4, h - 2.4); } speck(g, r, 6000, [120, 70, 52], 60, 1.4); }),
  concrete: () => layer(7, 'rgb(130,132,130)', (g, r) => { speck(g, r, 12000, [130, 132, 130], 36, 2); blobs(g, r, 26, 100, 0.12); g.fillStyle = 'rgba(48,50,50,0.35)'; g.fillRect(0, 0, S, 2); g.fillRect(0, S / 2, S, 2); }),
  rock: () => layer(8, 'rgb(112,107,100)', (g, r) => { for (let i = 0; i < 700; i++) { const x = r() * S, y = r() * S, q = 8 + r() * 30, n = 5, a = r() * 6, d = r() - 0.5; g.fillStyle = d > 0 ? `rgba(178,170,156,${d * 0.3})` : `rgba(34,30,27,${-d * 0.3})`; g.beginPath(); for (let k = 0; k < n; k++) g.lineTo(x + Math.cos(a + k * 1.257) * q, y + Math.sin(a + k * 1.257) * q * 0.7); g.fill(); } speck(g, r, 9000, [110, 105, 98], 60, 1.6); }),
  // sampled 7 m wide: what must not be seen twice in a street
  cracks: () => layer(9, '#fff', (g, r) => { g.lineCap = 'round'; for (let i = 0; i < 6; i++) { let x = r() * S, y = r() * S, a = r() * 6.3; g.strokeStyle = `rgba(0,0,0,${0.45 + r() * 0.3})`; for (let s = 0; s < 26; s++) { g.lineWidth = 0.6 + r() * 1.1; a += (r() - 0.5) * 0.9; const nx = x + Math.cos(a) * 9, ny = y + Math.sin(a) * 9; g.beginPath(); g.moveTo(x, y); g.lineTo(nx, ny); g.stroke(); x = nx; y = ny; } } }),
};
let tex = null; export let ready = null;
export function groundTexture() {
  if (tex) return tex;
  const data = new Uint8Array(S * S * 4 * L.length);
  const put = (k, g) => data.set(g.getImageData(0, 0, S, S).data, S * S * 4 * LI[k]);
  for (const k in draws) put(k, draws[k]());
  tex = new THREE.DataArrayTexture(data, S, S, L.length);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true; tex.anisotropy = 8; tex.needsUpdate = true;
  ready = Promise.all([['grass', 'grass'], ['earth', 'dirt'], ['wood', 'planks']].map(([k, f]) => new Promise((ok) => { const i = new Image(); i.onload = () => { const c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d'); g.drawImage(i, 0, 0, S, S); put(k, g); tex.needsUpdate = true; ok(); }; i.src = `/textures/${f}.jpg`; })));
  return tex;
}
export function patch(mat) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.tiles = { value: groundTexture() };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>
      in vec3 lay; in vec2 edge; flat out vec3 vLay; out vec2 vEdge; out vec2 vG; flat out float vUp;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
      vLay = lay; vEdge = edge; vUp = abs(normal.y); vG = abs(normal.y) > .5 ? position.xz : abs(normal.x) > .5 ? position.zy : position.xy;`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      precision highp sampler2DArray;
      uniform sampler2DArray tiles; flat in vec3 vLay; in vec2 vEdge; in vec2 vG; flat in float vUp;
      float h2(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + vec2(1, 1)), f.x), f.y); }
      vec3 tile(float l, vec2 p, vec2 dx, vec2 dy, float big) {
        vec3 c = textureGrad(tiles, vec3(p / 2., l), dx / 2., dy / 2.).rgb;
        if (l < 2.5 || l == 4. || l == 9.) { // no pattern in it: a second look, turned and scaled, hides the repeat
          mat2 r = mat2(.8, .6, -.6, .8) * .73; vec2 q = r * p / 2. + .37;
          c = mix(c, textureGrad(tiles, vec3(q, l), r * dx / 2., r * dy / 2.).rgb, smoothstep(.35, .65, vn(p * .55 + 7.)));
        }
        if (l == 2. || l == 8.) c *= mix(1., textureGrad(tiles, vec3(p / 7., 11.), dx / 7., dy / 7.).r, smoothstep(.3, .5, vn(p * .13 + 3.)));
        return c * (l == 7. || l == 10. ? mix(.93, 1.07, big) : mix(.82, 1.16, big));
      }
      // hard things keep a crisp edge, what grows or rolls about does not
      float rough(float l) { return l == 0. || l == 1. || l == 4. || l == 6. ? 1. : 0.; }`)
      .replace('#include <map_fragment>', `
      { vec2 dx = dFdx(vG), dy = dFdy(vG);
        float big = vn(vG * .21) * .65 + vn(vG * .7 + 9.) * .35;
        vec3 c = tile(vLay.x, vG, dx, dy, big); float under = vLay.x;
        float fray = (vn(vG * 7.) - .5) * .22 + (vn(vG * 23.) - .5) * .12, px = max(length(dx), length(dy));
        if (vLay.y >= 0.) { float f = max(rough(under), rough(vLay.y)); float a = smoothstep(-px, px, vEdge.x + fray * f); if (a > 0.) c = mix(c, tile(vLay.y, vG, dx, dy, big), a); if (a > .5) under = vLay.y; }
        if (vLay.z >= 0.) { float f = max(rough(under), rough(vLay.z)); float a = smoothstep(-px, px, vEdge.y + fray * f); if (a > 0.) c = mix(c, tile(vLay.z, vG, dx, dy, big), a); }
        diffuseColor.rgb *= c; }`);
  };
  return mat;
}
// How deep the four corners of a cell lie inside each kind of cover, from the true lines
const ORDER = ['paving', 'gravel', 'asphalt', 'soil', 'line'];
export function coverField(layout, gx0, gz0, n) {
  const V = 0.5, W = n + 1, out = {}, x0 = gx0 * V, z0 = gz0 * V, x1 = x0 + n * V, z1 = z0 + n * V, m = 0.6;
  const arr = (k) => out[k] || (out[k] = new Float32Array(W * W).fill(-9));
  const band = (l, r, kind) => { for (let i = 1; i < l.p.length; i++) {
    const [ax, az] = l.p[i - 1], [bx, bz] = l.p[i];
    if (Math.max(ax, bx) + r + m < x0 || Math.min(ax, bx) - r - m > x1 || Math.max(az, bz) + r + m < z0 || Math.min(az, bz) - r - m > z1) continue;
    const a = arr(kind), dx = bx - ax, dz = bz - az, len = dx * dx + dz * dz || 1;
    for (let j = 0; j < W; j++) for (let k = 0; k < W; k++) { const x = x0 + k * V, z = z0 + j * V, t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len)), d = r - Math.hypot(x - ax - dx * t, z - az - dz * t); if (d > a[j * W + k]) a[j * W + k] = d; }
  } };
  for (const l of layout.lanes || []) { if (l.walk) band(l, l.w / 2 + l.walk, 'paving'); band(l, l.w / 2, l.kind); }
  for (const [a0, b0, a1, b1, kind] of layout.paint || []) {
    if (a1 + m < x0 || a0 - m > x1 || b1 + m < z0 || b0 - m > z1) continue;
    const a = arr(kind); for (let j = 0; j < W; j++) for (let k = 0; k < W; k++) { const x = x0 + k * V, z = z0 + j * V, d = Math.min(x - a0, a1 - x, z - b0, b1 - z); if (d > a[j * W + k]) a[j * W + k] = d; }
  }
  const kinds = ORDER.filter((k) => out[k]);
  return kinds.length ? (cx, cz) => { // the cell's bottom layer and up to two over it
    const c = [cz * W + cx, cz * W + cx + 1, (cz + 1) * W + cx, (cz + 1) * W + cx + 1];
    let base = 'grass'; const over = [];
    for (const k of kinds) { const d = c.map((i) => out[k][i]), lo = Math.min(...d), hi = Math.max(...d); if (hi < -0.2) continue; if (lo > 0.2) { base = k; over.length = 0; } else over.push([k, d]); }
    return { base, over: over.slice(-2) };
  } : null;
}
