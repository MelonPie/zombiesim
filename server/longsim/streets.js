// Long ways through the town go along its streets (shared/town.js). One path search across
// ninety metres of houses, gardens and the park floods its budget long before it arrives;
// from corner to corner of a street there is hardly anything in the way. So a walk that is
// far is led from the corner nearest to the walker to the one nearest to the goal, and only
// the last bit is searched.

import { STEP } from '../../shared/town.js';
import { yardOfWorld, gateAt } from './plans.js';
import { insidePoly, polyDist } from './defence.js';

const FAR = 30; // m: closer than this, straight on (the path search does the rest)
const REACHED = 3.5; // m: a corner one is this close to is behind one

export class Streets {
  // `layout`: the town's, with its `streets` ([x0, z0, x1, z1] meeting at their ends) and `yard`
  constructor(layout = {}) {
    const nodes = [], edges = [], index = new Map();
    const at = (x, z) => { const k = `${x.toFixed(2)},${z.toFixed(2)}`; let i = index.get(k); if (i === undefined) { i = nodes.length; index.set(k, i); nodes.push({ x, z }); edges.push([]); } return i; };
    const link = (a, b) => { if (a === b || edges[a].some(([k]) => k === b)) return; const d = Math.hypot(nodes[a].x - nodes[b].x, nodes[a].z - nodes[b].z); edges[a].push([b, d]); edges[b].push([a, d]); };
    for (const [x0, z0, x1, z1] of layout.streets || []) {
      const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / STEP));
      let prev = at(x0, z0);
      for (let k = 1; k <= n; k++) { const i = at(+(x0 + ((x1 - x0) * k) / n).toFixed(2), +(z0 + ((z1 - z0) * k) / n).toFixed(2)); link(prev, i); prev = i; }
    }
    this.nodes = nodes; this.edges = edges; this.cache = new Map();
    this.yard = yardOfWorld({ layout });
    this.gates = [];
  }
  at(x, z) { return insidePoly(this.yard.plot, x, z); } // on their own ground
  // The gates of the wall (plans.js), where they come out: 2 m off the plot.
  setGates(gates) {
    const on = (p) => this.at(p.x, p.z) || polyDist(this.yard.plot, p.x, p.z) < 2;
    this.gates = this.nodes.length ? gates.map((g) => { let d = 0, p = g; while (on(p) && d < 40) p = gateAt(g, ++d); return this.nearest(p.x, p.z); }) : [];
  }

  nearest(x, z) {
    let best = 0, bd = Infinity;
    this.nodes.forEach((n, i) => { const d = (n.x - x) ** 2 + (n.z - z) ** 2; if (d < bd) { bd = d; best = i; } });
    return best;
  }

  // The corners from a to b (Dijkstra; the graph has a hundred or so of them).
  route(a, b) {
    const key = a * 10000 + b;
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
    if (!this.nodes.length || Math.hypot(h.x - tx, h.z - tz) < FAR || this.at(h.x, h.z)) return null;
    const a = this.nearest(h.x, h.z);
    // home: by the gate that is on the way
    const b = this.at(tx, tz) && this.gates.length ? this.gates.reduce((p, q) => (this.length(a, q) < this.length(a, p) ? q : p)) : this.nearest(tx, tz);
    if (a === b) return null;
    // a corner is behind one once one is close to it, or already on the way to the next:
    // without the second, they turned back to it at REACHED and forth again, for ever
    const r = this.route(a, b), N = this.nodes, d = (p, q) => Math.hypot(p.x - q.x, p.z - q.z);
    // and once behind one it stays behind for this goal: at exactly REACHED from a corner, one
    // step back towards the goal made it the next corner again, and they shuttled there for good
    if (!h.passed || h.passed.job !== (h.job || null) || Math.hypot(h.passed.tx - tx, h.passed.tz - tz) > 8) h.passed = { tx, tz, job: h.job || null, nodes: [] };
    const passed = (i) => h.passed.nodes.includes(i);
    let k = 0;
    while (k + 1 < r.length && (passed(r[k]) || d(h, N[r[k]]) < REACHED || d(h, N[r[k + 1]]) < d(N[r[k]], N[r[k + 1]]))) { if (!passed(r[k])) h.passed.nodes.push(r[k]); k++; }
    const n = N[r[k]];
    if (d(h, n) < REACHED || passed(r[k])) { if (!passed(r[k])) h.passed.nodes.push(r[k]); return null; }
    return r[k] === b && Math.hypot(h.x - tx, h.z - tz) < d(n, { x: tx, z: tz }) ? null : n;
  }

  length(a, b) { const r = this.route(a, b); let d = 0; for (let k = 1; k < r.length; k++) d += Math.hypot(this.nodes[r[k]].x - this.nodes[r[k - 1]].x, this.nodes[r[k]].z - this.nodes[r[k - 1]].z); return d; }
}
