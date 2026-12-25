// The one run there is, whether anybody watches or not: starting, stopping, saving,
// resuming after a restart, and what the page gets to see.

import { generateVillageWorld } from '../../shared/worldgen.js';
import { SIM, BUILD, dayOf, phaseOf, clockOf, isNight, SIDES, CHEST_ROOM, STRENGTHS, BURDENS, pastOf } from '../../shared/longsimDefs.js';
import { World } from '../World.js';
import { TOWN_V, LongSim, sizeOfAll } from './Sim.js';
import { Minds, MIND } from './minds.js';
import { IdeaBook, FX, shapeIdea, slugOf } from './ideas.js';
import { BUILD_RECIPES, CRAFT_RECIPES } from '../../shared/recipes.js';
import { BARREL } from '../../shared/yard.js';
import { install, uninstall } from '../../shared/inventions.js';
import { personaWords, PUNISH } from './politics.js';
import { describePlan } from './defence.js';
import { ruleReads, MAX_RULES, ROUNDS } from './rules.js';
import { pickMemories, tell } from './memories.js';
import { planStep } from './autopilot.js';
import * as files from './store.js';

const SAVE_EVERY = 20_000, LOG_EVERY = 2_000; // ms
export const SPEEDS = [1, 2, 4, 8, 16];
const TICK_BUDGET = 30; // ms a server tick may spend on the settlement: at 16x it falls behind instead of making the game lag
const empty = () => new World(1, { layout: generateVillageWorld(1), wanderers: false, migration: false, populate: false });

export class SimManager {
  // onWorld(world): the run was replaced, everybody watching needs the new village
  constructor({ readCfg, onWorld = () => {}, store = files }) {
    this.readCfg = readCfg; this.onWorld = onWorld; this.store = store;
    this.sim = null; this.world = empty();
    this.speed = 1; this.past = []; this.book = new IdeaBook(); this.pending = [];
    this._saved = Date.now(); this._logged = Date.now(); this._writing = null; this.ready = false;
  }

  async boot() {
    this.book = new IdeaBook(await this.store.readIdeas(), () => { this.bookDirty = true; });
    this.past = await this.store.readPast();
    this.llmOn = !!(await Promise.resolve().then(() => this.readCfg()).catch(() => null))?.enabled;
    let saved = await this.store.readRun();
    // a run from before the place was rebuilt cannot go on in them: it ends here
    if (saved?.v === 1 && saved.town !== TOWN_V) {
      if (!saved.over) {
        const why = 'the village was drawn anew (a house at a common, gardens, wild country round it): this run could not go on in it';
        this.past.push({ id: saved.id, seed: saved.seed, ended: Date.now(), why, days: +(saved.t / SIM.DAY).toFixed(1), day: dayOf(saved.t), waves: saved.wave, kills: saved.tallies?.kills || 0, crew: (saved.people || []).length, dead: (saved.dead || []).length });
        await this.store.writePast(this.past).catch(warn);
        await this.store.appendLog(saved.id, [{ i: (saved.seq || 0) + 1, t: saved.t, day: dayOf(saved.t), clock: '', kind: 'end', text: `The run is over: ${why}.` }]).catch(warn);
        console.log(`[longsim] ${saved.id} ended: ${why}`);
      }
      await this.store.writeRun(null).catch(warn);
      saved = null;
    }
    if (saved?.v === 1) {
      try {
        this._take(new LongSim({ saved, book: this.book, onLog: (r) => this.pending.push(r) }));
        this.speed = SPEEDS.includes(saved.speed) ? saved.speed : 1;
        if (!this.sim.over) { this.sim.log('run', 'The server was restarted. The run goes on.'); console.log(`[longsim] resumed ${saved.id} on day ${dayOf(saved.t)}`); }
      } catch (e) { console.warn('[longsim] could not resume the saved run:', e); }
    }
    install(this.book.everywhere()); // what was applied to every mode
    this.ready = true;
    return this;
  }

