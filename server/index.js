// Authoritative game server: WebSocket connections + fixed-timestep simulation.
// In production it also serves the built client (dist/) over HTTP and accepts
// WebSocket upgrades on /ws, so a single container port sits behind Traefik.

import { WebSocketServer } from 'ws';
import { createServer } from 'http';
import { cpus } from 'os';
import { readFile, writeFile, mkdir, readdir, rename, stat } from 'fs/promises';
import { existsSync } from 'fs';
import { basename, extname, join, normalize, resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { NET, AUTOSAVE_INTERVAL, WORLD, ANIMAL } from '../shared/constants.js';
import { C2S, S2C, encode, decode } from '../shared/protocol.js';
import { renameBase } from './bases.js';
import { viewOf } from './stash.js';
import { World } from './World.js';
import { makeHuman } from './Survivor.js';
import { generateHordeWorld, generatePathDebugWorld, generateStoryWorld, PATHDEBUG_SCENARIOS, FLOOR_SCENARIOS } from '../shared/worldgen.js';
import { WaveController } from './waves.js';
import { PathDebugController } from './pathdebug.js';
import {
  joinWorld,
  leaveBody,
  spawnHordeBody,
  rebindOnDeath,
  recruit,
  station,
  assignStructure,
  unassignStructure,
} from './Player.js';
import { modeOf } from './modes.js';
import { arrive, enter, waits, ARRIVING_MODES } from './arriving.js';
import { loadSnapshot, saveSnapshot, storeSnapshot } from './persistence.js';
import { restoreSurvivors } from './stationed.js';
import { startOver, busy, survivalWorld, furnishDebug, newSeed } from './startOver.js';
import { logAction } from './log.js';
import { Situations, situationOf, placeOf, actionDetail, clientFacts, words } from './situation.js';
import { ErrorLog } from './clientErrors.js';
import { COMMIT } from './version.js';
import { loadAccounts, claim, answerProfile, saveBelt, saveAccounts } from './accounts.js';
import { pageOf } from './pages.js';
import { rightPassword, loginCookie, loggedIn, lockedPage, lockedRequest, lockedMode } from './debugLock.js';
import { pick, readChoice, validChoice, writeChoice } from './music.js';
import { readHidden, writeHidden, validHidden, shownModes } from './gameSettings.js';
import { rangeOf } from './range.js';
import { readConfig, writeConfig, validateConfig, listModels, applyMoveSpeeds } from './assetConfig.js';
import {
  readConfig as readLlmConfig,
  writeConfig as writeLlmConfig,
  validateConfig as validateLlmConfig,
  publicConfig as llmPublicConfig,
  mergeConfig as mergeLlmConfig,
} from './llmConfig.js';
import { chat, callLog, listModels as listOllamaModels } from './llm.js';
import { HordeBrain } from './HordeBrain.js';
import { StoryRunner } from './story/StoryRunner.js';
import * as storySaves from './story/saves.js';
import { STORIES, storyById } from '../shared/stories/index.js';
import { SurvivorSceneController } from './survivordebug.js';
import { SCENES, SCENE_IDS } from './survivorScenes.js';
import { BattleController } from './battle.js';
import { SimManager } from './longsim/manager.js';
import { installedDefs } from '../shared/inventions.js';
import { readLog } from './longsim/store.js';
import { generateSurvivorWorld, generateBattleWorld } from '../shared/worldgen.js';
import { handleChat, handleCheat, chatHello, cheatState, buildsFree } from './chat.js';
import { clanAction } from './clans.js';
import { inheritGear } from './survivorGear.js';
import { squaresOf } from './squares.js';
import {
  buildRecon, leaderPrompt, LEADER_SYSTEM, LEADER_PERSONAS, parseLeader,
  zombiePrompt, ZOMBIE_SYSTEM, parseVote, FALLBACK_PLANS, SAMPLE_RECON,
} from './hordePlans.js';
import { leaderName, zombieName } from '../shared/zombieNames.js';
import { HORDE_LLM } from '../shared/constants.js';

await loadAccounts();
// /debug-configured movement speeds (m/s) go straight into the simulation
// constants — apply before the worlds boot and again on every config save
applyMoveSpeeds((await readConfig()).moveSpeeds);

let snap;
try { snap = await loadSnapshot(); } catch (e) { console.error(`[server] not started, the saved world is at risk: ${e.message}`); process.exit(1); }
// Only until the port opens: afterwards it is `survivalRoom.world`, which can be started over.
const world = survivalWorld(snap?.seed ?? newSeed());
if (snap) {
  world.applySnapshot(snap);
  restoreSurvivors(world);
  console.log(`[server] loaded snapshot (seed ${world.seed})`);
} else {
  console.log(`[server] fresh world (seed ${world.seed})`);
}

// before the port opens: whoever connects finds the run already going on
const longsim = new SimManager({ readCfg: () => readLlmConfig() });
await longsim.boot();

furnishDebug(world);

// ---- HTTP server: static client (dist/) + health check ----
const __dirname = dirname(fileURLToPath(import.meta.url));
const DIST = resolve(process.env.DIST_DIR || join(__dirname, '../dist'));
const SERVE_STATIC = existsSync(DIST);
const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg', // the recorded voices: Safari refuses audio of an unknown type
  '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.map': 'application/json',
};

