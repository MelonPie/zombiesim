// How well the zombies do what their leader said. Watches from outside: nothing in the
// game depends on it. One record per zombie, judged when it dies or the round ends:
//
//   followed     got in on the side and in the way its leader ordered
//   died         fell while still carrying the order out (or at its door): obedient
//   own will     saw a human and could not resist (z.obey): meant to happen, not counted
//                as obeying, and not as a mistake either
//   wrong way    right side, but not how it was told
//   wrong side   got in somewhere else
//   gave up      dropped the order before getting anywhere
//   no arrival   still under way when the round ended

import { sideOfPoint } from './hordePlans.js';
import { bodyOpenAt } from './combat.js';

export const GOOD = ['followed', 'died'];
export const VERDICTS = ['followed', 'died', 'own will', 'wrong way', 'wrong side', 'gave up', 'no arrival'];
const DONE = ['arrived', 'through'];

const wantsDoor = (tactic) => tactic === 'door' || tactic === 'swarm';

export class Obedience {
  constructor(world, brain) {
    this.world = world;
    this.brain = brain;
    this.recs = new Map(); // zombie id -> record
  }

  // Once per tick, after the zombies moved.
  watch() {
    const b = Object.values(this.world.buildings)[0], half = b.size.w / 2;
    for (const z of this.world.zombies.values()) {
      if (z.faction == null) continue;
      const plan = this.brain.plans[z.faction];
      let r = this.recs.get(z.id);
      if (!r) this.recs.set(z.id, (r = { id: z.id, name: z.zname, born: this.world.time, changed: -1 }));
      if (r.faction !== z.faction) { // a vote moved it to another leader
        r.faction = z.faction; r.changed++;
        r.side = plan.side; r.tactic = plan.tactic;
        r.ended = null;
      }
      if (z.orderDone && !r.ended) {
        r.ended = { why: z.orderEnd || 'unknown', x: z.x, z: z.z, t: this.world.time - r.born, near: this._nearest(z) };
      }
      if (!z.orderDone) r.ended = null;
      const lx = z.x - b.pos.x, lz = z.z - b.pos.z;
      const depth = half - Math.max(Math.abs(lx), Math.abs(lz)); // > 0.5: past the wall
      if (depth > 0 && depth <= 0.6 && !r.in) r.gate = this._gateAt(z, b, half);
      if (depth > 0.6 && !r.in) r.in = r.gate || this._gateAt(z, b, half);
      r.x = z.x; r.z = z.z;
      r.obey = z.obey; r.strayed = !!z.strayed; r.tempt = !!z.tempt;
    }
    for (const r of this.recs.values()) if (!r.verdict && !this.world.zombies.has(r.id)) this._judge(r, true);
  }

  _nearest(z) {
    let best = Infinity;
    for (const h of this.world.humans.values()) if (!h.dead && !h.spectator) best = Math.min(best, Math.hypot(h.x - z.x, h.z - z.z));
    return best;
  }

  // Which side it is crossing, and through what.
  _gateAt(z, b, half) {
    const side = sideOfPoint(b.pos.x, b.pos.z, z.x, z.z);
    const along = side === 'north' || side === 'south' ? z.x - b.pos.x : z.z - b.pos.z;
    if (z.digging) return { side, way: 'dig' };
    if (Math.abs(along) < 1.3) return { side, way: 'door' };
    const sx = side === 'east' ? half - 0.25 : side === 'west' ? -half + 0.25 : along;
    const sz = side === 'south' ? half - 0.25 : side === 'north' ? -half + 0.25 : along;
    return { side, way: bodyOpenAt(this.world, b.pos.x + sx, b.pos.z + sz) ? 'breach' : 'tunnel' };
  }

  _judge(r, dead) {
    const say = (verdict, why = '') => {
      const own = r.strayed && verdict !== 'followed' && (verdict !== 'died' || r.tempt);
      r.verdict = own ? 'own will' : verdict;
      r.why = own ? '' : why;
    };
    const gaveUp = r.ended && !DONE.includes(r.ended.why) ? r.ended.why : '';
    if (r.in) {
      const right = wantsDoor(r.tactic) === (r.in.way === 'door');
      if (r.in.side === r.side && right) say('followed');
      else say(r.in.side === r.side ? 'wrong way' : 'wrong side', gaveUp || (r.ended ? 'turned off after arriving' : 'lost its way'));
    } else if (gaveUp) say('gave up', gaveUp);
    else if (dead) say('died');
    else say('no arrival', r.ended ? 'arrived, never got in' : 'still under way');
  }

  finish() {
    for (const r of this.recs.values()) if (!r.verdict) this._judge(r, false);
    return [...this.recs.values()];
  }
}

// Totals over records: { n, good, own, lost, verdicts: {..}, why: {..} }; `lost` are the mistakes
export function summary(recs) {
  const s = { n: recs.length, good: 0, own: 0, lost: 0, verdicts: Object.fromEntries(VERDICTS.map((v) => [v, 0])), why: {} };
  for (const r of recs) {
    s.verdicts[r.verdict]++;
    if (GOOD.includes(r.verdict)) s.good++;
    else if (r.verdict === 'own will') s.own++;
    else { s.lost++; s.why[r.why] = (s.why[r.why] || 0) + 1; }
  }
  return s;
}
