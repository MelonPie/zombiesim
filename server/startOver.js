// "Start the map over" in the Romero menu (#67): a new world of Survival for everybody, without a restart.
//
// The old world is never deleted: it is saved and then put aside like one of an older map (reset.js). Everything that
// can go wrong comes before the exchange, so either all of it happens or nothing. Players keep what they carry, the
// rest is that of a new world. `world.born` tells two worlds of the same seed apart, for the browsers (main.js, explored.js).

import { Worker } from 'worker_threads';
import { World } from './World.js';
import { ANIMAL, WORLD, DEBUG } from '../shared/constants.js';
import { S2C } from '../shared/protocol.js';
import { arrive } from './arriving.js';
import { joinWorld } from './Player.js';
import { unloadAll } from './survivorGear.js';
import { exchangeSnapshot, storeSnapshot } from './persistence.js';
import { CHAT } from './chat.js';

export const RESET_WORD = 'RESET';
const MAPS = { same: 'the same map, as new', other: 'another map' };

export const newSeed = () => (Date.now() % 100000) + WORLD.SEED_DEFAULT;
// The world of Survival. `more`: layout, born.
export const survivalWorld = (seed, more = {}) => new World(seed, { animals: ANIMAL.COUNT.survival, hunger: true, nights: true, bases: true, clans: true, ...more });
// What stands and waits there from the start besides.
export function furnishDebug(world) {
  if (!DEBUG) return;
  world.placeDebugStructures();
  world.spawnDebugSurvivors(3);
}

const drawLayout = (seed) => new Promise((resolve, reject) => {
  const w = new Worker(new URL('./layoutWorker.js', import.meta.url), { workerData: { seed } });
  w.once('message', resolve); w.once('error', reject);
  w.once('exit', () => reject(new Error('no map was drawn')));
});

let running = null;
// The one going on, or null. The shutdown waits for it: until it is over nobody knows which world to save.
export const busy = () => running;

// `c`, a client of `room`, asks for it with { map: 'same' | 'other', word }. True once the new world is there. `deps`:
// tell(c, type, payload), welcome(c, body), profileOf(token), saveBelt(token, belt, inventory, hunger, squares), path of the save.
export async function startOver(room, c, { map, word } = {}, deps) {
  if (!c?.cheats || !room.persist) return false;
  const no = (failed) => { deps.tell(c, S2C.CHAT, { failed }); return false; };
  if (word !== RESET_WORD) return no(`Type ${RESET_WORD} to start the map over.`);
  if (!Object.hasOwn(MAPS, map)) return no('Which map? The same one or another one.');
  if (running) return no('The map is being started over already.');
  running = exchange(room, c, map, deps);
  try { await running; return true; } catch (e) {
    console.error('[server] the map was not started over:', e);
    return no('That did not work. Nothing was changed.');
  } finally { running = null; }
}

async function exchange(room, c, map, { tell, welcome, profileOf, saveBelt, path }) {
  const old = room.world;
  let seed = old.seed;
  if (map === 'other') { seed = newSeed(); if (seed === old.seed) seed++; }
  const fresh = survivalWorld(seed, { layout: await drawLayout(seed), born: Math.max(Date.now(), old.born + 1) });
  furnishDebug(fresh);
  const keep = () => { for (const o of room.clients.values()) { const h = old.humans.get(o.humanId); if (h && o.token) saveBelt(o.token, h.belt, h.inventory, h.hunger, h.squares); } };
  keep();
  const aside = await exchangeSnapshot(old, path);

  // from here on nothing waits: no tick and no message comes between
  for (const o of room.clients.values()) { const h = old.humans.get(o.humanId); if (h) unloadAll(h); } // the rounds in a gun are not kept with the account
  keep();
  room.world = fresh;
  const text = `${c.username || 'Somebody'} started the map over: ${MAPS[map]}.`, line = { name: '', text };
  room.chat = [...(room.chat || []), line].slice(-CHAT.HISTORY); // the page loads again and reads it from there
  for (const [connId, o] of room.clients) {
    const body = joinWorld(fresh, connId, profileOf(o.token));
    body.username = o.username;
    o.humanId = body.id;
    arrive(fresh, o, body);
    tell(o, S2C.CHAT, { lines: [line] });
    welcome(o, body);
  }
  console.log(`[server] ${text} The old world is kept as ${aside}, the new one has seed ${fresh.seed}`);
  // at once, or a crash before the next save would begin with yet another map
  await storeSnapshot(fresh, path).catch((e) => console.warn('[persistence] the new world is not saved yet:', e.message));
}
