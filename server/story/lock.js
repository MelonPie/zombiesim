// The gates between the cavern and the caves of the dead: the outer one, a chamber, the inner one
// and a cage behind bars. Levers in the cavern work the gates and a horn. Whoever opens both at
// once gets everything that is on its way.
//
// The dead live in the caves (`z.cave`): they wander about near their `home` and hunt nobody. The
// horn calls them to the outer gate while that is up, the nearest first and one every few seconds,
// so that a quick hand can let in exactly one. From there they follow a fixed way (`z.lane`):
// chamber, cage, as far as the gates let them. Silence, and they wander off again. When everybody
// flees (`flight`, flight.js) they do so until the player raises the outer gate: from then on they hunt.

import { dist2, moveToward, bodyOpenAt } from '../combat.js';
import { chaseMove } from '../path.js';
import { laneClear } from '../humanNav.js';

export const LOCK = { HORN: 32, CALLS: 4, GAP: 7, HORN_TIME: 40 };
// How many live in the caves, how many there are at least while one is wanted, how far (m) and
// how fast (m/s) they wander.
export const CAVE = { N: 5, MIN: 4, STROLL: 6, PACE: 0.8 };

export class Lock {
  // places: { ramp, wait, chamber, pen, cell, lab } as { x, y, z }
  constructor(world, places) { Object.assign(this, { world, places, outer: false, inner: false, cage: false, cell: false, lab: true, led: false, flight: false, closing: new Set(), hornUntil: 0, nextAt: 0 }); this.apply(); }

  get horn() { return this.hornUntil > this.world.time; }

  // Gates and the bars of the cage are structures; open ones let bodies through, the client slides them up.
  apply() {
    for (const s of this.world.structures.values()) {
      if (!s.shutter) continue;
      const open = this[s.shutter];
      if (!!s.open !== open) { s.open = s.walk = open; this.world.dirty = true; }
    }
    this.world.structures.version = (this.world.structures.version || 0) + 1;
  }

  // A gate does not come down on somebody. Returns why not, or null. In the flight there is no horn, a raised
  // gate stays up and the first one opens the bars of the cage as well (not by `open`: nobody is led anywhere).
  pull(what) {
    if (this.flight) { if (what === 'horn' || this[what]) return null; if (what === 'outer' || what === 'inner') this.cage = true; }
    if (what === 'horn') { this.hornUntil = this.horn ? 0 : this.world.time + LOCK.HORN_TIME; return null; }
    if (what !== 'outer' && what !== 'inner') return null;
    if (this[what]) {
      const x = what === 'outer' ? this.places.gateOut : this.places.gateIn;
      for (const z of this.world.zombies.values()) if (Math.abs(z.y - this.places.pen.y) < 2 && Math.abs(z.x - x) < 0.8 && Math.abs(z.z - this.places.pen.z) < 2.4) return 'One of them stands right under it. Wait a moment.';
    }
    this[what] = !this[what];
    this.world.events.push({ kind: 'doorToggle', x: this.places.chamber.x, z: this.places.chamber.z, open: this[what] });
    this.apply();
    return null;
  }

  // The shutter of the laboratory. Whoever shuts it has cleared the doorway (StoryRunner._shutter).
  shutter(up) { this._slide('lab', up); }

  // The bars of the cage and the door of the cell in the laboratory: `open` at once, `close` as soon
  // as nobody is in there or under them. The caught one may be in the cell, that is what it is for.
  open(what) { this.closing.delete(what); this._slide(what, true); }
  close(what) { if (this[what]) this.closing.add(what); }
  tick() { for (const what of this.closing) if (!this.inside(what)) { this.closing.delete(what); this._slide(what, false); } }
  _slide(what, up) {
    if (this[what] === up) return;
    this[what] = up;
    if (what === 'cage') this.led = up; // for the one on the poles, not for the flight: the shaft stays shut
    const p = this.places[{ cell: 'cell', lab: 'lab' }[what] || 'pen'];
    this.world.events.push({ kind: 'doorToggle', x: p.x, y: p.y, z: p.z, open: up });
    this.apply();
  }
  inside(what) {
    const w = this.world, p = this.places, humans = [...w.humans.values()].filter((h) => !h.dead && !h.spectator);
    if (what === 'cell') return humans.some((h) => Math.abs(h.y - p.cell.y) < 2 && h.x > 34.3 && h.z < -16); // the bars stand at -16, one may lean on them from outside
    return [...humans, ...w.zombies.values()].some((e) => Math.abs(e.y - p.pen.y) < 2 && e.x > 5.7 && e.x < p.gateIn && Math.abs(e.z - p.pen.z) < 2.4);
  }

