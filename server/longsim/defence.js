// The defence plan of a settlement: where its wall runs, where the gates are, which sides get
// traps and an outer ring of barricades, where the beds, barrels and towers go and in which
// order it is all built. The leader draws it (minds.js), or before there is one the group
// agrees on one of their own (politics.js); this file checks a plan and turns it into the
// pieces that are built. Plans.js asks it what is inside, which side a piece faces, where
// the gates are.
//
// A plan, as the model writes it and as it is kept:
//   { wall: { corners: [[x, z], ...], gates: [[x, z], ...], loopholes: 3 },
//     traps: { sides: ['north', ...], rows: 1 | 2 }, outer: { distance: 4, sides: [...] } | null,
//     gardens: [[x, z]], barrels: [[x, z]], towers: [[x, z]], order: ['wall', 'gates', ...], why }
// The wall runs in straight lines from corner to corner, each along x or along z, metres.

import { SIDES, BUILD } from '../../shared/longsimDefs.js';
import { HOME, annexesOf } from '../../shared/homeplan.js';
import { DEFAULT_YARD } from '../../shared/gardens.js';
import { insidePoly, segDist, polyDist, edgesOf, areaOf, boundsOf, clipToPlot, unionOutline } from '../../shared/poly.js';
export { insidePoly, segDist, polyDist };

export const MAX_WALL = 140; // m of wall at most (the old square had 120): more than a few hands can close
export const WALL_A_HOUSE = 40; // m more for each house they took over
export const maxWall = (fp) => MAX_WALL + WALL_A_HOUSE * takenOf(fp).length;
// What the yard has to hold and keep free: the buildings of the settlement, each a rectangle with
// its doors. The house and the two rooms that can be added against it on the garden side (those
// behind them only where there is space: jobs.js annex); houses they took over are more entries of the
// kind `taken` (homes.js), and the checker, the yard and the prompt follow.
export function footprintsOf(garden = 'south') {
  return [{ kind: 'house', x0: -HOME.w / 2, x1: HOME.w / 2, z0: -HOME.d / 2, z1: HOME.d / 2, doors: [[0, -HOME.d / 2], [0, HOME.d / 2]] },
    ...Object.entries(annexesOf(garden)).filter(([, a]) => !a.after).map(([k, a]) => ({ kind: `annex:${k}`, x0: a.room.x0, x1: a.room.x1, z0: a.room.z0, z1: a.room.z1, doors: [] }))];
}
export function coreOf(fp = footprintsOf()) {
  return { x0: Math.min(...fp.map((f) => f.x0)) - 3, x1: Math.max(...fp.map((f) => f.x1)) + 3, z0: Math.min(...fp.map((f) => f.z0)) - 3.5, z1: Math.max(...fp.map((f) => f.z1)) + 3.5 };
}
export const takenOf = (fp) => fp.filter((f) => f.kind === 'taken');
export const NTH = ['first', 'second', 'third'];
// What has to lie inside the outline: the home with the rooms it can get and the way round them, then
// every house they took: 2 m on its far side, as in front and behind there, joined to the home's.
export function coresOf(fp = footprintsOf()) {
  const home = coreOf(fp.filter((f) => f.kind !== 'taken'));
  return [home, ...takenOf(fp).map((f) => ({ x0: f.outer < 0 ? f.x0 - 2 : Math.min(home.x1, f.x0), x1: f.outer < 0 ? Math.max(home.x0, f.x1) : f.x1 + 2, z0: f.z0 - (f.doors[0][1] === f.z0 ? 3.5 : 3), z1: f.z1 + (f.doors[0][1] === f.z1 ? 3.5 : 3) }))];
}
// The outline round all of them: a metre wider, and four into the gardens at the home, where the plot allows it.
export function outlineRound(fp, yard) {
  const cores = coresOf(fp).map((c) => ({ x0: Math.floor(c.x0), x1: Math.ceil(c.x1), z0: Math.floor(c.z0), z1: Math.ceil(c.z1) }));
  const on = (r) => { for (let x = r.x0 + 0.5; x < r.x1; x++) for (let z = r.z0 + 0.5; z < r.z1; z++) if (!insidePoly(yard.plot, x, z)) return false; return true; };
  const wide = cores.map((c, i) => {
    const r = { ...c }, back = yard.garden === 'north' ? 'z0' : 'z1';
    for (const k of ['x0', 'x1', 'z0', 'z1']) for (let n = !i && k === back ? 4 : 1; n > 0; n--) { const q = { ...r, [k]: r[k] + (k.endsWith('0') ? -1 : 1) }; if (on(q)) Object.assign(r, q); }
    return r;
  });
  return unionOutline(wide, yard.plot) || unionOutline(cores, yard.plot);
}
export const STEPS = ['wall', 'gates', 'traps', 'outer', 'gardens', 'barrels', 'towers', 'torches', 'beds'];
export const STEP_TEXT = { wall: 'the wall', gates: 'the gates', traps: 'the traps in front of the wall', outer: 'the outer ring of barricades', gardens: 'the strawberry beds', barrels: 'the rain barrels', towers: 'the towers', torches: 'light along the wall', beds: 'a bed for everybody' };
const HX = HOME.w / 2, HZ = HOME.d / 2;
const sideOf = (n) => (n.x > 0 ? 'east' : n.x < 0 ? 'west' : n.z > 0 ? 'south' : 'north');
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);
const pt = (p) => (Array.isArray(p) && num(p[0]) !== null && num(p[1]) !== null ? [Math.round(num(p[0])), Math.round(num(p[1]))] : null);

