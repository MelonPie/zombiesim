// Persistent action logging: an in-memory per-player ring buffer (for enriching
// bug reports) plus an append-only data/actions.log on disk (with rotation).

import { appendFile, stat, rename, mkdir } from 'fs/promises';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.LOG_DIR || join(__dirname, '../data');
const LOG_PATH = join(DATA_DIR, 'actions.log');
const MAX_BYTES = 5 * 1024 * 1024; // rotate past 5 MB
const RING = 40; // recent actions kept per player in memory

const recent = new Map(); // playerId -> [{ts, action, detail, ip}]
let writeChain = Promise.resolve();
let dirReady = false;

async function ensureDir() {
  if (dirReady) return;
  await mkdir(DATA_DIR, { recursive: true });
  dirReady = true;
}

// Record an action. Non-blocking for the caller; disk writes are serialized.
export function logAction({ playerId = 'unknown', ip = '', action, detail = null }) {
  const entry = { ts: new Date().toISOString(), playerId, ip, action, detail };
  const buf = recent.get(playerId) || [];
  buf.push(entry);
  if (buf.length > RING) buf.shift();
  recent.set(playerId, buf);

  writeChain = writeChain.then(async () => {
    try {
      await ensureDir();
      try {
        const s = await stat(LOG_PATH);
        if (s.size > MAX_BYTES) await rename(LOG_PATH, LOG_PATH + '.1');
      } catch { /* no file yet */ }
      await appendFile(LOG_PATH, JSON.stringify(entry) + '\n', 'utf8');
    } catch (e) {
      // logging must never crash the game loop
      console.warn('[log] write failed:', e.message);
    }
  });
}

// Recent actions for a player (most recent last).
export function recentFor(playerId) {
  return (recent.get(playerId) || []).slice();
}
