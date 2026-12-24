// Taking from the stores in secret, and running while somebody calls for help. The leader only knows
// what they saw themselves or what somebody reported; hearsay proves nothing. Whoever saw it decides
// once: keep quiet, say it to their face, tell a friend, or tell the leader. What may follow is in
// `allowed`: a proven theft can be punished step by step, running away only by a rule they agreed on.

import { SIM, dayOf } from '../../shared/longsimDefs.js';
import { PUNISH } from './politics.js';

const KEEP = 40, RECENT = SIM.DAY;
const MOST = [1, 3, 4, 5]; // severity allowed for the first, second, third theft, and from the fourth on
export const RULE_OF = { theft: 'theft', ran: 'desertion' };

export class Offences {
  constructor(sim) { this.sim = sim; this.list = []; this.ids = 1; this.lack = null; }

  // h did it. `saw`: names of who was looking. Returns the offence.
  add(kind, h, { what = '', saw = [] } = {}) {
    const sim = this.sim, boss = sim.boss(), o = { id: this.ids++, kind, who: h.name, t: sim.t, day: dayOf(sim.t), what, saw: [...saw], open: saw.filter((n) => n !== boss?.name), told: [], public: null, proven: false, settled: false };
    this.list.push(o); if (this.list.length > KEEP) this.list.shift();
    if (kind === 'theft') { if (!saw.length) this.lack = { what, by: h.name, t: sim.t }; for (const n of saw) sim.politics.remember(sim.byName(n), `${h.name} ${this.text(o)}`, { kind: 'stolen', about: [h.name] }); }
    if (boss && boss !== h && saw.includes(boss.name)) this._prove(o);
    return o;
  }
  text(o) { return o.kind === 'theft' ? `took ${o.what} from the stores in secret` : `ran and ${o.what}`; }
  count(h, kind) { return this.list.filter((o) => o.who === h.name && o.kind === kind && o.proven).length; }
  // What is proven against h and has had no consequence yet; a theft first.
  open(h) { const l = this.list.filter((o) => o.who === h.name && o.proven && !o.settled); return l.find((o) => o.kind === 'theft') || l[0] || null; }
  recent(kind) { return this.list.some((o) => o.kind === kind && (o.proven || o.public) && this.sim.t - o.t < RECENT * 1.5) || (kind === 'theft' && this.sim.t - (this.missed ?? -Infinity) < RECENT); }
  // The hardest punishment (its severity) the leader may give h for this theft.
  allowed(h) { return MOST[Math.min(MOST.length, Math.max(1, this.count(h, 'theft'))) - 1]; }
  mostText(h) { const s = this.allowed(h); return Object.values(PUNISH).find((p) => p.severity === s).text; }

  // Once a second: whoever saw something makes up their mind at their next free moment.
  tick() {
    const sim = this.sim;
    if (sim.state !== 'calm') return;
    for (const o of this.list) {
      if (!o.open.length || o.asking) continue;
      const w = sim.byName(o.open[0]);
      if (!w || !sim.byName(o.who)) { o.open.shift(); continue; }
      if (w.asleep || w.job?.urgent || w.mind === 'panic' || sim.t - o.t < 5) continue;
      this.witnessed(o, w);
      return;
    }
  }
  witnessed(o, w) {
    const sim = this.sim, done = (act) => { o.open = o.open.filter((n) => n !== w.name); if (sim.crew().includes(w)) this.act(w, o, act); };
    if (!sim.minds?.mayTalk()) { done(this.byCharacter(w, o)); return; }
    o.asking = true;
    sim.minds.witness(o, w).then((a) => { o.asking = false; done(a || this.byCharacter(w, o)); }).catch(() => { o.asking = false; done(this.byCharacter(w, o)); });
  }
  byCharacter(w, o) {
    const P = this.sim.politics, h = this.sim.byName(o.who), like = P.likes(w, h), p = w.persona, r = () => Math.random() * 0.2;
    const score = {
      quiet: 0.35 + like * 0.6 + (1 - p.strictness) * 0.3 + r(), confront: 0.2 + p.boldness * 0.45 + r(), friend: (this._friend(w, o) ? 0.35 : 0) + r(),
      report: p.strictness * 0.8 + ((w.trust ?? 50) - 50) / 100 - like * 0.5 + (this.sim.panic && h?.guilt?.heavy ? 0.4 : 0) + r(),
    };
    return Object.keys(score).sort((a, b) => score[b] - score[a])[0];
  }
  _friend(w, o) { const P = this.sim.politics; return this.sim.crew().filter((x) => x !== w && x.name !== o.who && !o.saw.includes(x.name) && P.likes(w, x) > 0.3).sort((a, b) => P.likes(w, b) - P.likes(w, a))[0] || null; }
  act(w, o, what) {
    const T = this.sim.talks, boss = this.sim.boss(), friend = this._friend(w, o);
    if (what === 'confront') T.unsaid(w, { kind: o.kind === 'ran' ? 'ran' : 'theft', about: o.who });
    else if (what === 'friend' && friend) T.unsaid(w, { kind: 'rumour', about: o.who, to: friend.name });
    else if (what === 'report') { if (boss && boss.name !== o.who && boss !== w) T.unsaid(w, { kind: 'report', about: o.who, to: boss.name }); else if (!o.public) o.public = w.name; } // nobody to tell it to: told to all by the fire
  }

