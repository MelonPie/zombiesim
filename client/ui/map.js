import { Explored, mapBounds, SIGHT } from './explored.js';
import { terrainHeight } from '@shared/terrain.js';
import { localToWorld } from '@shared/worldgen.js';
import { WATER } from '@shared/constants.js';

// The map (M): a muddy sheet of paper. Grey where you have never been, drawn in where
// you have. North (-z) is up. It leaves the mouse and the keys alone, so you can walk
// with the map in your hands; attacking puts it away.

const GRID = 4; // metres between terrain samples for the contour lines
const CONTOUR = 1; // metres of height between them
const ZOOM_MAX = 6;
const INK = '#2b1d10';
const REDRAW = 120; // ms between redraws while it is open

const rngOf = (n) => () => { n = (Math.imul(n, 1664525) + 1013904223) >>> 0; return n / 2 ** 32; };
const sheet = (w, h = w) => Object.assign(document.createElement('canvas'), { width: w, height: h });

// Smooth noise, 0..1, n x n, tiling, a few octaves.
function noise(n, cells, octaves, rnd) {
  const out = new Float32Array(n * n);
  let amp = 1, sum = 0;
  for (let o = 0; o < octaves; o++, cells *= 2, amp /= 2) {
    const g = Float32Array.from({ length: cells * cells }, rnd);
    sum += amp;
    for (let y = 0; y < n; y++) {
      const v = (y / n) * cells, y0 = v | 0, y1 = (y0 + 1) % cells, fy = (v - y0) ** 2 * (3 - 2 * (v - y0));
      for (let x = 0; x < n; x++) {
        const u = (x / n) * cells, x0 = u | 0, x1 = (x0 + 1) % cells, fx = (u - x0) ** 2 * (3 - 2 * (u - x0));
        const a = g[y0 * cells + x0] * (1 - fx) + g[y0 * cells + x1] * fx;
        const b = g[y1 * cells + x0] * (1 - fx) + g[y1 * cells + x1] * fx;
        out[y * n + x] += (a * (1 - fy) + b * fy) * amp;
      }
    }
  }
  for (let i = 0; i < out.length; i++) out[i] /= sum;
  return out;
}

// Plain paper in a base colour: blotches and fibres.
function paper(n, rgb, blotch, rnd) {
  const c = sheet(n), g = c.getContext('2d'), img = g.createImageData(n, n);
  for (let i = 0; i < n * n; i++) {
    const k = 1 + (blotch[i] - 0.5) * 0.42 + (rnd() - 0.5) * 0.07;
    for (let j = 0; j < 3; j++) img.data[i * 4 + j] = rgb[j] * k;
    img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return c;
}

// The mud on the unknown parts. It is wiped off together with the grey (report atl22).
function mudLayer(n, rnd) {
  const c = sheet(n), g = c.getContext('2d'), img = g.createImageData(n, n);
  const smear = noise(n, 5, 5, rnd);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x;
    // mud: thick in two corners, thin elsewhere
    const d1 = Math.hypot(x / n - 0.02, y / n - 0.97), d2 = Math.hypot(x / n - 0.99, y / n - 0.1);
    const near = Math.max(0, 1 - d1 / 0.5) * 0.34 + Math.max(0, 1 - d2 / 0.4) * 0.3;
    const mud = Math.max(0, Math.min(1, (smear[i] + near - 0.69) * 9));
    const lit = 0.75 + (smear[i] - smear[Math.min(n * n - 1, i + n + 1)]) * 14; // a little relief
    img.data[i * 4] = 74 * lit; img.data[i * 4 + 1] = 50 * lit; img.data[i * 4 + 2] = 28 * lit;
    img.data[i * 4 + 3] = mud * 0.9 * 255;
  }
  g.putImageData(img, 0, 0);
  // splashes: a blob with droplets flung off it
  for (let s = 0; s < 9; s++) {
    const x = rnd() * n, y = rnd() * n, r = n * (0.006 + rnd() * 0.013), way = rnd() * 6.28;
    const tone = 0.85 + rnd() * 0.3;
    g.fillStyle = `rgba(${70 * tone},${48 * tone},${27 * tone},${0.6 + rnd() * 0.3})`;
    g.beginPath();
    for (let a = 0; a < 6.3; a += 0.45) g.lineTo(x + Math.cos(a) * r * (0.7 + rnd() * 0.6), y + Math.sin(a) * r * (0.7 + rnd() * 0.6));
    g.fill();
    for (let d = 0; d < 14; d++) {
      const a = way + (rnd() - 0.5) * 1.5, f = r * (1.5 + rnd() * 7);
      g.beginPath(); g.arc(x + Math.cos(a) * f, y + Math.sin(a) * f, r * 0.28 * rnd(), 0, 7); g.fill();
    }
  }
  return c;
}

