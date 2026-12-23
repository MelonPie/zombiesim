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
    this.gates = this.nodes.length ? gates.map((g) => { let d = 0, p = g; while (on(p) && d < 40) p = gateAt(g, ++d); const i = this.nearest(p.x, p.z); return { i, x: g.x, z: g.z }; }) : [];
  }

  nearest(x, z) {
    let best = 0, bd = Infinity;
    this.nodes.forEach((n, i) => { const d = (n.x - x) ** 2 + (n.z - z) ** 2; if (d < bd) { bd = d; best = i; } });
    return best;
  }

  // Where somebody at (x, z) gets onto the net on the way to corner b: not the nearest corner, the one
  // that makes the whole way shortest. Two tracks may run side by side and lead to different places.
  enter(x, z, b) {
    let best = this.nearest(x, z);
    const D = this.from(b).dist, len = (i) => Math.hypot(this.nodes[i].x - x, this.nodes[i].z - z) * 1.2 + D[i], near = Math.hypot(this.nodes[best].x - x, this.nodes[best].z - z) + 14;
    let bl = len(best);
    this.nodes.forEach((n, i) => { if (Math.abs(n.x - x) > near || Math.abs(n.z - z) > near || Math.hypot(n.x - x, n.z - z) > near) return; const l = len(i); if (l < bl) { bl = l; best = i; } });
    return best;
  }
  // The shortest ways from corner a to all others (Dijkstra, once per corner).
  from(a) {
    let r = this.cache.get(a);
    if (r) return r;
    const n = this.nodes.length, dist = new Float64Array(n).fill(Infinity), prev = new Int32Array(n).fill(-1), done = new Uint8Array(n);
    dist[a] = 0;
    for (;;) {
      let u = -1;
      for (let i = 0; i < n; i++) if (!done[i] && dist[i] < Infinity && (u < 0 || dist[i] < dist[u])) u = i;
      if (u < 0) break;
      done[u] = 1;
      for (const [v, d] of this.edges[u]) if (dist[u] + d < dist[v]) { dist[v] = dist[u] + d; prev[v] = u; }
    }
    this.cache.set(a, r = { dist, prev, routes: new Map() });
    return r;
  }
  // The corners from a to b.
  route(a, b) {
    const F = this.from(a);
    let r = F.routes.get(b);
    if (!r) { r = []; for (let u = b; u >= 0; u = F.prev[u]) r.unshift(u); F.routes.set(b, r); }
    return r;
  }

  // Where somebody at h going to (tx, tz) heads for next, or null: close enough to go straight.
  via(h, tx, tz) {
    if (!this.nodes.length || Math.hypot(h.x - tx, h.z - tz) < 12) return null;
    // a way once chosen is kept while one is near it: chosen anew at every step, they went to and fro
    // where two tracks run side by side
    const N = this.nodes, keep = h.passed?.route && h.passed.job === (h.job || null) && Math.hypot(h.passed.tx - tx, h.passed.tz - tz) <= 8 && h.passed.route.some((i) => Math.hypot(N[i].x - h.x, N[i].z - h.z) < 18) ? h.passed.route : null;
    let r = keep;
    if (!r) {
      const near = this.nearest(h.x, h.z);
      // home: by the gate that is on the way
      const gate = this.at(tx, tz) && !this.at(h.x, h.z) && this.gates.length ? this.gates.reduce((p, q) => (this.length(near, q.i) < this.length(near, p.i) ? q : p)) : null;
      // the way home is as long as the way to the gate, not to the house: measured to the house, lanes
      // and gate took turns at 30 m and pulled people to and fro
      const goal = gate ? gate.i : this.nearest(tx, tz), [gx, gz] = gate ? [gate.x, gate.z] : [tx, tz], straight = Math.hypot(h.x - gx, h.z - gz);
      if (straight < FAR || straight < Math.hypot(this.nodes[goal].x - gx, this.nodes[goal].z - gz) + 4) return null;
      r = this.route(this.enter(h.x, h.z, goal), goal);
    }
    const b = r.at(-1);
    if (r.length < 2) return null;
    // a corner is behind one once one is close to it, or already on the way to the next:
    // without the second, they turned back to it at REACHED and forth again, for ever
    const d = (p, q) => Math.hypot(p.x - q.x, p.z - q.z);
    // and once behind one it stays behind for this goal: at exactly REACHED from a corner, one
    // step back towards the goal made it the next corner again, and they shuttled there for good
    if (!h.passed || h.passed.job !== (h.job || null) || Math.hypot(h.passed.tx - tx, h.passed.tz - tz) > 8) h.passed = { tx, tz, job: h.job || null, nodes: [] };
    h.passed.route = r;
    const passed = (i) => h.passed.nodes.includes(i);
    let k = 0;
    while (k + 1 < r.length && (passed(r[k]) || d(h, N[r[k]]) < REACHED || d(h, N[r[k + 1]]) < d(N[r[k]], N[r[k + 1]]))) { if (!passed(r[k])) h.passed.nodes.push(r[k]); k++; }
    const n = N[r[k]];
    if (d(h, n) < REACHED || passed(r[k])) { if (!passed(r[k])) h.passed.nodes.push(r[k]); return null; }
    return r[k] === b && Math.hypot(h.x - tx, h.z - tz) < d(n, { x: tx, z: tz }) ? null : n;
  }

  length(a, b) { return this.from(a).dist[b]; }
}
