// Two people fetch the caught zombie out of the cage beside the cave gates and lead it to the cell of
// the laboratory (#38), on poles with a collar around its neck. One walks in front and pulls (`front`),
// one behind and pushes (`back`).
//
//   go      both come to the cage            collar  the bars go up, it gets the collar
//   walk    through the bunker               cell    in through the open door
//   shut    everybody out, the door comes down
//
// Only the one in front looks for a way. The zombie, and the one behind once there, stand on the trail
// that leaves, so they cannot get stuck anywhere. All three are `convoy`: the others make way for them,
// and with `ghost` they pass through people. Whoever gets nowhere at all is put further along the way,
// because the story cannot go on without them.

import { bodyOpenAt } from '../combat.js';
import { walkTo, stopWalking } from '../humanNav.js';
import { findHumanPath } from '../path.js';

// PACE, RUN, PUSH in m/s, GAP the metres between two of them, LIFT s until the bars are up, COLLAR s to put it on. No headway for
// GHOST s: through people, for GHOST_TIME s. For SKIP s: put further along.
export const LEAD = { PACE: 2, RUN: 3.6, GAP: 1.5, LIFT: 1.4, COLLAR: 1.5, PUSH: 1.2, GHOST: 4, GHOST_TIME: 5, SKIP: 15, SWAY: 0.15 };

const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const face = (e, t) => { if (flat(e, t) > 0.05) e.yaw = Math.atan2(t.x - e.x, t.z - e.z); };

export class Lead {
  constructor(runner, zombie) {
    Object.assign(this, { runner, zombie, phase: 'go', t: 0, clock: 0, snarl: 3, ghosts: 0, behind: false, stuck: new Map() });
    this.front = runner.people.emre; this.back = runner.people.henning;
    Object.assign(zombie, { held: true, lane: false, cave: false, freed: false, path: null, convoy: true });
    for (const p of [this.front, this.back]) {
      stopWalking(p);
      p.weaponAway = p.equipped;
      Object.assign(p, { convoy: true, equipped: -1, mind: 'post' });
    }
  }

  get world() { return this.runner.world; }
  get lock() { return this.runner.lock; }

  view() {
    const on = this.phase === 'collar' ? this.t > 0 : this.phase === 'walk' || this.phase === 'cell';
    return {
      zombie: this.zombie.id, fetching: this.phase === 'go',
      front: on && this.phase !== 'cell' ? this.front.id : null, back: on && this.behind ? this.back.id : null,
    };
  }

  // Once per tick. True when it is in the cell and the door is shut.
  tick(dt) {
    const now = this.world.time;
    if ([this.front, this.back].some((p) => p.knocked || p.downUntil > now)) return false; // up first, the others wait
    this.clock += dt;
    if (this.ghosts > 0 && (this.ghosts -= dt) <= 0) this._ghost(false);
    if (this[`_${this.phase}`](dt)) { this.end(); return true; }
    return false;
  }

  end() {
    this._ghost(false);
    this.zombie.convoy = false;
    this.lock.close('cage'); this.lock.close('cell');
    for (const p of [this.front, this.back]) {
      Object.assign(p, { convoy: false, equipped: p.weaponAway, order: { type: 'post', ...p.home, calm: true } });
      stopWalking(p);
    }
  }

  _to(phase) { this.phase = phase; this.t = 0; this.stuck.clear(); }
  _ghost(on) { for (const e of [this.zombie, this.front, this.back]) e.ghost = on; }

  // ---- walking ----
  // One step of `p` towards `to`. True once there.
  _step(p, to, speed, dt, stop = 0.4) {
    if (walkTo(this.world, p, to.x, to.z, speed, dt, stop, to.y)) { this.stuck.delete(p); return true; }
    const s = this.stuck.get(p);
    if (!s || Math.hypot(p.x - s.x, (p.y - s.y) * 2, p.z - s.z) > 0.5) { this.stuck.set(p, { x: p.x, y: p.y, z: p.z, t: 0 }); return false; }
    s.t += dt;
    if (s.t >= LEAD.GHOST && !s.told) { s.told = true; this.ghosts = LEAD.GHOST_TIME; this._ghost(true); }
    if (s.t >= LEAD.SKIP) this._skip(p, to);
    return false;
  }

  _skip(p, to) {
    const r = findHumanPath(this.world, p, to.x, to.z, to.y), way = r.done && r.path?.length ? r.path.slice(0, 4) : [to];
    if (p === this.front && this.trail) for (const q of way) this._mark(q);
    const { x, y, z } = way.at(-1);
    Object.assign(p, { x, y: y ?? p.y, z, climb: null });
    stopWalking(p); this.stuck.delete(p);
  }

