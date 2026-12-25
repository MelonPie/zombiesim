// Who thinks, when, and what becomes of it. The leader (the larger model) sets goal,
// focus and jobs; everybody else (the small one) picks their own next job and says why; the
// zombie leader plans the next attack; a judge decides about wishes. As in HordeBrain no
// call is ever awaited in a tick. Calls per hour are capped, because this runs for days with
// nobody watching; without an answer the autopilot goes on.

import { BARREL } from '../../shared/yard.js';
import { SIM, PER_BARREL, BUILD, CRAFT, SIDES, STRENGTHS, BURDENS, pastOf, clockOf, dayOf, isNight } from '../../shared/longsimDefs.js';
import { ammoCount } from '../Survivor.js';
import { leaderName } from '../../shared/zombieNames.js';
import { chat } from '../llm.js';
import { choices } from './autopilot.js';
import { makeJob } from './jobs.js';
import { wishes } from './personal.js';
import { woodsEmpty, placeName } from './hunt.js';
import { shapeIdea, sameIdea, FX } from './ideas.js';
import { personaWords, trustWords, POLITICS, PUNISH } from './politics.js';
import { pickMemories, tell } from './memories.js';
import { checkPlan, describePlan } from './defence.js';
import {
  LEADER_SYSTEM, leaderPrompt, parseLeader, MEMBER_SYSTEM, memberPrompt, parseMember, FIRE_SYSTEM, parseFire, VOTE_SYSTEM, parseVote, DIARY_SYSTEM,
  WARLORD_SYSTEM, parseWarlord, BATTLE_SYSTEM, parseBattle, JUDGE_SYSTEM, judgePrompt, parseJudge, catalogue,
  ELECT_SYSTEM, parseElect, defenceSystem, FOUNDVOTE_SYSTEM, parseFoundVote, PLANVOTE_SYSTEM, HOUSEVOTE_SYSTEM, REFUSE_SYSTEM, readJson,
  GROUP_SYSTEM, parseGroup, RULE_SYSTEM, parseRuleAnswer, REWRITE_SYSTEM, parseRewrite, RULEJUDGE_SYSTEM, parseRuleJudge,
  CONVICTION_SYSTEM, parseConviction, TALK_SYSTEM, parseTalk, WITNESS_SYSTEM, parseWitness,
} from './prompts.js';
import { RULE_KINDS, ROUNDS } from './rules.js';
import { stripName, clampWords } from '../hordePlans.js';

