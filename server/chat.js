// Player chat: what people in the same room write to each other. Nothing to do with
// the zombies' lobby chat of the organized horde (HordeBrain.js, S2C.HORDE).

import { S2C } from '../shared/protocol.js';
import { runCheat, isCheatWord } from './cheats.js';

export const CHAT = { MAX_LENGTH: 200, HISTORY: 30, BURST: 5, REFILL: 1.2 }; // REFILL: seconds per message

// One line of plain text, or '' when there is nothing in it.
export function cleanText(raw) {
  if (typeof raw !== 'string') return '';
  // control and text-direction characters could garble everyone else's window
  return [...raw.slice(0, CHAT.MAX_LENGTH * 4).replace(/[\p{Cc}\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069]+/gu, ' ').replace(/\s+/g, ' ').trim()]
    .slice(0, CHAT.MAX_LENGTH).join('');
}

// A few messages at once are fine, a flood is not.
function mayTalk(c, now) {
  c.talk = Math.min(CHAT.BURST, (c.talk ?? CHAT.BURST) + (now - (c.talkAt ?? now)) / 1000 / CHAT.REFILL);
  c.talkAt = now;
  if (c.talk < 1) return false;
  c.talk -= 1;
  return true;
}

// Someone (`c`, a room client) sent a line. `tell(c, type, payload)` reaches one client.
export function handleChat(room, c, raw, tell, now = Date.now()) {
  const text = cleanText(raw);
  if (!text) return;
  if (!mayTalk(c, now)) { tell(c, S2C.CHAT, { notice: 'Slow down a little.' }); return; }
  if (isCheatWord(text)) { // the password stays between them and the server
    c.cheats = true;
    tell(c, S2C.CHAT, { notice: 'Romero is watching. Look above the settings button.', cheats: cheatState(room, c) });
    return;
  }
  const line = { name: c.username || 'Survivor', text };
  room.chat = [...(room.chat || []), line].slice(-CHAT.HISTORY);
  for (const other of room.clients.values()) tell(other, S2C.CHAT, { lines: [line] });
}

// What a client that just connected gets: the talk so far, and no cheats.
export const chatHello = (room) => ({ full: true, lines: room.chat || [], cheats: null });

// null: the menu is locked. `hunger`: does one get hungry; missing where nobody does.
// `free`: does building cost nothing (#88); missing in the story, which has no building.
// `startOver`: can the map be started over (startOver.js); in Survival only.
export function cheatState(room, c) {
  const h = room.world.humans.get(c.humanId);
  return c.cheats ? { god: !!h?.god, fly: !!h?.fly, map: !!c.wholeMap, ...(room.world.story ? {} : { free: !!c.freeBuild }), ...(room.world.opts.hunger ? { hunger: !h?.sated } : {}), ...(room.persist ? { startOver: true } : {}) } : null;
}

// Only a picture in that one browser (client/ui/map.js), so it belongs to the connection and needs no body.
function wholeMap(c) {
  c.wholeMap = !c.wholeMap;
  return c.wholeMap ? 'The map (M) shows everything.' : 'The map shows where you have been.';
}

// Of the connection as well, or every death would end it in the middle of trying things out.
export const buildsFree = (room, c) => !!(c?.cheats && c.freeBuild && !room.world.story);
function freeBuild(room, c) {
  if (room.world.story) return null;
  c.freeBuild = !c.freeBuild;
  return c.freeBuild ? 'Building costs nothing.' : 'Building costs material again.';
}

export function handleCheat(room, c, h, action, tell) {
  if (!c?.cheats) return;
  const notice = action === 'map' ? wholeMap(c) : action === 'free' ? freeBuild(room, c) : runCheat(room, h, action);
  if (notice) tell(c, S2C.CHAT, { cheats: cheatState(room, c), done: notice });
}
