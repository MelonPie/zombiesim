// The /battle test tab: AI zombies with their three leaders against an AI squad with a
// commander, round after round, keeping score of who does what they were told. Uses the
// horde's own brain, zombies and orders untouched: what is measured here is the game.

import { HORDE, HORDE_LLM, DOOR } from '../shared/constants.js';
import { HordeBrain } from './HordeBrain.js';
import { SurvivorBrain } from './SurvivorBrain.js';
import { Obedience, summary, GOOD } from './obedience.js';
import { spawnZombie } from './Zombie.js';
import { makeHuman, addToBelt } from './Survivor.js';
import { getItem } from '../shared/items.js';

export const BATTLE = {
  PLAN_LIMIT: 10, // s the leaders get before the zombies come regardless
  LIMIT: 170, // s a round may last
  SHOW: 8, // s the result stays up
  SPEEDS: [1, 2, 4],
  ZOMBIES: [9, 18, 30],
  SQUAD: [2, 4, 6],
  AUTO: 5, // rounds in a row before it waits for a click: every round costs model calls
};
const NAMES = ['Greta', 'Otto', 'Ilse', 'Klaus', 'Dieter', 'Anna'];
const KIT = [{ rifle: 1, bullet: 120 }, { pistol: 1, bullet: 80, bat: 1 }, { bat: 1, medkit: 1 }, { pistol: 1, bullet: 80, bat: 1 }, { bat: 1, medkit: 1 }, { rifle: 1, bullet: 120 }];

export class BattleController {
  // plans: fixed leader plans instead of asking (tests, scripts/battle.mjs)
  constructor(world, { readCfg, plans = null, zombies = 18, squad = 4, obey = HORDE_LLM.OBEY_MIN }) {
    this.world = world;
    this.horde = new HordeBrain(world, { readCfg });
    this.horde.obeyMin = obey; // 1: no will of their own, to see only the mistakes
    this.squad = new SurvivorBrain(world, { readCfg });
    this.fixed = plans;
    this.zombies = zombies; this.people = squad;
    this.round = 0; this.left = BATTLE.AUTO;
    this.speed = 1;
    this.rounds = []; // results, newest last
    this.all = { recs: [], on: 0, off: 0 };
    this._start();
  }

  _start() {
    const w = this.world;
    for (const h of [...w.humans.values()]) if (!h.spectator) w.humans.delete(h.id);
    for (const m of [w.zombies, w.projectiles, w.droppedItems, w.structures, w.destroyed, w.voxHealth]) m.clear();
    for (const d of w.doors.values()) Object.assign(d, { hp: DOOR.HP, broken: false, open: false });
    w.risers.length = 0;
    w.dirty = true;
    this.round++; this.left--;
    this.state = 'planning'; this.t = 0;
    this.toSpawn = this.zombies; this.spawnT = 0;
    this.score = new Obedience(w, this.horde);
    const team = NAMES.slice(0, this.people).map((name, i) => {
      const h = makeHuman(w, { name, x: (i % 3 - 1) * 2, z: i < 3 ? -1 : 1.5, faction: true });
      h.maxHp = h.hp = 100;
      for (const [id, n] of Object.entries(KIT[i])) addToBelt(h, id, n, getItem(id));
      w.groundEntity(h);
      return h;
    });
    this.squad.start(team);
    if (this.fixed) {
      this.horde.wave = this.horde._prepared = this.round;
      this.horde.chat = [];
      const p = this.fixed[(this.round - 1) % this.fixed.length];
      this.horde.plans = p.map((x, i) => ({ id: i, leader: `Leader ${i + 1}`, move: 'straight', text: 'Go.', offline: false, pending: false, ...x }));
      this.horde.factions = p.map(() => ({ released: false, since: w.time, staged: 0 }));
    } else this.horde.prepareWave(this.round);
  }

  handle(h, msg) {
    const { action, value } = msg;
    if (action === 'restart') { this.left = BATTLE.AUTO; this._start(); }
    if (action === 'speed' && BATTLE.SPEEDS.includes(value)) this.speed = value;
    if (action === 'zombies' && BATTLE.ZOMBIES.includes(value)) { this.zombies = value; this.left = BATTLE.AUTO; this._start(); }
    if (action === 'squad' && BATTLE.SQUAD.includes(value)) { this.people = value; this.left = BATTLE.AUTO; this._start(); }
    if (action === 'clear') { this.rounds = []; this.all = { recs: [], on: 0, off: 0 }; }
  }

  _spawnOne() {
    const { r, count } = this.world.layout.spawnRing;
    const a = (Math.floor(Math.random() * count) / count) * Math.PI * 2;
    const z = spawnZombie(this.world, null, r * Math.sin(a) + (Math.random() - 0.5) * 8, r * Math.cos(a) + (Math.random() - 0.5) * 8);
    z.relentless = true;
    this.world.groundEntity(z);
    this.horde.assignZombie(z);
  }

