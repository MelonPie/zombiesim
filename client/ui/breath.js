// What running out of air feels like (#61), worked out from the seconds left (`lungs` in the state): how dark
// the edges of the screen are, heartbeat, choking, the gasp on coming up late. No DOM in here; the bar is in hud.js.
import { BREATH } from '@shared/constants.js';

const { LOW } = BREATH;
const BEAT = [0.4, 1.1]; // s between heartbeats, without air and at LOW
const CHOKE = 1;         // s

export class Breath {
  constructor(sfx) { this.sfx = sfx; this.reset(); }

  // Another body, or none: nothing of the last one's air is left.
  reset() { this.last = null; this.rising = false; this.beat = this.choke = 0; }

  // Once a frame. `air` in seconds, null without a living body. Returns the darkness, 0 to 1.
  tick(dt, air) {
    if (air === null) { this.reset(); return 0; }
    if (this.last !== null && air > this.last) {
      if (!this.rising && this.last < LOW) this.sfx.gasp();
      this.rising = true;
    } else if (air < this.last) this.rising = false;
    this.last = air;
    if (air >= LOW) { this.beat = this.choke = 0; return 0; }
    if (!this.rising) {
      if ((this.beat -= dt) <= 0) { this.sfx.heartbeat(); this.beat = BEAT[0] + (BEAT[1] - BEAT[0]) * (air / LOW); }
      if (air > 0) this.choke = 0;
      else if ((this.choke -= dt) <= 0) { this.sfx.choke(); this.choke += CHOKE; }
    }
    return (LOW - air) / LOW;
  }
}
