#!/usr/bin/env node
// Manage file-based bug reports living in the persisted data/ volume.
//   node scripts/reports.mjs list                 # list open + solved
//   node scripts/reports.mjs show <id>            # what the game was doing, as text, then the report's JSON
//                                                 # without the picture (--raw: only the JSON, all of it)
//   node scripts/reports.mjs solve <id> [fix...]  # move open/<id>.json -> solved/<id>.json,
//                                                 # recording how the bug was fixed (shown on /bugs)
//   node scripts/reports.mjs reopen <id>          # move solved|reviewed/<id>.json -> open/<id>.json
//   node scripts/reports.mjs comment <id> <text…> # append a follow-up note (also addable on /bugs);
//                                                 # comments are extra context to honour when fixing
// A third state, reviewed/, is set by the reporter via the button on /bugs
// (or `reports.mjs review <id>`) after confirming a solved fix.

import { readdir, readFile, writeFile, rename, mkdir } from 'fs/promises';
import { existsSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { reportText } from '../shared/reportText.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = process.env.REPORTS_DIR || join(__dirname, '../data/reports');
const OPEN = join(ROOT, 'open');
const SOLVED = join(ROOT, 'solved');
const REVIEWED = join(ROOT, 'reviewed');
const DIRS = { open: OPEN, solved: SOLVED, reviewed: REVIEWED };

async function listDir(dir) {
  if (!existsSync(dir)) return [];
  return (await readdir(dir)).filter((f) => f.endsWith('.json')).sort();
}

async function findFile(id) {
  const file = id.endsWith('.json') ? id : `${id}.json`;
  for (const [where, dir] of Object.entries(DIRS)) {
    if (existsSync(join(dir, file))) return { path: join(dir, file), where, file };
  }
  // allow partial id match
  for (const [where, dir] of Object.entries(DIRS)) {
    for (const f of await listDir(dir)) {
      if (f.includes(id)) return { path: join(dir, f), where, file: f };
    }
  }
  return null;
}

async function summarize(dir, label) {
  const files = await listDir(dir);
  console.log(`\n=== ${label} (${files.length}) ===`);
  for (const f of files) {
    try {
      const r = JSON.parse(await readFile(join(dir, f), 'utf8'));
      // follow-up comments carry extra instructions for the fix — flag them here,
      // `show` prints them in full
      const notes = r.comments?.length ? ` 💬${r.comments.length}` : '';
      console.log(`- ${r.id}  [${r.playerId}]${notes}  ${r.report.slice(0, 70).replace(/\n/g, ' ')}`);
    } catch { console.log(`- ${f} (unreadable)`); }
  }
}

async function move(id, fromDir, toDir, toLabel, fixText) {
  const found = await findFile(id);
  if (!found) { console.error(`report not found: ${id}`); process.exit(1); }
  await mkdir(toDir, { recursive: true });
  const dest = join(toDir, found.file);
  await rename(found.path, dest);
  // update status (and fix description) fields in the file
  try {
    const r = JSON.parse(await readFile(dest, 'utf8'));
    r.status = toLabel;
    if (toLabel === 'solved') {
      r.solvedDate = new Date().toISOString();
      if (fixText) r.fix = fixText;
    }
    if (toLabel === 'reviewed') r.reviewedDate = new Date().toISOString();
    await writeFile(dest, JSON.stringify(r, null, 2), 'utf8');
  } catch { /* ignore */ }
  console.log(`${found.file} -> ${toLabel}`);
}

const [cmd, id, ...rest] = process.argv.slice(2);
switch (cmd) {
  case 'list':
    await summarize(OPEN, 'OPEN');
    await summarize(SOLVED, 'SOLVED');
    await summarize(REVIEWED, 'REVIEWED');
    break;
  case 'show': {
    const found = await findFile(id || '');
    if (!found) { console.error('not found'); process.exit(1); }
    const raw = await readFile(found.path, 'utf8');
    if (rest.includes('--raw')) { console.log(raw); break; }
    const { screenshot, game, client, ...r } = JSON.parse(raw);
    if (screenshot) r.screenshot = `(${Math.round(screenshot.length / 1024)} kB, see /bugs or --raw)`;
    const text = reportText({ ...r, game: game && { ...game, player: undefined }, client });
    if (text.length) console.log(`${text.join('\n')}\n`);
    console.log(JSON.stringify(r, null, 2));
    break;
  }
  case 'comment': {
    const found = await findFile(id || '');
    if (!found) { console.error(`report not found: ${id}`); process.exit(1); }
    const text = rest.join(' ').trim();
    if (!text) { console.error('usage: reports.mjs comment <id> <text...>'); process.exit(1); }
    const r = JSON.parse(await readFile(found.path, 'utf8'));
    r.comments = [...(r.comments || []), { date: new Date().toISOString(), text }].slice(-50);
    await writeFile(found.path, JSON.stringify(r, null, 2), 'utf8');
    console.log(`${found.file} <- comment (${r.comments.length} total)`);
    break;
  }
  case 'solve':
    await move(id || '', OPEN, SOLVED, 'solved', rest.join(' ').trim());
    break;
  case 'review':
    await move(id || '', SOLVED, REVIEWED, 'reviewed');
    break;
  case 'reopen':
    await move(id || '', SOLVED, OPEN, 'open');
    break;
  default:
    console.log('usage: reports.mjs <list|show <id> [--raw]|solve <id> [fix description...]|comment <id> <text...>|review <id>|reopen <id>>');
}
