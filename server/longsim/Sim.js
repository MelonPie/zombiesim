// The long time simulation: a settlement of survivors that lives on the server until it is
// stopped or everybody is dead. This file is the run itself: time, attacks, hunger and
// sleep, what got damaged, who does what, the log, saving and restoring. The thinking is in
// minds.js, the work in jobs.js, what needs doing in autopilot.js.

import { fixture, furnishTown } from '../furnish.js';
import {
  SIM, FOOD, PER_BARREL, foodPoints, DRINK, CRAFT, BUILD, LOOT, DROPS, PEOPLE, ROLES, SIDES, CHEST_ROOM, STRENGTHS, pastOf, dayOf, phaseOf, clockOf, isNight,
} from '../../shared/longsimDefs.js';
import { STRUCTURES, WEAPONS, CROP, DOOR, ZOMBIE, ANIMAL } from '../../shared/constants.js';
import { cutOut } from '../glass.js';
import { clearGlass, saveGlass, loadGlass } from '../../shared/glass.js';
import { ITEMS, getItem } from '../../shared/items.js';
import { groundSupportY, parseVkey, BODY_K } from '../../shared/voxel.js';
import { BARREL } from '../../shared/yard.js';
import { generateVillageWorld } from '../../shared/worldgen.js';
import { World } from '../World.js';
import { saveAnimals, loadAnimals } from '../animals.js';
import { spawnZombie } from '../Zombie.js';
import { makeHuman, addToBelt, ammoCount, newBelt } from '../Survivor.js';
import { dist, bodyOpenAt } from '../combat.js';
import { besideOf } from '../solids.js';
import { stopWalking } from '../humanNav.js';
import { Stock, sizeOfAll } from './stock.js';
import { Plans, sideVec, gateAt, emptyPlan, halvesOf } from './plans.js';
import { HOME } from '../../shared/homeplan.js';
import { sees } from '../survivorAI.js';
import { makeJob, runJob, cellFor } from './jobs.js';
import { pickJob, choices, propose, URGENT, SELF_CARE } from './autopilot.js';
import { enlist, sameIdea, FX } from './ideas.js';
import { recordOf, workOf } from '../../shared/inventions.js';
import { forget } from '../bench.js';
import { Streets } from './streets.js';
import { Politics, PUNISH, foodDays } from './politics.js';
import { Rules } from './rules.js';
import { Feelings } from './feelings.js';
import { Panic } from './panic.js';
import { Talks } from './talks.js';
import { Offences } from './offences.js';
import { Takeover } from './takeover.js';
import { wishes, begun, spend } from './personal.js';
import { heaviest, convictionFrom, tidy } from './memories.js';
import { describePlan, insidePoly, polyDist } from './defence.js';
const FOUNDING = 120; // s of game time the founding talk may take
import { takeGear, giveGear } from '../survivorGear.js';
import { TOWN } from '../../shared/town.js';
import { placeName } from './hunt.js';
import { boundsOf } from '../../shared/poly.js';
import { freeGround, wayTime, wayLength, hoursTo } from './trips.js';

const LOG_KEEP = 500;
const WISH = 0.35; // chance that the strongest wish wins over work, each time somebody looks for something to do
const GUNS = ['pistol', 'rifle', 'crossbow'];
const KIT = [{ pistol: 1, bullet: 48, bat: 1 }, { bat: 1 }, { pistol: 1, bullet: 36 }, { bat: 1 }];
const START = { wood: 24, nails: 14, cloth: 8, metal: 8, food: 12, seed: 3, bandage: 4, bullet: 30, sapling: 1 };
const alive = (e) => e && !e.dead && e.hp > 0;
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const many = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

// What goes on inside somebody: saved, and kept by those who are sent away. Everything of it may be
// missing in an older save (Politics.join, Feelings.join).
const INNER = ['persona', 'memory', 'bonds', 'convictions', 'mood', 'grief', 'guilt', 'smoke', 'nerve', 'owes', 'unsaid', 'personal'];
const inner = (h) => Object.fromEntries(INNER.map((k) => [k, h[k] ?? null]));

// The town and its plans as of this version: a run saved before it cannot go on in it.
export const TOWN_V = 4;
const newWorld = (seed, layout = null) => new World(seed, { layout: layout || generateVillageWorld(seed), wanderers: false, migration: false, populate: false, animals: ANIMAL.COUNT.longsim, day: SIM.DAY });

export class LongSim {
  // minds: the models (minds.js) or null; book: IdeaBook; onLog: every log row as it comes
  // founding: 'models' when minds will be attached (manager.js): they draw the first plan, not instinct
  constructor({ seed = Math.floor(Math.random() * 1e6), id = `run-${Date.now().toString(36)}`, book = null, onLog = null, saved = null, founding = null, layout = null } = {}) {
    this.foundBy = founding; this.founding = null;
    this.id = id; this.seed = saved?.seed ?? seed;
    this.world = newWorld(this.seed, layout); // layout: another place than the seed's, for tests
    this.world.sim = this;
    this.glazed = !saved || !!saved.glass; // a run from before there was glass goes on without
    if (!this.glazed) { for (const b of Object.values(this.world.buildings)) delete b.glass; clearGlass(this.world.vctx); }
    this.stock = new Stock(this.world);
    this.plans = new Plans(this.world);
    this.homes = this.plans.homes; // the houses that are theirs (homes.js)
    this.streets = new Streets(this.world.layout);
    this.politics = new Politics(this);
    this.feelings = new Feelings(this); // moods, grief, cravings (feelings.js)
    this.panic = new Panic(this); // who loses their nerve (panic.js)
    this.talks = new Talks(this); // who talks with whom, what they promised (talks.js)
    this.offences = new Offences(this); // theft and running away: who knows, what follows (offences.js)
    this.takeover = new Takeover(this); // a house next door on its way to being theirs (takeover.js)
    this.vigil = null; // { names, on, spoken, there }: the evening after a death (talks.js)
    this.defence = null; // the plan the walls are built after (defence.js), and who drew it
    this.obsolete = new Set(); // pieces of an older plan: torn down once the new wall is closed
    this.graves = []; // { name, day, t, x, z, wall, id, by }: `id` null until somebody dug it (personal.js)
    this.groups = []; // who stands together against the leader (politics.js)
    this.rules = new Rules(this); // what they agreed on, all of them (rules.js)
    this.book = book;
    this.minds = null;
    this.onLog = onLog;
    this.rows = []; this.seq = 0;
    this.t = 0; // s of simulated time
    this.wave = 0; this.waves = [];
    this.state = 'calm'; // calm | alarm | fight
    this.over = null; // { why, t } once it has ended
    this.focus = []; this.goal = ''; this.plan = ''; this.stance = null; this.refusals = [];
    this.lost = new Set(); // ids of wall pieces and traps that were torn down, and somebody saw it
    // What they know: everything here was seen by one of them (see `_look`).
    this.map = { houses: {}, drops: new Set(), unseen: new Set(), places: new Set(), animals: {}, grounds: {}, lastAnimal: 0 }; // animals and grounds: hunt.js; places: numbers of the farm, the lodge... once seen
    this.traffic = new Map(); // 2 m cells -> how often somebody walked there
    this.openings = new Set(); // voxels of the house they took out themselves
    this.holes = []; // voxel keys missing from the home's walls
    this.avoid = new Map();
    this.ideas = new Map();
    this.tallies = {}; this.history = []; this.ids = 1;
    this.standing = new Map(); this._doors = new Map(); this._lossNotes = new Map();
    this._slow = 0; this._defend = 0; this._hist = 0; this._idle = 0; this._shut = 0;
    this._dusk = 0; this._morning = 0;
    for (const d of book?.active() || []) this.adopt(d);
    for (const d of book?.base() || []) this.adopt(d); // what became part of the game
    if (saved) this._restore(saved); else this._found();
  }

  // ---- founding ----

  _found() {
    const w = this.world;
    for (const f of this.plans.furnishing()) this.add(f.type, f.x, f.z, f);
    const [cx, cz, cr] = HOME.chests[0];
    this.add('chest', cx, cz, { items: { ...START }, rot: cr, label: 'building' });
    this.add('bench', HOME.bench[0], HOME.bench[1], { rot: HOME.bench[2] });
    this.add('rainbarrel', 2.4, (this.plans.yard.garden === 'north' ? 1 : -1) * (HOME.d / 2 + 2.6), { water: 60 }); // somebody before them put it there
    for (let i = 0; i < SIM.CREW; i++) {
      const [name, role, trait] = PEOPLE[i];
      this.newPerson({ name, role, trait, x: i % 2 ? 0.6 : -0.6, z: -2 + i, kit: KIT[i] });
    }
    // nobody leads at first: a plan they agree on, an election later. With minds each draws one with
    // their own model (Minds.found); meanwhile nothing is planned, and after FOUNDING s it is instinct
    if (this.foundBy === 'models') { for (const h of this.crew()) this.politics.join(h); this.setPlan(emptyPlan(this.plans.yard), '', 'agreed'); this.founding = { t: this.t }; }
    else this.politics.found();
    // the town as it was left: street lamps (some still burn), benches, the furniture of the houses
    const L = w.layout;
    furnishTown(w, L);
    for (const f of L.fixtures || []) fixture(w, f.type, f.x, f.z, { id: f.id, rot: f.rot, clear: true }); // hedges and sheds in the gardens: in the way, and to be cleared
    for (const b of Object.values(w.buildings)) {
      const [lo, hi] = SIM.LURK[b.area === 'next' ? 'next' : b.area === 'centre' && b.kind === 'house' ? 'centre' : b.kind] || [2, 4];
      if (b.number) for (let n = lo + Math.floor(Math.random() * (hi - lo + 1)); n > 0; n--) this._lurker(b.number);
    }
    this._schedule();
    this._snapStanding();
    this.log('life', `${this.crew().map((h) => h.name).join(', ')} settled in an abandoned house. Nobody leads them yet.`);
    w.dirty = true;
  }

  newPerson({ name, role, trait, x, z, kit = {} }) {
    const h = makeHuman(this.world, { name, x, z, faction: true });
    Object.assign(h, {
      role, trait, hunger: 80 + Math.random() * 15, thirst: 80 + Math.random() * 15, rest: 78 + Math.random() * 18, bleeding: false, asleep: null, cargo: {}, worn: {},
      job: null, todo: [], kills: 0, came: this.t, thought: '', skill: role, boss: false, next: null, house: 'ls-home', // which of their houses they live in (takeover.js)
    });
    for (const [id, n] of Object.entries(kit)) addToBelt(h, id, n, getItem(id));
    this.world.groundEntity(h);
    this.politics?.join(h); // a character, a memory, and a trust in whoever leads
    this.feelings?.join(h); this.panic?.join(h); this.talks?.join(h);
    return h;
  }

  // ---- looking things up ----

  crew() { const out = []; for (const h of this.world.humans.values()) if (h.cargo && alive(h)) out.push(h); return out; }
  byName(name) { const k = String(name || '').trim().toLowerCase(); return this.crew().find((h) => h.name.toLowerCase() === k) || null; }
  boss() { return this.crew().find((h) => h.boss) || null; }
  barrels() { return [...this.world.structures.values()].filter((s) => s.type === 'rainbarrel'); }
  gardens() { return [...this.world.structures.values()].filter((s) => s.type === 'garden'); }
  countOf(type) { let n = 0; for (const s of this.world.structures.values()) if (s.type === type || s.idea === type) n++; return n; }
  gunOf(h) { return (h.belt || []).find((s) => s && GUNS.includes(s.id))?.id || null; }
  nameOf(id) { return this.idea(id)?.name || ITEMS[id]?.name || id; }
  some(id, n) { const w = this.nameOf(id).toLowerCase(); return `${n} ${w}${n > 1 && /(bandage|medkit|arrow|sapling|torch|pistol|knife|bat|crossbow|rifle)$/.test(w) ? (w.endsWith('ch') ? 'es' : 's') : ''}`; }
  idea(id) { return this.ideas.get(id) || null; }
  ideaItems(effect) { return [...this.ideas.values()].filter((d) => d.kind === 'item' && d.effect === effect).map((d) => d.id); }
  _find(table, what) {
    const k = String(what || '').toLowerCase().trim().replace(/s$/, '');
    if (!k) return null;
    const hit = Object.keys(table).find((id) => id === k || id === `${k}s` || table[id].name.toLowerCase().replace(/s$/, '') === k)
      || { wall: 'palisade', 'loophole wall': 'loophole', spike: 'spikes', trap: 'spikes', storage: 'chest', box: 'chest', workbench: 'bench', 'strawberry bed': 'garden', field: 'garden', bullet: 'bullet', ammo: 'bullet', ammunition: 'bullet', medicine: 'bandage', fire: 'campfire', bonfire: 'campfire', fireplace: 'campfire', 'camp fire': 'campfire', armour: 'vest', armor: 'vest', 'leather armour': 'vest', 'leather armor': 'vest' }[k];
    return hit && table[hit] ? { key: hit, ...table[hit] } : null;
  }
  _idea(kind, what) {
    for (const d of this.ideas.values()) if (d.kind === kind && (d.id === what || d.slug === what || sameIdea(d.name, String(what)))) return { key: d.id, like: d.on === 'front' ? null : 'small', ...d, ...(kind === 'item' ? { bench: true, time: workOf(d.cost) } : { bench: false }), gives: [d.id, 1] };
    return null;
  }
  buildRecipe(what) { return this._find(BUILD, what) || this._idea('structure', what); }
  craftRecipe(what) { return this._find(CRAFT, what) || this._idea('item', what); }
  benchFor(h) {
    let best = null;
    for (const s of this.world.structures.values()) if (s.type === 'bench' && (!best || dist(s.x, s.z, h.x, h.z) < dist(best.x, best.z, h.x, h.z))) best = s;
    return best;
  }
  // Of the unfinished work on a bench: how much is left, and how many are at it or on their way.
  workLeft(s) { return s.work ? s.work.jobs.reduce((n, j) => n + (j.count - j.done) * j.work - j.points, 0) : 0; }
  atBench(s, but = null) { return this.crew().filter((o) => o !== but && o.job?.bench === s.id).length; }
  benchWork(what) { return [...this.world.structures.values()].filter((s) => s.work?.jobs.some((j) => j.what === what)); }
  // `but`: the builder, who stands beside the piece, not in it
  bodyAt(x, z, r = 0.85, but = null) { for (const m of [this.world.humans, this.world.zombies]) for (const e of m.values()) if (e !== but && alive(e) && !e.spectator && Math.abs(e.x - x) < r && Math.abs(e.z - z) < r) return true; return false; }
  // What the standing inventions with this effect add up to: a rain barrel and a compost
  // heap both help, two rain barrels do not, and there is an end to it.
  best(effect) {
    if (this._fxAt !== this.world.structures.size || this._fxT !== Math.floor(this.t)) {
      this._fxAt = this.world.structures.size; this._fxT = Math.floor(this.t); this._fx = {};
      const seen = new Set();
      if (this.countOf('rainbarrel')) this._fx.water = STRUCTURES.rainbarrel.grow;
      for (const s of this.world.structures.values()) if (s.effect && !seen.has(s.idea)) { seen.add(s.idea); this._fx[s.effect] = (this._fx[s.effect] || 0) + s.num; }
    }
    return Math.min(this._fx[effect] || 0, (FX[effect]?.num[2] || 0) * 1.5);
  }
  worn(h, effect) { let b = 0; for (const [id, v] of Object.entries(h.worn || {})) if (this.idea(id)?.effect === effect) b = Math.max(b, v); return b; }
  carryOf(h) { return SIM.CARRY + this.worn(h, 'carry'); }
  armorOf(h) { return h.cargo ? Math.max(h.worn?.vest || 0, this.worn(h, 'armor')) : 0; } // the better one, they do not add up
  // Half rations, a punishment (politics.js) or their own rule while food is short: the food lasts
  // twice as long, and on half of it nobody heals and hands shake.
  halfRations(h) { const r = this.rules?.has('sharedRations'); return h.punished?.how === 'rations' || (!!r && foodDays(this) < r.n); }
  foodValue(id) { return (FOOD[id] ?? this.idea(id)?.num ?? 20) * (1 + this.best('cook') / 100); }
  // their trade, what they brought along (longsimDefs.js PASTS), a tool, how tired they are, their
  // mood (not for wounds, nor for what cannot wait: `rush`, set by makeJob)
  workTime(h, s, skill) { const own = STRENGTHS[pastOf(h.name).strength]; return +(s / ((h.skill === skill ? 1.3 : 1) * (own.skill === skill ? own.x : 1) * (1 + this.worn(h, 'tool') / 100) * (h.rest < 20 ? 0.7 : 1)) * (h.rush || skill === 'medic' ? 1 : this.feelings.pace(h))).toFixed(2); }
  craftTime(h, s) { return +(this.workTime(h, s, 'crafter') / (1 + this.best('workshop') / 100)).toFixed(2); }

