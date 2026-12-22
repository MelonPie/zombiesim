// Who leads, and how far the others follow. Nobody leads at first: they agree on a defence
// plan among themselves (each proposes one from their own character, everybody votes), and
// after a few days, when they know each other, they elect a leader. From then on each of them
// has a trust in the leader. Low trust and they do not always do what they are told (never
// what keeps somebody alive: blood, food, water, the fight). The leader may punish who refuses
// again and again, from a fixed list; punishing too hard costs the trust of the others. When
// most have lost it, they elect again. A new plan of the leader is voted on.
//
// The characters decide, not the code: `persona` (loyalty, boldness, strictness, ambition),
// what each remembers (`memory`) and what they think of each other (`bonds`). The models are
// told all of it in words (minds.js); without a model these numbers decide by themselves.

import { SIM, SIDES, dayOf, phaseOf } from '../../shared/longsimDefs.js';
import { HOME } from '../../shared/homeplan.js';
import { checkPlan, describePlan, CORE, MAX_WALL } from './defence.js';

export const POLITICS = {
  ELECT_DAY: 2, // the first election, at dusk of this day
  CALM: SIM.DAY, // s after an election before there can be another
  OBEY: 40, // below this trust an order may be refused
  RECALL: 30, // most of them below this: a new election
  REPLAN: SIM.DAY * 1.5, // s between two plans of a leader
  HONEYMOON: SIM.DAY * 0.5, // s after an election in which nobody refuses
  ROLL: SIM.DAY / 12, // s (two game hours) for which one decision to obey or not holds
  TRUST_FLOOR: 45, // nobody starts below this with a new leader: losing a vote is not yet being against
};
// What a leader can do to whoever refuses. Severity 1-5; nothing of it kills.
export const PUNISH = {
  warning: { severity: 1, text: 'a warning' },
  watch: { severity: 2, text: 'extra night watch' },
  rations: { severity: 3, text: 'half rations for a day' },
  disarm: { severity: 4, text: 'no weapon for a day' },
  banish: { severity: 5, text: 'banishment from the settlement' },
};

// The characters of the people who can turn up (shared/longsimDefs.js PEOPLE), 0..1.
const CHARACTER = {
  Greta: [0.7, 0.4, 0.85, 0.7], Otto: [0.5, 0.45, 0.6, 0.4], Ilse: [0.8, 0.3, 0.2, 0.2], Klaus: [0.75, 0.35, 0.3, 0.25],
  Dieter: [0.35, 0.8, 0.25, 0.5], Anna: [0.55, 0.55, 0.4, 0.6], Emil: [0.6, 0.85, 0.3, 0.55], Frieda: [0.65, 0.2, 0.55, 0.3],
  Jonas: [0.7, 0.7, 0.8, 0.45], Marta: [0.6, 0.4, 0.5, 0.35], Paul: [0.55, 0.5, 0.35, 0.3], Lena: [0.5, 0.75, 0.3, 0.5],
  Hugo: [0.7, 0.5, 0.45, 0.2], Clara: [0.25, 0.65, 0.5, 0.6], Rolf: [0.6, 0.55, 0.6, 0.4], Edda: [0.55, 0.35, 0.7, 0.45],
};
const hash = (s) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0) / 4294967296; };
export function personaOf(name) {
  const c = CHARACTER[name] || [0.3, 0.3, 0.3, 0.3].map((v, i) => v + hash(`${name}${i}`) * 0.5);
  const [loyalty, boldness, strictness, ambition] = c.map((v, i) => Math.max(0, Math.min(1, v + (hash(`${name}:${i}`) - 0.5) * 0.1)));
  return { loyalty, boldness, strictness, ambition };
}
export function personaWords(p) {
  return [p.loyalty > 0.65 ? 'loyal to whoever leads' : p.loyalty < 0.4 ? 'goes your own way and does not like being told' : 'loyal as long as it makes sense',
    p.boldness > 0.65 ? 'bold' : p.boldness < 0.4 ? 'careful' : 'neither reckless nor timid',
    p.strictness > 0.65 ? 'strict, rules are rules' : p.strictness < 0.35 ? 'lenient' : 'fair',
    p.ambition > 0.65 ? 'you would like to lead' : p.ambition < 0.35 ? 'you do not want to lead' : 'you would lead if asked'].join('; ');
}
export const trustWords = (t) => (t >= 75 ? 'trust completely' : t >= 55 ? 'trust' : t >= OBEYW ? 'are not sure about' : t >= 20 ? 'hardly trust' : 'do not trust at all');
const OBEYW = 40;

