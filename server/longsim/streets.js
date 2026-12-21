// Long ways through the town go along its streets (shared/town.js). One path search across
// ninety metres of houses, gardens and the park floods its budget long before it arrives;
// from corner to corner of a street there is hardly anything in the way. So a walk that is
// far is led from the corner nearest to the walker to the one nearest to the goal, and only
// the last bit is searched.

import { TOWN } from '../../shared/town.js';
import { SIM } from '../../shared/longsimDefs.js';

const FAR = 30; // m: closer than this, straight on (the path search does the rest)
const REACHED = 3.5; // m: a corner one is this close to is behind one

export class Streets {
  constructor() {
    const { CROSS, END } = TOWN, nodes = [], edges = [];
    const at = (x, z) => { let i = nodes.findIndex((n) => n.x === x && n.z === z); if (i < 0) { i = nodes.length; nodes.push({ x, z }); edges.push([]); } return i; };
    const link = (a, b) => { const d = Math.hypot(nodes[a].x - nodes[b].x, nodes[a].z - nodes[b].z); edges[a].push([b, d]); edges[b].push([a, d]); };
    const chain = (pts) => { for (let k = 1; k < pts.length; k++) link(at(...pts[k - 1]), at(...pts[k])); };
    const R = 25, ring = [[0, -R], [24, -R], [24, 0], [24, R], [0, R], [-24, R], [-24, 0], [-24, -R], [0, -R]];
    chain(ring); // round the walls of the home, outside the traps
    for (const s of [-1, 1]) chain([[0, s * R], [0, s * 34], [0, s * CROSS], [0, s * 56], [0, s * 68], [0, s * 80], [0, s * (END - 4)]]); // the main street
    for (const C of [-CROSS, CROSS]) { const xs = []; for (let x = -84; x <= 84; x += 12) xs.push([x, C]); chain(xs); } // the cross streets
    for (const s of [-1, 1]) for (const C of [-CROSS, CROSS]) chain([[s * 24, Math.sign(C) * R], [s * 24, C]]);
    chain([[-24, 0], [-55, 0]]); chain([[24, 0], [56, 0]]); // into the park, into the wood
    this.nodes = nodes; this.edges = edges; this.cache = new Map();
    this.gates = [at(0, -R), at(0, R)];
  }

  nearest(x, z) {
    let best = 0, bd = Infinity;
    this.nodes.forEach((n, i) => { const d = (n.x - x) ** 2 + (n.z - z) ** 2; if (d < bd) { bd = d; best = i; } });
    return best;
  }

  // The corners from a to b (Dijkstra; the graph has fifty of them).
  route(a, b) {
    const key = a * 1000 + b;
    let r = this.cache.get(key);
    if (r) return r;
    const dist = this.nodes.map(() => Infinity), prev = this.nodes.map(() => -1), done = new Set();
    dist[a] = 0;
    while (done.size < this.nodes.length) {
      let u = -1;
      for (let i = 0; i < dist.length; i++) if (!done.has(i) && (u < 0 || dist[i] < dist[u])) u = i;
      if (u < 0 || dist[u] === Infinity || u === b) break;
      done.add(u);
      for (const [v, d] of this.edges[u]) if (dist[u] + d < dist[v]) { dist[v] = dist[u] + d; prev[v] = u; }
    }
    r = [];
    for (let u = b; u >= 0; u = prev[u]) r.unshift(u);
    this.cache.set(key, r);
    return r;
  }

  // Where somebody at h going to (tx, tz) heads for next, or null: close enough to go
  // straight, or still inside the walls (the gates come first: Sim.gateOnTheWay).
  via(h, tx, tz) {
    if (Math.hypot(h.x - tx, h.z - tz) < FAR || Math.max(Math.abs(h.x), Math.abs(h.z)) < SIM.OUTER + 3) return null;
    const a = this.nearest(h.x, h.z);
    // home: by the gate that is on the way
    const b = Math.max(Math.abs(tx), Math.abs(tz)) < TOWN.YARD ? this.gates.reduce((p, q) => (this.length(a, q) < this.length(a, p) ? q : p)) : this.nearest(tx, tz);
    if (a === b) return null;
    // a corner is behind one once one is close to it, or already on the way to the next:
    // without the second, they turned back to it at REACHED and forth again, for ever
    const r = this.route(a, b), N = this.nodes, d = (p, q) => Math.hypot(p.x - q.x, p.z - q.z);
    let k = 0;
    while (k + 1 < r.length && (d(h, N[r[k]]) < REACHED || d(h, N[r[k + 1]]) < d(N[r[k]], N[r[k + 1]]))) k++;
    const n = N[r[k]];
    if (d(h, n) < REACHED) return null;
    return r[k] === b && Math.hypot(h.x - tx, h.z - tz) < d(n, { x: tx, z: tz }) ? null : n;
  }

  length(a, b) { const r = this.route(a, b); let d = 0; for (let k = 1; k < r.length; k++) d += Math.hypot(this.nodes[r[k]].x - this.nodes[r[k - 1]].x, this.nodes[r[k]].z - this.nodes[r[k - 1]].z); return d; }
}
