// Work. A job is a list of small steps (walk there, take that out of the stores, hammer
// for a while, do it) and plain data, so it survives a save. makeJob checks whether
// something can be done at all and says why not; the reason goes back to whoever asked.

import { SIM, FOOD, DRINK, SIDES, sizeOf, CHEST_ROOM } from '../../shared/longsimDefs.js';
import { BARREL } from '../../shared/yard.js';
import { STRUCTURES, WEAPONS, SEARCH } from '../../shared/constants.js';
import { V, parseVkey } from '../../shared/voxel.js';
import { dist, bodyOpenAt } from '../combat.js';
import { walkTo, stopWalking } from '../humanNav.js';
import { startSearch } from '../search.js';
import { ammoCount, consumeAmmo } from '../Survivor.js';
import { giveGear, takeGear } from '../survivorGear.js';
import { sizeOfAll } from './stock.js';
import { sideAt, sideVec } from './plans.js';

const BERRY_JUICE = 4; // thirst points in a strawberry
const plural = (n, w) => `${n} ${w}${n === 1 || w.endsWith('s') ? '' : 's'}`;
const no = (why) => ({ no: why });
const times = (cost, n) => Object.fromEntries(Object.entries(cost).map(([id, q]) => [id, q * n]));
export const roomLeft = (sim, h) => sim.carryOf(h) - sizeOfAll(h.cargo);
const houseNo = (sim, n) => Object.values(sim.world.buildings).find((b) => b.number === n);
const claimedBy = (sim, h, key) => sim.crew().some((o) => o !== h && o.job?.claims?.includes(key));

// Where somebody can stand to work on a thing: beside it, where a body really fits, as far
// in as possible. Straight "behind it" put people inside the wall whenever a trap in the
// first row needed mending.
export function standBy(sim, s) {
  let best = null, bs = Infinity;
  for (const r of [1.05, 1.3, 1.6]) for (let k = 0; k < 16; k++) {
    const x = s.x + Math.sin((k * Math.PI) / 8) * r, z = s.z + Math.cos((k * Math.PI) / 8) * r;
    if (!bodyOpenAt(sim.world, x, z) || sim.world.treeAt(x, z, 0.45)) continue;
    const score = Math.max(Math.abs(x), Math.abs(z)) + r * 0.5;
    if (score < bs) { bs = score; best = [x, z]; }
  }
  return best;
}
const outside = (s) => Math.max(Math.abs(s.x), Math.abs(s.z)) > SIM.RING + 0.6;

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

