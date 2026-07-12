// Authoritative game server: WebSocket connections + fixed-timestep simulation.
// In production it also serves the built client (dist/) over HTTP and accepts
// WebSocket upgrades on /ws, so a single container port sits behind Traefik.

import { WebSocketServer } from 'ws';
import { createServer } from 'http';
import { cpus } from 'os';
import { readFile, writeFile, mkdir, readdir } from 'fs/promises';
import { existsSync } from 'fs';
import { extname, join, normalize, dirname } from 'path';
import { fileURLToPath } from 'url';
import { NET, AUTOSAVE_INTERVAL, WORLD } from '../shared/constants.js';
import { C2S, S2C, encode, decode } from '../shared/protocol.js';
import { World } from './World.js';
import { makeHuman } from './Survivor.js';
import {
  claimBody,
  spawnFreshBody,
  rebindOnDeath,
  recruit,
  station,
  grantDebugLoadout,
  assignStructure,
  unassignStructure,
} from './Player.js';
import { DEBUG } from '../shared/constants.js';
import { loadSnapshot, saveSnapshot } from './persistence.js';
import { logAction, recentFor } from './log.js';
import { loadAccounts, claim, saveBelt, saveAccounts } from './accounts.js';

await loadAccounts();

// Compact, privacy-light summary of a client intent for the action log.
function actionDetail(msg) {
  switch (msg.t) {
    case C2S.SCAVENGE: return { buildingId: msg.buildingId, containerId: msg.containerId };
    case C2S.CRAFT: return { recipeId: msg.recipeId };
    case C2S.PLACE: return { recipeId: msg.recipeId, x: msg.x, z: msg.z };
    case C2S.EQUIP: return { slot: msg.slot };
    case C2S.GARRISON: return { structureId: msg.structureId, action: msg.action };
    case C2S.STATION: return { survivorId: msg.survivorId, buildingId: msg.buildingId };
    case C2S.RECRUIT: return { survivorId: msg.survivorId };
    default: return null;
  }
}

const snap = await loadSnapshot();
const world = new World(snap?.seed ?? (Date.now() % 100000) + WORLD.SEED_DEFAULT);
if (snap) {
  world.applySnapshot(snap);
  for (const s of world._restoreSurvivors || []) {
    makeHuman(world, {
      x: s.x, z: s.z, faction: true, hp: s.hp,
      stationedBuilding: s.stationedBuilding, belt: s.belt, name: s.name,
    });
  }
  console.log(`[server] loaded snapshot (seed ${world.seed})`);
} else {
  console.log(`[server] fresh world (seed ${world.seed})`);
}

if (DEBUG) {
  world.placeDebugStructures();
  world.spawnDebugSurvivors(3);
  console.log('[server] DEBUG: pre-placed buildables + survivors around the first spawn building');
}

// ---- HTTP server: static client (dist/) + health check ----
const __dirname = dirname(fileURLToPath(import.meta.url));
const DIST = join(__dirname, '../dist');
const SERVE_STATIC = existsSync(DIST);
const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.map': 'application/json',
};

const httpServer = createServer(async (req, res) => {
  const urlNoQuery = (req.url || '/').split('?')[0];
  if (urlNoQuery === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('ok');
    return;
  }
  // Bug reports: POST /report { report } -> one file per report under data/reports/open/
  if (req.method === 'POST' && urlNoQuery === '/report') {
    await handleBugReport(req, res);
    return;
  }
  // Bug tracker page data: all reports (open + solved), newest first
  if (req.method === 'GET' && urlNoQuery === '/reports') {
    await handleListReports(res);
    return;
  }
  if (!SERVE_STATIC) {
    res.writeHead(404);
    res.end('client not built (run `npm run build`)');
    return;
  }
  // strip query, prevent path traversal, default to index.html (SPA)
  let urlPath = decodeURIComponent(urlNoQuery);
  if (urlPath === '/') urlPath = '/index.html';
  // pretty URL for the standalone asset/debug viewer (Traefik already stripped
  // the /zombiesim prefix, so we see /debug here)
  if (urlPath === '/debug' || urlPath === '/debug/') urlPath = '/debug.html';
  if (urlPath === '/bugs' || urlPath === '/bugs/') urlPath = '/bugs.html';
  let filePath = normalize(join(DIST, urlPath));
  if (!filePath.startsWith(DIST)) filePath = join(DIST, 'index.html');
  if (!existsSync(filePath)) filePath = join(DIST, 'index.html');
  try {
    const data = await readFile(filePath);
    const ext = extname(filePath);
    // hashed assets are immutable; HTML must always revalidate so new deploys take effect
    const cache = ext === '.html'
      ? 'no-cache'
      : 'public, max-age=31536000, immutable';
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': cache,
    });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end('not found');
  }
});

