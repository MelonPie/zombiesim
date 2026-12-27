// The whole server with two connected players: the map started over, the saves afterwards, and a restart (#67).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, readFile, readdir } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { once } from 'node:events';
import WebSocket from 'ws';

const read = async (p) => JSON.parse(await readFile(p, 'utf8'));
const until = async (f, what, ms = 60000) => { const end = Date.now() + ms; for (;;) { const v = f(); if (v) return v; if (Date.now() > end) throw new Error(`waited in vain for ${what}`); await new Promise((r) => setTimeout(r, 25)); } };

async function start(dir, port) {
  const p = spawn(process.execPath, ['server/index.js'], {
    cwd: new URL('..', import.meta.url), stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: port, WORLD_FILE: join(dir, 'world.json'), PLAYERS_FILE: join(dir, 'players.json'), LOG_DIR: dir, STORY_DIR: join(dir, 'stories'), LONGSIM_DIR: join(dir, 'longsim') },
  });
  let out = ''; p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
  try { await until(() => out.includes('listening') || (p.exitCode !== null && Promise.reject(new Error(out))), `the server: ${out}`); } catch (e) { p.kill('SIGKILL'); throw e; }
  return { p, stop: async () => { if (p.exitCode === null) { p.kill('SIGTERM'); await once(p, 'exit'); } } };
}
function player(port, name) {
  const ws = new WebSocket(`ws://localhost:${port}/ws?token=t-${name}&name=${name}&mode=survival`), got = { welcome: [], chat: [], state: 0 };
  ws.on('message', (raw) => { const m = JSON.parse(raw); if (m.t === 'state') got.state++; else got[m.t]?.push?.(m); });
  return { ws, got, send: (t, m) => ws.send(JSON.stringify({ t, ...m })) };
}

test('everybody is in the new world, and it is the one saved from then on', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'zs-server-')), port = 20000 + (process.pid % 20000);
  let s;
  try {
    s = await start(dir, port);
    const a = player(port, 'Ann'), b = player(port, 'Bob');
    await until(() => a.got.welcome.length && b.got.welcome.length, 'both to join');
    a.send('chat', { text: 'romero' });
    await until(() => a.got.chat.some((m) => m.cheats?.startOver), 'the menu');
    a.send('cheat', { action: 'gear' }); // also fills the stash
    a.send('cheat', { action: 'startOver', map: 'same', word: 'RESET' });
    await until(() => a.got.welcome.length === 2 && b.got.welcome.length === 2, 'the new world');
    const [was, now] = b.got.welcome;
    assert.equal(now.seed, was.seed); assert.ok(now.layout.born && !was.layout.born); assert.ok(!now.global.wood);
    assert.ok(a.got.welcome[1].belt.some((x) => x?.id === 'rifle'), 'the gear came along');
    const seen = b.got.state; await until(() => b.got.state > seen + 3, 'the new world to go on');
    a.send('cheat', { action: 'startOver', map: 'other', word: 'RESET' });
    await until(() => b.got.welcome.length === 3, 'the other map');
    const last = b.got.welcome[2]; assert.notEqual(last.seed, was.seed);
    b.send('input', { seq: 1 });
    const late = player(port, 'Cleo'); await until(() => late.got.welcome.length && late.got.chat.length, 'somebody who joins later'); // the chat is a message of its own
    assert.equal(late.got.welcome[0].layout.born, last.layout.born);
    assert.ok(late.got.chat[0].lines.some((l) => l.text.startsWith('Ann started')));
    await s.stop();
    const saved = await read(join(dir, 'world.json')), files = (await readdir(dir)).filter((f) => /^world\.\d/.test(f));
    assert.equal(saved.seed, last.seed); assert.equal(saved.born, last.layout.born); assert.equal(files.length, 2);
    assert.ok((await read(join(dir, 'players.json')))['t-Ann'].belt.some((x) => x?.id === 'rifle'));
    s = await start(dir, port);
    const again = player(port, 'Bob'); await until(() => again.got.welcome.length, 'the restarted server');
    assert.equal(again.got.welcome[0].layout.born, last.layout.born);
    again.ws.terminate();
  } finally { await s?.stop(); await rm(dir, { recursive: true, force: true }); }
});
