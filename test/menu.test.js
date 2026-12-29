// The main menu (#56): addresses of the pages, the profile made without a game, who is asked for a name.

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.PLAYERS_FILE = join(mkdtempSync(join(tmpdir(), 'menu-')), 'players.json');
const { answerProfile, claim } = await import('../server/accounts.js');
const { pageOf, OPEN_PAGES, LOCKED_PAGES } = await import('../server/pages.js');
const { enter } = await import('../client/menu/enter.js');

const viteConfig = readFileSync(new URL('../vite.config.js', import.meta.url), 'utf8');

test('every page has its address', () => {
  assert.equal(pageOf('/'), '/index.html');
  for (const p of ['survival', 'story', 'llmzombie', 'debug', 'bugs', 'credits', 'battle', 'longsim', 'survivors', 'pathdebug', 'llm', 'settings', 'login']) {
    assert.equal(pageOf(`/${p}`), `/${p}.html`);
    assert.equal(pageOf(`/${p}/`), `/${p}.html`);
    assert.ok(existsSync(new URL(`../client/${p}.html`, import.meta.url)), p);
    assert.match(viteConfig, new RegExp(`client/${p}\\.html`));
  }
  assert.equal(pageOf('/music'), '/settings.html'); // what it was before (#84)
  assert.equal(pageOf('/models/x.glb'), '/models/x.glb');
});

test('open or locked, every page of the server is a page of the client', () => {
  for (const p of [...OPEN_PAGES, ...LOCKED_PAGES]) {
    assert.ok(existsSync(new URL(`../client/${p}.html`, import.meta.url)), p);
    assert.match(viteConfig, new RegExp(`client/${p}\\.html`));
  }
});

test('every page hears of its errors before anything else runs (#74)', async () => {
  const { default: config } = await import('../vite.config.js');
  const plugin = config.plugins.find((p) => p.name === 'errors-first');
  plugin.configResolved({ base: '/zombiesim/' });
  const [tag] = plugin.transformIndexHtml();
  assert.equal(tag.tag, 'script'); assert.match(tag.attrs.src, /^\/zombiesim\/errors\.js/); assert.equal(tag.injectTo, 'head-prepend'); assert.ok(!tag.attrs.type);
  assert.ok(existsSync(new URL('../client/public/errors.js', import.meta.url)));
  assert.ok(config.server.proxy['/client-error'] && config.build.sourcemap);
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

test('who sees the menu and who is asked for a name', async () => {
  const says = (a) => async () => a, dead = async () => { throw new Error('offline'); };
  assert.deepEqual(await enter(says({ name: 'Mara' }), null), { view: 'menu', name: 'Mara' });
  assert.deepEqual(await enter(says({ name: 'Mara' }), 'Old'), { view: 'menu', name: 'Mara' });
  assert.deepEqual(await enter(says({ error: 'no-name' }), null), { view: 'name' });
  assert.deepEqual(await enter(says({ error: 'name-taken' }), 'Mara'), { view: 'name', say: 'That username is already taken on another device.' });
  assert.deepEqual(await enter(says({ error: 'bad-request' }), 'Mara'), { view: 'name', say: 'Could not log in — pick a username.' });
  assert.deepEqual(await enter(dead, 'Mara'), { view: 'menu', name: 'Mara' });
  assert.deepEqual(await enter(dead, null), { view: 'name', say: 'The server does not answer. Try again in a moment.' });
});

test('the modes to show come along with every answer', async () => {
  const says = (a) => async () => a;
  assert.deepEqual(await enter(says({ name: 'Mara', modes: ['story'] }), null), { view: 'menu', name: 'Mara', modes: ['story'] });
  assert.deepEqual(await enter(says({ error: 'no-name', modes: [] }), null), { view: 'name', modes: [] });
  assert.deepEqual((await enter(says({ error: 'name-taken', modes: ['story'] }), 'Mara')).modes, ['story']);
});

test('every mode has a way back to the menu', () => {
  const page = (p) => readFileSync(new URL(`../client/${p}.html`, import.meta.url), 'utf8');
  for (const p of ['survival', 'llmzombie', 'story']) assert.match(page(p), /<a id="menu-link"[^>]*>Main menu<\/a>/, p);
});
