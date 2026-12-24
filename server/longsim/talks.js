// They talk to each other. Two who are close and have a reason stand still, turned to each other, and
// each says a line or two: with their own models while there are calls to spare, else it is one plain
// sentence in the log. What comes of it is settled here: with their words each takes a stance from a
// fixed list, and it only counts for whoever took it. Nobody forgives or promises for the other.
// Also here: what somebody still has to say to somebody (`h.unsaid`), promises (`h.owes`), and the
// evening after a death (`sim.vigil`).

import { SIM, dayOf, phaseOf, pastOf } from '../../shared/longsimDefs.js';
import { dist } from '../combat.js';
import { stopWalking } from '../humanNav.js';
import { floorsApart } from '../floors.js';
import { makeJob } from './jobs.js';
import { propose, URGENT, SELF_CARE } from './autopilot.js';

export const STANCES = ['warmer', 'colder', 'forgive', 'promise', 'tell', 'comfort', 'nothing'];
export const PROMISES = ['stand', 'cigarettes', 'watch'];
const NEAR = 4, REST = 90, PAIR = SIM.DAY / 2, LONG = 40, SHORT = 9; // m; s between two talks of one person, of one pair; s one lasts at most, and without a model
const UNSAID = 4, KEPT = SIM.DAY * 2, CALM = 40, EVENING = 0.66;
const alive = (e) => e && !e.dead && e.hp > 0;
// `w`: how much it matters. From HEAVY on they do not wait for half a day to pass, and take four lines.
const WEIGHT = { ran: 9, saved: 8, theft: 7, promiseKept: 7, promiseBroken: 8, report: 8, rumour: 7, death: 6, lowFriend: 5, meal: 3, watch: 2, fire: 2, work: 1 }, HEAVY = 7;
const RUMOURS = ['ran', 'leftAlone', 'stolen', 'saved', 'promiseBroken', 'promiseKept', 'punished', 'reported', 'refused', 'heard'];

// What somebody remembers in the second person, as they would tell it themselves.
export const inOwnWords = (t) => String(t).replace(/\bYou were\b/g, 'I was').replace(/\byou were\b/g, 'I was').replace(/\b(you) are\b/gi, 'I am')
  .replace(/\b(through|behind|to|with|for|than|at|hits|left|banished|punished|on) you\b/gi, '$1 me').replace(/\byours\b/gi, 'mine').replace(/\byour\b/g, 'my').replace(/\bYour\b/g, 'My').replace(/\byou\b/gi, 'I');

export class Talks {
  constructor(sim) { this.sim = sim; this.now = []; this.pairs = new Map(); }
  join(h) { h.unsaid = h.unsaid || []; h.owes = h.owes || []; }

  // Something h has to say to somebody. `to`: whom, when it is not whoever it is about.
  unsaid(h, { kind, about, to = null }) {
    this.join(h);
    if (h.unsaid.some((u) => u.kind === kind && u.about === about && u.to === to)) return;
    h.unsaid.push({ kind, about, to, t: this.sim.t });
    if (h.unsaid.length > UNSAID) h.unsaid.shift();
  }
  of(h) { return this.now.find((k) => k.a === h.id || k.b === h.id) || null; }
  _two(k) { const w = this.sim.world.humans; return [w.get(k.a), w.get(k.b)]; }

