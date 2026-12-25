// Plays a story the way a person does: sees what the client is sent, walks with the movement
// keys, aims, shoots, answers. Nothing here sets a flag or moves a body; every step goes through
// handleInput, handleAttack and StoryRunner.handle. Decisions come from `decide`, which gets the
// situation in words and a numbered list: a fixed plan in the tests, a model in story-play.mjs.

import { WEAPONS, PLAYER } from '../../shared/constants.js';
import { findHumanPath } from '../path.js';
import { dist2 } from '../combat.js';
import { PITCH } from './trials.js';

const EYE = PLAYER.EYE_HEIGHT;

export class Pilot {
  constructor(runner, decide) {
    Object.assign(this, { runner, decide, plan: null, asking: false, log: [], path: null, pathT: 0, stuck: 0, wait: 0, toolT: 0 });
  }
  get world() { return this.runner.world; }
  get me() { return this.runner.player; }
  do(msg) { this.runner.handle(this.me, msg); }

  // ---- deciding ----
  ask(kind, situation, options, then) {
    if (this.asking) return;
    this.asking = true;
    Promise.resolve(this.decide({ kind, situation, options: options.map((o) => o.text) })).then((r) => {
      const i = Number.isInteger(r?.pick) && options[r.pick] ? r.pick : 0;
      this.log.push({ t: Math.round(this.world.time), kind, goal: this.runner.goal?.text, situation, options: options.map((o) => o.text), pick: options[i].text, why: r?.why || '', ...(r?.trial ? { trial: r.trial } : {}) });
      then(options[i], r || {});
      this.asking = false;
    });
  }

  situation() {
    const v = this.runner.view(), m = this.me;
    const out = [`Chapter ${v.chapter.n} of ${v.chapter.of}, "${v.chapter.title}". ${v.chapter.intro}`, `Goal: ${v.goal.text}.`, `Health ${Math.round(m.hp)} of ${m.maxHp}.`];
    if (v.bag.length) out.push(`In the bag: ${v.bag.map((b) => b.name).join(', ')}.`);
    if (v.notes.length) out.push(`Notes: ${v.notes.slice(-6).join(' ')}`);
    if (v.goal.waves) out.push(`Attack ${v.goal.wave} of ${v.goal.waves}, ${v.goal.left} of the dead left.`);
    return out.join('\n');
  }

  // ---- hands and feet ----
  input(x, z, extra = {}) { this.world.handleInput(this.me, { move: { x, z }, yaw: this.me.yaw, pitch: this.me.pitch || 0, ...extra }); }
  stop() { this.input(0, 0); }

