// scripts/errors.mjs turns the places of the built page back into our source, as far as dist/ has them (#74).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('a place in the bundle is shown as a line of the source', () => {
  const dir = mkdtempSync(join(tmpdir(), 'zs-map-'));
  try {
    mkdirSync(join(dir, 'scripts')); mkdirSync(join(dir, 'dist/assets'), { recursive: true }); mkdirSync(join(dir, 'data'));
    cpSync(new URL('../scripts/errors.mjs', import.meta.url), join(dir, 'scripts/errors.mjs'));
    // line 1, column 1 of the bundle is line 5 of the source
    writeFileSync(join(dir, 'dist/assets/main-x1.js.map'), JSON.stringify({ version: 3, sources: ['../../client/main.js'], names: [], mappings: 'AAIA' }));
    writeFileSync(join(dir, 'data/errors.jsonl'), `${JSON.stringify({ date: 'd', page: 'story', kind: 'error', message: 'm', stack: 'Error: m\n    at f (https://x.de/zombiesim/assets/main-x1.js:1:7)\n    at g (https://x.de/assets/old-y2.js:1:7)' })}\n`);
    const env = { ...process.env }; delete env.LOG_DIR;
    const run = (...a) => spawnSync(process.execPath, [join(dir, 'scripts/errors.mjs'), ...a], { encoding: 'utf8', env }).stdout;
    const out = run('show', run('list').slice(0, 6));
    assert.match(out, /at f \(client\/main\.js:5\)/); assert.match(out, /old-y2\.js:1:7/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