  // Why a would talk to b just now, or null.
  reason(a, b) {
    const sim = this.sim, P = sim.politics;
    const u = (a.unsaid || []).filter((x) => (x.to || x.about) === b.name).sort((x, y) => WEIGHT[y.kind] - WEIGHT[x.kind])[0];
    if (u) return { kind: u.kind, about: u.about, w: WEIGHT[u.kind] || 5 };
    const died = (sim.dead || []).filter((d) => dayOf(sim.t) - d.day <= 1).at(-1);
    if (died && a.grief?.name === died.name && !(a.spoke?.[died.name] > 1)) return { kind: 'death', about: died.name, w: WEIGHT.death };
    if (b.mood < 38 && P.likes(a, b) > 0.3) return { kind: 'lowFriend', about: b.name, w: WEIGHT.lowFriend };
    if (sim.t - (a.ateAt ?? -Infinity) < 120 && sim.t - (b.ateAt ?? -Infinity) < 120) return { kind: 'meal', about: null, w: WEIGHT.meal };
    if (a.job?.do === 'guard' && b.job?.do === 'guard') return { kind: 'watch', about: null, w: WEIGHT.watch };
    if (phaseOf(sim.t) > 0.62 && phaseOf(sim.t) < 0.95 && [a, b].every((h) => ['rest', 'cook', 'guard', 'organize'].includes(h.job?.do))) return { kind: 'fire', about: null, w: WEIGHT.fire };
    if (a.job && b.job && !a.job.personal && !b.job.personal) return { kind: 'work', about: null, w: WEIGHT.work }; // side by side, each at their own
    return null;
  }
  reasonOf(kind, about) { return { kind, about, w: WEIGHT[kind] || 5 }; }
  _free(h) {
    const foe = h.foe && this.sim.world.zombies.get(h.foe);
    return alive(h) && !h.asleep && !h.bleeding && h.mind !== 'panic' && !this.of(h) && !(alive(foe) && !this.sim.wallBetween(h, foe))
      && !(h.job && (SELF_CARE.includes(h.job.do) && h.job.do !== 'rest' || h.job.out || h.job.urgent || h.job.do === 'vigil'));
  }
  // `sent`: one of them came for this (personal.js): neither has to have been silent for a while.
  begin(a, b, reason, { sent = false } = {}) {
    const sim = this.sim, w = sim.world;
    if (!reason || a === b || sim.state !== 'calm' || sim.expected() < CALM || !this._free(a) || !this._free(b)) return false;
    if (dist(a.x, a.z, b.x, b.z) > NEAR || floorsApart(w, a, b) || w.losBlocked(a.x, (a.y ?? 0) + 1.5, a.z, b.x, (b.y ?? 0) + 1.5, b.z)) return false;
    if (!sent && [a, b].some((h) => sim.t - (h.talkedAt ?? -Infinity) < REST)) return false;
    if (reason.w < HEAVY && !sent && sim.t - (this.pairs.get(key(a, b)) ?? -Infinity) < PAIR) return false;
    // blood, hunger, holes; as far as they can do anything about it. What they carry is for their work, equipment can wait ten seconds
    if ([a, b].some((h) => propose(sim, h).some((p) => p.score >= URGENT && !['store', 'gear'].includes(p.spec.do) && !makeJob(sim, h, p.spec).no))) return false;
    const k = { a: a.id, b: b.id, reason, lines: [], said: {}, t0: sim.t, model: false, done: false, denies: [a, b].find((h) => this.denies(h, h === a ? b : a, reason))?.name || null };
    this.now.push(k); this.pairs.set(key(a, b), sim.t);
    for (const h of [a, b]) { stopWalking(h); h.talkedAt = sim.t; }
    if (sim.minds?.mayTalk() && !this.now.some((o) => o !== k && o.model)) { k.model = true; this._speak(k, a, b).catch(() => {}).finally(() => { k.done = true; }); }
    return true;
  }
  // Two lines, four when something came of the first two or it matters.
  async _speak(k, a, b) {
    for (let i = 0; i < 4; i++) {
      if (i === 2 && k.reason.w < HEAVY && !Object.values(k.said).some((s) => s && s.act !== 'nothing')) return;
      const [h, o] = i % 2 ? [b, a] : [a, b], line = await this.sim.minds.talkLine(h, o, k);
      if (!this.now.includes(k) || !line) return;
      k.lines.push({ who: h.name, text: line.text });
      if (line.stance && (line.stance.act !== 'nothing' || !k.said[h.name])) k.said[h.name] = line.stance;
      this.sim.world.events.push({ kind: 'say', id: h.id, text: line.text.length > 60 ? `${line.text.slice(0, 58)}…` : line.text });
    }
  }
  end(k, settle = true) {
    if (!this.now.includes(k)) return;
    this.now = this.now.filter((o) => o !== k);
    const [a, b] = this._two(k);
    for (const h of [a, b]) if (h) h.talkedAt = this.sim.t;
    if (!settle || !alive(a) || !alive(b)) return;
    const said = {};
    for (const [h, o] of [[a, b], [b, a]]) said[h.name] = k.said[h.name] || this.stanceByCharacter(h, o, k.reason);
    const came = this.settle(a, b, k.reason, said, k.denies);
    this.sim.tally('talks');
    this.sim.log('talk', `${a.name} and ${b.name} talked ${this.topic(a, b, k.reason)}. ${came}`, null, k.lines.length ? { lines: k.lines, outcome: came } : null);
  }
  stop() { for (const k of [...this.now]) this.end(k, false); if (this.sim.vigil) Object.assign(this.sim.vigil, { on: null, spoken: false }); }