  // One step of the way to `to`. True once within `r`.
  walk(to, r, dt, sprint = false) {
    const m = this.me, w = this.world;
    if (dist2(m.x, m.z, to.x, to.z) < r * r && Math.abs(m.y - to.y) < 1.6) { this.path = null; this.stop(); return true; }
    this.pathT -= dt;
    const moved = this.goal && (dist2(this.goal.x, this.goal.z, to.x, to.z) > 1 || Math.abs(this.goal.y - to.y) > 1);
    if ((!this.path?.length && this.pathT < 5) || moved || (this.stuck > 1.2 && this.pathT < 4) || this.pathT <= 0) {
      const on = w.ladderAt(m.x, m.z, m.y); // halfway up or down there is nothing to plan
      if (on && m.y > on.base + 0.3 && m.y < on.top - 0.3 && this.path?.length) { this.pathT = 1; } else {
        let goal = to; // one search reaches 70 m: further away, head for the point on the line first
        const d = Math.hypot(to.x - m.x, to.z - m.z);
        if (d > 64) goal = { x: m.x + ((to.x - m.x) / d) * 45, y: to.y, z: m.z + ((to.z - m.z) / d) * 45 };
        this.path = findHumanPath(w, m, goal.x, goal.z, goal.y).path || []; this.goal = { ...to }; this.pathT = 6; this.stuck = 0;
      }
    }
    const p = (this.path ||= []);
    while (p.length && !p[0].climb && dist2(m.x, m.z, p[0].x, p[0].z) < 0.3 ** 2 && Math.abs(m.y - p[0].y) < 1) p.shift();
    let aim = p[0] || to, dx, dz;
    const ladder = p[0]?.climb ? p[0] : p[1]?.climb && dist2(m.x, m.z, p[0].x, p[0].z) < 1.2 ? p[1] : null;
    if (ladder) {
      const s = w.structures.get(ladder.climb), nx = Math.sin(s.rot || 0), nz = Math.cos(s.rot || 0), off = Math.hypot(m.x - s.x, m.z - s.z);
      if (p[0] !== ladder) p.shift();
      if (Math.abs(m.y - ladder.y) < 0.12 || (ladder.y < m.y && m.y - ladder.y < 0.3)) { // level with the floor: off it
        dx = ladder.x - m.x; dz = ladder.z - m.z;
        if (Math.hypot(dx, dz) < 0.35) { p.shift(); this.stop(); return false; }
      } else if (ladder.y > m.y) { // up: to the rungs, then into them
        if (off > 0.75) { dx = s.x + nx * 0.4 - m.x; dz = s.z + nz * 0.4 - m.z; } else { dx = -nx; dz = -nz; }
      } else if (off > 0.4) { dx = s.x + nx * 0.2 - m.x; dz = s.z + nz * 0.2 - m.z; } else { this.stop(); return false; } // down: hang on and slide
    } else { dx = aim.x - m.x; dz = aim.z - m.z; }
    const len = Math.hypot(dx, dz) || 1;
    for (const d of [...w.doors.values(), ...w.structures.gates]) { // a hand on every door that is in the way
      if (d.open || d.broken || dist2(m.x, m.z, d.x, d.z) > 1.7 ** 2 || Math.abs((d.y ?? w.baseOf(d)) - m.y) > 1.5) continue;
      if (((d.x - m.x) * dx + (d.z - m.z) * dz) / len > 0) w.handleUseDoor(m, { doorId: d.id });
    }
    const before = this.was;
    this.was = { x: m.x, y: m.y, z: m.z };
    this.stuck = before && Math.hypot(m.x - before.x, m.y - before.y, m.z - before.z) < 0.03 ? this.stuck + dt : 0;
    if (this.stuck > 1) { const a = Math.random() * 6.3; dx = Math.sin(a); dz = Math.cos(a); }
    m.yaw = Math.atan2(dx, dz);
    this.input(dx / Math.max(len, 1e-3) * (this.stuck > 1 ? len : 1), dz / Math.max(len, 1e-3) * (this.stuck > 1 ? len : 1), { yaw: m.yaw, sprint });
    return false;
  }

  slot(id) { return this.me.belt.findIndex((s) => s?.id === id); }
  hold(id) { const i = this.slot(id); if (i < 0) return false; if (this.me.equipped !== i) this.world.handleEquip(this.me, { slot: i }); return true; }

  threat(range) {
    const m = this.me, w = this.world;
    let best = null, bd = range * range;
    for (const z of w.zombies.values()) {
      if (z.held || z.hp <= 0 || z.lane || z.cave || (this.runner.goal?.kind === 'lock' && !z.freed)) continue;
      const d = dist2(m.x, m.z, z.x, z.z);
      if (d < bd && Math.abs(z.y - m.y) < 4 && !w.losBlocked(m.x, m.y + EYE, m.z, z.x, z.y + 1.2, z.z)) { bd = d; best = z; }
    }
    return best && { z: best, d: Math.sqrt(bd) };
  }

  // Aim, with a human's unsteady hand, and pull the trigger. Steps back from what comes close.
  fight({ z, d }) {
    const m = this.me, w = this.world, bullets = m.belt.some((s) => s?.id === 'bullet') || Object.values(m.mags || {}).some((n) => n > 0);
    const gun = bullets && this.slot('pistol') >= 0;
    if (!this.hold(gun ? 'pistol' : 'bat')) this.hold('flashlight');
    const o = { x: m.x, y: m.y + EYE, z: m.z }, wob = () => (Math.random() - 0.5) * 0.35;
    const dir = { x: z.x + wob() - o.x, y: z.y + (z.crawl ? 0.4 : 1.35) + wob() - o.y, z: z.z + wob() - o.z };
    const yaw = Math.atan2(dir.x, dir.z), pitch = Math.atan2(dir.y, Math.hypot(dir.x, dir.z));
    const back = gun ? d < 4 : d < 1.1, close = !gun && d > (WEAPONS.bat.range || 1.5) * 0.8;
    const s = back ? -1 : close ? 1 : 0;
    this.input(Math.sin(yaw) * s, Math.cos(yaw) * s, { yaw, pitch });
    if (m.attackCd <= 0 && (gun || d < (WEAPONS.bat.range || 1.5))) w.handleAttack(m, { origin: o, dir });
  }

