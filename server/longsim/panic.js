// Some lose their nerve. When danger is near, or somebody calls for help, a roll per moment of
// danger decides whether somebody runs: 4 to 12 seconds, to the house if the way is free, else away
// from the dead. Nobody is saved from what comes of it. `h.mind` is 'panic' meanwhile, a mind of
// its own: a retreat ('flee') is a decision and is judged elsewhere (Sim.bite).

import { SIM, isNight, pastOf } from '../../shared/longsimDefs.js';
import { SURVIVOR, WEAPONS } from '../../shared/constants.js';
import { dist, tryMove, bodyOpenAt } from '../combat.js';
import { walkTo, stopWalking } from '../humanNav.js';
import { ammoCount, equippedWeaponId } from '../Survivor.js';
import { sees, swing } from '../survivorAI.js';

export const PANIC = {
  SECONDS: [4, 12], AGAIN: 15, CALM: 240, // s it lasts, between two rolls in the same danger, before it can happen again
  NEAR: 7, WALL: 3, CALL: 8, // m: a zombie in sight, one behind the wall, one beside whoever calls
  MOST: 0.35, DEATH: 30, // s after which a death is not their doing any more
};
const alive = (e) => e && !e.dead && e.hp > 0;

export class Panic {
  constructor(sim) { this.sim = sim; }
  join(h) { h.nerve = { until: 0, rollAt: 0, calmAt: 0, steady: 0, ...h.nerve }; }

  // Once a tick from survivorAI.js, before anything else they might do. True: they run.
  tick(h, threat, dt) {
    const sim = this.sim, N = h.nerve;
    if (!N || !h.cargo) return false;
    if (sim.t < N.until) { this._run(h, dt); return true; }
    if (N.on) this._over(h);
    if (sim.t < N.calmAt || sim.t < N.rollAt || h.order?.post === 'shelter' || (N.look > sim.t && N.look < sim.t + 1)) return false;
    N.look = sim.t + 0.5;
    const caller = this._caller(h);
    if (!caller && !(threat && dist(h.x, h.z, threat.x, threat.z) < (sim.wallBetween(h, threat) ? PANIC.WALL : PANIC.NEAR))) return false;
    N.rollAt = sim.t + PANIC.AGAIN;
    if (Math.random() >= this.chance(h, { threat, caller })) return false;
    this.start(h, caller);
    this._run(h, dt);
    return true;
  }
  // Somebody in sight who calls for help and has one of them close.
  _caller(h) {
    const w = this.sim.world;
    return this.sim.crew().find((o) => o !== h && o.callUntil > w.time && dist(o.x, o.z, h.x, h.z) < SURVIVOR.HELP_RANGE
      && [...w.zombies.values()].some((z) => alive(z) && dist(z.x, z.z, o.x, o.z) < PANIC.CALL) && sees(w, h, o)) || null;
  }

  chance(h, { threat = null } = {}) {
    const sim = this.sim, w = sim.world, { strength, burden } = pastOf(h.name), gun = sim.gunOf(h);
    let close = 0;
    for (const z of w.zombies.values()) if (alive(z) && dist(z.x, z.z, h.x, h.z) < 6) close++;
    const dark = isNight(sim.t) && !sim.lights().some((l) => dist(l.x, l.z, h.x, h.z) < l.r), since = (t) => sim.t - (t ?? -Infinity);
    const p = 0.02 + 0.03 * Math.max(0, Math.min(4, close - 1)) + (h.hp < h.maxHp / 2 ? 0.1 : 0) + (dark ? 0.04 : 0) + (h.mood < 35 ? 0.1 : 0)
      + (since(h.nerve?.lost) < 60 ? 0.15 : 0) + (since(h.nerve?.sawRun) < 10 ? 0.06 : 0)
      - 0.12 * h.persona.boldness - (sim.crew().some((o) => o !== h && !o.asleep && o.mind !== 'panic' && sim.politics.likes(h, o) >= 0 && dist(o.x, o.z, h.x, h.z) < 4) ? 0.06 : 0)
      - (gun && ammoCount(h, WEAPONS[gun].ammo) + (h.mags?.[gun] || 0) > 0 ? 0.05 : 0) - 0.02 * (h.nerve?.steady || 0);
    return Math.max(0, Math.min(PANIC.MOST, p * (strength === 'steady' ? 0.4 : 1) * (burden === 'nervous' ? 1.6 : 1) * (threat && sim.wallBetween(h, threat) ? 0.25 : 1)));
  }