  // ---- what they know about the enemy ----

  // Seconds until they have to reckon with an attack. They know the pattern, not the plan.
  expected() {
    if (this.state !== 'calm') return 0;
    const p = phaseOf(this.t), from = SIM.NIGHT[0] - 0.01;
    if (p < from) return (from - p) * SIM.DAY;
    return this._foughtTonight() ? (1 - p + from) * SIM.DAY : 0;
  }
  _foughtTonight() { const l = this.waves.at(-1); return !!l && phaseOf(l.t) >= SIM.NIGHT[0] - 0.02 && this.t - l.t < SIM.DAY * 0.5; }
  danger() { return this.state !== 'calm'; } // what they know: an attack nobody saw yet is no danger to them
  safeOut() { return this.state === 'calm' && this.expected() > 45 && !isNight(this.t); }
  threatOf(side) { return this.waves.slice(-4).reduce((n, w, i, a) => n + (w.sides.includes(side) ? 2 + i - a.length * 0.2 : 0), side === 'south' ? 0.2 : side === 'north' ? 0.1 : 0); }
  worstSide() { return [...SIDES].sort((a, b) => this.threatOf(b) - this.threatOf(a) || this.plans.side(a).share - this.plans.side(b).share)[0]; }

  // Things that do not wait for a zombie some way off: blood, hunger, an empty gun.
  hasToWork(h, foe) {
    if (!h.job || (dist(h.x, h.z, foe.x, foe.z) < 6 && !this.wallBetween(h, foe))) return false; // (behind the wall is not close, or they bleed to death firing through a loophole)
    return ['bandage', 'eat', 'drink', 'treat', 'gear', 'sleep'].includes(h.job.do) || h.hunger < 25 || h.thirst < 25 || h.bleeding;
  }
  // With the rings closed the only ways through are the gates (two, where they are differs
  // from run to run: town.js yardOf), and that detour is longer than a path search may take.
  // So: first to the gate on the way, then on.
  // The ring as people know it: one that stands and closes (of this plan or an older one), or the
  // plan's own ring all round with only a few holes left. Null with no wall, half a wall, or an open one.
  ring() {
    if (this._ringShut !== undefined) return this._ringShut;
    const P = this.plans, E = P.enclosed();
    return (this._ringShut = E || (P.g.edges.every((e) => e.walled) && P.share() > 0.85 ? { inside: (x, z) => P.inside(x, z), gates: P.openGates() } : null));
  }
  gateOnTheWay(h, tx, tz) {
    const P = this.plans;
    if (this.takeover.between()) return this._twoRings(h, tx, tz);
    return this._gateWay(h, tx, tz, this.ring() || this._openRing(h, tx, tz), this._outerShut ??= P.outer.length > 0 && P.outerShare() > 0.97); // while there are gaps the path search finds them
  }
  // While a new wall goes up round a second house the old one stands inside it, whole. So there are two
  // rings on the way: the old one with its gates, and the new one with its gates and everything that is
  // not built yet. One after the other, or nobody finds home from the far side of the new wall.
  _twoRings(h, tx, tz) {
    const P = this.plans, E = P.enclosed(), old = (x, z) => E.inside(x, z), next = (x, z) => P.inside(x, z);
    if (old(h.x, h.z)) { if (old(tx, tz)) { h.gate = null; return null; } return this._gateWay(h, tx, tz, E); }
    let x = tx, z = tz;
    const home = old(tx, tz);
    // in an old gate already, a cell that is on neither side: on through it
    for (const g of E.gates) {
      const dx = h.x - g.x, dz = h.z - g.z, r = dx * g.n.x + dz * g.n.z;
      if (Math.abs(dx * g.al.x + dz * g.al.z) < 0.7 && r > -1.3 && r < (home ? 1.7 : 1)) return gateAt(g, home ? -1.5 : 1.5);
    }
    if (home) { // to the front of the old gate first
      if (!E.gates.length) { h.gate = null; return null; }
      const d = (g) => { const p = gateAt(g, 1.5); return dist(h.x, h.z, p.x, p.z) + wayLength(this, p.x, p.z, tx, tz); }, g = E.gates.reduce((a, b) => (d(b) < d(a) ? b : a));
      ({ x, z } = gateAt(g, 1.5));
    }
    // the same in the opening of the new wall they chose
    const G0 = h.gate?.g;
    if (G0 && !E.gates.some((q) => q.x === G0.x && q.z === G0.z)) {
      const dx = h.x - G0.x, dz = h.z - G0.z, r = dx * G0.n.x + dz * G0.n.z, side = dx * G0.al.x + dz * G0.al.z, to = next(x, z) ? -1 : 1;
      if (Math.abs(side) < 0.9 && Math.abs(r) < 1.7 && r * to < 0.75) {
        // squarely in front of it first (see _gateWay), unless something stands there
        const p = gateAt(G0, r), s = -Math.sign(side) * 0.6, q = { x: p.x + G0.al.x * s, z: p.z + G0.al.z * s };
        return Math.abs(r) > 0.6 && Math.abs(side) > 0.12 && bodyOpenAt(this.world, q.x, q.z) ? q : gateAt(G0, 1.5 * to);
      }
    }
    if (next(h.x, h.z) !== next(x, z)) {
      const R = this._openRing(h, x, z);
      if (R) {
        const p = this._gateWay(h, x, z, R), G = h.gate?.g, front = G && !next(h.x, h.z) && gateAt(G, 1.5);
        return (front && dist(front.x, front.z, h.x, h.z) > 3 && this._aroundTheWall(h, front.x, front.z, { inside: next })) || p; // the opening may be round the corner
      }
    } else if (!next(x, z)) { const p = this._aroundTheWall(h, x, z, { inside: next }); if (p) return p; }
    if (home) return this._gateWay(h, tx, tz, E);
    h.gate = null;
    return null;
  }
  _gateWay(h, tx, tz, R, outer = false) {
    const P = this.plans;
    if (!R || !R.gates.length) { h.gate = null; return null; } // no ring: the path search finds the way
    const zone = (x, z) => (R.inside(x, z) ? 0 : outer && P.g.outerPoly && insidePoly(P.g.outerPoly, x, z) ? 1 : outer ? 2 : 1);
    const from = zone(h.x, h.z), to = zone(tx, tz);
    if (from === to) { h.gate = null; return from ? this._aroundTheWall(h, tx, tz, R) : null; }
    // whichever is the shorter way round, and no changing one's mind halfway
    const gates = R.gates;
    if (!h.gate || Math.hypot(h.gate.tx - tx, h.gate.tz - tz) > 8 || !gates.some((g) => g.x === h.gate.g.x && g.z === h.gate.g.z)) {
      const d = (g) => dist(h.x, h.z, g.x, g.z) + wayLength(this, g.x, g.z, tx, tz);
      h.gate = { g: gates.reduce((a, b) => (d(b) < d(a) ? b : a)), tx, tz };
    }
    const g = h.gate.g, out = to > from, D = P.plan.outer?.distance || 4;
    const spot = (d) => gateAt(g, d), dx = h.x - g.x, dz = h.z - g.z, side = dx * g.al.x + dz * g.al.z, r = dx * g.n.x + dz * g.n.z;
    // Right in front of the opening, on either side of the wall: it is a metre wide and a body 0.7, so
    // whoever comes at a slant catches on the piece beside it. Sideways first, until they stand square.
    if (Math.abs(r) > 0.5 && Math.abs(r) < 1.4 && Math.abs(side) > 0.12 && Math.abs(side) < 1.2) { const s = -Math.sign(side) * 0.6, k = Math.sign(r) * Math.max(0.95, Math.abs(r)), p = gateAt(g, k); return { x: p.x + g.al.x * s, z: p.z + g.al.z * s }; }
    if (out) return from === 0 ? spot(1.5) : spot(D + 1.5);
    // coming home: line up in front of the gate first
    const front = from === 2 ? D + 1.6 : 1.5, through = from === 2 ? 1.5 : -1.5;
    return Math.abs(side) < 0.9 && Math.abs(r - front) < 1.6 || (Math.abs(side) < 0.6 && r < front + 0.5 && r > through) ? spot(through) : spot(front);
  }
  // A wall still being built, or one on some sides only: where a long stretch of it stands between
  // somebody and where they are going, every opening is a gate (pieces not built yet, sides without a
  // wall). The way round a deep yard to the one gap left is further than a path search reaches.
  _openRing(h, tx, tz) {
    const P = this.plans;
    if (!P.slots.length || P.inside(h.x, h.z) === P.inside(tx, tz) || (!h.gate && !P.wallCut(h.x, h.z, tx, tz))) return null;
    if (!this._openings) {
      const way = (x, z, n, slot = null) => ({ x, z, n, al: { x: -n.z, z: n.x }, slot }), out = P.openGates().filter((g) => this.world.structures.has(g.slot.id) && !(this.takeover.between() && (!P.g.ids.has(g.slot.id) || P.enclosed().gates.some((q) => q.slot.id === g.slot.id)))); // (between two walls: a gate of the old one leads into the old one)
      // (between two walls only where a body can stand on both sides of it: old barricades and hedges lie about there)
      const two = this.takeover.between(), stands = (g) => !two || [1.5, -1.25].every((d) => { const p = gateAt(g, d); return bodyOpenAt(this.world, p.x, p.z); });
      for (const s of P.slots) if (!s.corner && !this.world.structures.has(s.id)) { const g = way(s.x, s.z, sideVec(s.side), s); if (stands(g)) out.push(g); }
      for (const e of P.g.edges) if (!e.walled) for (let k = 2; k < e.L - 1; k += 4) out.push(way(e.a[0] + e.d.x * k, e.a[1] + e.d.z * k, e.n));
      this._openings = out;
    }
    return { inside: (x, z) => P.inside(x, z), gates: this._openings };
  }
  // Outside, to the far side of the wall: round its corners, 3.4 m out (between the traps and the
  // barricades) or closer where a neighbour's house stands. With one gate, the way round is longer
  // than a path search reaches, and the search led them in through the gate and against the far wall
  // from inside. The corners of the outline are linked where no wall lies between them, and the
  // shortest way over them is taken.
  _aroundTheWall(h, tx, tz, R) {
    const cuts = (ax, az, bx, bz) => { const n = Math.ceil(Math.hypot(bx - ax, bz - az) / 0.5); for (let i = 1; i < n; i++) { const t = i / n; if (R.inside(ax + (bx - ax) * t, az + (bz - az) * t)) return true; } return false; };
    // a corner once reached stays behind (within 2.5 m: the barricades leave no room right at it)
    if (!h.round || h.round.job !== (h.job || null) || Math.hypot(h.round.tx - tx, h.round.tz - tz) > 3) h.round = { tx, tz, job: h.job || null, passed: [], at: -1 };
    const M = h.round, now = this.world.time;
    if (M.at >= 0 && now - M.at < 0.3 && now >= M.at) return M.next;
    M.at = now; M.next = null;
    if (!cuts(h.x, h.z, tx, tz)) return null;
    const C = this._corners ??= this._wallCorners(cuts), near = C.p.findIndex((c, i) => !M.passed.includes(i) && Math.hypot(c.x - h.x, c.z - h.z) < 2.5);
    if (near >= 0) M.passed.push(near);
    // Dijkstra from the target over the corners; then the best one in sight of h
    const n = C.p.length, d = C.p.map((c) => (cuts(c.x, c.z, tx, tz) ? Infinity : Math.hypot(tx - c.x, tz - c.z))), done = new Set();
    while (done.size < n) {
      let u = -1;
      for (let i = 0; i < n; i++) if (!done.has(i) && (u < 0 || d[i] < d[u])) u = i;
      if (d[u] === Infinity) break;
      done.add(u);
      for (const [v, l] of C.links[u]) d[v] = Math.min(d[v], d[u] + l);
    }
    let bd = Infinity;
    C.p.forEach((c, i) => { const l = d[i] + Math.hypot(c.x - h.x, c.z - h.z); if (l < bd && !M.passed.includes(i) && !cuts(h.x, h.z, c.x, c.z)) { bd = l; M.next = c; } });
    return M.next;
  }
  _wallCorners(cuts) {
    // the outline of the plan, if that is what stands; else the box round the pieces that do
    const ring = this.plans._standing().pieces, own = this.plans.g;
    let poly = own.poly, nn = own.edges.map((e) => e.n);
    if (ring.length && ring.some((q) => !own.ringAt.has(`${q.x},${q.z}`))) {
      const b = boundsOf(ring.map((q) => [q.x, q.z]));
      poly = [[b.x0, b.z0], [b.x1, b.z0], [b.x1, b.z1], [b.x0, b.z1]]; nn = [{ x: 0, z: -1 }, { x: 1, z: 0 }, { x: 0, z: 1 }, { x: -1, z: 0 }];
    }
    const p = [];
    poly.forEach(([x, z], i) => {
      const a = nn[(i - 1 + nn.length) % nn.length], b = nn[i];
      for (const o of [3.4, 2, 1.2]) { const q = freeGround(this.world, x + (a.x + b.x) * o, z + (a.z + b.z) * o, 1.5); if (q && !this.plans.inside(q.x, q.z)) { p.push(q); return; } }
    });
    return { p, links: p.map((a, i) => p.flatMap((b, k) => (i === k || cuts(a.x, a.z, b.x, b.z) ? [] : [[k, Math.hypot(a.x - b.x, a.z - b.z)]]))) };
  }
  // On the other side of a closed wall is not close, however few steps it is: people bled to
  // death at their loopholes because something scratched at the outside.
  // A wall that only runs along some sides is between them where a stretch of it crosses the line
  // too long to step round (Plans.wallCut).
  wallBetween(h, z) {
    const R = this.ring();
    return (!!R && R.inside(h.x, h.z) !== R.inside(z.x, z.z)) || this.plans.wallCut(h.x, h.z, z.x, z.z);
  }
  // Would the bullet end in a tower, a chest or somebody's strawberry bed?
  shotBlocked(h, z, d) {
    const y0 = (h.y ?? 0) + 1.4, y1 = (z.y ?? 0) + (z.kind === 'animal' ? ANIMAL[z.type].aim : z.crawl ? 0.35 : 1.05), n = Math.ceil(d / 0.3);
    for (let i = 2; i < n - 1; i++) { const t = i / n; if (this.world.solidPointAt(h.x + (z.x - h.x) * t, y0 + (y1 - y0) * t, h.z + (z.z - h.z) * t)) return true; }
    return false;
  }
  // Whoever is fought for half a minute without losing any health is let be for a while. Once
  // a whole settlement starved beside full chests, firing at a zombie behind a tower.
  _giveUp() {
    const w = this.world, now = new Set();
    for (const h of this.crew()) if (h.foe) now.add(h.foe);
    for (const id of now) {
      const z = w.zombies.get(id);
      if (!alive(z)) continue;
      if (z.lastHp === undefined || z.hp < z.lastHp - 0.5) { z.lastHp = z.hp; z.foughtSince = this.t; } else if (this.t - z.foughtSince > 30) { z.spared = w.time + 40; z.foughtSince = this.t + 40; }
    }
    for (const z of w.zombies.values()) if (!now.has(z.id) && !(z.spared > w.time)) z.lastHp = undefined;
  }