const httpServer = createServer(async (req, res) => {
  const urlNoQuery = (req.url || '/').split('?')[0];
  if (urlNoQuery === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('ok');
    return;
  }
  // The password of the debug pages, and what they alone may ask for (debugLock.js)
  if (lockedRequest(req.method, urlNoQuery) && !loggedIn(req.headers)) {
    res.writeHead(401, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ ok: false, error: 'locked' }));
    return;
  }
  if (urlNoQuery === '/debug-login') {
    await handleDebugLogin(req, res);
    return;
  }
  // Bug reports: POST /report { report } -> one file per report under data/reports/open/
  if (req.method === 'POST' && urlNoQuery === '/report') {
    await handleBugReport(req, res);
    return;
  }
  // The bug button was pressed: what the game is doing now is kept until the report comes (situation.js)
  if (req.method === 'POST' && urlNoQuery === '/report/moment') {
    const m = await readJsonBody(req);
    res.writeHead(m ? 200 : 400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(m ? { moment: situations.take(reporter(m)) } : { ok: false }));
    return;
  }
  // Something went wrong in a browser (client/public/errors.js)
  if (req.method === 'POST' && urlNoQuery === '/client-error') {
    const kept = await clientErrors.add(await readJsonBody(req, 32768), ipOf(req), req.headers['user-agent']);
    res.writeHead(kept ? 200 : 400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: kept }));
    return;
  }
  // Bug tracker page data: all reports (open + solved + reviewed), newest first
  if (req.method === 'GET' && urlNoQuery === '/reports') {
    await handleListReports(res);
    return;
  }
  // Mark a solved report as reviewed (the /bugs page's "Mark as reviewed" button)
  if (req.method === 'POST' && urlNoQuery === '/reports/review') {
    await handleReviewReport(req, res);
    return;
  }
  // Append a follow-up comment to a report (extra context for the fix)
  if (req.method === 'POST' && urlNoQuery === '/reports/comment') {
    await handleCommentReport(req, res);
    return;
  }
  // Asset overrides (edited from the /debug viewer, applied by the game on reload)
  if (urlNoQuery === '/asset-config' || urlNoQuery === '/asset-config/models') {
    await handleAssetConfig(req, res, urlNoQuery);
    return;
  }
  // Music of the main menu (chosen on /settings)
  if (urlNoQuery === '/music-config') {
    await handleMusicConfig(req, res);
    return;
  }
  // Which modes the main menu shows (chosen on /settings)
  if (urlNoQuery === '/game-settings') {
    await handleGameSettings(req, res);
    return;
  }
  // Ollama connection + models for the organized horde (edited from /llm)
  if (urlNoQuery.startsWith('/llm-config')) {
    await handleLlmConfig(req, res, urlNoQuery);
    return;
  }
  // Story mode, before anybody is connected: what this account can go on with. The token comes
  // in the body, never in the address, where it would end up in logs.
  if (req.method === 'POST' && urlNoQuery === '/story-data') {
    let body = '';
    req.on('data', (chunk) => { body += chunk; if (body.length > 1000) req.destroy(); });
    req.on('end', async () => {
      let token = '';
      try { token = String(JSON.parse(body).token || '').slice(0, 64); } catch { /* no save, then */ }
      const out = {};
      if (token) for (const s of STORIES) {
        const save = await storySaves.load(storySaves.ownerOf(token), s.id);
        if (save) out[s.id] = { ch: save.ch, endings: save.endings || [], ended: !!save.ended };
      }
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(out));
    });
    return;
  }
  // The main menu: makes the profile, or says whose it is, and which modes to show. The token comes in the body here too.
  if (req.method === 'POST' && urlNoQuery === '/profile') {
    let body = '';
    req.on('data', (chunk) => { body += chunk; if (body.length > 1000) req.destroy(); });
    req.on('end', async () => {
      const modes = shownModes(await readHidden());
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ...answerProfile(body), modes }));
    });
    return;
  }
  // The long time simulation: its state and the full log of a run, as JSON
  if (req.method === 'GET' && urlNoQuery.startsWith('/longsim-data/')) {
    const q = new URL(req.url, 'http://x').searchParams;
    const data = urlNoQuery === '/longsim-data/log'
      ? await readLog(q.get('run') || longsim.sim?.id || '', Math.min(20000, +q.get('n') || 2000))
      : { ...longsim.live(), ...longsim.slow() };
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' });
    res.end(JSON.stringify(data));
    return;
  }
  if (!SERVE_STATIC) {
    res.writeHead(404);
    res.end('client not built (run `npm run build`)');
    return;
  }
  // strip query, prevent path traversal; an unknown address leads to the main menu (index.html)
  let asked = '/';
  try { asked = decodeURIComponent(urlNoQuery); } catch { /* a broken address is an unknown one */ }
  const urlPath = pageOf(asked);
  let filePath = normalize(join(DIST, urlPath));
  if (!filePath.startsWith(DIST)) filePath = join(DIST, 'index.html');
  if (!existsSync(filePath)) filePath = join(DIST, 'index.html');
  // by the file and not by the address, which has many spellings; before the ETag, or a browser that has the page keeps it
  if (lockedPage(basename(filePath)) && !loggedIn(req.headers)) {
    try {
      const data = await readFile(join(DIST, 'login.html'));
      res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' });
      res.end(data);
    } catch {
      res.writeHead(404);
      res.end('not found');
    }
    return;
  }
  try {
    const ext = extname(filePath);
    // `immutable` is only safe for names that change when the bytes change:
    // vite's build output in /assets/ is content-hashed, everything in public/
    // is not. models/*.glb kept their names across an import, so a year-long
    // immutable cache pinned every returning player to the old file — a
    // re-imported character silently kept its old clips. Those revalidate
    // instead, and an mtime+size ETag turns the usual case into a 304.
    const hashed = urlPath.startsWith('/assets/');
    const info = await stat(filePath);
    const etag = `W/"${info.size.toString(36)}-${Math.round(info.mtimeMs).toString(36)}"`;
    if (!hashed && req.headers['if-none-match'] === etag) {
      res.writeHead(304, { ETag: etag, 'Cache-Control': 'no-cache' });
      res.end();
      return;
    }
    const data = await readFile(filePath);
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
      ETag: etag,
    };
    if (ext === '.mp3') { // in parts too: without that browsers cannot seek in a track
      headers['Accept-Ranges'] = 'bytes';
      const same = !req.headers['if-range'] || req.headers['if-range'] === etag;
      const part = same ? rangeOf(req.headers.range, data.length) : null;
      if (part === 'bad') {
        res.writeHead(416, { 'Content-Range': `bytes */${data.length}` });
        res.end();
        return;
      }
      if (part) {
        res.writeHead(206, { ...headers, 'Content-Range': `bytes ${part.start}-${part.end}/${data.length}` });
        res.end(data.subarray(part.start, part.end + 1));
        return;
      }
    }
    res.writeHead(200, headers);
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end('not found');
  }
});

// Each bug report is a file in the persisted volume under reports/open/. Marking
// solved moves the file to reports/solved/ (see scripts/reports.mjs); once the
// reporter confirms the fix on /bugs, it moves on to reports/reviewed/.
const REPORTS = process.env.REPORTS_DIR || join(__dirname, '../data/reports');
const REPORTS_OPEN = join(REPORTS, 'open');
const REPORTS_SOLVED = join(REPORTS, 'solved');
const REPORTS_REVIEWED = join(REPORTS, 'reviewed');

const clientErrors = new ErrorLog({ commit: COMMIT });
const situations = new Situations({ look: (who) => situationOf({ ...placeOf(rooms, who), conn: who.conn, commit: COMMIT, tickMs: tickMsAvg }) });
const ipOf = (req) => (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || 'unknown';
// Who reports, and from which page (survival / horde / story / debug / pathdebug / bugs ...)
const reporter = (m) => ({ conn: words(m.conn, 32), playerId: words(m.playerId, 32) || 'unknown', page: words(m.page, 64) || 'unknown' });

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
    const all = [
      ...(await readReportsDir(REPORTS_OPEN)),
      ...(await readReportsDir(REPORTS_SOLVED)),
      ...(await readReportsDir(REPORTS_REVIEWED)),
    ];
    all.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' });
    res.end(JSON.stringify(all));
  } catch (e) {
    console.warn('[server] failed to list bug reports:', e.message);
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end('[]');
  }
}

// Collect a small JSON request body; resolves to null if it was too big or unparseable.
function readJsonBody(req, limit = 8192) {
  return new Promise((resolve) => {
    let body = '';
    let tooBig = false;
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > limit) { tooBig = true; req.destroy(); }
    });
    req.on('end', () => {
      if (tooBig) { resolve(null); return; }
      try { resolve(JSON.parse(body)); } catch { resolve(null); }
    });
    req.on('error', () => resolve(null));
  });
}

