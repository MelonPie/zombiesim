// The relief of the hard blocks (#81), worked out from their own pictures (tiles.js) so that it fits photo and
// drawing alike. Height is not brightness alone: mortar is lighter than bricks and would stand out. So the joints
// come from the pattern and lie deep, and the picture, without its large patches, only gives the grain in between.

export const RELIEF = ['wood', 'brick', 'paving', 'concrete', 'rock']; // the layers of the relief texture
const S = 512; // px for 2 m, as in tiles.js

// The photo of the planks has 14 rows of three boards, each a third of its width: where the joints of each row
// begin, in px. pieces.js and the shader count boards by the same numbers.
export const WOOD_JOINTS = [3, 88, 8, 91, 10, 87, 20, 102, 20, 107, 1, 88, 5, 132];
const COURSES = { brick: [12, 24], paving: [5, 10] }; // stones across and up in 2 m, every other row shifted by half

// `grain`: how high light and dark lie; `depth` of a joint and how `wide` its slope is, in px.
// Wood has shallow, thin joints: as deep as those of the bricks it was taken for masonry.
const SHAPE = {
  wood: { grain: 11, depth: 0.8, wide: 1.5 }, brick: { grain: 5, depth: 3, wide: 3.2 }, paving: { grain: 4, depth: 2.4, wide: 3.5 },
  concrete: { grain: 5, depth: 0, wide: 1 }, rock: { grain: 0, depth: 0, wide: 1 },
};

const mod = (v, m) => ((v % m) + m) % m;
const off = (v, m) => { v = mod(v, m); return Math.min(v, m - v); };
// px to the nearest joint
export function jointAt(name, x, y, size = S) {
  if (name === 'wood') {
    const h = size / 14, r = mod(Math.floor(y / h), 14);
    return Math.min(off(y, h), off(x - (WOOD_JOINTS[r] * size) / S, size / 3));
  }
  const c = COURSES[name];
  if (!c) return Infinity;
  const w = size / c[0], h = size / c[1], r = mod(Math.floor(y / h), 2);
  return Math.min(off(y, h), off(x - (r * w) / 2, w));
}

// the mean of the px within q, along rows and columns, `times` over; what leaves on one side comes in on the other
function blur(a, size, q, times) {
  for (let k = 0; k < times; k++) for (const [step, line] of [[1, size], [size, 1]]) {
    const b = new Float32Array(a.length);
    for (let j = 0; j < size; j++) {
      const o = j * line;
      let sum = 0;
      for (let i = -q; i <= q; i++) sum += a[o + mod(i, size) * step];
      for (let i = 0; i < size; i++) {
        b[o + i * step] = sum / (2 * q + 1);
        sum += a[o + ((i + q + 1) % size) * step] - a[o + ((i - q + size) % size) * step];
      }
    }
    a = b;
  }
  return a;
}

// Red and green: the slope along x and y, 128 is flat, 60 a px. Blue: 255 on a piece, 0 in the middle of a joint.
// `height`, in px, takes the place of the brightness (rock).
export function reliefOf(name, rgba, height = null, size = S) {
  const n = size * size, { grain, depth, wide } = SHAPE[name], h = new Float32Array(n), out = new Uint8Array(n * 4);
  if (height) {
    const q = blur(height, size, 1, 2);
    for (let i = 0; i < n; i++) h[i] = q[i] * 0.8;
  } else {
    for (let i = 0; i < n; i++) h[i] = (rgba[i * 4] * 0.3 + rgba[i * 4 + 1] * 0.6 + rgba[i * 4 + 2] * 0.1) / 255;
    const low = blur(h, size, 7, 2);
    for (let i = 0; i < n; i++) h[i] = (h[i] - low[i]) * grain;
  }
  for (let i = 2; i < out.length; i += 4) out[i] = out[i + 1] = 255;
  if (depth) for (let y = 0, i = 0; y < size; y++) for (let x = 0; x < size; x++, i++) {
    const q = Math.min(1, Math.max(0, (jointAt(name, x + 0.5, y + 0.5, size) - 0.6) / wide)), up = q * q * (3 - 2 * q);
    h[i] = h[i] * up + depth * up;
    out[i * 4 + 2] = Math.round(up * 255);
  }
  const slope = (d) => Math.max(0, Math.min(255, Math.round(128 + d * 30))); // half of 60: from two px on
  for (let y = 0, i = 0; y < size; y++) {
    const above = ((y + size - 1) % size) * size, below = ((y + 1) % size) * size;
    for (let x = 0; x < size; x++, i++) {
      out[i * 4] = slope(h[y * size + ((x + 1) % size)] - h[y * size + ((x + size - 1) % size)]);
      out[i * 4 + 1] = slope(h[below + x] - h[above + x]);
    }
  }
  return out;
}
