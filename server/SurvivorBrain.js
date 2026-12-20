// The other side of /battle: a squad in a house, led by one of them. The commander
// (the larger model) reads what the squad can see plus its radio chat and sends
// everyone to a post; the others (the small model) answer, report what happens on
// their side, ask for help or give a post up. As in HordeBrain no model call is ever
// awaited in a tick: answers land whenever they come.

import { HORDE_LLM } from '../shared/constants.js';
import { chat } from './llm.js';
import { sees } from './survivorAI.js';
import { SIDES, sideVec, sideOfPoint, sideOfDoor, wallOpenings } from './hordePlans.js';
import {
  COMMANDER_SYSTEM, commanderPrompt, parseCommands, cannedCommands,
  MEMBER_SYSTEM, memberPrompt, parseMember, cannedMember,
} from './commandPlans.js';

export const COMMAND = {
  EVERY: 9, // s between orders while nothing is urgent
  URGENT: 3, // s at least between two, even when someone calls for help
  TOKENS: 220,
  TALK_EVERY: 2.5, // s between squad members reporting in
  REPEAT: 14, // s before the same person reports the same thing again
  SPOT: 45, // m a zombie can be spotted from the windows
  GRACE: 7, // s to get to a new post before being away counts
};

const word = (n) => (n === 0 ? 'no' : n <= 2 ? 'a couple of' : n <= 5 ? 'several' : 'many');

export class SurvivorBrain {
  constructor(world, { readCfg }) {
    this.world = world;
    this.readCfg = readCfg;
    this.chat = [];
    this.squad = [];
    this._seq = 0;
    this.round = 0;
  }

  // people: humans already placed in the world; the first one commands.
  start(people) {
    this.round++;
    this.chat = [];
    this.squad = people.map((h, i) => ({
      h, name: h.name, leader: i === 0, post: null, since: 0, said: new Map(), text: '',
      on: 0, off: 0, orders: 0, reached: 0, refused: 0, late: 0, // the score
    }));
    this.next = 0; this.talkT = 1; this.lastCommand = -99; this.thinking = false; this.urgent = false;
    this.offline = false; this.doorHp = new Map(); this.quiet = {};
  }

  _say(m, text, kind = '') {
    this.chat.push({ i: ++this._seq, name: m.name, text, leader: m.leader, kind });
    if (this.chat.length > HORDE_LLM.CHAT_MAX) this.chat.shift();
    this.world.events.push({ kind: 'say', id: m.h.id, text: text.length > 34 ? `${text.slice(0, 32)}…` : text });
  }

  get alive() { return this.squad.filter((m) => !m.h.dead && m.h.hp > 0 && this.world.humans.has(m.h.id)); }
  get leader() { return this.alive.find((m) => m.leader); }

  // ---- what they can see ----

  scout() {
    const w = this.world, b = Object.values(w.buildings)[0], eyes = this.alive;
    const threat = Object.fromEntries(SIDES.map((s) => [s, 0])), near = { ...threat }, inside = [];
    for (const z of w.zombies.values()) {
      if (z.dead || z.hp <= 0 || Math.hypot(z.x - b.pos.x, z.z - b.pos.z) > COMMAND.SPOT) continue;
      if (!eyes.some((m) => sees(w, m.h, z))) continue;
      const d = Math.max(Math.abs(z.x - b.pos.x), Math.abs(z.z - b.pos.z)) - b.size.w / 2;
      if (d < -0.5) { inside.push(z); continue; }
      const s = sideOfPoint(b.pos.x, b.pos.z, z.x, z.z);
      threat[s]++;
      if (d < 8) near[s]++;
    }
    return { threat, near, inside: inside.length };
  }

  report(v = this.scout()) {
    const doors = {}, holes = wallOpenings(this.world);
    for (const d of this.world.doors.values()) doors[sideOfDoor(d)] = d.broken ? 'door BROKEN' : d.open ? 'door open' : d.hp < 75 ? 'door cracking' : 'door shut';
    const lines = SIDES.map((s) => {
      const n = v.threat[s], at = this.alive.filter((m) => m.post === s).map((m) => m.name);
      return `${s.toUpperCase()}: ${word(n)} zombies${n ? (v.near[s] ? ', right at the wall' : ', further out') : ''}; ${doors[s]}`
        + `${holes[s].standing + holes[s].crawl ? ', HOLE IN THE WALL' : ''}; ${at.length ? at.join(' and ') : 'nobody'} there`;
    });
    if (v.inside) lines.push(`INSIDE THE HOUSE: ${word(v.inside)} zombies!`);
    lines.push('PEOPLE: ' + this.alive.map((m) => {
      const gun = (m.h.belt || []).some((s) => s && (s.id === 'rifle' || s.id === 'pistol'));
      const hurt = m.h.hp < m.h.maxHp * 0.35 ? ', badly hurt' : m.h.hp < m.h.maxHp * 0.7 ? ', hurt' : '';
      return `${m.name} (${gun ? 'gun' : 'bat'}${hurt}, at ${m.post || 'no post'})`;
    }).join(', '));
    return lines.join('\n');
  }

  // ---- orders ----

  _spot(post, slot) {
    const b = Object.values(this.world.buildings)[0];
    if (post === 'center') { const a = slot * 2.1; return { x: b.pos.x + Math.sin(a) * 1.6, z: b.pos.z + Math.cos(a) * 1.6 }; }
    const v = sideVec(post), along = { x: -v.z, z: v.x };
    const side = [3, -3, 6, -6, 9, -9][slot % 6], deep = b.size.w / 2 - 1.3; // behind a window each
    return {
      x: b.pos.x + v.x * deep + along.x * side, z: b.pos.z + v.z * deep + along.z * side,
      face: { x: b.pos.x + v.x * 40, z: b.pos.z + v.z * 40 },
    };
  }

