// Debounced JSON snapshot persistence for the world.

import { writeFile, mkdir } from 'fs/promises';
import { dirname } from 'path';
import { fileURLToPath } from 'url';
import { MAP_VERSION } from '../shared/survival.js';
import { takeSnapshot } from './reset.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SAVE_PATH = `${__dirname}/../data/world.json`;

// Throws when there is a save that can neither be used nor put aside: starting all the same would write over it.
export const loadSnapshot = () => takeSnapshot(SAVE_PATH, MAP_VERSION);

let saving = false;
export async function saveSnapshot(world) {
  if (saving) return;
  saving = true;
  try {
    await mkdir(dirname(SAVE_PATH), { recursive: true });
    await writeFile(SAVE_PATH, JSON.stringify(world.snapshot()), 'utf8');
    world.dirty = false;
  } catch (e) {
    console.warn('[persistence] failed to save snapshot:', e.message);
  } finally {
    saving = false;
  }
}
