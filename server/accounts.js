// Persistent player accounts: a username + a private tool belt per device token,
// stored in data/players.json, with the own inventory and whether this life has had its starting gear
// (`geared`). What bases hold is saved with the world (stash.js). Usernames are unique — a name registered to one token can't be
// claimed by another.

import { writeFile, readFile, mkdir, rename } from 'fs/promises';
import { existsSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { PLAYER } from '../shared/constants.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PATH = process.env.PLAYERS_FILE || join(__dirname, '../data/players.json');

const profiles = new Map(); // token -> { username, belt }
const nameIndex = new Map(); // lowercased username -> token

function emptyBelt() { return new Array(PLAYER.BELT_SLOTS).fill(null); }
const normName = (s) => String(s || '').trim().slice(0, 20);

export async function loadAccounts() {
  try {
    if (!existsSync(PATH)) return;
    const data = JSON.parse(await readFile(PATH, 'utf8'));
    for (const [token, p] of Object.entries(data)) {
      // older profiles predate the private inventory — default it to empty
      profiles.set(token, { username: p.username, belt: p.belt || emptyBelt(), inventory: p.inventory || {}, hunger: p.hunger ?? 100, ...(p.squares ? { squares: p.squares } : {}), ...(p.geared ? { geared: true } : {}) });
      nameIndex.set(p.username.toLowerCase(), token);
    }
    console.log(`[accounts] loaded ${profiles.size} profiles`);
  } catch (e) {
    console.warn('[accounts] load failed:', e.message);
  }
}

let writing = null, again = false;
// Beside the old file and then in its place, or a server that is stopped meanwhile leaves half of one. What
// is asked for during a write is written after it; the promise is over when that is done too.
function flush() {
  if (writing) { again = true; return writing; }
  writing = (async () => {
    do {
      again = false;
      try {
        await mkdir(dirname(PATH), { recursive: true });
        await writeFile(`${PATH}.tmp`, JSON.stringify(Object.fromEntries(profiles), null, 2), 'utf8');
        await rename(`${PATH}.tmp`, PATH);
      } catch (e) {
        console.warn('[accounts] save failed:', e.message);
      }
    } while (again);
    writing = null;
  })();
  return writing;
}
// Over when everything is written: the shutdown waits for it.
export const saveAccounts = () => flush();

// Claim a profile for a token + requested name.
//   existing token -> its profile (keeps stored name).
//   new token + free name -> create with an empty belt.
//   new token + taken name -> { error: 'name-taken' }.
export function claim(token, requestedName) {
  if (!token) return { error: 'no-token' };
  const existing = profiles.get(token);
  if (existing) { existing.hunger ??= 100; return { profile: existing }; }
  const username = normName(requestedName);
  if (!username) return { error: 'no-name' };
  const taken = nameIndex.get(username.toLowerCase());
  if (taken && taken !== token) return { error: 'name-taken' };
  const profile = { username, belt: emptyBelt(), inventory: {}, hunger: 100 };
  profiles.set(token, profile);
  nameIndex.set(username.toLowerCase(), token);
  flush();
  return { profile };
}

// What the main menu asks before any game is connected (POST /profile, { token, name }):
// the profile's name, which counts more than the one asked for, or why there is none.
export function answerProfile(body) {
  let asked;
  try { asked = JSON.parse(body); } catch { /* answered below */ }
  if (!asked || typeof asked.token !== 'string') return { error: 'bad-request' };
  const { profile, error } = claim(asked.token.slice(0, 64), typeof asked.name === 'string' ? asked.name : '');
  return error ? { error } : { name: profile.username };
}

// The starting gear comes once per life: true if this one had none yet. `clearGeared` when it ends.
export function claimGear(token) {
  const p = profiles.get(token);
  if (!p || p.geared) return false;
  p.geared = true;
  flush();
  return true;
}
export function clearGeared(token) { const p = profiles.get(token); if (p?.geared) { delete p.geared; flush(); } }

// Persist a token's current belt, private inventory, hunger and the order of the inventory (periodically + on disconnect).
export function saveBelt(token, belt, inventory, hunger, squares) {
  const p = profiles.get(token);
  if (!p) return;
  p.belt = belt;
  if (inventory) p.inventory = inventory;
  if (hunger !== undefined) p.hunger = hunger;
  if (squares) p.squares = squares;
  flush();
}