// What stays on the sheet for good: grubby edges and fold lines.
function wear(n, blotch, rnd) {
  const c = sheet(n), g = c.getContext('2d'), img = g.createImageData(n, n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x, rim = Math.max(0, 1 - Math.min(x, y, n - 1 - x, n - 1 - y) / n / 0.1);
    img.data[i * 4] = 52; img.data[i * 4 + 1] = 35; img.data[i * 4 + 2] = 20;
    img.data[i * 4 + 3] = rim * rim * 0.5 * (0.5 + blotch[i]) * 255;
  }
  g.putImageData(img, 0, 0);
  // folded twice each way and carried in a pocket
  for (const at of [1 / 3, 2 / 3]) for (const turn of [0, 1]) {
    g.save();
    if (turn) g.transform(0, 1, 1, 0, 0, 0);
    const p = at * n;
    for (const [off, col] of [[-1.2, 'rgba(40,28,14,0.34)'], [0.6, 'rgba(255,246,220,0.3)']]) {
      g.strokeStyle = col; g.lineWidth = n / 600; g.beginPath();
      for (let q = 0; q <= n; q += n / 40) g.lineTo(p + off + (rnd() - 0.5) * 1.6, q);
      g.stroke();
    }
    const shade = g.createLinearGradient(p - n * 0.03, 0, p + n * 0.03, 0);
    shade.addColorStop(0, 'rgba(40,28,14,0)'); shade.addColorStop(0.5, 'rgba(40,28,14,0.16)'); shade.addColorStop(0.52, 'rgba(40,28,14,0)');
    g.fillStyle = shade; g.fillRect(p - n * 0.03, 0, n * 0.06, n);
    g.restore();
  }
  return c;
}

// The sheet's torn outline, in 0..1.
function tornEdge(rnd) {
  const p = [], in_ = () => 0.006 + rnd() * 0.009 + (rnd() < 0.05 ? rnd() * 0.022 : 0);
  const N = 70;
  for (let i = 0; i < N; i++) p.push([i / N, in_()]);
  for (let i = 0; i < N; i++) p.push([1 - in_(), i / N]);
  for (let i = N; i > 0; i--) p.push([i / N, 1 - in_()]);
  for (let i = N; i > 0; i--) p.push([in_(), i / N]);
  return p;
}

export class MapView {
  constructor(worldView, entityView) {
    this.world = worldView;
    this.entities = entityView;
    this.open = false;
    this.zoom = 1;
    this.explored = null;
    this.whole = false; // everything drawn in (the Romero menu); `explored` knows nothing of it
    this.el = document.createElement('div');
    this.el.id = 'map';
    this.el.className = 'hidden';
    this.el.innerHTML = '<canvas></canvas><div class="map-hint"><b>M</b> put away &bull; scroll to zoom</div>';
    document.body.appendChild(this.el);
    this.canvas = this.el.querySelector('canvas');
    window.addEventListener('pagehide', () => this.explored?.save());
    window.addEventListener('resize', () => { if (this.open) this._resize(); });
  }

  // Once the world is known. `name` keeps two players on one computer apart.
  setWorld(layout, name) {
    this.explored?.save();
    this.layout = layout;
    this.explored = new Explored(localStorage, `zs_map:${layout.mode}:${name}`, layout.seed, layout.born || 0);
    this.trees = this.world.treeView?.trees || [];
    this.bounds = mapBounds(this.world.buildingList, this.trees, layout.mode === 'horde' ? 90 : null, undefined, layout.bounds);
    this.lines = null;
    this.stale = true;
    // a third of a second of painting: now, while joining, not at the first M
    this._textures();
    this._terrain();
  }