  where(z) {
    const p = this.places, at = Math.abs((z.y ?? 0) - p.pen.y) < 1.2 && Math.abs(z.z - p.pen.z) < 2.2;
    if (!at) return z.lane ? 'tunnel' : null;
    if (z.x < p.gateIn) return z.x > p.pen.x - 2.2 ? 'pen' : null;
    return z.x < p.gateOut ? 'chamber' : z.lane ? 'tunnel' : null; // beyond it only those the horn has called
  }
  count() {
    const n = { tunnel: 0, chamber: 0, pen: 0 };
    for (const z of this.world.zombies.values()) { const w = z.hp > 0 && this.where(z); if (w) n[w]++; }
    return n;
  }

  // Asked by every zombie before it hunts. True when the lock moved it.
  steer(z, dt) {
    const p = this.places, here = this.where(z);
    if (!z.lane) {
      if (here !== 'chamber' && here !== 'pen') {
        if (!z.cave) return false;
        const far = (o) => dist2(o.x, o.z, p.ramp.x, p.ramp.z), mine = far(z);
        let n = 0, first = this.horn && this.outer && mine <= LOCK.HORN ** 2 && this.world.time >= this.nextAt;
        if (first) for (const o of this.world.zombies.values()) { if (o.lane) n++; else if (o.cave && o.hp > 0 && far(o) < mine) first = false; }
        if (!first || n >= LOCK.CALLS) return this.stroll(z, dt);
        this.nextAt = this.world.time + LOCK.GAP;
      }
      z.lane = true; z.path = null;
    }
    let to;
    if (here === 'pen') to = p.pen;
    else if (here === 'chamber') to = this.inner ? p.pen : this.outer && !this.horn ? p.ramp : p.chamber;
    else if (!this.horn) to = p.ramp;
    else to = this.outer ? p.chamber : p.wait;
    z.state = 'chase';
    // whoever is back out in the caves with the horn silent lives there again
    if (to === p.ramp && dist2(z.x, z.z, to.x, to.z) < 2) {
      Object.assign(z, { lane: false, path: null, cave: true, home: z.home || { ...p.ramp } });
      return this.stroll(z, dt);
    }
    if (dist2(z.x, z.z, to.x, to.z) > 0.9 ** 2 || Math.abs(z.y - to.y) > 1) chaseMove(this.world, z, to, dt);
    return true;
  }

  // What they do all day: a few slow steps to some open spot not far from home, and stand there.
  stroll(z, dt) {
    const w = this.world, h = z.home, to = z.stroll;
    if (dist2(z.x, z.z, h.x, h.z) > (CAVE.STROLL + 2) ** 2) { z.state = 'wander'; z.stroll = null; chaseMove(w, z, h, dt); return true; } // called away: back
    if (!to || to.until < w.time) {
      z.stroll = null; z.path = null;
      const a = Math.random() * Math.PI * 2, r = Math.random() * CAVE.STROLL, x = h.x + Math.sin(a) * r, y = h.z + Math.cos(a) * r;
      if (x > this.places.gateOut + 1 && bodyOpenAt(w, x, y, false, h.y) && laneClear(w, z, x, y, h.y)) z.stroll = { x, z: y, until: w.time + 6 + Math.random() * 10 };
    }
    const far = z.stroll && dist2(z.x, z.z, z.stroll.x, z.stroll.z) > 0.4 ** 2;
    z.state = far ? 'wander' : 'idle';
    if (far) moveToward(w, z, z.stroll.x, z.stroll.z, CAVE.PACE, dt);
    return true;
  }

  // The next step, as the goal says it: whoever does just that has one in the cage in the end, also
  // after a mistake. `loose`: one has broken out of the cage.
  hint(loose = false) {
    const { outer, inner, horn } = this, { tunnel, chamber, pen } = this.count();
    if (loose) return pen && inner ? 'One has broken out: inner gate down, then kill it' : 'One has broken out: kill it';
    if (pen) return 'It is in the cage: inner gate down';
    if (inner) {
      if (outer) return `Both gates are up: ${chamber === 1 ? 'outer' : 'inner'} gate down`;
      if (chamber === 1) return 'Wait until it is in the cage';
      return `${chamber ? 'More than one is in the chamber' : 'The chamber is empty'}: inner gate down`;
    }
    if (chamber > 1) {
      if (horn) return 'More than one is in the chamber: silence the horn';
      return outer ? 'Wait until only one is left in the chamber' : 'More than one is in the chamber: outer gate up, let them leave';
    }
    if (chamber) return outer ? 'One is in the chamber: outer gate down' : 'Inner gate up';
    // those just let out still stand together at the gate: called now, they would all come back at once
    if (tunnel && !horn) return 'Wait until they have gone back into the caves';
    if (outer) return horn ? 'Wait until one of them is in the chamber' : 'Sound the horn';
    return horn ? 'Raise the outer gate' : 'Sound the horn and raise the outer gate';
  }

  view() { return { outer: this.outer, inner: this.inner, horn: this.horn, ...this.count(), ...(this.flight ? { flight: true } : {}) }; }
}
