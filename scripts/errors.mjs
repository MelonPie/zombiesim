#!/usr/bin/env node
// Errors the browsers of the players sent by themselves (server/clientErrors.js, data/errors.jsonl).
//   node scripts/errors.mjs list        # each error once, with how often and when last, the latest first
//   node scripts/errors.mjs show <id>   # its stack, with the places in the source as far as dist/ still has them
//   node scripts/errors.mjs clear       # forget them all
// After a later deploy the places are gone from dist/: check out the commit shown, build it, and run `show` there
// with LOG_DIR pointing at a copy of the file.

import { createHash } from 'crypto';
import { existsSync, readFileSync, rmSync } from 'fs';
import { SourceMap } from 'module';
import { basename, dirname, join } from 'path';
import { fileURLToPath } from 'url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FILE = join(process.env.LOG_DIR || join(ROOT, 'data'), 'errors.jsonl');

function read() {
  const groups = new Map();
  for (const f of [`${FILE}.1`, FILE]) {
    if (!existsSync(f)) continue;
    for (const line of readFileSync(f, 'utf8').split('\n')) {
      let e;
      try { e = JSON.parse(line); } catch { continue; } // the last line of a killed server
      const key = [e.page, e.kind, e.message.replace(/\d+/g, '#'), (e.stack || '').split('\n    at ')[1] || `${e.source}:${e.line}`].join('|');
      const id = createHash('sha256').update(key).digest('hex').slice(0, 6);
      const g = groups.get(id) || { id, n: 0, first: e.date };
      groups.set(id, Object.assign(g, { n: g.n + 1, last: e.date, e }));
    }
  }
  return [...groups.values()].sort((a, b) => b.last.localeCompare(a.last));
}

// file.js:3:120 of the built page -> the line in the source
const maps = new Map();
function inSource(text) {
  return text.replace(/(?:https?:\/\/[^\s()]*\/)?([\w.-]+\.js)(?:\?[^:\s)]*)?:(\d+):(\d+)/g, (all, file, line, col) => {
    const path = join(ROOT, 'dist/assets', `${basename(file)}.map`);
    if (!maps.has(path)) maps.set(path, existsSync(path) ? new SourceMap(JSON.parse(readFileSync(path, 'utf8'))) : null);
    const at = maps.get(path)?.findEntry(line - 1, col - 1);
    return at?.originalSource ? `${at.originalSource.replace(/^(\.\.\/)+/, '')}:${at.originalLine + 1}` : all;
  });
}

const [cmd, id] = process.argv.slice(2);
if (cmd === 'list') {
  const all = read();
  if (!all.length) console.log('no errors');
  for (const g of all) console.log(`${g.id}  ${g.n}x  ${g.last}  /${g.e.page}  ${g.e.kind}: ${g.e.message.replace(/\s+/g, ' ').slice(0, 120)}`);
} else if (cmd === 'show') {
  const g = read().find((o) => id && o.id.startsWith(id));
  if (!g) { console.error('not found'); process.exit(1); }
  const { e } = g;
  console.log(`${g.n}x between ${g.first} and ${g.last}, page ${e.page}, ${e.kind}, commit ${e.commit || 'unknown'}\n${e.agent || ''}\n\n${e.message}\n`);
  if (e.source) console.log(`at ${inSource(`${e.source}:${e.line}:${e.col}`)}\n`);
  console.log(inSource(e.stack || '(no stack)'));
} else if (cmd === 'clear') {
  for (const f of [FILE, `${FILE}.1`]) rmSync(f, { force: true });
  console.log('cleared');
} else console.log('usage: errors.mjs <list|show <id>|clear>');
