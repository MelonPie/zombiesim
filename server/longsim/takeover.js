// Taking over a house next door, from the vote that was won (politics.js proposeHouse) to moving in.
//
//   search   its cupboards are opened, a day at most
//   plan     a defence plan round all the houses is drawn and voted on; outvoted, again at the next dusk
//   wall     it is built. The old wall stands until the new one closes: no piece of it is torn down,
//            and none of its gates replaced, whatever is short
//   door     what is left of the old wall between the houses comes down, a back door is knocked
//   furnish  a bed and a chest are put in: now it is lived in (Plans.lived)
//
// Nothing here is ever undone. If people die or the wood runs out it stays as it is and goes on later.

import { SIM, dayOf, phaseOf } from '../../shared/longsimDefs.js';
import { planOf } from './politics.js';

export class Takeover {
  constructor(sim) { this.sim = sim; this.stop(); }
  get on() { return !!this.stage; }
  // `by`: the name of whoever proposed it
  begin(id, by) { Object.assign(this, { id, stage: 'search', by, t: this.sim.t, tries: 0, asked: null }); }
  stop() { Object.assign(this, { id: null, stage: null, by: null, t: 0, tries: 0, asked: null }); }
  save() { const { id, stage, by, t, tries, asked } = this; return { id, stage, by, t, tries, asked }; }
  restore(o) { if (o?.stage) Object.assign(this, o); }

  get house() { return this.sim.homes.building(this.id); }
  // The house every plan drawn now has to hold as well, before it is theirs.
  get extra() { return this.stage === 'plan' ? this.id : null; }
  // Nobody draws another plan meanwhile, unless it has been stuck for days: then one round all the houses.
  get plansWait() { return this.on && (this.stage === 'search' || this.stage === 'plan' || this.sim.t - this.t < SIM.DAY * 4); }
  // Does the old wall have to stay? (autopilot.js, jobs.js, Plans.openSlots)
  get keepsOld() { return this.stage === 'plan' || this.stage === 'wall'; }
  // May a thing be done in that house already?
  shut(id) { return this.sim.homes.ids().includes(id) && id !== 'ls-home' && !this.sim.plans.lived.has(id); }

  // How far it is, in words: for the page and for the models. Null when nothing is on.
  words() {
    if (!this.on) return null;
    const how = { search: 'searching it', plan: 'agreeing on a wall round both', wall: `building the wall round both (${Math.round(this.sim.plans.share() * 100)}%), the old one stands until it is closed`, door: 'taking down what is left of the old wall between them and knocking a back door', furnish: 'furnishing it' }[this.stage];
    return `taking over ${this.house.name} next door: ${how}`;
  }

  _next(stage) { this.stage = stage; this.t = this.sim.t; }

