// scripts/deploy.sh: only commits, never backwards. Dry runs in a repository of their own, with a
// stand-in for ssh, so nothing here can reach the real server.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/deploy.sh', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'deploy-'));
after(() => rmSync(dir, { recursive: true, force: true }));

const repo = join(dir, 'repo'), prod = join(dir, 'prod'), ssh = join(dir, 'ssh');
mkdirSync(join(repo, 'scripts'), { recursive: true });
mkdirSync(prod);
if (existsSync(script)) copyFileSync(script, join(repo, 'scripts/deploy.sh'));
writeFileSync(ssh, '#!/bin/sh\n[ -n "$SSH_DOWN" ] && exit 255\nshift\nexec sh -c "$*"\n');
chmodSync(ssh, 0o755);
writeFileSync(join(dir, 'docker'), '#!/bin/sh\n[ -z "$BUILD_FAILS" ]\n');
chmodSync(join(dir, 'docker'), 0o755);
writeFileSync(join(dir, 'up.html'), 'ok');
const UP = `file://${join(dir, 'up.html')}`, DOWN = `file://${join(dir, 'nothing.html')}`;
const revision = () => readFileSync(join(prod, 'REVISION'), 'utf8').trim();
const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: 'pipe' }).trim();
git('init', '-q', '-b', 'main');
git('config', 'user.name', 't');
git('config', 'user.email', 't@example.com');
const commit = (name) => {
  writeFileSync(join(repo, name), name);
  git('add', '-A');
  git('commit', '-q', '-m', name);
  return git('rev-parse', 'HEAD');
};
const old = commit('one.js');
commit('two.js');
git('checkout', '-q', '-b', 'other', old);
const ahead = commit('theirs.js');
git('checkout', '-q', 'main');

function deploy({ revision, args = [], env = {}, real = false }) {
  rmSync(join(prod, 'REVISION'), { force: true });
  if (revision) writeFileSync(join(prod, 'REVISION'), `${revision}\n`);
  const r = spawnSync('bash', [join(repo, 'scripts/deploy.sh'), ...(real ? [] : ['--dry-run']), ...args], { encoding: 'utf8',
    env: { ...process.env, DEPLOY_HOST: '', DEPLOY_DIR: prod, DEPLOY_SSH: ssh, DEPLOY_WAIT: '0', PATH: `${dir}:${process.env.PATH}`, ...env } });
  return { code: r.status, out: r.stdout + r.stderr };
}

test('refuses when prod is ahead', () => {
  const r = deploy({ revision: ahead });
  assert.equal(r.code, 3, r.out);
  assert.match(r.out, new RegExp(ahead.slice(0, 7)));
});
test('refuses an unknown commit', () => assert.equal(deploy({ revision: 'a'.repeat(40) }).code, 3));
test('refuses without a revision', () => assert.equal(deploy({}).code, 3));
test('--first accepts a missing revision', () => {
  const r = deploy({ args: ['--first'] });
  assert.equal(r.code, 0, r.out);
});
test('--first does not overrule a revision that is there', () =>
  assert.equal(deploy({ revision: ahead, args: ['--first'] }).code, 3));
test('goes ahead from an ancestor, and a dry run changes nothing', () => {
  const r = deploy({ revision: old });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /two\.js/);
  assert.equal(existsSync(join(prod, 'two.js')), false);
});
test('an unreachable host is not a missing revision', () => {
  const { code } = deploy({ args: ['--first'], env: { SSH_DOWN: '1' } });
  assert.ok(code !== 0 && code !== 3, `exit ${code}`);
});
test('uncommitted files stay here', () => {
  writeFileSync(join(repo, 'half.js'), 'half done');
  const r = deploy({ revision: old });
  assert.equal(r.code, 0, r.out);
  assert.doesNotMatch(r.out, /half\.js/);
});
test('what belongs to prod is never deleted', () => {
  for (const d of ['data', 'dist', 'node_modules', 'source']) mkdirSync(join(prod, d), { recursive: true });
  writeFileSync(join(prod, '.env'), 'x');
  writeFileSync(join(prod, 'stale.js'), 'x');
  const r = deploy({ revision: old });
  assert.deepEqual(r.out.match(/^\*deleting.*$/gm).map((l) => l.split(/\s+/)[1]), ['stale.js']);
});
test('the folder on prod stays readable', () => {
  chmodSync(prod, 0o755);
  assert.doesNotMatch(deploy({ revision: old }).out, /^\.d\S*p\S* \.\/$/m);
});

// Real deploys, into the folder that stands in for prod and with a docker that does nothing.
test('a deploy copies and writes down the commit', () => {
  const r = deploy({ revision: old, real: true, env: { DEPLOY_URL: UP } });
  assert.equal(r.code, 0, r.out);
  assert.equal(revision(), git('rev-parse', 'HEAD'));
  assert.ok(existsSync(join(prod, 'two.js')));
  assert.equal(readFileSync(join(prod, 'COMMIT'), 'utf8').trim(), git('rev-parse', 'HEAD'), 'the image knows what it was built from');
  assert.equal(existsSync(join(prod, '.deploying')), false);
});
test('new code that does not answer is still what prod runs', () => {
  const r = deploy({ revision: old, real: true, env: { DEPLOY_URL: DOWN } });
  assert.equal(r.code, 1, r.out);
  assert.equal(revision(), git('rev-parse', 'HEAD'));
});
test('a failed build is a failure and changes no revision', () => {
  const r = deploy({ revision: old, real: true, env: { DEPLOY_URL: UP, BUILD_FAILS: '1' } });
  assert.equal(r.code, 1, r.out);
  assert.equal(revision(), old);
  assert.equal(existsSync(join(prod, '.deploying')), false);
});
test('two deploys do not run at once, a forgotten lock does not last', () => {
  const lock = join(prod, '.deploying');
  mkdirSync(lock);
  const r = deploy({ revision: old, real: true, env: { DEPLOY_URL: UP } });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /another deploy/);
  assert.ok(existsSync(lock), 'the lock of the other one stays');
  const hourAgo = new Date(Date.now() - 3600e3);
  utimesSync(lock, hourAgo, hourAgo);
  assert.equal(deploy({ revision: old, real: true, env: { DEPLOY_URL: UP } }).code, 0);
});
