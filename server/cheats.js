// The menu behind the button above Settings. Unlocked per connection by writing the
// word in the player chat (chat.js); the server checks that on every use.

import { grantDebugLoadout } from './Player.js';
import { dist } from './combat.js';
import { turnClock } from './night.js';
import { takeOff, stopFlying } from './fly.js';
import { spawnCrew } from './spawnCrew.js';

const WORD = 'romero';
export const CLEAR_RADIUS = 60; // metres
const PHASE = { day: 0.4, night: 0.95 }; // 0 = midnight, 0.5 = noon

export const isCheatWord = (text) => text.trim().toLowerCase() === WORD;

// Run one action for the player in body `h`. Returns what to tell them, or null.
export function runCheat(room, h, action) {
  const w = room.world;
  switch (action) {
    case 'gear':
      grantDebugLoadout(w, h);
      w.pushBeltUpdate(h);
      return 'Starting gear added.';
    case 'heal':
      h.hp = h.maxHp;
      if (w.opts.hunger) h.hunger = 100;
      return 'Health is full.';
    case 'god':
      h.god = !h.god;
      return h.god ? 'You cannot die.' : 'You can die again.';
    case 'hunger':
      if (!w.opts.hunger || h.dead || h.hp <= 0 || h.spectator) return null;
      h.sated = !h.sated;
      if (h.sated) h.hunger = 100; // or whoever is weak already would stay weak
      return h.sated ? 'You do not get hungry.' : 'You get hungry again.';
    case 'fly':
      if (h.dead || h.hp <= 0 || h.spectator) return null;
      if (h.fly) stopFlying(w, h); else takeOff(w, h);
      return h.fly ? 'You can fly.' : 'You walk again.';
    case 'survivor': {
      if (w.story || h.dead || h.hp <= 0 || h.spectator) return null; // a story has its cast
      const s = spawnCrew(w, h);
      return s ? `${s.name} follows you.` : 'No room for a survivor here.';
    }
    case 'clear': {
      let n = 0;
      for (const z of w.zombies.values()) {
        const d = dist(h.x, h.z, z.x, z.z);
        if (z.dead || z.hp <= 0 || d > CLEAR_RADIUS) continue;
        z.hp = 0; // the next tick reaps it like any other kill
        z.push = { x: ((z.x - h.x) / (d || 1)) * 4, y: 1.5, z: ((z.z - h.z) / (d || 1)) * 4, h: 1.2 };
        n++;
      }
      return n ? `${n} ${n === 1 ? 'zombie' : 'zombies'} dropped dead.` : 'No zombies nearby.';
    }
    case 'day':
    case 'night':
      turnClock(w, PHASE[action]);
      return action === 'day' ? 'It is morning.' : 'It is night.';
    default:
      return null;
  }
}