  // Once a second.
  tick() {
    if (!this.on || this.sim.over) return;
    const sim = this.sim, P = sim.plans, b = this.house;
    if (this.stage === 'search' && (b.containers.every((c) => c.searched) || sim.t - this.t > SIM.DAY)) this._next('plan');
    if (this.stage === 'plan') { if (sim.homes.taken.includes(this.id)) this._next('wall'); else this._ask(); }
    if (this.stage === 'wall' && this._closed()) {
      sim.log('milestone', `The new wall is closed: ${b.name} lies behind it.`);
      this._next('door');
    }
    if (this.stage === 'door' && P.homes.backDoor(this.id).cells.every((c) => sim.world.destroyed.has(c)) && this.joined()) { sim.moveInto(this.id); this.settle(); this._next('furnish'); }
    if (this.stage === 'furnish' && this.stands('bed') && (this.stands('chest') || !P.place('chest', null, sim, { house: this.id }))) {
      sim.log('milestone', `They live in ${sim.homes.taken.length > 1 ? 'three' : 'two'} houses now.`);
      this.stop();
    }
  }
  // The wall round all houses, whatever is left of an older one inside it. A plan with open sides
  // is as good as it gets once its pieces stand.
  _closed() {
    const P = this.sim.plans;
    if (!P.g.edges.every((e) => e.walled)) return P.share() >= 0.97;
    return P.gates.some((g) => P.at(g.slot)) && P.closedRound([[0, 0], [this.house.pos.x, this.house.pos.z]]);
  }
  // Nothing of the old wall is between the houses any more.
  joined() { const P = this.sim.plans, E = P.enclosed(); return E ? E.inside(this.house.pos.x, this.house.pos.z) : !P.wallCut(0, 0, this.house.pos.x, this.house.pos.z); }
  // Which piece of the old wall first: those between the houses.
  far(s) { const { x, z } = this.house.pos; return s.id.startsWith('ring:') ? Math.hypot(s.x - x, s.z - z) : 500; }
  // Who moves in, settled once: friends together, those who cannot stand each other apart. The two who
  // like each other most, then whoever belongs to them more than to those who stay. The leader stays.
  settle() {
    const sim = this.sim, like = (a, b) => sim.politics.likes(a, b) + sim.politics.likes(b, a), all = sim.crew().filter((h) => !h.boss), first = all.filter((h) => h.house === 'ls-home'), left = first.length > 1 ? first : all, go = [];
    const n = Math.min(this.movers(), left.length), take = (h) => { go.push(h); left.splice(left.indexOf(h), 1); };
    let best = null;
    for (const a of left) for (const b of left) if (a !== b && (!best || like(a, b) > like(...best))) best = [a, b];
    for (const h of best || left.slice(0, 1)) take(h);
    while (go.length < n) { const pull = (h) => go.reduce((m, o) => m + like(h, o), 0) - left.reduce((m, o) => m + (o === h ? 0 : like(h, o)), 0); take(left.reduce((a, b) => (pull(b) > pull(a) ? b : a))); }
    for (const h of go) h.house = this.id;
    const names = go.map((h) => h.name);
    if (names.length) sim.log('life', `${names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)} move` : `${names[0]} moves`} into the house next door.`);
  }
  // Where somebody new lives: in the house with the most free beds, the first one when there is none.
  roomFor() {
    const sim = this.sim, P = sim.plans, crew = sim.crew(), free = (id) => { let n = 0; for (const s of sim.world.structures.values()) if (s.type === 'bed' && this.houseOf(s) === id) n++; return n - crew.filter((h) => h.house === id).length; };
    return P.livedIds().map((id) => [id, free(id)]).reduce((a, b) => (b[1] > Math.max(0, a[1]) ? b : a))[0];
  }
  // Which house a bed belongs to: those in the added rooms and in the yard to the first.
  houseOf(s) { return this.sim.plans.houseAt(s.x, s.z) || 'ls-home'; }
  // How many should move in: as many as there will be beds, at least two, at most half of them.
  movers() { return Math.max(2, Math.min(this.sim.homes.bedRoom(this.id), Math.floor(this.sim.crew().length / 2))); }
  // Does an old wall still stand whole between the houses? Once a second is enough (it is asked at every step somebody takes).
  between() {
    if (this.stage !== 'wall' && this.stage !== 'door') return false;
    if (this._at !== Math.floor(this.sim.t)) { this._at = Math.floor(this.sim.t); const E = this.sim.plans.enclosed(); this._between = !!E && !E.inside(this.house.pos.x, this.house.pos.z); }
    return this._between && !!this.sim.plans.enclosed();
  }
  // How many of a kind stand in that house, those the settlers built.
  stands(type) { let n = 0; for (const s of this.sim.world.structures.values()) if (s.type === type && !s.town && this.sim.plans.houseAt(s.x, s.z) === this.id) n++; return n; }

  // Who draws the plan: the leader, else whoever proposed the house. When they were outvoted twice, one after the other of the rest.
  _drawer() {
    const sim = this.sim, crew = sim.crew(), first = sim.boss() || sim.byName(this.by), rest = crew.filter((h) => h !== first).sort((a, b) => b.persona.ambition - a.persona.ambition);
    const list = first ? [first, first, ...rest] : rest;
    return list[this.tries % list.length];
  }
  // Once now and once every dusk, until a plan is voted for.
  _ask() {
    const sim = this.sim, day = dayOf(sim.t), dusk = phaseOf(sim.t) > SIM.DUSK;
    if (sim.state !== 'calm' || (this.asked !== null && !(dusk && this.asked !== day)) || !sim.crew().length) return;
    this.asked = dusk || this.asked === null ? day : this.asked;
    const by = this._drawer(), why = `we take over ${this.house.name} next door: the wall has to run round both houses. The wall you have, led round that house as well, costs least; the old one stays until the new one is closed`;
    this.tries++;
    if (by.boss && sim.minds && !sim.minds.offline && sim.minds.spare()) { sim.minds.designDefence(why).catch(() => {}); return; }
    const plan = planOf(by, sim, true);
    if (plan) { sim.politics.propose(plan, by, why); return; }
    sim.log('politics', `No wall fits round ${this.house.name}. They leave it.`, by);
    sim.politics.houseNo[this.id] = sim.t; this.stop();
  }
}
