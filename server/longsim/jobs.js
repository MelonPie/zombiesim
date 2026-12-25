// Work. A job is a list of small steps (walk there, take that out of the stores, hammer
// for a while, do it) and plain data, so it survives a save. makeJob checks whether
// something can be done at all and says why not; the reason goes back to whoever asked.

import { SIM, FOOD, DRINK, SIDES, sizeOf, groupOf, CHEST_ROOM, isNight } from '../../shared/longsimDefs.js';
import { BARREL } from '../../shared/yard.js';
import { ITEMS } from '../../shared/items.js';
import { STRUCTURES, WEAPONS, SEARCH, COOK } from '../../shared/constants.js';
import { V, parseVkey, topMaterialAt } from '../../shared/voxel.js';
import { dist, bodyOpenAt } from '../combat.js';
import { besideOf, nearestOpen } from '../solids.js';
import { walkTo, stopWalking } from '../humanNav.js';
import { startSearch } from '../search.js';
import { ammoCount, consumeAmmo } from '../Survivor.js';
import { giveGear, takeGear } from '../survivorGear.js';
import { sizeOfAll } from './stock.js';
import { HOME } from '../../shared/homeplan.js';
import { sameIdea as sameName } from './ideas.js';
import { sideVec, halvesOf } from './plans.js';
import { polyDist, boundsOf } from '../../shared/poly.js';
import { backInTime, wayLength } from './trips.js';
import { huntingPlace, runHunt, roundsOf } from './hunt.js';
import { cutOut } from '../glass.js';
import { put, putFirst, work, clearOut, swing } from '../bench.js';
import { BENCH } from '../../shared/bench.js';
import { PERSONAL, PERSONAL_DO } from './personal.js';

const ON_BENCH = 3; // jobs a bench holds
const BERRY_JUICE = 4; // thirst points in a strawberry
const plural = (n, w) => `${n} ${w}${n === 1 || w.endsWith('s') ? '' : 's'}`;
const no = (why) => ({ no: why });
// Trees grow in earth (grass and fields are earth), with a metre of it all around.
const rootsIn = (world, x, z) => {
  for (let dx = -1; dx <= 1; dx += V) for (let dz = -1; dz <= 1; dz += V) if (topMaterialAt(world.vctx, x + dx, z + dz) !== 'earth') return false;
  return true;
};
const times = (cost, n) => Object.fromEntries(Object.entries(cost).map(([id, q]) => [id, q * n]));
export const roomLeft = (sim, h) => sim.carryOf(h) - sizeOfAll(h.cargo);
// In through the front door: straight at a cupboard, the search ends at the back wall.
function doorOf(sim, b) {
  const d = [...sim.world.doors.values()].find((x) => x.buildingId === b.id && !x.broken) || [...sim.world.doors.values()].find((x) => x.buildingId === b.id);
  if (!d || !b.number) return [];
  const n = d.axis === 'z' ? { x: 0, z: d.side } : { x: d.side, z: 0 };
  return [{ go: [d.x + n.x * 1.6, d.z + n.z * 1.6], stop: 0.8 }, { go: [d.x - n.x * 1.3, d.z - n.z * 1.3], stop: 0.7 }];
}
const houseNo = (sim, n) => Object.values(sim.world.buildings).find((b) => b.number === n);
const claimedBy = (sim, h, key) => sim.crew().some((o) => o !== h && o.job?.claims?.includes(key));

// Where somebody can stand to work on a thing: beside it, where a body really fits, as far
// in as possible. Straight "behind it" put people inside the wall whenever a trap in the
// first row needed mending.
// `from`: rather on the side of whoever comes. A solid thing itself is a goal no path search
// ever reaches: aimed at, it searched the whole yard every two seconds.
// `taken`: places [x, z] where somebody else stands already.
export function standBy(sim, s, from = null, radii = [1.05, 1.3, 1.6], taken = []) {
  let best = null, bs = Infinity;
  for (const r of radii) for (let k = 0; k < 16; k++) {
    const cc = (v) => (Math.floor(v / 0.5) + 0.5) * 0.5, x = cc(s.x + Math.sin((k * Math.PI) / 8) * r), z = cc(s.z + Math.cos((k * Math.PI) / 8) * r);
    if (taken.some((p) => dist(p[0], p[1], x, z) < 0.85)) continue;
    if (!bodyOpenAt(sim.world, x, z) || sim.world.waterAt(x, z) || sim.world.solids.tooNear(x, z, undefined, 0.45) || (!s.scale && sim.world.treeAt(x, z, 0.45))) continue;
    // a spot behind the wall of the room is free as well, but the way there goes round
    // the house: chests in the living room were served from the yard outside. Looked at
    // below the windows, which start at one metre
    const y = sim.world.baseOf(s) + 0.5, behind = (sim.world.losBlocked(s.x, y, s.z, x, y, z) ? 50 : 0) + (sim.plans.inside(x, z) && !sim.plans.reachable(x, z) ? 80 : 0); // nor a pocket between beds and walls nobody gets into
    const score = behind + (from ? dist(x, z, from.x, from.z) * 0.3 + r : Math.max(Math.abs(x), Math.abs(z)) + r * 0.5);
    if (score < bs) { bs = score; best = [x, z]; }
  }
  return best;
}
// The path search goes from cell to cell (half a metre) and only arrives in a cell a body
// fits in. A spot beside a wall may have room while its cell does not, and a goal that can
// never be reached makes the search flood everything it may: this is where they used to
// hang. So every destination is moved to the nearest cell that takes a body.
const cc = (v) => (Math.floor(v / 0.5) + 0.5) * 0.5;
export function cellFor(world, x, z) {
  const y = world.baseOf({ x, z }) + 0.5;
  const best = nearestOpen(world, x, z, (c) => !world.losBlocked(x, y, z, c.x, y, c.z)) || nearestOpen(world, x, z) || nearestOpen(world, x, z, undefined, true); // (behind a car close to a wall there is room for a body, but no way for the search)
  return best ? [best.x, best.z] : [x, z];
}
// At a workbench, not where the other one works.
const atBench = (sim, s, h) => standBy(sim, s, h, undefined, sim.crew().filter((o) => o !== h && o.job?.bench === s.id).map((o) => o.job.steps.find((q) => q.go).go)) || standBy(sim, s, h) || [s.x, s.z];
// Beside a strawberry bed, where nothing else stands.
const bedside = (sim, bed, h) => standBy(sim, bed, h, [2.1, 2.4, 2.8]) || [bed.x - Math.sign(bed.x) * 2.1, bed.z];
const outside = (s, sim) => sim.plans.beyond(s.x, s.z, 0.6);

// Enough in the stores, not counting what others are already on their way to fetch?
export function shortOf(sim, h, cost) {
  for (const [id, n] of Object.entries(cost)) {
    let spoken = 0;
    for (const o of sim.crew()) if (o !== h && o.job?.needs) spoken += Math.max(0, (o.job.needs[id] || 0) - (o.cargo[id] || 0));
    const have = sim.stock.count(id) - spoken + (h.cargo[id] || 0);
    if (have < n) return `not enough ${sim.nameOf(id).toLowerCase()} (${Math.max(0, have)} of ${n})`;
  }
  return null;
}

const kitIn = (sim) => ['medkit', ...sim.ideaItems('medicine')].find((id) => sim.stock.count(id) > 0);

// n pieces of one stretch of wall, in the order they are walked: the most urgent piece (the
// first of `open`), its neighbours on one side of it and then on the other, from the end the
// builder is nearer to. Taken as they came, five pieces went 0, -1, 1, -2, 2: a walk to and fro
// across the gate for every board.
function stretch(open, n, h) {
  if (!open.length) return [];
  const first = open[0], same = open.filter((s) => s.side === first.side && s.row === first.row), at = new Map(same.map((s) => [s.i, s]));
  const out = [first];
  for (const dir of (at.has(first.i + 1) ? [1, -1] : [-1, 1])) for (let k = first.i + dir; out.length < n && at.has(k); k += dir) out.push(at.get(k));
  // a short stretch: the next most urgent pieces elsewhere fill it up
  for (const s of open) if (out.length < n && !out.includes(s)) out.push(s);
  const run = out.filter((s) => s.side === first.side && s.row === first.row).sort((a, b) => a.i - b.i), rest = out.filter((s) => !run.includes(s));
  const ends = [run[0], run.at(-1)];
  if (dist(h.x, h.z, ends[1].x, ends[1].z) < dist(h.x, h.z, ends[0].x, ends[0].z)) run.reverse();
  return [...run, ...rest];
}