const stripLine = (raw, name) => stripName(clampWords(String(raw || '').replace(/<think>[\s\S]*?<\/think>/gi, '').split('\n').map((l) => l.trim()).filter(Boolean).pop()?.replace(/^["'“]|["'”]$/g, '') || '', 16, 120), name);

// What lies round the house, for whoever draws a defence plan: the lane, the neighbours, and what
// still stands in the gardens.
export function aroundText(sim) {
  const { garden } = sim.plans.yard, lane = garden === 'north' ? 'south' : 'north', count = (t) => [...sim.world.structures.values()].filter((s) => s.clear && s.type === t).length, hedges = count('hedge'), sheds = count('oldshed');
  const next = Object.values(sim.world.buildings).filter((b) => b.area === 'next' && !sim.homes.taken.includes(b.id)).map((b) => `${b.pos.x < 0 ? 'west' : 'east'} of you ${b.name} (x ${b.pos.x - b.size.w / 2} to ${b.pos.x + b.size.w / 2}, z ${b.pos.z - b.size.d / 2} to ${b.pos.z + b.size.d / 2})`);
  return `AROUND: the lane is on the ${lane} side, 6 m from your door, the village common across it; they can come along it or over the fields into the gardens.${next.length ? ` Your neighbours' houses stand empty: ${next.join(', ')}.` : ''} the gardens are on the ${garden} side. `.replace('. the gardens', '. Remember: the gardens')
    + (hedges || sheds ? `In them still stand ${hedges} metres of hedge and ${sheds} old shed${sheds === 1 ? '' : 's'}, cleared where something is built.` : 'The gardens have been cleared.');
}

export const MIND = {
  PER_HOUR: 260, // calls, all together
  TALK: 40, // of them for talks, and
  THINK: 20, // calls an hour for convictions, half of it while nobody watches
  LEADER_EVERY: 120, LEADER_SOONEST: 35, // s of simulated time between two decisions
  MEMBER_GAP: 24, // s of real time between two survivors choosing
  ALONE: 2, // times slower they think while nobody watches: it runs all night
  PER_EFFECT: 2, // inventions that do the same thing
  BATTLE_EVERY: 28,
  WISH_GAP: 240, WISHES_PER_DAY: 2, IDLE_IDEAS: 260,
  MAJORITY: 0.75, // of everybody alive; whoever does not answer is not for it
  AGAIN: 6, // days until something voted down may be proposed again
  BAD_MODEL: 1800_000, // ms a model that keeps failing is left alone // s; at most this many new inventions are judged per day
  PAUSE: 120, // s without calls after several failures in a row, doubling up to an hour
};
// What they know of the animals, for the leader.
// What lies unfinished on the workbenches, in words.
function benchText(s) {
  const jobs = [...s.world.structures.values()].flatMap((b) => (b.work?.jobs || []).map((j) => { const k = (j.done + j.points / j.work) / j.count; return `${j.name.toLowerCase()}${j.count > 1 ? ` x${j.count}` : ''} (${k < 0.1 ? 'hardly begun' : k < 0.4 ? 'begun' : k < 0.7 ? 'half done' : 'nearly done'}${s.atBench(b) ? '' : ', nobody at it'})`; }));
  return jobs.length ? `. ON THE WORKBENCH: ${jobs.join(', ')}` : '';
}
function animalsText(s) {
  const seen = Object.values(s.map.animals), n = (type) => seen.filter((a) => a.type === type).length, last = seen.sort((a, b) => b.t - a.t)[0];
  if (last) return `somebody saw ${[n('deer') && `${n('deer')} deer`, n('rabbit') && `${n('rabbit')} rabbit${n('rabbit') > 1 ? 's' : ''}`].filter(Boolean).join(' and ')} lately, the last at ${placeName(s, last.x, last.z)} (do hunt).`;
  return woodsEmpty(s) ? 'nobody has seen a deer or a rabbit for days, the woods seem empty.' : 'none in sight; the forests and meadows are where to look (do hunt).';
}
const words = (n, few, some, lots) => (n <= few ? 'very few' : n <= some ? 'some' : n <= lots ? 'plenty' : 'a lot');

// The rooms of their house, or of each of their houses.
function housesText(s) {
  const all = Object.keys(s.plans.rooms()), lived = [...s.plans.lived];
  if (!lived.length) return `HOUSE: ${all.join(', ')}`;
  return `HOUSES OF YOURS: ${lived.length > 1 ? 'three' : 'two'}. The first: ${all.filter((k) => !k.includes(' house: ')).join(', ')}. ${lived.map((id) => `The ${s.homes.nth(id)}, to the ${s.homes.building(id).pos.x < 0 ? 'west' : 'east'}: ${Object.keys(s.homes.rooms(id)).map((k) => k.replace(/\d+$/, '')).join(', ')}`).join('. ')}`;
}

// How much of the planned wall stands, in words (a plan may have none).
const wallNow = (P) => (P.g.edges.some((e) => e.walled) ? `${Math.round(P.share() * 100)}% of that wall stands` : 'it has no wall');

export class Minds {
  constructor(sim, { readCfg, ask = chat }) {
    this.watched = true;
    this.sim = sim; this.readCfg = readCfg; this.ask = ask;
    this.calls = []; this.asked = {}; this.fails = 0; this.pauseUntil = 0; this.pause = MIND.PAUSE;
    this.lead = 12; this.why = 'the settlement was just founded'; this.busy = false;
    this.bad = new Map(); // model -> { n: failures in a row, until }
    this.waiting = new Set(); this.choosing = false; this.lastChoice = 0;
    this.talks = new Map(); // person id -> the last calls made for them, to be read on the page
    this.battleT = 8; this.wishT = -999; this.wishDay = [0, 0]; this.tokens = 0; this.offline = false; this.total = 0;
  }

  get perHour() { const from = Date.now() - 3600e3; while (this.calls[0] < from) this.calls.shift(); return this.calls.length; }
  // Politics, groups and rules only ask while the hour has calls to spare: everyday choices
  // and the leader come first, their character answers otherwise.
  spare() { return Date.now() >= this.pauseUntil && this.perHour < MIND.PER_HOUR * 0.7; }

  // Convictions have an hourly share of their own below that; `_uses` counts before the call goes out.
  _used(what) { const from = Date.now() - 3600e3, l = (this.asked[what] ||= []); while (l[0] < from) l.shift(); return l.length; }
  _uses(what) { (this.asked[what] ||= []).push(Date.now()); }
  mayThink() { return !this.offline && this.spare() && this._used('think') < MIND.THINK * (this.watched ? 1 : 0.5); }

  mayTalk() { return !this.offline && this.spare() && this._used('talk') + 4 <= MIND.TALK * (this.watched ? 1 : 0.5); }

  // One question to a model. null when it may not, cannot or does not answer.
  // `who`: somebody with a model of their own. If that one fails, the common one answers.
  async _call(role, system, user, { big = false, tokens = 120, timeoutMs = 15000, who = null, as = null } = {}) {
    if (Date.now() < this.pauseUntil || this.perHour >= MIND.PER_HOUR) return null;
    const cfg = await this.readCfg();
    if (!cfg.enabled) { this.offline = true; return null; }
    // what was asked for whom, and what came back: the page shows it beside the person
    const owner = as || who, rec = owner && { role, at: clockOf(this.sim.t), day: dayOf(this.sim.t), system, user, raw: null, model: null, ms: 0, err: null, came: null };
    if (rec) { const l = this.talks.get(owner.id) || []; l.push(rec); if (l.length > 12) l.shift(); this.talks.set(owner.id, l); }
    const t0 = Date.now();
    this.calls.push(Date.now()); this.total++;
    const own = who && !big ? this._modelOf(who, cfg) : null, plain = big ? cfg.simModel || cfg.leaderModel : cfg.zombieModel;
    if (big) this.bigModel = plain;
    const ask = async (model) => {
      const go = () => this.ask({ ...cfg, think: big || model !== cfg.zombieModel ? 'off' : cfg.think, temperature: Math.min(cfg.temperature ?? 0.8, 0.9) }, { system, user, model, numPredict: who ? Math.max(tokens, 160) : tokens, timeoutMs, tag: `longsim-${role}` });
      const r = await go();
      if (r.ok || !/concurrent|HTTP 429/i.test(r.err || '')) return r;
      await new Promise((ok) => setTimeout(ok, 1500 + Math.random() * 1500)); // the endpoint is busy, not broken
      return go();
    };
    let r = { ...(await ask(own || plain)), model: own || plain };
    if (own && own !== plain) {
      const b = this.bad.get(own) || { n: 0, until: 0 };
      if (r.ok && r.raw) b.n = 0;
      else { if (++b.n >= 3) { b.until = Date.now() + MIND.BAD_MODEL; b.n = 0; } this.calls.push(Date.now()); r = { ...(await ask(plain)), model: plain }; }
      this.bad.set(own, b);
    }
    if (rec) Object.assign(rec, { raw: r.raw || null, model: r.model, ms: Date.now() - t0, err: r.ok ? null : String(r.err || 'no answer').slice(0, 200) });
    if (!r.ok) {
      if (++this.fails >= 4) {
        this.pauseUntil = Date.now() + this.pause * 1000;
        this.sim.log('trouble', `The models do not answer (${String(r.err).slice(0, 90)}). Everybody goes by instinct for ${Math.round(this.pause / 60)} minutes.`);
        this.pause = Math.min(3600, this.pause * 2); this.fails = 0; this.offline = true;
      }
      return null;
    }
    this.fails = 0; this.pause = MIND.PAUSE; this.offline = false;
    return this.sim.over ? null : r.raw;
  }

  // What came of the last call of this kind for h (shown under the answer on the page).
  _came(h, role, text) { const r = [...(this.talks.get(h.id) || [])].reverse().find((x) => x.role === role); if (r) r.came = text; }
  talkOf(id) { return this.talks.get(id) || []; }

  // Everybody thinks with a model of their own, drawn by chance from the list on /llm, the
  // rarest in the settlement first: that is where the different ideas come from.
  _modelOf(h, cfg) {
    const pool = (cfg.simModels || []).filter((m) => !((this.bad.get(m)?.until || 0) > Date.now()));
    if (!pool.length) return null;
    if (!pool.includes(h.model)) {
      const used = (m) => this.sim.crew().filter((o) => o !== h && o.model === m).length, least = Math.min(...pool.map(used)), free = pool.filter((m) => used(m) === least);
      h.model = free[Math.floor(Math.random() * free.length)];
    }
    return h.model;
  }
  async _handOut() { const cfg = await this.readCfg(); if (cfg.enabled) for (const h of this.sim.crew()) if (!h.model) this._modelOf(h, cfg); }

  urge(why) { this.why = why; this.lead = Math.min(this.lead, 4); }
  wantsToChoose(h) { this.waiting.add(h.id); }

  tick(dt) {
    const sim = this.sim;
    if (sim.over) return;
    this.lead -= dt;
    if (sim.crew().some((h) => !h.model) && !((this.handT = (this.handT || 0) - dt) > 0)) { this.handT = 10; this._handOut().catch(oops); }
    // a new leader draws the defence plan first (politics.js wants it)
    if (sim.politics.wantPlan && !sim.takeover.plansWait && sim.boss() && sim.state === 'calm' && !this.planning && !this.offline) { sim.politics.wantPlan = false; this.designDefence('they just made you their leader: the wall, the traps, the yard, the order, as you think right').catch(oops); }
    if (sim.state === 'calm' && this.lead <= 0 && !this.busy && sim.boss()) {
      if (sim.boss().asleep && this.why === '') { this.lead = 20; return; }
      this.lead = MIND.LEADER_EVERY * (this.watched ? 1 : MIND.ALONE * 0.75); this.busy = true;
      this._lead().catch(oops).finally(() => { this.busy = false; this.lead = Math.max(this.lead, MIND.LEADER_SOONEST); });
    }
    if (sim.state === 'calm' && !this.choosing && this.waiting.size && Date.now() - this.lastChoice > MIND.MEMBER_GAP * 1000 * (this.watched ? 1 : MIND.ALONE)) {
      const id = [...this.waiting][0]; this.waiting.delete(id);
      const h = sim.world.humans.get(id);
      if (h && sim.crew().includes(h) && h.job && !h.asleep && !h.todo.length && !h.next) {
        this.choosing = true; this.lastChoice = Date.now();
        this._choose(h).catch(oops).finally(() => { this.choosing = false; });
      }
    }
    // nothing urgent to do is when ideas come
    if ((this.idleT = (this.idleT ?? MIND.IDLE_IDEAS) - dt) <= 0 && sim.state === 'calm' && !isNight(sim.t)) {
      const h = sim.crew().filter((x) => ['rest', 'train', 'guard', 'organize'].includes(x.job?.do)).sort(() => Math.random() - 0.5)[0];
      this.idleT = h ? MIND.IDLE_IDEAS : 15;
      if (h) this._fire(h, true).catch(oops);
    }
    if (sim.state === 'fight' && (this.battleT -= dt) <= 0) { this.battleT = MIND.BATTLE_EVERY; this._battle().catch(oops); }
    if (sim.state === 'calm') this.battleT = 8;
  }

  // ---- what they know ----

  state(h) {
    return [h.bleeding && 'bleeding', h.hp < h.maxHp * 0.4 ? 'badly wounded' : h.hp < h.maxHp * 0.75 && 'hurt', h.hunger < 25 ? 'starving' : h.hunger < 45 && 'hungry', h.thirst < 25 ? 'dying of thirst' : h.thirst < 45 && 'thirsty', h.rest < 20 ? 'dead tired' : h.rest < 40 && 'tired'].filter(Boolean).join(', ');
  }
  outlook() {
    const s = this.sim, eta = s.expected();
    return `DAY ${dayOf(s.t)}, ${clockOf(s.t)}${isNight(s.t) ? ' (night)' : ''}. ${s.state !== 'calm' ? 'AN ATTACK IS GOING ON.' : eta <= 0 ? 'An attack can come any minute.' : eta < 200 ? 'It will be dark soon, then they come.' : s._foughtTonight() ? 'Tonight\'s attack is over.' : 'Probably quiet until dark.'}${s.rules?.list.length ? `\nOUR RULES (all of us agreed on them): ${s.rules.words()}` : ''}`;
  }
  report() {
    const s = this.sim, t = s.stock.total(), g = s.gardens(), P = s.plans;
    // only what they know: houses as they found them the last time, things somebody saw
    let told;
    const houses = Object.values(s.world.buildings).filter((b) => b.number && !b.place && !s.homes.taken.includes(b.id)).map(told = (b) => { const k = s.map.houses[b.number]; return `${b.number}${b.kind !== 'house' ? ` (${b.name}${b.kind === 'supermarket' || b.kind === 'school' || b.kind === 'police' ? ': full of the dead, full of things' : ''})` : ''} ${!k ? 'nobody has been inside' : k.left ? `${k.left} things not yet opened, ${Math.round((s.t - k.at) / SIM.DAY * 10) / 10} days ago` : `empty ${Math.round((s.t - k.at) / SIM.DAY * 10) / 10} days ago`}${k?.dead ? `, ${k.dead} of the dead seen in it` : ''}`; });
    // the farm, the lodge...: once somebody has been in sight of them, with how far it is
    const far = Object.values(s.world.buildings).filter((b) => b.place && s.map.places?.has(b.number)).map((b) => `${told(b)}, ${s.hoursTo(b.pos.x, b.pos.z)} hours away on foot`);
    const last = s.waves.slice(-3).map((w) => `attack ${w.n} from ${w.sides.join('+')} (${w.tactic}, ${w.size} zombies): ${w.result || 'going on'}`);
    const harmed = [...s.world.structures.values()].filter((x) => !x.town && x.maxHp && x.hp < x.maxHp * 0.7 && x.type !== 'sapling').length;
    return [
      this.outlook(),
      `PEOPLE: ${s.crew().map((h) => `${h.name} (${h.role}${h.boss ? ', that is you' : ''}; ${s.gunOf(h) || 'no gun'}${s.gunOf(h) ? `, ${ammoCount(h, s.gunOf(h) === 'crossbow' ? 'arrow' : 'bullet')} rounds` : ''}; ${this.state(h) || 'fine'}; ${h.asleep ? 'asleep' : h.job?.label || 'idle'}${h.todo.length ? `, then ${h.todo.map((j) => `${j.do} ${j.what || ''}`.trim()).join(', ')}` : ''})`).join(', ')}`,
      `STORES: ${Object.entries(t).sort().map(([id, n]) => `${s.nameOf(id).toLowerCase()} ${n}`).join(', ') || 'empty'}. Chests ${Math.round(s.stock.fullness() * 100)}% full.`,
      `WALL: ${SIDES.map((x) => { const d = P.side(x); return `${x} ${Math.round(d.share * 100)}% built${d.up ? `, ${d.hp > 0.85 ? 'solid' : d.hp > 0.5 ? 'damaged' : 'nearly falling'}` : ''}, ${d.traps} traps`; }).join('; ')}.${P.closed() ? ` Outer ring of barricades: ${Math.round(P.outerShare() * 100)}% built.` : ''}${s.lost.size ? ` ${[...s.lost].filter((id) => !s.world.structures.has(id)).length} HOLES torn by zombies.` : ''}${s.holes.length ? ' HOLES IN THE HOUSE.' : ''}${harmed ? ` ${harmed} things damaged.` : ''}`,
      `BUILT: ${['bench', 'chest', 'bed', 'garden', 'torch', 'tower'].map((k) => `${k} ${s.countOf(k)}`).join(', ')}${[...s.ideas.values()].filter((d) => d.kind === 'structure').map((d) => `, ${d.name} ${s.countOf(d.id)}`).join('')}${benchText(s)}. Beds sown: ${g.filter((x) => x.sown).length}, ripe: ${g.filter((x) => x.sown && x.crop >= 3).length}. Trees left: ${s.world.trees.length - s.world.destroyedTrees.size}.`,
      `WATER: ${s.barrels().length} rain barrels with ${s.barrels().reduce((n, b) => n + Math.floor((b.water || 0) / BARREL.CUP), 0)} cups in them. One barrel slowly fills by itself and is enough for ${PER_BARREL.toFixed(1)} people; it waters the strawberries as well.`,
      `HOUSES IN THE VILLAGE: ${houses.join(', ')}.${far.length ? ` OUTSIDE: ${far.join('; ')}.` : ''}${s.map.drops.size ? ` Somebody saw ${words(s.map.drops.size, 3, 8, 20)} things lying around outside.` : ''}`,
      `ANIMALS: ${animalsText(s)}${t.rawmeat ? ` ${t.rawmeat} raw meat in the stores ${s.countOf('campfire') ? 'should be cooked' : 'needs a campfire to be cooked'} before anybody can eat it.` : ''}`,
      s.takeover.on ? `YOU ARE ${s.takeover.words().replace(/^taking over/, 'TAKING OVER')}.` : '',
      `${housesText(s)}; ${s.countOf('bed')} beds.${Object.keys(s.plans.annexes).some((k) => !s.plans.annexDone(k)) ? ` ${s.plans.lived.size ? 'The first' : 'It'} can get new rooms (do annex): plank walls in the yard, a doorway knocked through.` : ''} Anything can be torn down (do demolish, what) for half its material.`,
      `LIGHT AT NIGHT: ${s.countOf('torch')} torches${s.darkSides().length ? `; DARK at the ${s.darkSides().join(', ')} wall: at night they are only seen when they are already there.` : '.'}`,
      s.wave >= SIM.RUNNERS ? `They get worse with every attack: ${s.wave >= SIM.BRUTES ? 'runners, and brutes that tear a wooden wall down in seconds. Plates (reinforce), traps and towers stop them.' : 'some of them run now.'}` : '',
      last.length ? `LAST ATTACKS: ${last.join(' | ')}` : 'There has been no attack yet. The first one will come tonight.',
      catalogue([...s.ideas.values()]),
    ].filter(Boolean).join('\n');
  }

  // ---- the leader ----

  async _lead() {
    const sim = this.sim, boss = sim.boss(), why = this.why, refused = sim.refusals.splice(0);
    this.why = '';
    const raw = await this._call('leader', LEADER_SYSTEM, leaderPrompt(this.person(boss), `${this.report()}\n${this.politicsText(boss)}`, refused, why), { big: true, tokens: 1000, timeoutMs: 40000, as: boss });
    const o = raw && parseLeader(raw, sim.crew().map((h) => h.name));
    if (!o || !sim.boss() || sim.state !== 'calm') { if (raw && !o) sim.log('trouble', 'The leader answered something nobody understood.'); return; }
    const b = sim.boss();
    if (o.goal) sim.goal = o.goal;
    if (o.thinking) sim.plan = o.thinking;
    if (o.focus.length) sim.focus = o.focus;
    b.thought = o.thinking;
    const done = [];
    for (const [name, role] of Object.entries(o.roles)) { const h = sim.byName(name); if (h && h.role !== role) { h.role = role; done.push(`${name} is now ${role}`); } }
    const seen = new Set();
    for (const j of o.jobs) {
      if (seen.has(j.who)) continue;
      seen.add(j.who);
      const no = sim.assign(j.who, j);
      if (no) sim.refusals.push(no);
      else done.push(`${j.who}: ${j.do} ${j.what || ''} ${j.where || ''}${j.count > 1 ? ` ×${j.count}` : ''}`.replace(/\s+/g, ' ').trim());
    }
    for (const p of o.punish) { const no = sim.politics.punish(b, sim.byName(p.who), p.how, p.why); if (no) sim.refusals.push(`punishing ${p.who}: ${no}`); else done.push(`${p.who} punished: ${PUNISH[p.how].text}`); }
    if (o.replan && sim.takeover.plansWait) sim.refusals.push('a new defence plan: first the house next door is taken over');
    else if (o.replan && sim.t - sim.politics.lastPlan > POLITICS.REPLAN && !this.planning) { done.push(`a new defence plan: ${o.replan}`); this.designDefence(o.replan).catch(oops); }
    if (o.concede) { const g = sim.politics.groupOf(sim.byName(o.concede)); if (g) { sim.politics.concede(g); done.push(`gave in to ${g.members.join(', ')}`); } }
    if (o.rule) { const no = sim.rules.proposeToday(b, o.rule); if (no) sim.refusals.push(`your rule: ${no}`); else done.push(`proposed a rule: ${sim.rules.talk?.text}`); }
    sim.log('decision', o.say || o.goal, b, { thinking: o.thinking, goal: o.goal, focus: o.focus, jobs: done, refused: sim.refusals.slice(-6) });
    this._came(boss, 'leader', [o.goal && `goal: ${o.goal}`, done.length && `orders: ${done.join('; ')}`, sim.refusals.length && `could not: ${sim.refusals.slice(-6).join('; ')}`].filter(Boolean).join('\n'));
    if (o.say) sim.world.events.push({ kind: 'say', id: b.id, text: o.say.slice(0, 70) });
    if (o.wish) this.wish(b, o.wish, this.bigModel);
  }

  // ---- who leads (politics.js decides, the models are asked) ----

  // Everything a mind is told about itself, the same in every prompt. `about`: the names this is
  // about, what they remember of them comes first. `short`: for a fight, where seconds count.
  person(h, { about = [], short = false } = {}) {
    const sim = this.sim, feel = [this.state(h), sim.feelings?.words(h)].filter(Boolean).join(', '), beliefs = (h.convictions || []).map((c) => c.text.replace(/[.!]+$/, ''));
    if (short) return `You are ${h.name}, ${h.trait}.${feel ? ` You feel: ${feel}.` : ''}${beliefs.length ? ` You believe: ${beliefs.at(-1)}.` : ''}`;
    const p = pastOf(h.name), mem = pickMemories(h, { day: dayOf(sim.t), about });
    const likes = Object.entries(h.bonds || {}).filter(([n, v]) => Math.abs(v) > 0.2 && sim.byName(n)).map(([n, v]) => `${v > 0 ? 'you like' : 'you resent'} ${n}`);
    return [`You are ${h.name}, ${h.trait}. Your trade: ${h.role}. Your character: ${personaWords(h.persona)}.${feel ? ` You feel: ${feel}.` : ''}`,
      `YOUR PAST: ${p.past} ${cap(STRENGTHS[p.strength].text)}; ${BURDENS[p.burden].text}.`,
      beliefs.length ? `YOU BELIEVE: ${beliefs.join('; ')}.` : '', mem.length ? `WHAT YOU REMEMBER: ${mem.map(tell).join('; ')}.` : '', likes.length ? `${cap(likes.join(', '))}.` : '', this.lives(h)].filter(Boolean).join('\n');
  }
  // With whom somebody lives, once there is more than one house.
  lives(h) {
    const s = this.sim, mates = s.crew().filter((o) => o !== h && o.house === h.house).map((o) => o.name);
    return s.plans.lived.size ? `You live in the ${s.homes.nth(h.house)} house${mates.length ? ` with ${mates.length > 1 ? `${mates.slice(0, -1).join(', ')} and ${mates.at(-1)}` : mates[0]}.` : ', by yourself.'}` : '';
  }
  // h's next line in a talk (talks.js), or null.
  async talkLine(h, other, talk) {
    this._uses('talk');
    const like = h.bonds?.[other.name] || 0;
    const raw = await this._call('talk', TALK_SYSTEM, [this.person(h, { about: [other.name, talk.reason.about].filter(Boolean) }),
      `YOU ARE TALKING TO ${other.name}, ${other.trait}${other.boss ? ', who leads you' : ''}. You ${like > 0.3 ? 'like them' : like < -0.2 ? 'resent them' : 'get along'}.`, `WHY: ${this.sim.talks.why(h, other, talk)}`,
      talk.lines.length ? `SAID SO FAR:\n${talk.lines.map((l) => `${l.who}: ${l.text}`).join('\n')}` : 'You speak first.', 'Your line:'].join('\n'), { tokens: 80, timeoutMs: 12000, who: h });
    const l = raw && this.sim.crew().includes(h) && parseTalk(raw, h.name);
    if (l) this._came(h, 'talk', `${l.text} (${l.stance ? `${l.stance.act}${l.stance.kind ? ` ${l.stance.kind}` : ''}` : 'no stance: goes by character'})`);
    return l || null;
  }
  // What somebody does with what they saw (offences.js): 'quiet', 'confront', 'friend', 'report' or null.
  async witness(o, w) {
    this._uses('talk');
    const b = this.sim.boss(), raw = await this._call('witness', WITNESS_SYSTEM, [this.person(w, { about: [o.who, b?.name].filter(Boolean) }), `YOU SAW IT: ${o.who} ${this.sim.offences.text(o)}.`,
      b ? `${b.name} leads you; you ${trustWords(w.trust ?? 50)} them.` : 'Nobody leads you: reporting means saying it by the fire in front of everybody.', this.outlook(), 'One line:'].join('\n'), { tokens: 50, who: w });
    const a = raw && parseWitness(raw);
    if (a) this._came(w, 'witness', `${a.act}: ${a.why}`);
    return a?.act || null;
  }
  // The evening after a death: whoever was closest speaks, whether or not calls are short.
  eulogy(h, names) { return this._fire(h, false, { about: names }); }
  // What they make of the heaviest thing of the day. The conviction, or null.
  async conviction(h, m) {
    this._uses('think');
    const names = [...new Set([...this.sim.crew().map((o) => o.name).filter((n) => n !== h.name), ...m.about])];
    const raw = await this._call('conviction', CONVICTION_SYSTEM, [this.person(h, { about: m.about }), `WHAT KEEPS YOU AWAKE: ${tell(m)}.`, 'One line:'].join('\n'), { tokens: 60, who: h });
    const c = raw && parseConviction(raw, names);
    if (c) this._came(h, 'conviction', `believes: ${c.text}`);
    return c || null;
  }
  // what the leader is told about the others
  politicsText(b) {
    const P = this.sim.politics, o = P.others();
    return `HOW THEY STAND TO YOU: ${o.map((h) => `${h.name} (${personaWords(h.persona).split(';')[0]}) ${trustWords(h.trust ?? 50)}s you${h.refused ? `, refused you ${h.refused}×` : ''}${h.punished ? `, is being punished (${PUNISH[h.punished.how].text})` : ''}`).join('; ')}.`
      + ` YOUR DEFENCE PLAN: ${describePlan(this.sim.plans.plan)} ${wallNow(this.sim.plans)}.${this.sim.t - P.lastPlan > POLITICS.REPLAN ? ' You may draw a new one ("replan").' : ''}`
      + `${(this.sim.groups || []).length ? ` STANDING TOGETHER AGAINST YOU: ${this.sim.groups.map((g) => `${g.members.join(', ')} (${g.cause}${g.demand ? `; they demand: ${g.demand}` : ''})`).join('; ')}.` : ''}`
      + `${this.sim.offences.words() ? ` PROVEN: ${this.sim.offences.words()}.` : ''}`
      + ` RULES: ${this.sim.rules.list.length ? `${this.sim.rules.words()} (${5 - this.sim.rules.list.length} more possible)` : 'none yet, at most five'}${this.sim.rules.talk ? `; they are talking about: "${this.sim.rules.talk.text}"` : ''}.`;
  }

  async elect(crew) {
    const sim = this.sim, names = crew.map((h) => h.name);
    const about = crew.map((c) => `${c.name} (${c.role}, ${c.trait}; ${Math.round(((sim.t - c.came) / SIM.DAY) * 10) / 10} days here, ${c.kills} kills, ${c.done || 0} jobs done${c.boss ? ', leads now' : ''})`).join('; ');
    return Promise.all(crew.map(async (h) => {
      const raw = await this._call('elect', ELECT_SYSTEM, [this.person(h, { about: names }), `THE CANDIDATES: ${about}.`, this.outlook(), 'One line:'].filter(Boolean).join('\n'), { tokens: 70, who: h });
      const v = raw && sim.crew().includes(h) && parseElect(raw, names);
      if (v) { this._came(h, 'elect', `votes for ${v.vote}: ${v.why}`); if (v.vote !== h.name) sim.say(h, v.why, 'choice'); }
      return v ? { voter: h.name, ...v } : null;
    }));
  }
  async planVote(plan, by, why, voters) {
    const sim = this.sim, text = describePlan(plan);
    return Promise.all(voters.map(async (o) => {
      if (o === by) return { who: o.name, yes: true, why: 'my plan' };
      const raw = await this._call('planvote', PLANVOTE_SYSTEM, [this.person(o, { about: [by.name] }), o.trust != null ? `You ${trustWords(o.trust)} ${by.name}.` : '',
        `${by.name} PROPOSES: ${text}${why ? ` Why: ${why}` : ''}`, `NOW: ${describePlan(sim.plans.plan)} ${wallNow(sim.plans)}.`, this.outlook(), 'One line:'].filter(Boolean).join('\n'), { tokens: 60, who: o });
      const v = raw && sim.crew().includes(o) && parseVote(raw, o.name);
      if (v) this._came(o, 'planvote', `${v.yes ? 'yes' : 'no'}: ${v.why}`);
      return v ? { who: o.name, ...v } : null;
    }));
  }
  // The house next door (politics.proposeHouse): the votes in the order of `voters`, null for whoever said nothing.
  async houseVote(house, by, why, voters) {
    const sim = this.sim, beds = sim.countOf('bed'), wood = sim.stock.count('wood');
    return Promise.all(voters.map(async (o) => {
      if (o === by) return { who: o.name, yes: true, why: 'my idea' };
      const raw = await this._call('housevote', HOUSEVOTE_SYSTEM, [this.person(o, { about: [by.name] }), `${by.name} PROPOSES to take over ${house.name} next door, to the ${house.side}. Why: ${why}. There is room for ${house.beds} beds in it.`,
        `NOW: ${voters.length} people, ${beds} beds, chests ${Math.round(sim.stock.fullness() * 100)}% full, ${wood} wood. ${wallNow(sim.plans)}.`, this.outlook(), 'One line:'].join('\n'), { tokens: 60, who: o });
      const v = raw && sim.crew().includes(o) && parseVote(raw, o.name);
      if (v) this._came(o, 'housevote', `${v.yes ? 'yes' : 'no'}: ${v.why}`);
      return v ? { who: o.name, ...v } : null;
    }));
  }
  // why they refused, in their own words (the refusal itself was their character's: politics.js)
  grumble(h, spec, b) {
    if (!this.spare()) return;
    this._call('refuse', REFUSE_SYSTEM, [this.person(h, { about: [b.name] }), `You ${trustWords(h.trust ?? 30)} ${b.name}, your leader.`, `${b.name} ordered you: ${spec.do}${spec.what ? ` ${spec.what}` : ''}${spec.where ? ` (${spec.where})` : ''}. You refused.`].filter(Boolean).join('\n'), { tokens: 50, who: h })
      .then((raw) => { if (raw && this.sim.crew().includes(h)) { const t = stripLine(raw, h.name); if (t) { this._came(h, 'refuse', t); this.sim.say(h, t, 'talk'); } } }).catch(oops);
  }
  // What a group does, in its speaker's words (politics.groupAct carries it out).
  async groupAct(g, speaker) {
    const sim = this.sim, b = sim.boss(), others = g.members.filter((n) => n !== speaker.name), half = g.members.length >= sim.crew().length / 2;
    const raw = await this._call('group', GROUP_SYSTEM, [this.person(speaker, { about: [...others, b?.name] }), b ? `You ${trustWords(speaker.trust ?? 30)} ${b.name}, your leader.` : '',
      `YOU STAND WITH ${others.join(', ')} AGAINST: ${g.cause}.${g.demand ? ` You already demanded: ${g.demand}.` : ''}`, half ? 'Half of the settlement or more stands with you.' : 'You are fewer than half of the settlement: no election.', this.outlook(), 'One line:'].filter(Boolean).join('\n'), { tokens: 60, who: speaker });
    const o = raw && sim.crew().includes(speaker) && parseGroup(raw, speaker.name);
    if (o) this._came(speaker, 'group', `${o.act}: ${o.text}`);
    return o || null;
  }
  // A round of a rule: everybody says whether they agree, or what they would change.
  async ruleRound(talk, voters) {
    const sim = this.sim, before = talk.history.flatMap((r) => r.answers.filter((a) => !a.agree).map((a) => `round ${r.round}, "${r.text}": ${a.who} wanted ${a.text}`));
    return Promise.all(voters.map(async (v) => {
      if (v.name === talk.by) return { who: v.name, agree: true, text: 'my proposal' };
      const raw = await this._call('rule', RULE_SYSTEM, [this.person(v, { about: [talk.by] }), this.outlook(),
        `${talk.by} PROPOSES ${talk.drop != null ? 'TO DROP A RULE' : talk.replace != null ? `A RULE INSTEAD OF RULE ${talk.replace}` : 'A RULE'}. Round ${talk.round} of ${ROUNDS}.`, before.length ? `SAID BEFORE: ${before.slice(-6).join('; ')}.` : '', `THE RULE NOW: "${talk.text}"`, 'One line:'].filter(Boolean).join('\n'), { tokens: 60, who: v });
      const a = raw && sim.crew().includes(v) && parseRuleAnswer(raw, v.name);
      if (a) this._came(v, 'rule', `${a.agree ? 'agrees' : 'would change'}: ${a.text}`);
      return a ? { who: v.name, ...a } : null;
    }));
  }
  // The proposer rewrites the rule to meet the objections. The text, or null.
  async ruleRewrite(talk, by, no) {
    const raw = await this._call('rulerewrite', REWRITE_SYSTEM, [this.person(by, { about: no.map((a) => a.who) }), `YOUR RULE: "${talk.text}"`, `WHAT THEY SAID: ${no.map((a) => `${a.who}: ${a.text}`).join('; ')}.`, 'The rule, rewritten:'].join('\n'), { tokens: 70, who: by });
    const t = raw && this.sim.crew().includes(by) && parseRewrite(raw, this.sim.crew().map((h) => h.name));
    if (t) this._came(by, 'rulerewrite', t);
    return t || null;
  }
  // What the game can hold them to, when the plain reading found nothing.
  async ruleJudge(text) {
    const raw = await this._call('rulejudge', RULEJUDGE_SYSTEM(RULE_KINDS), `THE RULE: "${text}"`, { tokens: 60 });
    return raw ? parseRuleJudge(raw, RULE_KINDS, Object.keys(PUNISH)) : null;
  }

  // The leader draws the defence plan; what cannot be built is sent back once.
  async designDefence(why) {
    const sim = this.sim, b = sim.boss();
    if (!b || this.planning) return;
    this.planning = true;
    const extra = sim.takeover.extra, yard = sim.homes.yard(extra), footprints = sim.homes.footprints(extra); // with the house they are about to take
    let errors = [], plan = null;
    try {
      for (let i = 0; i < 2 && !plan && sim.boss() === b; i++) {
        const raw = await this._call('defence', defenceSystem(yard, footprints), this.defencePrompt(b, why, errors), { big: true, tokens: 1300, timeoutMs: 60000, as: b });
        if (!raw) break;
        const r = checkPlan(readJson(raw), { yard, footprints });
        if (r.plan) plan = r.plan; else errors = r.errors || ['the answer was not a plan'];
        this._came(b, 'defence', r.plan ? `a plan: ${describePlan(r.plan)}${r.notes?.length ? `\nchanged on the way: ${r.notes.join('; ')}` : ''}` : `could not be built: ${errors.join('; ')}`);
      }
    } finally { this.planning = false; }
    if (sim.over || sim.boss() !== b) return;
    if (!plan) {
      // no plan from the model: their instinct, if it would change anything at all
      const own = sim.politics.instinctPlan(b);
      if (errors.length) sim.log('trouble', `${b.name}'s plan could not be built (${errors[0]}). They go by what their instinct says.`, b);
      if (own && (extra || errors.length || sim.politics.wouldChange(b, sim.plans.plan, sim.plans.share()))) plan = own;
    }
    if (plan) sim.politics.propose(plan, b, plan.why || why);
  }
  // The founding: nobody leads yet. Each draws how they would defend the place with their own model,
  // then each chooses one of the plans with it. Whoever gives nothing usable goes by character
  // (politics.js found). Off, offline or near the cap: all of it by character, at once.
  async found() {
    const sim = this.sim;
    if (!sim.founding) return;
    const cfg = await this.readCfg().catch(() => ({ enabled: false }));
    if (!sim.founding) return;
    if (!cfg.enabled || this.offline || !this.spare()) { sim.politics.found(); return; }
    const crew = sim.crew(), why = 'nobody leads yet: say how YOU would defend the place, then all of you choose one plan';
    const drawn = await Promise.all(crew.map(async (h) => {
      let errors = [];
      for (let i = 0; i < 2; i++) {
        const raw = await this._call('defence', defenceSystem(sim.plans.yard, sim.homes.footprints()), this.defencePrompt(h, why, errors, { founding: true }), { tokens: 1300, timeoutMs: 60000, who: h }).catch(() => null);
        if (!raw) return null;
        const r = checkPlan(readJson(raw), { yard: sim.plans.yard, footprints: sim.homes.footprints() });
        this._came(h, 'defence', r.plan ? `a plan: ${describePlan(r.plan)}` : `could not be built: ${(r.errors || ['no plan']).join('; ')}`);
        if (r.plan) return { by: h, plan: r.plan };
        errors = r.errors || ['the answer was not a plan'];
      }
      return null;
    }));
    if (!sim.founding || sim.over) return; // instinct came first (FOUNDING s)
    const offers = crew.map((h, i) => drawn[i] || sim.politics.instinctOffer(h)).filter((o) => o.plan);
    const list = offers.map((o, i) => `${i + 1}. ${o.by.name}'s: ${describePlan(o.plan)}${o.plan.why ? ` "${o.plan.why}"` : ''}`).join('\n');
    const ballots = await Promise.all(crew.map(async (h) => {
      const raw = await this._call('foundvote', FOUNDVOTE_SYSTEM, [this.person(h), `THE PLANS:\n${list}`, `Yours is number ${offers.findIndex((o) => o.by === h) + 1}.`, 'One line:'].join('\n'), { tokens: 40, who: h }).catch(() => null);
      const v = raw && parseFoundVote(raw, offers.length);
      if (v) this._came(h, 'foundvote', `chose ${offers[v.pick].by.name}'s plan`);
      return v && { voter: h, ...v };
    }));
    if (!sim.founding || sim.over) return;
    sim.politics.found(offers.filter((o) => sim.crew().includes(o.by)).length === offers.length ? offers : null, ballots.filter((b) => b && sim.crew().includes(b.voter)));
  }
  defencePrompt(b, why, errors, { founding = false } = {}) {
    const sim = this.sim, t = sim.stock.total(), from = {};
    for (const w of sim.waves) for (const s of w.sides) from[s] = (from[s] || 0) + 1;
    const P = sim.plans.plan;
    return [this.person(b), `Why now: ${why}.`, `YOUR PEOPLE: ${sim.crew().length}. STORES: ${t.wood || 0} wood, ${t.nails || 0} nails, ${t.metal || 0} metal, ${t.seed || 0} seeds.`,
      `ATTACKS SO FAR: ${Object.keys(from).length ? Object.entries(from).map(([s, n]) => `${n}× from the ${s}`).join(', ') : 'none yet'}. ${this.outlook()}`,
      founding ? 'NOBODY LEADS YET and nothing is built: this is how YOU would do it.' : `THE PLAN NOW: ${describePlan(P)} Corners ${JSON.stringify(P.wall.corners)}, walled sides ${JSON.stringify(P.wall.sides || ['all'])}, gates ${JSON.stringify(P.wall.gates)}. ${wallNow(sim.plans)}: what you keep of it is not built twice.`,
      aroundText(sim),
      errors.length ? `YOUR LAST PLAN COULD NOT BE BUILT: ${errors.join('; ')}.` : '', 'Your plan as JSON:'].filter(Boolean).join('\n');
  }

  // ---- the others ----

  async _choose(h) {
    const sim = this.sim, list = [...choices(sim, h, 4), ...wishes(sim, h).filter((w) => !makeJob(sim, h, w.spec).no).slice(0, 2)];
    if (list.length < 2) return;
    const name = (p) => p.text ? `${p.text} (${p.spec.why})` : `${p.spec.do}${p.spec.what ? ` ${sim.nameOf(p.spec.what)}` : ''}${p.spec.who ? ` ${p.spec.who}` : ''}${p.spec.where ? ` (${p.spec.where})` : ''}: ${p.spec.why}`;
    const raw = await this._call('survivor', MEMBER_SYSTEM, memberPrompt({ who: this.person(h), last: h.thought, goal: h.boss || !sim.boss() ? '' : `${sim.goal || 'nothing said'} (you ${trustWords(h.trust ?? 50)} ${sim.boss().name})`, now: this.outlook() }, list.map(name)), { tokens: 90, who: h });
    const o = raw && parseMember(raw, list.length, h.name);
    if (!o || !sim.crew().includes(h)) return;
    h.next = { ...list[o.pick].spec, by: 'choice' };
    this._came(h, 'survivor', `chose ${o.pick + 1}: ${name(list[o.pick])}`);
    if (o.text) { h.thought = o.text; sim.say(h, o.text, 'choice'); }
  }

  // At dusk: two of them say what they miss, and the leader writes the diary.
  council() {
    const sim = this.sim, crew = sim.crew().filter((h) => !h.asleep);
    for (const h of crew.sort(() => Math.random() - 0.5).slice(0, 2)) this._fire(h).catch(oops); // two speak, at most one wish is voted on
    this._diary().catch(oops);
  }
  async _fire(h, idle = false, { about = [] } = {}) {
    const sim = this.sim, t = sim.waves.at(-1);
    const raw = await this._call('evening', FIRE_SYSTEM, [this.person(h, { about }), about.length ? `THIS EVENING ALL OF YOU SIT TOGETHER FOR ${about.join(' AND ')}, WHO DIED. You were closest to them, and the others look at you. Speak about them ("say"): what they were like, what you will miss. No wish and no rule now.` : '', this.report(), t ? '' : 'You have not been here for long.',
      idle ? 'You have a quiet hour and look around: what would make life here safer, easier or better? Think of something nobody has made yet.' : '',
      Math.random() < 0.65 ? 'If you propose something, make it an ITEM this time: to carry, wear, eat, drink from or keep something in.' : '',
      sim.book?.list.length ? `ALREADY THOUGHT OF: ${sim.book.list.filter((e) => !sim.book.constructor.stale(e) && !e.banned).slice(-25).map((e) => e.name).join(', ')}.${this._turned().length ? ` VOTED DOWN LATELY: ${this._turned().map((t) => t.name).join(', ')}.` : ''}${sim.book.bannedNames().length ? ` NEVER AGAIN (taken back): ${sim.book.bannedNames().slice(-30).join(', ')}.` : ''}` : '', 'JSON:'].filter(Boolean).join('\n'), { tokens: 260, who: h });
    const o = raw && sim.crew().includes(h) && parseFire(raw, h.name);
    if (!o) return false;
    if (about.length) { o.wish = null; o.rule = null; }
    const rule = o.rule && !sim.rules.talk ? sim.rules.proposeToday(h, o.rule) : 'they are talking about another rule';
    this._came(h, 'evening', [o.wish ? `wishes for ${o.wish.name}: ${o.wish.purpose || ''}` : 'no wish', o.rule ? `rule: ${o.rule.text || `drop ${o.rule.drop}`}${rule ? ` (${rule})` : ''}` : ''].filter(Boolean).join('\n'));
    if (o.say) { h.thought = o.say; sim.say(h, o.say); }
    if (o.wish) this.wish(h, o.wish);
    return !!o.say;
  }
  async _diary() {
    const sim = this.sim, b = sim.boss() || sim.crew().slice().sort((x, y) => x.came - y.came)[0], day = dayOf(sim.t);
    const rows = sim.rows.filter((r) => t(r) && ['wave', 'damage', 'death', 'life', 'milestone', 'loot', 'idea', 'health', 'decision'].includes(r.kind)).slice(-45).map((r) => `${r.clock} ${r.who && !r.text.includes(r.who) ? `${r.who}: ` : ''}${r.text}`);
    function t(r) { return r.day >= day - 1; }
    if (!b) return;
    const raw = await this._call('diary', DIARY_SYSTEM, `${this.person(b)}\nDay ${day}.\nWHAT HAPPENED:\n${rows.join('\n')}`, { tokens: 180, as: b });
    if (raw) sim.log('diary', raw.replace(/\s+/g, ' ').replace(/[<>]/g, '').trim().slice(0, 500), b);
  }

  async _battle() {
    const sim = this.sim, b = sim.boss(), f = sim.fight;
    if (!b || !f) return;
    const near = Object.fromEntries(SIDES.map((s) => [s, 0]));
    for (const z of sim.world.zombies.values()) near[Math.abs(z.z) >= Math.abs(z.x) ? (z.z < 0 ? 'north' : 'south') : z.x > 0 ? 'east' : 'west']++;
    const raw = await this._call('battle', BATTLE_SYSTEM, [`${this.person(b, { short: true })} The attack has been going on for ${Math.round(sim.t - f.t0)} seconds.`,
      `ZOMBIES: ${SIDES.filter((s) => near[s]).map((s) => `${s} ${near[s]}`).join(', ') || 'none in sight'}; ${sim.inside || 0} of them inside the wall.`,
      `WALL: ${SIDES.map((s) => { const d = sim.plans.side(s); return `${s} ${!d.walled ? 'no wall' : d.share >= 1 ? 'closed' : d.share > 0.7 ? 'has holes' : 'open'}`; }).join(', ')}.`,
      `PEOPLE: ${sim.crew().map((h) => `${h.name} ${this.state(h) || 'fine'}`).join(', ')}.`].join('\n'), { tokens: 60, timeoutMs: 8000, as: b });
    const o = raw && parseBattle(raw, b.name);
    if (!o || !sim.fight || !sim.boss()) return;
    // falling back behind a closed wall would only give it up
    sim.stance = o.stance === 'house' && sim.plans.enclosed() && !sim.inside ? null : o.stance;
    this._came(b, 'battle', `stance: ${sim.stance || 'at the wall'}`);
    if (o.text) sim.say(sim.boss(), o.text, 'order');
  }

  // ---- the zombie leader ----

  async warlord(next) {
    const sim = this.sim, name = leaderName(`longsim:${sim.seed}`);
    const sides = SIDES.map((s) => { const d = sim.plans.side(s); return `${s}: ${d.share >= 1 ? 'closed wall' : d.share > 0.5 ? 'wall with gaps' : d.share > 0 ? 'a few pieces of wall' : 'open ground'}${d.up ? (d.hp > 0.85 ? ', solid' : d.hp > 0.5 ? ', damaged' : ', weak') : ''}, ${d.traps > 8 ? 'many' : d.traps > 2 ? 'some' : d.traps ? 'few' : 'no'} traps${s === 'north' || s === 'south' ? ', a gate' : ''}`; });
    const past = sim.waves.slice(-5).map((w) => `${w.sides.join('+')} ${w.tactic}: ${/nobody died/.test(w.result) ? 'killed nobody' : 'killed some'}, ${/^.*, 0 parts/.test(w.result) ? 'broke nothing' : 'broke through some wall'}`);
    const raw = await this._call('warlord', WARLORD_SYSTEM, [`You are ${name}. You lead ${next.size} zombies tonight against ${words(sim.crew().length, 2, 5, 9)} survivors.`, 'THEIR SETTLEMENT:', ...sides, past.length ? `YOUR LAST ATTACKS:\n${past.join('\n')}` : 'This is your first attack.', 'One line:'].join('\n'), { tokens: 90 });
    const o = raw && parseWarlord(raw);
    if (o) next.plan = { ...o, name };
    else next.name = name;
  }

  // ---- wishes ----

  wish(h, w, model = h.model) {
    const sim = this.sim, book = sim.book, day = dayOf(sim.t);
    const known = sim.buildRecipe(w.name) || sim.craftRecipe(w.name) || [...sim.ideas.values()].find((d) => sameIdea(d.name, w.name));
    if (known || !book) return;
    if (this._turned().some((t) => sameIdea(t.name, w.name))) return;
    const gone = book.banned(w.name);
    if (gone) { gone.asked = (gone.asked || 1) + 1; book.onChange(); return; } // taken back: never again
    const old = book.like(w.name);
    if (old) { old.asked = (old.asked || 1) + 1; book.onChange(); return; } // judged before: that stands
    if (this.wishDay[0] !== day) this.wishDay = [day, 0];
    if (sim.t - this.wishT < MIND.WISH_GAP || this.wishDay[1] >= MIND.WISHES_PER_DAY) return;
    this.wishT = sim.t; this.wishDay[1]++;
    this._vote(h, w, model).catch(oops);
  }

  _turned() { const s = this.sim; return (s.turned ||= []).filter((t) => dayOf(s.t) - t.day < MIND.AGAIN); }

  // Everybody is asked for themselves. Only with three quarters behind it a wish becomes an
  // idea at all; the rest stays in the log.
  async _vote(h, w, model = h.model) {
    const sim = this.sim, day = dayOf(sim.t), others = sim.crew().filter((o) => o !== h);
    sim.log('vote', `${h.name} proposes: ${w.name}. ${w.purpose} Everybody votes.`, h);
    const have = [...Object.values(BUILD), ...Object.values(CRAFT)].map((r) => r.name).concat([...sim.ideas.values()].map((d) => `${d.name} (${FX[d.effect].what.split(/[:,(]/)[0]})`)).join(', ');
    const t = sim.stock.total(), list = await Promise.all(others.map(async (o) => {
      const raw = await this._call('vote', VOTE_SYSTEM, [this.person(o, { about: [h.name] }),
        `${h.name} proposes: ${w.name}. What for: ${w.purpose || 'did not say'}. Material: ${w.materials.join(', ') || 'did not say'}.`,
        `${this.outlook()} STORES: ${Object.entries(t).map(([id, n]) => `${sim.nameOf(id).toLowerCase()} ${n}`).join(', ')}. WATER: ${sim.barrels().reduce((n, b) => n + Math.floor((b.water || 0) / BARREL.CUP), 0)} cups for ${others.length + 1} people.`,
        `YOU CAN MAKE ALREADY: ${have}.`, 'One line:'].join('\n'), { tokens: 70, who: o });
      const v = raw && parseVote(raw, o.name);
      this._came(o, 'vote', v ? `${v.yes ? 'yes' : 'no'}: ${v.why}` : 'said nothing');
      return { who: o.name, model: o.model || null, yes: !!v?.yes, why: v ? v.why : 'said nothing', silent: !v };
    }));
    if (sim.over) return;
    if (list.length && list.every((v) => v.silent)) { sim.log('vote', `No vote on ${w.name}: nobody could be asked.`); return; } // the models are away
    const votes = { yes: 1 + list.filter((v) => v.yes).length, of: list.length + 1, list: [{ who: h.name, model: model || null, yes: true, why: 'my idea' }, ...list] };
    const won = votes.yes / votes.of >= MIND.MAJORITY;
    sim.log('vote', `${w.name}: ${votes.yes} of ${votes.of} are for it. ${won ? 'It will be looked into.' : 'Not enough, forget it.'}`, null, { votes: votes.list });
    if (!won) { (sim.turned ||= []).push({ name: w.name, day, yes: votes.yes, of: votes.of }); if (sim.turned.length > 40) sim.turned.shift(); return; }
    await this._judge(h, w, votes);
  }

  async judge(w) {
    const sim = this.sim, have = [...Object.keys(BUILD), ...Object.keys(CRAFT), ...[...sim.ideas.values()].map((d) => `${d.name} (${d.effect})`)].join(', ');
    const raw = await this._call('judge', JUDGE_SYSTEM, judgePrompt(w, have), { big: true, tokens: 500, timeoutMs: 40000 });
    return raw ? parseJudge(raw) : null;
  }
  async _judge(h, w, votes = null) {
    const sim = this.sim, o = (await this.judge(w)) || (await this.judge(w));
    if (!o) { sim.log('trouble', `Nobody could work out how to make ${w.name}.`); return; }
    const def = shapeIdea(o, w.name), same = def ? [...sim.ideas.values()].filter((d) => d.effect === def.effect).length : 0, enough = same >= MIND.PER_EFFECT;
    if (enough && o.verdict === 'fits') o.reason = `it would do the same as ${same} things they have already`;
    const gone = def && sim.book.banned(def.name, def);
    if (gone) { sim.log('idea', `${w.name} would be ${gone.name} again, and the watcher took that back. Not made.`, h); return; }
    const fits = o.verdict === 'fits' && !!def && !enough;
    if (sim.book.like(w.name)) return;
    sim.book.add({ name: def?.name || w.name, wish: w, by: h.name, model: votes?.list[0].model || h.model || null, votes, run: sim.id, day: dayOf(sim.t), status: fits ? 'built-in' : 'rejected', verdict: def || o.verdict !== 'fits' ? o.verdict : 'far-fetched', reason: o.reason || (def ? '' : 'nothing in this game it could do'), def });
    if (fits) { sim.adopt(def); sim.log('idea', `New: ${def.name}. ${def.about}`, h, { cost: def.cost, effect: def.effect, amount: def.num }); }
    else sim.log('idea', `Noted but not built: ${w.name} (${enough && o.verdict === 'fits' ? 'nothing new' : o.verdict}). ${o.reason}`, h);
  }
}
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const oops = (e) => console.warn('[longsim] a thought failed:', e?.message || e);