  // Whether a can NOT see b, walls aside (those are the caller's line of sight). People see
  // what is in front of them, hear what is close, and at night only what is near or lit.
  tooDark(a, b) {
    const d = dist(a.x, a.z, b.x, b.z), sharp = a.cargo && pastOf(a.name).strength === 'eyes' ? 1.15 : 1;
    if (d < SIM.HEAR) return false;
    // (whoever flees looks over their shoulder, or they would turn back to work at HEAR metres)
    if (a.mind !== 'flee' && a.mind !== 'panic' && a.yaw !== undefined && ((b.x - a.x) * Math.sin(a.yaw) + (b.z - a.z) * Math.cos(a.yaw)) / d < SIM.VIEW) return true;
    if (d > SIM.SIGHT * sharp) return true;
    if (!isNight(this.t) || d < SIM.DARK_SIGHT * sharp + (a.worn ? this.worn(a, 'lamp') : 0)) return false;
    return !this.lights().some((l) => dist(l.x, l.z, b.x, b.z) < l.r);
  }
  seen(a, x, z, up = 0.6) { const p = { x, z }; return !this.tooDark(a, p) && !this.world.losBlocked(a.x, (a.y ?? 0) + 1.5, a.z, x, (a.y ?? 0) + up, z); }
  // Sides of the wall where nothing burns: what the leader is told, what torches are for.
  darkSides() {
    return SIDES.filter((side) => { const a = this.plans.sideAnchor(side); return !this.lights().some((l) => dist(l.x, l.z, a.x, a.z) < l.r + 4); });
  }
  trafficAt(x, z) { let n = 0; for (let i = -1; i <= 1; i++) for (let k = -1; k <= 1; k++) n += this.traffic.get(`${Math.floor(x / 2) + i},${Math.floor(z / 2) + k}`) || 0; return n; }

  // Once a second: what everybody awake has in front of them goes onto the common map, which
  // is all they know. A wave nobody has seen yet is noticed here as well.
  _look() {
    const w = this.world, eyes = this.crew().filter((h) => !h.asleep);
    for (const h of eyes) if (this.plans.inside(h.x, h.z)) { const k = `${Math.floor(h.x / 2)},${Math.floor(h.z / 2)}`; this.traffic.set(k, (this.traffic.get(k) || 0) + 1); }
    for (const i of w.droppedItems.values()) if (!this.map.drops.has(i.id) && eyes.some((h) => this.seen(h, i.x, i.z, 0.3))) this.map.drops.add(i.id);
    for (const id of this.map.drops) if (!w.droppedItems.has(id)) this.map.drops.delete(id);
    for (const id of this.map.unseen) {
      const s = this.standing.get(id) || this._gone?.get(id);
      if (!s) { this.map.unseen.delete(id); continue; }
      const who = eyes.find((h) => this.seen(h, s.x, s.z, 1.2));
      if (!who) continue;
      this.map.unseen.delete(id); this.lost.add(id);
      if (this.state === 'calm') this.log('damage', `${who.name} saw that the ${s.name} on the ${id.split(':')[1]} side is gone`, who);
    }
    for (const b of this._far ??= Object.values(w.buildings).filter((q) => q.place)) {
      if (this.map.places.has(b.number)) continue;
      const who = eyes.find((h) => dist(h.x, h.z, b.pos.x, b.pos.z) < 55);
      if (who) { this.map.places.add(b.number); this.log('life', `${who.name} found ${b.name}, ${this.hoursTo(b.pos.x, b.pos.z)} hours from home`, who); }
    }
    // deer and rabbits: where somebody last saw a living one
    const A = this.map.animals, now = new Set();
    for (const a of w.animals.values()) {
      if (a.dead || !eyes.some((h) => this.seen(h, a.x, a.z, ANIMAL[a.type].aim))) continue;
      A[a.id] = { type: a.type, x: +a.x.toFixed(1), z: +a.z.toFixed(1), t: this.t }; this.map.lastAnimal = this.t; now.add(a.id);
    }
    for (const [id, a] of Object.entries(A)) if (!now.has(id) && (!w.animals.get(id) || w.animals.get(id).dead || this.t - a.t > SIM.DAY * 2 || eyes.some((h) => dist(h.x, h.z, a.x, a.z) < 25 && this.seen(h, a.x, a.z)))) delete A[id];
    // the dead in the houses: how many somebody saw in there, for the next who goes
    const out = eyes.filter((h) => this.plans.zone(h.x, h.z) === 2 && this.plans.beyond(h.x, h.z, 5));
    if (out.length) {
      const seen = new Map();
      for (const z of w.zombies.values()) {
        if (z.relentless || !alive(z) || !z.buildingId || !out.some((h) => dist(h.x, h.z, z.x, z.z) < SIM.SIGHT && sees(w, h, z))) continue;
        const n = w.buildings[z.buildingId]?.number;
        if (n) seen.set(n, (seen.get(n) || 0) + 1);
      }
      for (const [n, k] of seen) this.map.houses[n] = { ...this.map.houses[n], dead: Math.max(k, this.map.houses[n]?.deadAt > this.t - 60 ? this.map.houses[n].dead : 0), deadAt: this.t };
      for (const k of Object.values(this.map.houses)) if (k.dead && this.t - k.deadAt > SIM.DAY) k.dead = 0; // old news
    }
    const f = this.fight;
    if (f && this.state === 'calm') {
      const mine = [...w.zombies.values()].filter((z) => z.relentless && alive(z));
      for (const h of eyes) {
        const z = mine.find((m) => sees(w, h, m)), heard = !z && mine.find((m) => dist(m.x, m.z, h.x, h.z) < SIM.HEAR_HORDE + this.best('alarm'));
        if (z || heard) { this._alarm(h, z ? 'saw' : 'heard', z || heard); return; }
      }
      // at the latest when they scratch at the walls: that wakes the whole house
      const wall = this.plans._standing().pieces, gnaws = mine.find((z) => wall.some((s) => Math.abs(s.x - z.x) < 2 && Math.abs(s.z - z.z) < 2));
      const who = gnaws && this.crew().find((h) => dist(h.x, h.z, gnaws.x, gnaws.z) < SIM.HEAR_GNAW);
      if (who) { this._alarm(who, 'heard', gnaws); return; }
      if (this.t - f.t0 > 130) this._alarm(null, 'heard');
    }
  }
  lights() {
    if (!this._lights || this._lightsAt !== this.world.structures.size) {
      this._lightsAt = this.world.structures.size;
      this._lights = [...this.world.structures.values()].filter((s) => s.type === 'torch' || s.type === 'campfire' || s.effect === 'light' || (s.type === 'streetlamp' && s.on)).map((s) => ({ x: s.x, z: s.z, r: s.type === 'torch' || s.type === 'campfire' ? 9 : s.type === 'streetlamp' ? 11 : s.num }));
    }
    return this._lights;
  }

  // ---- the log ----

  log(kind, text, who = null, more = null) {
    const row = { i: ++this.seq, t: Math.round(this.t), day: dayOf(this.t), clock: clockOf(this.t), kind, text, ...(who ? { who: who.name } : {}), ...(more ? { more } : {}) };
    this.rows.push(row);
    if (this.rows.length > LOG_KEEP) this.rows.splice(0, this.rows.length - LOG_KEEP);
    this.onLog?.(row);
    return row;
  }
  tally(k, n = 1) { this.tallies[k] = (this.tallies[k] || 0) + n; }
  say(h, text, kind = 'talk') {
    const line = String(text || '').trim();
    if (!line) return;
    this.world.events.push({ kind: 'say', id: h.id, text: line.length > 60 ? `${line.slice(0, 58)}…` : line });
    this.log(kind, line, h);
  }

  // ---- putting things into the world ----

  add(type, x, z, more = {}) {
    const id = more.id || `ls${this.ids++}`, hp = more.hp || STRUCTURES[type]?.health || 100;
    const s = { id, type, x, z, rot: 0, hp, maxHp: hp, buildingId: null, ...more };
    this.world.structures.set(id, s);
    this.standing.set(id, { type, x, z, name: this.labelOf(s) });
    this.world.dirty = true;
    return s;
  }
  remove(id) { const s = this.world.structures.get(id); this.world.structures.delete(id); this.standing.delete(id); this.lost.delete(id); this.obsolete?.delete(id); this.world.dirty = true; this.plans.forget(); this._lightsAt = -1; return s; }
  annexStarted(k) { return this.plans.annexWalls(k).filter((s) => this.plans.at(s)).length; }
  labelOf(s) { return (s.idea ? this.idea(s.idea)?.name || s.name : s.type === 'prop' ? s.look : s.type === 'oldshed' ? 'old shed' : BUILD[s.type]?.name || s.type).toLowerCase(); }

  // Water in jars in the stores, for when the barrels are dry.
  jarRoom() { return this.ideaItems('jar').reduce((n, id) => n + this.stock.count(id) * Math.round(this.idea(id).num), 0); }