const MAKE = {
  build(sim, h, { what, where, count = 1 }) {
    const r = sim.buildRecipe(what);
    if (!r) return no(`nobody knows how to build "${what}"`);
    what = r.key;
    const side = SIDES.includes(where) ? where : null, beyond = r.on === 'front' || r.on === 'outer';
    let n = Math.max(1, Math.min(r.on === 'ring' || beyond ? 5 : 1, count || 1)), sites;
    if (r.on === 'ring') {
      const open = sim.plans.openSlots(side, sim.lost).filter((s) => !claimedBy(sim, h, s.id));
      sites = (what === 'palisade' ? open.filter((s) => s.kind !== 'gate') : open.filter((s) => s.kind === what)).slice(0, n)
        .map((s) => ({ ...s, type: s.kind }));
      if (!sites.length) return no(side ? `no place for a ${r.name.toLowerCase()} is open on the ${side} side` : `no place for a ${r.name.toLowerCase()} is open`);
    } else {
      const have = sim.countOf(what);
      if (have >= (r.max ?? 99)) return no(`there are ${have} already, that is enough`);
      n = Math.min(n, (r.max ?? 99) - have);
      if (beyond) {
        sites = (r.on === 'outer' ? sim.plans.openOuter(side) : sim.plans.openFront(side || sim.worstSide())).filter((s) => !claimedBy(sim, h, s.id)).slice(0, n).map((s) => ({ ...s, type: r.on === 'outer' ? s.kind : what }));
      } else {
        const p = sim.plans.spotFor(r.like || (what === 'chest' ? 'chest' : what));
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
    const steps = [{ fetch: needs }];
    for (const s of sites) {
      const inner = s.side ? sideVec(s.side) : { x: 0, z: 0 }, back = s.row === undefined ? 1.25 : -1.1;
      // at the corners that spot would be inside the next wall
      const in1 = (v) => (r.on === 'ring' ? Math.max(1.3 - SIM.RING, Math.min(SIM.RING - 1.3, v)) : v);
      const free = beyond && standBy(sim, s);
      steps.push(free ? { go: free, stop: 0.5 } : { go: [in1(s.x - inner.x * back), in1(s.z - inner.z * back)], stop: s.side ? 0.7 : 1.5 }, { work: sim.workTime(h, sim.buildRecipe(s.type).time, 'builder'), face: [s.x, s.z] }, { do: 'place', site: s });
    }
    const at = side || sites[0].side;
    return { out: beyond, steps, needs, claims: sites.map((s) => s.id || s.claim), label: `building ${sites.length > 1 ? `${sites.length} pieces of wall` : `a ${r.name.toLowerCase()}`}${at ? ` on the ${at} side` : ''}`.replace('pieces of wall', r.on === 'ring' ? 'pieces of wall' : r.on === 'outer' ? 'barricades' : `× ${r.name.toLowerCase()}`) };
  },

  repair(sim, h, { where }) {
    const side = SIDES.includes(where) ? where : null;
    const door = [...sim.world.doors.values()].find((d) => d.buildingId === 'ls-home' && (d.broken || d.hp < 90) && !claimedBy(sim, h, d.id));
    if (door && (door.broken || !side)) {
      const needs = { wood: 3, nails: 2 }, short = shortOf(sim, h, needs);
      if (short) return no(short);
      return { needs, claims: [door.id], label: 'fixing a house door', steps: [{ fetch: needs }, { go: [door.x, door.z - Math.sign(door.z) * 1], stop: 0.9 }, { work: sim.workTime(h, 7, 'builder'), face: [door.x, door.z] }, { do: 'door', id: door.id }] };
    }
    const holes = sim.holes.filter((k) => !claimedBy(sim, h, k));
    if (holes.length && !side) {
      const first = parseVkey(holes[0]), near = holes.filter((k) => { const p = parseVkey(k); return Math.hypot(p[0] - first[0], p[2] - first[2]) < 4; }).slice(0, 8);
      const needs = { wood: Math.ceil(near.length / 2) }, short = shortOf(sim, h, needs);
      if (short) return no(short);
      const x = (first[0] + 0.5) * V, z = (first[2] + 0.5) * V, inX = Math.sign(x) * Math.min(Math.abs(x), 4.6), inZ = Math.sign(z) * Math.min(Math.abs(z), 3.6);
      return { needs, claims: near, label: 'patching holes in the house wall', steps: [{ fetch: needs }, { go: [inX, inZ], stop: 0.7 }, { work: sim.workTime(h, 2 + near.length, 'builder'), face: [x, z] }, { do: 'patch', keys: near }] };
    }
    if (sim.lost.size) {
      const gap = sim.plans.openSlots(side, sim.lost).find((s) => sim.lost.has(s.id) && !claimedBy(sim, h, s.id));
      if (gap) { const j = MAKE.build(sim, h, { what: gap.kind, where: gap.side, count: 4 }); if (j.steps) j.label = `closing holes in the ${gap.side} wall`; return j; }
    }
    const hurt = [...sim.world.structures.values()].filter((s) => s.maxHp && s.hp < s.maxHp * 0.85 && s.type !== 'sapling' && (!side || sideAt(s.x, s.z) === side) && !claimedBy(sim, h, s.id) && (!outside(s) || sim.safeOut()) && !(sim.avoid.get(`mend:${s.id}`) > sim.t))
      .sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp);
    if (!hurt.length) return no(side ? `nothing on the ${side} side is damaged` : 'nothing is damaged');
    // one trip stays on one side of the wall
    const mine = hurt.filter((s) => outside(s) === outside(hurt[0]) && dist(s.x, s.z, hurt[0].x, hurt[0].z) < 7).slice(0, 5)
      .map((s) => ({ s, at: standBy(sim, s) })).filter((m) => m.at);
    if (!mine.length) { sim.avoid.set(`mend:${hurt[0].id}`, sim.t + 300); return no('nobody can get at the damaged part'); }
    const needs = { wood: Math.max(1, Math.ceil(mine.reduce((n, { s }) => n + (s.maxHp - s.hp) / 160, 0))) }, short = shortOf(sim, h, needs);
    if (short) return no(short);
    const steps = [{ fetch: needs }];
    for (const { s, at } of mine) {
      steps.push({ go: at, stop: 0.45, soft: `mend:${s.id}`, skip: 2 }, { work: sim.workTime(h, 2.5, 'builder'), face: [s.x, s.z] }, { do: 'mend', id: s.id });
    }
    steps.push({ do: 'spend', cost: needs });
    return { out: outside(mine[0].s), needs, claims: mine.map((m) => m.s.id), label: `repairing ${plural(mine.length, 'damaged part')} (${sideAt(mine[0].s.x, mine[0].s.z)})`, steps };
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

  craft(sim, h, { what, count = 1 }) {
    const r = sim.craftRecipe(what);
    if (!r) return no(`nobody knows how to make "${what}"`);
    what = r.key;
    const bench = r.bench && sim.benchFor(h);
    if (r.bench && !bench) return no('there is no workbench');
    let n = Math.max(1, Math.min(6, count || 1));
    while (n > 1 && (shortOf(sim, h, times(r.cost, n)) || sizeOfAll(times(r.cost, n)) > sim.carryOf(h))) n--;
    const needs = times(r.cost, n), short = shortOf(sim, h, needs);
    if (short) return no(short);
    const at = bench || { x: 0, z: 0.5 };
    return { needs, label: `making ${r.name.toLowerCase()}${n > 1 ? ` ×${n}` : ''}`, steps: [{ fetch: needs }, { go: [at.x, at.z], stop: 1.35 }, { work: sim.craftTime(h, r.time * n), face: [at.x, at.z] }, { do: 'make', what, n }, { store: 1 }] };
  },

  chop(sim, h, { count = 3 }) {
    const trees = sim.world.trees.filter((t) => !sim.world.destroyedTrees.has(t.id) && !claimedBy(sim, h, t.id) && Math.hypot(t.x, t.z) < 60)
      .sort((a, b) => Math.hypot(a.x, a.z) + dist(h.x, h.z, a.x, a.z) * 0.4 - Math.hypot(b.x, b.z) - dist(h.x, h.z, b.x, b.z) * 0.4);
    if (!trees.length) return no('there are no trees left');
    const mine = [trees[0], ...trees.slice(1).filter((t) => dist(t.x, t.z, trees[0].x, trees[0].z) < 12)].slice(0, Math.max(1, Math.min(4, count || 3)));
    return { out: true, claims: mine.map((t) => t.id), label: 'cutting wood', steps: [...mine.flatMap((t) => [{ go: [t.x, t.z], stop: 1.15 }, { work: sim.workTime(h, 7 * t.scale + 1, 'builder'), face: [t.x, t.z], noise: 'chop' }, { do: 'fell', id: t.id }]), { store: 1 }] };
  },

  planttree(sim, h, { count = 2 }) {
    const spots = [], n = Math.max(1, Math.min(4, count || 2, sim.stock.count('sapling')));
    for (let i = 0; i < 60 && spots.length < n; i++) {
      const a = Math.random() * Math.PI * 2, r = 19 + Math.random() * 12, x = Math.round(Math.sin(a) * r), z = Math.round(Math.cos(a) * r);
      if (Math.max(Math.abs(x), Math.abs(z)) < 17.5 || sim.world.isSolid(x, z)) continue;
      if (sim.world.trees.some((t) => !sim.world.destroyedTrees.has(t.id) && dist(t.x, t.z, x, z) < 2.6)) continue;
      if ([...sim.world.structures.values(), ...spots].some((s) => dist(s.x, s.z, x, z) < 2.6)) continue;
      if (Object.values(sim.world.buildings).some((b) => Math.abs(x - b.pos.x) < b.size.w / 2 + 2 && Math.abs(z - b.pos.z) < b.size.d / 2 + 2)) continue;
      spots.push({ x, z });
    }
    const needs = { sapling: spots.length }, short = shortOf(sim, h, { sapling: Math.max(1, spots.length) });
    if (short) return no(short);
    if (!spots.length) return no('no good place for a tree');
    return { out: true, needs, label: `planting ${plural(spots.length, 'tree')}`, steps: [{ fetch: needs }, ...spots.flatMap((s) => [{ go: [s.x, s.z], stop: 0.9 }, { work: 4, face: [s.x, s.z] }, { do: 'sapling', x: s.x, z: s.z }])] };
  },

  plant(sim, h) {
    const bed = sim.gardens().find((g) => !g.sown && !claimedBy(sim, h, g.id));
    if (!bed) return no('every strawberry bed is planted');
    const needs = { seed: 1 }, short = shortOf(sim, h, needs);
    if (short) return no(short);
    const x = bed.x - Math.sign(bed.x) * 2.1;
    return { needs, claims: [bed.id], label: 'planting strawberries', steps: [{ fetch: needs }, { go: [x, bed.z], stop: 0.5 }, { work: sim.workTime(h, 6, 'farmer'), face: [bed.x, bed.z] }, { do: 'sow', id: bed.id }] };
  },

  harvest(sim, h) {
    const bed = sim.gardens().find((g) => g.sown && (g.crop || 0) >= 3 && !claimedBy(sim, h, g.id));
    if (!bed) return no('nothing is ripe yet');
    const x = bed.x - Math.sign(bed.x) * 2.1;
    return { claims: [bed.id], label: 'picking strawberries', steps: [{ go: [x, bed.z], stop: 0.5 }, { work: sim.workTime(h, 5, 'farmer'), face: [bed.x, bed.z] }, { do: 'pickBerries', id: bed.id }, { store: 1 }] };
  },

  loot(sim, h, { where }) {
    const left = (b) => b.containers.filter((c) => (!c.searched || sim.world.containerItems.get(c.id)?.length) && !claimedBy(sim, h, c.id));
    const houses = Object.values(sim.world.buildings);
    let b = houseNo(sim, parseInt(String(where).match(/\d+/)?.[0] ?? '', 10)) || (/home|here/i.test(where || '') ? houseNo(sim, 0) : null);
    if (b && !left(b).length) return no(`${b.number ? `house ${b.number}` : 'our own house'} is empty`);
    b ||= houses.filter((x) => left(x).length).sort((p, q) => Math.hypot(p.pos.x - h.x, p.pos.z - h.z) - Math.hypot(q.pos.x - h.x, q.pos.z - h.z) - left(p).length * 4 + left(q).length * 4)[0];
    if (!b) return no('every house is empty for now');
    let x = h.x, z = h.z;
    const mine = [], rest = left(b).map((c) => ({ c, p: sim.world._containerWorld(b, c) }));
    const share = sim.crew().some((o) => o !== h && o.job?.house === b.number) ? Math.ceil(rest.length / 2) : rest.length;
    while (rest.length && mine.length < share) { // nearest first
      rest.sort((p, q) => dist(x, z, p.p.x, p.p.z) - dist(x, z, q.p.x, q.p.z));
      const n = rest.shift(); mine.push(n); x = n.p.x; z = n.p.z;
    }
    return { out: b.number > 0, house: b.number, claims: mine.map((m) => m.c.id), label: b.number ? `searching house ${b.number}` : 'searching our own house',
      steps: [...mine.flatMap((m) => [{ go: [m.p.x, m.p.z], stop: 1.2 }, { search: [b.id, m.c.id] }]), { do: 'looted', n: b.number }, { store: 1 }] };
  },

  collect(sim, h) {
    const items = [...sim.world.droppedItems.values()].filter((i) => !claimedBy(sim, h, i.id) && !(sim.avoid.get(i.id) > sim.t) && Math.hypot(i.x, i.z) < 70);
    if (!items.length) return no('nothing is lying around');
    let x = h.x, z = h.z, room = roomLeft(sim, h);
    const mine = [];
    while (items.length && mine.length < 10 && room > 0) {
      items.sort((a, b) => dist(x, z, a.x, a.z) - dist(x, z, b.x, b.z));
      const i = items.shift();
      if (mine.length && dist(x, z, i.x, i.z) > 22) break;
      mine.push(i); x = i.x; z = i.z; room -= sizeOf(i.itemId) * i.qty;
    }
    return { out: mine.some((i) => Math.max(Math.abs(i.x), Math.abs(i.z)) > SIM.RING), claims: mine.map((i) => i.id), label: 'collecting what the dead left behind', steps: [...mine.flatMap((i) => [{ go: [i.x, i.z], stop: 1.3, soft: i.id }, { do: 'pick', id: i.id }]), { store: 1 }] };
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

  eat(sim, h) {
    const foods = [...sim.ideaItems('meal'), 'strawberry', 'food'].filter((id) => sim.stock.count(id) + (h.cargo[id] || 0) > 0);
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
    const bed = [...sim.world.structures.values()].filter((s) => s.type === 'bed' && !claimedBy(sim, h, s.id)).sort((a, b) => dist(a.x, a.z, h.x, h.z) - dist(b.x, b.z, h.x, h.z))[0];
    const p = bed || sim.plans.shelter(sim.crew().indexOf(h));
    return { claims: bed ? [bed.id] : [], label: bed ? 'sleeping' : 'sleeping on the floor', steps: [{ go: [p.x, p.z], stop: 0.35 }, { sleep: bed ? bed.id : 'floor' }] };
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
    const x = -9 + (sim.crew().indexOf(h) % 6) * 3.5;
    return { label: 'practising to aim', steps: [{ go: [x, 11], stop: 0.8 }, { work: 22, face: [x, 30] }, { do: 'drill' }] };
  },

  rest(sim, h) { const p = sim.plans.shelter(sim.crew().indexOf(h)); return { label: 'taking a break', steps: [{ go: [p.x, p.z], stop: 0.8 }, { work: 12 }] }; },
};
export const KINDS = Object.keys(MAKE);
const ALIAS = { water: 'filljars', farm: 'plant', plant_tree: 'planttree', plantTree: 'planttree', heal: 'treat', patch: 'repair', fix: 'repair', search: 'loot', expedition: 'loot', watch: 'guard', organise: 'organize', sort: 'organize', gather: 'collect', wood: 'chop', upgrade: 'reinforce', practice: 'train', practise: 'train', make: 'craft', equip: 'gear' };
export const kindOf = (k) => { const s = String(k || '').toLowerCase().trim(); return MAKE[s] ? s : ALIAS[s] || null; };

// -> { job } or { no: reason }
export function makeJob(sim, h, spec) {
  let kind = kindOf(spec.do);
  if (kind === 'craft' && !sim.craftRecipe(spec.what) && sim.buildRecipe(spec.what)) kind = 'build'; // "craft a torch"
  else if (kind === 'build' && !sim.buildRecipe(spec.what) && sim.craftRecipe(spec.what)) kind = 'craft';
  if (!kind) return no(`nobody knows what "${spec.do}" means`);
  if (kind === 'plant' && sim.gardens().some((g) => g.sown && (g.crop || 0) >= 3)) { const r = MAKE.harvest(sim, h, spec); if (r.steps) return { job: finish(r, 'harvest', spec) }; }
  const r = MAKE[kind](sim, h, spec);
  return r.no ? r : { job: finish(r, kind, spec) };
}
const finish = (r, kind, spec) => ({ do: kind, what: spec.what || null, where: spec.where || null, why: spec.why || '', by: spec.by || 'self', i: 0, t: 0, stuck: 0, needs: {}, claims: [], ...r });

// ---- carrying it out ----

const DO = {
  place(sim, h, { site }) {
    const r = sim.buildRecipe(site.type);
    if (site.id && sim.world.structures.has(site.id)) return true; // somebody was quicker
    if (!sim.plans.free(site.x, site.z, STRUCTURES[site.type]?.half ?? 0.49) && !site.side) return 'something is in the way';
    const solid = !STRUCTURES[site.type]?.walk && r.effect !== 'trap';
    if (solid && sim.bodyAt(site.x, site.z)) return (h.job.wait = (h.job.wait || 0) + 1) > 60 ? 'somebody is standing in the way' : null;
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
  sapling(sim, h, { x, z }) { if (!pay(h, { sapling: 1 })) return true; sim.add('sapling', x, z, { born: sim.t, stage: 1 }); sim.tally('planted'); return true; },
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
  looted(sim, h, { n }) { sim.looted(h, n); return true; },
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
    h.hunger = Math.min(100, h.hunger + m * sim.foodValue(id));
    if (id === 'strawberry') h.thirst = Math.min(100, h.thirst + m * BERRY_JUICE);
    sim.tally('eaten', m);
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
    sim.log('health', p === h ? `${h.name} stopped the bleeding` : `${h.name} bandaged ${p.name}`, h);
    return true;
  },
  treat(sim, h, { who, id }) {
    const p = sim.world.humans.get(who);
    if (!p || p.dead || !pay(h, { [id]: 1 })) return true;
    p.hp = Math.min(p.maxHp, p.hp + (id === 'medkit' ? 55 : sim.idea(id)?.num || 20)); p.bleeding = false;
    sim.log('health', p === h ? `${h.name} treated their wounds` : `${h.name} treated ${p.name}`, h);
    return true;
  },
  equip(sim, h, { want }) {
    for (const [id] of want) {
      const n = h.cargo[id] || 0, idea = sim.idea(id);
      if (!n) continue;
      pay(h, { [id]: n });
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

// One tick of somebody's job. Ends in sim.jobDone(h) or sim.jobFailed(h, why).
export function runJob(sim, h, dt) {
  const j = h.job, s = j.steps[j.i];
  if (!s) { sim.jobDone(h); return; }
  const next = () => { j.i++; j.t = 0; j.stuck = 0; };
  h.mind = 'work';
  j.t += dt;

  const walk = (x, z, stop) => {
    h.order.x = x; h.order.z = z;
    const there = walkTo(sim.world, h, x, z, (j.out ? 3.5 : 3) * (1 + sim.worn(h, 'boots') / 100), dt, stop);
    if (there) { stopWalking(h); j.stuck = 0; return true; }
    // a tree or a chest is solid itself, so the way there always counts as blocked, and a
    // detour leads away first: what matters is whether they still get anywhere
    if (j.goal !== j.i || !j.from || dist(h.x, h.z, j.from[0], j.from[1]) > 1.5) { j.goal = j.i; j.from = [h.x, h.z]; j.stuck = 0; } else j.stuck += dt;
    if (j.stuck > 6 || j.t > 80) {
      if (h.nav) h.nav.blocked = false;
      if (s.soft) { sim.avoid.set(s.soft, sim.t + 200); next(); j.i += s.skip || 0; return false; } // that one not, the others yet
      sim.jobFailed(h, 'there is no way to get there');
    }
    return false;
  };

  if (s.go) { if (walk(s.go[0], s.go[1], s.stop ?? 0.6)) next(); return; }
  if (s.to) {
    const p = sim.world.humans.get(s.to);
    if (!p || p.dead) { sim.jobFailed(h, 'they are gone'); return; }
    if (walk(p.x, p.z, 1.3)) next();
    return;
  }
  if (s.work) {
    stopWalking(h);
    if (s.face) h.yaw = Math.atan2(s.face[0] - h.x, s.face[1] - h.z);
    h.hammer = ((h.hammer || 0) + dt) % 1.1; // the client swings on `hit`
    if (!j.watch && s.face && h.hammer < dt) { h.struckAt = sim.world.time; h.shooting = false; }
    if (j.t >= s.work) next();
    return;
  }
  if (s.fetch) {
    const missing = Object.entries(s.fetch).filter(([id, n]) => (h.cargo[id] || 0) < n);
    if (!missing.length) { next(); return; }
    const c = sim.stock.nearestWith(missing.map(([id]) => id), h.x, h.z);
    if (!c) { if (s.soft) next(); else sim.jobFailed(h, `no ${sim.nameOf(missing[0][0]).toLowerCase()} left in the stores`); return; }
    if (!walk(c.x, c.z, 1.35)) return;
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
    if (!walk(c.x, c.z, 1.35)) return;
    if ((j.hand = (j.hand || 0) + dt) < 0.4) return;
    j.hand = 0; j.t = 0;
    for (const k of Object.keys(h.cargo)) if (sim.stock.chestFor(k, h.x, h.z) === c) { sim.stock.put(c, k, h.cargo[k]); delete h.cargo[k]; }
    return;
  }
  if (s.sleep) { sim.sleep(h, s.sleep); return; }
  if (s.do) {
    const r = DO[s.do](sim, h, s);
    if (r === true) next();
    else if (r) sim.jobFailed(h, r);
    return;
  }
  next();
}
export { CHEST_ROOM, FOOD };