  // One simulation step, the world's included (the page can run it faster).
  step(dt) {
    const w = this.world;
    this.t += dt;
    if (this.state === 'waiting') { w.deadHumans = []; return; }
    w.tick(dt);
    for (const h of w.deadHumans || []) w.humans.delete(h.id);
    if (this.state === 'result') {
      if (this.t > BATTLE.SHOW) { if (this.left > 0) this._start(); else this.state = 'waiting'; }
      return;
    }
    this.squad.tick(dt);
    this.horde.tick(dt);
    if (this.state === 'planning') {
      const ready = this.horde.plans.length && !this.horde.plans.some((p) => p.pending);
      if (!ready && this.t < BATTLE.PLAN_LIMIT) return;
      this.state = 'fight'; this.t = 0;
      this.horde.startWave(this.round);
      return;
    }
    this.spawnT -= dt;
    if (this.toSpawn > 0 && this.spawnT <= 0 && w.zombies.size < HORDE.MAX_ALIVE) {
      this.spawnT = HORDE.SPAWN_EVERY; this.toSpawn--;
      this._spawnOne();
    }
    this.score.watch();
    const fallen = !this.squad.alive.length; // also when nobody defended in the first place
    if ((!this.toSpawn && !w.zombies.size) || this.t > BATTLE.LIMIT || (fallen && this._allIn())) this._finish(fallen);
  }

  // Everyone who was going to get in has: nothing left to learn from this round.
  _allIn() { return !this.toSpawn && [...this.score.recs.values()].every((r) => r.verdict || r.in); }

  _finish(fallen) {
    const recs = this.score.finish(), s = summary(recs), q = this.squad.score();
    const plans = this.horde.plans.map((p, i) => {
      const mine = recs.filter((r) => r.faction === i);
      return { leader: p.leader, side: p.side, tactic: p.tactic, offline: !!p.offline, n: mine.length, good: mine.filter((r) => GOOD.includes(r.verdict)).length };
    });
    this.horde.endWave();
    this.all.recs.push(...recs.map(({ verdict, why, tactic }) => ({ verdict, why, tactic })));
    if (this.all.recs.length > 5000) this.all.recs.splice(0, this.all.recs.length - 5000);
    this.all.on += q.on; this.all.off += q.off;
    this.last = recs;
    this.rounds.push({ round: this.round, t: Math.round(this.t), winner: fallen ? 'zombies' : !this.world.zombies.size ? 'survivors' : 'nobody', good: s.good, own: s.own, lost: s.lost, n: s.n, why: s.why, verdicts: s.verdicts, plans, post: q.on + q.off ? q.on / (q.on + q.off) : null });
    if (this.rounds.length > 12) this.rounds.shift();
    this.state = 'result'; this.t = 0;
  }

  telemetry() {
    const w = this.world, r1 = (n) => +n.toFixed(1), now = this.score;
    const zs = [...w.zombies.values()].map((z) => {
      const r = now.recs.get(z.id), o = z.order;
      const off = z.tempt ? 'saw a human' : r?.in ? this._strayed(r) : r?.ended && !['arrived', 'through'].includes(r.ended.why) ? r.ended.why : '';
      return { id: z.id, f: z.faction ?? null, name: z.zname, ...(z.was ? { was: z.was } : {}), ...(z.tempt ? { own: 1 } : {}), to: o ? [r1(o.x), r1(o.z)] : null, in: !!r?.in, off };
    });
    const t = summary(this.all.recs), byTactic = {};
    for (const r of this.all.recs) { const b = byTactic[r.tactic] ||= { n: 0, good: 0 }; b.n++; if (GOOD.includes(r.verdict)) b.good++; }
    return {
      run: { state: this.state, round: this.round, t: r1(this.t), limit: BATTLE.LIMIT, speed: this.speed, zombies: this.zombies, squad: this.people, toSpawn: this.toSpawn, left: this.left },
      plans: this.horde._planPayload(), zchat: this.horde.chat.slice(-30), zombies: zs,
      squad: this.squad.squad.map((m) => ({
        id: m.h.id, name: m.name, leader: m.leader, hp: Math.max(0, Math.round(m.h.hp)), maxHp: m.h.maxHp, post: m.post, text: m.text,
        own: !!m.own, there: !!m.there, mind: m.h.mind, on: r1(m.on), off: r1(m.off), to: m.h.order ? [r1(m.h.order.x), r1(m.h.order.z)] : null,
      })),
      schat: this.squad.chat.slice(-30), offline: this.squad.offline, thinking: this.squad.thinking,
      rounds: this.rounds.slice(-6), total: { ...t, byTactic, on: this.all.on, off: this.all.off },
    };
  }

  _strayed(r) {
    if (r.in.side !== r.side) return 'wrong side';
    return (r.tactic === 'door' || r.tactic === 'swarm') === (r.in.way === 'door') ? '' : 'wrong way';
  }
}