// The steps that clear what stands where something is to be built (Plans.blockersOf): hedges and
// sheds taken apart, garden trees felled.
const CLEAR = { hedge: { work: 4, gives: { wood: 1 } }, oldshed: { work: 14, gives: { wood: 6, nails: 2 } } };
function clearing(sim, h, list) {
  return list.flatMap((s) => {
    const at = standBy(sim, s, h, s.scale ? [0.95, 1.2, 1.5] : [STRUCTURES[s.type].half + 0.55, STRUCTURES[s.type].half + 0.8, STRUCTURES[s.type].half + 1.1]) || [s.x, s.z];
    return s.scale ? [{ go: at, stop: 0.5 }, { work: sim.workTime(h, 7 * s.scale + 1, 'builder'), face: [s.x, s.z], noise: 'chop' }, { do: 'fell', id: s.id }]
      : [{ go: at, stop: 0.5 }, { work: sim.workTime(h, CLEAR[s.type].work, 'builder'), face: [s.x, s.z] }, { do: 'clear', id: s.id }];
  });
}
const MAKE = {
  // `house`: a bed or a chest for a house they took over (takeover.js), however many there are
  build(sim, h, { what, where, count = 1, house = null }) {
    const r = sim.buildRecipe(what);
    if (!r) return no(`nobody knows how to build "${what}"`);
    what = r.key;
    const side = SIDES.includes(where) ? where : null, beyond = r.on === 'front' || r.on === 'outer';
    let n = Math.max(1, Math.min(r.on === 'ring' || beyond ? 5 : 1, count || 1)), sites;
    if (r.on === 'ring') {
      const open = sim.plans.openSlots(side, sim.lost).filter((s) => !claimedBy(sim, h, s.id));
      sites = stretch(what === 'palisade' ? open.filter((s) => s.kind !== 'gate') : open.filter((s) => s.kind === what), n, h)
        .map((s) => ({ ...s, type: s.kind }));
      if (!sites.length) return no(side ? `no place for a ${r.name.toLowerCase()} is open on the ${side} side` : `no place for a ${r.name.toLowerCase()} is open`);
    } else {
      const have = sim.countOf(what);
      if (house ? !sim.plans.lived.has(house) : have >= (r.max ?? 99)) return no(`there are ${have} already, that is enough`);
      n = Math.min(n, Math.max(1, (r.max ?? 99) - have));
      if (beyond) {
        sites = stretch((r.on === 'outer' ? sim.plans.openOuter(side) : sim.plans.openFront(side || sim.worstSide())).filter((s) => !claimedBy(sim, h, s.id)), n, h).map((s) => ({ ...s, type: r.on === 'outer' ? s.kind : what }));
      } else {
        const p = sim.plans.place(what, r.effect, sim, { house });
        sites = p && !claimedBy(sim, h, `spot:${p.x}:${p.z}`) ? [{ ...p, id: null, claim: `spot:${p.x}:${p.z}`, type: what }] : [];
      }
      if (!sites.length) return no('there is no room for it');
    }
    // as many as the stores and one back allow
    const costOf = (s) => (r.on === 'ring' || r.on === 'outer' ? sim.buildRecipe(s.type).cost : r.cost);
    const sum = (list) => { const c = {}; for (const s of list) for (const [id, q] of Object.entries(costOf(s))) c[id] = (c[id] || 0) + q; return c; };
    while (sites.length > 1 && (shortOf(sim, h, sum(sites)) || sizeOfAll(sum(sites)) > sim.carryOf(h))) sites.pop();
    const needs = sum(sites), short = shortOf(sim, h, needs);
    if (short) return no(short);
    const steps = [{ fetch: needs }], gone = new Set();
    // a new wall outside the old one that still holds (takeover.js) is built from outside: the strip between the two has no way out once it is closed
    const E = r.on === 'ring' && sim.takeover.between() && sim.plans.enclosed(), apart = (s) => { const v = sideVec(s.side); return !!E && !E.inside(s.x - v.x * 1.25, s.z - v.z * 1.25); };
    for (const s of sites) {
      const way = sim.plans.blockersOf(s, STRUCTURES[s.type]?.half ?? 0.5).filter((b) => !gone.has(b.id));
      for (const b of way) gone.add(b.id);
      steps.push(...clearing(sim, h, way));
      const inner = s.side ? sideVec(s.side) : { x: 0, z: 0 }, back = s.row === undefined ? 1.25 : -1.1;
      // at the corners that spot would be inside the next wall
      // behind the piece, inside; at a corner that spot is inside the next wall: then beside it
      const x = s.x - inner.x * back, z = s.z - inner.z * back, open = r.on !== 'ring' || (bodyOpenAt(sim.world, x, z) && sim.plans.inside(x, z));
      const v = s.side && sideVec(s.side), free = apart(s) ? sim.plans.standsOutside(s) || standBy(sim, s, { x: s.x - v.x * 3, z: s.z - v.z * 3 }) : (beyond || !open) && standBy(sim, s);
      steps.push(free ? { go: free, stop: 0.5 } : { go: [x, z], stop: s.side ? 0.7 : 1.5 }, { work: sim.workTime(h, sim.buildRecipe(s.type).time, 'builder'), face: [s.x, s.z] }, { do: 'place', site: s });
    }
    const at = side || sites[0].side;
    return { out: beyond || sites.some(apart), steps, needs, claims: sites.map((s) => s.id || s.claim), label: `building ${sites.length > 1 ? `${sites.length} pieces of wall` : `a ${r.name.toLowerCase()}`}${at ? ` on the ${at} side` : ''}`.replace('pieces of wall', r.on === 'ring' ? 'pieces of wall' : r.on === 'outer' ? 'barricades' : `× ${r.name.toLowerCase()}`) };
  },

  repair(sim, h, { where }) {
    const side = SIDES.includes(where) ? where : null;
    const door = [...sim.world.doors.values()].find((d) => sim.plans.livedIds().includes(d.buildingId) && (d.broken || d.hp < 90) && !claimedBy(sim, h, d.id));
    if (door && (door.broken || !side)) {
      const needs = { wood: 3, nails: 2 }, short = shortOf(sim, h, needs);
      if (short) return no(short);
      return { needs, claims: [door.id], label: 'fixing a house door', steps: [{ fetch: needs }, { go: [door.x, door.z - door.side], stop: 0.9 }, { work: sim.workTime(h, 7, 'builder'), face: [door.x, door.z] }, { do: 'door', id: door.id }] };
    }
    const holes = sim.holes.filter((k) => !claimedBy(sim, h, k));
    if (holes.length && !side) {
      const first = parseVkey(holes[0]), near = holes.filter((k) => { const p = parseVkey(k); return Math.hypot(p[0] - first[0], p[2] - first[2]) < 4; }).slice(0, 8);
      const needs = { wood: Math.ceil(near.length / 2) }, short = shortOf(sim, h, needs);
      if (short) return no(short);
      const x = (first[0] + 0.5) * V, z = (first[2] + 0.5) * V, id = sim.plans.houseAt(x, z) || 'ls-home', b = sim.homes.building(id), [mx, mz] = id === 'ls-home' ? [4.6, 3.6] : [b.size.w / 2 - 1.1, b.size.d / 2 - 1.1];
      const into = (v, c, m) => c + Math.sign(v - c) * Math.min(Math.abs(v - c), m), inX = into(x, b.pos.x, mx), inZ = into(z, b.pos.z, mz);
      return { needs, claims: near, label: 'patching holes in the house wall', steps: [{ fetch: needs }, { go: [inX, inZ], stop: 0.7 }, { work: sim.workTime(h, 2 + near.length, 'builder'), face: [x, z] }, { do: 'patch', keys: near }] };
    }
    if (sim.lost.size) {
      const gap = sim.plans.openSlots(side, sim.lost).find((s) => sim.lost.has(s.id) && !claimedBy(sim, h, s.id));
      if (gap) { const j = MAKE.build(sim, h, { what: gap.kind, where: gap.side, count: 4 }); if (j.steps) j.label = `closing holes in the ${gap.side} wall`; return j; }
    }
    const hurt = [...sim.world.structures.values()].filter((s) => !s.town && s.maxHp && s.hp < s.maxHp * 0.85 && s.type !== 'sapling' && (!side || sim.plans.sideAt(s.x, s.z) === side) && !claimedBy(sim, h, s.id) && (!outside(s, sim) || sim.safeOut()) && !(sim.avoid.get(`mend:${s.id}`) > sim.t))
      .sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp);
    if (!hurt.length) return no(side ? `nothing on the ${side} side is damaged` : 'nothing is damaged');
    // one trip stays on one side of the wall
    const mine = hurt.filter((s) => outside(s, sim) === outside(hurt[0], sim) && dist(s.x, s.z, hurt[0].x, hurt[0].z) < 7).slice(0, 5)
      .map((s) => ({ s, at: standBy(sim, s) })).filter((m) => m.at);
    if (!mine.length) { sim.avoid.set(`mend:${hurt[0].id}`, sim.t + 300); return no('nobody can get at the damaged part'); }
    const needs = { wood: Math.max(1, Math.ceil(mine.reduce((n, { s }) => n + (s.maxHp - s.hp) / 160, 0))) }, short = shortOf(sim, h, needs);
    if (short) return no(short);
    const steps = [{ fetch: needs }];
    for (const { s, at } of mine) {
      steps.push({ go: at, stop: 0.45, soft: `mend:${s.id}`, skip: 2 }, { work: sim.workTime(h, 2.5, 'builder'), face: [s.x, s.z] }, { do: 'mend', id: s.id });
    }
    steps.push({ do: 'spend', cost: needs });
    return { out: outside(mine[0].s, sim), needs, claims: mine.map((m) => m.s.id), label: `repairing ${plural(mine.length, 'damaged part')} (${sim.plans.sideAt(mine[0].s.x, mine[0].s.z)})`, steps };
  },

  reinforce(sim, h, { where }) {
    const side = SIDES.includes(where) ? where : sim.worstSide();
    const mine = sim.plans.slots.filter((s) => s.side === side).sort((a, b) => Math.abs(a.i) - Math.abs(b.i)).map((s) => sim.plans.at(s))
      .filter((s) => s && !s.tier && !claimedBy(sim, h, s.id)).slice(0, 3);
    if (!mine.length) return no(`the ${side} wall has nothing left to reinforce`);
    const needs = { metal: mine.length, nails: 2 * mine.length }, short = shortOf(sim, h, needs);
    if (short) return no(short);
    const v = sideVec(side);
    return { needs, claims: mine.map((s) => s.id), label: `reinforcing the ${side} wall with metal`, steps: [{ fetch: needs }, ...mine.flatMap((s) => [{ go: [s.x - v.x * 1.25, s.z - v.z * 1.25], stop: 0.6 }, { work: sim.workTime(h, 5, 'builder'), face: [s.x, s.z] }, { do: 'plate', id: s.id }])] };
  },

  craft(sim, h, spec) {
    let { what, count = 1 } = spec;
    const r = sim.craftRecipe(what);
    if (!r) return no(`nobody knows how to make "${what}"`);
    what = r.key;
    const lies = r.bench && sim.benchWork(what)[0]; // begun already: go on with that
    if (lies) return MAKE.finish(sim, h, { at: lies, what });
    const bench = r.bench && sim.benchFor(h);
    if (r.bench && !bench) return no('there is no workbench');
    if (bench?.work?.jobs.length >= ON_BENCH && !spec.force) return no('the workbench is full of unfinished work');
    let n = Math.max(1, Math.min(6, count || 1));
    while (n > 1 && (shortOf(sim, h, times(r.cost, n)) || sizeOfAll(times(r.cost, n)) > sim.carryOf(h))) n--;
    const needs = times(r.cost, n), short = shortOf(sim, h, needs);
    if (short) return no(short);
    if (bench) return { needs, bench: bench.id, label: `making ${r.name.toLowerCase()}${n > 1 ? ` ×${n}` : ''}`, steps: [{ fetch: needs }, { go: atBench(sim, bench, h), stop: 0.5 }, { bench: 'put', what, n }, { bench: 'work' }, { store: 1 }] };
    const at = { x: 0, z: 0.5 };
    return { needs, label: `making ${r.name.toLowerCase()}${n > 1 ? ` ×${n}` : ''}`, steps: [{ fetch: needs }, { go: standBy(sim, at) || [at.x, at.z], stop: 0.5 }, { work: sim.craftTime(h, r.time * n), face: [at.x, at.z] }, { do: 'make', what, n }, { store: 1 }] };
  },

  // Go on with what lies on a bench (whoever began it was called away), or help with it.
  finish(sim, h, { at = null, what = null }) {
    const list = (at ? [at] : [...sim.world.structures.values()]).filter((s) => s.work);
    if (!list.length) return no('nothing lies unfinished on the workbench');
    const free = list.filter((s) => sim.atBench(s, h) < BENCH.HANDS).sort((a, b) => dist(a.x, a.z, h.x, h.z) - dist(b.x, b.z, h.x, h.z))[0];
    if (!free) return no('two are at the workbench already');
    const j = free.work.jobs.find((q) => at && q.what === what) || free.work.jobs[0];
    return { bench: free.id, lot: j?.id, label: j ? `finishing the ${j.name.toLowerCase()} on the workbench` : 'taking what is finished off the workbench', steps: [{ go: atBench(sim, free, h), stop: 0.5 }, { bench: 'work' }, { store: 1 }] };
  },

  chop(sim, h, { count = 3 }) {
    const trees = sim.world.trees.filter((t) => !sim.world.destroyedTrees.has(t.id) && !(sim.avoid.get(`tree:${t.id}`) > sim.t) && Math.hypot(t.x, t.z) < 240 && !claimedBy(sim, h, t.id))
      .sort((a, b) => Math.hypot(a.x, a.z) + dist(h.x, h.z, a.x, a.z) * 0.4 - Math.hypot(b.x, b.z) - dist(h.x, h.z, b.x, b.z) * 0.4);
    if (!trees.length) return no('there are no trees left');
    const mine = [trees[0], ...trees.slice(1).filter((t) => dist(t.x, t.z, trees[0].x, trees[0].z) < 12)].slice(0, Math.max(1, Math.min(4, count || 3)));
    return { out: true, claims: mine.map((t) => t.id), label: 'cutting wood', steps: [...mine.flatMap((t) => [{ go: standBy(sim, t, h, [0.95, 1.2]) || [t.x, t.z], stop: 0.45, soft: `tree:${t.id}`, skip: 2 }, { work: sim.workTime(h, 7 * t.scale + 1, 'builder'), face: [t.x, t.z], noise: 'chop' }, { do: 'fell', id: t.id }]), { store: 1 }] };
  },

  // Hedges and old sheds in the gardens: ground to build on, and a little wood.
  clear(sim, h, { what, where, count = 4 }) {
    const side = SIDES.includes(where) ? where : null, kind = /shed/i.test(what || '') ? 'oldshed' : /hedge/i.test(what || '') ? 'hedge' : null;
    const all = [...sim.world.structures.values()].filter((s) => s.clear && (!kind || s.type === kind || s.id === what) && (!side || sim.plans.sideAt(s.x, s.z) === side) && !claimedBy(sim, h, s.id) && !(sim.avoid.get(`clear:${s.id}`) > sim.t))
      .sort((a, b) => Math.hypot(a.x, a.z) + dist(a.x, a.z, h.x, h.z) * 0.4 - Math.hypot(b.x, b.z) - dist(b.x, b.z, h.x, h.z) * 0.4);
    if (!all.length) return no('there is nothing left to clear in the gardens');
    const mine = all[0].type === 'oldshed' ? [all[0]] : [all[0], ...all.slice(1).filter((s) => s.type === 'hedge' && dist(s.x, s.z, all[0].x, all[0].z) < 4.5)].slice(0, Math.max(1, Math.min(4, count || 4)));
    return { out: mine.some((s) => outside(s, sim)), claims: mine.map((s) => s.id), label: mine[0].type === 'oldshed' ? 'taking an old shed apart' : 'clearing the hedges', steps: [...clearing(sim, h, mine).map((s) => (s.go ? { ...s, soft: `clear:${mine[0].id}`, skip: 2 } : s)), { store: 1 }] };
  },

  planttree(sim, h, { count = 2 }) {
    const spots = [], n = Math.max(1, Math.min(4, count || 2, sim.stock.count('sapling')));
    // on their own ground outside the wall; where that is full, on the land within 60 m of it
    const b = boundsOf(sim.plans.yard.plot), between = (lo, hi) => Math.round(lo + Math.random() * (hi - lo));
    for (let i = 0; i < 160 && spots.length < n; i++) {
      const near = i < 80, x = near ? between(b.x0, b.x1) : between(b.x0 - 60, b.x1 + 60), z = near ? between(b.z0, b.z1) : between(b.z0 - 60, b.z1 + 60);
      if ((near ? !sim.plans.onPlot(x, z) : polyDist(sim.plans.yard.plot, x, z) > 60) || !sim.plans.beyond(x, z, 3) || !bodyOpenAt(sim.world, x, z) || sim.world.waterAt(x, z, 1) || !rootsIn(sim.world, x, z) || sim.avoid.get(`tree:${x}:${z}`) > sim.t) continue;
      if (sim.world.trees.some((t) => !sim.world.destroyedTrees.has(t.id) && dist(t.x, t.z, x, z) < 2.6)) continue;
      if ([...sim.world.structures.values(), ...spots].some((s) => dist(s.x, s.z, x, z) < 2.6)) continue;
      if (Object.values(sim.world.buildings).some((b) => Math.abs(x - b.pos.x) < b.size.w / 2 + 2 && Math.abs(z - b.pos.z) < b.size.d / 2 + 2)) continue;
      spots.push({ x, z });
    }
    const needs = { sapling: spots.length }, short = shortOf(sim, h, { sapling: Math.max(1, spots.length) });
    if (short) return no(short);
    if (!spots.length) return no('no good place for a tree');
    return { out: true, needs, label: `planting ${plural(spots.length, 'tree')}`, steps: [{ fetch: needs }, ...spots.flatMap((s) => [{ go: [s.x, s.z], stop: 0.9, soft: `tree:${s.x}:${s.z}`, skip: 2 }, { work: 4, face: [s.x, s.z] }, { do: 'sapling', x: s.x, z: s.z }])] };
  },

  plant(sim, h) {
    const bed = sim.gardens().find((g) => !g.sown && !claimedBy(sim, h, g.id));
    if (!bed) return no('every strawberry bed is planted');
    const needs = { seed: 1 }, short = shortOf(sim, h, needs);
    if (short) return no(short);
    const at = bedside(sim, bed, h);
    return { needs, claims: [bed.id], label: 'planting strawberries', steps: [{ fetch: needs }, { go: at, stop: 0.5 }, { work: sim.workTime(h, 6, 'farmer'), face: [bed.x, bed.z] }, { do: 'sow', id: bed.id }] };
  },

  harvest(sim, h) {
    const bed = sim.gardens().find((g) => g.sown && (g.crop || 0) >= 3 && !claimedBy(sim, h, g.id));
    if (!bed) return no('nothing is ripe yet');
    const at = bedside(sim, bed, h);
    return { claims: [bed.id], label: 'picking strawberries', steps: [{ go: at, stop: 0.5 }, { work: sim.workTime(h, 5, 'farmer'), face: [bed.x, bed.z] }, { do: 'pickBerries', id: bed.id }, { store: 1 }] };
  },

  loot(sim, h, { where }) {
    const left = (b) => b.containers.filter((c) => (!c.searched || sim.world.containerItems.get(c.id)?.length) && !claimedBy(sim, h, c.id));
    const houses = Object.values(sim.world.buildings);
    let b = houseNo(sim, parseInt(String(where).match(/\d+/)?.[0] ?? '', 10)) || (/home|here/i.test(where || '') ? sim.plans.livedIds().map((id) => sim.homes.building(id)).find((x) => left(x).length) || houseNo(sim, 0) : null);
    // what they know: a house nobody has been to, one with things left in it, or one not seen
    // for a while (people pass through at night and leave things behind)
    const worth = (x) => { const k = sim.map.houses[x.number]; return !x.number ? left(x).length > 0 : !k || k.left > 0 || sim.t - k.at > SIM.DAY * 1.2; };
    if (b && !worth(b)) return no(`${b.number ? `house ${b.number}` : 'our own house'} was empty`);
    // near, much in it, and none of the dead seen there; the big buildings only with company
    const few = sim.crew().length < 4, cost = (x) => wayLength(sim, h.x, h.z, x.pos.x, x.pos.z) - Math.min(left(x).length, 8) * 4 + (sim.map.houses[x.number]?.dead || 0) * 9 + (few && (x.kind === 'supermarket' || x.kind === 'school') ? 45 : 0);
    b ||= houses.filter(worth).sort((p, q) => cost(p) - cost(q))[0];
    if (!b) return no('every house was empty when they last looked');
    if (!left(b).length) return { out: true, house: b.number, label: `having a look into ${sim.houseName(b)}`, steps: [...doorOf(sim, b), { work: 3 }, { do: 'looted', n: b.number }] };
    let x = h.x, z = h.z;
    const mine = [], rest = left(b).map((c) => ({ c, p: sim.world._containerWorld(b, c) }));
    const share = sim.crew().some((o) => o !== h && o.job?.house === b.number) ? Math.ceil(rest.length / 2) : rest.length;
    while (rest.length && mine.length < share) { // nearest first
      rest.sort((p, q) => dist(x, z, p.p.x, p.p.z) - dist(x, z, q.p.x, q.p.z));
      const n = rest.shift(); mine.push(n); x = n.p.x; z = n.p.z;
    }
    // the cars in front of it first, then in through the door
    // (beside a cupboard, on the side one comes from; behind a car one stands where its record says)
    let from = { x: h.x, z: h.z };
    const spotOf = (m) => { const box = !m.c.car && sim.world.solids.get(m.c.id), p = box && besideOf(sim.world, box, from); from = p || m.p; return p ? { go: [p.x, p.z], stop: 0.4 } : { go: [m.p.x, m.p.z], stop: 1.2 }; };
    const visit = (l) => l.flatMap((m) => [spotOf(m), { search: [b.id, m.c.id] }]), cars = mine.filter((m) => m.c.car), rooms = mine.filter((m) => !m.c.car);
    return { out: b.number > 0 && !sim.plans.lived.has(b.id), house: b.number, claims: mine.map((m) => m.c.id), label: b.number ? `searching ${sim.houseName(b)}` : 'searching our own house',
      steps: [...visit(cars), ...(rooms.length ? [...doorOf(sim, b), ...visit(rooms), ...doorOf(sim, b).reverse()] : []), { do: 'looted', n: b.number }, { store: 1 }] };
  },

  // Out to where the animals are; what happens there is in hunt.js.
  hunt(sim, h, { where }) {
    const gun = sim.gunOf(h), own = roundsOf(h);
    if (!gun) return no('that needs a gun or a crossbow');
    if (own < 6) return no(`${h.name} has not enough rounds`);
    if (sim._rounds() - (gun === 'crossbow' ? 0 : own) < 20) return no('the rounds are needed for the defence');
    if (sim.danger()) return no('not while an attack is going on');
    if (isNight(sim.t)) return no('nobody hunts in the dark');
    if (sim.crew().filter((o) => o !== h && o.job?.do === 'hunt').length >= 2) return no('two are out hunting already');
    const p = huntingPlace(sim, h, where) || (where && huntingPlace(sim, h));
    if (!p) return no('nobody knows where animals are');
    const shelter = sim.plans.shelter(sim.crew().indexOf(h)); // home, also with empty hands
    return { out: true, place: p.name, label: `hunting at ${p.name}`, steps: [{ go: [p.x, p.z], stop: 22, soft: 'way there' }, { hunt: p.name }, { store: 1 }, { go: [shelter.x, shelter.z], stop: 8, soft: 'way home' }] };
  },

  cook(sim, h, { count = 6 }) {
    const fire = [...sim.world.structures.values()].filter((s) => s.type === 'campfire').sort((a, b) => dist(a.x, a.z, h.x, h.z) - dist(b.x, b.z, h.x, h.z))[0];
    if (!fire) return no('there is no campfire');
    const cost = (n) => ({ rawmeat: n, wood: Math.ceil(n / COOK.PIECES) * COOK.WOOD });
    let n = Math.max(1, Math.min(6, count > 1 ? count : 6));
    while (n > 1 && shortOf(sim, h, cost(n))) n--;
    const needs = cost(n), short = shortOf(sim, h, needs);
    if (short) return no(short);
    return { needs, label: 'cooking meat', steps: [{ fetch: needs }, { go: standBy(sim, fire, h) || [fire.x, fire.z], stop: 0.5 }, { work: Math.ceil(n / COOK.PIECES) * COOK.TIME, face: [fire.x, fire.z] }, { do: 'cook', n }, { store: 1 }] };
  },

  collect(sim, h) {
    const items = [...sim.world.droppedItems.values()].filter((i) => sim.map.drops.has(i.id) && !claimedBy(sim, h, i.id) && !(sim.avoid.get(i.id) > sim.t) && Math.hypot(i.x, i.z) < 110);
    if (!items.length) return no('nobody saw anything lying around');
    let x = h.x, z = h.z, room = roomLeft(sim, h);
    const mine = [];
    while (items.length && mine.length < 10 && room > 0) {
      items.sort((a, b) => dist(x, z, a.x, a.z) - dist(x, z, b.x, b.z));
      const i = items.shift();
      if (mine.length && dist(x, z, i.x, i.z) > 22) break;
      mine.push(i); x = i.x; z = i.z; room -= sizeOf(i.itemId) * i.qty;
    }
    return { out: mine.some((i) => sim.plans.beyond(i.x, i.z, 0)), claims: mine.map((i) => i.id), label: 'collecting what the dead left behind', steps: [...mine.flatMap((i) => [{ go: [i.x, i.z], stop: 1.3, soft: i.id }, { do: 'pick', id: i.id }]), { store: 1 }] };
  },

  store(sim, h) {
    if (!sizeOfAll(h.cargo)) return no('nothing to put away');
    return { label: 'putting things away', steps: [{ store: 1 }] };
  },

  organize(sim, h) {
    const bare = sim.stock.chests().filter((c) => !c.label);
    const moves = sim.stock.misplaced().filter((m) => !claimedBy(sim, h, `${m.from.id}:${m.id}`)).slice(0, 4);
    if (!moves.length && !bare.length) return no('the stores are tidy');
    return { claims: moves.map((m) => `${m.from.id}:${m.id}`), label: 'sorting the stores', steps: [...bare.map((c) => ({ do: 'label', id: c.id })), ...moves.flatMap((m) => [{ go: [m.from.x, m.from.z], stop: 1.3 }, { do: 'takeout', id: m.from.id, item: m.id }]), { store: 1 }] };
  },

  guard(sim, h, { where }) {
    const side = SIDES.includes(where) ? where : sim.worstSide(), taken = sim.crew().filter((o) => o !== h && o.job?.do === 'guard').length;
    const posts = sim.plans.posts(side), p = posts[taken % Math.max(1, posts.length)];
    if (!p) return no(`there is no post on the ${side} side`);
    return { watch: true, label: `keeping watch on the ${side} side`, steps: [{ go: [p.x, p.z], stop: 0.6 }, { work: 70, face: [p.face.x, p.face.z] }] };
  },

  // a piece of meat for whoever is hungry enough to need all of it, berries for the small hunger
  eat(sim, h) {
    const foods = [...sim.ideaItems('meal'), ...(h.hunger < 100 - FOOD.meat ? ['meat', 'strawberry'] : ['strawberry', 'meat']), 'food'].filter((id) => sim.stock.count(id) + (h.cargo[id] || 0) > 0);
    if (!foods.length) return no('there is nothing to eat');
    const id = foods[0], gap = 100 - h.hunger, n = Math.max(1, Math.min(sim.stock.count(id) + (h.cargo[id] || 0), Math.floor(gap / sim.foodValue(id)) || 1, 5));
    return { needs: { [id]: n }, label: 'eating', steps: [{ fetch: { [id]: n } }, { work: 3 }, { do: 'eat', id, n }] };
  },

  // At a rain barrel with water in it, one cup after the other.
  drink(sim, h) {
    const spoken = (b) => sim.crew().reduce((n, o) => n + (o !== h && o.job?.barrel === b.id ? 2 : 0), 0);
    const b = sim.barrels().filter((x) => x.water >= (1 + spoken(x)) * BARREL.CUP).sort((p, q) => dist(p.x, p.z, h.x, h.z) - dist(q.x, q.z, h.x, h.z))[0];
    const jar = !b && sim.jarWater >= 1 && sim.stock.nearestWith(sim.ideaItems('jar'), h.x, h.z);
    if (jar) return { label: 'drinking from the stored water', steps: [{ go: [jar.x, jar.z], stop: 1.35 }, { work: 2 }, { do: 'jar' }] };
    if (!b && h.thirst < 45 && sim.stock.count('strawberry') + (h.cargo.strawberry || 0) >= 4) { // juicy, better than nothing
      const n = Math.min(8, sim.stock.count('strawberry') + (h.cargo.strawberry || 0));
      return { needs: { strawberry: n }, label: 'eating strawberries against the thirst', steps: [{ fetch: { strawberry: n } }, { work: 3 }, { do: 'eat', id: 'strawberry', n }] };
    }
    if (!b) return no(sim.barrels().length ? 'the rain barrels are empty' : 'there is no rain barrel');
    return { barrel: b.id, label: 'drinking', steps: [{ go: standBy(sim, b) || [b.x, b.z], stop: 0.9 }, { work: 2 }, { do: 'drink', id: b.id }] };
  },

  // Tear something down: half the material comes back, what was in it goes into the stores.
  // `what`: an id, or a name/kind, the nearest one of it.
  demolish(sim, h, { what, why = '' }) {
    const w = sim.world, all = [...w.structures.values()].filter((s) => !s.town && (!s.id.startsWith('prop:') || /prop|sink|sofa|counter|table/.test(String(what)))); // not the town's
    const k = String(what || '').toLowerCase();
    if (w.structures.get(what)?.clear || /^(old )?(hedges?|sheds?)$/.test(k)) return MAKE.clear(sim, h, { what }); // the gardens as they found them
    const s = (w.structures.get(what)?.town ? null : w.structures.get(what)) || all.filter((x) => x.type === k || x.look === k || sim.labelOf(x) === k || sameName(sim.labelOf(x), k)).sort((a, b) => dist(a.x, a.z, h.x, h.z) - dist(b.x, b.z, h.x, h.z))[0];
    if (!s) return no(`there is no ${what} to tear down`);
    if (s.type === 'grave') return no('nobody touches a grave');
    if (claimedBy(sim, h, s.id)) return no('somebody is at it already');
    if (sim.takeover.keepsOld && sim.obsolete.has(s.id) && s.id.startsWith('ring:')) return no('the old wall stands until the new one is closed');
    if (s.type === 'garden' && s.sown && (s.crop || 0) > 0) return no('there are strawberries growing in it');
    const at = standBy(sim, s, h);
    if (!at) return no('nobody can get at it');
    // what is left of an older plan comes down a stretch at a time: the pieces beside it on the same side, one trip to the stores
    const more = sim.obsolete.has(s.id) ? [...sim.obsolete].map((id) => w.structures.get(id)).filter((o) => o && o !== s && dist(o.x, o.z, s.x, s.z) < 3.5 && !(sim.takeover.keepsOld && o.id.startsWith('ring:')) && outside(o, sim) === outside(s, sim) && !claimedBy(sim, h, o.id)).sort((a, b) => dist(a.x, a.z, s.x, s.z) - dist(b.x, b.z, s.x, s.z)).slice(0, 3).map((o) => ({ o, at: standBy(sim, o, h) })).filter((m) => m.at) : [];
    const steps = [{ go: at, stop: 0.45 }, { work: sim.workTime(h, 6, 'builder'), face: [s.x, s.z] }, { do: 'demolish', id: s.id, why }];
    for (const { o, at: a2 } of more) steps.push({ go: a2, stop: 0.45, soft: `tear:${o.id}`, skip: 2 }, { work: sim.workTime(h, 6, 'builder'), face: [o.x, o.z] }, { do: 'demolish', id: o.id, why });
    return { out: outside(s, sim), claims: [s.id, ...more.map((m) => m.o.id)], label: `tearing down the ${more.length ? `${sim.labelOf(s)} and ${more.length} beside it` : sim.labelOf(s)}${why ? ` (${why})` : ''}`, steps: [...steps, { store: 1 }] };
  },

  // A new room: plank walls in the yard against the house, then a doorway knocked into it.
  // The ones behind it later, where the outline leaves room.
  annex(sim, h, { where }) {
    const P = sim.plans, open = Object.keys(P.annexes).filter((k) => !P.annexDone(k)), ready = (k) => !P.annexes[k].after || P.annexDone(P.annexes[k].after);
    const asked = open.find((x) => x === where) || open.find((x) => String(where || '').includes(x)), keys = open.filter((k) => ready(k) && P.annexFits(k));
    if (asked && !ready(asked)) return no(`the ${P.annexes[asked].after} room comes first`);
    if ((asked && !P.annexFits(asked)) || (!keys.length && open.some(ready))) return no('there is no room for it inside the wall');
    const k = asked || keys.sort((a, b) => P.annexBlockers(a).length - P.annexBlockers(b).length || sim.annexStarted(b) - sim.annexStarted(a))[0];
    if (!k) return no('the house has all the rooms it can have');
    const blocker = P.annexBlockers(k)[0];
    if (blocker) { const r = MAKE.demolish(sim, h, { what: blocker.id, why: `in the way of the new room` }); if (r.steps) return { ...r, annex: k }; return r; }
    const r = P.annexes[k].room, way = P.blockersOf({ x: (r.x0 + r.x1) / 2, z: (r.z0 + r.z1) / 2 }, 3.1).filter((b) => !claimedBy(sim, h, b.id)).slice(0, 4);
    if (way.length) return { annex: k, claims: way.map((b) => b.id), label: 'clearing the ground for a new room', steps: [...clearing(sim, h, way), { store: 1 }] };
    const walls = P.annexWalls(k).filter((s) => !P.at(s) && !claimedBy(sim, h, s.id)).slice(0, 4);
    if (walls.length) {
      const cost = sim.buildRecipe('partition').cost, needs = times(cost, walls.length), short = shortOf(sim, h, needs);
      if (short) return no(short);
      return { needs, annex: k, claims: walls.map((s) => s.id), label: `building the walls of a new room (${k})`, steps: [{ fetch: needs }, ...walls.flatMap((s) => [{ go: standBy(sim, s, h) || [s.x, s.z], stop: 0.5 }, { work: sim.workTime(h, 4, 'builder'), face: [s.x, s.z] }, { do: 'place', site: { ...s, why: '' } }])] };
    }
    const a = P.annexes[k];
    if (!a.door) return no('somebody is at it already'); // a back room needs no knocking: its last boards are in other hands
    const inside = { x: (a.door.x0 + a.door.x1) / 2, z: a.door.side * (HOME.d / 2 - 1.1) };
    return { annex: k, claims: [`knock:${k}`], label: `knocking a doorway into the house for the new room (${k})`, steps: [{ go: [inside.x, inside.z], stop: 0.6 }, { work: sim.workTime(h, 12, 'builder'), face: [inside.x, a.door.side * 9] }, { do: 'knock', k }] };
  },

  // The way from a house they take over to the gardens (takeover.js): once nothing of the old wall is in between.
  backdoor(sim, h) {
    const T = sim.takeover;
    if (T.stage !== 'door') return no(T.on ? 'the wall round it has to be closed first' : 'there is no house to be joined');
    if (!T.joined()) return no('the old wall is still between the houses');
    if (sim.crew().some((o) => o !== h && o.job?.claims?.includes('backdoor'))) return no('somebody is at it already');
    const D = sim.homes.backDoor(T.id), x = (D.x0 + D.x1) / 2, way = sim.plans.blockersOf({ x, z: D.z + D.side * 1.2 }, 1).filter((b) => !claimedBy(sim, h, b.id));
    if (D.cells.every((c) => sim.world.destroyed.has(c))) return no('it is open already');
    return { claims: ['backdoor', ...way.map((b) => b.id)], label: 'knocking a back door into the new house', steps: [...clearing(sim, h, way), { go: [x, D.z - D.side * 1.25], stop: 0.6 }, { work: sim.workTime(h, 12, 'builder'), face: [x, D.z + D.side * 3] }, { do: 'backdoor', id: T.id }] };
  },
  // Out of a chest that is too full into one in a house they took over, what belongs there by its label.
  movechest(sim, h) {
    const fill = (c) => sizeOfAll(c.items) / (c.room || CHEST_ROOM), next = (c) => sim.plans.lived.has(sim.plans.houseAt(c.x, c.z)), all = sim.stock.chests();
    for (const to of all.filter((c) => next(c) && c.label && fill(c) < 0.6)) for (const from of all.filter((c) => !next(c) && fill(c) > 0.8).sort((a, b) => fill(b) - fill(a))) {
      const id = Object.keys(from.items).filter((k) => groupOf(k) === to.label).sort((a, b) => from.items[b] * sizeOf(b) - from.items[a] * sizeOf(a))[0];
      if (!id || claimedBy(sim, h, `${from.id}:${id}`)) continue;
      return { claims: [`${from.id}:${id}`], label: 'carrying stores over to the new house', steps: [{ go: standBy(sim, from, h) || [from.x, from.z], stop: 0.5 }, { do: 'takeout', id: from.id, item: id }, { go: standBy(sim, to, h) || [to.x, to.z], stop: 0.5 }, { do: 'putin', id: to.id }, { store: 1 }] };
    }
    return no('nothing has to be carried over');
  },

  // A full barrel catches nothing more: what is in it goes into jars, for dry days.
  filljars(sim, h) {
    const room = sim.jarRoom() - (sim.jarWater || 0), b = sim.barrels().filter((x) => x.water >= BARREL.MAX * 0.8).sort((p, q) => q.water - p.water)[0];
    if (room < 1) return no(sim.jarRoom() ? 'every jar is full' : 'there are no jars');
    if (!b) return no('no barrel is full enough');
    return { claims: [`fill:${b.id}`], label: 'filling jars with water', steps: [{ go: standBy(sim, b) || [b.x, b.z], stop: 0.9 }, { work: 5 }, { do: 'filljars', id: b.id }] };
  },

  // Sits down with a stool, a chair, whatever they thought of against tired legs.
  refresh(sim, h) {
    const id = sim.ideaItems('rest').find((i) => sim.stock.count(i) > 0);
    if (!id) return no('there is nothing to rest on');
    if (h.rest > 70) return no(`${h.name} is not tired`);
    return { label: `resting on a ${sim.nameOf(id).toLowerCase()}`, steps: [{ fetch: { [id]: 1 } }, { work: 14 }, { do: 'refresh', id }, { store: 1 }] };
  },

  sleep(sim, h) {
    const bed = [...sim.world.structures.values()].filter((s) => s.type === 'bed' && !claimedBy(sim, h, s.id) && !sim.takeover.shut(sim.plans.houseAt(s.x, s.z))).sort((a, b) => (sim.takeover.houseOf(b) === h.house) - (sim.takeover.houseOf(a) === h.house) || dist(a.x, a.z, h.x, h.z) - dist(b.x, b.z, h.x, h.z))[0]; // their own house first
    const p = bed || sim.plans.shelter(sim.crew().indexOf(h), h.house), box = bed && sim.world.solids.get(`bed:${bed.id}`), by = box && besideOf(sim.world, box, h), at = by && (sim.takeover.houseOf(bed) === 'ls-home' || sim.plans.reachable(by.x, by.z) ? by : (([x, z]) => ({ x, z }))(standBy(sim, bed, h) || [by.x, by.z])); // beside it: Sim.sleep lays them down
    return { claims: bed ? [bed.id] : [], label: bed ? 'sleeping' : 'sleeping on the floor', steps: [{ go: at ? [at.x, at.z] : [p.x, p.z], stop: 0.35 }, { sleep: bed ? bed.id : 'floor' }] };
  },

  bandage(sim, h, { who }) {
    const p = (who && sim.byName(who)) || h;
    if (!p.bleeding) return no(`${p.name} is not bleeding`);
    if (claimedBy(sim, h, `blood:${p.id}`)) return no(`somebody is already helping ${p.name}`);
    const own = ammoCount(h, 'bandage') > 0, short = own ? null : shortOf(sim, h, { bandage: 1 });
    if (short) { // a medkit will do, and cloth is a bandage in five seconds
      if (kitIn(sim)) return MAKE.treat(sim, h, { who: p.name });
      if (!shortOf(sim, h, sim.craftRecipe('bandage').cost)) { const j = MAKE.craft(sim, h, { what: 'bandage' }); if (j.steps) return { ...j, claims: [`blood:${p.id}`], steps: [...j.steps.slice(0, -1), ...(p === h ? [] : [{ to: p.id }]), { work: 3 }, { do: 'bandage', who: p.id }], label: 'making a bandage in a hurry' }; }
      return no('there are no bandages');
    }
    return { needs: own ? {} : { bandage: 1 }, claims: [`blood:${p.id}`], label: p === h ? 'bandaging the wound' : `bandaging ${p.name}`, steps: [...(own ? [] : [{ fetch: { bandage: 1 } }]), ...(p === h ? [] : [{ to: p.id }]), { work: sim.workTime(h, 3, 'medic') }, { do: 'bandage', who: p.id }] };
  },

  treat(sim, h, { who }) {
    const p = (who && sim.byName(who)) || h, kit = kitIn(sim);
    if (p.hp > p.maxHp * 0.75 && !p.bleeding) return no(`${p.name} does not need it`);
    if (!kit) return no('there is no medicine');
    if (claimedBy(sim, h, `care:${p.id}`)) return no(`somebody is already helping ${p.name}`);
    return { needs: { [kit]: 1 }, claims: [`care:${p.id}`], label: p === h ? 'treating the wounds' : `treating ${p.name}`, steps: [{ fetch: { [kit]: 1 } }, ...(p === h ? [] : [{ to: p.id }]), { work: sim.workTime(h, 4, 'medic') }, { do: 'treat', who: p.id, id: kit }] };
  },

  gear(sim, h) {
    const want = sim.gearFor(h);
    if (!want.length) return no('well equipped already');
    return { needs: Object.fromEntries(want), label: 'getting equipped', steps: [...want.map(([id, n]) => ({ fetch: { [id]: n }, soft: 1 })), { do: 'equip', want }] };
  },

  // Nothing better to do: practice makes a steadier hand.
  train(sim, h) {
    if (!sim.gunOf(h)) return no('that needs a gun');
    if ((h.drill || 0) >= 20) return no(`${h.name} cannot get much better`);
    // at the back of the yard, aiming into the gardens
    const x = -9 + (sim.crew().indexOf(h) % 6) * 3.5, s = sim.plans.yard.garden === 'north' ? -1 : 1, z = s * Math.max(12, Math.min(18, (s > 0 ? sim.plans.box.z1 : -sim.plans.box.z0) - 2));
    return { label: 'practising to aim', steps: [{ go: [x, z], stop: 0.8 }, { work: 22, face: [x, z + s * 19] }, { do: 'drill' }] };
  },

  rest(sim, h) { const p = sim.plans.shelter(sim.crew().indexOf(h), h.house); return { label: 'taking a break', steps: [{ go: [p.x, p.z], stop: 0.8 }, { work: 12 }] }; },
};
export const KINDS = Object.keys(MAKE);
const ALIAS = { 'clear the garden': 'clear', 'clear garden': 'clear', 'clear the gardens': 'clear', 'cut the hedge': 'clear', 'cut hedges': 'clear', cleargarden: 'clear', destroy: 'demolish', 'tear down': 'demolish', remove: 'demolish', dismantle: 'demolish', room: 'annex', extend: 'annex', expand: 'annex', extension: 'annex', water: 'filljars', farm: 'plant', plant_tree: 'planttree', plantTree: 'planttree', heal: 'treat', patch: 'repair', fix: 'repair', search: 'loot', expedition: 'loot', watch: 'guard', organise: 'organize', sort: 'organize', gather: 'collect', wood: 'chop', upgrade: 'reinforce', practice: 'train', practise: 'train', make: 'craft', equip: 'gear', hunting: 'hunt', roast: 'cook', grill: 'cook', fry: 'cook', cooking: 'cook', continue: 'finish', complete: 'finish' };
export const kindOf = (k) => { const s = String(k || '').toLowerCase().trim(); return MAKE[s] ? s : ALIAS[s] || null; };

