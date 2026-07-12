#!/usr/bin/env node
// Manage file-based bug reports living in the persisted data/ volume.
//   node scripts/reports.mjs list                 # list open + solved
//   node scripts/reports.mjs show <id>            # print a report's JSON
//   node scripts/reports.mjs solve <id> [fix...]  # move open/<id>.json -> solved/<id>.json,
//                                                 # recording how the bug was fixed (shown on /bugs)
//   node scripts/reports.mjs reopen <id>          # move solved/<id>.json -> open/<id>.json

import { readdir, readFile, writeFile, rename, mkdir } from 'fs/promises';
import { existsSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '../data/reports');
const OPEN = join(ROOT, 'open');
const SOLVED = join(ROOT, 'solved');

async function listDir(dir) {
  if (!existsSync(dir)) return [];
  return (await readdir(dir)).filter((f) => f.endsWith('.json')).sort();
}

async function findFile(id) {
  const file = id.endsWith('.json') ? id : `${id}.json`;
  if (existsSync(join(OPEN, file))) return { path: join(OPEN, file), where: 'open', file };
  if (existsSync(join(SOLVED, file))) return { path: join(SOLVED, file), where: 'solved', file };
  // allow partial id match
  for (const dir of [OPEN, SOLVED]) {
    for (const f of await listDir(dir)) {
      if (f.includes(id)) return { path: join(dir, f), where: dir === OPEN ? 'open' : 'solved', file: f };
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
      console.log(`- ${r.id}  [${r.playerId}]  ${r.report.slice(0, 70).replace(/\n/g, ' ')}`);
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
    await writeFile(dest, JSON.stringify(r, null, 2), 'utf8');
  } catch { /* ignore */ }
  console.log(`${found.file} -> ${toLabel}`);
}

const [cmd, id, ...rest] = process.argv.slice(2);
switch (cmd) {
  case 'list':
    await summarize(OPEN, 'OPEN');
    await summarize(SOLVED, 'SOLVED');
    break;
  case 'show': {
    const found = await findFile(id || '');
    if (!found) { console.error('not found'); process.exit(1); }
    console.log(await readFile(found.path, 'utf8'));
    break;
  }
  case 'solve':
    await move(id || '', OPEN, SOLVED, 'solved', rest.join(' ').trim());
    break;
  case 'reopen':
    await move(id || '', SOLVED, OPEN, 'open');
    break;
  default:
    console.log('usage: reports.mjs <list|show <id>|solve <id> [fix description...]|reopen <id>>');
}