  // ---- once per tick, before the world ----
  step(dt) {
    const r = this.runner, m = this.me, g = r.goal;
    if (r.ending || !g || !m || m.dead || !this.world.humans.has(m.id)) { this.plan = null; this.path = null; return; }
    this.toolT -= dt;
    if (this.last !== g) { this.last = g; this.plan = null; this.path = null; }
    if (this.asking) { this.stop(); return; }
    if (r.talk) { this.stop(); this.converse(); return; }

    const t = this.threat(r.tools.repel ? 5 : g.kind === 'hold' ? 22 : g.sprint ? 3 : 11);
    // running away: the repeller for whatever gets close, and on
    if (g.sprint && r.state.tools.repeller && !r.tools.repel && this.toolT <= 0 && this.threat(4)) { this.toolT = 60; this.do({ action: 'tool', tool: 'repeller' }); }
    if (t) {
      if (t.d < 7 && m.hp < 45 && r.state.tools.repeller && !r.tools.repel && this.toolT <= 0) { this.toolT = 12; this.do({ action: 'tool', tool: 'repeller' }); }
      if (!r.using || t.d < 3) { this.fight(t); return; }
    }
    if (m.hp < 60 && m.attackCd <= 0 && this.hold('medkit')) { this.stop(); this.world.handleConsume(m); return; }
    if (r.using) { this.stop(); return; }
    this[g.kind](dt, g);
  }

  converse() {
    const v = this.runner.view().talk;
    if (v.answers.length === 1) { this.do({ action: 'answer', n: 0 }); return; } // nothing to decide
    this.ask('answer', `${this.situation()}\n${v.name} says: "${v.text}"`, v.answers.map((text) => ({ text })), (o) => {
      this.do({ action: 'answer', n: Math.max(0, v.answers.indexOf(o.text)) });
    });
  }

  // Who to see first is the player's business: everybody else may be talked to as well.
  talk(dt, g) {
    if (!this.plan) {
      const r = this.runner, others = Object.values(r.people).filter((p) => p.cast !== g.who && p.cast !== g.shut?.in && !p.knocked && Math.abs(p.y - this.me.y) < 2 && !this.visited?.has(`${r.state.ch}${p.cast}`));
      const name = (id) => r.story.cast[id].name;
      if (!others.length) { this.plan = { who: g.who }; return; }
      this.ask('next', this.situation(), [{ text: `Go to ${name(g.who)}`, who: g.who }, ...others.map((p) => ({ text: `Have a word with ${name(p.cast)} first`, who: p.cast }))], (o) => {
        this.plan = { who: o.who }; (this.visited ||= new Set()).add(`${r.state.ch}${o.who}`);
      });
      return;
    }
    const p = this.runner.people[this.plan.who];
    if (p.knocked) { this.stop(); return; }
    if (this.walk(p, 2, dt)) { this.do({ action: 'talk', id: this.plan.who }); if (this.plan.who !== g.who) this.plan = null; }
  }

  go(dt, g) {
    const r = this.runner;
    if (r.state.tools.lure && !r.tools.lures.length && this.toolT <= 0 && this.threat(16)) { this.toolT = 25; this.do({ action: 'tool', tool: 'lure' }); }
    if (r.flight?.step === 'gates') { // up with both, then out: a hand needs its time for each
      if (!this.walk(r.at('levers'), 1.5, dt, true)) { this.wait = 1.5; return; }
      if ((this.wait -= dt) <= 0) { this.do({ action: 'lock', what: r.lock.outer ? 'inner' : 'outer' }); this.wait = 1.5; }
      return;
    }
    this.walk(g.sprint ? r.target() : r.at(g.to), g.r * 0.6, dt, !!g.sprint);
  }

  use(dt, g) { this.useObject(g.object, dt); }
  useObject(id, dt) {
    const o = this.runner.objects().find((x) => x.id === id);
    if (!o) return false;
    if (!this.walk(o, 1.8, dt)) return false;
    this.do({ action: 'use', id });
    return true;
  }