// -> { job } or { no: reason }
export function makeJob(sim, h, spec) {
  let kind = kindOf(spec.do) || (Object.hasOwn(PERSONAL, spec.do) ? spec.do : null);
  if (kind === 'craft' && /meat/i.test(spec.what || '')) kind = 'cook';
  if (kind === 'craft' && !sim.craftRecipe(spec.what) && sim.buildRecipe(spec.what)) kind = 'build'; // "craft a torch"
  else if (kind === 'build' && !sim.buildRecipe(spec.what) && sim.craftRecipe(spec.what)) kind = 'craft';
  if (!kind) return no(`nobody knows what "${spec.do}" means`);
  if (kind === 'plant' && sim.gardens().some((g) => g.sown && (g.crop || 0) >= 3)) { const r = MAKE.harvest(sim, h, spec); if (r.steps) return { job: finish(r, 'harvest', spec) }; }
  let r;
  h.rush = !!spec.force; // what cannot wait is done at full pace, whatever the mood (Sim.workTime)
  try { r = (MAKE[kind] || PERSONAL[kind])(sim, h, spec); } finally { h.rush = false; }
  // nothing is done in a house next door before it is lived in, but to search it, join it, and pick up what lies there
  if (!r.no && sim.homes.taken.some((id) => sim.takeover.shut(id)) && !['loot', 'seek', 'backdoor', 'build', 'collect', 'repair', 'demolish'].includes(kind) && r.steps.some((s) => s.go && sim.takeover.shut(sim.plans.houseAt(s.go[0], s.go[1])))) return no('nobody lives in that house yet');
  if (!r.no && r.out && !spec.force && !backInTime(sim, h, r)) return no('too far to be back before dark');
  return r.no ? r : { job: finish(r, kind, spec) };
}
const finish = (r, kind, spec) => ({ do: kind, what: spec.what || null, where: spec.where || null, why: spec.why || '', by: spec.by || 'self', i: 0, t: 0, stuck: 0, needs: {}, claims: [], ...(spec.force ? { urgent: true } : {}), ...r });

