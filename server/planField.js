// How far it really is, inside a building that was drawn from a plan (shared/voxel.js). A maze
// of rooms and hallways defeats a search that is guided by the straight line. So for every goal
// the walking distances over the plan are worked out once, a cell a metre, both floors and the
// stairs, and the search (path.js) is led by them.

import { V, buildingAtCell } from '../shared/voxel.js';
import { LADDER, ZOMBIE } from '../shared/constants.js';

const KEEP = 24; // goals remembered per building
const SCALE = 1.85; // path cells per metre; 2 would be exact, a little less forgives the corners
const DIAG = Math.SQRT2;

const flat = (ax, az, bx, bz) => { const dx = Math.abs(ax - bx), dz = Math.abs(az - bz); return Math.max(dx, dz) + (DIAG - 1) * Math.min(dx, dz); };

// The fixed part: which cells are open, where stairs join the floors, where stairs and ladders
// lead out (`far`: what the climb is worth, in metres walked).
function gridOf(b) {
  const v = b.vox, W = v.nx >> 1, D = v.nz >> 1, L = v.plan.length, open = new Uint8Array(W * D * L), joins = new Map(), exits = [];
  for (let l = 0; l < L; l++) for (let j = 0; j < D; j++) for (let i = 0; i < W; i++) open[(l * D + j) * W + i] = v.plan[l][j][i] === '.' || v.plan[l][j][i] === 'c' ? 1 : 0;
  for (const s of v.stairs) {
    const l = [0, ...v.levels.map((x) => x.k)].indexOf(s.k0);
    for (let j = (s.gz0 - v.gz0) >> 1; j <= (s.gz1 - v.gz0) >> 1; j++) for (let i = (s.gx0 - v.gx0) >> 1; i <= (s.gx1 - v.gx0) >> 1; i++) {
      const a = (l * D + j) * W + i, b = a + W * D;
      open[a] = 1;
      if (!s.out) { if (open[b]) { joins.set(a, b); joins.set(b, a); } continue; }
      const end = { e: i === (s.gx1 - v.gx0) >> 1, w: i === (s.gx0 - v.gx0) >> 1, s: j === (s.gz1 - v.gz0) >> 1, n: j === (s.gz0 - v.gz0) >> 1 }[s.up];
      if (end) exits.push({ cell: a, x: (v.gx0 * V) + i + 0.5, z: (v.gz0 * V) + j + 0.5, far: 0 });
    }
  }
  const rows = [0, ...v.levels.map((x) => x.k)];
  for (const s of (b.ladders || []).filter((x) => x.out)) {
    const l = s.level || 0, x = b.pos.x + s.lx, z = b.pos.z + s.lz;
    exits.push({ cell: (l * D + Math.floor(z - v.gz0 * V)) * W + Math.floor(x - v.gx0 * V), x, z, far: ((v.surfaceVy - v.baseVy - rows[l]) * V / LADDER.CLIMB_SPEED) * ZOMBIE.CHASE_SPEED });
  }
  return { W, D, L, open, joins, exits };
}