// Each bug report is a file in the persisted volume under reports/open/. Marking
// solved moves the file to reports/solved/ (see scripts/reports.mjs).
const REPORTS_OPEN = join(__dirname, '../data/reports/open');
const REPORTS_SOLVED = join(__dirname, '../data/reports/solved');

async function readReportsDir(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const f of await readdir(dir)) {
    if (!f.endsWith('.json')) continue;
    try {
      const r = JSON.parse(await readFile(join(dir, f), 'utf8'));
      delete r.ip; // the /bugs page is public; never expose reporter IPs
      out.push(r);
    } catch { /* skip unreadable report */ }
  }
  return out;
}

async function handleListReports(res) {
  try {
    const all = [...(await readReportsDir(REPORTS_OPEN)), ...(await readReportsDir(REPORTS_SOLVED))];
    all.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' });
    res.end(JSON.stringify(all));
  } catch (e) {
    console.warn('[server] failed to list bug reports:', e.message);
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end('[]');
  }
}
async function handleBugReport(req, res) {
  let body = '';
  let tooBig = false;
  req.on('data', (chunk) => {
    body += chunk;
    if (body.length > 65536) { tooBig = true; req.destroy(); } // hard cap (incl. client log)
  });
  req.on('end', async () => {
    if (tooBig) { res.writeHead(413); res.end('{"ok":false}'); return; }
    let parsed = {};
    try { parsed = JSON.parse(body); } catch { /* ignore */ }
    const report = String(parsed.report || '').trim().slice(0, 4096);
    if (!report) { res.writeHead(400, { 'Content-Type': 'application/json' }); res.end('{"ok":false}'); return; }
    const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim()
      || req.socket.remoteAddress || 'unknown';
    const playerId = String(parsed.playerId || '').slice(0, 32) || 'unknown';
    const id = `${new Date().toISOString().replace(/[:.]/g, '-')}-${Math.random().toString(36).slice(2, 7)}`;
    const entry = {
      id,
      date: new Date().toISOString(),
      status: 'open',
      ip,
      playerId,
      report,
      clientLog: Array.isArray(parsed.clientLog) ? parsed.clientLog.slice(-60) : [],
      serverActions: recentFor(playerId),
      playerState: world.playerState(world.humans.get(playerId)),
    };
    try {
      await mkdir(REPORTS_OPEN, { recursive: true });
      await writeFile(join(REPORTS_OPEN, `${id}.json`), JSON.stringify(entry, null, 2), 'utf8');
      console.log(`[server] bug report ${id} from ${ip} (player ${playerId}): ${report.slice(0, 80)}`);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, id }));
    } catch (e) {
      console.warn('[server] failed to save bug report:', e.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end('{"ok":false}');
    }
  });
}

const wss = new WebSocketServer({ server: httpServer, path: '/ws' });
const PORT = process.env.PORT || NET.PORT;
httpServer.listen(PORT, () => {
  console.log(`[server] http+ws listening on :${PORT} (static: ${SERVE_STATIC})`);
});

let connSeq = 0;
const clients = new Map(); // connId -> { ws, humanId }

function send(ws, type, payload) {
  if (ws.readyState === 1) ws.send(encode(type, payload));
}
function broadcast(type, payload) {
  const msg = encode(type, payload);
  for (const { ws } of clients.values()) if (ws.readyState === 1) ws.send(msg);
}

function humanFor(connId) {
  const c = clients.get(connId);
  if (!c) return null;
  return world.humans.get(c.humanId) || null;
}

function sendWelcome(ws, connId, human) {
  send(ws, S2C.WELCOME, {
    id: human.id,
    seed: world.seed,
    layout: world.netLayout(),
    world: world.netWorld(),
    water: world.netWater(), // full water state once; afterwards deltas only
    global: world.globalInventory,
    belt: human.belt,
    playerInv: human.inventory || {},
  });
}