  _take(sim) {
    this.sim = sim; this.world = sim.world;
    // whether the models are on: a new run is founded by them then (Minds.found), else by character
    sim.minds = new Minds(sim, { readCfg: async () => { const c = await this.readCfg(); this.llmOn = !!c?.enabled; return c; } });
    if (sim.founding) sim.minds.found().catch((e) => { console.warn('[longsim] founding:', e); if (sim.founding) sim.politics.found(); });
  }
  get running() { return !!this.sim && !this.sim.over; }

  // ---- the buttons ----

  start(seed) {
    if (!this.ready || this.running) return 'a run is going on already';
    this.book.forNewRun();
    install(this.book.everywhere());
    this.pending = [];
    this._take(new LongSim({ ...(Number.isInteger(seed) ? { seed } : {}), book: this.book, onLog: (r) => this.pending.push(r), founding: this.llmOn ? 'models' : null }));
    this.speed = 1;
    console.log(`[longsim] started ${this.sim.id}`);
    this.onWorld(this.world);
    this._flush(); this.save();
    this.store.tidyLogs?.();
    return null;
  }
  stop() {
    if (!this.running) return 'nothing is running';
    this.sim.end('stopped by the watcher');
    this._ended();
    return null;
  }
  setSpeed(v) { if (SPEEDS.includes(v)) this.speed = v; }
  // The last model calls made for one of them: prompt, answer, what came of it.
  mindOf(id) {
    const h = this.sim?.world.humans.get(id);
    return { id, name: h?.name || '', model: h?.model || null, offline: !this.sim?.minds || this.sim.minds.offline, calls: this.sim?.minds?.talkOf(id) || [] };
  }

  // approve: in from the next run. revert: out of the game, here and now. reject: noted only.
  async idea(id, action) {
    const e = this.book.find(id);
    if (!e) return 'no such idea';
    if (action === 'global') { // a note for the next run, or taken back
      if (e.global === 'on') { uninstall(e.def?.id); delete e.global; }
      else if (e.global === 'noted') delete e.global;
      else { await this._define(e); e.global = 'noted'; }
      e.changed = Date.now();
    } else if (action === 'revert' && ['built-in', 'approved'].includes(e.status)) {
      e.banned = true; // remembered for every later run (IdeaBook.banned)
      this.book.set(id, e.verdict === 'fits' ? 'reverted' : 'rejected');
      if (e.def && this.running) this.sim.revoke(e.def.slug);
      this.sim?.log?.('idea', `"${e.name}" was taken back by the watcher: nothing like it will be made again`);
    } else if (action === 'approve' && ['rejected', 'reverted'].includes(e.status)) {
      await this._define(e);
      delete e.banned;
      this.book.set(id, 'approved');
      this.sim?.log?.('idea', `"${e.name}" was approved by the watcher and will be in the next run`);
    } else return 'not possible';
    this._saveBook();
    return null;
  }

  // The judge saw nothing the game could do: ask for the closest thing.
  async _define(e) {
    if (e.def) return;
    const wish = { name: e.name, materials: [], ...e.wish, purpose: `${e.wish?.purpose || ''} (it was approved: find the closest version that can exist)` };
    const o = this.sim?.minds && !this.sim.over ? await this.sim.minds.judge(wish).catch(() => null) : null;
    e.def = shapeIdea(o, e.name) || shapeIdea({ name: e.name, effect: 'comfort', amount: 15, look: 'crate', cost: { wood: 6, nails: 4 }, description: e.wish?.purpose });
  }

  // ---- time ----

  step(dt) {
    if (this.running) {
      const t0 = performance.now();
      for (let i = 0; i < this.speed && !this.sim.over && (i < 1 || performance.now() - t0 < TICK_BUDGET); i++) this.sim.step(dt);
      if (this.sim.over) this._ended();
    }
    const now = Date.now();
    if (now - this._logged > LOG_EVERY) { this._logged = now; this._flush(); if (this.bookDirty) this._saveBook(); }
    if (this.running && now - this._saved > SAVE_EVERY) this.save();
  }