// ---- carrying it out ----

const DO = {
  place(sim, h, { site }) {
    const r = sim.buildRecipe(site.type);
    const there = site.id && sim.world.structures.get(site.id);
    if (there && (there.type === site.type || !/^ring:/.test(site.id))) return true; // somebody was quicker
    if (there) { const old = sim.buildRecipe(there.type); sim.remove(there.id); if (old) for (const [id, q] of Object.entries(old.cost)) { const c = sim.stock.chestFor(id); if (c) sim.stock.put(c, id, Math.ceil(q / 2)); } } // the new plan wants another piece here
    if (!sim.plans.free(site.x, site.z, halvesOf(site.type, site.rot)) && !site.side) return 'something is in the way';
    if (sim.plans.blockersOf(site, STRUCTURES[site.type]?.half ?? 0.5).length) return 'something is in the way';
    const solid = !STRUCTURES[site.type]?.walk && r.effect !== 'trap';
    if ((solid || site.type === 'bed') && sim.bodyAt(site.x, site.z, 0.8, h)) return (h.job.wait = (h.job.wait || 0) + 1) > 60 ? 'somebody is standing in the way' : null;
    if (!pay(h, r.cost)) return 'the material is gone';
    sim.place(site, h);
    return true;
  },
  spend(sim, h, { cost }) { pay(h, cost); return true; },
  mend(sim, h, { id }) { const s = sim.world.structures.get(id); if (s) { s.hp = s.maxHp; sim.world.dirty = true; sim.tally('mended'); } return true; },
  plate(sim, h, { id }) {
    const s = sim.world.structures.get(id);
    if (s && !s.tier && pay(h, { metal: 1, nails: 2 })) { s.tier = 1; s.maxHp = Math.round(s.maxHp * 2); s.hp = s.maxHp; sim.world.dirty = true; sim.tally('plated'); }
    return true;
  },
  door(sim, h, { id }) {
    const d = sim.world.doors.get(id);
    if (d && pay(h, { wood: 3, nails: 2 })) { Object.assign(d, { broken: false, open: false, hp: 150 }); sim.world.dirty = true; sim.log('repair', `${h.name} fixed a house door`, h); }
    return true;
  },
  patch(sim, h, { keys }) {
    pay(h, { wood: Math.ceil(keys.length / 2) });
    for (const k of keys) { sim.world.destroyed.delete(k); sim.world.voxHealth.delete(k); }
    sim.world.dirty = true; sim.holes = sim.holes.filter((k) => !keys.includes(k));
    sim.log('repair', `${h.name} patched ${plural(keys.length, 'hole')} in the house wall`, h);
    return true;
  },
  make(sim, h, { what, n }) {
    const r = sim.craftRecipe(what);
    if (!r || !pay(h, times(r.cost, n))) return 'the material is gone';
    h.cargo[r.gives[0]] = (h.cargo[r.gives[0]] || 0) + r.gives[1] * n;
    sim.made(what, n, h);
    return true;
  },
  cook(sim, h, { n }) {
    if (!pay(h, { rawmeat: n, wood: Math.ceil(n / COOK.PIECES) * COOK.WOOD })) return 'the material is gone';
    h.cargo.meat = (h.cargo.meat || 0) + n;
    sim.tally('cooked', n); sim.log('craft', `${h.name} cooked ${plural(n, 'piece')} of meat`, h);
    return true;
  },
  fell(sim, h, { id }) {
    const w = sim.world, t = w.trees.find((x) => x.id === id);
    if (!t || w.destroyedTrees.has(id)) return true;
    w.destroyedTrees.add(id); w.dirty = true;
    const [a, b] = SIM.WOOD, n = Math.max(2, Math.round((a + Math.random() * (b - a)) * t.scale));
    h.cargo.wood = (h.cargo.wood || 0) + n;
    const s = (Math.random() < SIM.SAPLING) + (t.scale > 0.9 && Math.random() < SIM.SAPLING);
    if (s) h.cargo.sapling = (h.cargo.sapling || 0) + s;
    sim.tally('felled'); sim.tally('wood', n);
    return true;
  },
  clear(sim, h, { id }) {
    const s = sim.world.structures.get(id);
    if (!s?.clear) return true;
    for (const [m, n] of Object.entries(CLEAR[s.type].gives)) h.cargo[m] = (h.cargo[m] || 0) + n;
    sim.world.structures.delete(id); sim.world.dirty = true; sim.plans.forget();
    sim.tally(`cleared:${s.type}`);
    if (!h.job.noted) { h.job.noted = true; sim.log('build', `${h.name} is ${s.type === 'hedge' ? 'cutting down a hedge' : 'taking an old shed apart'} in the gardens`, h); }
    return true;
  },
  sapling(sim, h, { x, z }) { if (!rootsIn(sim.world, x, z) || !pay(h, { sapling: 1 })) return true; sim.add('sapling', x, z, { born: sim.t, stage: 1 }); sim.tally('planted'); return true; },
  sow(sim, h, { id }) { const g = sim.world.structures.get(id); if (g && !g.sown && pay(h, { seed: 1 })) { Object.assign(g, { sown: true, growth: 0, crop: 0 }); sim.world.dirty = true; sim.log('farm', `${h.name} planted strawberries`, h); } return true; },
  pickBerries(sim, h, { id }) {
    const g = sim.world.structures.get(id);
    if (!g?.sown || (g.crop || 0) < 3) return true;
    const roll = ([a, b]) => a + Math.floor(Math.random() * (b - a + 1)), n = roll(SIM.BERRIES), s = roll(SIM.SEED_BACK);
    h.cargo.strawberry = (h.cargo.strawberry || 0) + n; h.cargo.seed = (h.cargo.seed || 0) + s;
    Object.assign(g, { sown: false, growth: 0, crop: 0 }); sim.world.dirty = true;
    sim.tally('berries', n); sim.log('farm', `${h.name} picked ${n} strawberries`, h);
    return true;
  },
  drill(sim, h) { h.drill = (h.drill || 0) + 1; return true; },
  looted(sim, h, { n }) {
    const b = houseNo(sim, n);
    if (b && n) sim.map.houses[n] = { ...sim.map.houses[n], at: sim.t, left: b.containers.filter((c) => !c.searched || sim.world.containerItems.get(c.id)?.length).length };
    sim.looted(h, n); sim.talks.found(h); return true;
  },
  pick(sim, h, { id }) {
    const i = sim.world.droppedItems.get(id);
    if (!i) return true;
    if (dist(h.x, h.z, i.x, i.z) > 2.2) return true;
    h.cargo[i.itemId] = (h.cargo[i.itemId] || 0) + i.qty;
    sim.world.droppedItems.delete(id); sim.tally('picked', i.qty);
    return true;
  },
  label(sim, h, { id }) { const c = sim.world.structures.get(id); if (c && !c.label) c.label = sim.stock.nextLabel(); return true; },
  takeout(sim, h, { id, item }) {
    const c = sim.world.structures.get(id);
    if (c?.items) { const n = sim.stock.take(c, item, Math.max(1, Math.floor(roomLeft(sim, h) / sizeOf(item)))); if (n) h.cargo[item] = (h.cargo[item] || 0) + n; }
    return true;
  },
  eat(sim, h, { id, n }) {
    const m = Math.min(n, h.cargo[id] || 0);
    if (!m) return 'the food is gone';
    pay(h, { [id]: m });
    h.hunger = Math.min(100, h.hunger + m * sim.foodValue(id)); // half rations are less often, not less (Sim.halfRations)
    if (id === 'strawberry') h.thirst = Math.min(100, h.thirst + m * BERRY_JUICE);
    sim.feelings.ate(h); sim.tally('eaten', m); if (id === 'meat') sim.tally('ate:meat', m);
    return true;
  },
  demolish(sim, h, { id, why }) {
    const s = sim.world.structures.get(id);
    if (!s) return true;
    const r = sim.buildRecipe(s.idea || s.type) || (s.type === 'partition' ? sim.buildRecipe('partition') : null);
    for (const [m, n] of Object.entries(r?.cost || {})) { const q = Math.floor(n / 2); if (q) h.cargo[m] = (h.cargo[m] || 0) + q; }
    for (const [m, n] of Object.entries(s.items || {})) h.cargo[m] = (h.cargo[m] || 0) + n;
    sim.remove(s.id);
    sim.log('build', `${h.name} tore down the ${sim.labelOf(s)}${why ? `: ${why}` : ''}`, h);
    sim.tally('demolished');
    return true;
  },
  knock(sim, h, { k }) {
    const cells = sim.plans.doorCells(k);
    for (const c of cells) { sim.world.destroyed.add(c); sim.world.voxHealth.delete(c); sim.openings.add(c); }
    cutOut(sim.world, cells);
    sim.world.dirty = true; sim.plans.forget();
    sim.log('milestone', `${h.name} knocked a doorway through the house wall: there is a new room (${k})`, h);
    return true;
  },
  backdoor(sim, h, { id }) {
    sim.breakThrough(id);
    sim.log('milestone', `${h.name} knocked a back door into ${sim.homes.building(id).name}: it opens on the gardens now`, h);
    return true;
  },
  putin(sim, h, { id }) {
    const c = sim.world.structures.get(id);
    if (c?.items) for (const [k, n] of Object.entries(h.cargo)) if (groupOf(k) === c.label) { sim.stock.put(c, k, n); delete h.cargo[k]; }
    return true;
  },
  drink(sim, h, { id }) {
    const b = sim.world.structures.get(id);
    let cups = 0;
    // with fewer cups than people it is one each, so that the last one gets something too
    const most = (b?.water || 0) / BARREL.CUP >= sim.crew().length ? 3 : 1;
    while (b?.water >= BARREL.CUP && h.thirst < 100 - DRINK / 3 && cups < most) { b.water -= BARREL.CUP; h.thirst = Math.min(100, h.thirst + DRINK); cups++; }
    if (!cups) return 'the barrel is empty';
    const take = Math.round(sim.worn(h, 'canteen')); // and some to go
    while (take && (h.flask || 0) < take && b.water / BARREL.CUP >= sim.crew().length * 0.6) { b.water -= BARREL.CUP; h.flask = (h.flask || 0) + 1; }
    sim.world.dirty = true; sim.tally('drunk', cups);
    return true;
  },
  jar(sim, h) {
    let n = 0;
    while (sim.jarWater >= 1 && h.thirst < 100 - DRINK / 3 && n < 2) { sim.jarWater--; h.thirst = Math.min(100, h.thirst + DRINK); n++; }
    if (n) sim.tally('jarred', n);
    return n ? true : 'the jars are empty';
  },
  filljars(sim, h, { id }) {
    const b = sim.world.structures.get(id), n = Math.min(4, sim.jarRoom() - (sim.jarWater || 0), Math.floor((b?.water || 0) / BARREL.CUP) - 3);
    if (n >= 1) { b.water -= n * BARREL.CUP; sim.jarWater = (sim.jarWater || 0) + n; sim.world.dirty = true; sim.log('farm', `${h.name} filled jars with ${n} cups of water`, h); }
    return true;
  },
  refresh(sim, h, { id }) { h.rest = Math.min(100, h.rest + (sim.idea(id)?.num || 10)); h.restedAt = sim.t; return true; }, // it goes back into the chest
  bandage(sim, h, { who }) {
    const p = sim.world.humans.get(who);
    if (!p?.bleeding) return true;
    if (!pay(h, { bandage: 1 })) { if (ammoCount(h, 'bandage') > 0) consumeAmmo(h, 'bandage', 1); else return 'the bandage is gone'; }
    p.bleeding = false;
    sim.politics.helped(h, p, p.hp < p.maxHp * 0.35);
    sim.log('health', p === h ? `${h.name} stopped the bleeding` : `${h.name} bandaged ${p.name}`, h);
    return true;
  },
  treat(sim, h, { who, id }) {
    const p = sim.world.humans.get(who);
    if (!p || p.dead || !pay(h, { [id]: 1 })) return true;
    const near = p.hp < p.maxHp * 0.35;
    p.hp = Math.min(p.maxHp, p.hp + (id === 'medkit' ? 55 : sim.idea(id)?.num || 20)); p.bleeding = false;
    sim.politics.helped(h, p, near);
    sim.log('health', p === h ? `${h.name} treated their wounds` : `${h.name} treated ${p.name}`, h);
    return true;
  },
  equip(sim, h, { want }) {
    for (const [id] of want) {
      const n = h.cargo[id] || 0, idea = sim.idea(id);
      if (!n) continue;
      pay(h, { [id]: n });
      if (id === 'vest') { (h.worn ||= {}).vest = ITEMS.vest.fx.armor; continue; }
      if (idea && idea.effect !== 'weapon') { (h.worn ||= {})[id] = idea.num; continue; }
      // a better weapon: the old one goes back to the stores
      if (WEAPONS[id]) for (const s of [...h.belt]) if (s && WEAPONS[s.id] && s.id !== id && (WEAPONS[s.id].type === WEAPONS[id].type)) { const q = takeGear(h, s.id); if (q) h.cargo[s.id] = (h.cargo[s.id] || 0) + q; }
      giveGear(h, id, n);
    }
    h.lookIn = 0;
    return true;
  },
};

