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

const RINGS = 200; // connections whose actions are kept, the latest ones

const recent = new Map(); // connection (or playerId without one) -> [{ts, action, detail, ip}]
let writeChain = Promise.resolve();
let dirReady = false;

async function ensureDir() {
  if (dirReady) return;
  await mkdir(DATA_DIR, { recursive: true });
  dirReady = true;
}

// Record an action. Non-blocking for the caller; disk writes are serialized.
export function logAction({ conn, playerId = 'unknown', ip = '', action, detail = null }) {
  const entry = { ts: new Date().toISOString(), playerId, ip, action, detail };
  // (by the connection: another body after a death has another id, and what led to it is wanted most)
  const key = conn || playerId, buf = recent.get(key) || [];
  buf.push(entry);
  if (buf.length > RING) buf.shift();
  recent.delete(key); recent.set(key, buf); // the one heard of last is at the end
  if (recent.size > RINGS) recent.delete(recent.keys().next().value);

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

// Recent actions of a connection (most recent last).
export function recentFor(key) {
  return (recent.get(key) || []).slice();
}
