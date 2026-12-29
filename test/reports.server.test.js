// The whole server: reports filed from the story and from Survival, and an error of a browser (#74).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, rm, readFile, readdir } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { once } from 'node:events';
import WebSocket from 'ws';

const until = async (f, what, ms = 60000) => { const end = Date.now() + ms; for (;;) { const v = f(); if (v) return v; if (Date.now() > end) throw new Error(`waited in vain for ${what}`); await new Promise((r) => setTimeout(r, 25)); } };

test('a report says what the game was doing when the button was pressed', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'zs-reports-')), port = 41000 + (process.pid % 20000), REPORTS_DIR = join(dir, 'reports');
  const p = spawn(process.execPath, ['server/index.js'], {
    cwd: new URL('..', import.meta.url), stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: port, REPORTS_DIR, WORLD_FILE: join(dir, 'world.json'), PLAYERS_FILE: join(dir, 'players.json'), LOG_DIR: dir, STORY_DIR: join(dir, 'stories'), LONGSIM_DIR: join(dir, 'longsim') },
  });
  let out = ''; p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
  const post = async (path, body) => { const r = await fetch(`http://localhost:${port}${path}`, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => null) }; };
  const join1 = async (mode, name) => {
    const ws = new WebSocket(`ws://localhost:${port}/ws?token=geheim-${name}&name=${name}&mode=${mode}`), got = {};
    ws.on('message', (raw) => { const m = JSON.parse(raw); got[m.t] = m; });
    await until(() => got.welcome && got.state, `${name} to join`);
    return { ws, got, send: (t, m) => ws.send(JSON.stringify({ t, ...m })) };
  };
  const saved = async (id) => JSON.parse(await readFile(join(REPORTS_DIR, 'open', `${id}.json`), 'utf8'));
  try {
    await until(() => out.includes('listening'), `the server: ${out}`);
    const a = await join1('story', 'Ann');
    await until(() => a.got.story?.goal, 'the goal');
    const playerId = a.got.welcome.id, conn = a.got.welcome.conn;
    assert.ok(conn);
    // another story beside it stays out of this one
    const c = await join1('story', 'Cleo');
    c.send('story', { action: 'use', id: 'of-cleo' });
    a.send('story', { action: 'talk', id: 'edda' });
    await until(() => a.got.state, 'a state'); await new Promise((r) => setTimeout(r, 300));
    const { moment } = (await post('/report/moment', { playerId, conn, page: 'story' })).body;
    assert.ok(moment);
    a.send('story', { action: 'leave' }); // while somebody types
    await new Promise((r) => setTimeout(r, 300));
    const s = await saved((await post('/report', { report: 'it hangs', page: 'story', playerId, conn, moment, client: { fps: 41, shadows: 'low' } })).body.id);
    assert.equal(s.page, 'story'); assert.equal(s.game.mode, 'story'); assert.equal(s.game.story.goal.id, a.got.story.goal.id); assert.equal(s.game.story.chapter.n, 1);
    assert.ok(s.game.nearby.some((n) => n.cast === 'edda')); assert.ok(s.playerState.hp > 0); assert.equal(s.client.fps, 41);
    assert.ok(s.game.commit && Number.isFinite(s.game.tickMs) && s.game.seed && s.game.clock); assert.ok(!s.game.late);
    const story = s.serverActions.filter((x) => x.action === 'story').map((x) => x.detail.action);
    assert.deepEqual(story, ['talk'], 'what came after the press is not in it');

    const b = await join1('survival', 'Bob');
    const t = await saved((await post('/report', { report: 'no moment', page: 'survival', playerId: b.got.welcome.id, conn: b.got.welcome.conn, moment: 'gone' })).body.id);
    assert.equal(t.game.mode, 'survival'); assert.equal(t.game.late, true); assert.ok(Array.isArray(t.game.nearby)); assert.ok(t.playerState && !t.game.story);
    const u = await saved((await post('/report', { report: 'from nowhere', page: 'bugs' })).body.id);
    assert.equal(u.playerState, null);
    assert.equal((await post('/report', { report: ' ' })).status, 400);
    assert.equal((await post('/report/moment', 'rubbish')).status, 400);

    // what is no text must not bring the server down
    const odd = { toString: 1 };
    await post('/report', 'null'); await post('/report', { report: odd });
    await post('/report/moment', { playerId: odd, conn: odd, page: odd });
    await post('/client-error', { message: odd }); await post('/client-error', { message: 'x', page: odd, stack: odd });
    a.send('story', { action: odd, id: odd }); a.send('cheat', { action: odd }); a.send('chat', { text: odd });
    await post('/reports/comment', { id: odd, text: odd }); await post('/reports/review', { id: odd });
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(p.exitCode, null, out);

    const all = await (await fetch(`http://localhost:${port}/reports`)).text();
    assert.equal(JSON.parse(all).length, 3); assert.doesNotMatch(all, /geheim|"secret"/);
    const shown = spawnSync(process.execPath, ['scripts/reports.mjs', 'show', s.id], { encoding: 'utf8', cwd: new URL('..', import.meta.url), env: { ...process.env, REPORTS_DIR } }).stdout;
    assert.match(shown, /goal 1 /); assert.match(shown, /it hangs/);

    assert.equal((await post('/client-error', { page: 'menu', kind: 'error', message: 'boom', stack: 'Error: boom\n    at x (a.js:1:2)' })).status, 200);
    assert.equal((await post('/client-error', 'rubbish')).status, 400);
    const errors = (await readFile(join(dir, 'errors.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(errors.length, 2); assert.match(errors[1].stack, /at x/); assert.ok(errors[1].commit);
    assert.equal((await readdir(join(REPORTS_DIR, 'open'))).length, 3, 'an error is no report');
    a.ws.terminate(); b.ws.terminate(); c.ws.terminate();
  } finally { if (p.exitCode === null) { p.kill('SIGTERM'); await once(p, 'exit'); } await rm(dir, { recursive: true, force: true }); }
});
