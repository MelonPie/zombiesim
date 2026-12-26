// What players do with AI survivors over the network: hold a conversation, give an
// order from the wheel, look into their bag and swap things with them.
//
//   crewViewers  player id -> survivor id    whose bag this player has open
//   crewUpdates  player id -> { survivorId, items|null }   to send this tick

import { canTalk, startTalk, endTalk, setOrder } from './survivorAI.js';
import { gearList, giveGear, takeGear } from './survivorGear.js';
import { ammoCount, putInSlot } from './Survivor.js';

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
  const { from, to } = msg;
  const maps = { player: player.inventory || (player.inventory = {}), global: world.globalInventory };
  if (to.zone === 'crew') {
    let id, qty;
    if (from.zone === 'belt') {
      const s = player.belt[from.index];
      if (!s) return;
      ({ id, qty } = s);
      player.belt[from.index] = null;
      if (player.reload?.weapon === id) player.reload = null;
    } else if (maps[from.zone]) {
      id = from.id;
      qty = Math.min(maps[from.zone][id] || 0, msg.qty || Infinity);
      if (!(qty > 0)) return;
      maps[from.zone][id] -= qty;
      if (maps[from.zone][id] <= 0) delete maps[from.zone][id];
    } else return;
    giveGear(h, id, qty);
  } else if (from.zone === 'crew' && to.zone === 'belt') {
    const qty = putInSlot(player, to.index, from.id, Math.min(ammoCount(h, from.id), msg.qty || Infinity));
    if (!qty) return;
    takeGear(h, from.id, qty);
  } else if (from.zone === 'crew' && maps[to.zone]) {
    const qty = takeGear(h, from.id, msg.qty || Infinity);
    if (!qty) return;
    maps[to.zone][from.id] = (maps[to.zone][from.id] || 0) + qty;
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
