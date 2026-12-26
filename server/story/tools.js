// What the experiments are good for: lures and the repeller. `steer` is asked by every
// zombie each tick, before it looks for prey.

import { moveToward, dist2 } from '../combat.js';
import { chaseMove } from '../path.js';
import { bite } from '../Zombie.js';
import { ZOMBIE } from '../../shared/constants.js';

export const TOOL = { LURE_TIME: 20, LURE_RANGE: 45, REPEL_TIME: 8, REPEL_RANGE: 6, WEAR: 0.85, TOUCH: 1 };

export class Tools {
  constructor(world) { this.world = world; this.lures = []; this.repel = null; }

  // A spot on the floor a step ahead of the body.
  _ahead(h, d) {
    const x = h.x + Math.sin(h.yaw) * d, z = h.z + Math.cos(h.yaw) * d;
    return this.world.isSolid(x, z, false, false, h.y) ? { x: h.x, y: h.y, z: h.z } : { x, y: h.y, z };
  }

  use(h, kind, state) {
    const t = state.tools;
    if (kind === 'lure') {
      if (!t.lure) return 'No lures left.';
      t.lure--;
      this.lures.push({ ...this._ahead(h, 1.5), until: this.world.time + TOOL.LURE_TIME });
      return null;
    }
    if (kind === 'repeller') {
      if (!t.repeller) return 'You have nothing like that.';
      if (this.repel) return 'It is still running.';
      this.repel = { h, until: this.world.time + TOOL.REPEL_TIME * TOOL.WEAR ** (state.worn || 0) };
      state.worn = (state.worn || 0) + 1; // they get used to it
      return null;
    }
    return null;
  }

  tick() {
    const now = this.world.time;
    this.lures = this.lures.filter((l) => l.until > now);
    if (this.repel && (this.repel.until <= now || this.repel.h.dead)) this.repel = null;
  }

  // The one on the poles and those of the caves hunt nobody, but whoever runs into them is bitten (#50).
  // Only the player, and nothing about where they are going changes.
  touch(z) {
    const w = this.world, h = w.story?.player;
    if (!h || h.dead || h.fly || h.hp <= 0 || dist2(z.x, z.z, h.x, h.z) > TOOL.TOUCH ** 2 || Math.abs(h.y - (z.y ?? 0)) > 1.5) return;
    if (w.reachBlocked(z, h)) return;
    // bars and gates have slits that sight goes through: here they count as shut (`fills` in World.js)
    for (let t = 0.1; t < 1; t += 0.1) { const y = z.y + (h.y - z.y) * t + 1.2; if (w.solidSpan(z.x + (h.x - z.x) * t, z.z + (h.z - z.z) * t, y - 0.1, y)) return; }
    bite(w, z, h);
  }

  steer(z, dt) {
    if (z.held) { if (z.subject || z.convoy) this.touch(z); return true; } // not those riding down on the lift
    const story = this.world.story; // in the flight only those that live in the caves still mind the gates
    if (story && (!story.flight || z.cave) && story.lock.steer(z, dt)) { this.touch(z); return true; }
    const r = this.repel?.h;
    if (r && dist2(z.x, z.z, r.x, r.z) < TOOL.REPEL_RANGE ** 2 && Math.abs((z.y ?? 0) - r.y) < 2) {
      z.state = 'chase'; z.path = null;
      const d = Math.hypot(z.x - r.x, z.z - r.z) || 1;
      moveToward(this.world, z, z.x + (z.x - r.x) / d * 3, z.z + (z.z - r.z) / d * 3, ZOMBIE.CHASE_SPEED, dt);
      return true;
    }
    let best = null, bd = TOOL.LURE_RANGE ** 2;
    for (const l of this.lures) { const d = dist2(z.x, z.z, l.x, l.z); if (d < bd) { bd = d; best = l; } }
    if (!best) return !!story?.flight?.steer(z, dt);
    z.state = 'chase';
    if (bd > 1.2 ** 2) chaseMove(this.world, z, best, dt);
    return true;
  }
}
