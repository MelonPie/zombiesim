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

import { SIM, SIDES, dayOf, phaseOf, foodPoints, pastOf } from '../../shared/longsimDefs.js';
import { DEFAULT_YARD } from '../../shared/gardens.js';
import { makeMemory, remember, tidy, holdConviction } from './memories.js';
import { insidePoly, unionOutline, clipToPlot } from '../../shared/poly.js';
import { checkPlan, describePlan, footprintsOf, coreOf, coresOf, takenOf, perimeterOf, MAX_WALL } from './defence.js';

export const POLITICS = {
  ELECT_DAY: 2, // the first election, at dusk of this day
  CALM: SIM.DAY, // s after an election before there can be another
  OBEY: 40, // below this trust an order may be refused
  RECALL: 30, // most of them below this: a new election
  REPLAN: SIM.DAY * 1.5, // s between two plans of a leader
  HONEYMOON: SIM.DAY * 0.5, // s after an election in which nobody refuses
  ROLL: SIM.DAY / 12, // s (two game hours) for which one decision to obey or not holds
  // people (and so many more for each house taken already), or how full the stores, before somebody proposes the house next door; how much of the wall has to
  // stand; s a lost vote rests; s after which it is said at dusk if nobody did
  HOUSE: 6, HOUSE_MORE: 4, HOUSE_FULL: 0.9, HOUSE_WALL: 0.9, HOUSE_NO: SIM.DAY * 2, HOUSE_SAID: SIM.DAY * 0.5,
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
export const RELATE = { work: [0.02, true], helped: [0.25, false], fire: [0.03, true], sameVote: [0.03, true], otherVote: [-0.03, true], solidarity: [0.08, true], punished: [-0.3, false], harmed: [-0.12, false], leftAlone: [-0.35, false], ran: [-0.08, false] };

export class Politics {
  constructor(sim) { this.sim = sim; this.leaderSince = 0; this.nextElection = null; this.lastPlan = -Infinity; this.electing = false; this.history = []; this.houseNo = {}; this.mayExpandSince = null; this.housing = false; }

  // ---- what they are and what they remember ----
  join(h) { h.persona ||= personaOf(h.name); h.memory = tidy(h.memory); h.convictions ||= []; h.bonds ||= {}; h.refused ||= 0; if (this.leader() && h !== this.leader() && h.trust == null) h.trust = 45 + h.persona.loyalty * 15; }
  // `kind`: memories.js KIND_WEIGHT. Whom it is about follows from the names in it unless said.
  remember(h, text, { kind = 'other', about = null, w, from = null, lie = false } = {}) {
    if (!h?.memory) return;
    remember(h.memory, makeMemory(text, { day: dayOf(this.sim.t), kind, ...(w ? { w } : {}), about: about || this.namesIn(text, h.name), from, lie }));
  }
  namesIn(text, but = null) {
    const s = this.sim, all = new Set([...s.crew().map((h) => h.name), ...(s.dead || []).map((d) => d.name), ...(s.banished || []).map((d) => d.name)]);
    return [...all].filter((n) => n !== but && new RegExp(`(^|\\W)${n.replace(/[^\w\sÄÖÜäöüß]/g, '')}(\\W|$)`).test(text));
  }
  // What h believes from now on; about a person it moves what they think of them a little.
  conclude(h, c) { holdConviction(h, c); if (c.sign) this.bond(h, c.about, 0.05 * c.sign); }
  bond(h, name, d) {
    if (!h?.bonds || !name || name === h.name) return;
    // who holds a grudge loses more liking, and a shared evening does not make up for anything
    if (pastOf(h.name).burden === 'grudging') { if (d < 0) d *= 1.3; else if ((h.bonds[name] || 0) < 0 && d < 0.1) return; }
    h.bonds[name] = Math.max(-1, Math.min(1, (h.bonds[name] || 0) + d));
  }
  relate(a, b, event) { const [d, both] = RELATE[event] || [0, false]; this.bond(a, b?.name, d); if (both) this.bond(b, a?.name, d); }
  likes(a, b) { return a?.bonds?.[b?.name] || 0; }
  // b was bandaged or treated by a
  // (`near`: they would hardly have lived without it)
  helped(a, b, near = false) { if (a !== b) { this.relate(b, a, 'helped'); this.remember(b, near ? `${a.name} saved your life` : `${a.name} took care of your wounds`, { kind: near ? 'saved' : 'helped' }); if (near) this.sim.talks.unsaid(b, { kind: 'saved', about: a.name }); } }
  // h finished work on `what`; whoever finished the same in the last minute worked with them
  workedOn(h, what) {
    const t = this.sim.t;
    for (const o of this.sim.crew()) if (o !== h && o.lastWork?.what === what && t - o.lastWork.t < 60) this.relate(h, o, 'work');
    h.lastWork = { what, t };
  }
  leader() { return this.sim.crew().find((h) => h.boss) || null; }
  others() { const b = this.leader(); return this.sim.crew().filter((h) => h !== b); }
  trust(h, d, why = '', kind = 'other') { if (h.trust == null || h.boss) return; h.trust = Math.max(0, Math.min(100, h.trust + d)); if (why && Math.abs(d) >= 6) this.remember(h, why, { kind }); }
  mean() { const o = this.others().filter((h) => h.trust != null); return o.length ? o.reduce((n, h) => n + h.trust, 0) / o.length : null; }

  // ---- the beginning: a plan of their own, no leader yet ----
  // `given`: [{ by, plan, instinct? }] every plan on the table, as the models were shown them, and
  // `ballots`: [{ voter, pick, why }] what their models chose (minds.js found). Without them every one
  // draws and chooses by character.
  found(given = null, ballots = null) {
    const sim = this.sim, crew = sim.crew();
    for (const h of crew) this.join(h);
    const offers = given || crew.map((h) => this.instinctOffer(h)).filter((o) => o.plan), models = given && offers.some((o) => !o.instinct);
    const votes = new Map(), said = [];
    for (const v of crew) {
      const b = ballots?.find((x) => x.voter === v && offers[x.pick]);
      const best = b ? offers[b.pick] : offers.slice().sort((a, c) => fit(v, c.plan) - fit(v, a.plan))[0];
      votes.set(best, (votes.get(best) || 0) + 1); this.bond(v, best.by.name, 0.05);
      if (b?.why) said.push(`${v.name}: "${b.why}"`);
    }
    // most votes; a tie goes to a plan somebody's model drew over one from character (they all vote for
    // their own, real models showed), then to the one that suits all of them best
    const top = Math.max(...votes.values()), all = (o) => crew.reduce((n, v) => n + fit(v, o.plan), 0);
    const won = [...votes].filter(([, n]) => n === top).map(([o]) => o).sort((a, c) => (a.instinct ? 1 : 0) - (c.instinct ? 1 : 0) || all(c) - all(a))[0];
    if (models) for (const o of offers.filter((x) => !x.instinct)) sim.log('politics', `${o.by.name} would defend the place so: ${describePlan(o.plan)}${o.plan.why ? ` "${o.plan.why}"` : ''}`, o.by);
    sim.setPlan(won.plan, won.by.name, 'agreed');
    sim.log('politics', `Nobody leads yet. Each said how they would defend the place, and they went with ${won.by.name}'s plan (${votes.get(won)} of ${crew.length}): ${describePlan(won.plan)}${said.length ? ` ${said.slice(0, 3).join(' ')}` : ''}`, won.by);
    sim.founding = null;
    this.nextElection = dueAt(sim, POLITICS.ELECT_DAY);
    this.lastPlan = sim.t; // their plan, as new as any: the leader's wait for a new one counts from here
  }

  // ---- every second: trust drifts back towards what their character makes of a leader ----
  tick(dt) {
    if (this._crowded()) this.mayExpandSince ??= this.sim.t; else this.mayExpandSince = null;
    for (const h of this.others()) if (h.trust != null) h.trust += (48 + h.persona.loyalty * 14 - h.trust) * dt * 0.00012;
    for (const h of this.sim.crew()) if (h.punished && this.sim.t > h.punished.until) { this.remember(h, `the punishment (${PUNISH[h.punished.how].text}) is over`); h.punished = null; }
  }

  // ---- at dusk: an election when one is due or when most have lost their trust ----
  council() {
    const sim = this.sim, b = this.leader();
    const awake = sim.crew().filter((h) => !h.asleep); // the evening by the fire
    for (let i = 0; i < awake.length; i++) for (let j = i + 1; j < awake.length; j++) this.relate(awake[i], awake[j], 'fire');
    if (awake.length > 1 && sim.state === 'calm' && !sim.vigil) for (const h of awake) sim.feelings.feel(h, 'quietEvening');
    sim.offences.fire();
    // nobody said it so far: the most ambitious does
    if (this.mayExpandSince !== null && sim.t - this.mayExpandSince >= POLITICS.HOUSE_SAID && awake.length) this.proposeHouse(awake.slice().sort((a, c) => c.persona.ambition - a.persona.ambition)[0]);
    if (this.electing) return;
    if (!b && this.nextElection !== null && sim.t >= this.nextElection) { this.elect('they know each other now'); return; }
    if (!b && this.nextElection === null) this.nextElection = sim.t + SIM.DAY * 0.5; // the leader died
    // in a crisis they hold together first: not during an attack, not the night after deaths
    const crisis = sim.fight || (this.lastDeaths !== undefined && sim.t - this.lastDeaths < SIM.DAY * 0.5);
    const low = this.others().filter((h) => h.trust != null && h.trust < POLITICS.RECALL);
    this.tidyGroups();
    const term = sim.rules?.has('term');
    if (b && !crisis && term && sim.t - this.leaderSince >= term.n * SIM.DAY && !this.electing) { this.elect(`the rule: ${term.text}`); return; }
    if (b && !crisis) this.groupsAct();
    if (b && !crisis && !this.electing && sim.t - this.leaderSince > POLITICS.CALM && low.length > this.others().length / 2) {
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
      const alive = new Set(sim.crew().map((h) => h.name)); // who was banished or died meanwhile has no vote and gets none
      for (const v of ballots) { const c = sim.crew().find((h) => h.name === v.vote) || null; if (!c || !alive.has(v.voter)) continue; count.set(c, [...(count.get(c) || []), v]); }
      if (!count.size) { this.nextElection = sim.t + SIM.DAY * 0.3; return; }
      this.crown([...count].sort((a, b) => b[1].length - a[1].length || b[0].kills - a[0].kills)[0][0], count);
    };
    sim.log('politics', `Election: ${why}. Everybody votes for whom they want to follow.`);
    if (sim.minds && !sim.minds.offline && sim.minds.spare()) sim.minds.elect(crew).then((ballots) => done(ballots.map((b, i) => b || this.instinctVote(crew[i])))).catch(() => done(crew.map((v) => this.instinctVote(v))));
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
      this.remember(o, voted.has(o.name) ? `you voted for ${h.name}, who leads now` : `${h.name} leads now, you did not vote for them`, { kind: 'voted' });
    }
    this.remember(h, old === h ? 'they kept you as leader' : 'they chose you to lead', { kind: 'elected' });
    const tally = [...count].sort((a, b) => b[1].length - a[1].length).map(([c, v]) => `${c.name} ${v.length}`).join(', ');
    sim.log('politics', `${h.name} ${old === h ? 'stays' : 'is'} the leader (${tally}). ${(count.get(h) || []).slice(0, 2).map((v) => `${v.voter}: "${v.why}"`).join(' ')}`, h, { votes: [...count].flatMap(([, v]) => v).map((v) => ({ who: v.voter, yes: v.vote === h.name, why: `for ${v.vote === v.voter ? 'themselves' : v.vote}: ${v.why}` })) });
    this.history.push({ day: dayOf(sim.t), who: h.name });
    sim.minds?.urge(`you were ${old === h ? 'elected again' : 'elected'} leader: think about how you want to defend the place`);
    this.wantPlan = old !== h; // every new leader draws their own plan, the first one too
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
    const p = (sim.feelings?.defiance(h) || 0) + (h.trust >= POLITICS.OBEY ? 0 : ((POLITICS.OBEY - h.trust) / POLITICS.OBEY) * (1 - h.persona.loyalty * 0.6) + (h.punished ? 0.15 : 0));
    if (Math.random() >= p) { h.roll = { t: sim.t, refused: false }; return null; }
    h.refused++; this.trouble = sim.t;
    const why = h.trust < 20 ? `${b.name} does not deserve to be followed` : h.punished ? 'not after what was done to me' : 'that is not what we need now';
    h.roll = { t: sim.t, refused: true, why: `${h.name} refused: ${why}` };
    h.sulk = { until: sim.t + SIM.DAY / 24, cause: `${spec.do}${spec.what ? ` ${spec.what}` : ''}` }; // an hour of doing nothing for the group
    this.grieve(h, h.sulk.cause);
    const ladder = sim.rules?.has('punishLadder'); // their rule decides, not the leader's mood
    if (ladder && h.refused >= ladder.n) this.punish(b, h, ladder.x, `the rule: ${ladder.text}`);
    this.remember(h, `you refused ${b.name}'s order to ${spec.do}${spec.what ? ` ${spec.what}` : ''}`, { kind: 'refused' });
    this.remember(b, `${h.name} refused your order to ${spec.do}${spec.what ? ` ${spec.what}` : ''}`, { kind: 'refused' });
    this.sim.log('politics', `${h.name} refuses ${b.name}'s order (${spec.do}${spec.what ? ` ${spec.what}` : ''}${spec.where ? `, ${spec.where}` : ''}): "${why}"`, h);
    this.sim.minds?.grumble(h, spec, b);
    return `${h.name} refused: ${why}`;
  }

  // The leader punishes h. Null, or why it does not happen.
  punish(by, h, how, why = '', { rule = false, offence: done = null } = {}) {
    const sim = this.sim, P = PUNISH[how];
    if (!P || !h || h === by || !sim.crew().includes(h)) return 'no such punishment or person';
    // for refusing again and again, or for something proven (offences.js), and then no harder than that allows
    const theirs = done || (h.refused < 2 ? sim.offences.open(h) : null);
    if (h.refused < 2 && !theirs) return `${h.name} has not refused often enough to be punished, and nothing is proven against them`;
    if (theirs && !rule) {
      if (theirs.kind === 'ran') return 'there is no rule about running away: propose one';
      if (P.severity > sim.offences.allowed(h)) return `for that at most ${sim.offences.mostText(h)}`;
    }
    // brakes: punishment must not empty or starve the camp, nor leave them unarmed in a fight
    if (how === 'banish' && sim.crew().length < 5) return 'fewer than 5 live here: nobody can be spared';
    if (how === 'rations' && foodDays(sim) < 2) return 'there is not enough food for half rations to be a punishment';
    const cap = sim.rules?.has('punishCap');
    if (cap && P.severity > (PUNISH[cap.x]?.severity ?? 5)) return `our rule: "${cap.text}"`;
    const offence = theirs ? sim.offences.count(h, theirs.kind) + 1 : h.refused;
    if (theirs) theirs.settled = true; else h.refused = 0;
    this.trouble = sim.t;
    this.trust(h, -P.severity * 8, `${by.name} punished you: ${P.text}`, 'punished');
    this.bond(h, by.name, -0.1 * P.severity);
    sim.feelings.feel(h, 'punished');
    sim.log('politics', `${by.name} punishes ${h.name} with ${P.text}${why ? `: "${why}"` : ''}.`, by);
    if (how === 'banish') this._banish(h, by);
    else if (how !== 'warning') {
      h.punished = { how, until: sim.t + (how === 'watch' ? Math.max(SIM.DAY * 0.4, this._toMorning()) : SIM.DAY), by: by.name };
      if (how === 'disarm') sim.disarm(h);
    }
    // what the others make of it: too hard for what was done, and they turn
    const group = this.groupOf(h);
    for (const o of this.others()) {
      if (o === h) continue;
      const hard = P.severity - (offence - 1) - o.persona.strictness * 2 + ((o.bonds[h.name] || 0) > 0.3 ? 1 : 0), mate = group?.members.includes(o.name);
      const loss = hard > 1 ? hard * 4 * (1.25 - o.persona.loyalty) : mate ? 3 : 0; // one of their own: twice as hard to bear
      if (loss) { this.trust(o, -loss * (mate ? 2 : 1), `${by.name} punished ${h.name}${hard > 1 ? ' too hard' : ''} (${P.text})`); this.bond(o, h.name, 0.05); }
      else this.trust(o, 2);
    }
    return null;
  }
  _toMorning() { const p = phaseOf(this.sim.t); return ((1 - p + SIM.DAWN) % 1) * SIM.DAY; }
  _banish(h, by) {
    const sim = this.sim;
    sim.log('politics', `${h.name} has to leave the settlement and walks away with what they carry.`, h);
    for (const o of sim.crew()) if (o !== h) this.remember(o, `${by.name} banished ${h.name}`, { kind: 'banished' });
    this.remember(h, `${by.name} banished you`, { kind: 'banished' });
    sim.banish(h, by);
  }

  // ---- standing together ----
  // h has a grievance against the leader (refused an order, voted no on a plan that passed).
  // Two or more with the same one form a group; it acts at dusk (groupsAct).
  grieve(h, cause) {
    const sim = this.sim, groups = (sim.groups ||= []);
    h.grievance = { cause, t: sim.t };
    const mine = groups.find((g) => g.cause === cause);
    if (mine) { if (!mine.members.includes(h.name) && !this.groupOf(h)) { for (const m of this.membersOf(mine)) this.relate(h, m, 'solidarity'); mine.members.push(h.name); this.remember(h, `you stand with ${mine.members.filter((n) => n !== h.name).join(', ')} against: ${cause}`, { kind: 'group' }); } return; }
    if (this.groupOf(h) || groups.length >= 2) return;
    const like = this.others().filter((o) => o !== h && !this.groupOf(o) && o.grievance?.cause === cause && sim.t - o.grievance.t < SIM.DAY);
    if (!like.length) return;
    const members = [h, ...like], speaker = members.slice().sort((x, y) => y.persona.ambition - x.persona.ambition)[0];
    for (let i = 0; i < members.length; i++) for (let j = i + 1; j < members.length; j++) this.relate(members[i], members[j], 'solidarity');
    const g = { id: `g${sim.t.toFixed(0)}`, cause, members: members.map((m) => m.name), speaker: speaker.name, since: sim.t };
    groups.push(g);
    for (const m of members) this.remember(m, `you stand with ${members.filter((o) => o !== m).map((o) => o.name).join(', ')} against: ${cause}`, { kind: 'group' });
    sim.log('politics', `${g.members.join(' and ')} stand together against ${this.leader()?.name || 'the others'} (${cause}). ${speaker.name} speaks for them.`, speaker);
  }
  groupOf(h) { return (this.sim.groups || []).find((g) => g.members.includes(h.name)) || null; }
  membersOf(g) { return g.members.map((n) => this.sim.byName(n)).filter((m) => m && this.sim.crew().includes(m)); }
  // What a group does: demand something of the leader, draw a plan of its own, or, with half the
  // camp behind it, force an election.
  groupAct(g, { act, text = '' }) {
    const sim = this.sim, b = this.leader(), members = this.membersOf(g), speaker = sim.byName(g.speaker) || members[0];
    if (!b || !speaker || members.length < 2) return;
    if (act === 'noconfidence' && members.length >= sim.crew().length / 2 && sim.t - this.leaderSince >= POLITICS.CALM && !this.electing) {
      sim.log('politics', `${speaker.name} speaks for ${g.members.join(', ')}: no confidence in ${b.name}. "${text}"`, speaker);
      this.dissolve(g);
      this.elect(`no confidence, ${text}`);
      return;
    }
    if (act === 'counter' && !sim.takeover.plansWait && sim.t - this.lastPlan >= POLITICS.REPLAN) {
      const plan = planOf(speaker, sim, true);
      if (plan) { sim.log('politics', `${speaker.name} speaks for ${g.members.join(', ')}: they want a plan of their own. "${text}"`, speaker); this.lastPlan = sim.t; this.propose(plan, speaker, text || plan.why); return; }
    }
    g.demand = text || g.cause; g.demandAt = sim.t;
    sim.refusals.push(`${g.members.join(', ')} demand: ${g.demand} (you may give in: "concede")`);
    sim.log('politics', `${speaker.name} speaks for ${g.members.join(', ')}: "${g.demand}"`, speaker);
    sim.minds?.urge(`${g.members.join(', ')} want something of you`);
  }
  // At dusk every group acts, by the speaker's model or by character.
  groupsAct() {
    const sim = this.sim;
    for (const g of [...(sim.groups || [])]) {
      const speaker = sim.byName(g.speaker);
      if (!speaker) continue;
      if (sim.minds && !sim.minds.offline && sim.minds.spare()) { sim.minds.groupAct(g, speaker).then((o) => { if (o && (sim.groups || []).includes(g)) this.groupAct(g, o); }).catch(() => {}); continue; }
      const half = this.membersOf(g).length >= sim.crew().length / 2;
      this.groupAct(g, { act: half && speaker.persona.ambition > 0.6 ? 'noconfidence' : speaker.persona.boldness > 0.6 ? 'counter' : 'demand', text: `${g.cause}: not like this` });
    }
  }
  concede(g) {
    const sim = this.sim, b = this.leader();
    for (const m of this.membersOf(g)) { this.trust(m, 10); this.remember(m, `${b?.name || 'the leader'} gave in to you (${g.cause})`, { kind: 'group' }); }
    sim.log('politics', `${b?.name || 'The leader'} gives in to ${g.members.join(', ')} (${g.cause}).`, b);
    this.dissolve(g);
  }
  dissolve(g) { this.sim.groups = (this.sim.groups || []).filter((x) => x !== g); }
  // a group falls apart when its members trust again, after three days, or with fewer than two
  tidyGroups() {
    for (const g of [...(this.sim.groups || [])]) {
      const m = this.membersOf(g);
      if (m.length < 2 || this.sim.t - g.since > SIM.DAY * 3 || m.every((h) => (h.trust ?? 50) > 50)) this.dissolve(g);
    }
  }

  // ---- what happens to all of them ----
  // Blame follows the strength of the attack: later ones are harder, whoever leads (Sim._kind).
  afterAttack(deaths, broke, wave = 1) {
    if (deaths) this.lastDeaths = this.trouble = this.sim.t;
    if (!this.leader()) return;
    for (const h of this.others()) this.trust(h, deaths ? (-9 * deaths * (1.25 - h.persona.loyalty)) / (1 + wave / 10) : broke > 3 ? -2 : 4, deaths ? `people died in the attack while ${this.leader().name} led` : '');
  }
  morning() {
    const sim = this.sim;
    if (!this.leader()) return;
    const days = foodDays(sim);
    for (const h of this.others()) { if (h.hunger < 25 || days < 0.7) this.trust(h, -4, 'there was not enough to eat', 'hungry'); else if (days > 3) this.trust(h, 1); }
  }

  // ---- a plan of the leader, voted on ----
  // (while they take a house over nothing else is drawn but the plan round it: a new leader once threw a wall away that was nearly closed)
  propose(plan, by, why = '') {
    const sim = this.sim, voters = sim.crew(), T = sim.takeover;
    if (T.plansWait && !(T.stage === 'plan' && plan.taken?.some((f) => f.id === T.id))) return;
    const done = (all) => {
      if (sim.over) return;
      const alive = new Set(sim.crew().map((h) => h.name)), votes = all.filter((v) => alive.has(v.who)); // the banished meanwhile have no say
      if (!votes.length || !alive.has(by.name)) return;
      const yes = votes.filter((v) => v.yes).length, won = yes / votes.length >= (sim.rules?.has('planVote')?.n ?? 50) / 100 - 1e-9; // half, unless their rule says more
      sim.log('politics', `${by.name} proposes a new defence plan: ${describePlan(plan)} ${why ? `"${why}" ` : ''}${yes} of ${votes.length} are for it. ${won ? 'It is the plan now.' : `${by.name} is outvoted.`}`, by, { votes });
      for (const v of votes) { const h = sim.byName(v.who); if (h && h !== by) { if (won && !v.yes) { this.trust(h, -3); this.grieve(h, `${by.name}'s defence plan`); } if (!won) this.trust(h, v.yes ? -1 : 2); } }
      this._votedTogether(votes);
      if (won) { sim.setPlan(plan, by.name, 'voted'); this.lastPlan = sim.t; } else { this.remember(by, 'your defence plan was voted down', { kind: 'voted' }); sim.refusals.push(`your defence plan was voted down: ${votes.filter((v) => !v.yes).map((v) => `${v.who}: ${v.why}`).join('; ')}`); this.lastPlan = sim.t - POLITICS.REPLAN * 0.6; }
    };
    if (sim.minds && !sim.minds.offline && sim.minds.spare()) sim.minds.planVote(plan, by, why, voters).then((l) => done(l.map((v, i) => v || this.instinctPlanVote(voters[i], plan, by)))).catch(() => done(voters.map((v) => this.instinctPlanVote(v, plan, by))));
    else done(voters.map((v) => this.instinctPlanVote(v, plan, by)));
  }
  instinctPlanVote(v, plan, by) {
    if (v === by) return { who: v.name, yes: true, why: 'my plan' };
    const yes = fit(v, plan) > -0.35 || (v.trust ?? 50) > 65;
    return { who: v.name, yes, why: yes ? 'that could work' : caution(plan) > 1 - v.persona.boldness ? 'too much wall for too few hands' : 'that leaves us too open' };
  }

  // ---- the house next door ----
  // Do they need one? { house, why }: the best that can be had, 'crowded' or 'full'. Null if not,
  // while they are at one already, or vote on it.
  _crowded() {
    const sim = this.sim, P = sim.plans;
    if (sim.takeover.on || this.housing) return null;
    const why = sim.crew().length >= POLITICS.HOUSE + POLITICS.HOUSE_MORE * sim.homes.taken.length ? 'crowded'
      : sim.stock.fullness() > POLITICS.HOUSE_FULL && !Object.keys(P.annexes).some((k) => !P.annexDone(k) && P.annexFits(k) && (!P.annexes[k].after || P.annexDone(P.annexes[k].after))) ? 'full' : null;
    const house = why && sim.homes.candidates().find((c) => !(sim.t - this.houseNo[c.id] < POLITICS.HOUSE_NO));
    return house ? { house, why } : null;
  }
  // ... and is it the time to say so? With a wall that stands, no attack on and nobody lost for a day.
  mayExpand() {
    const sim = this.sim, P = sim.plans, last = (sim.dead || []).at(-1);
    if (sim.state !== 'calm' || sim.fight || P.share() < POLITICS.HOUSE_WALL || !P.g.edges.some((e) => e.walled) || (last && sim.t - last.t < SIM.DAY)) return null;
    return this._crowded();
  }
  // Somebody, not only the leader, wants to take it over, and everybody votes: more than half decide.
  // Null, or why it cannot be proposed now.
  proposeHouse(by, why = '') {
    const sim = this.sim, may = this.mayExpand(), voters = sim.crew();
    if (!may) return 'this is not the time for it';
    const { house } = may, says = why || (may.why === 'crowded' ? 'it is too crowded here' : 'the stores are full and there is no room to add');
    this.housing = true;
    const done = (all) => {
      this.housing = false;
      if (sim.over || sim.takeover.on) return;
      const alive = new Set(sim.crew().map((h) => h.name)), votes = all.filter((v) => alive.has(v.who));
      if (!votes.length || !alive.has(by.name)) return; // nobody speaks for it any more: another time
      const yes = votes.filter((v) => v.yes).length, rule = sim.rules?.has('planVote')?.n, won = rule ? yes / votes.length >= rule / 100 - 1e-9 : yes / votes.length > 0.5;
      sim.log('politics', `${by.name} proposes to take over ${house.name} next door: ${says.replace(/[.!]+$/, '')}. ${yes} of ${votes.length} are for it. ${won ? 'They take it.' : `${by.name} is outvoted.`}`, by, { votes });
      for (const v of votes) { const h = sim.byName(v.who); if (!h || h === by) continue; if (by.boss) { if (won && !v.yes) this.trust(h, -3); if (!won) this.trust(h, v.yes ? -1 : 2); } }
      this._votedTogether(votes);
      if (won) sim.takeover.begin(house.id, by.name);
      else { this.houseNo[house.id] = sim.t; this.remember(by, `your proposal to take over ${house.name} was voted down`, { kind: 'voted' }); }
    };
    const own = (v) => this.instinctHouseVote(v, by, house);
    if (sim.minds && !sim.minds.offline && sim.minds.spare()) sim.minds.houseVote(house, by, says, voters).then((l) => done(voters.map((v, i) => l[i] || own(v)))).catch(() => done(voters.map(own)));
    else done(voters.map(own));
    return null;
  }
  // The bold and the ambitious want it, the careful not while the wall has gaps, whoever has no bed does.
  // (The beds are shared: those who came last have none.)
  instinctHouseVote(v, by) {
    if (v === by) return { who: v.name, yes: true, why: 'my idea' };
    const sim = this.sim, bare = sim.crew().sort((a, b) => a.came - b.came).indexOf(v) >= sim.countOf('bed'), gaps = sim.plans.share() < 1;
    const yes = v.persona.boldness * 0.4 + v.persona.ambition * 0.3 + (bare ? 0.4 : 0) + 0.25 - (gaps ? 0.2 : 0) > 0.45;
    return { who: v.name, yes, why: yes ? (bare ? 'I would like a bed of my own' : 'we need the room') : gaps ? 'our own wall is not even whole' : 'too much wall for too few hands' };
  }
  _votedTogether(votes) { const sim = this.sim; for (let i = 0; i < votes.length; i++) for (let j = i + 1; j < votes.length; j++) { const x = sim.byName(votes[i].who), y = sim.byName(votes[j].who); if (x && y) this.relate(x, y, votes[i].yes === votes[j].yes ? 'sameVote' : 'otherVote'); } }

  // Would this leader draw it anew? Only if the plan does not suit them at all, or little of it stands.
  wouldChange(by, plan, built) { return built < 0.3 || fit(by, plan) < -0.45; }
  // a plan as h would draw it by character, before anybody leads
  instinctOffer(h) { return { by: h, plan: planOf(h, this.sim), instinct: true }; }
  // the leader's plan without a model: drawn from their own character
  instinctPlan(by) { return planOf(by, this.sim, true); }

  save() { return { leaderSince: this.leaderSince, nextElection: this.nextElection, lastPlan: this.lastPlan, history: this.history, lastDeaths: this.lastDeaths, trouble: this.trouble, wantPlan: !!this.wantPlan, houseNo: this.houseNo, mayExpandSince: this.mayExpandSince }; }
  restore(o) { Object.assign(this, o || {}); this.houseNo ||= {}; this.mayExpandSince ??= null; if (this.lastPlan === null) this.lastPlan = -Infinity; }
}