// Distances in metres from everywhere to (tx,tz,ty). Closed shutters and bars are walls.
function fieldOf(world, b, grid, goal) {
  // a ladder out under a lid (server/story/lift.js) is no way out
  const shut = [...world.structures.values()].some((s) => s.type === 'ladder' && s.shut && s.buildingId === b.id);
  const v = b.vox, { W, D, L, joins } = grid, exits = grid.exits.filter((e) => !(shut && e.far)), open = grid.open.slice(), dist = new Float64Array(open.length).fill(Infinity); // full precision: rounded, the free step between two floors would look shorter for ever
  const cell = (x, z, y) => {
    const i = Math.floor(x - v.gx0 * V), j = Math.floor(z - v.gz0 * V), under = Math.round(y / V) - v.baseVy - 1;
    let l = L - 1;
    while (l > 0 && under < [0, ...v.levels.map((q) => q.k)][l]) l--;
    return i < 0 || j < 0 || i >= W || j >= D ? -1 : (l * D + j) * W + i;
  };
  for (const s of world.structures.values()) if (s.hp > 1e6 && !s.walk && s.y !== undefined) { const c = cell(s.x, s.z, s.y); if (c >= 0) open[c] = 0; }
  const heap = [], push = (c, d) => { // a small binary heap of [distance, cell]
    if (d >= dist[c]) return;
    dist[c] = d; let i = heap.length; heap.push([d, c]);
    while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; }
  };
  const pop = () => {
    const top = heap[0], last = heap.pop();
    if (heap.length) { heap[0] = last; let i = 0; for (;;) { let m = i; for (const c of [i * 2 + 1, i * 2 + 2]) if (c < heap.length && heap[c][0] < heap[m][0]) m = c; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } }
    return top;
  };
  if (goal.inside) { const c = cell(goal.x, goal.z, goal.y); if (c < 0) return null; push(c, 0); } else for (const e of exits) push(e.cell, e.far + flat(e.x, e.z, goal.x, goal.z));
  while (heap.length) {
    const [d, c] = pop();
    if (d > dist[c]) continue;
    const over = joins.get(c);
    if (over !== undefined && open[over]) push(over, d);
    const i = c % W, j = Math.floor(c / W) % D;
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      if ((!dx && !dz) || i + dx < 0 || j + dz < 0 || i + dx >= W || j + dz >= D) continue;
      const n = c + dz * W + dx;
      if (!open[n] || (dx && dz && (!open[c + dx] || !open[c + dz * W]))) continue;
      push(n, d + (dx && dz ? DIAG : 1));
    }
  }
  return { at: (x, z, y) => { const c = cell(x, z, y); return c < 0 ? Infinity : dist[c]; }, out: exits.map((e) => ({ x: e.x, z: e.z, d: dist[e.cell] + e.far })) };
}

// Lower bound in path cells from a place to the goal, or null where no plan is involved.
// `far(ax, az, bx, bz)`: metres between two places above ground.
export function planGuess(world, start, goal, far = flat) {
  const under = (p) => { const b = buildingAtCell(world.vctx, Math.floor(p.x / V), Math.floor(p.z / V)); return b?.vox.plan && b.vox.buried && p.y < (b.vox.surfaceVy + 1) * V - 0.3 ? b : null; };
  const to = under(goal), b = to || under(start);
  if (!b) return null;
  const c = (b.vox.plan && (world._fields ||= new Map()).get(b.id)) || { grid: gridOf(b), known: new Map() };
  world._fields.set(b.id, c);
  const stamp = world.structures.version || 0;
  if (c.stamp !== stamp) { c.stamp = stamp; c.known.clear(); }
  const key = `${Math.floor(goal.x)},${Math.floor(goal.z)},${Math.round(goal.y * 2)}`;
  let f = c.known.get(key);
  if (!f) {
    f = fieldOf(world, b, c.grid, { ...goal, inside: !!to });
    if (c.known.size >= KEEP) c.known.delete(c.known.keys().next().value);
    c.known.set(key, f);
  }
  if (!f) return null;
  const top = (b.vox.surfaceVy + 1) * V - 0.3;
  return (gx, gz, y) => {
    const x = (gx + 0.5) * V, z = (gz + 0.5) * V;
    let d = Infinity;
    if (y < top) {
      d = f.at(x, z, y);
      // beside a wall the metre one stands in may count as the wall
      if (d === Infinity) for (const [ox, oz] of [[0.6, 0], [-0.6, 0], [0, 0.6], [0, -0.6]]) d = Math.min(d, f.at(x + ox, z + oz, y));
    } else if (!to) d = far(x, z, goal.x, goal.z);
    else for (const e of f.out) d = Math.min(d, far(x, z, e.x, e.z) + e.d);
    return d === Infinity ? null : d * SCALE;
  };
}