export function pay(h, cost) {
  if (!Object.entries(cost).every(([id, n]) => (h.cargo[id] || 0) >= n)) return false;
  for (const [id, n] of Object.entries(cost)) { h.cargo[id] -= n; if (h.cargo[id] <= 0) delete h.cargo[id]; }
  return true;
}

// At the bench: lay the material on it, then work until what one came for is done, and take what is finished.
function runBench(sim, h, j, s, dt, next) {
  const w = sim.world, b = w.structures.get(j.bench);
  stopWalking(h);
  if (!b) { sim.jobFailed(h, 'the workbench is gone'); return; }
  h.yaw = Math.atan2(b.x - h.x, b.z - h.z);
  if (s.bench === 'put') {
    const r = sim.craftRecipe(s.what), cost = r && times(r.cost, s.n);
    if (!r || !pay(h, cost)) { sim.jobFailed(h, 'the material is gone'); return; }
    j.lot = put(w, b, { what: s.what, name: r.name, gives: r.gives, cost: r.cost, count: s.n, work: r.time, by: h.name, paid: { own: {}, stash: cost } }, { first: !!j.urgent }).id;
    j.needs = {}; // the others need not count with it any more
    next(); return;
  }
  const jobs = b.work?.jobs || [];
  if (j.t <= dt && j.urgent) { const q = jobs.find((o) => o.id === j.lot); if (q) putFirst(b, q); } // what cannot wait
  if (jobs.some((q) => q.id === j.lot)) {
    h.rush = !!j.urgent;
    const pace = 100 / sim.craftTime(h, 100); // points a second
    h.rush = false;
    if (work(w, b, h, dt * pace) === 'work') { swing(w, b, h); return; }
    next(); return; // two others are at it
  }
  // (whoever else works there takes the rest along when that is done)
  for (const [id, n] of Object.entries(clearOut(w, b))) h.cargo[id] = (h.cargo[id] || 0) + n;
  next();
}

