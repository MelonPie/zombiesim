// Which track the main menu plays, for everybody (#62). Chosen on /music, kept in the data/ volume.
// The list of tracks is client/public/music/credits.json; a new one needs its mp3 and an entry there.
import { readFileSync } from 'fs';
import { readFile, writeFile, mkdir } from 'fs/promises';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PATH = join(__dirname, '../data/musicConfig.json');
const DEFAULT = 'post-rock-trailer';

export const TRACKS = JSON.parse(readFileSync(join(__dirname, '../client/public/music/credits.json'), 'utf8'));

export const validChoice = (c) => c === 'random' || c === 'none' || TRACKS.some((t) => t.id === c);

// `last` is what this browser heard on its last visit: "a different one each visit" means it.
export function pick(choice, last, rnd = Math.random) {
  if (choice === 'none') return null;
  if (choice !== 'random') return choice;
  const ids = TRACKS.map((t) => t.id).filter((id) => id !== last);
  return ids[Math.floor(rnd() * ids.length)];
}

export async function readChoice(path = PATH) {
  try {
    const { choice } = JSON.parse(await readFile(path, 'utf8'));
    return validChoice(choice) ? choice : DEFAULT;
  } catch { return DEFAULT; }
}

export async function writeChoice(choice, path = PATH) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify({ choice }));
}