// What they live through together, and how much it changes what one thinks of the other
// (a's liking of b; `both` changes b's of a as well).
export const RELATE = { work: [0.02, true], helped: [0.25, false], fire: [0.03, true], sameVote: [0.03, true], otherVote: [-0.03, true], solidarity: [0.08, true], punished: [-0.3, false], harmed: [-0.12, false] };

export class Politics {
  constructor(sim) { this.sim = sim; this.leaderSince = 0; this.nextElection = null; this.lastPlan = -Infinity; this.electing = false; this.history = []; }

  // ---- what they are and what they remember ----
  join(h) { h.persona ||= personaOf(h.name); h.memory ||= []; h.bonds ||= {}; h.refused ||= 0; if (this.leader() && h !== this.leader() && h.trust == null) h.trust = 45 + h.persona.loyalty * 15; }
  remember(h, text) { if (!h?.memory) return; h.memory.push({ day: dayOf(this.sim.t), text }); if (h.memory.length > 8) h.memory.shift(); }
  bond(h, name, d) { if (!h?.bonds || !name || name === h.name) return; h.bonds[name] = Math.max(-1, Math.min(1, (h.bonds[name] || 0) + d)); }
  relate(a, b, event) { const [d, both] = RELATE[event] || [0, false]; this.bond(a, b?.name, d); if (both) this.bond(b, a?.name, d); }
  likes(a, b) { return a?.bonds?.[b?.name] || 0; }
  // b was bandaged or treated by a
  helped(a, b) { if (a !== b) { this.relate(b, a, 'helped'); this.remember(b, `${a.name} took care of your wounds`); } }
  // h finished work on `what`; whoever finished the same in the last minute worked with them
  workedOn(h, what) {
    const t = this.sim.t;
    for (const o of this.sim.crew()) if (o !== h && o.lastWork?.what === what && t - o.lastWork.t < 60) this.relate(h, o, 'work');
    h.lastWork = { what, t };
  }
  leader() { return this.sim.crew().find((h) => h.boss) || null; }
  others() { const b = this.leader(); return this.sim.crew().filter((h) => h !== b); }
  trust(h, d, why = '') { if (h.trust == null || h.boss) return; h.trust = Math.max(0, Math.min(100, h.trust + d)); if (why && Math.abs(d) >= 6) this.remember(h, why); }
  mean() { const o = this.others().filter((h) => h.trust != null); return o.length ? o.reduce((n, h) => n + h.trust, 0) / o.length : null; }

  // ---- the beginning: a plan of their own, no leader yet ----
  found() {
    const sim = this.sim, crew = sim.crew();
    for (const h of crew) this.join(h);
    const offers = crew.map((h) => ({ by: h, plan: planOf(h, sim) })).filter((o) => o.plan);
    const votes = new Map();
    for (const v of crew) { const best = offers.slice().sort((a, b) => fit(v, b.plan) - fit(v, a.plan))[0]; votes.set(best, (votes.get(best) || 0) + 1); this.bond(v, best.by.name, 0.05); }
    const won = [...votes].sort((a, b) => b[1] - a[1])[0][0];
    sim.setPlan(won.plan, won.by.name, 'agreed');
    sim.log('politics', `Nobody leads yet. Each said how they would defend the place, and they went with ${won.by.name}'s plan (${votes.get(won)} of ${crew.length}): ${describePlan(won.plan)}`, won.by);
    this.nextElection = dueAt(sim, POLITICS.ELECT_DAY);
  }

  // ---- every second: trust drifts back towards what their character makes of a leader ----
  tick(dt) {
    for (const h of this.others()) if (h.trust != null) h.trust += (48 + h.persona.loyalty * 14 - h.trust) * dt * 0.00012;
    for (const h of this.sim.crew()) if (h.punished && this.sim.t > h.punished.until) { this.remember(h, `the punishment (${PUNISH[h.punished.how].text}) is over`); h.punished = null; }
  }