  // h runs, although `caller` (somebody or null) was calling for help.
  start(h, caller = null) {
    const sim = this.sim, N = h.nerve, [a, b] = PANIC.SECONDS;
    Object.assign(N, { until: sim.t + a + Math.random() * (b - a), last: sim.t, on: true, left: caller ? { name: caller.name, t: sim.t } : null, saw: [], home: null, chosen: 0, from: null, heavy: false });
    sim.world.searches.delete(h.id); stopWalking(h);
    sim.tally('panic');
    sim.log('feeling', `${h.name} panicked and ran.${caller ? ` ${caller.name} was calling for help.` : ''}`, h);
    if (!caller) return;
    sim.politics.relate(caller, h, 'leftAlone');
    sim.politics.remember(caller, `${h.name} ran and left you alone with them`, { kind: 'leftAlone', about: [h.name] });
    sim.feelings.feel(caller, 'leftAlone');
    sim.talks.unsaid(caller, { kind: 'ran', about: h.name });
  }
  _over(h) {
    const sim = this.sim, N = h.nerve;
    N.on = false; N.calmAt = sim.t + PANIC.CALM; h.sneak = false; h.lookIn = 0;
    stopWalking(h);
    sim.politics.remember(h, N.left ? `you lost your nerve and ran while ${N.left.name} was calling for help` : 'you lost your nerve and ran', { kind: 'ownPanic', about: N.left ? [N.left.name] : [] });
    sim.feelings.feel(h, 'ownPanic', N.heavy ? 2 : 1);
    if (N.left) sim.offences.add('ran', h, { what: `left ${N.left.name} behind`, saw: [N.left.name, ...(N.saw || [])].filter((n) => sim.byName(n)) });
    h.guilt = { name: N.left?.name || null, until: sim.t + 2 * SIM.DAY, heavy: !!N.heavy };
  }
  // Somebody died: was it whoever they had left behind just now?
  died(name) {
    const sim = this.sim;
    for (const h of sim.crew()) {
      const N = h.nerve;
      if (N?.left?.name !== name || sim.t - N.left.t > PANIC.DEATH) continue;
      N.left.t = -Infinity; N.heavy = true;
      if (!N.on) { sim.feelings.feel(h, 'ownPanic'); if (h.guilt) h.guilt.heavy = true; }
      sim.tally('panicDeaths');
      sim.log('feeling', `${name} died because ${h.name} ran.`, h);
      for (const o of sim.crew()) if (o !== h && N.saw?.includes(o.name)) sim.politics.remember(o, `${name} died because ${h.name} ran`, { kind: 'ran', w: 10, about: [h.name, name] });
    }
  }
  // An attack is over: whoever stood it without running is steadier from now on.
  stood(from) { for (const h of this.sim.crew()) if (!h.asleep && h.nerve && !(h.nerve.last >= from)) h.nerve.steady = Math.min(5, h.nerve.steady + 1); }

  // ---- running ----