  _ended() {
    const s = this.sim;
    this.past.push({ id: s.id, seed: s.seed, ended: Date.now(), why: s.over.why, days: +(s.t / SIM.DAY).toFixed(1), day: dayOf(s.t), waves: s.wave, kills: s.tallies.kills || 0, crew: s.crew().length, dead: (s.dead || []).length });
    this.store.writePast(this.past).catch(warn);
    this._flush(); this.save();
    console.log(`[longsim] ${s.id} over: ${s.over.why}, day ${dayOf(s.t)}, ${s.wave} attacks`);
  }

  _flush() {
    if (!this.sim || !this.pending.length) return;
    this.store.appendLog(this.sim.id, this.pending.splice(0)).catch(warn);
  }
  _saveBook() { this.bookDirty = false; return this.store.writeIdeas(this.book.list).catch(warn); }
  // One write at a time, and never an older state over a newer one.
  save() {
    this._saved = Date.now();
    if (!this.sim || this._writing) return this._writing;
    this._writing = this.store.writeRun({ ...this.sim.snapshot(), speed: this.speed }).catch(warn).finally(() => { this._writing = null; });
    return this._writing;
  }
  async shutdown() { this._flush(); await this._writing; await this.save(); await this._saveBook(); }

  // ---- what the page sees ----