// Where to stand at a chest: worked out once per chest and step.
function spotBy(sim, j, h, c) {
  if (j.at?.id !== c.id || j.at.i !== j.i) { const p = standBy(sim, c, h); j.at = { id: c.id, i: j.i, p: p || [c.x, c.z], stop: p ? 0.5 : 1.35 }; }
  return [j.at.p[0], j.at.p[1], j.at.stop];
}

// One tick of somebody's job. Ends in sim.jobDone(h) or sim.jobFailed(h, why).
export function runJob(sim, h, dt) {
  const j = h.job, s = j.steps[j.i];
  if (!s) { sim.jobDone(h); return; }
  const next = () => { j.i++; j.t = 0; j.stuck = 0; };
  h.mind = 'work';
  j.t += dt;

  const walk = (x0, z0, stop) => {
    if (!j.cell || j.cell.k !== `${j.i}:${x0}:${z0}`) j.cell = { k: `${j.i}:${x0}:${z0}`, p: cellFor(sim.world, x0, z0), limit: Math.max(80, wayLength(sim, h.x, h.z, x0, z0) * 0.9) }; // s, a third of the walking pace
    const [x, z] = j.cell.p;
    h.order.x = x; h.order.z = z;
    const there = walkTo(sim.world, h, x, z, (j.out ? 3.5 : 3) * (1 + sim.worn(h, 'boots') / 100), dt, stop);
    if (there) { stopWalking(h); j.stuck = 0; return true; }
    // a tree or a chest is solid itself, so the way there always counts as blocked, and a
    // detour leads away first: what matters is whether they still get anywhere
    if (j.goal !== j.i || !j.from || dist(h.x, h.z, j.from[0], j.from[1]) > 1.5) { j.goal = j.i; j.from = [h.x, h.z]; j.stuck = 0; } else j.stuck += dt;
    // Pushed against a table or a chest, somebody may stand where a body does not fit, and
    // no search leaves such a cell: first a short step to the nearest one it fits in
    if (j.stuck > 1.5 && !bodyOpenAt(sim.world, cc(h.x), cc(h.z)) && !sim.world.structures.gates.some((g) => dist(g.x, g.z, h.x, h.z) < 1.2)) {
      const [fx, fz] = cellFor(sim.world, h.x, h.z), d = dist(h.x, h.z, fx, fz);
      if (d > 0.02 && d < 1.2) { const k = Math.min(1, (1.5 * dt) / d); h.x += (fx - h.x) * k; h.z += (fz - h.z) * k; if (h.nav) h.nav.path = null; }
    }
    if (j.stuck > 6 || j.t > j.cell.limit) {
      if (h.nav) h.nav.blocked = false;
      if (s.soft) { sim.avoid.set(s.soft, sim.t + 200); next(); j.i += s.skip || 0; return false; } // that one not, the others yet
      sim.jobFailed(h, 'there is no way to get there');
    }
    return false;
  };

  if (s.go) { if (walk(s.go[0], s.go[1], s.stop ?? 0.6)) next(); return; }
  if (s.hunt) { if (runHunt(sim, h, s, dt) === 'done') next(); return; }
  if (s.to) {
    const p = sim.world.humans.get(s.to);
    if (!p || p.dead) { sim.jobFailed(h, 'they are gone'); return; }
    if (j.personal && (p.asleep || p.job?.out)) { sim.jobDone(h); return; } // gone to bed or out by now: another time
    if (walk(p.x, p.z, 1.3)) next();
    return;
  }
  if (s.talk) { // it holds both of them until it is over (Sim.work); if it cannot begin within 10 s, on with the day
    const p = sim.world.humans.get(s.talk);
    if (j.talked || !p || p.asleep || p.job?.out || j.t > 10) { next(); return; }
    if (dist(h.x, h.z, p.x, p.z) > 2.5) { walkTo(sim.world, h, p.x, p.z, 3, dt, 1.5); return; } // they went on with their work
    stopWalking(h); h.yaw = Math.atan2(p.x - h.x, p.z - h.z);
    if (!(j.ask > j.t)) { j.ask = j.t + 0.5; j.talked = sim.talks.begin(h, p, sim.talks.reasonOf(s.kind, s.about), { sent: true }); }
    return;
  }
  if (s.work) {
    stopWalking(h);
    if (s.face) h.yaw = Math.atan2(s.face[0] - h.x, s.face[1] - h.z);
    h.hammer = ((h.hammer || 0) + dt) % 1.1; // the client swings on `hit`
    if (!j.watch && !s.still && s.face && h.hammer < dt) { h.struckAt = sim.world.time; h.shooting = false; }
    if (j.t >= s.work) next();
    return;
  }
  if (s.bench) { runBench(sim, h, j, s, dt, next); return; }
  if (s.fetch) {
    const missing = Object.entries(s.fetch).filter(([id, n]) => (h.cargo[id] || 0) < n);
    if (!missing.length) { next(); return; }
    const c = sim.stock.nearestWith(missing.map(([id]) => id), h.x, h.z);
    if (!c) { if (s.soft) next(); else sim.jobFailed(h, `no ${sim.nameOf(missing[0][0]).toLowerCase()} left in the stores`); return; }
    if (!walk(...spotBy(sim, j, h, c))) return;
    h.yaw = Math.atan2(c.x - h.x, c.z - h.z);
    if ((j.hand = (j.hand || 0) + dt) < 0.5) return;
    j.hand = 0; j.t = 0;
    for (const [id, n] of missing) { const got = sim.stock.take(c, id, n - (h.cargo[id] || 0)); if (got) h.cargo[id] = (h.cargo[id] || 0) + got; }
    return;
  }
  if (s.search) {
    const [b, c] = s.search, w = sim.world, box = w.buildings[b].containers.find((x) => x.id === c);
    stopWalking(h);
    if (!w.containerState(box).empty && j.t < SEARCH.TIME + 2) { if (!w.searches.has(h.id)) startSearch(w, h, { buildingId: b, containerId: c, quick: true }); }
    else next();
    sim.pocket(h); // what came out of it goes on their back
    if (sizeOfAll(h.cargo) >= sim.carryOf(h)) { j.full = true; j.i = j.steps.length - 2; j.t = 0; } // home with it
    return;
  }
  if (s.store) {
    const id = Object.keys(h.cargo)[0];
    if (!id) { next(); return; }
    const c = sim.stock.chestFor(id, h.x, h.z);
    if (!c) { next(); return; }
    if (!walk(...spotBy(sim, j, h, c))) return;
    if ((j.hand = (j.hand || 0) + dt) < 0.4) return;
    j.hand = 0; j.t = 0;
    for (const k of Object.keys(h.cargo)) if (sim.stock.chestFor(k, h.x, h.z) === c) { sim.stock.put(c, k, h.cargo[k]); delete h.cargo[k]; }
    return;
  }
  if (s.sleep) { sim.sleep(h, s.sleep); return; }
  if (s.do) {
    const r = (DO[s.do] || PERSONAL_DO[s.do])(sim, h, s);
    if (r === true) next();
    else if (r) sim.jobFailed(h, r);
    return;
  }
  next();
}
export { CHEST_ROOM, FOOD, DO };