  // Every frame, with where the player stands (null: no body, nothing to explore).
  update(pos) {
    if (!this.explored) return;
    const now = performance.now();
    if (pos && this.explored.visit(pos.x, pos.z)) this.stale = true;
    if (now - (this._savedAt || 0) > 3000) { this._savedAt = now; this.explored.save(); }
    if (this.open && now - (this._drawnAt || 0) > REDRAW) { this._drawnAt = now; this._draw(pos); }
  }

  setWhole(on) {
    if (on === this.whole) return;
    this.whole = on;
    this.stale = true;
  }

  toggle() { if (this.open) this.close(); else this.show(); }

  show() {
    if (this.open || !this.explored) return;
    this.open = true;
    this.el.classList.remove('hidden');
    this._resize();
  }

  close() {
    if (!this.open) return;
    this.open = false;
    this.el.classList.add('hidden');
  }

  scroll(deltaY) {
    this.zoom = Math.max(1, Math.min(ZOOM_MAX, this.zoom * (deltaY < 0 ? 1.25 : 0.8)));
    if (this.zoom < 1.05) this.zoom = 1;
    this._drawnAt = 0;
  }

  _resize() {
    const css = Math.floor(Math.min(innerHeight * 0.92, innerWidth * 0.92));
    const n = Math.round(css * Math.min(devicePixelRatio || 1, 1.5));
    this.canvas.style.width = this.canvas.style.height = css + 'px';
    if (this.canvas.width !== n) { this.canvas.width = this.canvas.height = n; this.layer = null; }
    this.stale = true;
    this._drawnAt = 0;
  }

  // ---- drawing ----

  _textures() {
    if (this.tex) return this.tex;
    const n = 768, rnd = rngOf(7), blotch = noise(n, 4, 5, rnd);
    const blob = sheet(128), g = blob.getContext('2d'); // what one visited spot uncovers
    const soft = g.createRadialGradient(64, 64, 40, 64, 64, 60);
    soft.addColorStop(0, '#000'); soft.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = soft; g.beginPath();
    for (let a = 0; a < 6.28; a += 0.2) { const r = 50 + rnd() * 13; g.lineTo(64 + Math.cos(a) * r, 64 + Math.sin(a) * r); }
    g.fill();
    return (this.tex = {
      grey: paper(n, [133, 130, 124], blotch, rnd), warm: paper(n, [206, 180, 134], blotch, rnd),
      mud: mudLayer(n, rnd), wear: wear(n, blotch, rnd), edge: tornEdge(rnd), blob,
    });
  }