  // ---- the trail ----  points with their distance `s` from its beginning
  _mark(p) {
    const last = this.trail.at(-1), d = last ? flat(last, p) : 0;
    if (!last || d > 0.01) this.trail.push({ x: p.x, z: p.z, s: last ? last.s + d : 0 });
  }
  get length() { return this.trail.at(-1).s; }
  _on(s) {
    let i = this.trail.length - 1;
    while (i > 1 && this.trail[i - 1].s > s) i--;
    const a = this.trail[Math.max(0, i - 1)], b = this.trail[i], t = b.s > a.s ? Math.max(0, Math.min(1, (s - a.s) / (b.s - a.s))) : 1;
    return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, dx: b.x - a.x, dz: b.z - a.z };
  }

  // The zombie, as far as `s` along the trail: it lurches from side to side and tears at the pole.
  _drag(s, speed, dt) {
    const z = this.zombie, was = this.along;
    this.along = Math.min(Math.max(was, s), was + speed * dt);
    const p = this._on(this.along), len = Math.hypot(p.dx, p.dz) || 1, off = Math.sin(this.clock * 3.1) * Math.sin(this.clock * 1.3) * LEAD.SWAY * Math.min(1, this.along / 2);
    const x = p.x - (p.dz / len) * off, y = p.z + (p.dx / len) * off, free = this.phase === 'walk' && bodyOpenAt(this.world, x, y, false, z.y);
    z.x = free ? x : p.x; z.z = free ? y : p.z;
    z.state = this.along > was ? 'wander' : 'idle';
    if ((this.snarl -= dt) <= 0) {
      this.snarl = 4 + Math.random() * 5;
      this.world.events.push({ kind: 'snarl', x: +z.x.toFixed(1), y: +z.y.toFixed(1), z: +z.z.toFixed(1) });
    }
  }

  // The one behind, GAP metres back and no further than `max`. Comes running first.
  _follow(dt, max = Infinity) {
    const s = Math.max(0, Math.min(this.along - LEAD.GAP, max)), to = this._on(s), h = this.back;
    if (!this.behind) {
      if (this.along < LEAD.GAP) { this._step(h, { ...this._on(0), y: h.y }, LEAD.PACE, dt); return; } // still in the cage, right behind it
      this._step(h, { ...to, y: h.y }, LEAD.RUN, dt, 0.3);
      if (flat(h, to) >= 0.5) return;
      this.behind = true; stopWalking(h);
    }
    const d = flat(h, to), k = d ? Math.min(1, (LEAD.RUN * dt) / d) : 0;
    h.x += (to.x - h.x) * k; h.z += (to.z - h.z) * k;
    face(h, this.zombie);
  }

  // ---- the phases ----
  _go(dt) {
    let there = true;
    for (const [p, place] of [[this.front, 'cagefront'], [this.back, 'cageside']]) {
      const to = this.runner.at(place), far = flat(p, to) > 8 || Math.abs(p.y - to.y) > 1.5;
      if (!this._step(p, to, far ? LEAD.RUN : LEAD.PACE, dt)) { if (far || flat(p, to) > 0.8) there = false; } else face(p, this.zombie);
    }
    if (there) { this._to('collar'); this.lock.open('cage'); }
  }

  _collar(dt) {
    if ((this.lift = (this.lift || 0) + dt) < LEAD.LIFT) return;
    const z = this.zombie, to = { x: z.x - LEAD.GAP, y: this.front.y, z: z.z };
    if (!this.t && !this._step(this.front, to, LEAD.PACE, dt, 0.3)) return;
    face(this.front, z); face(this.back, z); face(z, this.front);
    if ((this.t += dt) < LEAD.COLLAR) return;
    this.trail = []; this.along = 0;
    this._mark(z); this._mark(this.front);
    stopWalking(this.front);
    this.lock.close('cage'); // once all three are out
    this._to('walk');
  }

  _walk(dt) {
    const f = this.front, there = this._step(f, this.runner.at('celldoor'), LEAD.PACE, dt);
    if (flat(this.trail.at(-1), f) > 0.2) this._mark(f);
    this._drag(this.length - LEAD.GAP, LEAD.RUN, dt);
    face(this.zombie, f);
    this._follow(dt);
    // the last steps of the trail lead through the door
    if (there && this.along >= this.length - LEAD.GAP - 0.3) {
      this._mark(this.runner.at('celldoor')); this.door = this.length; this._mark(this.runner.at('cell'));
      this.lock.open('cell');
      this._to('cell');
    }
  }

  _cell(dt) {
    const aside = this._step(this.front, this.runner.at('cellside'), LEAD.PACE, dt);
    if (aside) face(this.front, this.zombie);
    this._drag(this.length, LEAD.PUSH, dt);
    face(this.zombie, this.runner.at('cell'));
    this._follow(dt, this.door);
    if (this.along >= this.length) { this._to('shut'); this.zombie.state = 'idle'; }
  }

  _shut(dt) {
    face(this.zombie, this.back);
    for (const [p, place] of [[this.front, 'cellside'], [this.back, 'cellback']]) if (this._step(p, this.runner.at(place), LEAD.PACE, dt)) face(p, this.zombie);
    this.lock.close('cell');
    const me = this.runner.player;
    if (!this.told && this.lock.cell && me && !me.dead && me.x > 34.3 && this.lock.inside('cell')) { this.told = true; this.runner.say('Get out of the cell first.'); }
    return !this.lock.cell;
  }
}
