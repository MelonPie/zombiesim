// Crews of players over the wire (#77): the real server and its players, as in startOver.server.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { once } from 'node:events';
import WebSocket from 'ws';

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
function player(port, name, mode = 'survival') {
  const ws = new WebSocket(`ws://localhost:${port}/ws?token=t-${name}&name=${name}&mode=${mode}`), got = { welcome: [], chat: [], failed: [], news: [], clan: 0, state: 0, view: null };
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.t === 'state') got.state++;
    else if (m.t === 'clan') { got.clan++; if (m.view) got.view = m.view; if (m.failed) got.failed.push(m.failed); if (m.news) got.news.push(...m.news); } else got[m.t]?.push?.(m);
  });
  const send = (t, m) => ws.send(JSON.stringify({ t, ...m }));
  return { ws, got, send, clan: (action, more) => send('clan', { action, ...more }) };
}
const members = (p) => p.got.view?.clan?.members.map((m) => m.name + (m.leader ? '*' : '') + (m.online ? '' : ' off')).join(' ');

test('founding, inviting, kicking, a second page, a restart and a new map', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'zs-clans-')), port = 40000 + (process.pid % 20000);
  let s;
  try {
    s = await start(dir, port);
    const a = player(port, 'Ann'), b = player(port, 'Bob'), c = player(port, 'Cleo');
    await until(() => [a, b, c].every((p) => p.got.view?.others.length === 2), 'everybody to see the others');
    assert.equal(a.got.welcome[0].clans, true); assert.equal(a.got.welcome[0].name, 'Ann');

    a.clan('found', { name: 'Mill  Lane', who: 'Bob' }); await until(() => members(a) === 'Ann*', 'the crew');
    a.clan('invite', { name: 'Bob' });
    const inv = await until(() => b.got.view.invites[0], 'the invitation'); assert.equal(inv.from, 'Ann'); assert.equal(inv.name, 'Mill Lane');
    b.clan('accept', { id: inv.id }); await until(() => members(a) === 'Ann* Bob' && members(b) === 'Ann* Bob', 'both to see it');
    c.clan('kick', { name: 'Bob' }); await until(() => c.got.failed.length, 'the refusal'); assert.equal(members(b), 'Ann* Bob');

    const a2 = player(port, 'Ann'); await until(() => members(a2) === 'Ann* Bob', 'the second page'); assert.deepEqual(a2.got.view, a.got.view);
    a2.clan('leader', { name: 'Bob' }); await until(() => members(a) === 'Ann* Bob*' && members(a2) === 'Ann* Bob*', 'both pages');
    b.clan('stepDown'); await until(() => members(a) === 'Ann* Bob', 'the step down'); a2.ws.close();

    for (const m of [{}, { action: '__proto__' }, { action: 'found', name: { a: 1 } }, { action: 'invite', name: 'y'.repeat(10000) }, { action: 'accept', id: {} }, { action: 'kick' }]) c.send('clan', m);
    await until(() => c.got.failed.length === 5, 'the refusals'); assert.equal(c.got.view.clan, null);
    const seen = c.got.state; await until(() => c.got.state > seen + 3, 'the server to go on');
    const quiet = a.got.clan; await new Promise((r) => setTimeout(r, 2500)); assert.equal(a.got.clan, quiet, 'nothing new, nothing sent');

    a.clan('kick', { name: 'Bob' }); await until(() => b.got.view.clan === null && b.got.news.length, 'Bob to hear of it');
    a.clan('invite', { name: 'Cleo' }); await until(() => c.got.view.invites[0], 'the next one'); c.clan('accept', { id: inv.id }); await until(() => members(a) === 'Ann* Cleo', 'Cleo');
    c.ws.close(); await until(() => members(a) === 'Ann* Cleo off', 'Cleo to be gone');
    a.clan('kick', { name: 'Cleo' }); await until(() => members(a) === 'Ann*', 'the kick');
    await s.stop(); s = await start(dir, port);

    const a3 = player(port, 'Ann'), c2 = player(port, 'Cleo');
    await until(() => members(a3) === 'Ann*' && c2.got.view, 'the crew after the restart');
    await until(() => c2.got.news.length, 'the news'); assert.deepEqual(c2.got.news, ['You are no longer in Mill Lane.']);
    a3.clan('invite', { name: 'Cleo' }); await until(() => c2.got.view.invites.length, 'an open invitation');
    a3.send('chat', { text: 'romero' }); await until(() => a3.got.chat.some((m) => m.cheats?.startOver), 'the menu');
    a3.send('cheat', { action: 'startOver', map: 'same', word: 'RESET' });
    await until(() => a3.got.welcome.length === 2 && a3.got.view.clan === null && !c2.got.view.invites.length, 'the new world without it');
    c2.clan('accept', { id: inv.id }); await until(() => c2.got.failed.length, 'the refusal in the new world');

    const h = player(port, 'Zoe', 'horde'); await until(() => h.got.welcome.length && h.got.state > 3, 'the horde'); h.clan('found', { name: 'X' });
    const then = h.got.state; await until(() => h.got.state > then + 20, 'some time'); assert.equal(h.got.clan, 0); assert.ok(!h.got.welcome[0].clans);
    for (const p of [a, b, a3, c2, h]) p.ws.terminate();
  } finally { await s?.stop(); await rm(dir, { recursive: true, force: true }); }
});
