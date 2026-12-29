// The password in front of the debug pages (#84): what it covers, and the cookie.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rightPassword, loginCookie, loggedIn, lockedPage, lockedRequest, lockedMode } from '../server/debugLock.js';

const pair = loginCookie({}).split(';')[0];

test('the password', () => {
  assert.ok(rightPassword('romero')); assert.ok(rightPassword(' romero '));
  for (const p of ['', 'Romero', 'romero2', null, undefined, 5, {}, ['romero']]) assert.ok(!rightPassword(p));
});

test('the cookie', () => {
  assert.match(pair, /^zs_debug=[0-9a-f]{64}$/);
  const c = loginCookie({ prefix: '/zombiesim', https: true });
  for (const part of ['Path=/zombiesim', 'HttpOnly', 'SameSite=Lax', 'Secure', 'Max-Age=34560000']) assert.ok(c.split('; ').includes(part), part);
  assert.ok(!loginCookie({}).includes('Secure')); assert.ok(loginCookie({}).split('; ').includes('Path=/'));
  for (const prefix of ['x', '/a; Domain=b', '/a\r\nb', ['/a', '/b']]) assert.ok(loginCookie({ prefix }).split('; ').includes('Path=/'));
});

test('found among others, and rubbish is no login', () => {
  assert.ok(loggedIn({ cookie: pair })); assert.ok(loggedIn({ cookie: `a=b; ${pair}; c=%` }));
  for (const cookie of [undefined, '', ';;=', 'zs_debug', 'zs_debug=', 'zs_debug=romero', `x${pair}`, `${pair}0`]) assert.ok(!loggedIn({ cookie }), cookie);
});

test('what is locked', () => {
  for (const p of ['settings', 'debug', 'battle', 'longsim', 'survivors', 'pathdebug', 'llm']) assert.ok(lockedPage(`${p}.html`), p);
  for (const p of ['index', 'survival', 'story', 'llmzombie', 'bugs', 'credits', 'login']) assert.ok(!lockedPage(`${p}.html`), p);
  for (const m of ['pathdebug', 'survivors', 'battle', 'longsim']) assert.ok(lockedMode(m), m);
  for (const m of ['survival', 'horde', 'story']) assert.ok(!lockedMode(m), m);
  for (const [m, p] of [['GET', '/llm-config'], ['GET', '/llm-config/log'], ['POST', '/llm-config/test'], ['GET', '/longsim-data/log'], ['POST', '/music-config'],
    ['POST', '/asset-config'], ['PUT', '/asset-config'], ['GET', '/game-settings'], ['POST', '/game-settings']]) assert.ok(lockedRequest(m, p), `${m} ${p}`);
  for (const [m, p] of [['GET', '/music-config'], ['GET', '/asset-config'], ['GET', '/reports'], ['POST', '/report'], ['POST', '/reports/comment'], ['POST', '/profile'],
    ['POST', '/story-data'], ['POST', '/debug-login'], ['GET', '/']]) assert.ok(!lockedRequest(m, p), `${m} ${p}`);
});