  // Once a second.
  tick() {
    const sim = this.sim, crew = sim.crew();
    for (const k of [...this.now]) {
      const [a, b] = this._two(k), foe = (h) => { const z = h.foe && sim.world.zombies.get(h.foe); return alive(z) && !sim.wallBetween(h, z); };
      if (![a, b].every((h) => alive(h) && !h.asleep && !h.bleeding && h.mind !== 'panic' && !foe(h)) || sim.state !== 'calm' || dist(a.x, a.z, b.x, b.z) > NEAR + 2) this.end(k, false);
      else if (k.model ? k.done || sim.t - k.t0 > LONG : sim.t - k.t0 > SHORT) this.end(k);
    }
    for (const h of crew) if (h.unsaid?.length) h.unsaid = h.unsaid.filter((u) => sim.t - u.t < KEPT);
    this._promises();
    if (sim.vigil) this._vigil();
    if (sim.state !== 'calm' || sim.vigil?.on || sim.expected() < CALM) return;
    const free = crew.filter((h) => h.job && this._free(h));
    for (let i = 0; i < free.length; i++) for (let j = i + 1; j < free.length; j++) {
      const [a, b] = [free[i], free[j]];
      if (dist(a.x, a.z, b.x, b.z) > NEAR) continue;
      const p = this.reason(a, b), q = this.reason(b, a);
      if ((p || q) && (!q || (p && p.w >= q.w) ? this.begin(a, b, p) : this.begin(b, a, q))) return;
    }
  }

  // ---- what comes of it ----

