// The whole server: locked pages, requests and connections (#84), and what the menu is told to show.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'os';
import { join } from 'path';
import { once } from 'node:events';
import WebSocket from 'ws';

const until = async (f, what, ms = 60000) => { const end = Date.now() + ms; for (;;) { const v = f(); if (v) return v; if (Date.now() > end) throw new Error(`waited in vain for ${what}`); await new Promise((r) => setTimeout(r, 25)); } };

test('the debug pages ask for the password, the game does not', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'zs-lock-')), port = 21000 + (process.pid % 20000), DIST_DIR = join(dir, 'dist');
  await mkdir(DIST_DIR);
  for (const p of ['index', 'login', 'debug', 'bugs', 'story']) await writeFile(join(DIST_DIR, `${p}.html`), p);
  const p = spawn(process.execPath, ['server/index.js'], {
    cwd: new URL('..', import.meta.url), stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: port, DIST_DIR, SETTINGS_FILE: join(dir, 'gameSettings.json'), REPORTS_DIR: join(dir, 'reports'), WORLD_FILE: join(dir, 'world.json'), PLAYERS_FILE: join(dir, 'players.json'), LOG_DIR: dir, STORY_DIR: join(dir, 'stories'), LONGSIM_DIR: join(dir, 'longsim') },
  });
  let out = ''; p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
  // not fetch: it reads //debug.html as a host
  const ask = (method, path, headers = {}, body) => new Promise((yes, no) => {
    const r = request({ port, method, path, headers }, async (res) => {
      let text = ''; for await (const c of res) text += c;
      yes({ status: res.statusCode, headers: res.headers, text, json: () => JSON.parse(text) });
    });
    r.on('error', no); r.end(body);
  });
  const get = (path, headers) => ask('GET', path, headers);
  const post = (path, body, headers) => ask('POST', path, headers, typeof body === 'string' ? body : JSON.stringify(body));
  const open = [];
  const connect = (mode, name, headers = {}) => {
    const ws = new WebSocket(`ws://localhost:${port}/ws?token=t-${name}&name=${name}&mode=${mode}`, { headers }), got = {};
    ws.on('message', (raw) => { const m = JSON.parse(raw); got[m.t] = m; });
    ws.on('close', () => { got.closed = true; });
    open.push(ws);
    return got;
  };
  try {
    await until(() => out.includes('listening'), `the server: ${out}`);
    for (const a of ['/debug', '/debug/', '/debug.html', '//debug.html', '/debug?x=1', '/%64ebug', '/x/../debug.html']) {
      const r = await get(a);
      assert.equal(r.status, 200, a); assert.equal(r.text, 'login', a); assert.equal(r.headers['cache-control'], 'no-store', a); assert.ok(!r.headers.etag, a);
    }
    for (const a of ['bugs', 'story']) assert.equal((await get(`/${a}`)).text, a);
    assert.equal((await get('/')).text, 'index');
    assert.equal((await get('/%')).text, 'index', 'a broken address is an unknown one');

    assert.deepEqual((await get('/debug-login')).json(), { in: false });
    for (const wrong of [{ password: 'wrong' }, 'rubbish', 'null', {}]) assert.equal((await post('/debug-login', wrong)).status, 403);
    const ok = await post('/debug-login', { password: 'romero' }, { 'X-Forwarded-Prefix': '/zombiesim', 'X-Forwarded-Proto': 'https' });
    assert.equal(ok.status, 200);
    const [set] = ok.headers['set-cookie']; assert.match(set, /Path=\/zombiesim/); assert.match(set, /Secure/);
    const cookie = set.split(';')[0];
    assert.deepEqual((await get('/debug-login', { cookie })).json(), { in: true });

    const page = await get('/debug', { cookie }); assert.equal(page.text, 'debug');
    const again = await get('/debug', { 'if-none-match': page.headers.etag }); // cached, but logged out
    assert.equal(again.status, 200); assert.equal(again.text, 'login');

    assert.equal((await get('/llm-config')).status, 401); assert.equal((await get('/llm-config', { cookie })).status, 200);
    assert.deepEqual((await get('/longsim-data/log')).json(), { ok: false, error: 'locked' });
    assert.equal((await post('/music-config', { choice: 'no such track' })).status, 401);
    assert.equal((await post('/music-config', { choice: 'no such track' }, { cookie })).status, 400);
    assert.equal((await get('/asset-config')).status, 200); assert.equal((await get('/music-config')).status, 200);

    // a mode is hidden: gone from the menu, not closed
    assert.equal((await post('/game-settings', { hidden: ['story'] })).status, 401);
    assert.deepEqual((await get('/game-settings', { cookie })).json(), { hidden: [] });
    for (const bad of [{ hidden: ['debug'] }, {}, 'rubbish']) assert.equal((await post('/game-settings', bad, { cookie })).status, 400);
    assert.deepEqual((await post('/game-settings', { hidden: ['story'] }, { cookie })).json(), { ok: true });
    assert.deepEqual((await get('/game-settings', { cookie })).json(), { hidden: ['story'] });
    const modes = ['survival', 'llmzombie'];
    assert.deepEqual((await post('/profile', { token: 'new' })).json(), { error: 'no-name', modes });
    assert.deepEqual((await post('/profile', { token: 'new', name: 'Dora' })).json(), { name: 'Dora', modes });
    assert.equal((await get('/story')).text, 'story');

    const refused = connect('survivors', 'Ann');
    await until(() => refused.closed, 'the connection to be refused');
    assert.equal(refused.authError?.reason, 'locked'); assert.ok(!refused.welcome);
    assert.deepEqual((await post('/profile', { token: 'other', name: 'Ann' })).json().name, 'Ann', 'the name is still free');
    const let_in = connect('survivors', 'Bob', { cookie }), story = connect('story', 'Cleo');
    await until(() => let_in.welcome && story.welcome, 'both to join');
    assert.equal(p.exitCode, null, out);
  } finally {
    for (const ws of open) ws.terminate();
    if (p.exitCode === null) { p.kill('SIGTERM'); await once(p, 'exit'); } await rm(dir, { recursive: true, force: true });
  }
});
