// The rules the settlement gives itself: at most five, each agreed on by everybody. Anybody
// may propose one (by the fire in the evening, or the leader in a decision); then they talk
// it over round by round: everybody agrees or says what they would change, the proposer
// rewrites it, until all agree or four rounds are used up. A rule is words the models read in
// every prompt; where it says something the game can make true, it is read as one of
// RULE_KINDS and the code holds everybody to it. No rule can stop eating, drinking, bandaging
// or defending: such a rule stays words.

import { SIM, dayOf } from '../../shared/longsimDefs.js';
import { PUNISH } from './politics.js';

export const MAX_RULES = 5, ROUNDS = 4, AGAIN = SIM.DAY * 2;
export const RULE_KINDS = {
  curfew: 'nobody is sent outside the walls at night',
  buddies: 'nobody goes looting alone: a second person goes along',
  watch: 'at least N on watch at night',
  punishCap: 'no punishment harder than X',
  punishLadder: 'who refuses N times gets X, by the rule',
  term: 'a new election every N days',
  planVote: 'a new defence plan needs N% of the votes',
  theft: 'whoever takes from the stores in secret gets X',
  desertion: 'whoever leaves somebody behind gets X',
  sharedRations: 'when the food lasts less than N days, everybody eats half',
};
const WORDS = { once: 1, one: 1, twice: 2, two: 2, three: 3, thrice: 3, four: 4, five: 5, six: 6, seven: 7, ten: 10 };
const numberIn = (t) => { const m = /\b(\d+|once|one|twice|two|three|thrice|four|five|six|seven|ten)\b/i.exec(t); return m ? (WORDS[m[1].toLowerCase()] ?? +m[1]) : null; };
const HOW = (t) => (/banish|send (them )?away|out of the (camp|settlement)/i.test(t) ? 'banish' : /gun|weapon|disarm/i.test(t) ? 'disarm' : /ration|half (the )?food|less food/i.test(t) ? 'rations' : /watch|guard/i.test(t) ? 'watch' : /warn/i.test(t) ? 'warning' : null);

// What keeps them alive is never forbidden by a rule.
export const forbidsSurvival = (text) => /\b(no|nobody|never|not)\b.*\b(eat|eats|drink|drinks|bandage|treat|defend|fight|shoot)/.test(String(text || '').toLowerCase());

// What the code can make of a rule, without a model: { kind, n, x } or kind null (words only).
export function readRule(text) {
  const t = String(text || '').toLowerCase();
  // what keeps them alive is never forbidden by a rule
  if (forbidsSurvival(t)) return { kind: null };
  // "no punishment harder than a warning", "nobody is banished for refusing": a cap, never the punishment itself
  if (/no punishment harder than|at most (a )?(warning|watch|ration)/.test(t)) return { kind: 'punishCap', x: HOW(t.split(/harder than|at most/)[1] || '') || 'watch' };
  // what follows theft or running away (offences.js), unless it says what does NOT follow
  if (!/\b(no|nobody|no one|never|not)\b/.test(t) && HOW(t)) {
    if (/\b(steal|steals|stole|stealing|thief|thieves|theft)\b|\btakes?\b.*\b(stores?|secret)\b/.test(t)) return { kind: 'theft', x: HOW(t) };
    if (/\bruns?\b.*\b(away|off|behind)\b|\bleaves?\b.*\bbehind\b|\b(deserts?|desertion|abandons?)\b/.test(t)) return { kind: 'desertion', x: HOW(t) };
  }
  const banned = /\b(no|nobody|no one|never|not)\b/.test(t) && HOW(t);
  if (banned && banned !== 'warning') return { kind: 'punishCap', x: Object.keys(PUNISH).find((k) => PUNISH[k].severity === PUNISH[banned].severity - 1) };
  if (/refus/.test(t) && HOW(t)) return { kind: 'punishLadder', n: Math.max(2, Math.min(5, numberIn(t) || 2)), x: HOW(t) };
  if (/(outside|out of|beyond) the (walls?|gate)|curfew/.test(t) && /night|dark/.test(t)) return { kind: 'curfew' };
  if (/alone/.test(t) && /loot|search|out/.test(t) || /in pairs|two together/.test(t)) return { kind: 'buddies' };
  if (/on watch|keep watch|guard/.test(t) && /night/.test(t) && numberIn(t)) return { kind: 'watch', n: Math.max(1, Math.min(3, numberIn(t))) };
  if (/(leader|elect|choose)/.test(t) && /every/.test(t) && numberIn(t)) return { kind: 'term', n: Math.max(2, Math.min(10, numberIn(t))) };
  if (/plan/.test(t) && /(all|every|everybody|unanim|%|percent|quarters|most)/.test(t)) return { kind: 'planVote', n: /all|every|unanim/.test(t) ? 100 : /three quarters|75/.test(t) ? 75 : /two thirds/.test(t) ? 67 : Math.max(50, Math.min(100, (/(\d+)\s*(%|percent)/.exec(t) || [])[1] | 0 || 60)) };
  if (/food|ration/.test(t) && /half/.test(t)) return { kind: 'sharedRations', n: Math.max(1, Math.min(4, numberIn(t) || 2)) };
  return { kind: null };
}

