// The lift between the lift hall and the compound: a platform that really moves, and the steel
// lids over the two holes in the ground.
//
// A platform is a rectangle of floor somewhere in the air: `world.platforms`, read by
// World.supportHeight, by the path search and by whatever tests a body for headroom. Whoever
// stands on one needs no code of their own: they step up with it, and gravity takes them down.

import { SILO, placeXYZ } from '../../shared/worldgen.js';

export const LIFT = { TIME: 12, HEAD: 2.2, OPEN: 2.6 }; // s for the whole way; m it keeps above a head; m below the top at which its lid opens

export class Lift {
  // power(): is there any
  constructor(world, { power = () => true } = {}) {
    const y = (floor) => placeXYZ(world.layout, { x: 0, z: 0, floor }).y;
    Object.assign(this, { world, power, up: y('surface'), down: y(0), locked: false, shaft: false, open: false });
    this.jump('down');
  }

  // There at once, with whoever stands on it.
  jump(to) {
    for (const e of this.riders()) e.y = this[to];
    this.y = this[to]; this.to = this.at = to;
    this.apply();
  }

  // Send it. Returns why not, or null.
  call(to) {
    if (!this.power()) return 'No power. The stairs are on the east side.';
    if (this.locked) return 'Not while they are at the fence.';
    return this.send(to);
  }
  send(to) {
    if (this.to === to) return null;
    this.to = to; this.at = null;
    this.world.events.push({ kind: 'doorToggle', x: 0, z: (SILO.LIFT.z0 + SILO.LIFT.z1) / 2, open: true });
    return null;
  }

  over(x, z) { const r = SILO.LIFT; return x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1; }
  _bodies() { return [...this.world.humans.values(), ...this.world.zombies.values()].filter((e) => !e.dead && e.hp > 0 && e.y !== undefined && this.over(e.x, e.z)); }
  riders() { return this.y === undefined ? [] : this._bodies().filter((e) => Math.abs(e.y - this.y) < 0.6); }

  tick(dt) {
    if (!this.at) {
      const goal = this[this.to], step = ((this.up - this.down) / LIFT.TIME) * dt;
      let y = this.y + Math.sign(goal - this.y) * Math.min(step, Math.abs(goal - this.y));
      // it does not come down on anybody
      if (y < this.y) for (const e of this._bodies()) if (e.y < this.y - 0.6 && y < e.y + LIFT.HEAD) y = Math.max(y, Math.min(this.y, e.y + LIFT.HEAD));
      this.y = y;
      if (Math.abs(y - goal) < 1e-6) this.at = this.to;
    }
    this.apply();
  }

  // The floors there are now: the platform, a lid over its shaft while it is further down than
  // OPEN, and one over the old missile shaft until that is opened.
  apply() {
    const w = this.world, lid = (r) => ({ ...r, y: this.up });
    w.platforms = [{ ...SILO.LIFT, y: this.y }];
    if (this.y < this.up - LIFT.OPEN) w.platforms.push(lid(SILO.LIFT));
    // (nobody is shut in while still on the ladder)
    const r = SILO.SHAFT, out = (h) => h.dead || h.x < r.x0 || h.x > r.x1 || h.z < r.z0 || h.z > r.z1 || h.y > this.up - 0.1 || h.y < this.down + 1;
    if (!this.shaft && (!this.open || [...w.humans.values()].every(out))) this.open = false; else if (this.shaft) this.open = true;
    if (!this.open) w.platforms.push(lid(SILO.SHAFT));
    for (const s of w.structures.values()) if (s.type === 'ladder' && !!s.shut === this.open) { s.shut = !this.open; w.structures.version = (w.structures.version || 0) + 1; }
  }

  view() { return { y: +this.y.toFixed(2), to: +this[this.to].toFixed(2), down: this.down, up: this.up, lid: this.y < this.up - LIFT.OPEN, shaft: !this.open }; }
}