  carry(dt) {
    const r = this.runner;
    if (!this.plan) {
      const left = r.objects().filter((o) => r.story.objects[o.id]?.supply);
      const item = (o) => r.story.items[r.story.objects[o.id].take];
      const opts = left.map((o) => ({ text: `Fetch: ${item(o).name} (${item(o).text})`, id: o.id }));
      if (r.supplies) opts.push({ text: 'Go home with what I have', home: true });
      this.ask('carry', `${this.situation()}\nCarrying ${r.supplies} of ${r.story.carry} things.`, opts, (o) => { this.plan = o; });
      return;
    }
    if (this.plan.home) { this.walk(r.at('yard'), 3, dt); return; }
    if (r.state.got[this.plan.id]) { this.plan = null; return; }
    this.useObject(this.plan.id, dt);
  }

  find(dt) {
    const r = this.runner;
    if (!this.plan) {
      const heard = r.state.notes.filter((n) => /Hz/.test(n));
      const opts = r.objects().filter((o) => r.story.objects[o.id]?.listen && !this.heard?.has(o.id)).map((o) => ({ text: `Hold the recorder to: ${o.name.replace(' (listen)', '')}`, id: o.id }));
      if (!opts.length) { this.heard = null; return; }
      this.ask('find', `${this.situation()}\nWhat you know so far: ${heard.join(' ')}`, opts, (o) => { this.plan = o; });
      return;
    }
    if (this.useObject(this.plan.id, dt)) { (this.heard ||= new Set()).add(this.plan.id); this.plan = null; this.wait = 1.5; }
  }

  // At the levers of the cave gates: look, pull one, see what it did.
  lock(dt) {
    const r = this.runner, l = r.lock;
    if (!this.walk(r.at('levers'), 1.5, dt)) return;
    const n = l.count(), now = `${l.outer}${l.inner}${l.horn}${n.tunnel}${n.chamber}${n.pen}`;
    this.wait -= dt;
    if (now === this.seen && this.wait > 0) return; // nothing has changed: keep watching for a while
    this.seen = now;
    const state = [this.situation(), `Horn: ${l.horn ? 'sounding, it calls the dead in the caves' : 'silent'}. Outer gate: ${l.outer ? 'UP' : 'down'}. Inner gate: ${l.inner ? 'UP' : 'down'}.`,
      `The dead: ${n.tunnel} coming through the caves to the outer gate, ${n.chamber} in the chamber between the gates, ${n.pen} in the cage. The cage holds one.`,
      ...(this.told ? [`Your last lever did nothing: ${this.told}`] : [])].join('\n');
    this.ask('lock', state, [
      { text: 'Wait and watch', what: null }, { text: l.horn ? 'Silence the horn' : 'Sound the horn', what: 'horn' },
      { text: l.outer ? 'Lower the outer gate' : 'Raise the outer gate', what: 'outer' }, { text: l.inner ? 'Lower the inner gate' : 'Raise the inner gate', what: 'inner' },
    ], (o) => {
      // what a player reads on the screen when a lever refuses
      const before = r.message?.n;
      if (o.what) this.do({ action: 'lock', what: o.what });
      this.told = o.what && r.message?.n !== before ? r.message.text : null;
      this.wait = o.what ? 1 : 4; this.seen = null; if (!o.what) this.seen = now; });
  }

  trial(dt) {
    const r = this.runner, t = r.trial;
    if (t.broke) { this.stop(); return; }
    if (!this.walk(r.at('desk'), 1.2, dt) || t.solved || r.lead) return; // they are still bringing it
    this.wait -= dt;
    if (this.wait > 0 || t.rage > 45) return; // let it settle
    const v = t.view(), log = v.log.length ? v.log.map((l) => `- ${l}`).join('\n') : '- nothing tried yet';
    const state = `${this.situation()}\nAgitation ${v.rage} of 100, at 100 it breaks out. Last readings:\n${log}`;
    this.ask(`trial-${t.kind}`, state, [{ text: 'Play' }], (_, a) => {
      const p = a.trial || {};
      this.do({ action: 'play', pitch: p.pitch ?? PITCH.MIN, loud: p.loud ?? 2, speaker: p.speaker || 'left', dark: !!p.dark, hush: !!p.hush, thumper: !!p.thumper });
      this.wait = 2;
    });
  }

