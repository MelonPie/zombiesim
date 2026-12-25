import { NET } from '@shared/constants.js';

// A value on its way from one update of the server to the next (#47): evenly within one tick, then it waits there
// for the next one. For what moves too fast to glide after it, a jump for one.
export class Straight {
  constructor() { this.from = this.target = 0; this.k = 1; }
  to(from, target) { this.from = from; this.target = target; this.k = 0; }
  get running() { return this.k < 1; }
  step(dt) {
    this.k = Math.min(1, this.k + dt * NET.TICK_HZ);
    return this.k === 1 ? this.target : this.from + (this.target - this.from) * this.k;
  }
}