  place(site, h) {
    const r = this.buildRecipe(site.type), base = { id: site.id || undefined, rot: site.rot || 0, ...(site.corner ? { corner: true } : {}) };
    if (!base.id) delete base.id;
    let s;
    if (r.effect) {
      s = this.add('idea', site.x, site.z, { ...base, ...recordOf(r),
        ...(r.effect === 'storage' ? { items: {}, room: r.num, label: this.stock.nextLabel() } : {}) });
      const e = this.book?.find(r.slug) || this.book?.list.find((x) => x.def?.slug === r.slug);
      if (e) { e.made = (e.made || 0) + 1; this.book.onChange(); }
    } else {
      s = this.add(site.type, site.x, site.z, {
        ...base, ...(site.type === 'spikes' ? { hurts: 5 } : {}), ...(site.type === 'gate' ? { slim: true } : {}),
        ...(site.type === 'chest' ? { items: {}, label: this.stock.nextLabel() } : {}), ...(site.type === 'garden' ? { sown: false, crop: 0, growth: 0 } : {}),
      });
    }
    this.lost.delete(s.id);
    this.world.events.push({ kind: 'place', structure: s.type, x: s.x, z: s.z });
    this.tally('built'); this.tally(`built:${site.type}`);
    if (h.job && !h.job.noted) { // one line per job, not per piece
      h.job.noted = true;
      this.log('build', site.why ? `${h.name} built a ${this.labelOf(s)} ${site.why}` : `${h.name} is ${h.job.label}`, h);
    }
    this.plans.forget();
    if (site.id?.startsWith('outer:') && this.plans.outerShare() === 1 && !this.tallies.outer) { this.tally('outer'); this.log('milestone', 'The outer ring of barricades is complete.', h); }
    if (site.id?.startsWith('ring:') && this.plans.closed() && !this.ringDone) { this.log(this.tallies.closed ? 'repair' : 'milestone', this.tallies.closed ? `${h.name} closed the last gap: the wall is whole again` : 'The wall around the settlement is closed.', h); this.ringDone = true; this.tally('closed'); }
  }

  made(what, n, h) {
    const r = this.craftRecipe(what);
    this.tally(`made:${what}`, r.gives[1] * n);
    if (r.effect) { const e = this.book?.list.find((x) => x.def?.slug === r.slug); if (e) { e.made = (e.made || 0) + n; this.book.onChange(); } }
    this.log('craft', `${h.name} made ${this.some(r.gives[0], r.gives[1] * n)}`, h);
  }
  looted(h, n) {
    const got = Object.entries(h.cargo).map(([id, q]) => this.some(id, q)).join(', ');
    this.log('loot', `${h.name} searched ${n ? `house ${n}` : 'the cupboards at home'}: ${got || 'nothing useful'}`, h);
  }
  // Looting puts things into the private inventory; here that is the load on their back.
  pocket(h) { for (const [id, n] of Object.entries(h.inventory || {})) { h.cargo[id] = (h.cargo[id] || 0) + n; delete h.inventory[id]; } }

  _roll(table, rolls) {
    const total = table.reduce((n, e) => n + e[3], 0), out = [];
    for (let i = 0; i < rolls; i++) {
      let r = Math.random() * total;
      for (const [id, lo, hi, w] of table) { r -= w; if (r <= 0) { out.push([id, lo + Math.floor(Math.random() * (hi - lo + 1))]); break; } }
    }
    return out;
  }
  loot(type) { return this._roll(LOOT[type] || LOOT.crate, 1 + (Math.random() < 0.65)); }
  spill(x, z, items, y = null) {
    for (const [id, n] of items) {
      if (!(n > 0) || this.world.droppedItems.size > 160) continue;
      const { x: px, z: pz } = this.world.dropSpot(x + (Math.random() - 0.5) * 0.8, z + (Math.random() - 0.5) * 0.8, y ?? undefined), key = `ld${this.ids++}`;
      this.world.droppedItems.set(key, { id: key, itemId: id, qty: n, x: +px.toFixed(2), y: +((y ?? groundSupportY(this.world.vctx, px, pz)) + 0.3).toFixed(2), z: +pz.toFixed(2) });
    }
  }
  drops(z) {
    this.tally('kills');
    if (Math.random() < SIM.DROP) this.spill(z.x, z.z, this._roll(DROPS, 1), z.y);
  }

  bite(h, z) {
    if (!h.cargo) return;
    h.bitten = this.world.time;
    this.feelings.feel(h, 'bitten');
    // armour makes a bite hurt less (armorOf, in Zombie.js). It used to give health back after
    // the bite: a bite that killed left them at 1 hp, so the last of them could not die (report: Klaus)
    const a = this.armorOf(h);
    if (h.asleep) this.wake(h);
    for (const o of this.crew()) if (o !== h && o.mind === 'flee' && dist(o.x, o.z, h.x, h.z) < 6) this.politics.relate(h, o, 'harmed'); // left alone with it
    if (!h.bleeding && Math.random() < SIM.BITE_BLEEDS * (1 - a / 100)) { h.bleeding = true; this.log('health', `${h.name} was bitten and is bleeding`, h); }
  }

  tickGarden(s, dt) {
    if (!s.sown || (s.crop || 0) >= CROP.STAGES - 1) return;
    s.growth = (s.growth || 0) + dt * (1 + this.best('water') / 100);
    const stage = Math.min(CROP.STAGES - 1, Math.floor(s.growth / (SIM.GROW / (CROP.STAGES - 1))));
    if (stage !== s.crop) { s.crop = stage; this.world.dirty = true; }
  }

  // ---- inventions ----
  adopt(def) {
    if (this._find(BUILD, def.name)) return; // the rain barrel was an idea once, now everybody has it
    this.ideas.set(def.id, def); enlist(def);
  }
  // Taken back by whoever watches: gone from the recipes, and what stood is torn down with
  // half the material returned.
  revoke(slug) {
    const d = [...this.ideas.values()].find((x) => x.slug === slug);
    if (!d) return 0;
    this.ideas.delete(d.id);
    let n = 0;
    for (const s of [...this.world.structures.values()]) if (s.idea === d.id) {
      this.world.structures.delete(s.id); this.standing.delete(s.id); this.lost.delete(s.id); n++;
      for (const [id, q] of Object.entries(d.cost)) { const c = this.stock.chestFor(id); if (c) this.stock.put(c, id, Math.ceil(q / 2)); }
      for (const [id, q] of Object.entries(s.items || {})) { const c = this.stock.chestFor(id); if (c) this.stock.put(c, id, q); }
    }
    for (const s of this.world.structures.values()) if (s.work) this.spill(s.x, s.z, Object.entries(forget(this.world, s, d.id)), s.y);
    for (const c of this.stock.chests()) delete c.items[d.id];
    for (const h of this.crew()) {
      delete h.worn[d.id]; delete h.cargo[d.id];
      h.belt = h.belt.map((s) => (s?.id === d.id ? null : s));
      h.lookIn = 0;
      if (h.job?.what === d.id) this.drop(h);
    }
    this.world.dirty = true;
    this.log('idea', `"${d.name}" was taken back by the watcher${n ? `; ${many(n, 'piece')} torn down` : ''}`);
    return n;
  }

  // ---- work ----

  // What somebody should still take out of the stores before a fight.
  gearFor(h) {
    const want = [], st = this.stock, gun = this.gunOf(h), has = (id) => ammoCount(h, id) + (id === 'bullet' ? (h.mags?.pistol || 0) + (h.mags?.rifle || 0) : 0);
    if (!gun) { const g = GUNS.find((id) => st.count(id) > 0 && st.count(WEAPONS[id].ammo) + has(WEAPONS[id].ammo) >= 5); if (g) { want.push([g, 1], [WEAPONS[g].ammo, Math.min(36, st.count(WEAPONS[g].ammo))]); } }
    if (!(h.belt || []).some((s) => s && WEAPONS[s.id]?.type === 'melee')) { const m = [...this.ideaItems('weapon'), 'bat', 'knife', 'knuckles'].find((id) => st.count(id) > 0); if (m) want.push([m, 1]); }
    if (gun) {
      const a = WEAPONS[gun].ammo, gunners = this.crew().filter((o) => WEAPONS[this.gunOf(o)]?.ammo === a).length || 1, fair = Math.min(60, Math.floor(st.count(a) / gunners) + has(a));
      if (has(a) < Math.min(26, fair)) { const n = Math.min(st.count(a), fair - has(a)); if (n >= 4) want.push([a, n]); }
    }
    if (has('bandage') < 1 && st.count('bandage') > 0) want.push(['bandage', 1]); // the houses are far and full of the dead: one each
    if (h.punished?.how === 'disarm') return want.filter(([id]) => !WEAPONS[id] || WEAPONS[id].type !== 'ranged'); // no gun until the punishment is over
    // a leather vest: guards and scouts first, then whoever has none
    const front = (o) => ['guard', 'scout'].includes(o.role), bare = (o) => !((o.worn?.vest || 0) || this.worn(o, 'armor') >= 20);
    if (st.count('vest') > 0 && bare(h) && (front(h) || st.count('vest') > this.crew().filter((o) => front(o) && bare(o)).length)) want.push(['vest', 1]);
    for (const d of this.ideas.values()) if (FX[d.effect].wear && !h.worn[d.id] && st.count(d.id) > 0) want.push([d.id, 1]);
    return want;
  }

  give(h, job) {
    this.drop(h);
    // their rule: nobody goes looting alone, the nearest who is free goes along
    if (job.do === 'loot' && job.out && this.rules.has('buddies') && !this.crew().some((o) => o !== h && (o.job?.house === job.house || o.todo.some((t) => t.do === 'loot' && t.where === String(job.house))))) {
      const mate = this.crew().filter((o) => o !== h && !o.asleep && !(o.sulk && this.t < o.sulk.until) && (!o.job || ['rest', 'train', 'guard', 'organize'].includes(o.job.do)) && o.todo.length < 3)
        .sort((a, b) => dist(a.x, a.z, h.x, h.z) - dist(b.x, b.z, h.x, h.z))[0];
      if (mate) { mate.todo.unshift({ do: 'loot', where: String(job.house), by: 'rule' }); this.politics.relate(mate, h, 'work'); }
    }
    // from five people on two go hunting together (their rule about going alone: always)
    if (job.do === 'hunt' && (this.crew().length >= 5 || this.rules.has('buddies')) && !this.crew().some((o) => o !== h && (o.job?.do === 'hunt' || o.todo.some((t) => t.do === 'hunt')))) {
      const mate = this.crew().filter((o) => o !== h && !o.asleep && !o.bleeding && o.hp > o.maxHp * 0.65 && !(o.sulk && this.t < o.sulk.until) && (!o.job || !['bandage', 'eat', 'drink', 'treat', 'sleep', 'loot'].includes(o.job.do)) && o.todo.length < 3 && makeJob(this, o, { do: 'hunt', where: job.place }).job)
        .sort((a, b) => dist(a.x, a.z, h.x, h.z) - dist(b.x, b.z, h.x, h.z))[0];
      if (mate) { mate.todo.unshift({ do: 'hunt', where: job.place, by: 'mate' }); this.politics.relate(mate, h, 'work'); }
    }
    h.job = job;
    h.order = { type: 'job', x: h.x, z: h.z };
    h.idleFor = 0;
  }
  drop(h) {
    if (h.asleep) this.wake(h);
    h.job = null; h.sneak = false;
    if (h.order?.type === 'job') h.order = null;
    stopWalking(h);
    this.world.searches.delete(h.id);
    this.pocket(h);
  }
  // Called from survivorAI for everybody whose order is `job`.
  work(h, dt) {
    const k = this.talks.of(h), o = k && this.world.humans.get(k.a === h.id ? k.b : k.a);
    if (o) { stopWalking(h); h.mind = 'talk'; h.yaw = Math.atan2(o.x - h.x, o.z - h.z); return; } // the job waits
    if (h.job) runJob(this, h, dt); else h.order = null;
  }
  jobDone(h) {
    if (h.job.do === 'organize') this.offences.counted(h);
    if (h.job.do === 'guard' && isNight(this.t)) this.talks.watched(h);
    if (h.job.do === 'repair' && !h.job.noted && h.job.label.startsWith('repairing')) this.log('repair', `${h.name} finished ${h.job.label}`, h);
    this.tally('jobs'); h.done = (h.done || 0) + 1; h.last = h.job.label;
    if (!SELF_CARE.includes(h.job.do) && !h.job.personal) this.feelings.feel(h, 'finished');
    this.politics.workedOn(h, `${h.job.do}:${h.job.what || ''}:${h.job.where || h.job.house || ''}`); // side by side with whoever did the same
    this.drop(h); }
  jobFailed(h, why) {
    const j = h.job, key = j.what ? `${j.do}:${j.what}` : j.do;
    this.avoid.set(`${h.id}:${key}`, this.t + 60);
    this.tally('failed'); this.tally(`failed:${j.do}: ${why}`);
    if (j.by === 'leader') { this.refusals.push(`${h.name} could not finish ${j.label}: ${why}`); this.log('trouble', `${h.name} gave up ${j.label}: ${why}`, h); }
    this.drop(h);
  }

  sleep(h, where) {
    if (h.asleep) return;
    h.asleep = where;
    const bed = this.world.structures.get(where);
    h.bedTop = bed ? 0.42 : 0;
    if (bed) { h.x = bed.x; h.z = bed.z; h.yaw = bed.rot || 0; }
    stopWalking(h);
  }
  // Out of bed: on free floor beside it.
  wake(h) {
    const box = this.world.solids.get(`bed:${h.asleep}`), at = box && besideOf(this.world, box, h);
    if (at) { h.x = at.x; h.z = at.z; }
    h.asleep = null; h.bedTop = 0;
  }
  // Beds of an old save that stand in something, or shut something off now that they are solid, go
  // to the next free place, or their price goes back into the stores.
  _bedsRight() {
    for (const s of [...this.world.structures.values()].filter((x) => x.type === 'bed')) {
      const half = halvesOf('bed', s.rot);
      this.world.structures.delete(s.id); this.plans.forget();
      const fine = this.plans.free(s.x, s.z, half) && !this.plans.cutsOff(s, half), p = fine ? s : this.plans.place('bed', null, this);
      if (p) { Object.assign(s, { x: p.x, z: p.z, rot: p.rot || 0 }); this.world.structures.set(s.id, s); continue; }
      this.remove(s.id);
      for (const [id, n] of Object.entries(BUILD.bed.cost)) { const c = this.stock.chestFor(id); if (c) this.stock.put(c, id, n); else this.spill(0, 0, [[id, n]]); }
    }
    this.plans.forget();
  }

