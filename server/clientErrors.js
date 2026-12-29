// Errors of the browsers (#74), sent by client/public/errors.js: a line of JSON each in data/errors.jsonl, read
// with scripts/errors.mjs. They are no bug reports and no page shows them. Anybody can send some, so each
// connection gets a few per WINDOW, everything is cut to size, and the file starts anew when it is full.

import { appendFile, mkdir, rename, stat } from 'fs/promises';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { words } from './situation.js';

const DATA = process.env.LOG_DIR || join(dirname(fileURLToPath(import.meta.url)), '../data');
export const LIMIT = { EACH: 20, WINDOW: 10 * 60e3, BYTES: 1024 * 1024 }; // per address and window (ms); the file, of which one older one is kept

// The address of a game carries the login.
const clean = (v, n) => words(v, 40000).replace(/([?&]token=)[^&\s'"]*/g, '$1...').slice(0, n);

export class ErrorLog {
  constructor({ dir = DATA, commit, maxBytes = LIMIT.BYTES, now = Date.now } = {}) {
    Object.assign(this, { dir, commit, maxBytes, now, file: join(dir, 'errors.jsonl'), counts: new Map(), since: now(), writing: Promise.resolve() });
  }

  // True once it is written; false for rubbish and for whoever has sent enough.
  add(e, ip, agent = '') {
    if (!e || typeof e !== 'object' || !words(e.message, 1)) return Promise.resolve(false);
    if (this.now() - this.since > LIMIT.WINDOW) { this.counts.clear(); this.since = this.now(); }
    const n = this.counts.get(ip) || 0;
    if (n >= LIMIT.EACH) return Promise.resolve(false);
    this.counts.set(ip, n + 1);
    const row = {
      date: new Date().toISOString(), commit: this.commit, page: clean(e.page, 40), kind: clean(e.kind, 20) || 'error', message: clean(e.message, 1000), stack: clean(e.stack, 6000),
      ...(e.source ? { source: clean(e.source, 300) } : {}), ...(Number.isFinite(e.line) ? { line: e.line } : {}), ...(Number.isFinite(e.col) ? { col: e.col } : {}),
      ...(agent ? { agent: clean(agent, 200) } : {}),
    };
    const job = this.writing.then(() => this._write(JSON.stringify(row) + '\n'));
    this.writing = job;
    return job;
  }

  async _write(line) {
    try {
      await mkdir(this.dir, { recursive: true });
      const size = await stat(this.file).then((s) => s.size, () => 0);
      if (size && size + line.length > this.maxBytes) await rename(this.file, `${this.file}.1`);
      await appendFile(this.file, line, 'utf8');
      return true;
    } catch (err) {
      console.warn('[errors] write failed:', err.message);
      return false;
    }
  }
}