  // Contour lines and shores, in world metres: marching squares over the terrain.
  _terrain() {
    if (this.lines) return this.lines;
    const { x: x0, z: z0, size } = this.bounds, { seed } = this.layout, terrain = { ...this.layout.terrain, basins: undefined }; // ponds are drawn on their own, no height lines in them
    const n = Math.ceil(size / GRID) + 1, h = new Float32Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) h[j * n + i] = terrainHeight(x0 + i * GRID, z0 + j * GRID, seed, terrain);
    const thin = new Path2D(), thick = new Path2D(), water = new Path2D(), shore = new Path2D();
    const corner = [[0, 0], [1, 0], [1, 1], [0, 1]];
    for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) {
      const v = corner.map(([a, b]) => h[(j + b) * n + i + a]);
      const at = (k, level) => { // the crossing on the side from corner k to the next
        const [a, b] = corner[k], [c, d] = corner[(k + 1) % 4], t = (level - v[k]) / (v[(k + 1) % 4] - v[k]);
        return [x0 + (i + a + (c - a) * t) * GRID, z0 + (j + b + (d - b) * t) * GRID];
      };
      const crossing = (level) => [0, 1, 2, 3].filter((k) => (v[k] < level) !== (v[(k + 1) % 4] < level));
      const line = (path, level) => {
        const c = crossing(level);
        for (let q = 0; q + 1 < c.length; q += 2) { path.moveTo(...at(c[q], level)); path.lineTo(...at(c[q + 1], level)); }
      };
      const lo = Math.min(...v), hi = Math.max(...v);
      for (let l = Math.ceil(lo / CONTOUR) * CONTOUR; l <= hi; l += CONTOUR) {
        if (l > WATER.LEVEL) line(Math.round(l / CONTOUR) % 3 ? thin : thick, l + 1e-4);
      }
      if (lo < WATER.LEVEL) {
        line(shore, WATER.LEVEL);
        let started = false;
        const to = (p) => { if (started) water.lineTo(...p); else water.moveTo(...p); started = true; };
        for (let k = 0; k < 4; k++) {
          const [a, b] = corner[k];
          if (v[k] < WATER.LEVEL) to([x0 + (i + a) * GRID, z0 + (j + b) * GRID]);
          if ((v[k] < WATER.LEVEL) !== (v[(k + 1) % 4] < WATER.LEVEL)) to(at(k, WATER.LEVEL));
        }
        water.closePath();
      }
    }
    return (this.lines = { thin, thick, water, shore });
  }

  // Which part of the world is on the sheet: all of it, or closer in around the player.
  _view(pos) {
    const b = this.bounds, size = b.size / this.zoom;
    const at = (v, from) => {
      const inside = Math.max(from, Math.min(from + b.size - size, v - size / 2));
      // outside the mapped land the sheet moves along
      return Math.max(v - size * 0.94, Math.min(v - size * 0.06, inside));
    };
    const c = pos || { x: b.x + b.size / 2, z: b.z + b.size / 2 };
    return { x: at(c.x, b.x), z: at(c.z, b.z), size };
  }

  // Everything but the people: redrawn only when something on it changed.
  _drawLayer(view) {
    const n = this.canvas.width, tex = this._textures(), s = n / view.size;
    this.layer ??= sheet(n);
    this.ink ??= sheet(n);
    if (this.ink.width !== n) this.ink.width = this.ink.height = n;
    const g = this.ink.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, n, n);
    g.globalCompositeOperation = 'source-over';
    // 1. where you have been
    const r = SIGHT * 1.22;
    if (this.whole) { g.fillStyle = INK; g.fillRect(0, 0, n, n); }
    else for (const p of this.explored.points()) {
      const px = (p.x - view.x) * s, pz = (p.z - view.z) * s, q = r * s;
      if (px < -q || pz < -q || px > n + q || pz > n + q) continue;
      const turn = Math.sin(p.x * 12.9 + p.z * 78.2) * 3;
      g.setTransform(Math.cos(turn), Math.sin(turn), -Math.sin(turn), Math.cos(turn), px, pz);
      g.drawImage(tex.blob, -q, -q, q * 2, q * 2);
    }
    // 2. clean paper there, and the drawing on it
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = 'source-in';
    g.drawImage(tex.warm, 0, 0, n, n);
    g.globalCompositeOperation = 'source-atop';
    g.setTransform(s, 0, 0, s, -view.x * s, -view.z * s);
    this._drawWorld(g, s);
    // 3. the sheet
    const o = this.layer.getContext('2d');
    o.setTransform(1, 0, 0, 1, 0, 0);
    o.clearRect(0, 0, n, n);
    o.save();
    o.beginPath();
    for (const [x, y] of tex.edge) o.lineTo(x * n, y * n);
    o.clip();
    o.drawImage(tex.grey, 0, 0, n, n);
    o.drawImage(tex.mud, 0, 0, n, n);
    o.drawImage(this.ink, 0, 0);
    this._drawLabels(o, view, s);
    o.drawImage(tex.wear, 0, 0, n, n);
    this._drawCompass(o, n);
    o.restore();
  }

  _drawWorld(g, s) {
    const px = 1 / s, t = this._terrain(); // px: one pixel in metres
    g.lineCap = g.lineJoin = 'round';
    g.fillStyle = 'rgba(74,104,112,0.62)'; g.fill(t.water);
    g.strokeStyle = 'rgba(38,56,62,0.9)'; g.lineWidth = 1.8 * px; g.stroke(t.shore);
    g.strokeStyle = 'rgba(96,66,34,0.26)'; g.lineWidth = px; g.stroke(t.thin);
    g.strokeStyle = 'rgba(96,66,34,0.5)'; g.lineWidth = 1.4 * px; g.stroke(t.thick);
    // fields, ponds, roads and tracks: a brown line on both sides, the paper showing between them
    for (const [x0, z0, x1, z1, kind] of this.layout.paint || []) if (kind === 'soil') { g.fillStyle = 'rgba(96,66,34,0.3)'; g.fillRect(x0, z0, x1 - x0, z1 - z0); }
    for (const w of this.layout.waters || []) { g.beginPath(); g.ellipse(w.x, w.z, w.rx, w.rz, 0, 0, 7); g.fillStyle = 'rgba(74,104,112,0.62)'; g.fill(); g.strokeStyle = 'rgba(38,56,62,0.9)'; g.lineWidth = 1.8 * px; g.stroke(); }
    const ways = (this.layout.lanes || []).filter((l) => l.kind !== 'line'), trace = (l) => { g.beginPath(); l.p.forEach(([x, z], i) => (i ? g.lineTo(x, z) : g.moveTo(x, z))); g.stroke(); };
    g.strokeStyle = 'rgba(74,50,28,0.85)';
    for (const l of ways) if (!l.track) { g.lineWidth = Math.max(l.w, 5 * px); trace(l); }
    g.strokeStyle = '#d9c08d';
    for (const l of ways) if (!l.track) { g.lineWidth = Math.max(l.w, 5 * px) - 2.4 * px; trace(l); }
    g.strokeStyle = 'rgba(96,66,34,0.75)'; g.lineWidth = 1.6 * px; g.setLineDash([3.2, 2.4]);
    for (const l of ways) if (l.track) trace(l);
    g.setLineDash([]);
    // pines
    const felled = this.world.treeView?.hidden;
    g.beginPath();
    for (const tree of this.trees) {
      if (felled?.has(tree.id)) continue;
      const k = Math.max(2.1 * tree.scale, 4 * px);
      g.moveTo(tree.x - k * 0.7, tree.z + k * 0.6); g.lineTo(tree.x, tree.z - k); g.lineTo(tree.x + k * 0.7, tree.z + k * 0.6);
      g.closePath();
    }
    g.fillStyle = 'rgba(62,74,38,0.55)'; g.fill();
    g.strokeStyle = 'rgba(38,44,20,0.75)'; g.lineWidth = px; g.stroke();
    // houses: hatched, a gap where the door is, green when they are safe
    for (const b of this.world.buildingList) {
      const { w, d } = b.size, safe = this.world.buildings[b.id]?.safety === 'safe';
      const corner = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, c]) => localToWorld(b, (a * w) / 2, (c * d) / 2));
      const path = new Path2D();
      corner.forEach((c, i) => (i ? path.lineTo(c.x, c.z) : path.moveTo(c.x, c.z)));
      path.closePath();
      g.fillStyle = safe ? 'rgba(88,116,54,0.6)' : 'rgba(120,52,32,0.42)'; g.fill(path);
      g.save(); g.clip(path); g.beginPath();
      const reach = w + d;
      for (let k = -reach; k < reach; k += Math.max(1.6, 4 * px)) {
        g.moveTo(b.pos.x + k - reach, b.pos.z - reach); g.lineTo(b.pos.x + k + reach, b.pos.z + reach);
      }
      g.strokeStyle = 'rgba(43,29,16,0.35)'; g.lineWidth = 0.8 * px; g.stroke(); g.restore();
      g.strokeStyle = INK; g.lineWidth = Math.max(0.45, 1.8 * px); g.stroke(path);
      const doors = b.doors?.map((o) => (o.axis === 'z' ? { lx: 0, lz: (o.side * d) / 2 } : { lx: (o.side * w) / 2, lz: 0 }));
      for (const at of doors || (b.door ? [b.door] : [])) {
        const p = localToWorld(b, at.lx, at.lz);
        g.fillStyle = '#e0c894'; g.beginPath(); g.arc(p.x, p.z, Math.max(0.8, 1.8 * px), 0, 7); g.fill();
      }
    }
    // what people built
    g.fillStyle = INK;
    for (const st of Object.values(this.world.structureData)) {
      if (st.town || st.type === 'torch' || st.type === 'ladder' || st.type === 'lamp') continue;
      const k = Math.max(st.type === 'tower' ? 1.6 : 0.8, (st.type === 'tower' ? 3 : 1.3) * px);
      g.fillRect(st.x - k / 2, st.z - k / 2, k, k);
    }
  }

  _drawLabels(g, view, s) {
    const n = this.canvas.width;
    g.textAlign = 'center';
    for (const c of this.layout.cities || []) {
      const top = Math.min(...c.buildings.map((b) => b.pos.z - 14));
      if (!c.name || (!this.whole && !c.buildings.some((b) => this.explored.knows(b.pos.x, b.pos.z)))) continue;
      const mid = c.buildings.reduce((m, b) => m + b.pos.x, 0) / c.buildings.length;
      const x = (mid - view.x) * s, y = (top - view.z) * s;
      g.font = `italic bold ${Math.round(n * 0.026)}px Georgia, 'Times New Roman', serif`;
      g.lineWidth = n * 0.006; g.strokeStyle = 'rgba(206,180,134,0.75)'; g.strokeText(c.name, x, y);
      g.fillStyle = INK; g.fillText(c.name, x, y);
    }
  }

  _drawCompass(g, n) {
    const x = n * 0.93, y = n * 0.915, r = n * 0.03;
    g.save(); g.translate(x, y);
    g.strokeStyle = g.fillStyle = 'rgba(43,29,16,0.85)'; g.lineWidth = n / 600;
    g.beginPath(); g.arc(0, 0, r * 0.8, 0, 7); g.stroke();
    g.beginPath(); g.moveTo(0, -r * 1.3); g.lineTo(r * 0.28, 0); g.lineTo(-r * 0.28, 0); g.fill();
    g.beginPath(); g.moveTo(0, r * 1.3); g.lineTo(r * 0.28, 0); g.lineTo(-r * 0.28, 0); g.closePath(); g.stroke();
    g.font = `bold ${Math.round(r * 0.9)}px Georgia, serif`; g.textAlign = 'center';
    g.fillText('N', 0, -r * 1.5);
    g.restore();
  }

  _draw(pos) {
    const view = this._view(pos), n = this.canvas.width, s = n / view.size;
    // the layer also shows things that change on their own: look again every 2 seconds
    const now = performance.now(), was = this.drawn;
    const moved = !was || was.size !== view.size || Math.hypot(was.x - view.x, was.z - view.z) * s > 0.5;
    if (!this.layer || this.stale || moved || now - this._layerAt > 2000) {
      this._drawLayer(view);
      this.stale = false; this.drawn = view; this._layerAt = now;
    }
    const g = this.canvas.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, n, n);
    g.drawImage(this.layer, 0, 0);
    const u = n / 700, spot = (x, z) => [(x - view.x) * s, (z - view.z) * s];
    g.font = `bold ${Math.round(11 * u)}px Georgia, serif`; g.textAlign = 'center';
    const me = this.entities.localId;
    for (const { data, group } of this.entities.humans.values()) {
      if (data.id === me || !(data.faction || data.controlled)) continue;
      const [x, y] = spot(group.position.x, group.position.z);
      g.fillStyle = data.controlled ? '#1f4e79' : '#3c5a1e'; g.strokeStyle = '#f0dcae'; g.lineWidth = 1.4 * u;
      g.beginPath(); g.arc(x, y, (data.controlled ? 5 : 3.6) * u, 0, 7); g.fill(); g.stroke();
      if (data.controlled) { g.lineWidth = 3 * u; g.strokeText(data.name, x, y - 8 * u); g.fillText(data.name, x, y - 8 * u); }
    }
    if (pos) {
      const [x, y] = spot(pos.x, pos.z);
      g.save(); g.translate(x, y); g.rotate(Math.PI - (pos.yaw || 0));
      g.beginPath(); g.moveTo(0, -11 * u); g.lineTo(7 * u, 8 * u); g.lineTo(0, 4 * u); g.lineTo(-7 * u, 8 * u); g.closePath();
      g.fillStyle = '#a3170f'; g.strokeStyle = '#f0dcae'; g.lineWidth = 1.8 * u; g.lineJoin = 'round'; g.stroke(); g.fill();
      g.restore();
    }
  }
}