  // ---- at dusk: an election when one is due or when most have lost their trust ----
  council() {
    const sim = this.sim, b = this.leader();
    const awake = sim.crew().filter((h) => !h.asleep); // the evening by the fire
    for (let i = 0; i < awake.length; i++) for (let j = i + 1; j < awake.length; j++) this.relate(awake[i], awake[j], 'fire');
    if (this.electing) return;
    if (!b && this.nextElection !== null && sim.t >= this.nextElection) { this.elect('they know each other now'); return; }
    if (!b && this.nextElection === null) this.nextElection = sim.t + SIM.DAY * 0.5; // the leader died
    // in a crisis they hold together first: not during an attack, not the night after deaths
    const crisis = sim.fight || (this.lastDeaths !== undefined && sim.t - this.lastDeaths < SIM.DAY * 0.5);
    const low = this.others().filter((h) => h.trust != null && h.trust < POLITICS.RECALL);
    if (b && !crisis && sim.t - this.leaderSince > POLITICS.CALM && low.length > this.others().length / 2) {
      sim.log('politics', `${low.map((h) => h.name).join(', ')} have lost their trust in ${b.name}. They vote again.`, low[0]);
      this.elect(`most of them do not trust ${b.name} any more`);
    }
  }

  elect(why) {
    const sim = this.sim, crew = sim.crew();
    if (crew.length < 2) { if (crew[0] && !crew[0].boss) this.crown(crew[0], new Map([[crew[0], [{ who: crew[0], why: 'nobody else is left' }]]])); return; }
    this.electing = true;
    const done = (ballots) => {
      this.electing = false;
      if (sim.over) return;
      const count = new Map();
      for (const v of ballots) { const c = sim.crew().find((h) => h.name === v.vote) || null; if (!c) continue; count.set(c, [...(count.get(c) || []), v]); }
      if (!count.size) { this.nextElection = sim.t + SIM.DAY * 0.3; return; }
      this.crown([...count].sort((a, b) => b[1].length - a[1].length || b[0].kills - a[0].kills)[0][0], count);
    };
    sim.log('politics', `Election: ${why}. Everybody votes for whom they want to follow.`);
    if (sim.minds && !sim.minds.offline) sim.minds.elect(crew).then((ballots) => done(ballots.map((b, i) => b || this.instinctVote(crew[i])))).catch(() => done(crew.map((v) => this.instinctVote(v))));
    else done(crew.map((v) => this.instinctVote(v)));
  }
  // Whom one would follow, without a model: what they did, whether one likes them, whether they
  // are like oneself; the ambitious vote for themselves.
  instinctVote(v) {
    const score = (c) => (c === v ? (v.persona.ambition > 0.7 ? 0.5 : -1) : 0) + Math.min(1, c.kills / 30) * 0.3 + Math.min(1, (c.done || 0) / 80) * 0.25 + (v.bonds[c.name] || 0) * 0.6
      + (1 - Math.abs(c.persona.boldness - v.persona.boldness)) * 0.25 + c.persona.ambition * 0.15 + hash(`${v.name}${c.name}${dayOf(this.sim.t)}`) * 0.2;
    const c = this.sim.crew().slice().sort((a, b) => score(b) - score(a))[0];
    return { voter: v.name, vote: c.name, why: c === v ? 'I know best what we need' : (v.bonds[c.name] || 0) > 0.2 ? `${c.name} has been good to me` : `${c.name} gets things done` };
  }
  crown(h, count) {
    const sim = this.sim, old = this.leader();
    for (const o of sim.crew()) o.boss = false;
    h.boss = true; this.leaderSince = sim.t; this.nextElection = null; h.trust = null;
    const voted = new Set((count.get(h) || []).map((v) => v.voter));
    for (const o of sim.crew()) {
      if (o === h) continue;
      o.refused = 0;
      o.trust = Math.max(POLITICS.TRUST_FLOOR, Math.min(90, 42 + o.persona.loyalty * 16 + (voted.has(o.name) ? 14 : -6) + (o.bonds[h.name] || 0) * 20));
      this.remember(o, voted.has(o.name) ? `you voted for ${h.name}, who leads now` : `${h.name} leads now, you did not vote for them`);
    }
    this.remember(h, old === h ? 'they kept you as leader' : 'they chose you to lead');
    const tally = [...count].sort((a, b) => b[1].length - a[1].length).map(([c, v]) => `${c.name} ${v.length}`).join(', ');
    sim.log('politics', `${h.name} ${old === h ? 'stays' : 'is'} the leader (${tally}). ${(count.get(h) || []).slice(0, 2).map((v) => `${v.voter}: "${v.why}"`).join(' ')}`, h, { votes: [...count].flatMap(([, v]) => v) });
    this.history.push({ day: dayOf(sim.t), who: h.name });
    sim.minds?.urge(`you were ${old === h ? 'elected again' : 'elected'} leader: think about how you want to defend the place`);
    // a new leader may draw the defence plan anew, but only an old one or one of which little stands
    this.wantPlan = old !== h && (sim.t - (sim.defence?.t ?? 0) >= POLITICS.REPLAN || sim.plans.share() < 0.3);
  }