// ids are timestamp+random slugs; the charset check doubles as path-traversal protection
const validReportId = (id) => /^[\w-]{1,80}$/.test(id);

// GET /debug-login → { in }; POST { password } → the cookie, or 403
async function handleDebugLogin(req, res) {
  const json = (code, obj, headers = {}) => {
    res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers });
    res.end(JSON.stringify(obj));
  };
  if (req.method === 'GET') { json(200, { in: loggedIn(req.headers) }); return; }
  if (req.method !== 'POST') { json(405, { ok: false }); return; }
  if (!rightPassword((await readJsonBody(req, 1000))?.password)) { json(403, { ok: false }); return; }
  json(200, { ok: true }, { 'Set-Cookie': loginCookie({ prefix: req.headers['x-forwarded-prefix'], https: req.headers['x-forwarded-proto'] === 'https' }) });
}

// GET /music-config?last=<id> → { choice, play }, play being the track for this visit or null;
// POST { choice } → for everybody
async function handleMusicConfig(req, res) {
  const json = (code, obj) => {
    res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(obj));
  };
  if (req.method === 'GET') {
    const choice = await readChoice();
    json(200, { choice, play: pick(choice, new URL(req.url, 'http://x').searchParams.get('last')) });
    return;
  }
  if (req.method !== 'POST') { json(405, { ok: false }); return; }
  const choice = (await readJsonBody(req, 1000))?.choice;
  if (!validChoice(choice)) { json(400, { ok: false, error: 'unknown track' }); return; }
  try {
    await writeChoice(choice);
    json(200, { ok: true });
  } catch (e) {
    console.warn('[server] failed to save the menu music:', e.message);
    json(500, { ok: false });
  }
}

// GET /game-settings → { hidden }; POST { hidden } → for everybody
async function handleGameSettings(req, res) {
  const json = (code, obj) => {
    res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(obj));
  };
  if (req.method === 'GET') { json(200, { hidden: await readHidden() }); return; }
  if (req.method !== 'POST') { json(405, { ok: false }); return; }
  const hidden = (await readJsonBody(req, 1000))?.hidden;
  if (!validHidden(hidden)) { json(400, { ok: false, error: 'unknown mode' }); return; }
  try {
    await writeHidden(hidden);
    json(200, { ok: true });
  } catch (e) {
    console.warn('[server] failed to save the game settings:', e.message);
    json(500, { ok: false });
  }
}

// POST /reports/review { id } — only solved reports can be marked reviewed.
async function handleReviewReport(req, res) {
  const json = (code, obj) => {
    res.writeHead(code, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(obj));
  };
  const parsed = await readJsonBody(req);
  if (!parsed) { json(400, { ok: false }); return; }
  const id = words(parsed.id, 100);
  if (!validReportId(id)) { json(400, { ok: false, error: 'invalid id' }); return; }
  const src = join(REPORTS_SOLVED, `${id}.json`);
  if (!existsSync(src)) { json(404, { ok: false, error: 'not a solved report' }); return; }
  try {
    await mkdir(REPORTS_REVIEWED, { recursive: true });
    const dest = join(REPORTS_REVIEWED, `${id}.json`);
    await rename(src, dest);
    const r = JSON.parse(await readFile(dest, 'utf8'));
    r.status = 'reviewed';
    r.reviewedDate = new Date().toISOString();
    await writeFile(dest, JSON.stringify(r, null, 2), 'utf8');
    console.log(`[server] bug report ${id} marked reviewed`);
    json(200, { ok: true });
  } catch (e) {
    console.warn('[server] failed to review bug report:', e.message);
    json(500, { ok: false });
  }
}

// POST /reports/comment { id, text } — append a follow-up note to a report in any
// state. Comments are extra instructions for whoever (Claude) picks the report up,
// so they are kept in the report file and printed by `scripts/reports.mjs show`.
async function handleCommentReport(req, res) {
  const json = (code, obj) => {
    res.writeHead(code, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(obj));
  };
  const parsed = await readJsonBody(req);
  if (!parsed) { json(400, { ok: false }); return; }
  const id = words(parsed.id, 100);
  if (!validReportId(id)) { json(400, { ok: false, error: 'invalid id' }); return; }
  const text = words(parsed.text, 20000).trim().slice(0, 4096);
  if (!text) { json(400, { ok: false, error: 'empty comment' }); return; }
  const path = [REPORTS_OPEN, REPORTS_SOLVED, REPORTS_REVIEWED]
    .map((dir) => join(dir, `${id}.json`)).find((p) => existsSync(p));
  if (!path) { json(404, { ok: false, error: 'no such report' }); return; }
  try {
    const r = JSON.parse(await readFile(path, 'utf8'));
    const comment = { date: new Date().toISOString(), text };
    r.comments = [...(Array.isArray(r.comments) ? r.comments : []), comment].slice(-50);
    await writeFile(path, JSON.stringify(r, null, 2), 'utf8');
    console.log(`[server] bug report ${id} commented: ${text.slice(0, 80)}`);
    json(200, { ok: true, comment });
  } catch (e) {
    console.warn('[server] failed to comment on bug report:', e.message);
    json(500, { ok: false });
  }
}

// GET /asset-config → current overrides; POST /asset-config → replace them;
// GET /asset-config/models → available GLB names for the debug object list.
async function handleAssetConfig(req, res, path) {
  const json = (code, obj) => {
    res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' });
    res.end(JSON.stringify(obj));
  };
  if (req.method === 'GET' && path === '/asset-config/models') {
    json(200, await listModels());
    return;
  }
  if (req.method === 'GET') {
    json(200, await readConfig());
    return;
  }
  if (req.method !== 'POST') { json(405, { ok: false }); return; }
  let body = '';
  let tooBig = false;
  req.on('data', (chunk) => {
    body += chunk;
    if (body.length > 65536) { tooBig = true; req.destroy(); }
  });
  req.on('end', async () => {
    if (tooBig) { json(413, { ok: false }); return; }
    let cfg;
    try { cfg = JSON.parse(body); } catch { json(400, { ok: false, error: 'invalid JSON' }); return; }
    const err = validateConfig(cfg);
    if (err) { json(400, { ok: false, error: err }); return; }
    try {
      await writeConfig(cfg);
      applyMoveSpeeds(cfg.moveSpeeds); // live: no server restart needed
      console.log('[server] asset config updated');
      json(200, { ok: true });
    } catch (e) {
      console.warn('[server] failed to save asset config:', e.message);
      json(500, { ok: false });
    }
  });
}

