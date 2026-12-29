// Message type constants + helpers for client<->server communication.
// Messages are JSON: { t: <type>, ...payload }.

export const C2S = {
  INPUT: 'input', // movement + aim each tick: { move:{x,z}, yaw, pitch, sprint, crouch, jump, up }
  ENTER: 'enter', // { } the click on the loading screen: until then a connection with `arriving=1` is safe and does nothing (server/arriving.js)
  ATTACK: 'attack', // { origin:{x,y,z}, dir:{x,y,z} } primary attack with equipped weapon
  SEARCH: 'search', // { buildingId, containerId, quick } start (hold) searching a container
  SEARCH_STOP: 'searchStop', // { } let go of E before it was done
  TAKE: 'take', // { containerId, itemId } or { containerId, all: true } out of the open loot window
  CLOSE_CONTAINER: 'closeContainer', // { } loot window or open chest closed
  RECRUIT: 'recruit', // { survivorId }
  CREW_TALK: 'crewTalk', // { survivorId, open } hold a survivor's attention (wheel open) / let go
  CREW_ORDER: 'crewOrder', // { survivorId, order: follow|stay|patrol|loot|guard }
  CREW_BAG: 'crewBag', // { survivorId } look into their bag (closed by crewTalk open:false)
  STATION: 'station', // { survivorId, buildingId }
  GARRISON: 'garrison', // { structureId, action:'assign'|'remove' } assign a survivor to a tower
  CRAFT: 'craft', // { recipeId, count, benchId } put a job on that bench (the horde: the item at once)
  BENCH_CANCEL: 'benchCancel', // { id } the job on that bench ends, material comes back
  BENCH_TAKE: 'benchTake', // { id } take what lies finished on it
  PLACE: 'place', // { recipeId, x, z, rot }
  PLACE_TORCH: 'placeTorch', // { } plant the equipped torch in front of the player
  // zone 'crew' = the bag of the survivor you have open
  BELT_MOVE: 'beltMove', // { from:{zone,index|id}, to:{zone,index} } zone: 'global'|'player'|'belt'
  EQUIP: 'equip', // { slot } belt slot index to equip
  RELOAD: 'reload', // { } refill the equipped gun's magazine from carried ammo
  PICKUP_ARROW: 'pickupArrow', // { projectileId }
  DROP_ITEM: 'dropItem', // { from:{zone,index|id,qty} } drop an item into the world
  PICKUP_ITEM: 'pickupItem', // { id } pick up a dropped world item
  STARTER_GEAR: 'starterGear', // request the debug starting loadout
  CHAT: 'chat', // { text } say something to the other players
  CLAN: 'clan', // { action: found|rename|invite|accept|decline|leader|stepDown|kick|leave, name?, id? } crews of players (server/clans.js)
  CHEAT: 'cheat', // { action: 'startOver', map: 'same'|'other', word } (server/startOver.js) or { action } gear|heal|god|hunger|fly|clear|day|night, once unlocked (server/cheats.js)
  USE_DOOR: 'useDoor', // { doorId } toggle a door (or a placed gate, by its structure id)
  HARVEST: 'harvest', // { structureId } pick the ripe crop off a garden plot
  HOLD: 'hold', // { what: 'cut'|'cook'|'bench', id } start (hold) cutting up a carcass / cooking at a campfire / working at a bench
  HOLD_STOP: 'holdStop', // { } let go of E before it was done
  USE: 'use', // { structureId } drink from a rain barrel, take from an ammo crate or weapon rack
  BASE_NAME: 'baseName', // { id, name } name a base, standing at its marker
  SIT: 'sit', // { structureId } sit down on a bench, a sofa...; without one: get up
  CONSUME: 'consume', // { } eat the equipped consumable (heals)
  EAT: 'eat', // { id, zone } eat one of these from that grid ('player' | 'global'); no zone: own things first, then the stash (normal world, where one gets hungry)
  LONGSIM: 'longsim', // { action: start|stop|speed|approve|revert, value?, id? } the long time simulation
  STORY: 'story', // { action: talk|answer|leave|use|release|tool|play|restart|load, ... } story mode (story/StoryRunner.js)
  PATHDEBUG: 'pathdebug', // { action } pathfinding debug level control (reset)
};

export const S2C = {
  WELCOME: 'welcome', // { id, seed, world } full snapshot on join
  STATE: 'state', // { players, zombies, survivors, projectiles } per-tick dynamic state
  WORLD: 'world', // { buildings, structures } structural changes (placed/safety/searched)
  WATER: 'water', // { changes: [[vkey, fill]] } water deltas (fill 0 = cell removed)
  INVENTORY: 'inventory', // { global, belt, player } (belt + private player inv only to owner); in Survival instead of `global` alone
  // what viewOf of server/stash.js says, to each player: { global, base: { id, name }|null, store: { id, type }|null, places: { used, total }|null, waiting? }
  CREW_BAG: 'crewBag', // { survivorId, items: [[id, qty]] | null } the open bag (null = out of reach)
  BATTLE: 'battle', // /battle telemetry: plans, posts, chats, who obeys (server/battle.js)
  LONGSIM: 'longsim', // /longsim: run, people, stores, ideas, new log rows (server/longsim/manager.js)
  SURVIVORS: 'survivors', // survivor test tab telemetry
  CONTAINER: 'container', // { containerId, items: [[id, qty]] | null } your loot window (null = closed)
  EVENT: 'event', // { kind, ...} transient: sounds, hit markers, notifications
  DEATH: 'death', // { cause? } you died; cause: 'hunger'
  RESPAWN: 'respawn', // { id } you took over a new body
  SERVERSTATS: 'serverstats', // { cpu, mem, cores } container/server perf (~1 Hz)
  AUTH_ERROR: 'authError', // { reason } e.g. username already taken
  STORY: 'story', // what the player of a story sees: goal, conversation, objects, trial (StoryRunner.view)
  PATHDEBUG: 'pathdebug', // { run, zombies, stats } pathfinding debug telemetry
  CHAT: 'chat', // player chat: { lines: [{ name, text }], full?, notice?, cheats?: { god, fly, hunger?, startOver? } | null, done?, failed? }
  CLAN: 'clan', // { view?: { clan, invites, others }, failed?, news?: [text] } the own crew, to each player (Clans.view)
  HORDE: 'horde', // { wave, plans, chat } organized-horde leader plans + lobby chat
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