wss.on('connection', (ws, req) => {
  const connId = `conn${connSeq++}`;
  const ip = ((req?.headers['x-forwarded-for'] || '').split(',')[0].trim())
    || req?.socket?.remoteAddress || '';
  // account handshake: token + requested username from the WS query string
  const params = new URL(req.url, 'http://x').searchParams;
  const token = (params.get('token') || '').slice(0, 64);
  const { profile, error } = claim(token, params.get('name'));
  if (error) {
    send(ws, S2C.AUTH_ERROR, { reason: error });
    ws.close();
    return;
  }
  // spawn a body in the world and bind it to the account's persistent belt
  const body = DEBUG ? spawnFreshBody(world, connId) : claimBody(world, connId);
  body.belt = profile.belt; // shared reference -> belt changes persist
  body.inventory = profile.inventory; // private inventory, same persistence trick
  body.username = profile.username;
  clients.set(connId, { ws, humanId: body.id, ip, token });
  console.log(`[server] ${connId} joined as ${body.id} (${profile.username})`);
  logAction({ playerId: body.id, ip, action: 'join', detail: { username: profile.username } });
  sendWelcome(ws, connId, body);

  ws.on('message', (raw) => {
    const msg = decode(raw.toString());
    if (!msg) return;
    const h = humanFor(connId);
    if (!h) return;
    const c = clients.get(connId);
    const ip = c ? c.ip : '';
    try {
      switch (msg.t) {
        case C2S.INPUT: world.handleInput(h, msg); break;
        case C2S.ATTACK: world.handleAttack(h, msg); break;
        case C2S.SCAVENGE: world.handleScavenge(h, msg); break;
        case C2S.CRAFT: world.handleCraft(h, msg); break;
        case C2S.PLACE: world.handlePlace(h, msg); break;
        case C2S.PLACE_TORCH: world.handlePlaceTorch(h); break;
        case C2S.BELT_MOVE: world.handleBeltMove(h, msg); break;
        case C2S.EQUIP: world.handleEquip(h, msg); break;
        case C2S.PICKUP_ARROW: world.handlePickupArrow(h, msg); break;
        case C2S.DROP_ITEM: world.handleDropItem(h, msg); break;
        case C2S.PICKUP_ITEM: world.handlePickupItem(h, msg); break;
        case C2S.STARTER_GEAR:
          grantDebugLoadout(world, h);
          world.pushBeltUpdate(h);
          saveBelt(c?.token, h.belt, h.inventory);
          break;
        case C2S.RECRUIT: recruit(world, h, msg.survivorId); break;
        case C2S.STATION: station(world, h, msg.survivorId, msg.buildingId); break;
        case C2S.GARRISON:
          if (msg.action === 'remove') unassignStructure(world, msg.structureId);
          else assignStructure(world, h, msg.structureId);
          break;
        default: break;
      }
    } catch (err) {
      console.error('[server] handler error:', err);
      logAction({ playerId: h.id, ip, action: 'error', detail: { msg: msg.t, error: String(err && err.message), stack: err && err.stack } });
    }
    // log every intent (after handling so results/state are current) except INPUT
    if (msg.t !== C2S.INPUT) {
      logAction({
        playerId: h.id, ip, action: msg.t,
        detail: { ...actionDetail(msg), aim: msg.t === C2S.ATTACK ? { origin: msg.origin, dir: msg.dir } : undefined, state: world.playerState(h) },
      });
    }
  });

  ws.on('close', () => {
    const c = clients.get(connId);
    if (c) {
      const h = world.humans.get(c.humanId);
      if (h) {
        saveBelt(c.token, h.belt, h.inventory); // persist the account belt + private inventory
        // body becomes an unclaimed faction survivor others can take over
        h.controller = null;
        h.stationedBuilding = h.stationedBuilding || h.homeBuilding || null;
      }
    }
    clients.delete(connId);
    console.log(`[server] ${connId} left`);
  });
});

// ---- fixed timestep simulation ----
const dt = 1 / NET.TICK_HZ;
let lastInv = JSON.stringify(world.globalInventory);
let tickMsAvg = 0, stateBytes = 0; // perf: EMA sim cost + last STATE payload size

