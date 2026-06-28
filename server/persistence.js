// Debounced JSON snapshot persistence for the world.

import { writeFile, readFile, mkdir } from 'fs/promises';
import { existsSync } from 'fs';
import { dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SAVE_PATH = `${__dirname}/../data/world.json`;

export async function loadSnapshot() {
  try {
    if (!existsSync(SAVE_PATH)) return null;
    const raw = await readFile(SAVE_PATH, 'utf8');
    return JSON.parse(raw);
  } catch (e) {
    console.warn('[persistence] failed to load snapshot:', e.message);
    return null;
  }
}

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
