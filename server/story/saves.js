// Story checkpoints, one small file per account and story in data/stories/.
import { readFile, writeFile, mkdir, rename } from 'fs/promises';
import { createHash } from 'crypto';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const DIR = process.env.STORY_DIR || join(dirname(fileURLToPath(import.meta.url)), '../../data/stories');
// The account token is a login: it goes into no file name, log line or room id as it is.
export const ownerOf = (token) => createHash('sha256').update(String(token)).digest('hex').slice(0, 16);
const file = (owner, story) => join(DIR, `${owner}.${story}.json`);

export async function load(owner, story) {
  try { return JSON.parse(await readFile(file(owner, story), 'utf8')); } catch { return null; }
}

const queue = new Map(); // one write after the other per file
export function save(owner, story, data) {
  const f = file(owner, story), text = JSON.stringify(data);
  const job = (queue.get(f) || Promise.resolve()).then(async () => {
    await mkdir(DIR, { recursive: true });
    await writeFile(`${f}.tmp`, text);
    await rename(`${f}.tmp`, f);
  }).catch((e) => console.warn('[story] save failed:', e.message));
  queue.set(f, job);
  return job;
}
