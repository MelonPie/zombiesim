// The whole server: only who stands in a base hears what is stored there (#68), and the starting gear only comes from the Romero menu (#83).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, readFile, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { once } from 'node:events';
import WebSocket from 'ws';
import { survivalWorld } from '../server/startOver.js';

const until = async (f, what, ms = 15000) => { const end = Date.now() + ms; for (;;) { const v = f(); if (v) return v; if (Date.now() > end) throw new Error(`waited in vain for ${what}`); await new Promise((r) => setTimeout(r, 25)); } };
async function start(dir, port) {
  const p = spawn(process.execPath, ['server/index.js'], {
    cwd: new URL('..', import.meta.url), stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: port, WORLD_FILE: join(dir, 'world.json'), PLAYERS_FILE: join(dir, 'players.json'), LOG_DIR: dir, STORY_DIR: join(dir, 'stories'), LONGSIM_DIR: join(dir, 'longsim') },
  });
  let out = ''; p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
  try { await until(() => out.includes('listening') || (p.exitCode !== null && Promise.reject(new Error(out))), `the server: ${out}`, 60000); } catch (e) { p.kill('SIGKILL'); throw e; }
  return { p, stop: async () => { if (p.exitCode === null) { p.kill('SIGTERM'); await once(p, 'exit'); } } };
}
function player(port, name) {
  const ws = new WebSocket(`ws://localhost:${port}/ws?token=t-${name}&name=${name}&mode=survival`), got = { welcome: [], inventory: [], chat: [], events: [], me: null, raw: [] };
  ws.on('message', (raw) => {
    const m = JSON.parse(raw); got.raw.push(String(raw));
    if (m.t === 'state') { got.me = m.players.find((p) => p.id === got.welcome.at(-1)?.id) || got.me; got.events.push(...m.events); } else got[m.t]?.push?.(m);
  });
  return { ws, got, view: () => got.inventory.filter((m) => m.global).at(-1), send: (t, m) => ws.send(JSON.stringify({ t, ...m })) };
}

test('contents go to whoever is inside, and to nobody else', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'zs-stash-')), port = 40000 + (process.pid % 20000);
  let s;
  try {
    // newcomers begin in the first safe house: there is a base round it, with a chest
    const w = survivalWorld(20260), b = w.buildings[w.safeSpawnBuildings[0]];
    const put = (id, type, more) => w.structures.set(id, { id, type, x: b.pos.x, z: b.pos.z, rot: 0, hp: 100, buildingId: null, ...more });
    put('s9001', 'base', { name: 'Home' }); put('s9002', 'chest', { x: b.pos.x + 9, z: b.pos.z + 9, items: [['hide', 13]] });
    await writeFile(join(dir, 'world.json'), JSON.stringify(w.snapshot()));
    await writeFile(join(dir, 'players.json'), JSON.stringify({ 't-Bob': { username: 'Bob', geared: true } })); // from when there was a button for it
    s = await start(dir, port);
    const ann = player(port, 'Ann'), bob = player(port, 'Bob');
    for (const p of [ann, bob]) {
      await until(() => p.view()?.base, 'both in the base');
      assert.deepEqual(p.got.welcome[0].global, {}); assert.equal(p.view().base.name, 'Home');
      assert.deepEqual([p.view().global, p.view().places], [{ hide: 13 }, { used: 1, total: 24 }]);
    }
    // Bob flies out of the area
    bob.send('chat', { text: 'romero' }); await until(() => bob.got.chat.some((m) => m.cheats), 'the menu'); bob.send('cheat', { action: 'fly' });
    const end = Date.now() + 40000; let seq = 0;
    while (bob.view().base && Date.now() < end) { bob.send('input', { seq: seq++, move: { x: 0, z: 1 }, sprint: true, yaw: 0, pitch: 0 }); await new Promise((r) => setTimeout(r, 50)); }
    assert.deepEqual([bob.view().base, bob.view().global, bob.view().places], [null, {}, null]);
    const from = bob.got.raw.length;
    // an old page still asks the way its button did: nothing comes of it. The menu gives it, as often as one likes
    const wood = () => ann.got.inventory.filter((m) => m.player).at(-1)?.player.wood || 0, gear = () => ann.got.chat.filter((m) => JSON.stringify(m).includes('Starting gear added.')).length;
    ann.send('starterGear', {}); ann.send('chat', { text: 'romero' }); await until(() => ann.got.chat.some((m) => m.cheats), 'the menu of Ann');
    await new Promise((r) => setTimeout(r, 300)); assert.equal(wood(), 0, 'no gear without the menu');
    for (const n of [1, 2]) { ann.send('cheat', { action: 'gear' }); await until(() => gear() === n && wood() === 99, `the gear, time ${n}`); }
    assert.deepEqual(ann.view().global, { hide: 13 }, 'no chest is filled');
    ann.send('beltMove', { from: { zone: 'player', id: 'wood' }, to: { zone: 'global' }, qty: 40 });
    await until(() => ann.view().global.wood === 40, 'the wood in the chest'); await new Promise((r) => setTimeout(r, 300));
    assert.ok(!bob.got.raw.slice(from).some((r) => r.includes('"hide"') || r.includes('"wood":')), 'Bob hears nothing of it');
    await s.stop();
    const saved = JSON.parse(await readFile(join(dir, 'players.json'), 'utf8'));
    assert.ok(!('geared' in saved['t-Bob'])); assert.equal(saved['t-Ann'].inventory.wood, 59);
  } finally { await s?.stop(); await rm(dir, { recursive: true, force: true }); }
});
