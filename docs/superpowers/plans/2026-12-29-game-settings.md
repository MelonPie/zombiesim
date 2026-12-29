# Game settings and debug password: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a page `/settings` that decides which modes the main menu shows and what music it plays, and the password "romero" in front of all debug pages.

**Architecture:** `server/debugLock.js` knows what is locked and the cookie; `server/index.js` asks it for pages, requests and
connections. `server/gameSettings.js` keeps the hidden modes, which reach the menu in the answer to `POST /profile`.
The page `/music` becomes `/settings`.

**Tech Stack:** node `http` + `ws`, vite 5 (multi-page), plain DOM, `node:test`

**Spec:** `docs/superpowers/specs/2026-12-29-game-settings-design.md`

## Global Constraints

- Hidden means gone from the main menu only: never refuse `/survival`, `/llmzombie`, `/story` or their connections.
- Password `romero`, cookie `zs_debug`, 400 days, `HttpOnly; SameSite=Lax`, `Secure` over https.
- `/bugs`, `/credits`, `GET /asset-config`, `GET /music-config` and all of `/report…` stay open.
- The menu page imports no three.js, no `client/main.js`, no `ui/devbar.js`.
- Addresses are built with `import.meta.env.BASE_URL`, files in `public/` with `publicUrl`. `client/public/music/` stays where it is.
- Commits carry `(#84)`, never "fixes" or "closes".

## Review Focus

- `/debug.html`, `//debug.html`, `/debug/` and `/debug?x=1` are as locked as `/debug` (Task 2).
- A browser that has the page cached and sends `If-None-Match` without the cookie gets the password page, no 304 (Task 2).
- Other cookies of the same host around ours, or a broken `Cookie` header: ours is still found, nothing throws (Task 1).
- A click on `/settings` after the cookie has gone: "Not saved", the old choice is shown again, and it says to log in (Task 4).
- Name taken or no name yet, then a name that works: the menu shows the right modes then too (Task 3).

---

### Task 1: what is locked, and the cookie

**Files:** create `server/debugLock.js`, `test/debugLock.test.js`; modify `server/pages.js`, `test/menu.test.js`

**Produces:**
- `pages.js`: `OPEN_PAGES = ['survival', 'story', 'llmzombie', 'bugs', 'credits', 'login']`,
  `LOCKED_PAGES = ['settings', 'debug', 'battle', 'longsim', 'survivors', 'pathdebug', 'llm']`; `pageOf(urlPath)` as before, and `/music` gives `/settings.html`.
- `debugLock.js`: `rightPassword(p) → boolean`; `loginCookie({ prefix, https }) → string` (the whole `Set-Cookie` value);
  `loggedIn(headers) → boolean`; `lockedPage(file) → boolean` (a file name such as `debug.html`);
  `lockedRequest(method, path) → boolean`; `lockedMode(mode) → boolean`.

- [ ] **Step 1: failing test** `test/debugLock.test.js`

```js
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
```

  In `test/menu.test.js` assert `pageOf('/music') === '/settings.html'`, and leave its loop over the pages as it is: Task 4 changes that list with the files.
- [ ] **Step 2:** `node --test test/debugLock.test.js` fails: module not found.
- [ ] **Step 3: implement.** The value is the sha256 of a constant prefix plus the password, compared with `timingSafeEqual` or as strings.
  A prefix is only taken when it is a string matching `/^\/[\w/-]*$/`. Keep `music` out of both page lists.
- [ ] **Step 4:** the new test passes. `test/menu.test.js` still fails for `music` until Task 4: commit Tasks 1 to 4 locally, push only after Task 4.
- [ ] **Step 5: commit** `Debug password: what is locked, and the cookie (#84)`

### Task 2: the server asks for it

**Files:** modify `server/index.js`, `vite.config.js`; create `client/login.html`, `client/login/main.js`, `test/debugLock.server.test.js`

**Consumes:** all of Task 1.
**Produces:** `GET /debug-login` → `{ in: boolean }`; `POST /debug-login { password }` → 200 `{ ok: true }` with `Set-Cookie`, or 403 `{ ok: false }`;
locked requests → 401 `{ ok: false, error: 'locked' }`; environment variable `DIST_DIR` in place of `dist/` (for tests).

- [ ] **Step 1: failing test** `test/debugLock.server.test.js`: start the server as `test/reports.server.test.js` does, with `DIST_DIR` a
  temporary folder holding `index.html`, `login.html`, `debug.html`, `bugs.html`, `story.html`, each with its own name as its text. Assertions:

```js
for (const p of ['/debug', '/debug/', '/debug.html', '//debug.html', '/debug?x=1']) {
  const r = await get(p);                         // no cookie
  assert.equal(await r.text(), 'login', p); assert.equal(r.headers.get('cache-control'), 'no-store', p);
}
for (const p of ['bugs', 'story']) assert.equal(await (await get(`/${p}`)).text(), p);
assert.deepEqual(await (await get('/debug-login')).json(), { in: false });
assert.equal((await post('/debug-login', { password: 'wrong' })).status, 403);
assert.equal((await post('/debug-login', 'rubbish')).status, 403);
const ok = await post('/debug-login', { password: 'romero' }, { 'X-Forwarded-Prefix': '/zombiesim', 'X-Forwarded-Proto': 'https' });
assert.equal(ok.status, 200);
const set = ok.headers.get('set-cookie'); assert.match(set, /Path=\/zombiesim/); assert.match(set, /Secure/);
const cookie = set.split(';')[0];
assert.deepEqual(await (await get('/debug-login', { cookie })).json(), { in: true });
const page = await get('/debug', { cookie }); assert.equal(await page.text(), 'debug');
const again = await get('/debug', { 'if-none-match': page.headers.get('etag') }); // cached, but logged out
assert.equal(again.status, 200); assert.equal(await again.text(), 'login');
assert.equal((await get('/llm-config')).status, 401); assert.equal((await get('/llm-config', { cookie })).status, 200);
assert.equal((await post('/music-config', { choice: 'no such track' })).status, 401);
assert.equal((await post('/music-config', { choice: 'no such track' }, { cookie })).status, 400);
assert.equal((await get('/asset-config')).status, 200); assert.equal((await get('/music-config')).status, 200);
```

  `//debug.html` goes through `http.request` with `path`, `fetch` would read it as a host. Connections: `mode=survivors` without
  the cookie gets `S2C.AUTH_ERROR` with `reason: 'locked'` and is closed, and its name is still free afterwards; with the header
  `cookie` it gets a welcome; `mode=story` without it gets a welcome.
- [ ] **Step 2:** run it, it fails.
- [ ] **Step 3: implement in `server/index.js`.** `lockedRequest` is asked once, right after `/healthz`. The page check takes the
  `basename` of the final `filePath` (so every spelling is covered), before the ETag is compared, and serves `login.html` with status 200 and
  `no-store`. The connection check comes before `claim`. `https` is `x-forwarded-proto === 'https'`.
- [ ] **Step 4: the password page.** One password field with a label "Password", a button "Enter", an alert line, in the colours of
  `client/music/music.css`, no tab bar. Wrong: "Wrong password." No answer: "The server does not answer." Right: when the
  address itself is `/login` go to `BASE + 'settings'`, else `location.reload()`. Add it to `rollupOptions.input` and `/debug-login` to the proxy of vite.
- [ ] **Step 5:** both lock tests pass, and `node --test test/*.server.test.js`.
- [ ] **Step 6: commit** `Debug pages ask for the password (#84)`

### Task 3: hidden modes, and the main menu

**Files:** create `shared/menuModes.js`, `server/gameSettings.js`, `test/gameSettings.test.js`; modify `server/index.js`, `vite.config.js`,
`.gitignore`, `client/index.html`, `client/menu/main.js`, `client/menu/enter.js`, `client/menu/menu.css`, `test/menu.test.js`

**Produces:**
- `shared/menuModes.js`: `MENU_MODES = [{ id: 'survival', label: 'Survival' }, { id: 'llmzombie', label: 'Waves' }, { id: 'story', label: 'Story' }]`
- `gameSettings.js`: `readHidden(path?) → Promise<string[]>`, `writeHidden(hidden, path?)`, `validHidden(x) → boolean`,
  `shownModes(hidden) → string[]`; file `data/gameSettings.json`, or `SETTINGS_FILE`.
- `GET /game-settings` → `{ hidden }`; `POST /game-settings { hidden }` → `{ ok: true }`, or 400.
- `POST /profile` answers everything as before plus `modes: string[]`, also when there is an `error`.
- `enter(ask, stored)` hands `modes` on in each view that came from an answer; without an answer there is no `modes`.

- [ ] **Step 1: failing tests**

```js
test('hidden modes are kept, and rubbish hides nothing', async () => {
  const p = file();                                                   // as in test/music.test.js
  assert.deepEqual(await readHidden(p), []);
  await writeHidden(['story'], p); assert.deepEqual(await readHidden(p), ['story']);
  for (const s of ['{', 'null', '{}', '{"hidden":"story"}', '{"hidden":5}']) { writeFileSync(p, s); assert.deepEqual(await readHidden(p), []); }
  writeFileSync(p, '{"hidden":["story","gone"]}'); assert.deepEqual(await readHidden(p), ['story']);
});
test('what can be hidden', () => {
  for (const h of [[], ['story'], ['survival', 'llmzombie', 'story']]) assert.ok(validHidden(h));
  for (const h of [null, 'story', ['debug'], [5], ['story', 'story'], {}]) assert.ok(!validHidden(h));
  assert.deepEqual(shownModes(['llmzombie']), ['survival', 'story']); assert.deepEqual(shownModes([]), ['survival', 'llmzombie', 'story']);
});
```

  In `test/menu.test.js`, "who sees the menu": `{ name: 'Mara', modes: ['story'] }` gives `{ view: 'menu', name: 'Mara', modes: ['story'] }`,
  `{ error: 'no-name', modes: [] }` gives `{ view: 'name', modes: [] }`; the present cases without `modes` stay word for word (no key `modes: undefined`).
  In the server test of Task 2 (give it `SETTINGS_FILE`): hide `story` with the cookie, then `POST /profile` without a name has
  `modes: ['survival', 'llmzombie']` beside the error, and with a name beside the name; `/story` is still served.
