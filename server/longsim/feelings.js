// How they feel. `h.mood` (0 to 100) drifts towards what their character rests at, less whatever
// weighs on them just now, and jumps when something happens. It makes work a little slower or
// faster and orders easier to refuse, and it never touches what cannot wait: no job at or above
// URGENT, no bandage. The models are told it in words, never as a number.

import { SIM, isNight, pastOf } from '../../shared/longsimDefs.js';
import { dist } from '../combat.js';

const HOUR = SIM.DAY / 24, FLOOR = 15, CRAVING_FLOOR = 30, DRIFT = 600; // s
// What an event does to the mood at once. New events with feelings go here (and into KIND_WEIGHT of memories.js).
export const MOOD = {
  meal: 4, goodTalk: 5, badTalk: -4, noLoss: 6, finished: 1, thanked: 6, quietEvening: 4, bitten: -5, died: -8, friendDied: -20, leftAlone: -10, punished: -8,
  ownPanic: -12, comfort: 8, smoked: 10, promiseKept: 6, promiseBroken: -8,
};
const SMOKE = { EVERY: SIM.DAY / 2, GROWS: SIM.DAY, MOST: 14, OVER: SIM.DAY * 5 }; // one lasts half a day, five days without and it is over

export class Feelings {
  constructor(sim) { this.sim = sim; }

  // somebody new, or loaded from a save that knew nothing of this
  join(h) { h.mood ??= this.resting(h); if (pastOf(h.name).burden === 'smoker') h.smoke ??= { last: this.sim.t, over: false }; }
  resting(h) { return 52 + h.persona.loyalty * 8 + h.persona.boldness * 8; }

  // Where the mood is heading as things are.
  target(h) {
    const sim = this.sim, dark = !h.asleep && isNight(sim.t) && !sim.plans.indoors(h.x, h.z) && !sim.lights().some((l) => dist(l.x, l.z, h.x, h.z) < l.r);
    const t = Math.max(FLOOR, this.resting(h) - (h.hunger < 25 ? 12 : 0) - (h.thirst < 25 ? 12 : 0) - (h.rest < 20 ? 10 : 0) - (h.hp < 50 ? 8 : 0)
      - (dark ? 4 : 0) - (this.grieves(h) ? 18 : 0) - (this.alone(h) ? 8 : 0) - (h.punished ? 8 : 0));
    return this.craves(h) && t > CRAVING_FLOOR ? Math.max(CRAVING_FLOOR, t - SMOKE.MOST * Math.min(1, (sim.t - h.smoke.last - SMOKE.EVERY) / SMOKE.GROWS)) : t;
  }
  tick(dt) {
    const sim = this.sim, crew = sim.crew();
    for (const h of crew) {
      if (h.grief && sim.t > h.grief.until) h.grief = null;
      if (h.guilt && sim.t > h.guilt.until) h.guilt = null;
      if (h.smoke && !h.smoke.over && sim.t - h.smoke.last > SMOKE.OVER) { h.smoke.over = true; sim.log('feeling', `${h.name} has not smoked for five days. The craving is over.`, h); }
      if (h.asleep || crew.some((o) => o !== h && dist(o.x, o.z, h.x, h.z) < 15)) h.aloneSince = sim.t; else h.aloneSince ??= sim.t;
      const t = this.target(h), lifted = t > h.mood && crew.some((o) => o !== h && o.mood > 75 && sim.politics.likes(h, o) > 0.3 && dist(o.x, o.z, h.x, h.z) < 6);
      h.mood += (t - h.mood) * Math.min(1, (dt / DRIFT) * (lifted ? 1.5 : 1));
    }
  }
  feel(h, event, k = 1) {
    if (h?.mood === undefined) return;
    if (event === 'finished') { const day = Math.floor(this.sim.t / SIM.DAY); if (h.glad?.day !== day) h.glad = { day, n: 0 }; if (h.glad.n++ >= 3) return; }
    h.mood = Math.max(0, Math.min(100, h.mood + (MOOD[event] || 0) * k));
  }

  craves(h) { return !!h.smoke && !h.smoke.over && this.sim.t - h.smoke.last > SMOKE.EVERY; }
  smoked(h) { if (h.smoke) h.smoke.last = this.sim.t; this.feel(h, 'smoked'); }
  grieves(h) { return !!h.grief && this.sim.t < h.grief.until; }
  // the lonely, after two hours with nobody near
  alone(h) { return pastOf(h.name).burden === 'lonely' && this.sim.t - (h.aloneSince ?? this.sim.t) > 2 * HOUR; }
  // A death: a day of grief, two for a friend, three for somebody close.
  mourn(h, name) {
    const b = h.bonds?.[name] || 0;
    if (b < -0.3) return;
    const days = Math.min(3, (b > 0.6 ? 3 : b > 0.3 ? 2 : 1) * (pastOf(h.name).burden === 'mourner' ? 2 : 1)), until = this.sim.t + days * SIM.DAY;
    if (!this.grieves(h) || until >= h.grief.until) h.grief = { name, until, since: this.sim.t };
  }
  // Two who eat at the same time and place.
  ate(h) {
    const t = this.sim.t; h.ateAt = t;
    for (const o of this.sim.crew()) if (o !== h && t - (o.ateAt ?? -Infinity) < 60 && dist(o.x, o.z, h.x, h.z) < 5) for (const p of [h, o]) if (!(t - (p.mealAt ?? -Infinity) < 120)) { p.mealAt = t; this.feel(p, 'meal'); }
  }

  // ---- what it does ----
  // Times longer they take over a piece of work.
  pace(h) { const m = h.mood ?? 50; return m < 35 ? 1 + (0.2 * (35 - m)) / 35 : m > 75 ? 0.95 : 1; }
  // Added to the chance to refuse an order (politics.js obeys).
  defiance(h) { return (h.mood ?? 50) < 30 && (h.trust ?? 100) < 60 ? (0.15 * (30 - h.mood)) / 30 : 0; }

  // ---- in words ----
  words(h) {
    const m = h.mood ?? 50;
    return [m < 20 ? 'close to breaking' : m < 38 ? 'low' : m < 62 ? '' : m < 80 ? 'in good spirits' : 'full of hope',
      this.grieves(h) && `you miss ${h.grief.name}`, this.craves(h) && 'you long for a cigarette', h.guilt && 'you are ashamed of having run', this.alone(h) && 'you have been alone for too long'].filter(Boolean).join(', ');
  }
  // the same for the page, at most three words
  weighs(h) {
    const m = h.mood ?? 50;
    return this.grieves(h) ? `misses ${h.grief.name}` : h.guilt ? 'ashamed of running' : this.craves(h) ? 'wants a cigarette' : this.alone(h) ? 'lonely' : m < 20 ? 'close to breaking' : m < 38 ? 'low' : m > 80 ? 'full of hope' : '';
  }
}
