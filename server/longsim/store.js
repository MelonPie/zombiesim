// The files of the long time simulation, in the persisted volume:
//   data/longsim/run.json      the current (or last) run, to resume after a restart
//   data/longsim/ideas.json    every wish ever made and what became of it
//   data/longsim/past.json     one line per finished run
//   data/longsim/runs/ID.jsonl the full log of a run

import { readFile, writeFile, mkdir, rename, appendFile, readdir, unlink } from 'fs/promises';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

export const DIR = process.env.LONGSIM_DIR || join(dirname(fileURLToPath(import.meta.url)), '../../data/longsim');
const KEEP_LOGS = 12;

async function readJsonFile(name, fallback) { try { return JSON.parse(await readFile(join(DIR, name), 'utf8')); } catch { return fallback; } }
// Never half a file: a restart in the middle of writing must not cost the run.
let seq = 0;
async function writeJsonFile(name, data) {
  await mkdir(DIR, { recursive: true });
  const tmp = join(DIR, `${name}.${process.pid}.${seq++}.tmp`);
  await writeFile(tmp, JSON.stringify(data));
  await rename(tmp, join(DIR, name));
}

export const readRun = () => readJsonFile('run.json', null);
export const writeRun = (snap) => writeJsonFile('run.json', snap);
export const readIdeas = () => readJsonFile('ideas.json', []);
export const writeIdeas = (list) => writeJsonFile('ideas.json', list);
export const readPast = () => readJsonFile('past.json', []);
export const writePast = (list) => writeJsonFile('past.json', list.slice(-40));

const safe = (id) => /^[\w-]{1,40}$/.test(String(id));
export async function appendLog(id, rows) {
  if (!safe(id) || !rows.length) return;
  await mkdir(join(DIR, 'runs'), { recursive: true });
  await appendFile(join(DIR, 'runs', `${id}.jsonl`), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
}
export async function readLog(id, n = 2000) {
  if (!safe(id)) return [];
  try { return (await readFile(join(DIR, 'runs', `${id}.jsonl`), 'utf8')).trim().split('\n').slice(-n).map((l) => JSON.parse(l)); } catch { return []; }
}
// Run ids start with the time they began, so the oldest sort first.
export async function tidyLogs() {
  try { for (const f of (await readdir(join(DIR, 'runs'))).filter((x) => /^run-[\w-]+\.jsonl$/.test(x)).sort().slice(0, -KEEP_LOGS)) await unlink(join(DIR, 'runs', f)); } catch { /* none yet */ }
}
