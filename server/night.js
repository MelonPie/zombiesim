// Skipping the night (#27), in Survival only (`opts.nights`): while it is dark and every player lies in bed, for
// a few seconds without a break, the clock jumps to the morning. Nothing but the clock: hunger, gardens and
// the dead go on as if nothing had happened.
//
// Who counts: everybody connected with a living body, also somebody who is away from the keyboard. Not those
// who watch, still load (arriving.js) or wait to come back, and never the crew (bedtime.js).

import { DAYCYCLE, NIGHT } from '../shared/constants.js';
import { inBed } from './seats.js';

export const isNight = (world) => { const p = world.dayPhase(); return p < NIGHT.TO || p > NIGHT.FROM; };

// Turn the clock (0 = midnight, 0.5 = noon), for everybody.
export function turnClock(world, phase) {
  world.dayOrigin = Date.now() - phase * DAYCYCLE.LENGTH * 1000;
  world.dirty = true;
  world.events.push({ kind: 'dayPhase', phase });
}

export function tickNight(world, dt) {
  if (!world.opts.nights) return;
  const S = world.sleep ||= { t: 0, n: 0, of: 0 }; // s everybody has been in bed; how many are, of how many
  let n = 0, of = 0;
  if (isNight(world)) for (const h of world.humans.values()) if (h.controller && !h.spectator && !h.arriving && !h.dead && h.hp > 0) { of++; if (inBed(world, h)) n++; }
  const tell = (kind, more) => world.events.push({ kind, ...more });
  if (n > 0 && n < of && (n !== S.n || of !== S.of)) tell('inBed', { n, of });
  S.n = n; S.of = of;
  if (!n || n < of) { if (S.t) tell('sleepOff'); S.t = 0; return; }
  if (!S.t) tell('sleepIn', { in: NIGHT.SLEEP });
  S.t += dt;
  if (S.t >= NIGHT.SLEEP) { S.t = 0; turnClock(world, DAYCYCLE.START); }
}
