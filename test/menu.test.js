// The main menu (#56): addresses of the pages, the profile made without a game, who is asked for a name.

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.PLAYERS_FILE = join(mkdtempSync(join(tmpdir(), 'menu-')), 'players.json');
const { answerProfile, claim } = await import('../server/accounts.js');
const { pageOf } = await import('../server/pages.js');

const viteConfig = readFileSync(new URL('../vite.config.js', import.meta.url), 'utf8');

test('every page has its address', () => {
  assert.equal(pageOf('/'), '/index.html');
  for (const p of ['survival', 'story', 'llmzombie', 'debug', 'bugs', 'credits', 'battle', 'longsim', 'survivors', 'pathdebug', 'llm']) {
    assert.equal(pageOf(`/${p}`), `/${p}.html`);
    assert.equal(pageOf(`/${p}/`), `/${p}.html`);
    assert.ok(existsSync(new URL(`../client/${p}.html`, import.meta.url)), p);
    assert.match(viteConfig, new RegExp(`client/${p}\\.html`));
  }
  assert.equal(pageOf('/models/x.glb'), '/models/x.glb');
});

test('the menu makes the profile the games use', () => {
  const ask = (o) => answerProfile(JSON.stringify(o));
  assert.deepEqual(ask({ token: 'a' }), { error: 'no-name' });
  assert.deepEqual(ask({ token: 'a', name: ' Mara ' }), { name: 'Mara' });
  assert.deepEqual(ask({ token: 'a' }), { name: 'Mara' }); // known by the token alone
  assert.deepEqual(ask({ token: 'a', name: 'Other' }), { name: 'Mara' }); // the server's name counts
  assert.deepEqual(ask({ token: 'b', name: 'mara' }), { error: 'name-taken' });
  assert.equal(claim('a', '').profile.username, 'Mara'); // what a game gets
});

test('rubbish is answered, not thrown', () => {
  for (const b of ['', '{', 'null', '5', '[]', '{"token":null}']) assert.ok(answerProfile(b).error, b);
});
