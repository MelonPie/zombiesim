// Debounced JSON snapshot persistence for the world.

import { writeFile, rename, mkdir } from 'fs/promises';
import { dirname } from 'path';
import { fileURLToPath } from 'url';
import { MAP_VERSION } from '../shared/survival.js';
import { takeSnapshot } from './reset.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SAVE_PATH = `${__dirname}/../data/world.json`;

// Throws when there is a save that can neither be used nor put aside: starting all the same would write over it.
export const loadSnapshot = () => takeSnapshot(SAVE_PATH, MAP_VERSION);

let saving = false;
// Written beside the old one and then put in its place: a server that is killed meanwhile must not leave
// half a file, or the next one refuses to start (reset.js).
export async function saveSnapshot(world, path = SAVE_PATH) {
  if (saving) return;
  saving = true;
  try {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(`${path}.tmp`, JSON.stringify(world.snapshot()), 'utf8');
    await rename(`${path}.tmp`, path);
    world.dirty = false;
  } catch (e) {
    console.warn('[persistence] failed to save snapshot:', e.message);
  } finally {
    saving = false;
  }
}