// What the game reads a rule as, in words ('' for a rule that stays words).
export const ruleReads = (r) => (r?.kind ? RULE_KINDS[r.kind].replace('N', r.n).replace('X', PUNISH[r.x]?.text || r.x) : '');

export class Rules {
  constructor(sim) { this.sim = sim; this.list = []; this.talk = null; this.done = []; this.failed = []; this.ids = 1; }

  has(kind) { return this.list.find((r) => r.kind === kind) || null; }
  words() { return this.list.map((r, i) => `${i + 1}. ${r.text}`).join(' '); }

  // A proposal: a new rule, rule n changed (replace) or dropped (drop). Null, or why not.
  propose(by, { text = '', replace = null, drop = null } = {}) {
    const sim = this.sim;
    text = String(text || '').replace(/[<>`]/g, '').replace(/\s+/g, ' ').trim().slice(0, 160);
    if (this.talk) return 'they are already talking about a rule';
    if (drop != null && !this.list[drop - 1]) return `there is no rule ${drop}`;
    if (replace != null && !this.list[replace - 1]) return `there is no rule ${replace}`;
    if (drop == null && !text) return 'a rule needs words';
    if (drop == null && replace == null && this.list.length >= MAX_RULES) return 'there are five rules already: say which one it replaces';
    const again = this.failed.find((f) => f.text.toLowerCase() === text.toLowerCase() && sim.t - f.t < AGAIN);
    if (again) return 'they could not agree on that two days ago: not again yet';
    this.talk = { by: by.name, text: drop != null ? `drop rule ${drop}: ${this.list[drop - 1].text}` : text, replace, drop, round: 1, answers: [], history: [], started: sim.t, ready: false };
    sim.log('politics', `${by.name} proposes a rule${replace != null ? ` instead of rule ${replace}` : ''}: "${this.talk.text}" Everybody has to agree.`, by);
    this._ask();
    return null;
  }

  // A proposal from by the fire or from a model: one discussion a day at most, every round costs a call each.
  proposeToday(by, o) {
    if (this.proposedDay === dayOf(this.sim.t)) return 'they talked about a rule today already: tomorrow';
    const no = this.propose(by, o);
    if (!no) this.proposedDay = dayOf(this.sim.t);
    return no;
  }

  // Everybody says what they think of the rule as it stands now.
  _ask() {
    const sim = this.sim, talk = this.talk, voters = sim.crew();
    if (sim.minds && !sim.minds.offline && sim.minds.spare()) {
      sim.minds.ruleRound(talk, voters).then((l) => { if (this.talk === talk) this.answer(voters.map((v, i) => l?.[i] || this.instinctAnswer(v, talk))); }).catch(() => { if (this.talk === talk) this.answer(voters.map((v) => this.instinctAnswer(v, talk))); });
    } else this.answer(voters.map((v) => this.instinctAnswer(v, talk)));
  }
  answer(list) { if (!this.talk) return; this.talk.answers = list.filter(Boolean); this.talk.ready = true; }

  // Once a second: a round whose answers are in is settled.
  tick() {
    const sim = this.sim, talk = this.talk;
    if (!talk || !talk.ready || talk.rewriting) return;
    talk.ready = false;
    const alive = new Set(sim.crew().map((h) => h.name)), answers = talk.answers.filter((a) => alive.has(a.who));
    talk.history.push({ round: talk.round, text: talk.text, answers });
    const no = answers.filter((a) => !a.agree);
    sim.log('politics', `Rule, round ${talk.round}: "${talk.text}" ${no.length ? `${no.map((a) => `${a.who}: "${a.text}"`).join(' ')}` : 'Everybody agrees.'}`, sim.byName(talk.by), { answers });
    for (const a of answers) for (const b of answers) if (a !== b && a.who < b.who) { const x = sim.byName(a.who), y = sim.byName(b.who); if (x && y) sim.politics.relate(x, y, a.agree === b.agree ? 'sameVote' : 'otherVote'); }
    if (!no.length) { this._adopt(talk); return; }
    if (talk.round >= ROUNDS) { this._fail(talk); return; }
    // the proposer rewrites it to meet the objections
    const by = sim.byName(talk.by) || sim.crew()[0], next = (text) => { if (this.talk !== talk) return; talk.rewriting = false; talk.text = String(text || this.instinctRewrite(talk.text, no)).slice(0, 160); talk.round++; this._ask(); };
    if (sim.minds && !sim.minds.offline && sim.minds.spare()) { talk.rewriting = true; sim.minds.ruleRewrite(talk, by, no).then(next).catch(() => next(null)); }
    else next(null);
  }

  _adopt(talk) {
    const sim = this.sim, by = sim.byName(talk.by);
    this.talk = null;
    if (talk.drop != null) {
      const [old] = this.list.splice(talk.drop - 1, 1);
      this.done.push({ ...old, ended: dayOf(sim.t), how: 'dropped' });
      sim.log('politics', `They drop rule ${talk.drop}: "${old.text}"`, by);
      return;
    }
    const finish = (read) => {
      const r = { id: `r${this.ids++}`, text: talk.text, ...read, by: talk.by, day: dayOf(sim.t), rounds: talk.round };
      if (talk.replace != null) { const [old] = this.list.splice(talk.replace - 1, 1, r); this.done.push({ ...old, ended: dayOf(sim.t), how: 'replaced' }); } else this.list.push(r);
      for (const h of sim.crew()) if (h !== by) { sim.politics.remember(h, `you all agreed on a rule: ${talk.text}`, { kind: 'rule' }); if (by) sim.politics.relate(h, by, 'sameVote'); }
      sim.log('politics', `A rule, agreed by everybody${talk.round > 1 ? ` after ${talk.round} rounds` : ''}: "${r.text}"${r.kind ? ` (the game reads it as: ${ruleReads(r)})` : ''}`, by);
    };
    const own = readRule(talk.text);
    // a model may read more into it than the plain reading; whatever it says, survival stays out
    if (!own.kind && sim.minds && !sim.minds.offline && sim.minds.spare()) sim.minds.ruleJudge(talk.text).then((k) => finish(k && RULE_KINDS[k.kind] && !forbidsSurvival(talk.text) ? k : own)).catch(() => finish(own));
    else finish(own);
  }
  _fail(talk) {
    this.talk = null;
    this.failed.push({ text: talk.text, t: this.sim.t });
    if (this.failed.length > 20) this.failed.shift();
    this.sim.log('politics', `No agreement on "${talk.text}" after ${talk.round} rounds. It is dropped for now.`, this.sim.byName(talk.by));
  }

  // ---- without a model: proposals, answers and rewrites by character ----
  // At dusk, after trouble (or now and then), the one whose character asks for it most
  // proposes the rule they would want.
  council() {
    const sim = this.sim, P = sim.politics, crew = sim.crew();
    if (this.talk || crew.length < 2 || this.proposedDay === dayOf(sim.t)) return;
    if (!(P.trouble !== undefined && sim.t - P.trouble < SIM.DAY) && Math.random() > 0.2) return;
    const offers = [
      [(h) => h.persona.strictness, 'Who refuses twice keeps the night watch.'],
      [(h) => 1 - h.persona.strictness, 'Nobody is ever banished.'],
      [(h) => 1 - h.persona.boldness, 'Nobody goes outside the walls at night.'],
      [(h) => (h.role === 'scout' ? 0.6 : 0.3) + (1 - h.persona.boldness) * 0.3, 'Nobody goes looting alone.'],
      [(h) => 1 - h.persona.ambition, 'We choose our leader again every four days.'],
      [(h) => (h.role === 'farmer' ? 0.7 : 0.3), 'When the food lasts less than two days, everybody eats half.'],
      [(h) => (h.role === 'guard' ? 0.7 : 0.3), 'At least two on watch at night.'],
      ...(sim.offences.recent('theft') ? [[(h) => 0.8 + h.persona.strictness, 'Whoever steals from the stores gets half rations.']] : []),
      ...(sim.offences.recent('ran') ? [[(h) => 0.8 + h.persona.strictness, 'Whoever runs and leaves somebody behind keeps the night watch.']] : []),
    ].filter(([, t]) => { const k = readRule(t).kind; return !this.has(k) && !this.failed.some((f) => f.text === t && sim.t - f.t < AGAIN); });
    if (!offers.length) return;
    let best = null, bs = -1;
    for (const h of crew) for (const [score, text] of offers) { const v = score(h) + Math.random() * 0.2; if (v > bs) { bs = v; best = [h, text]; } }
    const replace = this.list.length >= MAX_RULES ? 1 : null;
    this.proposeToday(best[0], { text: best[1], replace });
  }
  instinctAnswer(h, talk) {
    const by = this.sim.byName(talk.by), r = readRule(talk.text), p = h.persona, likes = by && by !== h ? this.sim.politics.likes(h, by) : 1;
    if (h === by) return { who: h.name, agree: true, text: 'my proposal' };
    const n = r.n ?? numberIn(talk.text);
    let want = null; // what they would have instead
    if (r.kind === 'punishLadder') { const soft = p.strictness < 0.4 && n < 4 ? n + 1 : p.strictness > 0.7 && n > 2 ? n - 1 : null; if (soft !== null && soft !== n) want = [n, soft]; else if (p.strictness < 0.3 && ['disarm', 'banish', 'rations'].includes(r.x)) return { who: h.name, agree: false, text: 'a night watch, not more' }; }
    if ((r.kind === 'theft' || r.kind === 'desertion') && p.strictness < 0.3 && ['disarm', 'banish', 'rations'].includes(r.x) && talk.round < 3 && likes < 0.5) return { who: h.name, agree: false, text: 'a warning is enough the first time' };
    if (r.kind === 'curfew' && p.boldness > 0.7 && likes < 0.3) return { who: h.name, agree: false, text: 'and who fetches the wood in winter? only after midnight' };
    if (r.kind === 'term' && p.loyalty > 0.7 && n < 4) want = [n, n + 1];
    if (r.kind === 'planVote' && n === 100 && p.boldness > 0.7) want = [100, 75];
    if (want && talk.round < 3 && likes < 0.5) return { who: h.name, agree: false, text: `${want[1]}, not ${want[0]}` };
    return { who: h.name, agree: true, text: 'agreed' };
  }
  // "three times, not twice": the first in place of the second; otherwise the rule stays and
  // the round is taken again.
  instinctRewrite(text, objections) {
    let out = text;
    for (const o of objections) {
      const m = /^(.+?),?\s+not\s+(.+?)[.!]?$/i.exec(String(o.text || '').trim());
      if (m && new RegExp(`\\b${m[2].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(out)) out = out.replace(new RegExp(`\\b${m[2].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i'), m[1]);
      else if (m && /^\d+$/.test(m[1]) && numberIn(out) !== null) out = out.replace(/\b(\d+|once|one|twice|two|three|thrice|four|five|six|seven|ten)\b/i, (w) => (/^(once|twice|thrice)$/i.test(w) ? `${m[1]} times` : m[1]));
    }
    return out;
  }

  save() { return { list: this.list, talk: this.talk && { ...this.talk, rewriting: false }, done: this.done.slice(-20), failed: this.failed, ids: this.ids, proposedDay: this.proposedDay }; }
  // A discussion saved halfway goes on: a round waiting for answers is asked again, one waiting
  // for its rewrite is rewritten by instinct (the model that was asked is gone with the restart).
  restore(o) {
    if (!o) return;
    Object.assign(this, { list: o.list || [], talk: o.talk || null, done: o.done || [], failed: o.failed || [], ids: o.ids || 1, proposedDay: o.proposedDay });
    const t = this.talk;
    if (!t || t.ready) return;
    const last = t.history.at(-1);
    if (last?.round === t.round) { t.text = String(this.instinctRewrite(t.text, last.answers.filter((a) => !a.agree))).slice(0, 160); t.round++; }
    t.answers = []; this._ask();
  }
}
