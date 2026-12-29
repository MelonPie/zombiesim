// Players of the normal world get hungry (`world.opts.hunger`): weak first, then dead. Not on the
// horde hill, which has no food, nor in the story, which must stay winnable. The settlers of
// /longsim have a hunger of their own (longsim/Sim.js).
//
// `h.hunger` goes from 100 to 0, only on bodies with a player in them; it is kept with the account.

import { HUNGER, CROP } from '../shared/constants.js';
import { ITEMS } from '../shared/items.js';
import { help } from '../shared/yard.js';
import { ammoCount, consumeAmmo } from './Survivor.js';
import { stashOf, gridOf, plainStash, EMPTY } from './stash.js';

const plays = (h) => h.controller && !h.spectator && !h.arriving && !h.dead && h.hp > 0;
export const isWeak = (world, h) => !!world.opts.hunger && !!h.controller && h.hunger < HUNGER.WEAK;
export const somebodyPlays = (world) => [...world.humans.values()].some(plays);
const tell = (world, h, kind, more = {}) => world.events.push({ kind, target: h.id, ...more });

export function tickHunger(world, dt) {
  if (!world.opts.hunger) return;
  for (const h of world.humans.values()) {
    if (!plays(h)) continue;
    h.hunger ??= HUNGER.NEW_BODY;
    if (!h.ran) h.breath = Math.min(HUNGER.SPRINT, (h.breath ?? HUNGER.SPRINT) + dt * (HUNGER.SPRINT / HUNGER.PUFFED));
    h.ran = false;
    if (h.god || h.sated) continue; // the switches of the cheat menu
    h.hunger = Math.max(0, h.hunger - (100 / HUNGER.EMPTY_IN) * dt);
    if (h.hunger >= HUNGER.WEAK) h.toldWeak = false;
    else if (!h.toldWeak) { h.toldWeak = true; tell(world, h, 'weak'); }
    if (h.hunger > 0) continue;
    h.hp = Math.max(0, h.hp - (h.maxHp / HUNGER.STARVE_IN) * dt);
    if (h.hp <= 0) h.diedOf = 'hunger';
  }
}

// May they run this tick? Whoever is weak is out of breath after a few seconds. Called while they
// run and move.
export function maySprint(world, h, dt) {
  if (!isWeak(world, h)) return true;
  if (h.puffed > world.time) return false;
  if (h.puffed) { h.puffed = 0; h.breath = HUNGER.SPRINT; }
  h.ran = true;
  h.breath = (h.breath ?? HUNGER.SPRINT) - dt;
  if (h.breath <= 0) h.puffed = world.time + HUNGER.PUFFED;
  return true;
}

// Eat one piece. `zone` is the grid whose button was pressed, and nothing is taken from anywhere else:
// 'player' the own inventory (not the belt, that grid does not show it), 'global' the stash (stash.js). Without
// one: off the belt, out of the own inventory, then out of the stash. True if eaten.
export function eat(world, h, id, zone) {
  if (!world.opts.hunger || h.dead || h.hp <= 0 || h.attackCd > 0) return false;
  if (id === 'rawmeat') { tell(world, h, 'mustCook'); return false; }
  const def = typeof id === 'string' && Object.hasOwn(ITEMS, id) ? ITEMS[id] : null;
  if (!def?.feeds) return false;
  const grid = zone === 'player' ? plainStash(h.inventory || {}) : zone === 'global' ? gridOf(world, h) : null, from = grid || stashOf(world, h) || EMPTY;
  const own = !grid && ammoCount(h, id) > 0;
  if (!own && !from.count(id)) return false;
  if (h.hunger >= HUNGER.FULL && !(def.heal && h.hp < h.maxHp)) { tell(world, h, 'full'); return false; }
  if (own) consumeAmmo(h, id, 1);
  else from.take(id, 1);
  const more = 1 + help(world.structures.values(), h.x, h.z, 'cook') / 100; // a smokehouse nearby
  const fed = def.feeds * more, healed = Math.min((def.heal || 0) * more, h.maxHp - h.hp);
  h.hunger = Math.min(100, h.hunger + fed);
  h.hp += healed;
  h.attackCd = def.useTime || CROP.EAT_TIME;
  world.pushBeltUpdate(h);
  tell(world, h, 'eat', { item: id, fed: Math.round(fed), heal: Math.round(healed), by: h.id, name: h.name });
  return true;
}