// /llm-config — the organized-horde LLM settings, edited from the /llm dev tab.
//   GET  /llm-config         masked config (the token NEVER leaves the server)
//   POST /llm-config         save; a blank apiKey keeps the stored one
//   GET  /llm-config/models  models the configured endpoint can actually serve
//   POST /llm-config/test    one real leader/zombie call — the prompt workbench
//   GET  /llm-config/log     recent calls (latency + raw output)
async function handleLlmConfig(req, res, path) {
  const json = (code, obj) => {
    res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' });
    res.end(JSON.stringify(obj));
  };
  if (req.method === 'GET' && path === '/llm-config') {
    json(200, llmPublicConfig(await readLlmConfig()));
    return;
  }
  if (req.method === 'GET' && path === '/llm-config/log') {
    json(200, { calls: callLog() });
    return;
  }
  if (req.method === 'GET' && path === '/llm-config/models') {
    json(200, await listOllamaModels(await readLlmConfig()));
    return;
  }
  if (req.method === 'POST' && path === '/llm-config') {
    const body = await readJsonBody(req);
    if (!body) { json(400, { ok: false, error: 'invalid JSON' }); return; }
    const err = validateLlmConfig(body);
    if (err) { json(400, { ok: false, error: err }); return; }
    try {
      // merge against the file (not the env-filled copy) so an OLLAMA_API_KEY
      // never gets written into the persisted config
      const stored = await readLlmConfig(undefined, { env: false });
      const next = mergeLlmConfig(stored, body);
      await writeLlmConfig(next);
      console.log('[server] llm config updated');
      json(200, { ok: true, config: llmPublicConfig(next) });
    } catch (e) {
      console.warn('[server] failed to save llm config:', e.message);
      json(500, { ok: false });
    }
    return;
  }
  if (req.method === 'POST' && path === '/llm-config/test') {
    const body = await readJsonBody(req);
    json(200, await runLlmTest(body?.role === 'zombie' ? 'zombie' : 'leader'));
    return;
  }
  json(405, { ok: false });
}

// One real call against a sample fortress, so prompts can be tuned for
// terseness without starting a wave. Returns the raw output AND what the
// parser made of it — the two things prompt engineering needs to see.
let llmTestSeq = 0;

async function runLlmTest(role) {
  const cfg = await readLlmConfig();
  if (!cfg.enabled) return { ok: false, error: 'LLM is disabled — tick "enabled" and save first' };
  // the live arena when one is running, else a representative fortress — an
  // empty world reports "no door" on every side and tests nothing real
  const room = rooms.get('horde');
  const recon = room ? buildRecon(room.world, room.waves?.wave ?? 0) : SAMPLE_RECON;
  const leaders = [0, 1, 2].map((i) => leaderName(`test:${i}`));

  if (role === 'leader') {
    // rotate the persona per click, so repeated tests show the spread of
    // tactics the three leaders actually produce rather than one of them
    const i = llmTestSeq++ % LEADER_PERSONAS.length;
    const r = await chat(cfg, {
      system: LEADER_SYSTEM, user: leaderPrompt(recon, leaders[i], LEADER_PERSONAS[i]), model: cfg.leaderModel,
      numPredict: HORDE_LLM.LEADER_TOKENS, timeoutMs: HORDE_LLM.CALL_TIMEOUT, tag: 'test-leader',
    });
    return { ok: r.ok, error: r.err, ms: r.ms, model: cfg.leaderModel, raw: r.raw, parsed: parseLeader(r.raw) };
  }
  const plans = FALLBACK_PLANS.map((p, i) => ({ ...p, id: i, leader: leaders[i] }));
  const r = await chat(cfg, {
    system: ZOMBIE_SYSTEM, user: zombiePrompt(plans, zombieName('test')), model: cfg.zombieModel,
    numPredict: HORDE_LLM.ZOMBIE_TOKENS, timeoutMs: HORDE_LLM.CALL_TIMEOUT, tag: 'test-zombie',
  });
  return { ok: r.ok, error: r.err, ms: r.ms, model: cfg.zombieModel, raw: r.raw, parsed: parseVote(r.raw, plans.length) };
}