- [ ] **Step 2:** run them, they fail.
- [ ] **Step 3: the server side**, written like `server/music.js`. Add `data/gameSettings.json` to `.gitignore`, `/game-settings` to the proxy of vite.
- [ ] **Step 4: the menu.** The Debug entry and the `.small` rules go. The part that makes entries and backgrounds becomes
  `build(modes)`, called at the start of every `show`; it empties `#entries` and `#backs` first and takes all of them when `modes` is undefined.
  With none left, `<p id="nothing">Nothing to play right now.</p>` is shown in the menu view in place of the entries, and nothing may read `entries[0]`.
  The first shown entry has the focus and its background.
- [ ] **Step 5:** `node --test test/gameSettings.test.js test/menu.test.js test/debugLock.server.test.js`: only the page list of `menu.test.js` still fails.
- [ ] **Step 6: commit** `Main menu shows the modes that are switched on (#84)`

### Task 4: the settings page and the tab bar

**Files:** `git mv client/music.html client/settings.html`, `git mv client/music client/settings` (with `music.css` → `settings.css`);
create `client/ui/loggedIn.js`; modify `client/settings/main.js`, `client/ui/devbar.js`, `client/credits.html`, `client/credits/main.js`,
`vite.config.js`, `test/menu.test.js`, `CLAUDE.md`

**Consumes:** `MENU_MODES`, `/game-settings`, `/music-config`, `/debug-login`.
**Produces:** `client/ui/loggedIn.js`: `export const loggedIn` (a promise of a boolean, false when the server does not answer).

- [ ] **Step 1:** in the page list of `test/menu.test.js` replace `music` by `settings` and `login`; add: every name in `OPEN_PAGES` and
  `LOCKED_PAGES` has its html file and its line in `vite.config.js`. Run it, it fails.
- [ ] **Step 2: the page.** Title "⚙ Game settings", two cards: "Main menu shows" with a checkbox for each of `MENU_MODES`, and "Menu music" with
  what `/music` had. Hint on the modes: "A hidden mode is gone from the menu; its address still works." Every click saves at once; the queue
  in `save` (one after the other, only the last answer shown) serves both cards. A failed save shows the saved state again; on 401
  it says "Not saved: log in again." with a link that reloads the page. The checkboxes are disabled until `/game-settings` has answered.
- [ ] **Step 3: the tab bar.** `⚙ Settings` (`settings.html`) comes first, `🎵 Music` goes. `bugReport` is still exported at once. Tabs and
  game buttons are filled in when `loggedIn` is there: logged in everything; not logged in Bugs, Credits, Main menu, and
  with `import.meta.env.DEV` a link "Log in" to `login.html`.
- [ ] **Step 4: the credits.** The sentence with `#viewer-link` and the links on the file names into the viewer are only made when `loggedIn` is true;
  else the file name is plain text. The credits themselves do not wait for it.
- [ ] **Step 5: `CLAUDE.md`.** In the list of pages `settings.html` and `login.html` for `music.html`; the main menu no longer has Debug; the music entry says
  `/settings`; a new entry "Game settings and the password" with: hidden is not closed; a new debug page goes into `LOCKED_PAGES`, a new
  request that changes something into `lockedRequest`, a new debug mode into `lockedMode`; the password is no real protection; in dev
  vite serves the pages, so only requests and connections are locked there.
- [ ] **Step 6:** `npm test` passes, `npm run build` runs through, `grep -rn "music\.html" client server vite.config.js` finds nothing.
- [ ] **Step 7: commit** `Game settings page (#84)`

### Task 5: try it, deploy

- [ ] **Step 1: the built server in a browser** (puppeteer recipe of the project; `SETTINGS_FILE`, `WORLD_FILE` and the others in a temporary folder):
  `/debug` asks; wrong password says so; "romero" opens the viewer; a reload and `/llm` do not ask again; `/survivors` and `/longsim` connect.
  Hide Story: gone from the menu, `/story` still starts. Hide all three: "Nothing to play right now.", no error in the console. Show them again.
  In a window without the cookie: `/bugs` and `/credits` open with the short tab bar. Look at screenshots of `/settings`, the password page and the menu.
- [ ] **Step 2: dev** (`npm run dev` and the server): "Log in" leads to the password page, afterwards the tab bar is whole and `/debug` saves.
- [ ] **Step 3: push and `scripts/deploy.sh`.** On prod: `curl -s https://kreppen.skripnik.de/zombiesim/llm-config` answers 401, the cookie carries
  `Path=/zombiesim` and `Secure`, and all three modes are in the menu. Leave every setting as it was.