  // An order from the leader: goes to the front of somebody's list. Returns why not.
  assign(name, spec) {
    const h = this.byName(name);
    if (!h) return `there is no ${name} here`;
    if (h.todo.length >= 3) return `${h.name} has enough to do`;
    const r = makeJob(this, h, spec);
    if (r.no) return `${h.name}: ${r.no}`;
    const no = this.politics.obeys(h, spec); // with too little trust in the leader, not always
    if (no) return no;
    h.todo.push({ ...spec, by: 'leader' });
    return null;
  }

  _nextJob(h) {
    const top = propose(this, h)[0];
    const urgent = top && top.score >= URGENT ? pickJob(this, h, { min: URGENT }) : null;
    if (urgent) { this.give(h, urgent.job); return; }
    // a strong feeling goes before an order, once a day. The order stays on the list: this is no refusal
    const wants = wishes(this, h), today = dayOf(this.t);
    if (wants[0]?.strong && h.personal?.first !== today && this._wish(h, wants[0])) {
      h.personal.first = today;
      const b = this.boss();
      if (h.todo.length && b && b !== h && b.persona.strictness > 0.7) this.politics.bond(b, h.name, -0.03);
      return;
    }
    while (h.todo.length) { // what the leader asked for
      const spec = h.todo.shift(), r = makeJob(this, h, spec);
      if (r.job && (!r.job.out || this._mayLeave(spec))) { this.give(h, r.job); return; }
      this.refusals.push(`${h.name}, ${spec.do} ${spec.what || spec.where || ''}: ${r.no || 'too dangerous to go out now'}`);
    }
    if (h.next) { // their own choice, made while they were busy
      const spec = h.next; h.next = null;
      const r = makeJob(this, h, spec);
      if (r.job && (!r.job.out || this._mayLeave(r.job))) { if (r.job.personal) begun(this, h, spec); this.give(h, r.job); this.minds?.wantsToChoose(h); return; }
    }
    // nobody is all work: by chance, by how strong it is (personal.js wishes says why not by score)
    if (wants[0] && Math.random() < wants[0].score * WISH && this._wish(h, wants[0])) { this.minds?.wantsToChoose(h); return; }
    const best = pickJob(this, h);
    if (best) this.give(h, best.job);
    this.minds?.wantsToChoose(h);
  }
  _wish(h, w) {
    const r = makeJob(this, h, { ...w.spec, by: 'choice' });
    if (!r.job || (r.job.out && !this._mayLeave(r.job))) return false;
    begun(this, h, w.spec); this.give(h, r.job);
    return true;
  }
  // Nobody goes looting into an attack, whatever the leader says.
  _mayLeave(spec) {
    if (this.rules.has('curfew') && isNight(this.t) && /loot|search|expedition|hunt|chop|collect|planttree/.test(spec.do)) return false; // their own rule
    return this.state === 'calm' && this.expected() > (/loot|search|expedition|hunt/.test(spec.do) ? 95 : 40) && !(isNight(this.t) && /loot|search|expedition|hunt|chop/.test(spec.do));
  }

  // ---- attacks ----

  _schedule() {
    const today = Math.floor(this.t / SIM.DAY + SIM.START), at = (d, p) => (d + p - SIM.START) * SIM.DAY, night = (d) => at(d, SIM.NIGHT[0] + Math.random() * (SIM.NIGHT[1] - SIM.NIGHT[0]));
    let t = this.wave === 0 ? at(0, SIM.FIRST) : night(today);
    if (t < this.t + SIM.DAY * 0.3) t = night(today + 1);
    const noon = at(dayOf(t) - 1, 0.42 + Math.random() * 0.2);
    if (dayOf(t) >= SIM.DAY_ATTACK_FROM && noon > this.t + SIM.DAY * 0.25 && Math.random() < Math.min(0.75, SIM.DAY_ATTACK + (dayOf(t) - SIM.DAY_ATTACK_FROM) * 0.015)) t = noon;
    this.next = { t, size: 0, plan: null };
  }

  // What this one is. The longer the settlement stands, the more of them are not the slow
  // ones any more: runners are there before the guns are, brutes take the wall apart.
  _kind(n) {
    // a settlement from before there were any gets to know them bit by bit
    const wave = this.grimFrom ? Math.min(n, SIM.RUNNERS + (n - this.grimFrom) * 2.5) : n;
    const r = Math.random(), runner = wave < SIM.RUNNERS ? 0 : Math.min(0.22, 0.06 + (wave - SIM.RUNNERS) * 0.006), brute = wave < SIM.BRUTES ? 0 : Math.min(0.13, 0.03 + (wave - SIM.BRUTES) * 0.0025);
    const tough = 1 + Math.min(0.5, Math.max(0, wave - SIM.TOUGHER) * 0.005); // slowly all of them
    if (r < brute) return { type: 'brute', hp: Math.round(170 * tough), pace: 0.8, jaws: 2.4, hurt: 1.5 };
    if (r < brute + runner) return { type: 'runner', hp: Math.round(42 * tough), pace: 1.45, jaws: 0.8, hurt: 1 };
    return { hp: Math.round(ZOMBIE.MAX_HEALTH * tough), jaws: Math.min(1.4, 1 + Math.max(0, wave - SIM.TOUGHER) * 0.006) };
  }
  sizeOf(wave) {
    const people = Math.max(1, this.crew().length);
    return Math.round(Math.min(SIM.MAX, (SIM.SIZE + SIM.PER_WAVE * Math.min(wave - 1, 35) + 0.6 * Math.max(0, wave - 36)) * Math.min(1.5, Math.max(0.6, (people / 4) ** 0.6))));
  }
  // What the zombie leader comes up with when no model answers.
  instinct() {
    const weak = [...SIDES].sort((a, b) => { const p = this.plans.side(a), q = this.plans.side(b); return p.share + p.hp * 0.5 + p.traps * 0.03 - q.share - q.hp * 0.5 - q.traps * 0.03; });
    const r = Math.random();
    return { side: r < 0.5 ? weak[0] : pick(SIDES), tactic: this.wave < 2 ? 'rush' : pick(['rush', 'breach', 'breach', 'swarm', 'split']), text: pick(['They smell of fear. Go.', 'Eat the wall, then eat them.', 'All together. No stopping.', 'Their fire is small. We are many.']), offline: true };
  }

  // Somebody saw or heard them. Until then the attack is on its way and nobody knows.
  _alarm(who, how, z = null) {
    this.state = 'fight';
    this.talks.stop();
    if (this.fight) this.fight.noticed = this.t;
    const from = z ? this.plans.sideAt(z.x, z.z) : null, ago = this.fight ? Math.round(this.t - this.fight.t0) : 0;
    this.log('alarm', who ? `${who.name} ${how} them ${from ? `in the ${from}` : ''}: zombies are coming!` : 'Scratching at the walls: zombies are here!', who, { after: ago });
    if (who) this.world.events.push({ kind: 'say', id: who.id, text: 'They are coming!' });
    for (const h of this.crew()) { this.drop(h); h.todo = []; h.next = null; h.sulk = null; if (h.punished?.how === 'disarm') this.rearm(h); } // nobody sulks when they come, and everybody gets a gun
    this.stance = null; this._defend = 0;
  }

  _startWave() {
    this.wave++;
    const plan = this.next.plan || this.instinct(), size = this.next.size || this.sizeOf(this.wave);
    const opposite = { north: 'south', south: 'north', east: 'west', west: 'east' };
    const sides = plan.tactic === 'split' ? [plan.side, plan.second && plan.second !== plan.side ? plan.second : opposite[plan.side]] : plan.tactic === 'surround' ? SIDES : [plan.side];
    this.fight = { t0: this.t, noticed: null, n: size, left: size, spawnT: 0, plan, sides, gone: false, hp0: 0, deaths: 0, broke: 0, shots: this._rounds() };
    this.waves.push({ n: this.wave, t: this.t, size, sides, tactic: plan.tactic, text: plan.text, result: '' });
    if (this.waves.length > 60) this.waves.shift();
    for (const [k, from, text] of [['runners', SIM.RUNNERS, 'Some of them run now.'], ['brutes', SIM.BRUTES, 'Brutes are among them: huge, and they tear walls apart.']]) if ((this.grimFrom ? SIM.RUNNERS + (this.wave - this.grimFrom) * 2.5 : this.wave) >= from && !this.tallies[k]) { this.tally(k); this.log('trouble', text); }
    this.log('wave', `Attack ${this.wave}: ${many(size, 'zombie')} from the ${sides.join(' and the ')} (${plan.tactic}). ${plan.name || 'Their leader'}: "${plan.text}"`);
    this._schedule();
  }
  _rounds() { return this.stock.count('bullet') + this.crew().reduce((n, h) => n + ammoCount(h, 'bullet') + (h.mags?.pistol || 0) + (h.mags?.rifle || 0), 0); }

  _spawn() {
    const f = this.fight, side = f.sides[(f.n - f.left) % f.sides.length], v = sideVec(side), w = this.world;
    for (let i = 0; i < 12; i++) {
      const a = Math.atan2(v.x, v.z) + (Math.random() - 0.5) * 0.9, r = TOWN.SPAWN + Math.random() * 6, at = freeGround(w, Math.sin(a) * r, Math.cos(a) * r);
      if (!at) continue; // the lake
      const m = spawnZombie(w, null, at.x, at.z);
      const kind = this._kind(this.wave);
      Object.assign(m, kind, { maxHp: kind.hp, relentless: true, wave: this.wave, zside: side, move: pick(['straight', 'straight', 'zigzag', 'spread']) });
      w.groundEntity(m);
      this._order(m);
      break;
    }
    f.left--;
  }

  // Sends a zombie where its leader wants it: to a piece of wall to chew, or a place to gather.
  _order(z) {
    const f = this.fight, v = sideVec(z.zside), t = f.plan.tactic, w = this.world;
    if (t === 'swarm' && !f.gone) {
      const o = this.plans.offPlot(z.zside, 10), g = freeGround(w, o.x, o.z, 20) || o; z.order = { x: g.x, z: g.z, hold: true };
    } else {
      const decoy = !z.fooled && [...w.structures.values()].find((s) => s.effect === 'decoy');
      let s = null;
      if (decoy && Math.random() < 0.4) { z.fooled = true; const d = Math.hypot(decoy.x, decoy.z) || 1; s = { x: decoy.x, z: decoy.z, v: { x: decoy.x / d, z: decoy.z / d } }; }
      else {
        // what stands on their side, of this plan or an older one, not too far off the middle
        const mid = this.plans.sideAnchor(z.zside), off = (q) => Math.abs((q.x - mid.x) * mid.along.x + (q.z - mid.z) * mid.along.z);
        const spots = this.plans._standing().pieces.filter((q) => q.id.split(':')[1] === z.zside && off(q) < 9), gate = t === 'rush' && spots.find((q) => q.type === 'gate');
        const target = (f.target ||= {}), weak = () => { const w2 = this.plans.weakest(z.zside); return w2 && this.plans.at(w2) ? w2 : spots.slice().sort((a, b) => a.hp - b.hp)[0]; };
        const q = gate || (t === 'breach' ? (target[z.zside] ||= weak()) : spots[Math.floor(Math.random() * spots.length)]);
        if (q && w.structures.has(q.id)) s = { x: q.x, z: q.z, v };
      }
      if (!s) { z.order = null; return; } // nothing stands there: straight at them
      z.order = { x: s.x + s.v.x * 1.25, z: s.z + s.v.z * 1.25, chew: { x: s.x, z: s.z }, through: { x: s.x - s.v.x * 1.6, z: s.z - s.v.z * 1.6 } };
    }
    z.orderDone = false; z.orderBest = Infinity; z.orderSince = undefined;
    z.orderUntil = w.time + 150; // the town is wide: a hundred metres to walk first
    z.obey = 0.8 + Math.random() * 0.2;
  }

  _tickWave(dt) {
    const f = this.fight, w = this.world;
    const mine = [...w.zombies.values()].filter((z) => z.relentless && alive(z));
    for (const z of mine) if (z.order?.chew && bodyOpenAt(w, z.order.chew.x, z.order.chew.z)) z.order.chew = null; // bitten through: now walk
    if (f.left > 0 && mine.length < Math.min(55, SIM.ALIVE + Math.max(0, this.wave - 20) * 0.3) && (f.spawnT -= dt) <= 0) { f.spawnT = Math.max(0.35, 0.7 - this.wave * 0.006); this._spawn(); }
    if (f.plan.tactic === 'swarm' && !f.gone) {
      const there = mine.filter((z) => z.order?.hold && dist(z.x, z.z, z.order.x, z.order.z) < 7).length;
      if ((f.left <= 0 && there >= mine.length * 0.7) || this.t - f.t0 > 55) { f.gone = true; for (const z of mine) if (z.order?.hold || !z.order) this._order(z); }
    }
    const late = this.t - f.t0 > SIM.LIMIT;
    if (late) for (const z of mine) if (!this.crew().some((h) => dist(h.x, h.z, z.x, z.z) < 18)) w.zombies.delete(z.id); // they wander off
    if (this.t - f.t0 > SIM.LIMIT * 2) for (const z of mine) w.zombies.delete(z.id);
    if (f.left <= 0 && !mine.length) this._endWave();
  }