// Two runs along x or z that cross or touch (other than at a shared corner).
function crosses([a, b], [c, d]) {
  const h1 = a[1] === b[1], h2 = c[1] === d[1];
  const [x0, x1] = [Math.min(a[0], b[0]), Math.max(a[0], b[0])], [z0, z1] = [Math.min(a[1], b[1]), Math.max(a[1], b[1])];
  const [u0, u1] = [Math.min(c[0], d[0]), Math.max(c[0], d[0])], [w0, w1] = [Math.min(c[1], d[1]), Math.max(c[1], d[1])];
  if (h1 === h2) return h1 ? a[1] === c[1] && x0 <= u1 && u0 <= x1 : a[0] === c[0] && z0 <= w1 && w0 <= z1;
  return h1 ? u0 >= x0 && u0 <= x1 && a[1] >= w0 && a[1] <= w1 : a[0] >= u0 && a[0] <= u1 && c[1] >= z0 && c[1] <= z1;
}
// the side each run faces: out of the outline
function facing(poly, [a, b]) {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, d = { x: (b[0] - a[0]) / L, z: (b[1] - a[1]) / L };
  let n = { x: d.z, z: -d.x };
  if (insidePoly(poly, (a[0] + b[0]) / 2 + n.x * 0.5, (a[1] + b[1]) / 2 + n.z * 0.5)) n = { x: -n.x, z: -n.z };
  return { n, side: sideOf(n) };
}
const wallSides = (plan) => plan.wall.sides || SIDES; // a plan from before there were sides: all round

// ---- checking what the leader drew ----

