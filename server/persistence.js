// Debounced JSON snapshot persistence for the world.

import { writeFile, rename, mkdir } from 'fs/promises';
import { dirname } from 'path';
import { fileURLToPath } from 'url';
import { MAP_VERSION } from '../shared/survival.js';
import { takeSnapshot, putAside } from './reset.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SAVE_PATH = process.env.WORLD_FILE || `${__dirname}/../data/world.json`;

// Throws when there is a save that can neither be used nor put aside: starting all the same would write over it.
export const loadSnapshot = () => takeSnapshot(SAVE_PATH, MAP_VERSION);

// One write at a time; whoever may not be left out waits for the one before.
let running = null;
async function inTurn(job) {
  while (running) await running.catch(() => {});
  running = job();
  try { return await running; } finally { running = null; }
}
// Written beside the old one and then put in its place: a server that is killed meanwhile must not leave
// half a file, or the next one refuses to start (reset.js).
async function write(world, path) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(`${path}.tmp`, JSON.stringify(world.snapshot()), 'utf8');
  await rename(`${path}.tmp`, path);
}

// Now and then: left out while another one is written, and a failure is only a line in the log.
export async function saveSnapshot(world, path = SAVE_PATH) {
  if (running) return;
  try { await storeSnapshot(world, path); } catch (e) { console.warn('[persistence] failed to save snapshot:', e.message); }
}
// It is written when this is over, or it throws.
export const storeSnapshot = (world, path = SAVE_PATH) => inTurn(() => write(world, path));
// Saves the world for the last time and puts it aside (startOver.js). Returns the name it got.
export const exchangeSnapshot = (world, path = SAVE_PATH) => inTurn(async () => { await write(world, path); return putAside(path); });