  // A siege: choose where to stand, change it once per attack; shooting goes on by itself.
  hold_(dt) {
    const r = this.runner, wave = r.waves.i;
    if (!this.plan || this.plan.wave !== wave) {
      const opts = [['yardnorth', 'the north fence'], ['yardeast', 'the east fence'], ['yardsouth', 'the gate in the south'], ['yardwest', 'the west fence'], ['hatch', 'below, at the foot of the stairs']].map(([id, text]) => ({ text: `Defend ${text}`, id }));
      this.ask('siege', this.situation(), opts, (o) => { this.plan = { ...o, wave }; });
      return;
    }
    if (r.state.tools.lure && r.waves.left < 3 && r.world.zombies.size > 4 && this.toolT <= 0) { this.toolT = 30; this.do({ action: 'tool', tool: 'lure' }); }
    if (this.walk(r.at(this.plan.id), 1, dt)) this.stop();
  }
}
// `hold` is also what the hands do, so the goal of that name goes through here.
const hands = Pilot.prototype.hold;
Pilot.prototype.hold = function hold(a, g) { return typeof a === 'number' ? this.hold_(a) : hands.call(this, a, g); };

// ---- a fixed plan, for the tests and to check every ending ----
// `want`: 'off' | 'loud' | 'stay'.
export function scripted(want) {
  let pitch = 100;
  const has = (o, re) => o.findIndex((t) => re.test(t));
  const first = (o, ...res) => { for (const re of res) { const i = has(o, re); if (i >= 0) return i; } return 0; };
  return ({ kind, situation, options }) => {
    if (kind === 'answer') {
      const ending = { off: /Switch it off/, loud: /Leave it running/, stay: /We stay/ }[want];
      return { pick: first(options, ending, want === 'stay' ? /Two more trials/ : /It ends today/, /on my way|get the heat|first light|Keep the gate|bring you|noise boxes|Nobody gets|I will get it|The truth|found out today/) };
    }
    if (kind === 'carry') return { pick: first(options, want === 'stay' ? /Copper coil/ : /Medicine/, /Main fuse/, /Sack of flour/) };
    if (kind === 'find') return { pick: first(options, /fans/) };
    if (kind === 'siege') return { pick: 2 };
    if (kind === 'lock') { // one at a time: call, shut, let through, shut
      const up = (w) => new RegExp(`${w} gate: UP`).test(situation), n = (re) => +(situation.match(re) || [])[1];
      const tunnel = n(/(\d+) coming through/), chamber = n(/(\d+) in the chamber/), pen = n(/(\d+) in the cage/), horn = /Horn: sounding/.test(situation);
      if (pen) return { pick: up('Inner') ? 3 : 0 };
      if (up('Outer')) return { pick: chamber === 1 || (chamber && horn) ? 2 : chamber + tunnel || horn ? 0 : 1 };
      if (chamber === 1) return { pick: up('Inner') ? 0 : 3 };
      if (chamber && horn) return { pick: 1 };
      if (up('Inner')) return { pick: 3 };
      return { pick: 2 }; // nobody in there yet, or too many: open up (silent, they wander out again)
    }
    if (kind.startsWith('trial')) {
      const last = situation.trim().split('\n').at(-1), hz = +(last.match(/(\d+) Hz/) || [])[1];
      if (kind === 'trial-silence') return { trial: { dark: true, hush: true, thumper: /nothing\. It stands/.test(situation), loud: 2 } };
      const good = /walks to the bars|backs into the far corner/.test(last);
      if (!hz) pitch = 40; else pitch = good ? hz : hz + 10 > 400 ? 20 : hz + 10;
      return { trial: { pitch, loud: 2, speaker: good && / left/.test(last) ? 'right' : 'left' } };
    }
    return { pick: 0 };
  };
}

// Play until the end or `limit` seconds of story time. Resolves { ending, time, deaths, log }.
export async function play(runner, pilot, { limit = 5400, dt = 1 / 15, onChapter = () => {}, onTick = () => {} } = {}) {
  const w = runner.world;
  let t = 0, ch = -1;
  for (; t < limit && !runner.ending; t += dt) {
    if (ch !== runner.state.ch) { ch = runner.state.ch; onChapter(runner.chapter, t); }
    pilot.step(dt);
    while (pilot.asking) await new Promise((r) => setImmediate(r)); // the story waits for a decision
    w.tick(dt); runner.tick(dt);
    for (const h of w.deadHumans) w.humans.delete(h.id);
    onTick(t); w.events.length = 0;
  }
  return { ending: runner.ending?.id || null, time: t, deaths: runner.deaths || 0, log: pilot.log };
}