  // ---- orders ----
  // Does h do what the leader says? Null if yes, or why not. Nobody refuses what keeps them alive.
  obeys(h, spec) {
    const b = this.leader();
    if (!b || h === b || h.trust == null || ['bandage', 'eat', 'drink', 'treat', 'sleep', 'gear'].includes(spec.do) || this.sim.state !== 'calm') return null;
    if (this.sim.t - this.leaderSince < POLITICS.HONEYMOON) return null; // they give a new leader a chance
    // one decision per person for two game hours: how often orders come does not make a camp disobedient
    const sim = this.sim;
    if (h.roll && sim.t - h.roll.t < POLITICS.ROLL) return h.roll.refused ? h.roll.why : null;
    const p = h.trust >= POLITICS.OBEY ? 0 : ((POLITICS.OBEY - h.trust) / POLITICS.OBEY) * (1 - h.persona.loyalty * 0.6) + (h.punished ? 0.15 : 0);
    if (Math.random() >= p) { h.roll = { t: sim.t, refused: false }; return null; }
    h.refused++;
    const why = h.trust < 20 ? `${b.name} does not deserve to be followed` : h.punished ? 'not after what was done to me' : 'that is not what we need now';
    h.roll = { t: sim.t, refused: true, why: `${h.name} refused: ${why}` };
    h.sulk = { until: sim.t + SIM.DAY / 24, cause: `${spec.do}${spec.what ? ` ${spec.what}` : ''}` }; // an hour of doing nothing for the group
    this.grieve?.(h, h.sulk.cause);
    this.remember(h, `you refused ${b.name}'s order to ${spec.do}${spec.what ? ` ${spec.what}` : ''}`);
    this.remember(b, `${h.name} refused your order to ${spec.do}${spec.what ? ` ${spec.what}` : ''}`);
    this.sim.log('politics', `${h.name} refuses ${b.name}'s order (${spec.do}${spec.what ? ` ${spec.what}` : ''}${spec.where ? `, ${spec.where}` : ''}): "${why}"`, h);
    this.sim.minds?.grumble(h, spec, b);
    return `${h.name} refused: ${why}`;
  }

  // The leader punishes h. Null, or why it does not happen.
  punish(by, h, how, why = '') {
    const sim = this.sim, P = PUNISH[how];
    if (!P || !h || h === by || !sim.crew().includes(h)) return 'no such punishment or person';
    if (h.refused < 2) return `${h.name} has not refused often enough to be punished`;
    // brakes: punishment must not empty or starve the camp, nor leave them unarmed in a fight
    if (how === 'banish' && sim.crew().length < 5) return 'fewer than 5 live here: nobody can be spared';
    if (how === 'rations' && foodDays(sim) < 2) return 'there is not enough food for half rations to be a punishment';
    const offence = h.refused;
    h.refused = 0;
    this.trust(h, -P.severity * 8, `${by.name} punished you: ${P.text}`);
    this.bond(h, by.name, -0.1 * P.severity);
    sim.log('politics', `${by.name} punishes ${h.name} with ${P.text}${why ? `: "${why}"` : ''}.`, by);
    if (how === 'banish') this._banish(h, by);
    else if (how !== 'warning') {
      h.punished = { how, until: sim.t + (how === 'watch' ? Math.max(SIM.DAY * 0.4, this._toMorning()) : SIM.DAY), by: by.name };
      if (how === 'disarm') sim.disarm(h);
    }
    // what the others make of it: too hard for what was done, and they turn
    for (const o of this.others()) {
      if (o === h) continue;
      const hard = P.severity - (offence - 1) - o.persona.strictness * 2 + ((o.bonds[h.name] || 0) > 0.3 ? 1 : 0);
      if (hard > 1) { this.trust(o, -hard * 4 * (1.25 - o.persona.loyalty), `${by.name} punished ${h.name} too hard (${P.text})`); this.bond(o, h.name, 0.05); }
      else this.trust(o, 2);
    }
    return null;
  }
  _toMorning() { const p = phaseOf(this.sim.t); return ((1 - p + SIM.DAWN) % 1) * SIM.DAY; }
  _banish(h, by) {
    const sim = this.sim;
    sim.log('politics', `${h.name} has to leave the settlement and walks away with what they carry.`, h);
    for (const o of sim.crew()) if (o !== h) this.remember(o, `${by.name} banished ${h.name}`);
    this.remember(h, `${by.name} banished you`);
    sim.banish(h, by);
  }

