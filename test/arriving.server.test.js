// The real server and somebody who still looks at the loading screen (#79).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { once } from 'node:events';
import WebSocket from 'ws';
import { loginCookie } from '../server/debugLock.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, what, ms = 60000) => { const end = Date.now() + ms; for (;;) { const v = f(); if (v) return v; if (Date.now() > end) throw new Error(`waited in vain for ${what}`); await sleep(25); } };
async function start(dir, port) {
  const p = spawn(process.execPath, ['server/index.js'], {
    cwd: new URL('..', import.meta.url), stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: port, WORLD_FILE: join(dir, 'world.json'), PLAYERS_FILE: join(dir, 'players.json'), LOG_DIR: dir, STORY_DIR: join(dir, 'stories'), LONGSIM_DIR: join(dir, 'longsim') },
  });
  let out = ''; p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
  try { await until(() => out.includes('listening') || (p.exitCode !== null && Promise.reject(new Error(out))), 'the server'); } catch (e) { p.kill('SIGKILL'); throw e; }
  return { stop: async () => { if (p.exitCode === null) { p.kill('SIGTERM'); await once(p, 'exit'); } } };
}
function player(port, name, mode, arriving) {
  const ws = new WebSocket(`ws://localhost:${port}/ws?token=t-${name}&name=${name}&mode=${mode}${arriving ? '&arriving=1' : ''}`, { headers: { cookie: loginCookie().split(';')[0] } }), p = { ws, id: null, state: null, story: 0 };
  ws.on('message', (raw) => { const m = JSON.parse(raw); if (m.t === 'welcome' || m.t === 'respawn') p.id = m.id; if (m.t === 'state') p.state = m; if (m.t === 'story') p.story++; });
  p.send = (t, m) => ws.send(JSON.stringify({ t, ...m }));
  p.me = () => p.state?.players.find((o) => o.id === p.id);
  p.wave = () => p.state?.wave?.t;
  p.walk = async (x, z, s = 1) => { // how far they get
    const from = { ...p.me() };
    for (let i = 0; i < s * 20; i++) { p.send('input', { seq: i, move: { x, z }, yaw: 0, pitch: 0 }); await sleep(50); }
    p.send('input', { seq: 0, move: { x: 0, z: 0 }, yaw: 0, pitch: 0 });
    const to = p.me(); return Math.hypot(to.x - from.x, to.z - from.z);
  };
  p.free = async () => { let best = 0; for (const [x, z] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) if ((best = Math.max(best, await p.walk(x, z))) > 0.5) break; return best; };
  return p;
}

test('arriving, until one enters', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'zs-arriving-')), port = 20000 + ((process.pid + 7) % 20000);
  let s;
  try {
    s = await start(dir, port);
    const a = player(port, 'Ann', 'survival', true);
    await until(() => a.me(), 'Ann');
    assert.equal(a.me().arriving, 1);
    for (const [x, z] of [[1, 0], [0, 1]]) assert.ok(await a.walk(x, z) < 0.01, 'nothing moves them');
    a.send('enter');
    await until(() => !a.me().arriving, 'the mark to go');
    assert.ok(await a.free() > 0.5, 'now they walk');

    const old = player(port, 'Old', 'survival', false); // a page from before
    await until(() => old.me(), 'Old');
    assert.ok(!('arriving' in old.me()));
    assert.ok(await old.free() > 0.5);

    const b = player(port, 'Bob', 'horde', true);
    await until(() => b.me(), 'Bob');
    const t = b.wave(), y = b.me().y;
    await sleep(3000);
    assert.equal(b.wave(), t, 'the countdown stands still');
    b.send('enter');
    await until(() => b.wave() !== undefined, 'the countdown');
    const from = b.wave();
    await until(() => b.wave() < from, 'the countdown to go on', 3000);
    assert.ok(Math.abs(b.me().y - y) < 0.5, `${y} and then ${b.me().y}`);
    const c = player(port, 'Cleo', 'horde', true);
    await until(() => c.me(), 'Cleo');
    assert.equal(c.me().arriving, 1);
    const then = c.wave();
    await until(() => c.wave() < then, 'the countdown to go on for whoever plays', 3000);

    const d = player(port, 'Dora', 'story', true);
    await until(() => d.me() && d.story, 'the story');
    assert.equal(d.me().arriving, 1);
    d.send('enter');
    await until(() => !d.me().arriving, 'Dora to enter');

    const watcher = player(port, 'Eve', 'survivors', true); // only the three modes have the screen
    await until(() => watcher.me(), 'Eve');
    assert.ok(!('arriving' in watcher.me()));
    for (const p of [a, old, b, c, d, watcher]) p.ws.terminate();
  } finally { await s?.stop(); await rm(dir, { recursive: true, force: true }); }
});