// How long the food in the stores lasts the crew, in days.
export function foodDays(sim) { const t = sim.stock.total(); return foodPoints(t) / (Math.max(1, sim.crew().length) * 67); }

// Dusk of day d (or now, if that is past).
function dueAt(sim, d) { return Math.max(sim.t, (d - 1 + SIM.DUSK - SIM.START) * SIM.DAY); } // a run starts in the morning (SIM.START)

// How careful a plan is, 0 (a small ring and nothing else) to about 1.
function caution(plan) {
  const xs = plan.wall.corners.map((c) => c[0]), zs = plan.wall.corners.map((c) => c[1]);
  const half = (Math.max(...xs) - Math.min(...xs) + Math.max(...zs) - Math.min(...zs)) / 4 - 4 * (plan.taken?.length || 0); // (a second house makes nobody more careful)
  return Math.max(0, Math.min(1, (half - 13) / 8)) * 0.4 + (plan.traps.rows * plan.traps.sides.length / 8) * 0.3 + (plan.outer ? 0.3 * plan.outer.sides.length / 4 : 0);
}
// How well a plan suits somebody: the careful want much wall, the bold little.
const fit = (h, plan) => -Math.abs(caution(plan) - (1 - h.persona.boldness)) + (plan.gardens.length && h.role === 'farmer' ? 0.1 : 0);

