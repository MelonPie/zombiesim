// What players do with AI survivors over the network: hold a conversation, give an
// order from the wheel, look into their bag and swap things with them.
//
//   crewViewers  player id -> survivor id    whose bag this player has open
//   crewUpdates  player id -> { survivorId, items|null }   to send this tick

import { canTalk, startTalk, endTalk, setOrder } from './survivorAI.js';
import { gearList, giveGear, takeGear } from './survivorGear.js';
import { ammoCount, putInSlot } from './Survivor.js';
import { gridOf, plainStash, asked } from './stash.js';
import { aimSquare } from './squares.js';

export function talk(world, player, msg) {
  const h = world.humans.get(msg.survivorId);
  if (!h) return;
  if (msg.open) { startTalk(world, player, h); return; }
  closeBag(world, player);
  if (h.talkTo === player.id) endTalk(h);
}

export function order(world, player, msg) {
  const h = world.humans.get(msg.survivorId);
  if (h) setOrder(world, player, h, msg.order);
}

export function openBag(world, player, msg) {
  const h = world.humans.get(msg.survivorId);
  if (!h || !h.faction || !startTalk(world, player, h)) return;
  world.crewViewers.set(player.id, h.id);
  world.crewUpdates.set(player.id, { survivorId: h.id, items: gearList(h) });
}

export function closeBag(world, player) { world.crewViewers.delete(player.id); }

// Drag and drop where one side is the bag that is open. The amounts come from what is
// really there at this moment, so two players at one bag cannot both get the item.
export function moveGear(world, player, msg) {
  const h = world.humans.get(world.crewViewers.get(player.id));
  if (!h || !canTalk(world, player, h)) return;
  const { from, to } = msg, most = asked(msg.qty);
  const gridFor = (zone) => (zone === 'global' ? gridOf(world, player) : zone === 'player' ? plainStash(player.inventory || (player.inventory = {})) : null);
  if (to.zone === 'crew') {
    let id, qty;
    if (from.zone === 'belt') {
      const s = Number.isInteger(from.index) ? player.belt[from.index] : null;
      if (!s) return;
      ({ id, qty } = s);
      player.belt[from.index] = null;
      if (player.reload?.weapon === id) player.reload = null;
    } else {
      id = from.id;
      qty = gridFor(from.zone)?.take(id, most);
      if (!qty) return;
    }
    giveGear(h, id, qty);
  } else if (from.zone === 'crew' && to.zone === 'belt') {
    const qty = putInSlot(player, to.index, from.id, Math.min(ammoCount(h, from.id), most));
    if (!qty) return;
    takeGear(h, from.id, qty);
  } else if (from.zone === 'crew' && gridFor(to.zone)) {
    const n = Math.min(ammoCount(h, from.id), most);
    if (!(n > 0)) return;
    if (to.zone === 'player') aimSquare(player, from.id, to.index);
    const left = gridFor(to.zone).put(from.id, n); // that stays with them
    if (left) world.noRoom(player);
    if (left < n) takeGear(h, from.id, n - left);
  } else return;
  h.lookIn = 0; // have a look at what they've been given
  world.pushBeltUpdate(player);
}

// Once per tick: refresh open bags that changed, close the ones out of reach.
export function tickCrew(world) {
  for (const [pid, sid] of world.crewViewers) {
    const player = world.humans.get(pid), h = world.humans.get(sid);
    if (!player || !h || !canTalk(world, player, h)) {
      world.crewViewers.delete(pid);
      if (player) world.crewUpdates.set(pid, { survivorId: sid, items: null });
      continue;
    }
    const items = gearList(h), sig = JSON.stringify(items);
    if (player.crewSig === sig && !world.crewUpdates.has(pid)) continue;
    player.crewSig = sig;
    world.crewUpdates.set(pid, { survivorId: sid, items });
  }
}

export function leaveCrew(world, player) {
  closeBag(world, player);
  world.crewUpdates.delete(player.id);
  for (const h of world.humans.values()) if (h.talkTo === player.id) endTalk(h);
}
