// The escape through the caves (#52), made by the effect `flight` (StoryRunner.js): a run, no second siege.
//
// A crowd comes out of the wood and gnaws at the fence, which holds until the player is on the way to the
// cave gates (or has taken too long): then it breaks, and they come down the stairs and with the lift. Whoever
// falls is replaced, up to a total. Nobody may be seen appearing: they start in the wood, step onto the lift only
// while the player is below, and the shaft opens only once the player is in the caves, or they would climb down it.

import { SILO } from '../../shared/worldgen.js';
import { dist2 } from '../combat.js';
import { FENCE } from './dressing.js';

// UP: the fence holds that long at most, BELOW: that long with the player below, but not NEAR (m) the lift
// or the levers. EVERY: between two that replace the fallen.
export const FLIGHT = { UP: 60, BELOW: 25, NEAR: 14, EVERY: 1.5 };

export class Flight {
  // `n` at a time, `total` in all, `lift` of them ride down.
  constructor(runner, { n, total, lift }) {
    Object.assign(this, { runner, n, total, lift, came: 0, crowd: new Set(), riders: null, sent: false, broken: false, through: false, t: 0, low: 0, next: 0 });
    const r = runner, { world: w, lock } = r;
    r.mendFence();
    const gate = w.structures.get('st-gate');
    if (gate.open) { gate.open = false; w.dirty = true; }
    this.come(n);
    Object.assign(lock, { flight: true, outer: false, inner: false, cage: false, led: false, hornUntil: 0 }); lock.closing.clear(); lock.apply();
    r.lift.jump('up'); r.lift.locked = true;
  }

  come(n) { for (const z of this.runner.spawn(n, 'north', { hunting: true })) this.crowd.add(z); this.came += n; }
  get below() { return this.runner.player.y < this.runner.lift.down + 1.5; }
  get gates() { const l = this.runner.lock; return l.outer && l.inner; }
  // What has to be done next: down the stairs, raise the gates, run. (The upper floor counts as below.)
  get step() { return this.through ? 'run' : this.runner.player.y > this.runner.lift.up - 2 ? 'up' : this.gates ? 'run' : 'gates'; }
  get place() { return this.through ? null : { up: 'hatch', gates: 'levers', run: 'ramp' }[this.step]; }
  _above(z) { return z.y > this.runner.lift.up - 1; }

  tick(dt) {
    const r = this.runner, w = r.world, h = r.player, near = (p) => dist2(h.x, h.z, p.x, p.z) < FLIGHT.NEAR ** 2;
    this.t += dt; if (this.below) this.low += dt;
    for (const z of this.crowd) if (z.hp <= 0 || !w.zombies.has(z.id)) this.crowd.delete(z);
    if (!this.broken) {
      if ((this.below && (near({ x: 0, z: -14 }) || near(r.at('levers')))) || this.t >= FLIGHT.UP || this.low >= FLIGHT.BELOW) this._break();
      else r.mendFence();
    }
    if (r.lock.outer && !this.awake) { // what lives in the caves hunts from now on
      this.awake = true;
      for (const z of w.zombies.values()) if (z.cave) Object.assign(z, { cave: false, lane: false, path: null, relentless: true });
    }
    if (!this.through && this.below && h.x > r.lock.places.gateOut && h.z > 2) this._through();
    if (this.broken && !this.through) {
      if (this.below && !this.sent) this._ride();
      this.next -= dt;
      if (this.next <= 0 && this.came < this.total && this.crowd.size < this.n) { this.next = FLIGHT.EVERY; this.come(1); }
    }
    if (this.riders && r.lift.at === 'down') { for (const z of this.riders) z.held = false; this.riders = null; }
  }

  _break() {
    const w = this.runner.world;
    this.broken = true;
    for (const s of [...w.structures.values()]) if (s.look === 'chainlink' && s.z === FENCE.z0 && Math.abs(s.x) < 4) w.structures.delete(s.id);
    w.dirty = true;
  }

  // Those furthest from the stairs step onto the lift: the first ones are on their way down already.
  _ride() {
    const { x0, x1, z0, z1 } = SILO.LIFT, l = this.runner.lift, stairs = this.runner.at('hatch'), far = (z) => dist2(z.x, z.z, stairs.x, stairs.z);
    this.sent = true;
    const riders = [...this.crowd].filter((z) => this._above(z)).sort((a, b) => far(b) - far(a)).slice(0, this.lift);
    if (!riders.length) return;
    riders.forEach((z, i) => Object.assign(z, { x: x0 + 0.9 + (i % 4) * ((x1 - x0 - 1.8) / 3), z: z0 + 1.2 + Math.floor(i / 4) * Math.min(1.6, z1 - z0 - 2), y: l.y, held: true, path: null }));
    this.riders = riders;
    l.send('down');
  }

  // In the caves: from now on nobody is added, and those still up there are gone before the shaft opens.
  _through() {
    this.through = true;
    for (const z of this.crowd) if (this._above(z)) { this.runner.world.zombies.delete(z.id); this.crowd.delete(z); }
  }
}