setInterval(() => {
  const tickStart = performance.now();
  world.tick(dt);
  tickMsAvg += (performance.now() - tickStart - tickMsAvg) * 0.1;

  // handle deaths -> rebind connections whose body died
  if (world.deadHumans && world.deadHumans.length) {
    for (const dead of world.deadHumans) {
      const connId = dead.controller;
      if (connId && clients.has(connId)) {
        const c0 = clients.get(connId);
        const { ws, ip, token } = c0;
        send(ws, S2C.DEATH, {});
        const newBody = rebindOnDeath(world, connId, dead);
        newBody.belt = dead.belt; // keep the account's persistent belt across death
        newBody.inventory = dead.inventory; // private inventory survives death too
        newBody.username = dead.username;
        clients.set(connId, { ws, humanId: newBody.id, ip, token });
        send(ws, S2C.RESPAWN, { id: newBody.id });
        sendWelcome(ws, connId, newBody);
        console.log(`[server] ${connId} died -> respawned as ${newBody.id}`);
      } else {
        // AI survivor died: just remove it
        world.humans.delete(dead.id);
      }
    }
    world.dirty = true;
  }

  // broadcast dynamic state every tick, then clear the per-broadcast event queue
  const stateMsg = encode(S2C.STATE, world.netState());
  stateBytes = stateMsg.length;
  for (const { ws } of clients.values()) if (ws.readyState === 1) ws.send(stateMsg);
  world.events.length = 0;

  // water deltas (fill 0 = removed); the full state only rides on WELCOME
  if (world.waterChanges.size) {
    broadcast(S2C.WATER, { changes: [...world.waterChanges] });
    world.waterChanges.clear();
  }

  // broadcast structural changes + global inventory when changed
  const invStr = JSON.stringify(world.globalInventory);
  if (invStr !== lastInv) {
    lastInv = invStr;
    broadcast(S2C.INVENTORY, { global: world.globalInventory });
  }
  if (world.dirty) {
    broadcast(S2C.WORLD, world.netWorld());
    world.dirty = false;
  }

  // targeted belt updates to the owning connection
  if (world._beltDirty && world._beltDirty.size) {
    for (const humanId of world._beltDirty) {
      const h = world.humans.get(humanId);
      if (!h || !h.controller) continue;
      const c = clients.get(h.controller);
      if (c) send(c.ws, S2C.INVENTORY, { belt: h.belt, player: h.inventory || {} });
    }
    world._beltDirty.clear();
  }
}, dt * 1000);

// ---- autosave ----
setInterval(() => {
  saveSnapshot(world);
  // persist each connected player's belt to their account
  for (const c of clients.values()) {
    const h = world.humans.get(c.humanId);
    if (h && c.token) saveBelt(c.token, h.belt, h.inventory);
  }
}, AUTOSAVE_INTERVAL);

// ---- server/container CPU + memory broadcast (~1 Hz) ----
// process.cpuUsage delta over wall time gives docker-stats-style CPU% (can exceed
// 100% across cores). The container runs only this Node process, so this is the
// container's CPU utilization.
let lastCpu = process.cpuUsage();
let lastHr = process.hrtime.bigint();
const cores = cpus().length;
setInterval(() => {
  const diff = process.cpuUsage(lastCpu); // micros of user+system since last sample
  lastCpu = process.cpuUsage();
  const now = process.hrtime.bigint();
  const elapsedMicros = Number(now - lastHr) / 1000;
  lastHr = now;
  const cpu = elapsedMicros > 0 ? ((diff.user + diff.system) / elapsedMicros) * 100 : 0;
  const mem = process.memoryUsage().rss / 1048576;
  broadcast(S2C.SERVERSTATS, {
    cpu: +cpu.toFixed(1), mem: Math.round(mem), cores,
    tickMs: +tickMsAvg.toFixed(2), stateBytes,
  });
}, 1000);

process.on('SIGINT', async () => {
  console.log('\n[server] saving + shutting down...');
  for (const c of clients.values()) {
    const h = world.humans.get(c.humanId);
    if (h && c.token) saveBelt(c.token, h.belt, h.inventory);
  }
  saveAccounts();
  await saveSnapshot(world);
  process.exit(0);
});