async function handleBugReport(req, res) {
  let body = '';
  let tooBig = false;
  req.on('data', (chunk) => {
    body += chunk;
    if (body.length > 2_000_000) { tooBig = true; req.destroy(); } // hard cap (incl. screenshot + client log)
  });
  req.on('end', async () => {
    if (tooBig) { res.writeHead(413); res.end('{"ok":false}'); return; }
    let parsed = {};
    try { parsed = JSON.parse(body) || {}; } catch { /* ignore */ }
    const report = words(parsed.report, 20000).trim().slice(0, 4096);
    if (!report) { res.writeHead(400, { 'Content-Type': 'application/json' }); res.end('{"ok":false}'); return; }
    const ip = ipOf(req), who = reporter(parsed), { playerId, page } = who;
    const { actions = [], player = null, ...game } = situations.give(words(parsed.moment, 40), who);
    // client-captured view at the moment the 🐞 button was pressed (shown on /bugs)
    const screenshot = typeof parsed.screenshot === 'string'
      && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(parsed.screenshot)
      && parsed.screenshot.length <= 1_500_000
      ? parsed.screenshot : undefined;
    const id = `${new Date().toISOString().replace(/[:.]/g, '-')}-${Math.random().toString(36).slice(2, 7)}`;
    const entry = {
      id,
      date: new Date().toISOString(),
      status: 'open',
      ip,
      playerId,
      page,
      report,
      screenshot,
      clientLog: Array.isArray(parsed.clientLog) ? parsed.clientLog.slice(-60) : [],
      serverActions: actions,
      playerState: player,
      game,
      client: clientFacts(parsed.client),
    };
    try {
      await mkdir(REPORTS_OPEN, { recursive: true });
      await writeFile(join(REPORTS_OPEN, `${id}.json`), JSON.stringify(entry, null, 2), 'utf8');
      console.log(`[server] bug report ${id} from ${ip} (player ${playerId}, ${page}): ${report.slice(0, 80)}`);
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
let leaving = false; // shutting down

// ---- rooms: one independent World + its connected clients each ----
// 'survival' is the persistent open world. 'horde' is the /llmzombie wave arena:
// created lazily on the first horde connection, never persisted, torn down
// when the last player leaves (the next group gets a fresh run) and rebuilt
// after a team wipe. Entities/simulation are the SAME World class either way.
function makeRoom(id, w, persist) {
  return {
    id,
    world: w,
    clients: new Map(), // connId -> { ws, humanId, ip, token, mode, username, pendingRespawn }
    persist, // survival only: snapshots + account belt saves
    waves: null,
    lastInv: JSON.stringify(w.globalInventory),
  };
}
const rooms = new Map();
const survivalRoom = makeRoom('survival', world, true);
rooms.set('survival', survivalRoom);

function makeHordeRoom() {
  const seed = (Date.now() % 100000) + 7331;
  const w = new World(seed, {
    layout: generateHordeWorld(seed),
    wanderers: false,
    migration: false,
    water: false,
    populate: false, // the wave controller owns all zombie spawning
    instantCraft: true, // nobody waits for ammunition between two waves
  });
  const room = makeRoom('horde', w, false);
  // Organized horde: the leaders/factions brain. readCfg is a live read, so a
  // change in /llm takes effect on the next wave without a restart.
  room.brain = new HordeBrain(w, { readCfg: () => readLlmConfig() });
  room.waves = new WaveController(w, room, {
    respawn: (connId) => respawnHordeClient(room, connId),
    reset: () => resetHordeRoom(),
    brain: room.brain,
  });
  console.log(`[server] horde arena created (seed ${w.seed})`);
  return room;
}

function hordeRoom() {
  let room = rooms.get('horde');
  if (!room) {
    room = makeHordeRoom();
    rooms.set('horde', room);
  }
  return room;
}

// Pathfinding debug rooms: one lazy, never-persisted room per scenario with a
// fixed seed (the same maze every visit) and a scripted-run controller.
// `who` walks the course: a zombie, or a survivor on the floor courses.
const pathdebugId = (scenario, who) => `pathdebug:${scenario}:${who}`;
function pathdebugRoom(scenario, who) {
  const id = pathdebugId(scenario, who);
  let room = rooms.get(id);
  if (!room) {
    const seed = WORLD.SEED_DEFAULT;
    const w = new World(seed, {
      layout: generatePathDebugWorld(seed, scenario),
      wanderers: false,
      migration: false,
      water: false,
      populate: false,
    });
    room = makeRoom(id, w, false);
    room.pathdebug = new PathDebugController(w, { who });
    rooms.set(id, room);
    console.log(`[server] pathdebug room created (${scenario}, ${who})`);
  }
  return room;
}

// Survivor test rooms (/survivors): one lazy, never-persisted room per scene.
function survivorRoom(scene) {
  const id = `survivors:${scene}`;
  let room = rooms.get(id);
  if (!room) {
    const seed = WORLD.SEED_DEFAULT;
    const w = new World(seed, {
      layout: generateSurvivorWorld(seed, scene, !!SCENES[scene].house),
      wanderers: false, migration: false, water: false, populate: false,
    });
    room = makeRoom(id, w, false);
    room.scene = new SurvivorSceneController(w, scene);
    rooms.set(id, room);
    console.log(`[server] survivor scene room created (${scene})`);
  }
  return room;
}

// Battle test (/battle): one lazy, never-persisted room everybody on the page watches.
function battleRoom() {
  let room = rooms.get('battle');
  if (!room) {
    const seed = WORLD.SEED_DEFAULT;
    const w = new World(seed, { layout: generateBattleWorld(seed), wanderers: false, migration: false, water: false, populate: false });
    room = makeRoom('battle', w, false);
    room.battle = new BattleController(w, { readCfg: () => readLlmConfig() });
    rooms.set('battle', room);
    console.log('[server] battle room created');
  }
  return room;
}

// Story mode (/story): a room per account and story. It goes on from the last checkpoint and is
// taken down when its player leaves; a second tab of theirs takes the story over.
async function storyRoom(story, owner, fresh) {
  const id = `story:${owner}:${story.id}`;
  const there = rooms.get(id);
  if (there && !fresh) return there;
  const saved = await storySaves.load(owner, story.id);
  const again = rooms.get(id); // somebody was quicker while the file was read
  if (again && !fresh) return again;
  const w = new World(story.seed, { layout: generateStoryWorld(story.seed), animals: ANIMAL.COUNT.story, wanderers: false, migration: false, water: false, populate: false });
  const room = makeRoom(id, w, false);
  // a new game keeps the endings already seen; a finished one starts over
  let state = saved;
  if (fresh || saved?.ended) { state = null; room.seen = saved?.endings || []; }
  room.story = new StoryRunner(w, story, {
    state, onSave: (s) => storySaves.save(owner, story.id, s),
    respawn: (connId) => {
      const c = room.clients.get(connId);
      if (!c) return;
      const body = room.story.spawnPlayer(connId, c.username);
      c.humanId = body.id; c.pendingRespawn = false;
      send(c.ws, S2C.RESPAWN, { id: body.id });
      sendWelcome(room, c.ws, body);
    },
  });
  if (room.seen) room.story.state.endings = room.seen;
  for (const [connId, c] of again?.clients || []) room.clients.set(connId, c);
  rooms.set(id, room);
  return room;
}

// The long time simulation (/longsim): one run, always ticking while it lasts. A new run
// means a new village, so the room is swapped and everybody watching moves over.
longsim.onWorld = (w) => {
  const old = rooms.get('longsim'), room = makeRoom('longsim', w, false);
  room.longsim = longsim;
  for (const [connId, c] of old?.clients || []) {
    const body = observer(w, connId);
    room.clients.set(connId, { ...c, humanId: body.id });
    sendWelcome(room, c.ws, body);
  }
  rooms.set('longsim', room);
};
longsim.onWorld(longsim.world);

// A body for somebody who only watches: invisible to zombies, never sends input.
function observer(w, connId, x = 40, z = 40) {
  const body = makeHuman(w, { x, z, faction: true, hp: 1e9, name: 'Beobachter' });
  body.maxHp = 1e9;
  body.spectator = true;
  body.controller = connId;
  return body;
}

// Bring a downed horde client back with a fresh body (start of each wave).
function respawnHordeClient(room, connId) {
  const c = room.clients.get(connId);
  if (!c) return;
  const body = spawnHordeBody(room.world, connId);
  body.username = c.username;
  c.humanId = body.id;
  send(c.ws, S2C.RESPAWN, { id: body.id });
  sendWelcome(room, c.ws, body);
}

// Game over: fresh world + wave controller; connections carry over.
function resetHordeRoom() {
  const old = rooms.get('horde');
  if (!old) return;
  const fresh = makeHordeRoom();
  rooms.set('horde', fresh);
  for (const [connId, c] of old.clients) {
    const body = spawnHordeBody(fresh.world, connId);
    body.username = c.username;
    arrive(fresh.world, c, body);
    fresh.clients.set(connId, { ...c, humanId: body.id, pendingRespawn: false });
    send(c.ws, S2C.RESPAWN, { id: body.id });
    sendWelcome(fresh, c.ws, body);
  }
  console.log('[server] horde arena reset after game over');
}

function send(ws, type, payload) {
  if (ws.readyState === 1) ws.send(encode(type, payload));
}
function broadcastRoom(room, type, payload) {
  const msg = encode(type, payload);
  for (const { ws } of room.clients.values()) if (ws.readyState === 1) ws.send(msg);
}
function broadcastAll(type, payload) {
  for (const room of rooms.values()) broadcastRoom(room, type, payload);
}

function humanFor(room, connId) {
  const c = room.clients.get(connId);
  if (!c) return null;
  return room.world.humans.get(c.humanId) || null;
}

const tell = (c, type, payload) => send(c.ws, type, payload);

function sendWelcome(room, ws, human) {
  const w = room.world;
  send(ws, S2C.WELCOME, {
    id: human.id,
    conn: human.controller, // names this connection in a bug report: the id of the body changes with every death
    seed: w.seed,
    dayPhase: w.dayPhase(), // time of day (0..1) — a fresh world opens in the morning
    layout: w.netLayout(),
    world: w.netWorld(),
    water: w.netWater(), // full water state once; afterwards deltas only
    global: w.opts.bases ? {} : w.globalInventory, // with bases the next INVENTORY says what is there
    belt: human.belt,
    playerInv: human.inventory || {},
    squares: squaresOf(human),
    mags: human.mags || {},
    ...(w.opts.instantCraft ? { instantCraft: true } : {}),
    ...(w.opts.bases ? { bases: true } : {}),
    ...(w.clans ? { clans: true, name: human.username } : {}),
    inventions: installedDefs(), // recipes somebody applied to every mode on /longsim
  });
  // Current leader plans + the lobby chat so far, so a joining (or reloading)
  // player doesn't stare at empty panels until the next wave.
  if (room.brain) send(ws, S2C.HORDE, room.brain.snapshot());
  const c = [...room.clients.values()].find((o) => o.ws === ws);
  if (c) c.sentView = c.sentClan = null;
  // a new body has none of the switches of the old one: the menu has to show that
  if (c?.cheats) send(ws, S2C.CHAT, { cheats: cheatState(room, c) });
}

// Crews of players (clans.js): each page has the view of its own username, sent when it changed. Several pages of one
// player show the same, and all of them hear the news, which are told once.
const clock = () => performance.now() / 1000;
function sendClans(room) {
  const { clans } = room.world, all = [...room.clients.values()].filter((c) => c.ws.readyState === 1);
  if (!clans) return;
  const online = all.map((c) => c.username), news = new Map();
  for (const c of all) {
    if (!news.has(c.username)) news.set(c.username, clans.news(c.username));
    const view = JSON.stringify(clans.view(c.username, online, clock())), told = news.get(c.username);
    if (view !== c.sentClan) { c.sentClan = view; send(c.ws, S2C.CLAN, { view: JSON.parse(view) }); }
    if (told.length) send(c.ws, S2C.CLAN, { news: told });
  }
}
function handleClan(room, connId, c, msg) {
  const { clans } = room.world;
  if (!clans) return;
  const failed = clanAction(clans, c.username, msg, [...room.clients.values()].map((o) => o.username), clock());
  if (failed) send(c.ws, S2C.CLAN, { failed });
  if (failed !== null) return; // refused, or no such action
  if (msg.action === 'found' || msg.action === 'accept') logAction({ conn: connId, playerId: c.humanId, ip: c.ip, action: 'clan', detail: { username: c.username, action: msg.action, name: clans.of(c.username).name } });
  sendClans(room);
}

wss.on('connection', async (ws, req) => {
  const connId = `conn${connSeq++}`;
  const ip = ((req?.headers['x-forwarded-for'] || '').split(',')[0].trim())
    || req?.socket?.remoteAddress || '';
  // account handshake: token + requested username from the WS query string
  const params = new URL(req.url, 'http://x').searchParams;
  const token = (params.get('token') || '').slice(0, 64);
  const mode = modeOf(params.get('mode'));
  const scene = SCENE_IDS.includes(params.get('scenario')) ? params.get('scenario') : SCENE_IDS[0];
  const scenario = PATHDEBUG_SCENARIOS.includes(params.get('scenario'))
    ? params.get('scenario') : PATHDEBUG_SCENARIOS[0];
  const who = params.get('who') === 'survivor' && FLOOR_SCENARIOS.includes(scenario) ? 'survivor' : 'zombie';
  const arriving = params.get('arriving') === '1' && ARRIVING_MODES.has(mode); // still at the loading screen
  // a locked room is refused before the claim: it must not take a name
  const { profile, error } = lockedMode(mode) && !loggedIn(req.headers) ? { error: 'locked' } : claim(token, params.get('name'));
  if (error) {
    send(ws, S2C.AUTH_ERROR, { reason: error });
    ws.close();
    return;
  }
  const story = mode === 'story' ? storyById(params.get('scenario')) || STORIES[0] : null, owner = storySaves.ownerOf(token);
  // The horde room object is REPLACED on reset — always re-resolve by id.
  const roomNow = () => (mode === 'horde' ? rooms.get('horde')
    : mode === 'story' ? rooms.get(`story:${owner}:${story.id}`)
    : mode === 'pathdebug' ? rooms.get(pathdebugId(scenario, who))
      : mode === 'survivors' ? rooms.get(`survivors:${scene}`) : mode === 'battle' || mode === 'longsim' ? rooms.get(mode) : survivalRoom);
  // messages sent while the checkpoint is being read wait for their handler
  const early = [], keep = (raw) => early.push(raw);
  if (story) ws.on('message', keep);
  const room = story ? await storyRoom(story, owner, params.get('who') === 'new')
    : mode === 'horde' ? hordeRoom()
    : mode === 'pathdebug' ? pathdebugRoom(scenario, who)
      : mode === 'survivors' ? survivorRoom(scene) : mode === 'battle' ? battleRoom() : mode === 'longsim' ? rooms.get('longsim') : survivalRoom;
  let body;
  if (mode === 'story') {
    if (ws.readyState !== 1) { if (!room.clients.size) rooms.delete(room.id); return; } // gone already
    for (const [id, c] of room.clients) { // one player, one story: the newest tab has it
      room.clients.delete(id);
      c.ws.close(4001, 'story opened elsewhere');
    }
    if (room.story.player) room.world.humans.delete(room.story.player.id);
    body = room.story.spawnPlayer(connId, profile.username);
    room.sentStory = null;
  } else if (mode === 'horde') {
    // self-contained arena: account = identity only, no belt/inventory binding
    body = spawnHordeBody(room.world, connId);
    if (!arriving) room.waves?.onJoin(); // the others get their time when they enter
  } else if (mode === 'survivors' || mode === 'battle') {
    // observer: invisible to zombies, ignored by the survivors, never sends input
    body = observer(room.world, connId);
  } else if (mode === 'longsim') {
    body = observer(room.world, connId);
  } else if (mode === 'pathdebug') {
    // observer body beside the course: unkillable, invisible to the zombies
    // (factionAndControlled skips spectators), never sends input
    const c = room.world.layout.course;
    body = observer(room.world, connId, c.spawn.x + 6, c.spawn.z);
  } else {
    body = joinWorld(room.world, connId, profile);
  }
  body.username = profile.username;
  const client = { ws, humanId: body.id, ip, token, mode, username: profile.username, arriving };
  room.clients.set(connId, client);
  arrive(room.world, client, body);
  console.log(`[server] ${connId} joined ${room.id} as ${body.id} (${profile.username})`);
  logAction({ conn: connId, playerId: body.id, ip, action: 'join', detail: { username: profile.username, mode } });
  sendWelcome(room, ws, body);
  send(ws, S2C.CHAT, chatHello(room));
  if (room.longsim) send(ws, S2C.LONGSIM, { ...longsim.live(), ...longsim.slow(), rows: longsim.rows(), full: true });

  ws.off('message', keep);
  ws.on('message', (raw) => {
    const msg = decode(raw.toString());
    if (!msg) return;
    const room = roomNow();
    if (!room) return;
    const w = room.world;
    const h = humanFor(room, connId);
    const c = room.clients.get(connId);
    const ip = c ? c.ip : '';
    if (msg.t === C2S.ENTER) { if (c?.arriving) enter(room, c, h); return; }
    if (c?.arriving) return;
    if (msg.t === C2S.CHAT && c) { // the dead may talk too
      handleChat(room, c, msg.text, tell);
      logAction({ conn: connId, playerId: c.humanId, ip, action: 'chat', detail: { username: c.username, text: words(msg.text, 200) } });
      return;
    }
    if (msg.t === C2S.CLAN && c) { handleClan(room, connId, c, msg); return; }
    if (msg.t === C2S.CHEAT && (msg.action === 'map' || msg.action === 'free')) { handleCheat(room, c, h, msg.action, tell); return; } // so may these switches
    if (!h) return; // no body (downed in horde mode): inputs are no-ops
    const detail = actionDetail(msg, room.story); // before it is handled: an answer is gone afterwards
    try {
      switch (msg.t) {
        case C2S.INPUT: w.handleInput(h, msg); break;
        case C2S.ATTACK: w.handleAttack(h, msg); break;
        case C2S.SEARCH: w.handleSearch(h, msg); break;
        case C2S.SEARCH_STOP: w.handleSearchStop(h); break;
        case C2S.TAKE: w.handleTake(h, msg); break;
        case C2S.CLOSE_CONTAINER: w.handleCloseContainer(h); break;
        case C2S.CREW_TALK: w.handleCrewTalk(h, msg); break;
        case C2S.CREW_ORDER: w.handleCrewOrder(h, msg); break;
        case C2S.CREW_BAG: w.handleCrewBag(h, msg); break;
        case C2S.CRAFT: w.handleCraft(h, msg); break;
        case C2S.BENCH_CANCEL: w.handleBenchCancel(h, msg); break;
        case C2S.BENCH_TAKE: w.handleBenchTake(h, msg); break;
        case C2S.PLACE: w.handlePlace(h, msg, { free: buildsFree(room, c) }); break;
        case C2S.PLACE_TORCH: w.handlePlaceTorch(h); break;
        case C2S.BELT_MOVE: w.handleBeltMove(h, msg); break;
        case C2S.EQUIP: w.handleEquip(h, msg); break;
        case C2S.RELOAD: w.handleReload(h); break;
        case C2S.PICKUP_ARROW: w.handlePickupArrow(h, msg); break;
        case C2S.DROP_ITEM: w.handleDropItem(h, msg); break;
        case C2S.PICKUP_ITEM: w.handlePickupItem(h, msg); break;
        case C2S.CHEAT:
          if (msg.action === 'startOver') {
            if (!leaving) startOver(room, c, msg, { tell, saveBelt, welcome: (o, b) => sendWelcome(room, o.ws, b), profileOf: (t) => claim(t).profile });
            break;
          }
          handleCheat(room, c, h, msg.action, tell);
          if (msg.action === 'gear' && room.persist) saveBelt(c?.token, h.belt, h.inventory, h.hunger, h.squares);
          break;
        case C2S.USE_DOOR: w.handleUseDoor(h, msg); break;
        case C2S.HARVEST: w.handleHarvest(h, msg); break;
        case C2S.USE: w.handleUse(h, msg); break;
        case C2S.BASE_NAME: renameBase(w, h, msg); break;
        case C2S.SIT: w.handleSit(h, msg); break;
        case C2S.EAT: w.handleEat(h, msg); break;
        case C2S.HOLD: w.handleHold(h, msg); break;
        case C2S.HOLD_STOP: w.handleHoldStop(h); break;
        case C2S.CONSUME: w.handleConsume(h); break;
        case C2S.LONGSIM: {
          if (msg.action === 'mind') { send(ws, S2C.LONGSIM, { mind: longsim.mindOf(String(msg.id)) }); break; } // what the models were asked for one of them
          const no = msg.action === 'start' ? longsim.start() : msg.action === 'stop' ? longsim.stop() : msg.action === 'speed' ? longsim.setSpeed(msg.value)
            : ['approve', 'revert', 'global'].includes(msg.action) ? longsim.idea(String(msg.id), msg.action) : 'unknown';
          Promise.resolve(no).then((why) => { if (why) send(ws, S2C.LONGSIM, { notice: why }); });
          break;
        }
        case C2S.STORY: room.story?.handle(h, msg); break;
        case C2S.PATHDEBUG: (room.pathdebug || room.scene || room.battle)?.handle(h, msg); break;
        case C2S.RECRUIT: recruit(w, h, msg.survivorId); break;
        case C2S.STATION: station(w, h, msg.survivorId, msg.buildingId); break;
        case C2S.GARRISON:
          if (msg.action === 'remove') unassignStructure(w, msg.structureId);
          else assignStructure(w, h, msg.structureId);
          break;
        default: break;
      }
    } catch (err) {
      console.error('[server] handler error:', err);
      logAction({ conn: connId, playerId: h.id, ip, action: 'error', detail: { msg: msg.t, error: String(err && err.message), stack: err && err.stack } });
    }
    // log every intent (after handling so results/state are current) except INPUT
    if (msg.t !== C2S.INPUT) {
      logAction({
        conn: connId, playerId: h.id, ip, action: msg.t,
        detail: { ...detail, aim: msg.t === C2S.ATTACK ? { origin: msg.origin, dir: msg.dir } : undefined, state: w.playerState(h) },
      });
    }
  });

  ws.on('close', () => {
    const room = roomNow();
    if (room) {
      const c = room.clients.get(connId);
      if (c) {
        const h = room.world.humans.get(c.humanId);
        if (h) {
          room.world.leaveContainers(h);
          room.world.leaveCrew(h);
          if (room.persist) {
            saveBelt(c.token, h.belt, h.inventory, h.hunger, h.squares); // persist the account belt + private inventory
            leaveBody(h, room.world); // an unclaimed faction survivor others can take over
          } else {
            room.world.humans.delete(h.id); // arena bodies don't linger
          }
        }
        room.clients.delete(connId);
      }
      if ((room.id === 'horde' || room.id.startsWith('story:') || room.id.startsWith('pathdebug') || room.id.startsWith('survivors') || room.id === 'battle') && room.clients.size === 0) {
        rooms.delete(room.id); // next joiner gets a fresh arena/course
        console.log(`[server] ${room.id} room torn down (empty)`);
      }
    }
    console.log(`[server] ${connId} left`);
  });
  for (const raw of early) ws.emit('message', raw);
});

// ---- fixed timestep simulation ----
const dt = 1 / NET.TICK_HZ;
let tickMsAvg = 0, stateBytes = 0; // perf: EMA sim cost + last STATE payload size

// One tick of a room: simulate, resolve deaths, broadcast to its clients.
function tickRoom(room, dt) {
  const w = room.world, still = waits(room);
  if (still) w.deadHumans = []; // those of the last tick are dealt with
  if (room.scene) { dt *= room.scene.speed; room.scene.before(dt); }
  if (room.longsim) { if (longsim.sim?.minds) longsim.sim.minds.watched = room.clients.size > 0; longsim.step(dt); }
  else if (room.battle) for (let i = 0; i < room.battle.speed; i++) room.battle.step(dt);
  else if (!still) w.tick(dt);
  room.scene?.after(dt);
  if (!still) {
    room.brain?.tick(dt); // refreshes faction orders (never awaits an LLM call)
    room.waves?.tick(dt);
    room.story?.tick(dt);
  }
  room.pathdebug?.tick(dt); // reads this tick's events before they are cleared

  // handle deaths -> rebind connections whose body died
  if (w.deadHumans && w.deadHumans.length) {
    for (const dead of w.deadHumans) {
      const connId = dead.controller;
      if (connId && room.clients.has(connId)) {
        const c0 = room.clients.get(connId);
        send(c0.ws, S2C.DEATH, dead.diedOf ? { cause: dead.diedOf } : {});
        if (room.persist) {
          const { ws } = c0;
          const newBody = rebindOnDeath(w, connId, dead);
          w.leaveCrew(dead);
          inheritGear(dead, newBody); // own gear comes along, the crew member's is added
          newBody.username = dead.username;
          room.clients.set(connId, { ...c0, humanId: newBody.id });
          send(ws, S2C.RESPAWN, { id: newBody.id });
          sendWelcome(room, ws, newBody);
          console.log(`[server] ${connId} died -> respawned as ${newBody.id}`);
        } else {
          // horde: down until the wave is cleared (the wave controller respawns)
          w.humans.delete(dead.id);
          c0.humanId = null;
          c0.fell = dead; // where, for a bug report written while down
          c0.pendingRespawn = true;
          console.log(`[server] ${connId} downed until next wave`);
        }
      } else {
        // AI survivor died: just remove it
        w.humans.delete(dead.id);
      }
    }
    w.dirty = true;
  }

  if (!room.clients.size && room.longsim) { // nobody watches: nothing to send
    w.events.length = 0;
    w.containerUpdates.clear(); w.crewUpdates.clear(); w._beltDirty?.clear();
    return;
  }

  // broadcast dynamic state every tick, then clear the per-broadcast event queue
  const stateMsg = encode(S2C.STATE, w.netState());
  stateBytes = stateMsg.length;
  for (const { ws } of room.clients.values()) if (ws.readyState === 1) ws.send(stateMsg);
  w.events.length = 0;

  // pathfinding debug overlay data (tiny room, tiny payload)
  if (room.scene) broadcastRoom(room, S2C.SURVIVORS, room.scene.telemetry());
  if (room.battle && (room.beat = ((room.beat || 0) + 1) % 4) === 0) broadcastRoom(room, S2C.BATTLE, room.battle.telemetry());
  if (room.longsim && (room.beat = ((room.beat || 0) + 1) % 30) % 6 === 0) {
    const rows = longsim.rows(room.rowsSent ?? longsim.sim?.seq ?? 0);
    room.rowsSent = longsim.sim?.seq || 0;
    broadcastRoom(room, S2C.LONGSIM, { ...longsim.live(), ...(room.beat === 0 ? longsim.slow() : {}), ...(rows.length ? { rows } : {}) });
  }
  if (room.story) { // five times a second, and only what changed
    if ((room.beat = ((room.beat || 0) + 1) % 3) === 0 && room.story.player) {
      const now = JSON.stringify(room.story.view());
      if (now !== room.sentStory) { room.sentStory = now; broadcastRoom(room, S2C.STORY, JSON.parse(now)); }
    }
  }
  if (room.pathdebug) broadcastRoom(room, S2C.PATHDEBUG, room.pathdebug.telemetry());

  // organized-horde plans + new lobby chat rows. Only on change, and only the
  // rows added since the last broadcast — plan text is far too big for STATE.
  if (room.brain?.dirty) broadcastRoom(room, S2C.HORDE, room.brain.drain());

  // water deltas (fill 0 = removed); the full state only rides on WELCOME
  if (w.waterChanges.size) {
    broadcastRoom(room, S2C.WATER, { changes: [...w.waterChanges] });
    w.waterChanges.clear();
  }

  // broadcast structural changes + global inventory when changed
  if (w.opts.bases) { // each hears of what is stored where they stand
    for (const c of room.clients.values()) {
      const h = w.humans.get(c.humanId);
      if (!h) continue;
      const view = JSON.stringify(viewOf(w, h));
      if (view !== c.sentView) { c.sentView = view; send(c.ws, S2C.INVENTORY, JSON.parse(view)); }
    }
  } else {
    const invStr = JSON.stringify(w.globalInventory);
    if (invStr !== room.lastInv) {
      room.lastInv = invStr;
      broadcastRoom(room, S2C.INVENTORY, { global: w.globalInventory });
    }
  }
  if (w.clans && (room.clanT = (room.clanT || 0) + dt) >= 1) { room.clanT = 0; sendClans(room); }
  if (w.dirty) {
    broadcastRoom(room, S2C.WORLD, w.netWorld(true));
    w.dirty = false;
  }

  // loot windows: contents go only to the players who have that container open
  for (const [humanId, payload] of w.containerUpdates) {
    const c = room.clients.get(w.humans.get(humanId)?.controller);
    if (c) send(c.ws, S2C.CONTAINER, payload);
  }
  w.containerUpdates.clear();
  for (const [humanId, payload] of w.crewUpdates) {
    const c = room.clients.get(w.humans.get(humanId)?.controller);
    if (c) send(c.ws, S2C.CREW_BAG, payload);
  }
  w.crewUpdates.clear();

  // targeted belt updates to the owning connection
  if (w._beltDirty && w._beltDirty.size) {
    for (const humanId of w._beltDirty) {
      const h = w.humans.get(humanId);
      if (!h || !h.controller) continue;
      const c = room.clients.get(h.controller);
      if (c) send(c.ws, S2C.INVENTORY, { belt: h.belt, player: h.inventory || {}, squares: squaresOf(h), mags: h.mags || {} });
    }
    w._beltDirty.clear();
  }
}

setInterval(() => {
  const tickStart = performance.now();
  for (const room of [...rooms.values()]) {
    if (!room.persist && !room.longsim && room.clients.size === 0) continue; // idle arena: frozen
    tickRoom(room, dt);
  }
  tickMsAvg += (performance.now() - tickStart - tickMsAvg) * 0.1;
}, dt * 1000);

// ---- autosave (survival only; the horde arena is never persisted) ----
setInterval(() => {
  const { world } = survivalRoom;
  saveSnapshot(world);
  // persist each connected player's belt to their account
  for (const c of survivalRoom.clients.values()) {
    const h = world.humans.get(c.humanId);
    if (h && c.token) saveBelt(c.token, h.belt, h.inventory, h.hunger, h.squares);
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
  broadcastAll(S2C.SERVERSTATS, {
    cpu: +cpu.toFixed(1), mem: Math.round(mem), cores,
    tickMs: +tickMsAvg.toFixed(2), stateBytes,
  });
}, 1000);

const shutdown = async () => {
  if (leaving) return;
  leaving = true;
  console.log('\n[server] saving + shutting down...');
  await busy()?.catch(() => {}); // the map is being started over: which world is it?
  const { world } = survivalRoom;
  for (const c of survivalRoom.clients.values()) {
    const h = world.humans.get(c.humanId);
    if (h && c.token) saveBelt(c.token, h.belt, h.inventory, h.hunger, h.squares);
  }
  await Promise.all([saveAccounts(), storeSnapshot(world).catch((e) => console.warn('[persistence] failed to save snapshot:', e.message)), longsim.shutdown()]);
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown); // docker stop
