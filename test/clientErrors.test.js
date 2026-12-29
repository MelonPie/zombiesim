// Errors in the browser come to the server by themselves (#74): client/public/errors.js sends them,
// server/clientErrors.js keeps them, scripts/errors.mjs reads them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, statSync, existsSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ErrorLog, LIMIT } from '../server/clientErrors.js';

const source = readFileSync(new URL('../client/public/errors.js', import.meta.url), 'utf8');
// A page with nothing but the script on it.
function page({ path = '/zombiesim/story' } = {}) {
  const on = {}, sent = [], said = [];
  const window = { addEventListener: (k, f, capture) => { on[k] = { f, capture }; } };
  const c = { error: (...a) => said.push(a) };
  vm.runInNewContext(source, {
    window, console: c, Error, URL, JSON, String, location: { pathname: path, href: `https://x.de${path}?token=geheim` },
    document: { currentScript: { src: 'https://x.de/zombiesim/errors.js?v=1' } },
    fetch: (url, o) => { sent.push({ url: String(url), ...JSON.parse(o.body) }); return Promise.reject(new Error('offline')); },
  });
  return { on, sent, said, console: c, throws: (e) => on.error.f({ message: `Uncaught ${e}`, error: e, filename: 'a.js', lineno: 3, colno: 9 }) };
}

test('an error thrown in every frame is sent once, with its stack', async () => {
  const p = page();
  for (let i = 0; i < 300; i++) { const e = new TypeError(`no mesh ${i}`); e.stack = `TypeError: no mesh ${i}\n    at frame (a.js:3:9)`; p.throws(e); }
  assert.equal(p.sent.length, 1);
  assert.equal(p.sent[0].url, 'https://x.de/zombiesim/client-error');
  assert.match(p.sent[0].message, /no mesh 0/); assert.match(p.sent[0].stack, /at frame/); assert.equal(p.sent[0].page, 'story'); assert.equal(p.sent[0].line, 3);
});
test('rejections, console.error and a script that does not load count as well', () => {
  const p = page();
  p.on.unhandledrejection.f({ reason: new Error('late') });
  p.on.unhandledrejection.f({ reason: 'just words' });
  p.console.error('shader:', new Error('bad'));
  assert.ok(p.on.error.capture, 'a failed script only shows while capturing');
  p.on.error.f({ target: { tagName: 'SCRIPT', src: 'https://x.de/assets/gone.js' } });
  p.on.error.f({ target: { tagName: 'IMG', src: 'x.png' } });
  assert.deepEqual(p.sent.map((s) => s.kind), ['rejection', 'rejection', 'console', 'load']);
  assert.match(p.sent[0].stack, /late/); assert.match(p.sent[2].message, /shader: .*bad/); assert.equal(p.said.length, 1);
});
test('a page with a hundred different errors stops after a few, and nothing in here throws', () => {
  const p = page();
  for (let i = 0; i < 100; i++) p.throws(new Error('x'.repeat(i + 1)));
  assert.ok(p.sent.length >= 5 && p.sent.length <= 10);
  const q = page();
  q.on.error.f({}); q.on.unhandledrejection.f({}); q.console.error(Object.create(null), { get message() { throw new Error('no'); } });
});

const dirs = [];
process.on('exit', () => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const log = (more = {}) => { const dir = mkdtempSync(join(tmpdir(), 'zs-errors-')); dirs.push(dir); return { dir, l: new ErrorLog({ dir, commit: 'abc', ...more }) }; };
const lines = (dir) => (existsSync(join(dir, 'errors.jsonl')) ? readFileSync(join(dir, 'errors.jsonl'), 'utf8').trim().split('\n').map((s) => JSON.parse(s)) : []);

test('what arrives is kept with the commit, cut to size and without a login', async () => {
  const { dir, l } = log();
  assert.equal(await l.add({ page: 'story', kind: 'error', message: 'a wss://x/ws?token=geheim&name=Ann', stack: `s ${'y'.repeat(20000)}`, line: 3, evil: 1 }, 'ip1'), true);
  const [e] = lines(dir);
  assert.equal(e.page, 'story'); assert.equal(e.commit, 'abc'); assert.equal(e.line, 3); assert.ok(e.date); assert.equal(e.evil, undefined);
  assert.ok(e.stack.length <= 6000); assert.doesNotMatch(JSON.stringify(e), /geheim/);
  for (const bad of [null, 5, [], {}, { message: '' }]) assert.equal(await l.add(bad, 'ip1'), false);
  assert.equal(lines(dir).length, 1);
});
test('each connection only gets so many, and after a while some more', async () => {
  let t = 1000;
  const { dir, l } = log({ now: () => t });
  for (let i = 0; i < LIMIT.EACH + 5; i++) await l.add({ message: `m${i}` }, 'ip1');
  assert.equal(lines(dir).length, LIMIT.EACH);
  assert.equal(await l.add({ message: 'x' }, 'ip2'), true);
  t += LIMIT.WINDOW + 1;
  assert.equal(await l.add({ message: 'x' }, 'ip1'), true);
});
test('the file does not grow without end', async () => {
  let ip = 0;
  const { dir, l } = log({ maxBytes: 5000 });
  for (let i = 0; i < 60; i++) await l.add({ message: 'm'.repeat(300) }, `ip${ip++}`);
  assert.ok(statSync(join(dir, 'errors.jsonl')).size < 6000); assert.ok(statSync(join(dir, 'errors.jsonl.1')).size < 6000);
});
test('the script lists each error once with its count, and shows the stack', async () => {
  const { dir, l } = log();
  await l.add({ page: 'story', message: 'no mesh 1', stack: 'at frame (a.js:3:9)', line: 3 }, 'a');
  await l.add({ page: 'story', message: 'no mesh 2', stack: 'at frame (a.js:3:9)', line: 3 }, 'b');
  await l.add({ page: 'menu', message: 'other' }, 'b');
  const run = (...a) => spawnSync(process.execPath, ['scripts/errors.mjs', ...a], { encoding: 'utf8', cwd: new URL('..', import.meta.url), env: { ...process.env, LOG_DIR: dir } }).stdout;
  const list = run('list');
  assert.match(list, /2x.*story.*no mesh/); assert.match(list, /1x.*menu.*other/);
  const id = list.match(/^(\w+)\s+2x/m)[1];
  assert.match(run('show', id), /at frame/);
  writeFileSync(join(dir, 'errors.jsonl'), '{broken\n', { flag: 'a' });
  assert.match(run('list'), /other/);
});
