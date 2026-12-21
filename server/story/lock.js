// The freight lock of the silo: a tunnel down from the field with two steel shutters and the pen
// behind them. Levers in the laboratory work the shutters and a horn. Whoever opens both at
// once gets everything that is in the tunnel.
//
// The dead in here follow a fixed way instead of hunting: ramp, chamber, pen, as far as the
// shutters let them (`z.lane`). Out in the field the horn calls them while the outer one is up,
// one every few seconds, so that a quick hand can let in exactly one. Silence, and they leave.

import { dist2 } from '../combat.js';
import { chaseMove } from '../path.js';

export const LOCK = { HORN: 32, CALLS: 4, GAP: 7, HORN_TIME: 40 };

export class Lock {
  // places: { ramp, wait, chamber, pen } as { x, y, z }
  constructor(world, places) { Object.assign(this, { world, places, outer: false, inner: false, hornUntil: 0, nextAt: 0 }); this.apply(); }

  get horn() { return this.hornUntil > this.world.time; }

  // Both shutters are structures; open ones let bodies through, the client slides them up.
  apply() {
    for (const s of this.world.structures.values()) {
      if (!s.shutter) continue;
      const open = this[s.shutter];
      if (!!s.open !== open) { s.open = s.walk = open; this.world.dirty = true; }
    }
    this.world.structures.version = (this.world.structures.version || 0) + 1;
  }

  // A shutter does not come down on somebody. Returns why not, or null.
  pull(what) {
    if (what === 'horn') { this.hornUntil = this.horn ? 0 : this.world.time + LOCK.HORN_TIME; return null; }
    if (what !== 'outer' && what !== 'inner') return null;
    if (this[what]) {
      const x = what === 'outer' ? this.places.gateOut : this.places.gateIn;
      for (const z of this.world.zombies.values()) if (Math.abs(z.y - this.places.pen.y) < 2 && Math.abs(z.x - x) < 0.8 && Math.abs(z.z - this.places.pen.z) < 1.5) return 'One of them stands right under it. Wait a moment.';
    }
    this[what] = !this[what];
    this.world.events.push({ kind: 'doorToggle', x: this.places.chamber.x, z: this.places.chamber.z, open: this[what] });
    this.apply();
    return null;
  }

  where(z) {
    const p = this.places, at = Math.abs((z.y ?? 0) - p.pen.y) < 1.2 && Math.abs(z.z - p.pen.z) < 2.2;
    if (!at) return z.lane ? 'tunnel' : null;
    if (z.x < p.gateIn) return z.x > p.pen.x - 2.2 ? 'pen' : null;
    return z.x < p.gateOut ? 'chamber' : 'tunnel';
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
        if (!this.horn || !this.outer || dist2(z.x, z.z, p.ramp.x, p.ramp.z) > LOCK.HORN ** 2) return false;
        let n = 0;
        for (const o of this.world.zombies.values()) if (o.lane) n++;
        if (n >= LOCK.CALLS || this.world.time < this.nextAt) return false;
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
    // whoever is back up in the field with the horn silent is on its own again
    if (to === p.ramp && dist2(z.x, z.z, to.x, to.z) < 2) {
      Object.assign(z, { lane: false, path: null, wx: to.x + 3 + Math.random() * 4, wz: to.z + (Math.random() - 0.5) * 8 }); // and stays up there, instead of going back to where it came from
      return false;
    }
    if (dist2(z.x, z.z, to.x, to.z) > 0.9 ** 2 || Math.abs(z.y - to.y) > 1) chaseMove(this.world, z, to, dt);
    return true;
  }

  view() { return { outer: this.outer, inner: this.inner, horn: this.horn, ...this.count() }; }
}