  _run(h, dt) {
    const sim = this.sim, w = sim.world, N = h.nerve;
    h.mind = 'panic'; h.callUntil = 0; h.helping = null; h.foe = null; h.shooting = false;
    if (!(N.eyes > sim.t && N.eyes < sim.t + 1)) { // who sees it: a little at a time
      N.eyes = sim.t + 0.5;
      for (const o of sim.crew()) {
        if (o === h || o.asleep || o.name === N.left?.name || N.saw?.includes(o.name) || !sees(w, o, h)) continue;
        (N.saw ||= []).push(o.name); if (o.nerve) o.nerve.sawRun = sim.t;
        sim.politics.relate(o, h, 'ran');
        sim.politics.remember(o, N.left ? `${h.name} ran while ${N.left.name} was calling for help` : `${h.name} panicked and ran`, { kind: 'ran', about: [h.name] });
        if (h.boss) sim.politics.trust(o, -6);
      }
    }
    const zs = [...w.zombies.values()].filter((z) => alive(z) && dist(z.x, z.z, h.x, h.z) < 30 && !sim.wallBetween(h, z));
    // hands still ward off what is at arm's length
    const close = zs.find((z) => dist(z.x, z.z, h.x, h.z) < 1.3), id = equippedWeaponId(h), W = WEAPONS[id]?.type === 'melee' ? WEAPONS[id] : WEAPONS.fists;
    if (close && h.attackCd <= 0) { h.yaw = Math.atan2(close.x - h.x, close.z - h.z); swing(w, h, close, W); }
    const goal = sim.plans.shelter(Math.max(0, sim.crew().indexOf(h)), h.house);
    if (dist(h.x, h.z, goal.x, goal.z) < 0.8 && !close) { stopWalking(h); h.sneak = true; return; }
    h.sneak = false;
    if (N.home === null || sim.t - N.chosen > 0.3 || sim.t < N.chosen) {
      N.chosen = sim.t;
      // no metre further in two seconds: the other of the two
      if (!N.from || dist(h.x, h.z, N.from.x, N.from.z) > 1 || sim.t < N.from.t) N.from = { x: h.x, z: h.z, t: sim.t };
      const free = this._wayHome(h, goal, zs), stuck = sim.t - N.from.t > 2;
      if (stuck) { N.other = sim.t + 2; N.from = null; }
      const home = (N.other > sim.t && N.other < sim.t + 3 ? !N.home : free) && free;
      if (home !== N.home) stopWalking(h);
      N.home = home; N.way = null;
    }
    if (N.home) walkTo(w, h, goal.x, goal.z, SURVIVOR.RUN_SPEED, dt, 0.5); else this._away(h, zs, dt);
  }
  // None of them beside the next 8 m of the way, nor nearer to the door than they are.
  _wayHome(h, goal, zs) {
    if (!zs.length) return true;
    const sim = this.sim, inside = sim.plans.indoors(h.x, h.z);
    const door = inside ? null : [...sim.world.doors.values()].filter((d) => sim.plans.livedIds().includes(d.buildingId)).sort((a, b) => dist(a.x, a.z, h.x, h.z) - dist(b.x, b.z, h.x, h.z))[0];
    if (door && zs.some((z) => dist(z.x, z.z, door.x, door.z) < dist(h.x, h.z, door.x, door.z))) return false;
    const way = [{ x: h.x, z: h.z }, ...(h.nav?.path?.length ? h.nav.path : [door || goal])];
    let left = 8;
    for (let i = 1; i < way.length && left > 0; i++) {
      const a = way[i - 1], b = way[i], L = dist(a.x, a.z, b.x, b.z);
      for (let d = 0.5; d <= Math.min(L, left); d += 0.5) { const x = a.x + ((b.x - a.x) * d) / L, z = a.z + ((b.z - a.z) * d) / L; if (zs.some((q) => dist(q.x, q.z, x, z) < 2.2 && dist(q.x, q.z, x, z) < dist(q.x, q.z, h.x, h.z))) return false; }
      left -= L;
    }
    return true;
  }
  // Wherever it is furthest from them and there is room to run.
  _away(h, zs, dt) {
    const sim = this.sim, w = sim.world, N = h.nerve;
    if (!zs.length) { stopWalking(h); h.sneak = true; return; }
    if (N.way === null || N.way === undefined) {
      const nearest = (x, z) => { let d = Infinity; for (const q of zs) d = Math.min(d, dist(q.x, q.z, x, z)); return d; }, now = nearest(h.x, h.z);
      let best = null, bs = -Infinity;
      for (let k = 0; k < 16; k++) {
        const a = (k * Math.PI) / 8; let open = 0, low = Infinity;
        for (let d = 0.5; d <= 5; d += 0.5) { const x = h.x + Math.sin(a) * d, z = h.z + Math.cos(a) * d; if (!bodyOpenAt(w, x, z) || w.treeAt(x, z, 0.45) || w.solidAt(x, z, 0.4) || w.waterAt(x, z)) break; open = d; low = Math.min(low, nearest(x, z)); }
        if (open < 0.5 || low < Math.min(now, 2.2) - 0.05) continue;
        const s = Math.min(14, nearest(h.x + Math.sin(a) * open, h.z + Math.cos(a) * open)) + Math.min(low, 4) + open * 0.4 + (N.heading !== undefined ? Math.cos(a - N.heading) * 0.8 : 0);
        if (s > bs) { bs = s; best = a; }
      }
      N.way = best ?? false; if (best !== null) N.heading = best;
    }
    if (N.way === false) return; // a corner, and them in front of it
    const step = SURVIVOR.RUN_SPEED * dt;
    h.yaw = N.way; tryMove(w, h, h.x + Math.sin(N.way) * step, h.z + Math.cos(N.way) * step);
  }
}
