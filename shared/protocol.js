// Message type constants + helpers for client<->server communication.
// Messages are JSON: { t: <type>, ...payload }.

export const C2S = {
  INPUT: 'input', // movement + aim each tick: { seq, move:{x,z}, yaw, pitch, sprint }
  ATTACK: 'attack', // { origin:{x,y,z}, dir:{x,y,z} } primary attack with equipped weapon
  SCAVENGE: 'scavenge', // { buildingId, containerId }
  RECRUIT: 'recruit', // { survivorId }
  STATION: 'station', // { survivorId, buildingId }
  GARRISON: 'garrison', // { structureId, action:'assign'|'remove' } assign a survivor to a tower
  CRAFT: 'craft', // { recipeId }
  PLACE: 'place', // { recipeId, x, z, rot }
  PLACE_TORCH: 'placeTorch', // { } plant the equipped torch in front of the player
  BELT_MOVE: 'beltMove', // { from:{zone,index|id}, to:{zone,index} } zone: 'global'|'player'|'belt'
  EQUIP: 'equip', // { slot } belt slot index to equip
  PICKUP_ARROW: 'pickupArrow', // { projectileId }
  DROP_ITEM: 'dropItem', // { from:{zone,index|id,qty} } drop an item into the world
  PICKUP_ITEM: 'pickupItem', // { id } pick up a dropped world item
  STARTER_GEAR: 'starterGear', // request the debug starting loadout
  CHAT: 'chat', // { text }
};

export const S2C = {
  WELCOME: 'welcome', // { id, seed, world } full snapshot on join
  STATE: 'state', // { players, zombies, survivors, projectiles } per-tick dynamic state
  WORLD: 'world', // { buildings, structures } structural changes (placed/safety/looted)
  WATER: 'water', // { changes: [[vkey, fill]] } water deltas (fill 0 = cell removed)
  INVENTORY: 'inventory', // { global, belt, player } (belt + private player inv only to owner)
  EVENT: 'event', // { kind, ...} transient: sounds, hit markers, notifications
  DEATH: 'death', // { } you died
  RESPAWN: 'respawn', // { id } you took over a new body
  SERVERSTATS: 'serverstats', // { cpu, mem, cores } container/server perf (~1 Hz)
  AUTH_ERROR: 'authError', // { reason } e.g. username already taken
};

export function encode(type, payload = {}) {
  return JSON.stringify({ t: type, ...payload });
}

export function decode(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}