  // ---- what happens to all of them ----
  // Blame follows the strength of the attack: later ones are harder, whoever leads (Sim._kind).
  afterAttack(deaths, broke, wave = 1) {
    if (deaths) this.lastDeaths = this.sim.t;
    if (!this.leader()) return;
    for (const h of this.others()) this.trust(h, deaths ? (-9 * deaths * (1.25 - h.persona.loyalty)) / (1 + wave / 10) : broke > 3 ? -2 : 4, deaths ? `people died in the attack while ${this.leader().name} led` : '');
  }
  morning() {
    const sim = this.sim;
    if (!this.leader()) return;
    const days = foodDays(sim);
    for (const h of this.others()) { if (h.hunger < 25 || days < 0.7) this.trust(h, -4, 'there was not enough to eat'); else if (days > 3) this.trust(h, 1); }
  }

  // ---- a plan of the leader, voted on ----
  propose(plan, by, why = '') {
    const sim = this.sim, voters = sim.crew();
    const done = (votes) => {
      if (sim.over) return;
      const yes = votes.filter((v) => v.yes).length, won = yes / votes.length >= 0.5;
      sim.log('politics', `${by.name} proposes a new defence plan: ${describePlan(plan)} ${why ? `"${why}" ` : ''}${yes} of ${votes.length} are for it. ${won ? 'It is the plan now.' : `${by.name} is outvoted.`}`, by, { votes });
      for (const v of votes) { const h = sim.byName(v.who); if (h && h !== by) { if (won && !v.yes) this.trust(h, -3); if (!won) this.trust(h, v.yes ? -1 : 2); } }
      if (won) { sim.setPlan(plan, by.name, 'voted'); this.lastPlan = sim.t; } else { this.remember(by, 'your defence plan was voted down'); sim.refusals.push(`your defence plan was voted down: ${votes.filter((v) => !v.yes).map((v) => `${v.who}: ${v.why}`).join('; ')}`); this.lastPlan = sim.t - POLITICS.REPLAN * 0.6; }
    };
    if (sim.minds && !sim.minds.offline) sim.minds.planVote(plan, by, why, voters).then((l) => done(l.map((v, i) => v || this.instinctPlanVote(voters[i], plan, by)))).catch(() => done(voters.map((v) => this.instinctPlanVote(v, plan, by))));
    else done(voters.map((v) => this.instinctPlanVote(v, plan, by)));
  }
  instinctPlanVote(v, plan, by) {
    if (v === by) return { who: v.name, yes: true, why: 'my plan' };
    const yes = fit(v, plan) > -0.35 || (v.trust ?? 50) > 65;
    return { who: v.name, yes, why: yes ? 'that could work' : caution(plan) > 1 - v.persona.boldness ? 'too much wall for too few hands' : 'that leaves us too open' };
  }

  // Would this leader draw it anew? Only if the plan does not suit them at all, or little of it stands.
  wouldChange(by, plan, built) { return built < 0.3 || fit(by, plan) < -0.45; }
  // the leader's plan without a model: drawn from their own character
  instinctPlan(by) { return planOf(by, this.sim, true); }

  save() { return { leaderSince: this.leaderSince, nextElection: this.nextElection, lastPlan: this.lastPlan, history: this.history, lastDeaths: this.lastDeaths }; }
  restore(o) { Object.assign(this, o || {}); if (this.lastPlan === null) this.lastPlan = -Infinity; }
}

// How long the food in the stores lasts the crew, in days.
export function foodDays(sim) { const t = sim.stock.total(); return ((t.food || 0) * 35 + (t.strawberry || 0) * 14) / (Math.max(1, sim.crew().length) * 67); }

// Dusk of day d (or now, if that is past).
function dueAt(sim, d) { return Math.max(sim.t, (d - 1 + SIM.DUSK - SIM.START) * SIM.DAY); } // a run starts in the morning (SIM.START)

// How careful a plan is, 0 (a small ring and nothing else) to about 1.
function caution(plan) {
  const xs = plan.wall.corners.map((c) => c[0]), zs = plan.wall.corners.map((c) => c[1]);
  const half = (Math.max(...xs) - Math.min(...xs) + Math.max(...zs) - Math.min(...zs)) / 4;
  return Math.max(0, Math.min(1, (half - 13) / 8)) * 0.4 + (plan.traps.rows * plan.traps.sides.length / 8) * 0.3 + (plan.outer ? 0.3 * plan.outer.sides.length / 4 : 0);
}
// How well a plan suits somebody: the careful want much wall, the bold little.
const fit = (h, plan) => -Math.abs(caution(plan) - (1 - h.persona.boldness)) + (plan.gardens.length && h.role === 'farmer' ? 0.1 : 0);