  // Does h deny it? Decided here, before anybody is asked; the model is only told to.
  denies(h, other, r) {
    if (!['ran', 'theft'].includes(r?.kind) || r.about !== h.name) return false;
    const boss = this.sim.boss(), p = 0.45 - h.persona.loyalty * 0.4 - this.sim.politics.likes(h, other) * 0.3 + (boss && boss !== h && boss.persona.strictness > 0.6 ? 0.15 : 0) + (h.guilt?.heavy ? 0.15 : 0);
    return Math.random() < p;
  }
  stanceByCharacter(h, o, r) {
    const L = this.sim.politics.likes(h, o), p = h.persona, roll = Math.random(), mine = r.about === h.name;
    const kind = () => (this.sim.feelings.craves(o) && !this.sim.feelings.craves(h) ? 'cigarettes' : o.punished?.how === 'watch' || o.rest < 35 ? 'watch' : 'stand');
    switch (r.kind) {
      case 'ran': case 'theft': case 'promiseBroken':
        if (mine) return roll < 0.35 + p.loyalty * 0.4 ? { act: 'promise', kind: 'stand' } : { act: roll < 0.85 ? 'warmer' : 'nothing' };
        return { act: roll < 0.35 + L * 0.5 + p.loyalty * 0.4 - p.strictness * 0.35 - (o.guilt?.heavy ? 0.3 : 0) ? 'forgive' : 'colder' };
      case 'saved': case 'promiseKept': return { act: mine && roll < 0.4 ? 'nothing' : 'warmer' };
      case 'report': case 'rumour': return { act: mine ? 'nothing' : 'warmer' };
      case 'death': return { act: h.mood >= o.mood ? 'comfort' : roll < 0.5 ? 'tell' : 'warmer' };
      case 'lowFriend': return mine ? { act: roll < 0.5 ? 'tell' : 'warmer' } : { act: 'comfort' };
      default:
        if (L < -0.3) return { act: roll < 0.4 ? 'colder' : 'nothing' };
        return roll < 0.25 ? { act: 'tell' } : roll < 0.33 ? { act: 'promise', kind: kind() } : roll < 0.75 ? { act: 'warmer' } : { act: roll < 0.8 && L < 0.1 ? 'colder' : 'nothing' };
    }
  }
  // Carries the stances out, each for its speaker only. `denies`: the name of whoever denied it.
  // Returns what came of it, in words.
  settle(a, b, r, said, denies = null) {
    const out = [], P = this.sim.politics;
    for (const [h, o] of [[a, b], [b, a]]) {
      const s = said[h.name];
      if (denies === o.name) {
        const saw = h.memory.some((m) => !m.from && ['ran', 'leftAlone', 'stolen'].includes(m.kind) && m.about.includes(o.name));
        if (!saw) P.remember(h, r.kind === 'theft' ? 'I took nothing from the stores' : 'I did not run', { kind: 'denied', from: o.name, about: [o.name], lie: true });
        else if (!s || s.act !== 'colder') { P.bond(h, o.name, -0.12); this.sim.feelings.feel(h, 'badTalk'); out.push(`${o.name} denied it, and ${h.name} knows better.`); if (!s || ['warmer', 'nothing', 'forgive'].includes(s.act)) continue; }
      }
      if (s) this._apply(h, o, r, s, out);
      h.unsaid = (h.unsaid || []).filter((u) => (u.to || u.about) !== o.name || u.kind !== r.kind);
      if (r.kind === 'death') h.spoke = { [r.about]: (h.spoke?.[r.about] || 0) + 1 };
    }
    this.sim.offences?.talked(a, b, r);
    const act = (h) => said[h.name]?.act, both = (x) => act(a) === x && act(b) === x && !out.some((l) => /denied it/.test(l));
    if (both('warmer')) return ['They are closer.', ...out.filter((x) => !/likes/.test(x))].join(' ');
    if (both('colder')) return 'They parted in anger.';
    return [...new Set(out)].join(' ') || 'Nothing came of it.';
  }
  _apply(h, o, r, s, out) {
    const sim = this.sim, P = sim.politics, F = sim.feelings, near = (d) => P.bond(h, o.name, d);
    const warmer = () => { near(0.12); F.feel(h, 'goodTalk'); if (r.kind === 'saved' && r.about === o.name) F.feel(o, 'thanked'); out.push(`${h.name} likes ${o.name} better for it.`); };
    switch (s.act) {
      case 'warmer': warmer(); return;
      case 'colder': near(-0.12); F.feel(h, 'badTalk'); h.cold = { day: dayOf(sim.t), n: (h.cold?.day === dayOf(sim.t) ? h.cold.n : 0) + 1 }; out.push(`${h.name} is further from ${o.name} now.`); return;
      case 'forgive': {
        if (!(P.likes(h, o) < 0) && !(['ran', 'theft', 'promiseBroken'].includes(r.kind) && r.about === o.name)) { warmer(); return; }
        h.bonds[o.name] = Math.max(0, P.likes(h, o)); F.feel(h, 'goodTalk'); if (o.guilt && (o.guilt.name === h.name || (r.kind === 'ran' && !o.guilt.name))) o.guilt = null;
        P.remember(h, `you forgave ${o.name}`, { kind: 'forgiven', about: [o.name] }); P.remember(o, `${h.name} forgave you`, { kind: 'forgiven', about: [h.name] });
        out.push(`${h.name} forgives ${o.name}.`); return;
      }
      case 'promise': {
        const kind = PROMISES.includes(s.kind) ? s.kind : 'stand';
        if ((h.owes || []).some((x) => x.to === o.name && x.kind === kind) || (kind === 'cigarettes' && (!o.smoke || o.smoke.over))) { warmer(); return; }
        const t = sim.t, p = phaseOf(t), dawn = (1 - ((p - SIM.DAWN + 1) % 1)) * SIM.DAY; // the next night is over at the next dawn, or the one after by night
        (h.owes ||= []).push({ to: o.name, kind, t, until: kind === 'watch' ? t + dawn + 5 : t + KEPT, near: 0, of: 0, done: false });
        const what = { stand: `to stand by ${o.name} in the next attack`, cigarettes: `to bring ${o.name} cigarettes`, watch: `to take ${o.name}'s watch` }[kind];
        P.remember(h, `you promised ${what}`, { kind: 'heard', about: [o.name] });
        P.remember(o, `${h.name} promised ${what.replace(`${o.name}'s`, 'your').replace(o.name, 'you')}`, { kind: 'heard', about: [h.name] });
        P.bond(o, h.name, 0.05); out.push(`${h.name} promises ${what}.`); return;
      }
      case 'tell': {
        const m = this.rumour(h, o, r);
        if (!m) { warmer(); return; }
        P.remember(o, m.text, { kind: 'heard', from: h.name, about: m.about, lie: m.lie }); near(0.05); P.bond(o, h.name, 0.05);
        out.push(`${h.name} told ${o.name} ${m.own ? 'something from before' : `about ${m.about[0]}`}.`);
        if (!m.own) sim.offences?.heard(o, m.about[0], m.of);
        return;
      }
      case 'comfort': near(0.06); F.feel(o, 'comfort'); P.bond(o, h.name, 0.06); out.push(`${h.name} comforts ${o.name}.`); return;
      default:
    }
  }
  // What h has to tell o: the heaviest thing about somebody who is not here, or what they brought along.
  rumour(h, o) {
    const knows = (text) => o.memory.some((m) => m.text === text);
    const m = (h.memory || []).filter((x) => RUMOURS.includes(x.kind) && x.about.length && !x.about.includes(h.name) && !x.about.includes(o.name) && !x.text.includes(o.name) && !(x.from === o.name)
      && !(x.kind === 'heard' && !x.of) && !knows(inOwnWords(x.text)) && !o.memory.some((y) => y.kind === x.kind && y.about[0] === x.about[0])).sort((x, y) => y.w - x.w)[0];
    const own = inOwnWords(pastOf(h.name).past);
    if (!knows(own) && (!m || m.w < 6 || this.sim.politics.likes(h, o) > 0.4)) return { text: own, about: [h.name], own: true, lie: false };
    return m ? { text: inOwnWords(m.text), about: m.about, own: false, lie: !!m.lie, of: m.kind } : null;
  }

  // ---- promises ----

  _promises() {
    const sim = this.sim, names = new Set(sim.crew().map((h) => h.name));
    for (const h of sim.crew()) {
      if (!h.owes?.length) continue;
      h.owes = h.owes.filter((p) => names.has(p.to)); // a death ends it without blame
      for (const p of [...h.owes]) {
        const o = sim.byName(p.to);
        if (p.kind === 'stand' && sim.state !== 'calm') { p.of++; if (dist(h.x, h.z, o.x, o.z) < 12 || (h.postSide && h.postSide === o.postSide)) p.near++; }
        if (p.kind === 'watch' && p.done && sim.t > p.until) this._word(h, p, true);
        else if (sim.t > p.until) { if (p.kind === 'stand') h.owes = h.owes.filter((x) => x !== p); else this._word(h, p, false); } // no attack came: nothing to keep
      }
    }
  }
  attackOver(t0) {
    for (const h of this.sim.crew()) for (const p of [...(h.owes || [])]) if (p.kind === 'stand' && p.t < this.sim.t && p.of > 0) this._word(h, p, !(h.nerve?.last >= t0) && p.near >= p.of * 0.25);
  }
  // h came home with something: cigarettes they promised somebody go to them at once.
  found(h) {
    for (const p of [...(h.owes || [])]) {
      const o = this.sim.byName(p.to);
      if (p.kind !== 'cigarettes' || !o || !(h.cargo.cigarettes > 0)) continue;
      if (--h.cargo.cigarettes <= 0) delete h.cargo.cigarettes;
      this.sim.feelings.smoked(o); this._word(h, p, true);
    }
  }
  // A night on watch, in place of somebody.
  watched(h) { for (const p of h.owes || []) if (p.kind === 'watch') p.done = true; }
  _word(h, p, kept) {
    const sim = this.sim, P = sim.politics, o = sim.byName(p.to), kind = kept ? 'promiseKept' : 'promiseBroken';
    h.owes = h.owes.filter((x) => x !== p);
    if (!o) return;
    P.remember(h, `you ${kept ? 'kept' : 'broke'} a promise to ${o.name}`, { kind, w: 5, about: [o.name] });
    P.remember(o, `${h.name} ${kept ? 'kept' : 'broke'} a promise to you`, { kind, about: [h.name] });
    P.bond(o, h.name, kept ? 0.2 : -0.3);
    for (const x of [h, o]) sim.feelings.feel(x, kind);
    this.unsaid(o, { kind, about: h.name });
    sim.log('feeling', `${h.name} ${kept ? 'kept' : 'broke'} a promise to ${o.name}.`, h);
  }

  // ---- the evening after a death ----

  // Everybody awake sits down together, by the fire or in the living room, and whoever was closest
  // speaks. At dusk, or as soon as it is calm: after the attack when one came first.
  _vigil() {
    const sim = this.sim, V = sim.vigil, p = phaseOf(sim.t);
    if (V.on != null) {
      const there = sim.crew().filter((h) => h.job?.do === 'vigil' && h.job.i > 0), called = sim.crew().filter((h) => h.job?.do === 'vigil');
      if (!V.spoken && there.length && (there.length >= called.length || sim.t - V.on > 30)) { V.spoken = true; this._eulogy(there); }
      if (V.spoken && !called.length) this._held(V);
      else if (!called.length) V.on = null; // something came in between
      return;
    }
    if (sim.state !== 'calm' || !(p > EVENING || p < SIM.DAWN) || sim.expected() < CALM) return;
    const come = sim.crew().filter((h) => !h.asleep && !h.bleeding && h.hunger > 25 && h.thirst > 25 && !h.job?.urgent && !h.job?.out && !(h.foe && alive(sim.world.zombies.get(h.foe)) && !sim.wallBetween(h, sim.world.zombies.get(h.foe))));
    if (!come.length) return;
    for (const h of come) { const r = makeJob(sim, h, { do: 'vigil', why: `for ${V.names.join(' and ')}` }); if (r.job) sim.give(h, r.job); }
    Object.assign(V, { on: sim.t, spoken: false, there: [] });
  }
  _eulogy(there) {
    const sim = this.sim, names = sim.vigil.names, close = (h) => names.reduce((n, d) => n + (h.bonds?.[d] || 0), 0), h = there.slice().sort((x, y) => close(y) - close(x) || x.came - y.came)[0];
    sim.vigil.there = there.map((x) => x.name);
    const plain = () => { if (sim.crew().includes(h)) sim.log('talk', `${h.name} spoke about ${names.join(' and ')}. ${close(h) > 0.3 ? 'Nobody else said much.' : 'It was quiet for a while.'}`, h); };
    if (sim.minds && !sim.minds.offline) sim.minds.eulogy(h, names).then((said) => { if (!said) plain(); }).catch(plain); else plain();
  }
  _held(V) {
    const sim = this.sim;
    sim.vigil = null; sim.tally('vigils');
    for (const h of sim.crew()) if (V.there?.includes(h.name)) { sim.feelings.feel(h, 'comfort'); for (const o of sim.crew()) if (o !== h && V.there.includes(o.name)) sim.politics.bond(h, o.name, 0.03); }
    sim.log('life', `They sat together for ${V.names.join(' and ')}.`);
  }

  // ---- in words ----

  topic(a, b, r) {
    return { ran: `about ${r.about} running away`, saved: `about how ${r.about} helped`, theft: 'about what is missing from the stores', promiseKept: 'about a promise that was kept', promiseBroken: 'about a promise that was broken',
      report: `about what ${a.name} saw ${r.about} do`, rumour: `about ${r.about}, who was not there`, death: `about ${r.about}`, lowFriend: `about how ${r.about} is doing`, meal: 'over a meal', watch: 'on watch', fire: 'in the evening', work: 'while they worked' }[r.kind] || 'for a while';
  }
  // What h is told of why they are talking.
  why(h, o, k) {
    const r = k.reason, me = r.about === h.name, deny = k.denies === h.name ? ' You will not admit it: say that it was not so.' : '';
    switch (r.kind) {
      case 'ran': return me ? `You lost your nerve and ran, and ${o.name} speaks to you about it.${deny}` : `${o.name} ran when it counted, and you have not talked about it yet.`;
      case 'theft': return me ? `You took something from the stores in secret, and ${o.name} speaks to you about it.${deny}` : `${o.name} took something from the stores in secret. You know, and you say it to their face.`;
      case 'saved': return me ? `${o.name} wants to thank you.` : `${o.name} saved your life and you have not thanked them yet.`;
      case 'promiseKept': return me ? `You kept a promise to ${o.name}.` : `${o.name} kept a promise to you.`;
      case 'promiseBroken': return me ? `You broke a promise to ${o.name}.` : `${o.name} broke a promise to you.`;
      case 'report': return this.sim.boss() === h ? `${o.name} comes to you, the leader, with something about ${r.about}.` : `You tell ${o.name}, who leads, what you saw ${r.about} do.`;
      case 'rumour': return h.unsaid?.some((u) => u.kind === 'rumour' && u.to === o.name) ? `You tell ${o.name}, whom you trust, what you saw ${r.about} do.` : `${o.name} has something to tell you about ${r.about}.`;
      case 'death': return `${r.about} is dead. You talk about it.`;
      case 'lowFriend': return me ? `You are low, and ${o.name} has noticed.` : `${o.name} is low, and you are their friend.`;
      case 'meal': return `You are eating together.`;
      case 'watch': return `You are both on watch and it is quiet.`;
      case 'work': return `You are working close to each other (you: ${h.job?.label || 'nothing much'}; ${o.name}: ${o.job?.label || 'nothing much'}). There is a moment to talk, about anything: the work, the others, what was before.`;
      default: return `It is evening, the work is done and you sit together.`;
    }
  }
}
const key = (a, b) => [a.name, b.name].sort().join('|');