  _endWave() {
    this._damage(); // what fell in the last second counts
    const f = this.fight, rec = this.waves.at(-1), used = Math.max(0, f.shots - this._rounds());
    const sides = f.broke ? `They tore down ${many(f.broke, 'part')} of the defences.` : 'The walls held.';
    rec.result = `${f.deaths ? `${many(f.deaths, 'survivor')} killed` : 'nobody died'}, ${many(f.broke, 'part')} of the defences broken, ${used} rounds used, ${Math.round(this.t - f.t0)} s`;
    this.politics.afterAttack(f.deaths, f.broke, this.wave);
    this.log('wave', `Attack ${this.wave} is over after ${Math.round(this.t - f.t0)} s. ${sides} ${f.deaths ? `${many(f.deaths, 'survivor')} died.` : 'Everybody is alive.'} ${used} rounds used.`);
    this.panic.stood(f.t0); this.talks.attackOver(f.t0);
    if (!f.deaths) for (const h of this.crew()) this.feelings.feel(h, 'noLoss');
    this.state = 'calm'; this.fight = null; this.stance = null;
    for (const h of this.crew()) if (h.order?.type === 'post' || h.order?.hunt) h.order = null;
    this._newcomer();
    this.minds?.urge('the attack is over');
  }

  // Where everybody stands while it lasts. Guns go where the zombies are, in proportion;
  // without a gun they wait behind them; whoever is badly hurt goes indoors.
  _defence() {
    const w = this.world, count = Object.fromEntries(SIDES.map((s) => [s, 0]));
    let inside = 0;
    for (const z of w.zombies.values()) {
      if (!alive(z) || (!this.plans.onPlot(z.x, z.z) && polyDist(this.plans.yard.plot, z.x, z.z) > 34)) continue;
      const deep = this.plans.depth(z.x, z.z) > 0.6;
      if (deep) inside++;
      count[this.plans.sideAt(z.x, z.z)] += deep ? 2 : 1;
    }
    if (!SIDES.some((s) => count[s])) for (const s of this.fight?.sides || [this.worstSide()]) count[s] = 1;
    const crew = this.crew(), walled = !!this.ring(), guns = [], rest = [];
    // into the house when they are overrun or the leader says so; else each side from where it can be held
    // (Plans.posts: the loopholes where a wall stands there, the windows where none does)
    const house = this.stance === 'house' || (!this.stance && inside > crew.length * 1.2);
    const busiest = [...SIDES].sort((a, b) => count[b] - count[a]);
    const load = Object.fromEntries(SIDES.map((s) => [s, 0])), taken = new Set();
    crew.forEach((h, i) => {
      if (h.asleep) this.wake(h);
      if (h.job && (['bandage', 'gear', 'treat', 'eat', 'drink'].includes(h.job.do) || h.job.label === 'making a bandage in a hurry')) return; // let them finish
      const gun = this.gunOf(h), loaded = gun && ammoCount(h, WEAPONS[gun].ammo) + (h.mags?.[gun] || 0) > 0;
      const near = [...w.zombies.values()].some((z) => alive(z) && dist(z.x, z.z, h.x, h.z) < 5 && !this.wallBetween(h, z));
      if (!near && h.bleeding) { const r = makeJob(this, h, { do: 'bandage' }); if (r.job) { this.give(h, r.job); return; } }
      if (!near && h.thirst < 12) { const r = makeJob(this, h, { do: 'drink' }); if (r.job) { this.give(h, r.job); return; } }
      if (!near && h.hunger < 12) { const r = makeJob(this, h, { do: 'eat' }); if (r.job) { this.give(h, r.job); return; } }
      if (!near && h.hp < h.maxHp * 0.4) { const r = makeJob(this, h, { do: 'treat' }); if (r.job) { this.give(h, r.job); return; } }
      if (!near && (!loaded || ammoCount(h, WEAPONS[gun].ammo) < 5)) {
        const ammo = gun ? this.stock.count(WEAPONS[gun].ammo) : 0, r = ammo >= 4 || !gun ? makeJob(this, h, { do: 'gear' }) : {};
        if (r.job) { this.give(h, r.job); return; }
      }
      if (h.hp < h.maxHp * 0.3) { this._post(h, this.plans.shelter(i, h.house), 'shelter'); return; }
      (loaded ? guns : rest).push(h);
    });
    const share = (side) => (count[side] + 0.01) / (load[side] + 1);
    // whoever is on a side that still needs them stays there
    const windows = (side) => this.plans.posts(side, { house });
    for (const h of guns.sort((a, b) => (b.postSide ? 1 : 0) - (a.postSide ? 1 : 0))) {
      let side = SIDES.reduce((b, s) => (share(s) * (s === h.postSide ? 1.5 : 1) > share(b) * (b === h.postSide ? 1.5 : 1) ? s : b), busiest[0]);
      load[side]++;
      const list = windows(side), spot = list.find((p) => !taken.has(`${p.x},${p.z}`)) || list[0] || this.plans.shelter(0, h.house);
      taken.add(`${spot.x},${spot.z}`);
      this._post(h, spot, side);
    }
    rest.forEach((h, i) => {
      const side = busiest[0], v = sideVec(side);
      if (house || !walled) { const p = this.plans.shelter(i, h.house); this._post(h, { ...p, face: { x: v.x * 40, z: v.z * 40 } }, side); return; }
      // (while a new wall is built the old one is what holds: inside that)
      const E = this.plans.enclosed();
      let inset = 3;
      while (E && inset < 40) { const q = this.plans.sideAnchor(side, inset); if (E.inside(q.x, q.z)) break; inset++; }
      const a = this.plans.sideAnchor(side, inset < 40 ? inset : 3), o = i * 2 - rest.length + 1;
      this._post(h, { x: a.x + a.along.x * o, z: a.z + a.along.z * o, face: { x: a.x + v.x * 40, z: a.z + v.z * 40 } }, side);
    });
    this.inside = inside;
    // only a few left and they do not come: two of the armed ones go and get them
    const f = this.fight;
    if (f && !f.left && this.t - f.t0 > 75) {
      const last = [...w.zombies.values()].filter((z) => z.relentless && alive(z));
      if (last.length <= 3) for (const h of guns.filter((g) => g.hp > g.maxHp * 0.6).slice(0, 2)) {
        const z = last.sort((a, b) => dist(a.x, a.z, h.x, h.z) - dist(b.x, b.z, h.x, h.z))[0];
        if (z) h.order = { type: 'stay', x: z.x, z: z.z, hunt: true };
      }
    }
  }
  _post(h, p, side) {
    h.postSide = side;
    const [cx, cz] = cellFor(this.world, p.x, p.z); p = { ...p, x: cx, z: cz }; // where a body fits (see cellFor)
    if (h.order?.type === 'post' && Math.abs(h.order.x - p.x) < 0.1 && Math.abs(h.order.z - p.z) < 0.1) return;
    if (h.job) this.drop(h);
    h.order = { type: 'post', post: side, x: p.x, z: p.z, face: p.face };
  }

  // ---- people coming and going ----

  _newcomer() {
    const crew = this.crew(), since = this.wave - (this.lastNewcomer || 0);
    if (crew.length >= SIM.CREW_MAX || since < (crew.length < SIM.CREW ? SIM.NEWCOMER_SHORT : SIM.NEWCOMER)) return;
    const t = this.stock.total(), meals = foodPoints(t) / FOOD.food;
    const lack = crew.length < SIM.CREW ? null : meals < crew.length * 1.5 ? 'there is not enough food for another mouth' : this.barrels().length * PER_BARREL < crew.length + 1 ? 'there is not enough water for another mouth' : this.countOf('bed') <= crew.length ? 'there is no bed left for anybody' : null;
    if (lack) { this.log('life', `A stranger came by, but ${lack}.`); this.lastNewcomer = this.wave - SIM.NEWCOMER + 1; return; } // the next one after the next attack
    if (Math.random() < 0.5 && this.backFromBanishment()) { this.lastNewcomer = this.wave; return; }
    const used = new Set([...crew.map((h) => h.name), ...(this.names || [])]), who = PEOPLE.filter((p) => !used.has(p[0]));
    const [name, role, trait] = who.length ? pick(who) : [`Stranger ${this.wave}`, pick(ROLES), 'came from far away'];
    const a = Math.random() * Math.PI * 2;
    const { x, z } = freeGround(this.world, Math.sin(a) * 60, Math.cos(a) * 60, 20) || { x: 0, z: 0 };
    const h = this.newPerson({ name, role, trait, x, z, kit: pick([{ bat: 1 }, { knife: 1, bandage: 1 }, { pistol: 1, bullet: 12 }, { crossbow: 1, arrow: 12 }]) });
    h.hunger = 40; h.thirst = 35; h.rest = 50; h.house = null; h.house = this.takeover.roomFor();
    (this.names ||= []).push(name);
    this.lastNewcomer = this.wave;
    this.log('life', `${name} (${trait}) came out of the woods and joins the settlement.`, h);
    const boss = this.boss();
    if (boss) this.world.events.push({ kind: 'say', id: boss.id, text: `Welcome, ${name}!` });
    this.minds?.urge(`${name} joined`);
  }

  _buryDead() {
    for (const h of this.world.deadHumans || []) {
      this.world.humans.delete(h.id);
      if (!h.cargo) continue;
      this.pocket(h);
      const bag = { ...h.cargo };
      for (const s of h.belt || []) if (s) bag[s.id] = (bag[s.id] || 0) + s.qty;
      for (const [id, n] of Object.entries(h.mags || {})) if (n && WEAPONS[id]) bag[WEAPONS[id].ammo] = (bag[WEAPONS[id].ammo] || 0) + n;
      if (h.worn?.vest) bag.vest = (bag.vest || 0) + 1;
      this.spill(h.x, h.z, Object.entries(bag), h.y);
      if (this.fight) this.fight.deaths++;
      const how = h.thirst <= 0 ? 'died of thirst' : h.hunger <= 0 ? 'starved' : h.bleeding && !(this.world.time - h.bitten < 3) ? 'bled to death' : 'was killed';
      this.log('death', `${h.name} ${how} on day ${dayOf(this.t)} after ${((this.t - h.came) / SIM.DAY).toFixed(1)} days and ${many(h.kills, 'kill')}.`, h);
      this.dead = [...(this.dead || []), { name: h.name, day: dayOf(this.t), how, days: +((this.t - h.came) / SIM.DAY).toFixed(1), t: this.t, bonds: h.bonds }].slice(-40);
      for (const d of this.dead) if (this.t - d.t > SIM.DAY * 3) delete d.bonds; // the Relations tab shows them for three days
      if (h.boss && this.crew().length) { // nobody takes over: they elect again
        this.log('politics', `${h.name} led them. Until they choose again, nobody does.`);
        this.politics.nextElection = this.t + SIM.DAY * 0.3;
        for (const o of this.crew()) o.trust = null;
      }
      // everybody remembers it, whoever liked them more
      const of = { 'died of thirst': 'there was nothing to drink', starved: 'there was nothing to eat', 'bled to death': 'nobody stopped the bleeding' }[how] || 'the dead got them';
      for (const o of this.crew()) { const friend = (o.bonds?.[h.name] || 0) > 0.3; this.politics.remember(o, `${friend ? 'your friend ' : ''}${h.name}${h.boss ? ', who led you,' : ''} died: ${of}`, { kind: friend ? 'friendDied' : h.boss ? 'leaderDied' : 'died', about: [h.name] }); this.feelings.feel(o, friend ? 'friendDied' : 'died'); if (friend) o.nerve.lost = this.t; this.feelings.mourn(o, h.name); }
      this.panic.died(h.name);
      if (this.crew().length) { this.vigil = { names: [...new Set([...(this.vigil?.names || []), h.name])], on: null, spoken: false }; for (const o of this.crew()) if (o.job?.do === 'vigil') this.drop(o); }
      if (this.crew().length) this.graves.push({ name: h.name, day: dayOf(this.t), t: this.t, x: null, z: null, wall: false, id: null, by: null });
      this.minds?.urge(`${h.name} died`);
    }
    this.world.deadHumans = [];
    if (!this.crew().length && !this.over) this.end('everybody is dead');
  }

  end(why) {
    this.over = { why, t: this.t };
    this.log('end', `The run is over: ${why}. ${dayOf(this.t)} days, ${this.wave} attacks, ${this.tallies.kills || 0} zombies killed.`);
  }

  // ---- what was torn down ----

  _snapStanding() { for (const s of this.world.structures.values()) if (!s.town && s.type !== 'grave' && !this.standing.has(s.id)) this.standing.set(s.id, { type: s.type, x: s.x, z: s.z, name: this.labelOf(s) }); }
  _damage() {
    const w = this.world, gone = new Map();
    for (const [id, s] of this.standing) {
      const now = w.structures.get(id);
      if (now) { if (now.items) s.items = now.items; continue; }
      this.standing.delete(id);
      const side = /^(ring|front|outer):/.test(id) ? id.split(':')[1] : this.plans.sideAt(s.x, s.z);
      if (id.startsWith('ring:')) { this.map.unseen.add(id); (this._gone ||= new Map()).set(id, s); this.ringDone = false; }
      if (this.fight) this.fight.broke++;
      if (s.items && Object.keys(s.items).length) this.spill(s.x, s.z, Object.entries(s.items));
      const k = `${s.name}|${side}`;
      gone.set(k, (gone.get(k) || 0) + 1);
    }
    for (const [k, n] of gone) { const [name, side] = k.split('|'); this._note(`${side}:${name}`, n, (m) => `Zombies destroyed ${m} ${name}${m > 1 && !name.endsWith('s') ? 's' : ''} on the ${side} side`); }
    const lived = this.plans.livedIds();
    for (const d of w.doors.values()) {
      if (!lived.includes(d.buildingId)) continue;
      if (d.broken && !this._doors.get(d.id)) { this.log('damage', `Zombies broke the ${d.side > 0 ? 'south' : 'north'} door of ${d.buildingId === 'ls-home' ? 'the house' : `our ${this.homes.nth(d.buildingId)} house`}`); if (this.fight) this.fight.broke++; }
      this._doors.set(d.id, d.broken);
    }
    if (w.destroyed.size !== this._destroyed) {
      this._destroyed = w.destroyed.size;
      const boxes = lived.map((id) => w.buildings[id].vox), before = this.holes.length;
      this.holes = [...w.destroyed].filter((k) => !this.openings.has(k)).filter((k) => { const [x, y, z] = parseVkey(k); return boxes.some((v) => x >= v.gx0 && x < v.gx0 + v.nx && z >= v.gz0 && z < v.gz0 + v.nz && y > v.baseVy && y <= v.baseVy + BODY_K + 2); });
      if (this.holes.length > before && !before) this.log('damage', 'Zombies chewed a hole into the house wall');
    }
    for (const [k, n] of this._lossNotes) if (this.t - n.t > 6) { this._lossNotes.delete(k); this.log('damage', n.text(n.n)); }
  }
  // The same damage within a few seconds is one line.
  _note(key, n, text) { const o = this._lossNotes.get(key); if (o) { o.n += n; o.text = text; } else this._lossNotes.set(key, { n, t: this.t, text }); }

