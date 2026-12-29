// Which modes the main menu leaves out, for everybody (#84). Chosen on /settings, kept in the data/ volume.
// Hidden is not closed: the address still works. What is hidden is kept and not what is shown, so that a
// mode added later is there.
import { readFile, writeFile, mkdir } from 'fs/promises';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { MENU_MODES } from '../shared/menuModes.js';

const PATH = process.env.SETTINGS_FILE || join(dirname(fileURLToPath(import.meta.url)), '../data/gameSettings.json');
const IDS = MENU_MODES.map((m) => m.id);

export const validHidden = (h) => Array.isArray(h) && h.every((id) => IDS.includes(id)) && new Set(h).size === h.length;
export const shownModes = (hidden) => IDS.filter((id) => !hidden.includes(id));

export async function readHidden(path = PATH) {
  try {
    const { hidden } = JSON.parse(await readFile(path, 'utf8'));
    return Array.isArray(hidden) ? IDS.filter((id) => hidden.includes(id)) : [];
  } catch { return []; }
}

export async function writeHidden(hidden, path = PATH) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify({ hidden }));
}