  _send(m, post, text, own = false) {
    if (m.post === post && m.h.order?.type === 'post') return false;
    const taken = new Set(this.alive.filter((o) => o !== m && o.post === post).map((o) => o.slot));
    let slot = 0;
    while (taken.has(slot)) slot++;
    m.post = post; m.slot = slot; m.text = text; m.since = this.world.time; m.there = false; m.own = own;
    if (!own) m.orders++;
    m.h.order = { type: 'post', post, ...this._spot(post, slot) };
    return true;
  }

  async _command() {
    const round = this.round, lead = this.leader;
    if (!lead) return;
    const cfg = await this.readCfg();
    const view = this.scout(), names = this.alive.map((m) => m.name);
    let orders = null;
    if (cfg.enabled) {
      const radio = this.chat.slice(-8).map((c) => `${c.name}: ${c.text}`);
      const r = await chat(cfg, {
        system: COMMANDER_SYSTEM, user: commanderPrompt(lead.name, this.report(view), radio),
        model: cfg.leaderModel, numPredict: COMMAND.TOKENS, timeoutMs: HORDE_LLM.CALL_TIMEOUT, tag: 'commander',
      });
      orders = r.ok ? parseCommands(r.raw, names) : null;
      this.offline = !orders?.length;
    } else this.offline = true;
    if (this.round !== round || !this.leader) return; // over, or they died while thinking
    if (!orders?.length) orders = cannedCommands(names, view.threat);
    for (const o of orders) {
      const m = this.alive.find((x) => x.name === o.name);
      if (!m || !this._send(m, o.post, o.text)) continue;
      this._say(lead, m === lead ? `I take the ${o.post}.` : `${m.name}, ${o.post}: ${o.text}`, 'order');
      if (m !== lead) m.ack = true;
    }
  }

  // ---- reports ----

  _eventOf(m, v, holes) {
    const t = this.world.time, fresh = (e) => t - (m.said.get(e) ?? -99) > COMMAND.REPEAT;
    if (m.ack) return 'ordered';
    if (m.h.hp < m.h.maxHp * 0.4 && fresh('hurt')) return 'hurt';
    if (!SIDES.includes(m.post)) return null;
    if (holes[m.post].standing + holes[m.post].crawl && fresh('hole')) return 'hole';
    for (const d of this.world.doors.values()) {
      if (sideOfDoor(d) === m.post && (d.broken || d.hp < (this.doorHp.get(d.id) ?? d.hp)) && fresh('door')) return 'door';
    }
    if (v.threat[m.post] >= 3 && fresh('many')) return 'many';
    const elsewhere = SIDES.some((s) => s !== m.post && v.near[s]);
    if (!v.threat[m.post] && elsewhere && t - m.since > 6 && fresh('clear')) return 'clear';
    return null;
  }

  async _report(m, event) {
    const round = this.round;
    m.said.set(event, this.world.time);
    m.ack = false; m.talking = true;
    try {
      const cfg = await this.readCfg();
      let a = null;
      if (cfg.enabled) {
        const r = await chat(cfg, {
          system: MEMBER_SYSTEM, user: memberPrompt(m.name, m.post, event, event === 'ordered' ? m.text : ''),
          model: cfg.zombieModel, numPredict: HORDE_LLM.ZOMBIE_TOKENS, timeoutMs: HORDE_LLM.CALL_TIMEOUT, tag: 'survivor',
        });
        a = r.ok ? parseMember(r.raw, m.name) : null;
      }
      if (this.round !== round || m.h.dead || m.h.hp <= 0) return;
      a ||= cannedMember(event, m.name.length + Math.floor(this.world.time));
      this._say(m, a.text, a.action);
      if (a.action === 'help') this.urgent = true;
      if (a.action === 'back' && m.post !== 'center') { m.refused++; this._send(m, 'center', a.text, true); this.urgent = true; }
    } finally { m.talking = false; }
  }

  tick(dt) {
    if (!this.squad.length) return;
    const t = this.world.time;
    // the score: on post, or on the way within the grace time
    for (const m of this.alive) {
      const o = m.h.order;
      if (!o || m.own) continue;
      const there = Math.hypot(m.h.x - o.x, m.h.z - o.z) < 3.5;
      if (there && !m.there) { m.there = true; m.reached++; }
      if (there) m.on += dt; else if (m.there || t - m.since > COMMAND.GRACE) m.off += dt;
    }
    const wait = t - this.lastCommand;
    if (!this.thinking && (wait > COMMAND.EVERY || (this.urgent && wait > COMMAND.URGENT))) {
      this.thinking = true; this.urgent = false; this.lastCommand = t;
      this._command().catch((e) => console.warn('[battle] command failed:', e?.message || e)).finally(() => { this.thinking = false; });
    }
    this.talkT -= dt;
    if (this.talkT > 0) return;
    this.talkT = COMMAND.TALK_EVERY;
    const v = this.scout(), holes = wallOpenings(this.world), rank = ['hurt', 'hole', 'door', 'ordered', 'many', 'clear'];
    let best = null;
    for (const m of this.alive) {
      if (m.leader || m.talking) continue;
      const event = this._eventOf(m, v, holes);
      if (event && (!best || rank.indexOf(event) < rank.indexOf(best.event))) best = { m, event };
    }
    for (const d of this.world.doors.values()) this.doorHp.set(d.id, d.hp);
    if (best) this._report(best.m, best.event).catch(() => {});
  }

  score() {
    const s = { on: 0, off: 0, orders: 0, reached: 0, refused: 0 };
    for (const m of this.squad) for (const k of Object.keys(s)) s[k] += m[k];
    return s;
  }
}