// A plan as this person would draw it. `own`: their plan as leader (a little bigger).
export function planOf(h, sim, own = false) {
  const p = h.persona || personaOf(h.name), seed = hash(`${h.name}${sim.seed}${own ? 'lead' : ''}`), r = (k) => hash(`${seed}:${k}`);
  const careful = 1 - p.boldness;
  let hx = Math.round(Math.min(20, 13 + careful * 6 + r(1) * 2)), hz = Math.round(Math.min(20, 15 + careful * 4 + r(2) * 2));
  while (4 * (hx + hz) > MAX_WALL) if (hx > 13) hx--; else hz--; // a wall the few of them can close (defence.js)
  let corners = [[-hx, -hz], [hx, -hz], [hx, hz], [-hx, hz]];
  if (r(3) < 0.4 && hx >= 16) { // a corner left out: the wall around the house, not around the empty yard
    const c = Math.floor(r(4) * 4), sx = c === 1 || c === 2 ? 1 : -1, sz = c >= 2 ? 1 : -1, nx = Math.min(hx - CORE.x1 - 1, 4 + Math.round(r(5) * 3)), nz = Math.min(hz - CORE.z1 - 1, 3 + Math.round(r(6) * 3));
    if (nx >= 3 && nz >= 3) {
      const X = sx * hx, Z = sz * hz, ix = sx * (hx - nx), iz = sz * (hz - nz);
      corners = corners.flatMap(([x, z]) => (x === X && z === Z ? (sx * sz > 0 ? [[X, iz], [ix, iz], [ix, Z]] : [[ix, Z], [ix, iz], [X, iz]]) : [[x, z]]));
    }
  }
  const sides = [...SIDES].sort((a, b) => r(`s${a}`) - r(`s${b}`)), n = 1 + (p.boldness > 0.5) + (r(7) < 0.3);
  const gates = sides.slice(0, n).map((s, i) => {
    const t = Math.round((r(`g${i}`) - 0.5) * 2 * ((s === 'north' || s === 'south' ? hx : hz) - 5));
    return s === 'north' ? [t, -hz] : s === 'south' ? [t, hz] : s === 'east' ? [hx, t] : [-hx, t];
  });
  const rows = careful > 0.6 ? 2 : 1, trapSides = careful > 0.5 ? ['all'] : sides.slice(0, 2);
  const outer = careful > 0.55 ? { distance: 4, sides: ['all'] } : careful > 0.4 ? { distance: 4, sides: sides.slice(1, 3) } : null;
  const HX = HOME.w / 2, HZ = HOME.d / 2, ns = r(8) < 0.4 && hz >= 19;
  const gardens = ns ? [-6.3, -2.1, 2.1, 6.3].flatMap((x) => [[x, -(HZ + 4)], [x, HZ + 4]]) : [-6.3, -2.1, 2.1, 6.3].flatMap((z) => [[-(HX + 3), z], [HX + 3, z]]);
  const towers = p.boldness > 0.6 ? [[hx - 2.5, hz - 2.5], [-(hx - 2.5), -(hz - 2.5)]] : [];
  const order = h.role === 'farmer' ? ['gardens', 'barrels', 'wall', 'gates', 'traps', 'outer'] : careful > 0.55 ? ['wall', 'gates', 'traps', 'outer', 'barrels', 'gardens'] : p.boldness > 0.65 ? ['wall', 'gates', 'towers', 'gardens', 'barrels', 'traps'] : ['wall', 'gates', 'barrels', 'gardens', 'traps', 'outer'];
  const why = careful > 0.55 ? 'a wide wall and traps all round, we cannot be careful enough' : p.boldness > 0.65 ? 'a tight wall we can hold, towers, and we hit back' : h.role === 'farmer' ? 'food first, the wall round it' : 'a sound wall first, the rest after';
  const out = checkPlan({ wall: { corners, gates, loopholes: careful > 0.5 ? 3 : 2 }, traps: { sides: trapSides, rows }, outer, gardens, towers: towers.map(([x, z]) => [Math.round(x), Math.round(z)]), order, why });
  return out.plan || null;
}