  // After a talk (talks.js): a said to b what they came for.
  talked(a, b, r) {
    // they had it out between the two of them: nothing left to decide for whoever saw it
    if (r.kind === 'ran' || r.kind === 'theft') for (const o of this.list) if (o.who === r.about && o.kind === (r.kind === 'ran' ? 'ran' : 'theft')) o.open = o.open.filter((n) => n !== a.name && n !== b.name);
    if (r.kind !== 'report' && r.kind !== 'rumour') return;
    const o = this.list.filter((x) => x.who === r.about && !x.settled && x.saw.includes(a.name)).at(-1);
    if (!o) return;
    this.sim.politics.remember(b, `${o.who} ${this.text(o)}`, { kind: 'heard', w: 6, from: a.name, about: [o.who] });
    if (r.kind === 'report') this.report(a, o); else this.heard(b, o.who, o.kind);
  }
  heard(b, who, kind) { const o = this.list.filter((x) => x.who === who && (kind === undefined || x.kind === (kind === 'stolen' ? 'theft' : kind === 'leftAlone' ? 'ran' : kind))).at(-1); if (o && !o.told.includes(b.name)) o.told.push(b.name); }
  // w tells the leader. Only who saw it themselves proves it.
  report(w, o) {
    const sim = this.sim, P = sim.politics, boss = sim.boss(), h = sim.byName(o.who);
    if (!boss || boss.name === o.who) return;
    if (!o.told.includes(boss.name)) o.told.push(boss.name);
    if (!o.saw.includes(w.name)) return;
    if (h) { P.remember(h, `${w.name} told ${boss.name} that you ${this.text(o)}`, { kind: 'reported', about: [w.name] }); P.bond(h, w.name, -0.3); }
    for (const x of sim.crew()) {
      if (x === w || x === h) continue;
      if (h && P.likes(x, h) > 0.3) P.bond(x, w.name, -0.1); else if (x.persona.strictness > 0.6) P.bond(x, w.name, 0.08);
    }
    sim.log('feeling', `${w.name} told ${boss.name}: ${o.who} ${this.text(o)}.`, w);
    this._prove(o);
  }
  _prove(o) {
    const sim = this.sim, P = sim.politics, boss = sim.boss(), h = sim.byName(o.who);
    if (o.proven) return;
    o.proven = true; P.trouble = sim.t;
    const rule = sim.rules.has(RULE_OF[o.kind]);
    if (rule && boss && h) { // the rule decides, not the leader; as hard as another rule allows
      const cap = sim.rules.has('punishCap'), most = PUNISH[cap?.x]?.severity ?? 5, how = PUNISH[rule.x].severity <= most ? rule.x : cap.x;
      P.punish(boss, h, how, `the rule: ${rule.text}`, { rule: true, offence: o });
    } else if (boss) sim.minds?.urge(`${o.who} ${this.text(o)}`);
  }
  // The evening: what was not reported because nobody leads is said in front of everybody.
  fire() {
    const sim = this.sim;
    for (const o of this.list) {
      if (!o.public || o.aired) continue;
      o.aired = true; sim.politics.trouble = sim.t;
      sim.log('feeling', `${o.public} says it by the fire, in front of everybody: ${o.who} ${this.text(o)}.`, sim.byName(o.public));
      for (const x of sim.crew()) if (x.name !== o.who && !o.saw.includes(x.name)) sim.politics.remember(x, `${o.who} ${this.text(o)}`, { kind: 'heard', w: 6, from: o.public, about: [o.who] });
    }
  }
  // Somebody put the stores in order and counted.
  counted(h) {
    const sim = this.sim, L = this.lack;
    if (!L || h.name === L.by) return;
    this.lack = null; this.missed = sim.politics.trouble = sim.t;
    for (const x of sim.crew()) if (x.name !== L.by) sim.politics.remember(x, `somebody took ${L.what} from the stores, and nobody knows who`, { kind: 'stolen', about: [] });
    sim.log('feeling', `${h.name} counted the stores: ${L.what} is missing, and nobody knows who took it.`, h);
  }
  // For the leader's prompt: what is proven and what they may do about it.
  words() {
    const sim = this.sim;
    return this.list.filter((o) => o.proven && !o.settled && sim.byName(o.who)).map((o) => `${o.who} ${this.text(o)} (day ${o.day}; ${o.kind === 'theft' ? `you may punish it with at most ${this.mostText(sim.byName(o.who))}` : 'no punishment without a rule about running away, you may propose one'})`).join('; ');
  }

  save() { return { list: this.list.map(({ asking, ...o }) => o), ids: this.ids, lack: this.lack, missed: this.missed ?? null }; }
  restore(s) { if (s) Object.assign(this, { list: s.list || [], ids: s.ids || 1, lack: s.lack || null, missed: s.missed ?? undefined }); }
}