// { plan, errors, notes }: errors make it unusable (the leader is told and may try again),
// notes are what was dropped or moved.
// `yard`: the ground of the run (shared/gardens.js). An outline that runs off it is trimmed to it.
export function checkPlan(raw, { yard = DEFAULT_YARD, footprints = footprintsOf(yard.garden) } = {}) {
  const errors = [], notes = [];
  let trimmed = false;
  if (!raw || typeof raw !== 'object') return { errors: ['there is no plan in the answer'] };
  const w = raw.wall && typeof raw.wall === 'object' ? raw.wall : {}, cores = coresOf(footprints), core0 = cores[0], taken = takenOf(footprints);
  const sides = (v) => (v === 'all' || (Array.isArray(v) && v.includes('all')) ? [...SIDES] : (Array.isArray(v) ? v : [v]).map((s) => String(s || '').toLowerCase()).filter((s) => SIDES.includes(s)));
  const walled = raw.wall === null ? [] : w.sides === undefined ? [...SIDES] : [...new Set(sides(w.sides))];
  let poly = (Array.isArray(w.corners) ? w.corners : []).map(pt).filter(Boolean);
  // no outline drawn: the yard round the buildings, a metre past the room to walk round them, and room for beds in the garden
  if (!poly.length && taken.length) poly = outlineRound(footprints, yard) || [];
  if (!poly.length) { const [x0, z0, x1, z1] = [Math.floor(core0.x0 - 1), Math.floor(core0.z0 - (yard.garden === 'north' ? 4 : 1)), Math.ceil(core0.x1 + 1), Math.ceil(core0.z1 + (yard.garden === 'north' ? 1 : 4))]; poly = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]]; }
  poly = poly.filter((p, i) => i === 0 || p[0] !== poly[i - 1][0] || p[1] !== poly[i - 1][1]);
  if (poly.length > 1 && poly[0][0] === poly.at(-1)[0] && poly[0][1] === poly.at(-1)[1]) poly.pop();
  // corners in the middle of a straight run are no corners
  for (let i = 0; i < poly.length && poly.length > 3; ) {
    const a = poly[(i - 1 + poly.length) % poly.length], b = poly[i], c = poly[(i + 1) % poly.length];
    if ((a[0] === b[0] && b[0] === c[0]) || (a[1] === b[1] && b[1] === c[1])) poly.splice(i, 1); else i++;
  }
  if (poly.length < 4 || poly.length > 16) errors.push(`the outline of the yard needs 4 to 16 corners, there are ${poly.length}`);
  else {
    for (const [a, b] of edgesOf(poly)) {
      if (a[0] !== b[0] && a[1] !== b[1]) errors.push(`from (${a}) to (${b}) the wall does not run straight along x or z`);
      else if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 3) errors.push(`the stretch from (${a}) to (${b}) is shorter than 3 m`);
    }
    let es = edgesOf(poly);
    for (let i = 0; i < es.length && !errors.length; i++) for (let j = i + 2; j < es.length; j++) if (!(i === 0 && j === es.length - 1) && crosses(es[i], es[j])) { errors.push(`the wall crosses itself near (${es[i][0]})`); break; }
    if (!errors.length) { // models like to draw plain rectangles, straight through the neighbours' houses
      const cut = clipToPlot(yard.plot, poly);
      if (cut && areaOf(cut) < areaOf(poly) - 0.5) { poly = cut; es = edgesOf(poly); trimmed = true; notes.push("the outline ran into the neighbours' ground: it was trimmed to the plot"); }
      if (!cut) errors.push(`the house must be inside the outline, and the outline on your own ground, the plot with the corners ${JSON.stringify(yard.plot)}`);
    }
    if (!errors.length) {
      // the outline may run along that line (the room to walk round stays): tested half a metre in
      for (const [i, k] of cores.entries()) {
        const core = [[k.x0 + 0.5, k.z0 + 0.5], [k.x1 - 0.5, k.z0 + 0.5], [k.x1 - 0.5, k.z1 - 0.5], [k.x0 + 0.5, k.z1 - 0.5]];
        if (core.every(([x, z]) => insidePoly(poly, x, z)) && !es.some(([a, b]) => core.some((c, n) => crosses([a, b], [c, core[(n + 1) % 4]])))) continue;
        errors.push(`the ${i ? `${NTH[i]} ` : ''}house and the room round it (x ${k.x0} to ${k.x1}, z ${k.z0} to ${k.z1}) must be inside the outline; your ground is the plot with the corners ${JSON.stringify(yard.plot)}`);
      }
    }
  }
  const reach = trimmed ? 10 : 4; // how far a gate is moved onto the wall: further when the wall itself was
  const plan = { garden: yard.garden, ...(taken.length ? { taken } : {}), wall: { corners: poly, sides: walled, gates: [], loopholes: Math.max(2, Math.min(4, Math.round(num(w.loopholes) ?? 3))) } };
  const isWalled = (e) => walled.includes(facing(poly, e).side);
  if (!errors.length) {
    // gates on the wall, not at a corner, not two side by side; a gate where there is no wall is no gate
    for (const g of (Array.isArray(w.gates) ? w.gates : []).map(pt).filter(Boolean).slice(0, 4)) {
      let best = null, bd = Infinity, anyD = Infinity;
      for (const e of edgesOf(poly)) {
        const [a, b] = e, L = Math.hypot(b[0] - a[0], b[1] - a[1]), dx = (b[0] - a[0]) / L, dz = (b[1] - a[1]) / L, on = isWalled(e);
        for (let k = 2; k <= L - 2; k++) { const x = a[0] + dx * k, z = a[1] + dz * k, d = Math.hypot(x - g[0], z - g[1]); anyD = Math.min(anyD, d); if (on && d < bd) { bd = d; best = [x, z]; } }
      }
      if ((!best || bd > reach) && anyD <= reach) { notes.push(`the gate at (${g}) is on a side with no wall: there is nothing to put it in`); continue; }
      if (!best || bd > reach) { notes.push(`the gate at (${g}) is not on the wall`); continue; }
      if (plan.wall.gates.some((q) => Math.hypot(q[0] - best[0], q[1] - best[1]) < 4)) continue;
      if (bd > 0.5) notes.push(`the gate at (${g}) was moved onto the wall at (${best})`);
      plan.wall.gates.push(best);
    }
    // a wall all round needs a way out; a wall on some sides has the open ones
    if (!plan.wall.gates.length && edgesOf(poly).every(isWalled)) errors.push('a wall all round needs at least one gate on it, or nobody gets out');
  }
  const t = raw.traps || {};
  plan.traps = { sides: [...new Set(sides(t.sides))], rows: Math.max(0, Math.min(2, Math.round(num(t.rows) ?? 1))) };
  const o = raw.outer;
  plan.outer = o && typeof o === 'object' && sides(o.sides).length ? { distance: Math.max(3, Math.min(5, Math.round(num(o.distance) ?? 4))), sides: [...new Set(sides(o.sides))] } : null;
  for (const k of ['gardens', 'barrels', 'towers']) plan[k] = (Array.isArray(raw[k]) ? raw[k] : []).map(pt).filter(Boolean).slice(0, k === 'gardens' ? 10 : 8);
  const order = [];
  for (const s of Array.isArray(raw.order) ? raw.order : []) {
    const m = /^\s*([a-z]+)(?:\s+(north|east|south|west))?/i.exec(String(s)), step = m && STEPS.find((x) => x === m[1].toLowerCase() || `${x}s` === m[1].toLowerCase() || x === `${m[1].toLowerCase()}s`);
    if (step && !order.some((x) => x.step === step && x.side === (m[2]?.toLowerCase() || null))) order.push({ step, side: m[2]?.toLowerCase() || null });
  }
  for (const s of STEPS) if (!order.some((x) => x.step === s)) order.push({ step: s, side: null }); // what it left out comes last
  plan.order = order;
  plan.why = String(raw.why || raw.thinking || '').replace(/[<>`]/g, '').replace(/\s+/g, ' ').trim().slice(0, 400);
  if (errors.length) return { errors, notes };
  const len = edgesOf(poly).filter(isWalled).reduce((n, [a, b]) => n + Math.hypot(b[0] - a[0], b[1] - a[1]), 0);
  if (len > maxWall(footprints)) return { errors: [`the wall is ${Math.round(len)} m long, longer than ${maxWall(footprints)}: too much for so few hands`], notes };
  return { plan, notes, cost: costOf(plan) };
}

// Roughly what all of a plan costs, wall, traps and barricades.
export function costOf(plan) {
  const p = perimeterOf(plan), out = {};
  const add = (key, n) => { for (const [id, q] of Object.entries(BUILD[key]?.cost || {})) out[id] = (out[id] || 0) + q * n; };
  for (const k of ['palisade', 'loophole', 'gate']) add(k, p.slots.filter((s) => s.kind === k).length);
  add('spikes', p.front.length); add('barricade', p.outer.length);
  return out;
}

// ---- what a plan amounts to ----

// Every piece and every spot of a plan, once per plan.
const made = new WeakMap();
export function perimeterOf(plan) {
  let p = made.get(plan);
  if (p) return p;
  const poly = plan.wall.corners, inside = (x, z) => insidePoly(poly, x, z), ws = wallSides(plan);
  // each run of the outline with the way it faces (out of the yard), and whether a wall runs there
  const edges = edgesOf(poly).map(([a, b], e) => {
    const L = Math.round(Math.hypot(b[0] - a[0], b[1] - a[1])), d = { x: (b[0] - a[0]) / L, z: (b[1] - a[1]) / L }, { n, side } = facing(poly, [a, b]);
    return { e, a, b, L, d, n, side, walled: ws.includes(side) };
  });
  const gates = [];
  const slots = [];
  const fmt = (v) => String(+v.toFixed(1)).replace('-', 'm');
  for (const E of edges) {
    if (!E.walled) continue;
    for (let k = 0; k < E.L; k++) { // a run owns the corner it starts at
      const x = E.a[0] + E.d.x * k, z = E.a[1] + E.d.z * k, gate = plan.wall.gates.some(([gx, gz]) => Math.abs(gx - x) < 0.01 && Math.abs(gz - z) < 0.01);
      const nearGate = plan.wall.gates.some(([gx, gz]) => Math.hypot(gx - x, gz - z) < 1.5);
      const kind = gate ? 'gate' : !nearGate && k >= 2 && k <= E.L - 2 && k % plan.wall.loopholes === 1 ? 'loophole' : 'palisade';
      const s = { id: `ring:${E.side}:${fmt(x)}_${fmt(z)}`, side: E.side, edge: E.e, k, L: E.L, i: k - (E.L - 1) / 2, kind, corner: k === 0, x, z, rot: Math.atan2(E.n.x, E.n.z) };
      slots.push(s);
      if (gate) gates.push({ x, z, side: E.side, n: E.n, al: { x: -E.n.z, z: E.n.x }, slot: s });
    }
  }
  const ringAt = new Set(slots.map((s) => `${s.x},${s.z}`));
  const lane = (x, z, pad = 1.6) => gates.some((g) => { const dx = x - g.x, dz = z - g.z, a = dx * g.al.x + dz * g.al.z, r = dx * g.n.x + dz * g.n.z; return Math.abs(a) < pad && r > -6 && r < 6; });
  // the traps: one or two rows outside the runs facing the sides asked for
  const front = [], seen = new Set();
  for (const E of edges) {
    if (!plan.traps.sides.includes(E.side)) continue;
    for (const [row, off] of [[0, 1.6], [1, 2.8]].slice(0, plan.traps.rows)) {
      for (let k = 1; k < E.L; k++) {
        const x = E.a[0] + E.d.x * k + E.n.x * off, z = E.a[1] + E.d.z * k + E.n.z * off, key = `${x.toFixed(1)},${z.toFixed(1)}`;
        if (seen.has(key) || inside(x, z) || lane(x, z, 1.3) || polyDist(poly, x, z) < off - 0.05) continue;
        seen.add(key);
        front.push({ id: `front:${E.side}:${row}:${fmt(x)}_${fmt(z)}`, side: E.side, row, i: k - E.L / 2, x, z, rot: Math.atan2(E.n.x, E.n.z) });
      }
    }
  }
  // the outer ring: the wall line moved out by `distance`, a way left open out of every gate
  let outerPoly = null;
  const outer = [];
  if (plan.outer) {
    const D = plan.outer.distance;
    outerPoly = poly.map((c, i) => { const ep = edges[(i - 1 + edges.length) % edges.length], en = edges[i]; return [c[0] + D * (ep.n.x + en.n.x), c[1] + D * (ep.n.z + en.n.z)]; });
    for (let e = 0; e < outerPoly.length; e++) {
      const a = outerPoly[e], b = outerPoly[(e + 1) % outerPoly.length], E = edges[e], L = Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]));
      if (!plan.outer.sides.includes(E.side) || !L) continue;
      const gateless = !gates.some((g) => g.side === E.side); // a way through in the middle, where the street leaves: never sealed in
      for (let k = 0; k < L; k++) {
        const x = a[0] + E.d.x * k, z = a[1] + E.d.z * k;
        if (gateless && Math.abs(k - (L - 1) / 2) < 1.5) continue;
        if (gates.some((g) => { const dx = x - g.x, dz = z - g.z; return Math.abs(dx * g.al.x + dz * g.al.z) <= 1.5 && dx * g.n.x + dz * g.n.z > 0; })) continue;
        outer.push({ id: `outer:${E.side}:${fmt(x)}_${fmt(z)}`, side: E.side, i: k - (L - 1) / 2, kind: 'barricade', corner: k === 0, x, z, rot: Math.atan2(E.n.x, E.n.z) });
      }
    }
  }
  // ---- the yard ----
  // the house, and the way out of its two doors (north and south, in the middle)
  const fp = [...footprintsOf(plan.garden), ...(plan.taken || [])], back = plan.garden === 'north' ? -1 : 1, box = boundsOf(poly), inRect = (f, x, z, pad) => x > f.x0 - pad && x < f.x1 + pad && z > f.z0 - pad && z < f.z1 + pad;
  // a building and the way out of its doors, free all the way (a door on a wall along x leads along z)
  const doorLane = (f, x, z) => f.doors.some(([dx, dz]) => (dz === f.z0 || dz === f.z1 ? Math.abs(x - dx) < 1.8 && (dz - (f.z0 + f.z1) / 2) * (z - dz) > -1 : Math.abs(z - dz) < 1.8 && (dx - (f.x0 + f.x1) / 2) * (x - dx) > -1));
  const house = (x, z, pad) => fp.some((f) => !f.kind.startsWith('annex') && (inRect(f, x, z, pad) || doorLane(f, x, z)));
  const annex = (x, z, pad) => fp.some((f) => f.kind.startsWith('annex') && inRect(f, x, z, pad));
  const roomy = (x, z, half, margin) => [[1, 1], [1, -1], [-1, 1], [-1, -1], [0, 0]].every(([a, b]) => inside(x + a * (half + margin), z + b * (half + margin))) && polyDist(poly, x, z) > half + margin;
  const bedOk = ([x, z]) => roomy(x, z, 1.5, 0.9) && !house(x, z, 2.4) && !lane(x, z, 3);
  let garden = plan.gardens.filter(bedOk);
  if (!garden.length) garden = [-6.3, -2.1, 2.1, 6.3].flatMap((z) => [-(HX + 3), HX + 3].map((x) => [x, z])).filter(bedOk);
  // a yard too narrow beside the house: behind it, on the garden side, clear of the way out of the door.
  // Those past the back rooms first, then those where a back room could stand
  if (!garden.length) {
    const end = back > 0 ? box.z1 : -box.z0, depth = [Math.max(13, Math.min(14, end - 2.5))];
    for (let z = 21.6; z < end; z += 3.4) depth.unshift(z);
    garden = [...garden, ...[18.2, ...depth].flatMap((z) => [-3.4, 3.4, -6.7, 6.7, 0].map((x) => [x, z * back])).filter(bedOk)];
  }
  garden = garden.filter((g, i) => !garden.slice(0, i).some((q) => Math.abs(q[0] - g[0]) < 3.2 && Math.abs(q[1] - g[1]) < 3.2));
  const onBed = (x, z, pad) => garden.some(([gx, gz]) => Math.abs(gx - x) < 1.5 + pad && Math.abs(gz - z) < 1.5 + pad);
  const at = ([x, z], rot = 0) => ({ x: +x.toFixed(2), z: +z.toFixed(2), rot });
  const smallOk = (x, z) => roomy(x, z, 0.45, 0.9) && !house(x, z, 1.4) && !annex(x, z, 0.6) && !lane(x, z) && !onBed(x, z, 0.5);
  const beside = [];
  for (const [gx, gz] of garden) for (const [dx, dz] of [[0, 2.1], [0, -2.1], [2.1, 0], [-2.1, 0]]) { const x = gx + dx, z = gz + dz; if (smallOk(x, z) && !beside.some((b) => Math.hypot(b.x - x, b.z - z) < 1)) beside.push(at([x, z])); }
  const small = [];
  for (let x = box.x0 + 1.6; x < box.x1 - 1; x += 1.6) for (let z = box.z0 + 1.6; z < box.z1 - 1; z += 1.6) if (smallOk(x, z) && !beside.some((b) => Math.hypot(b.x - x, b.z - z) < 1.2)) small.push(at([x, z], z > 0 ? Math.PI : 0));
  const torch = [];
  for (const E of edges) for (let k = 2; k < E.L - 1; k += 5) { const x = E.a[0] + E.d.x * k - E.n.x * 1.3, z = E.a[1] + E.d.z * k - E.n.z * 1.3; if (inside(x, z) && !house(x, z, 0.8)) torch.push(at([x, z])); }
  for (const g of gates) for (const s of [-1, 1]) torch.push(at([g.x + g.al.x * s * 1.6 - g.n.x * 1.3, g.z + g.al.z * s * 1.6 - g.n.z * 1.3]));
  const towerOk = ([x, z]) => roomy(x, z, 0.7, 0.8) && !house(x, z, 1.2) && !lane(x, z) && !onBed(x, z, 0.6);
  let tower = plan.towers.filter(towerOk);
  if (!tower.length) tower = edges.map((E) => [E.a[0] - (E.n.x + edges[(E.e - 1 + edges.length) % edges.length].n.x) * 2.2, E.a[1] - (E.n.z + edges[(E.e - 1 + edges.length) % edges.length].n.z) * 2.2]).filter(towerOk);
  const barrels = plan.barrels.filter(([x, z]) => smallOk(x, z));
  p = {
    poly, edges, slots, ids: new Set(slots.map((s) => s.id)), front, outer, outerPoly, gates, inside, lane, ringAt,
    Y: { garden: garden.map((g) => at(g)), beside, small, torch, tower: tower.map((t) => at(t)), barrels: barrels.map((b) => at(b)) },
    box,
  };
  made.set(plan, p);
  return p;
}

// The square ring of 15 m with gates north and south that every settlement used to build, for
// tests and for a world that has no plan (yet).
// On a plot of another shape what fits of it, or null.
export function squarePlan(r = 15, gates = [[0, -r], [0, r]], yard = DEFAULT_YARD) {
  return checkPlan({ wall: { corners: [[-r, -r], [r, -r], [r, r], [-r, r]], gates, loopholes: 3 }, traps: { sides: ['all'], rows: 2 }, outer: { distance: 4, sides: ['all'] }, order: ['wall', 'gates', 'traps', 'outer'], why: 'the old square' }, { yard }).plan || null;
}

// In words, for the people who vote on it and for the page.
export function describePlan(plan) {
  const xs = plan.wall.corners.map((c) => c[0]), zs = plan.wall.corners.map((c) => c[1]);
  const w = Math.max(...xs) - Math.min(...xs), d = Math.max(...zs) - Math.min(...zs);
  const ws = wallSides(plan), all = ws.length === 4, round = plan.wall.corners.length === 4 ? `${w} by ${d} m` : `with ${plan.wall.corners.length} corners, ${w} by ${d} m across`;
  const p = perimeterOf(plan), len = p.slots.length;
  const shape = all ? `a wall ${plan.wall.corners.length === 4 ? 'of ' : ''}${round}` : ws.length ? `a yard ${plan.wall.corners.length === 4 ? 'of ' : ''}${round} with a wall on the ${ws.join(', ')} side (${len} m)` : `a yard ${plan.wall.corners.length === 4 ? 'of ' : ''}${round} with no wall`;
  const gates = p.gates.map((g) => g.side), houses = plan.taken?.length ? ` round ${plan.taken.length > 1 ? 'three' : 'two'} houses` : '';
  return `${shape}${houses}${ws.length ? `, ${plan.wall.gates.length ? `${plan.wall.gates.length === 1 ? 'one gate' : `${plan.wall.gates.length} gates`} (${gates.join(', ')})` : 'no gate'}, loopholes every ${plan.wall.loopholes} m` : ''}; `
    + `${plan.traps.rows && plan.traps.sides.length ? `${plan.traps.rows === 2 ? 'two rows' : 'a row'} of traps on the ${plan.traps.sides.join(', ')} side` : 'no traps'}; `
    + `${plan.outer ? `barricades ${plan.outer.distance} m further out on the ${plan.outer.sides.join(', ')} side` : 'no outer ring'}; `
    + `${plan.gardens.length || 'the usual'} strawberry beds, ${plan.towers.length || 'no planned'} tower spots; first ${plan.order.slice(0, 4).map((o) => `${o.step}${o.side ? ` ${o.side}` : ''}`).join(', then ')}.`;
}
