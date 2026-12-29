// Concrete and rock (#81), drawn in numbers alone and without a canvas: value noise and folded planes on a
// grid that wraps, so that left meets right and top meets bottom. The same picture every time.
// How the numbers were found: docs/superpowers/specs/2026-12-28-rough-walls-*.py

const rng = (a) => () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// adds soft noise of fx by fy cells, -0.5 to 0.5 times `much`, to `out`
function noise(r, S, fx, fy, much, out = new Float32Array(S * S)) {
  const g = new Float32Array(fx * fy), left = new Int32Array(S), right = new Int32Array(S), ease = new Float32Array(S);
  for (let i = 0; i < g.length; i++) g[i] = (r() - 0.5) * much;
  for (let x = 0; x < S; x++) { const p = (x / S) * fx, i = Math.floor(p), u = p - i; left[x] = i; right[x] = (i + 1) % fx; ease[x] = u * u * (3 - 2 * u); }
  const row = new Float32Array(fx);
  for (let y = 0; y < S; y++) {
    const q = (y / S) * fy, j = Math.floor(q), w = q - j, v = w * w * (3 - 2 * w), a = j * fx, b = ((j + 1) % fy) * fx;
    for (let i = 0; i < fx; i++) row[i] = g[a + i] * (1 - v) + g[b + i] * v;
    for (let x = 0; x < S; x++) out[y * S + x] += row[left[x]] + (row[right[x]] - row[left[x]]) * ease[x];
  }
  return out;
}

// Grain of many sizes, lighter patches with a ragged edge, small air holes.
export function drawConcrete(S = 512) {
  const r = rng(7), h = new Float32Array(S * S);
  for (const [fx, fy, much] of [[4, 4, 16], [9, 11, 14], [24, 20, 12], [60, 60, 10], [128, 128, 10], [256, 256, 12], [10, 90, 9]]) noise(r, S, fx, fy, much, h);
  const patch = noise(r, S, 31, 37, 0.5, noise(r, S, 7, 6, 1));
  for (let i = 0; i < h.length; i++) h[i] += 9 * clamp((patch[i] - 0.12) * 12, 0, 1);
  for (let n = 0; n < 150; n++) {
    const x = r() * S, y = r() * S, q = 0.7 + r() ** 3 * 3.2, deep = 28 + 20 * r();
    for (let v = Math.floor(y - q - 1); v <= y + q + 1; v++) for (let u = Math.floor(x - q - 1); u <= x + q + 1; u++)
      h[((v + S) % S) * S + ((u + S) % S)] -= clamp(q + 0.5 - Math.hypot(u - x, v - y), 0, 1) * deep;
  }
  const rgba = new Uint8ClampedArray(S * S * 4);
  for (let i = 0; i < h.length; i++) { rgba[i * 4] = h[i] + 131; rgba[i * 4 + 1] = h[i] + 132; rgba[i * 4 + 2] = h[i] + 129; rgba[i * 4 + 3] = 255; }
  return { rgba };
}

// one triangle, row by row
function flat(out, S, x0, y0, z0, x1, y1, z1, x2, y2, z2) {
  const den = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2);
  if (Math.abs(den) < 1e-6) return;
  const left = Math.floor(Math.min(x0, x1, x2)), right = Math.max(x0, x1, x2), bottom = Math.max(y0, y1, y2);
  for (let y = Math.floor(Math.min(y0, y1, y2)); y <= bottom; y++) for (let x = left; x <= right; x++) {
    const u = ((y1 - y2) * (x - x2) + (x2 - x1) * (y - y2)) / den, v = ((y2 - y0) * (x - x2) + (x0 - x2) * (y - y2)) / den, w = 1 - u - v;
    if (u >= -1e-6 && v >= -1e-6 && w >= -1e-6) out[(y % S) * S + (x % S)] = u * z0 + v * z1 + w * z2;
  }
}
// adds `f`, read `wx` and `wy` px beside each place, to `out`
function warped(f, S, wx, wy, much, out) {
  for (let y = 0, at = 0; y < S; y++) for (let x = 0; x < S; x++, at++) {
    const X = x + wx[at] + S, Y = y + wy[at] + S, i = Math.floor(X), j = Math.floor(Y), u = X - i, v = Y - j;
    const a = (j % S) * S, b = ((j + 1) % S) * S, k = i % S, l = (i + 1) % S;
    out[at] += much * ((f[a + k] * (1 - u) + f[a + l] * u) * (1 - v) + (f[b + k] * (1 - u) + f[b + l] * u) * v);
  }
}

// Corners at random places and heights with flat triangles between them: hard edges that meet without a step
// (with a step it looked like dried mud).
function folded(r, S, nx, ny) {
  const out = new Float32Array(S * S);
  const jx = [], jy = [], jz = [], flip = [];
  for (let i = 0; i < nx * ny; i++) { jx.push(r() * 0.75); jy.push(r() * 0.75); jz.push(r() - 0.5); flip.push(r() > 0.5); }
  const corner = (i, j) => { const k = (j % ny) * nx + (i % nx); return [((i + jx[k]) * S) / nx, ((j + jy[k]) * S) / ny, jz[k]]; };
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const a = corner(i, j), b = corner(i + 1, j), c = corner(i + 1, j + 1), d = corner(i, j + 1);
    for (const [[x0, y0, z0], [x1, y1, z1], [x2, y2, z2]] of flip[j * nx + i] ? [[a, b, c], [a, c, d]] : [[a, b, d], [b, c, d]]) {
      flat(out, S, x0, y0, z0, x1, y1, z1, x2, y2, z2);
    }
  }
  return out;
}

// Flat broken faces in three sizes. `height` in px of the picture; its relief is made from that (relief.js).
export function drawRock(S = 512) {
  const r = rng(5), n = S * S, height = new Float32Array(n);
  const wx = noise(r, S, 31, 31, 3.6, noise(r, S, 7, 7, 9)), wy = noise(r, S, 31, 31, 3.6, noise(r, S, 7, 7, 9)); // edges are not ruled
  for (const [size, much] of [[6, 34], [15, 13], [36, 5]]) warped(folded(r, S, size, size), S, wx, wy, much, height);
  const fine = noise(r, S, 256, 256, 1.1, noise(r, S, 128, 128, 1.3, noise(r, S, 64, 64, 1.4))), patch = noise(r, S, 9, 8, 0.6, noise(r, S, 4, 3, 1));
  let sum = 0, sq = 0;
  for (const h of height) { sum += h; sq += h * h; }
  const spread = Math.sqrt(sq / n - (sum / n) ** 2), rgba = new Uint8ClampedArray(n * 4);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = y * S + x, up = height[((y + S - 1) % S) * S + x], down = height[((y + 1) % S) * S + x], left = height[y * S + ((x + S - 1) % S)], right = height[y * S + ((x + 1) % S)];
    const lit = clamp((up - down) * 0.25 + (right - left) * 0.125, -0.8, 0.8);
    const v = 104 * (1 + 0.2 * lit + 0.14 * patch[i]) + (height[i] / spread) * 4 + fine[i] * 4;
    rgba[i * 4] = v * 1.05; rgba[i * 4 + 1] = v; rgba[i * 4 + 2] = v * 0.93; rgba[i * 4 + 3] = 255;
  }
  for (let i = 0; i < n; i++) height[i] += fine[i];
  return { rgba, height };
}
