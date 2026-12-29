// Players run out of air under water (#61), in every mode. Only bodies with a player in them: nobody else
// dives or could decide to come up.
//
// `h.air` is in seconds, undefined = full; it is not saved. Not to be mixed up with `h.breath`, the sprint of
// the hungry, nor with `air` in the state, which means "in the air": this goes out as `lungs`.

import { BREATH, PLAYER } from '../shared/constants.js';
import { waterTop } from '../shared/lakes.js';

const { AIR, REFILL, DROWN } = BREATH;

// Asked at the eyes: ducking in shallow water counts, floating does not.
const eyesUnder = (world, h) => waterTop(world.water, h.x, (h.y || 0) + (h.crouch ? PLAYER.CROUCH_EYE_HEIGHT : PLAYER.EYE_HEIGHT), h.z) !== null;

export function tickBreath(world, dt) {
  for (const h of world.humans.values()) {
    if (!h.controller || h.spectator || h.arriving || h.dead || h.hp <= 0) continue;
    const air = h.air ?? AIR;
    if (h.god || h.fly || !world.water?.size || !eyesUnder(world, h)) {
      if (air < AIR) h.air = h.god ? AIR : Math.min(AIR, air + (AIR / REFILL) * dt);
      continue;
    }
    h.air = Math.max(0, air - dt);
    if (h.air > 0) continue;
    h.hp = Math.max(0, h.hp - (h.maxHp / DROWN) * dt); // not applyDamage: that would knock the body about
    h.lastDamage = world.time; // so nothing heals meanwhile
    if (h.hp <= 0) h.diedOf = 'drown';
  }
}

// For the state of a player: only while it is not full, and 0 only once it is really gone.
export const netLungs = (h) => (h.controller && h.air < AIR ? { lungs: Math.ceil(h.air * 10) / 10 } : {});