  // ---- bodies and things, once a second ----

  _needs(dt) {
    const w = this.world, heal = this.best('heal'), soft = 1 + this.best('comfort') / 100;
    for (const h of this.crew()) {
      const half = this.halfRations(h), { strength, burden } = pastOf(h.name);
      h.hunger = Math.max(0, h.hunger - SIM.HUNGER * dt * (h.asleep ? 0.6 : 1) * (half ? 0.5 : 1) * (strength === 'thrifty' ? 0.9 : 1));
      h.thirst = Math.max(0, h.thirst - SIM.THIRST * dt * (h.asleep ? 0.6 : 1));
      if (h.asleep) {
        h.rest = Math.min(100, h.rest + (h.asleep === 'floor' ? SIM.SLEEP_FLOOR : SIM.SLEEP * soft) * (strength === 'light' ? 1.15 : 1) * (burden === 'nightmares' && isNight(this.t) && this._foughtTonight() ? 0.5 : 1) * dt);
        if (h.rest >= 99 || (h.rest > 70 && (h.hunger < 25 || h.thirst < 25)) || h.thirst < 8 || h.bleeding || [...w.zombies.values()].some((z) => alive(z) && dist(z.x, z.z, h.x, h.z) < 7)) { this.wake(h); if (h.job) this.jobDone(h); }
      } else h.rest = Math.max(0, h.rest - SIM.TIRED * dt);
      // worn out or starving: less health, worse aim
      const top = 100 - (h.rest < 8 ? 40 : h.rest < 25 ? 20 : 0) - (h.hunger < 20 ? 20 : 0) - (h.thirst < 20 ? 15 : 0);
      if (h.maxHp !== top) { h.maxHp = top; h.hp = Math.min(h.hp, top); }
      h.shaky = (h.rest < 8 ? 2.8 : h.rest < 25 ? 1.9 : h.hunger < 20 || h.thirst < 20 || half ? 1.4 : 1) * (1 - Math.min(20, h.drill || 0) * 0.02);
      h.shaky *= 1 - this.worn(h, 'sight') / 100;
      h.edge = 1 + this.worn(h, 'edge') / 100;
      if (h.flask > 0 && h.thirst < 50 && !h.asleep) { h.flask--; h.thirst = Math.min(100, h.thirst + DRINK); this.tally('sips'); } // on the way
      if (h.bleeding) { h.hp -= SIM.BLEED * dt; h.lastDamage = w.time; }
      else if (h.hunger <= 0 || h.thirst <= 0) h.hp -= SIM.STARVE * dt;
      else if (h.hunger > 30 && h.thirst > 25 && !half && w.time - h.lastDamage > 8 && h.hp < h.maxHp) h.hp = Math.min(h.maxHp, h.hp + (SIM.HEAL * (h.asleep ? 2.2 : 1) + heal) * dt);
      if (h.hp < 0) h.hp = 0;
      for (const [k, at, line] of [['hunger', 20, 'is starving'], ['thirst', 18, 'is dying of thirst'], ['rest', 12, 'can barely stay awake']]) {
        if (h[k] < at && !h[`warn_${k}`]) {
          h[`warn_${k}`] = true;
          // what they were doing instead: this is where a bug would show
          this.log('health', `${h.name} ${line}`, h, { busy: h.job?.label || h.mind, foe: h.foe || null, food: this.stock.count('food') + this.stock.count('strawberry'), state: this.state });
        }
        else if (h[k] > at + 25) h[`warn_${k}`] = false;
      }
    }
  }

  _things(dt) {
    const w = this.world;
    if (this.jarWater) this.jarWater = Math.min(this.jarWater, this.jarRoom()); // broken jars hold nothing
    for (const s of [...w.structures.values()]) {
      if (s.hurts) {
        for (const z of w.zombies.values()) {
          if (!alive(z) || Math.abs(z.x - s.x) > 0.75 || Math.abs(z.z - s.z) > 0.75) continue;
          z.hp -= s.hurts * dt; z.lastDamage = w.time;
          s.hp -= 5 * dt;
        }
        if (s.hp <= 0) { w.structures.delete(s.id); this.standing.delete(s.id); w.dirty = true; this._note(`worn:${s.id.split(':')[1]}`, 1, (n) => `${many(n, 'trap')} on the ${s.id.split(':')[1] || ''} side worn out by zombies`); }
      } else if (s.type === 'sapling') {
        const age = (this.t - s.born) / SIM.TREE_GROW, stage = 1 + Math.min(3, Math.floor(age * 4));
        if (age >= 1 && !this.bodyAt(s.x, s.z, 0.8)) { w.structures.delete(s.id); this.standing.delete(s.id); w.plantTree({ id: `p${this.ids++}`, x: s.x, z: s.z, scale: +(0.7 + Math.random() * 0.35).toFixed(2) }); this.tally('grown'); }
        else if (stage !== s.stage) { s.stage = stage; w.dirty = true; }
      }
    }
    // doors and gates nobody is using are shut: an open gate is no gate
    if ((this._shut += dt) >= 2) {
      this._shut = 0;
      const near = (d) => [...w.humans.values(), ...w.zombies.values()].some((e) => alive(e) && !e.spectator && dist(e.x, e.z, d.x, d.z) < 2.2);
      for (const g of w.structures.gates) if (g.open && !near(g)) w.toggleGate(g);
      for (const d of w.doors.values()) if (this.homes.ids().includes(d.buildingId) && d.open && !d.broken && !near(d)) { d.open = false; w.dirty = true; }
    }
  }

  // One of the dead in house n, standing in one of its rooms.
  _lurker(n) {
    const b = Object.values(this.world.buildings).find((x) => x.number === n);
    if (!b) return;
    const free = (b.spots || []).filter(([x, z]) => bodyOpenAt(this.world, x, z)), a = Math.random() * Math.PI * 2, r = Math.random() * 2;
    const [x, z] = free.length ? free[Math.floor(Math.random() * free.length)] : [b.pos.x + Math.sin(a) * r, b.pos.z + Math.cos(a) * r];
    const m = spawnZombie(this.world, b.id, x, z);
    this.world.groundEntity(m);
  }
  // The defence plan the walls are built after. What stood of an older plan and is not part of
  // this one is torn down once the new wall is closed (autopilot).
  setPlan(plan, by = '', how = '') {
    const before = new Set(this.plans.slots.concat(this.plans.front, this.plans.outer).map((s) => s.id));
    for (const f of plan.taken || []) this.homes.take(f.id); // a plan round a house next door: with it the house is theirs
    this.plans.setPlan(plan);
    this.defence = { plan, by, how, day: dayOf(this.t), t: this.t };
    const now = new Set(this.plans.slots.concat(this.plans.front, this.plans.outer).map((s) => s.id));
    for (const s of this.world.structures.values()) if (/^(ring|front|outer):/.test(s.id) && !now.has(s.id) && before.has(s.id)) this.obsolete.add(s.id);
    for (const id of this.obsolete) if (now.has(id) || !this.world.structures.has(id)) this.obsolete.delete(id);
    this.streets.yard = this.plans.yard; this.streets.setGates(this.plans.gates);
    this._ringShut = this._outerShut = this._openings = this._corners = undefined; this.ringDone = false;
    for (const h of this.crew()) h.gate = null;
    this.world.dirty = true;
  }
  // The back door of a house next door, knocked through to the gardens (takeover.js).
  breakThrough(id) {
    const { cells } = this.homes.backDoor(id);
    for (const c of cells) { this.world.destroyed.add(c); this.world.voxHealth.delete(c); this.openings.add(c); }
    cutOut(this.world, cells);
    this.world.dirty = true; this.plans.forget();
  }
  // From now on it is lived in: things are put there, its windows are posts, its damage is repaired.
  moveInto(id) {
    this.plans.lived.add(id); this.plans.forget(); this._destroyed = -1;
    for (const d of this.world.doors.values()) if (d.buildingId === id) this._doors.set(d.id, d.broken); // what was broken before is no news
  }
  // Sent away by the leader (politics.js): gone with what they carry, but not the camp's last gun
  // or its last medkit. They may come back later (backFromBanishment).
  banish(h, by = null) {
    this.drop(h);
    const others = this.crew().filter((o) => o !== h), guns = GUNS.reduce((n, id) => n + this.stock.count(id), 0) + others.filter((o) => this.gunOf(o)).length;
    const leave = (id) => { const n = takeGear(h, id); const c = this.stock.chestFor(id); if (c && n) this.stock.put(c, id, n); };
    if (!guns && this.gunOf(h)) leave(this.gunOf(h));
    if (!this.stock.count('medkit') && !others.some((o) => ammoCount(o, 'medkit') > 0) && ammoCount(h, 'medkit') > 0) leave('medkit');
    (this.banished ||= []).push({ name: h.name, role: h.role, trait: h.trait, day: dayOf(this.t), t: this.t, by: by?.name || null, ...inner(h), owes: [] });
    this.world.humans.delete(h.id);
    this.world.dirty = true;
  }
  // Somebody sent away three days ago or more comes back, remembering it: their trust in who
  // banished them starts at 20. Null if nobody is due.
  backFromBanishment() {
    const i = (this.banished || []).findIndex((b) => this.t - b.t >= SIM.DAY * 3 && !b.back);
    if (i < 0) return null;
    const b = this.banished[i]; b.back = true;
    const a = Math.random() * Math.PI * 2, at = freeGround(this.world, Math.sin(a) * 60, Math.cos(a) * 60, 20) || { x: 0, z: 0 };
    const h = this.newPerson({ name: b.name, role: b.role, trait: b.trait, ...at, kit: { knife: 1 } });
    Object.assign(h, Object.fromEntries(INNER.filter((k) => b[k] != null).map((k) => [k, b[k]])), { memory: tidy(b.memory), hunger: 35, thirst: 30, rest: 45 });
    const lead = this.boss();
    if (lead) h.trust = lead.name === b.by ? 20 : 45;
    this.politics.remember(h, 'you came back to the settlement that sent you away', { kind: 'banished' });
    for (const o of this.crew()) if (o !== h) this.politics.remember(o, `${b.name}, who was banished, came back`, { kind: 'banished' });
    this.log('politics', `${b.name}, banished on day ${b.day}, comes back and asks to be let in again.`, h);
    return h;
  }
  // No gun for a while: back into the stores with it (and back to them when an attack comes).
  disarm(h) {
    const taken = [];
    for (const s of [...(h.belt || [])]) if (s && WEAPONS[s.id]?.type === 'ranged') { const n = takeGear(h, s.id); const c = this.stock.chestFor(s.id); if (c && n) { this.stock.put(c, s.id, n); taken.push(s.id); } }
    if (h.punished) h.punished.guns = taken;
  }
  rearm(h) {
    for (const id of h.punished?.guns || []) { const c = this.stock.nearestWith([id], h.x, h.z); if (c && this.stock.take(c, id, 1)) giveGear(h, id, 1); }
    if (h.punished) h.punished.guns = [];
  }
  // How they call a building: house 4, the supermarket, the school.
  houseName(b) { return this.homes.taken.includes(b.id) ? `our ${this.homes.nth(b.id)} house` : b.kind === 'house' ? `house ${b.number}` : `${b.name} (${b.number})`; }
  hoursTo(x, z) { return hoursTo(this, x, z); }
  // Far through the town: the next street corner on the way (streets.js).
  // Work outside the wall but on their own ground, and they are close already: round the wall
  // (gateOnTheWay), not over the lanes to the gate as if they were going home.
  streetOnTheWay(h, tx, tz) {
    const own = this.plans.onPlot(h.x, h.z), R = own || this.plans.onPlot(tx, tz) ? this.ring() : null;
    if (R && own && R.inside(h.x, h.z)) return null; // out through a gate first
    if (own && this.plans.onPlot(tx, tz)) return null;
    if (R && !own && !R.inside(tx, tz) && polyDist(this.plans.yard.plot, h.x, h.z) < 40) return null;
    return this.streets.via(h, tx, tz);
  }
  _dayTurns() {
    if (this.founding && this.t - this.founding.t > FOUNDING) this.politics.found(); // the models took too long: by instinct
    const d = dayOf(this.t), p = phaseOf(this.t);
    if (p > SIM.DAWN && this._morning !== d) {
      const first = !this._morning; this._morning = d;
      this.world.forgetFelled();
      for (const [k, n] of this.traffic) if (n < 2) this.traffic.delete(k); else this.traffic.set(k, n / 2); // old paths fade
      for (const [k, t] of this.avoid) if (t < this.t) this.avoid.delete(k);
      if (!first) {
        const empty = Object.values(this.world.buildings).filter((b) => b.number && !this.homes.taken.includes(b.id) && b.id !== this.takeover.id).flatMap((b) => b.containers.filter((c) => c.searched).map((c) => [b, c]));
        const houses = new Set();
        for (let i = 0; i < SIM.REFILL + Math.floor(this.crew().length / 4) && empty.length; i++) { const [b, c] = empty.splice(Math.floor(Math.random() * empty.length), 1)[0]; c.searched = false; this.world.containerItems.delete(c.id); houses.add(b.number); }
        for (const n of houses) if (Math.random() < 0.7) for (let k = 1 + Math.floor(Math.random() * 3); k > 0; k--) this._lurker(n);
        this.world.dirty = true;
        this.politics.morning();
        this._ponder();
        const t = this.stock.total();
        this.log('day', `Day ${d} begins. ${many(this.crew().length, 'survivor')}, ${t.food || 0} food, ${t.meat ? `${t.meat} cooked meat, ` : ''}${t.rawmeat ? `${t.rawmeat} raw meat, ` : ''}${t.strawberry || 0} strawberries, ${this._rounds()} bullets, wall ${Math.round(this.plans.share() * 100)}%.${houses.size ? ` Somebody passed through house ${[...houses].join(' and ')} at night and left things behind.` : ''}`);
      }
    }
    if (p > SIM.DUSK && this._dusk !== d) { this._dusk = d; this.minds?.council(); this.politics.council(); this._leadByInstinct(); if (!this.minds || this.minds.offline) this.rules.council(); }
  }