// A plan as this person would draw it. `own`: their plan as leader (a little bigger).
export const WALL_A_HEAD = 30;
// `footprints`, `yard`: of a settlement with other houses than it has now (homes.js).
export function planOf(h, sim, own = false, { yard = sim.homes?.yard(sim.takeover?.extra) || sim.plans?.yard || DEFAULT_YARD, footprints = sim.homes?.footprints(sim.takeover?.extra) || footprintsOf(yard.garden) } = {}) {
  const p = h.persona || personaOf(h.name), seed = hash(`${h.name}${sim.seed}${own ? 'lead' : ''}`), r = (k) => hash(`${seed}:${k}`);
  // A house next door on its way to being theirs: the wall that stands, led round it as well. Drawn anew it
  // ran a metre beside the old one, across its gate, and cost twice the wood. (Voted down twice: anew after all.)
  const now = sim.plans?.plan, fresh = own && now && takenOf(footprints).filter((f) => !(now.taken || []).some((q) => q.id === f.id));
  if (fresh?.length && !(sim.takeover?.tries > 2)) { const p = extended(now, footprints, yard); if (p) return p; }
  const g = yard.garden === 'north' ? -1 : 1, more = takenOf(footprints).length ? coresOf(footprints).slice(1) : null, core = coreOf(footprintsOf(yard.garden)), deep = g > 0 ? core.z1 : -core.z0;
  // how careful, in this run: the same four found every village, and what they saw on the way
  // there (the seed) moves them a little, or every run would build the same
  const careful = Math.max(0, Math.min(1, 1 - p.boldness + (r(0) - 0.5) * 0.5));
  // a wall the few of them can close and hold: 30 m a head (four held the old 30 m square), never
  // past MAX_WALL. The front line runs close to the house, the lane is there; what is not width
  // goes into the gardens. How it is shared is their own idea.
  const half = Math.floor(Math.min(MAX_WALL, Math.max(4 * 27, WALL_A_HEAD * sim.crew().length)) / 2), front = 10 + Math.round(r(2));
  const widest = Math.min(38, half - front - (deep + 3)), wide = 24 + Math.round(r(1) * Math.max(0, widest - 24)), aside = Math.round((r(9) - 0.5) * Math.max(0, wide - 26));
  const sides = [...SIDES].sort((a, b) => r(`s${a}`) - r(`s${b}`)), n = 1 + (p.boldness > 0.5) + (r(7) < 0.3), lane = g > 0 ? 'north' : 'south';
  // the way to the lane is the one most of them think of first
  const chance = (s) => (s === lane ? Math.min(r(`s${s}`), r(`t${s}`)) : r(`s${s}`)), doors = [...SIDES].sort((a, b) => chance(a) - chance(b)).slice(0, n);
  const rows = careful > 0.6 ? 2 : 1, trapSides = careful > 0.5 ? ['all'] : sides.slice(0, 2);
  const outer = careful > 0.55 ? { distance: 4, sides: ['all'] } : careful > 0.4 ? { distance: 4, sides: sides.slice(1, 3) } : null;
  const order = h.role === 'farmer' ? ['gardens', 'barrels', 'wall', 'gates', 'traps', 'outer'] : careful > 0.55 ? ['wall', 'gates', 'traps', 'outer', 'barrels', 'gardens'] : p.boldness > 0.65 ? ['wall', 'gates', 'towers', 'gardens', 'barrels', 'traps'] : ['wall', 'gates', 'barrels', 'gardens', 'traps', 'outer'];
  const why = careful > 0.55 ? 'traps and barricades all round, we cannot be careful enough' : p.boldness > 0.65 ? 'a tight wall we can hold, towers, and we hit back' : h.role === 'farmer' ? 'food first, the wall round it' : 'a sound wall first, the rest after';
  for (let less = 0; less <= 10; less++) { // a plot nothing of this size fits into: a metre narrower
    const W = Math.max(24, wide - less), x0 = -Math.round(W / 2) + aside, x1 = x0 + W, back = Math.max(deep + 3, half - W - front - Math.max(0, less - (wide - 24)));
    // counted into the garden: -front is the line at the lane, `back` the far end; turned round for a garden in the north
    let corners = [[x0, -front], [x1, -front], [x1, back], [x0, back]];
    if (r(3) < 0.4 && W >= 30 && back >= deep + 4) { // a corner left out: the wall around the house, not around the empty yard
      const e = r(4) < 0.5 ? 1 : -1, nx = Math.min((e > 0 ? x1 - core.x1 : core.x0 - x0) - 1, 4 + Math.round(r(5) * 3)), nz = Math.min(back - deep - 1, 3 + Math.round(r(6) * 3));
      if (nx >= 3 && nz >= 3) corners = e > 0 ? [[x0, -front], [x1, -front], [x1, back - nz], [x1 - nx, back - nz], [x1 - nx, back], [x0, back]] : [[x0, -front], [x1, -front], [x1, back], [x0 + nx, back], [x0 + nx, back - nz], [x0, back - nz]];
    }
    const at = (k, a, b) => Math.round(a + r(k) * (b - a));
    const gates = doors.map((s, i) => (s === lane ? [at(`g${i}`, -8, 8), -front] : s === 'east' ? [x1, at(`g${i}`, 8, back - 3)] : s === 'west' ? [x0, at(`g${i}`, 8, back - 3)] : [at(`g${i}`, x0 + 4, x1 - 4), back]));
    const beds = [18.2, 21.6].flatMap((z) => [-3.4, 3.4, -6.7, 6.7].map((x) => [x, z]));
    const gardens = r(8) < 0.4 || back < 21 ? [] : beds; // none of their own: where defence.js finds room
    const towers = p.boldness > 0.6 ? [[x1 - 3, back - 3], [x0 + 3, back - 3]] : [];
    const turn = (l) => l.map(([x, z]) => [Math.round(x), Math.round(z) * g]);
    // the same rectangle, and round the houses they took; the gates move out onto that line
    let line = turn(corners), ways = turn(gates);
    if (more) {
      const own0 = clipToPlot(yard.plot, line);
      line = own0 && unionOutline([own0, ...more], yard.plot);
      if (!line) continue;
      ways = ways.map((q, i) => ontoLine(line, q, doors[i]));
    }
    const out = checkPlan({ wall: { corners: line, sides: ['all'], gates: ways, loopholes: careful > 0.5 ? 3 : 2 }, traps: { sides: trapSides, rows }, outer, gardens: turn(gardens), towers: turn(towers), order, why }, { yard, footprints });
    if (out.plan) return out.plan;
  }
  // round more than one house whatever holds them
  if (more) return checkPlan({ wall: { sides: ['all'], gates: [[0, -10 * g], [0, (deep + 3) * g]], loopholes: careful > 0.5 ? 3 : 2 }, traps: { sides: trapSides, rows }, outer, order, why }, { yard, footprints }).plan || null;
  return null;
}
// The plan there is with its wall led round every house as well, or null where that does not work out.
function extended(now, footprints, yard) {
  if (now.wall.sides && now.wall.sides.length < 4) return null;
  const line = unionOutline([now.wall.corners, ...coresOf(footprints).slice(1)], yard.plot);
  if (!line) return null;
  const gates = perimeterOf(now).gates.map((q) => ontoLine(line, [q.x, q.z], q.side));
  return checkPlan({ ...now, wall: { ...now.wall, corners: line, sides: ['all'], gates }, order: now.order.map((o) => `${o.step}${o.side ? ` ${o.side}` : ''}`), why: 'the wall we have, led round the house next door as well' }, { yard, footprints }).plan || null;
}
// A gate drawn on one side of a smaller outline, where the bigger one runs on that side.
function ontoLine(poly, [x, z], side) {
  const v = { north: [0, -1], south: [0, 1], west: [-1, 0], east: [1, 0] }[side], at = (d) => insidePoly(poly, x + v[0] * d + v[1] * 0.01, z + v[1] * d + v[0] * 0.01);
  let d = -0.5;
  while (!at(d) && d > -12) d--; // (it was cut back there)
  while (at(d) && d < 80) d++;
  return [x + v[0] * (d - 0.5), z + v[1] * (d - 0.5)];
}