  live() {
    const s = this.sim;
    if (!s) return { run: null };
    const r = (n) => Math.round(n * 10) / 10, t = s.stock.total();
    return {
      run: {
        id: s.id, over: s.over, speed: this.speed, t: Math.round(s.t), day: dayOf(s.t), clock: clockOf(s.t), phase: +phaseOf(s.t).toFixed(4), night: isNight(s.t), state: s.fight && s.state === 'calm' ? 'unseen' : s.state, wave: s.wave,
        next: Math.max(0, Math.round(s.next.t - s.t)), left: s.fight ? s.fight.left + [...s.world.zombies.values()].filter((z) => z.relentless && z.hp > 0).length : 0, sides: s.fight?.sides || null,
        goal: s.goal, plan: s.plan, focus: s.focus, kills: s.tallies.kills || 0, shot: { deer: s.tallies['shot:deer'] || 0, rabbit: s.tallies['shot:rabbit'] || 0 }, calls: s.minds?.perHour || 0, cap: MIND.PER_HOUR, offline: !!s.minds?.offline, thinking: !!s.minds?.busy, warlord: s.waves.at(-1)?.text || '',
        leader: s.boss()?.name || null, election: s.politics.nextElection === null ? null : { in: Math.max(0, Math.round(s.politics.nextElection - s.t)) }, step: planStep(s).step, takeover: s.takeover.words(),
      },
      people: s.crew().map((h) => ({
        id: h.id, name: h.name, house: s.plans.lived.size ? `the ${s.homes.nth(h.house)} house` : null, role: h.role, trait: h.trait, boss: h.boss, hp: Math.round(h.hp), maxHp: h.maxHp, hunger: Math.round(h.hunger), thirst: Math.round(h.thirst), rest: Math.round(h.rest), mood: Math.round(h.mood ?? 50), weighs: s.feelings.weighs(h), bleeding: h.bleeding, asleep: !!h.asleep, kills: h.kills,
        doing: h.mind === 'panic' ? 'running away' : s.state !== 'calm' && h.order?.type === 'post' ? (h.order.post === 'shelter' ? 'sheltering' : `defending the ${h.order.post} side`) : h.job?.label || (h.mind === 'fight' ? 'fighting' : 'looking around'), why: h.job?.why || '', by: h.job?.by || '',
        todo: h.todo.map((j) => `${j.do} ${j.what || ''} ${j.where || ''}`.replace(/\s+/g, ' ').trim()), thought: h.thought, gun: s.gunOf(h), rounds: s.gunOf(h) ? (h.belt || []).reduce((n, b) => n + (b && (b.id === 'bullet' || b.id === 'arrow') ? b.qty : 0), 0) : 0,
        load: r(sizeOfAll(h.cargo)), carry: s.carryOf(h), days: r((s.t - h.came) / SIM.DAY), model: h.model || '', flask: h.flask || 0, worn: Object.keys(h.worn || {}).map((id) => s.nameOf(id)), at: h.order ? [r(h.order.x), r(h.order.z)] : null,
        trust: h.trust == null ? null : Math.round(h.trust), sulk: h.sulk && s.t < h.sulk.until ? h.sulk.cause : null, character: h.persona ? personaWords(h.persona) : '', punished: h.punished ? PUNISH[h.punished.how].text : null, refused: h.refused || 0, memory: pickMemories(h, { day: dayOf(s.t), n: 4 }).map(tell), group: s.politics.groupOf(h)?.cause || null,
      })),
      stock: t, water: s.barrels().map((b) => Math.floor((b.water || 0) / BARREL.CUP)), jars: s.jarRoom() ? [Math.floor(s.jarWater || 0), s.jarRoom()] : null,
    };
  }
  slow() {
    const s = this.sim, out = { base: this.book.list.filter((e) => e.base).map((e) => e.name), ideas: this.book.list.filter((e) => !IdeaBook.stale(e)).slice(-120).reverse().map((e) => ({ ...e, does: e.def ? FX[e.def.effect].what : '', inGame: e.def ? FX[e.def.effect].game : '', everywhere: kept(e) })), past: this.past.slice(-10).reverse() };
    if (!s) return out;
    const names = Object.fromEntries([...new Set([...Object.keys(s.stock.total()), ...s.ideas.keys()])].map((id) => [id, s.nameOf(id)]));
    return {
      ...out, names, dead: (s.dead || []).map(({ bonds, ...d }) => d), history: s.history, waves: s.waves.slice(-12).reverse(), tallies: Object.fromEntries(Object.entries(s.tallies).filter(([k]) => !k.startsWith('failed:'))),
      chests: s.stock.chests().map((c) => ({ id: c.id, name: c.name || 'Chest', label: c.label || '', fill: Math.round((100 * sizeOfAll(c.items)) / (c.room || CHEST_ROOM)), items: c.items, x: c.x, z: c.z })),
      sides: SIDES.map((x) => { const d = s.plans.side(x); return { side: x, walled: d.walled, share: Math.round(d.share * 100), hp: Math.round(d.hp * 100), traps: d.traps, outer: s.plans.outer.some((q) => q.side === x) ? Math.round(d.outer * 100) : null }; }),
      built: Object.fromEntries([...Object.keys(BUILD), ...s.ideas.keys()].map((k) => [s.ideas.get(k)?.name || BUILD[k].name, s.countOf(k)]).filter((e) => e[1])),
      defence: s.defence && { by: s.defence.by, how: s.defence.how, day: s.defence.day, why: s.defence.plan.why, text: describePlan(s.defence.plan), corners: s.defence.plan.wall.corners, edges: s.plans.g.edges.map((e) => ({ a: e.a, b: e.b, walled: e.walled })), gates: s.defence.plan.wall.gates, outer: s.plans.g.outerPoly, order: s.defence.plan.order.map((o) => `${o.step}${o.side ? ` ${o.side}` : ''}`) },
      politics: { leader: s.boss()?.name || null, since: s.boss() ? dayOf(s.politics.leaderSince) : null, history: s.politics.history.slice(-8), banished: s.banished || [] },
      groups: (s.groups || []).map((g) => ({ members: g.members, cause: g.cause, speaker: g.speaker, demand: g.demand || null, day: dayOf(g.since) })),
      rules: (() => { const R = s.rules, t = R.talk; return {
        max: MAX_RULES, rounds: ROUNDS,
        list: R.list.map((r, i) => ({ n: i + 1, text: r.text, reads: ruleReads(r), by: r.by, day: r.day, rounds: r.rounds })),
        talk: t && { by: t.by, text: t.text, round: t.round, replace: t.replace, drop: t.drop, history: t.history.map((h) => ({ round: h.round, text: h.text, answers: h.answers.map((x) => ({ who: x.who, agree: x.agree, text: x.text })) })) },
        done: R.done.slice(-8).reverse().map((r) => ({ text: r.text, how: r.how, day: r.day, ended: r.ended })), failed: R.failed.slice(-5).reverse().map((f) => ({ text: f.text, day: dayOf(f.t) })),
      }; })(),
      relations: relationsOf(s),
      // `ours`: which of their houses it is, once there is more than one
      houses: Object.values(s.world.buildings).filter((b) => b.number || s.homes.taken.length).map((b) => ({ n: b.number, ours: s.homes.taken.length && s.homes.ids().includes(b.id) ? `${s.homes.nth(b.id)} house` : null, family: s.homes.family(b.id), name: b.name, kind: b.kind, left: b.containers.filter((c) => !c.searched).length, all: b.containers.length, x: b.pos.x, z: b.pos.z, top: b.baseY + b.height })),
    };
  }
  rows(after = 0) { return this.sim ? this.sim.rows.filter((r) => r.i > after) : []; }
}
const GOOD = ['saved', 'helped', 'promiseKept', 'forgiven'], BAD = ['ran', 'leftAlone', 'stolen', 'promiseBroken', 'punished', 'reported', 'denied', 'refused'];
// Who they are to each other, for the Relations tab: the living, and the dead of the last three days.
function relationsOf(s) {
  const day = dayOf(s.t), round = (b) => Object.fromEntries(Object.entries(b || {}).map(([n, v]) => [n, +v.toFixed(2)]).filter(([, v]) => v));
  const who = (name) => { const p = pastOf(name); return { past: p.past, strength: STRENGTHS[p.strength].text, burden: BURDENS[p.burden].text }; };
  // the heaviest thing they remember about somebody that goes with what they feel
  const why = (h, n, like) => (h.memory || []).filter((m) => m.about.includes(n) && (like ? !BAD.includes(m.kind) : !GOOD.includes(m.kind))).sort((a, b) => b.w - a.w)[0]?.text || '';
  return { people: [
    ...s.crew().map((h) => ({ name: h.name, dead: null, boss: !!h.boss, ...who(h.name), mood: Math.round((h.mood ?? 50) / 5) * 5, feels: s.feelings.words(h), weighs: s.feelings.weighs(h), convictions: (h.convictions || []).map((c) => c.text), memories: pickMemories(h, { day, n: 8 }).map(tell),
      bonds: round(h.bonds), trust: h.trust == null ? null : Math.round(h.trust / 5) * 5, owes: (h.owes || []).map((p) => ({ to: p.to, kind: p.kind })),
      close: Object.entries(h.bonds || {}).filter(([, v]) => Math.abs(v) >= 0.15).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 5).map(([name, v]) => ({ name, like: v > 0, why: why(h, name, v > 0) })) })),
    ...(s.dead || []).filter((d) => d.bonds && s.t - d.t <= SIM.DAY * 3).map((d) => ({ name: d.name, dead: d.day, how: d.how, boss: false, ...who(d.name), mood: null, feels: '', weighs: '', convictions: [], memories: [], bonds: round(d.bonds), trust: null, owes: [], close: [] })),
  ] };
}
// Ideas that were taken over into the normal game as well (shared/recipes.js).
const LABELS = new Set([...Object.values(BUILD_RECIPES), ...Object.values(CRAFT_RECIPES)].map((r) => slugOf(r.label)));
const kept = (e) => LABELS.has(slugOf(e.def?.name || e.name));
const warn = (e) => console.warn('[longsim] saving failed:', e?.message || e);