  // In the morning everybody makes up their mind about the heaviest thing of the day before: with
  // their own model while there are calls to spare, else in a plain sentence.
  _ponder() {
    const yesterday = dayOf(this.t) - 1;
    for (const h of this.crew()) {
      const m = heaviest(h, yesterday), own = m && convictionFrom(h, yesterday);
      if (!m) continue;
      for (const x of h.memory) if (x.w >= 6) x.thought = true;
      const take = (c) => { if (this.crew().includes(h)) this.politics.conclude(h, { ...(c || own), day: dayOf(this.t) }); };
      if (this.minds?.mayThink()) this.minds.conviction(h, m).then(take, () => take(null)); else take(null);
    }
  }
  // A leader nobody's model speaks for decides by character: a plan of their own when they are
  // new, punishment for who refuses again and again.
  _leadByInstinct() {
    const b = this.boss(), P = this.politics;
    if (!b || (this.minds && !this.minds.offline)) return;
    // a new leader keeps the plan unless it really is not theirs: half-built walls are not thrown away for a whim
    if (P.wantPlan && !this.takeover.plansWait) { P.wantPlan = false; const plan = P.instinctPlan(b); if (plan && P.wouldChange(b, this.plans.plan, this.plans.share())) P.propose(plan, b, 'how I would do it'); }
    for (const g of [...(this.groups || [])]) if (g.demand && b.persona.strictness < 0.4) P.concede(g); // a lenient leader gives in
    for (const h of P.others()) {
      const o = this.offences.open(h);
      if (h.refused < 2 && o?.kind === 'theft') { // as hard as it may be for the strict, a step less for the others
        const strict = b.persona.strictness, most = this.offences.allowed(h), sev = strict > 0.7 ? Math.min(most, strict > 0.85 ? 5 : 4) : strict > 0.4 ? Math.max(1, most - 1) : 1;
        P.punish(b, h, Object.keys(PUNISH).find((k) => PUNISH[k].severity === sev), 'what is in the stores belongs to all of us');
        continue;
      }
      if (h.refused < 2) continue;
      const s = b.persona.strictness, how = s > 0.85 && h.refused >= 5 ? 'banish' : s > 0.75 ? 'rations' : s > 0.55 ? 'watch' : 'warning';
      P.punish(b, h, how, 'orders are orders');
    }
  }

  // ---- one step ----

  step(dt) {
    if (this.over) return;
    const w = this.world;
    this.t += dt;
    w.tick(dt);
    for (const e of w.events) this._animalDied(e);
    for (const e of w.events) if (e.kind === 'zombieDie' && !e.counted) { e.counted = true; const k = this._killer(e); if (k) k.kills++; }
    this._buryDead();
    if (this.over) return;
    if ((this._slow += dt) >= 1) { const s = this._slow; this._slow = 0; this._ringShut = this._outerShut = this._openings = this._corners = undefined; this.plans.refresh(); this._needs(s); this._things(s); this._damage(); this._look(); this._giveUp(); this._dayTurns(); this.politics.tick(s); this.rules.tick(); this.feelings.tick(s); this.talks.tick(); this.offences.tick(); this.takeover.tick(); for (const h of this.crew()) spend(this, h, s); }
    if (!this.next.asked && this.t > this.next.t - 50) {
      this.next.asked = true; this.next.size = this.sizeOf(this.wave + 1);
      this.minds?.warlord(this.next);
    }
    if (!this.fight && this.t >= this.next.t) this._startWave(); // they come; whether anybody notices is another thing
    if (this.fight) this._tickWave(dt);
    if (this.state !== 'calm') { if ((this._defend -= dt) <= 0) { this._defend = 1.5; this._defence(); } }
    else if ((this._idle -= dt) <= 0) {
      this._idle = 0.4;
      for (const h of this.crew()) {
        if (h.job) continue;
        const foe = h.foe && w.zombies.get(h.foe);
        if (!alive(foe) || this.wallBetween(h, foe)) this._nextJob(h); // one outside the wall is no reason to stand still
        else if (dist(foe.x, foe.z, h.x, h.z) > 6) { const u = pickJob(this, h, { min: URGENT }); if (u) this.give(h, u.job); }
      }
      this._interrupt();
    }
    this.minds?.tick(dt);
    if ((this._hist -= dt) <= 0) {
      this._hist = 60;
      const t = this.stock.total();
      this.history.push({ t: Math.round(this.t), food: Math.round(foodPoints(t) / FOOD.food), wood: t.wood || 0, metal: t.metal || 0, water: this.barrels().reduce((n, b) => n + Math.floor((b.water || 0) / BARREL.CUP), 0), ammo: this._rounds() + (t.arrow || 0), crew: this.crew().length, wall: Math.round(this.plans.share() * 100) });
      if (this.history.length > 480) this.history = this.history.filter((_, i) => i % 2); // older than that, half as fine
    }
  }
  _animalDied(e) {
    const h = e.kind === 'animalDie' && !e.counted && this.world.humans.get(e.by);
    if (!h?.cargo) return;
    e.counted = true;
    this.tally(`shot:${e.type}`);
    this.log('hunt', `${h.name} shot a ${e.type} at ${placeName(this, e.x, e.z)}`, h);
  }
  _killer(e) { // the one aiming at it, near enough
    let best = null, bd = Infinity;
    for (const h of this.crew()) if (h.foe === e.id || h.target === e.id) { const d = dist(h.x, h.z, e.x, e.z); if (d < bd) { bd = d; best = h; } }
    return best;
  }
  // Blood and hunger do not wait until a job is finished.
  _interrupt() {
    for (const h of this.crew()) {
      if (!h.job || h.asleep || ['bandage', 'eat', 'drink', 'treat'].includes(h.job.do)) continue;
      const close = h.bleeding && [...this.world.zombies.values()].some((z) => alive(z) && dist(z.x, z.z, h.x, h.z) < 5 && !this.wallBetween(h, z)); // first the one biting
      if (h.bleeding && !close && h.job.label !== 'making a bandage in a hurry') { const r = makeJob(this, h, { do: 'bandage' }); if (r.job) { this.give(h, r.job); continue; } }
      if (h.job.out && this.expected() < Math.max(25, wayTime(this, h.x, h.z, 0, 0) + 10) && !this._foughtTonight()) this.drop(h); // time to go home
    }
  }

  // ---- saving ----

  snapshot() {
    const w = this.world;
    const person = (h) => ({ name: h.name, x: h.x, z: h.z, y: h.y, hp: h.hp, maxHp: h.maxHp, belt: h.belt, inventory: h.inventory, mags: h.mags, role: h.role, trait: h.trait, skill: h.skill, hunger: h.hunger, thirst: h.thirst, rest: h.rest, bleeding: h.bleeding, cargo: h.cargo, worn: h.worn, kills: h.kills, came: h.came, thought: h.thought, boss: h.boss, todo: h.todo, drill: h.drill || 0, flask: h.flask || 0, model: h.model || null,
      ...inner(h), trust: h.trust ?? null, refused: h.refused || 0, punished: h.punished || null, done: h.done || 0,
      sulk: h.sulk || null, roll: h.roll || null, grievance: h.grievance || null, lastWork: h.lastWork || null, house: h.house });
    return {
      v: 1, town: TOWN_V, founding: this.founding, defence: this.defence, obsolete: [...this.obsolete], politics: this.politics.save(), rules: this.rules.save(), offences: this.offences.save(), groups: this.groups || [], graves: this.graves, vigil: this.vigil && { names: this.vigil.names, on: null, spoken: false }, banished: this.banished || [], id: this.id, seed: this.seed, t: this.t, time: w.time, wave: this.wave, waves: this.waves, state: this.state, next: this.next, fight: this.fight, over: this.over,
      focus: this.focus, goal: this.goal, plan: this.plan, lost: [...this.lost], tallies: this.tallies, history: this.history, ids: this.ids, dead: this.dead || [], names: this.names || [], lastNewcomer: this.lastNewcomer || 0, jarWater: this.jarWater || 0, turned: this.turned || [], openings: [...this.openings], map: { houses: this.map.houses, drops: [...this.map.drops], unseen: [...this.map.unseen], places: [...this.map.places], animals: this.map.animals, grounds: this.map.grounds, lastAnimal: this.map.lastAnimal }, grim: 1, grimFrom: this.grimFrom || 0,
      homes: { ...this.homes.save(), lived: [...this.plans.lived] }, takeover: this.takeover.save(),
      ringDone: !!this.ringDone, dusk: this._dusk, morning: this._morning, rows: this.rows.slice(-300), seq: this.seq,
      people: this.crew().map(person),
      zombies: [...w.zombies.values()].filter(alive).map((z) => ({ x: z.x, z: z.z, hp: z.hp, maxHp: z.maxHp, type: z.type, pace: z.pace, jaws: z.jaws, hurt: z.hurt, relentless: z.relentless, wave: z.wave, zside: z.zside, buildingId: z.buildingId })),
      animals: saveAnimals(w),
      structures: [...w.structures.values()], destroyed: [...w.destroyed], voxHealth: [...w.voxHealth], ...(this.glazed ? { glass: saveGlass(w.vctx) } : {}), water: w.waterSnapshot(), trees: [...w.destroyedTrees], planted: w.planted, drops: [...w.droppedItems.values()],
      doors: [...w.doors.values()].map((d) => ({ id: d.id, open: d.open, hp: d.hp, broken: d.broken })),
      boxes: Object.values(w.buildings).flatMap((b) => b.containers.filter((c) => c.searched).map((c) => [c.id, w.containerItems.get(c.id) || []])),
    };
  }

  _restore(s) {
    const w = this.world;
    if (s.map) this.map = { houses: s.map.houses || {}, drops: new Set(s.map.drops), unseen: new Set(), places: new Set(s.map.places || []), animals: s.map.animals || {}, grounds: s.map.grounds || {}, lastAnimal: s.map.lastAnimal ?? s.t };
    this.openings = new Set(s.openings || []);
    Object.assign(this, { jarWater: s.jarWater || 0, turned: s.turned || [], id: s.id, t: s.t, wave: s.wave, waves: s.waves, state: s.state, next: s.next, fight: s.fight, over: s.over, focus: s.focus || [], goal: s.goal || '', plan: s.plan || '', lost: new Set(s.lost), tallies: s.tallies, history: s.history, ids: s.ids, dead: s.dead, names: s.names, lastNewcomer: s.lastNewcomer, grimFrom: s.grim ? s.grimFrom : s.wave > SIM.RUNNERS ? s.wave : 0, ringDone: s.ringDone, _dusk: s.dusk, _morning: s.morning, rows: s.rows, seq: s.seq });
    w.time = s.time;
    for (const x of s.structures) w.structures.set(x.id, x);
    for (const k of s.destroyed) w.destroyed.add(k);
    for (const [k, hp] of s.voxHealth) w.voxHealth.set(k, hp);
    if (s.glass) loadGlass(w.vctx, s.glass);
    // the houses that are theirs, before the plan and the beds are looked at
    this.homes.restore(s.homes); this.plans.lived = new Set(s.homes?.lived || []); this.takeover.restore(s.takeover);
    w.restoreWater(s.water);
    for (const id of s.trees) w.destroyedTrees.add(id);
    for (const t of s.planted) w.plantTree(t);
    for (const d of s.drops) w.droppedItems.set(d.id, d);
    for (const d of s.doors) { const x = w.doors.get(d.id); if (x) Object.assign(x, { open: d.open, hp: d.hp ?? DOOR.HP, broken: d.broken }); this._doors.set(d.id, d.broken); }
    const boxes = new Map(s.boxes);
    for (const b of Object.values(w.buildings)) for (const c of b.containers) if (boxes.has(c.id)) { c.searched = true; w.containerItems.set(c.id, boxes.get(c.id)); }
    for (const p of s.people) { const h = this.newPerson(p); Object.assign(h, p, { thirst: p.thirst ?? 80, job: null, next: null, asleep: null, belt: p.belt || newBelt(), memory: tidy(p.memory), convictions: p.convictions || [] }); this.feelings.join(h); this.panic.join(h); this.talks.join(h); }
    for (const z of s.zombies) { const m = spawnZombie(w, z.buildingId || null, z.x, z.z); Object.assign(m, z); w.groundEntity(m); if (m.wave && this.fight) this._order(m); }
    loadAnimals(w, s.animals); // a run from before them gets its animals here, once
    w.settleOnGround();
    this.politics.restore(s.politics);
    this.offences.restore(s.offences);
    this.rules.restore(s.rules);
    this.groups = s.groups || [];
    this.graves = s.graves || []; this.vigil = s.vigil || null;
    this.banished = s.banished || [];
    if (s.defence?.plan) { this.setPlan(s.defence.plan, s.defence.by, s.defence.how); Object.assign(this.defence, s.defence); }
    this.obsolete = new Set(s.obsolete || []);
    this.founding = s.founding || null;
    this._bedsRight();
    this._snapStanding();
    w.dirty = true;
  }
}

export { choices, CHEST_ROOM, sizeOfAll };
