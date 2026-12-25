# Menu music: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** the main menu plays one of five tracks, chosen for everybody on a new debug page `/music`.

**Architecture:** `client/public/music/credits.json` is the only list of tracks. `server/music.js` keeps the choice in
`data/musicConfig.json` and answers `/music-config`, with the track to play already picked. `client/menu/music.js` plays it.

**Tech Stack:** node `http`, vite 5 (multi-page), plain DOM, `HTMLAudioElement`, `node:test`

**Spec:** `docs/superpowers/specs/2026-12-25-menu-music-design.md`

## Global Constraints

- The menu page imports no three.js, no `client/main.js`, no `ui/devbar.js`, and not `client/audio/*` either.
- Music is asked for only after `show()` has run; nothing in the menu waits for it.
- Addresses are built with `import.meta.env.BASE_URL`, files in `public/` with `publicUrl`.
- The mp3 files and `credits.json` are finished: do not encode them again.
- Choices: a track id, `random`, `none`. Default `post-rock-trailer`. localStorage key `zs_menu_music`, value `off` or absent.
- Commits carry `(#62)`.

## Review Focus

- Switched off while `play()` is still pending: it must stay silent (Task 3).
- First gesture is a click on the switch: no blip of music (Task 3).
- First gesture is Escape, which browsers do not count: the next key still starts it (Task 3).
- `data/musicConfig.json` broken, or naming a track that is gone: the default, no crash (Task 1).
- Seeking on `/music` on the built server, which knew no ranges so far (Task 2).

---

### Task 1: the choice on the server

**Files:** create `server/music.js`, `test/music.test.js`; modify `server/index.js`, `vite.config.js`, `.gitignore`

**Produces:** `TRACKS` (array from credits.json), `validChoice(c)`, `pick(choice, last, rnd = Math.random)` → id or `null`,
`readChoice(path?)`, `writeChoice(choice, path?)`.
`GET /music-config?last=<id>` → `{ choice, play }`; `POST /music-config` with `{ choice }` → `{ ok: true }` or 400.

- [ ] **Step 1: failing test** `test/music.test.js`

```js
// Music of the main menu (#62): the tracks, who chooses, and how the menu plays it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TRACKS, validChoice, pick, readChoice, writeChoice } from '../server/music.js';

const DIR = new URL('../client/public/music/', import.meta.url);
const file = () => join(mkdtempSync(join(tmpdir(), 'music-')), 'musicConfig.json');

test('every track is credited, and every credit has its track', () => {
  const mp3 = readdirSync(DIR).filter((f) => f.endsWith('.mp3')).sort();
  assert.deepEqual(TRACKS.map((t) => t.file).sort(), mp3);
  for (const t of TRACKS) {
    assert.equal(t.file, `${t.id}.mp3`);
    for (const k of ['title', 'creator', 'licence', 'licenceUrl', 'source', 'attribution', 'changes']) assert.ok(t[k], `${t.id} ${k}`);
    assert.match(t.licence, /^CC(0|-BY \d)/);
  }
});

test('what can be chosen', () => {
  for (const c of ['dust', 'random', 'none']) assert.ok(validChoice(c));
  for (const c of ['', 'nope', '../x', null, 5, {}, ['dust']]) assert.ok(!validChoice(c));
});

test('the track to play', () => {
  assert.equal(pick('dust'), 'dust');
  assert.equal(pick('none'), null);
  for (let i = 0; i < 20; i++) assert.notEqual(pick('random', 'dust', () => i / 20), 'dust');
  assert.ok(pick('random', undefined, () => 0.999));
});

test('the choice is kept; rubbish in the file means the default', async () => {
  const p = file();
  assert.equal(await readChoice(p), 'post-rock-trailer');
  await writeChoice('none', p);
  assert.equal(await readChoice(p), 'none');
  for (const s of ['{', 'null', '{"choice":"gone"}']) { writeFileSync(p, s); assert.equal(await readChoice(p), 'post-rock-trailer'); }
});
```

- [ ] **Step 2:** `node --test test/music.test.js` fails: no `server/music.js`.
- [ ] **Step 3:** `server/music.js`

```js
// Which track the main menu plays, for everybody (#62). Chosen on /music, kept in the data/ volume.
// The list of tracks is client/public/music/credits.json; a new one needs its mp3 and an entry there.
import { readFileSync } from 'fs';
import { readFile, writeFile, mkdir } from 'fs/promises';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PATH = join(__dirname, '../data/musicConfig.json');
const DEFAULT = 'post-rock-trailer';

export const TRACKS = JSON.parse(readFileSync(join(__dirname, '../client/public/music/credits.json'), 'utf8'));

export const validChoice = (c) => c === 'random' || c === 'none' || TRACKS.some((t) => t.id === c);

// `last` is what this browser heard on its last visit: "a different one each visit" means it.
export function pick(choice, last, rnd = Math.random) {
  if (choice === 'none') return null;
  if (choice !== 'random') return choice;
  const ids = TRACKS.map((t) => t.id).filter((id) => id !== last);
  return ids[Math.floor(rnd() * ids.length)];
}

export async function readChoice(path = PATH) {
  try {
    const { choice } = JSON.parse(await readFile(path, 'utf8'));
    return validChoice(choice) ? choice : DEFAULT;
  } catch { return DEFAULT; }
}

export async function writeChoice(choice, path = PATH) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify({ choice }));
}
```

- [ ] **Step 4:** the test passes.
- [ ] **Step 5:** `server/index.js`: import them, and beside the route of `/asset-config`:

```js
  // Music of the main menu (chosen on /music)
  if (urlNoQuery === '/music-config') { await handleMusicConfig(req, res); return; }
```

```js
// GET /music-config?last=<id> → { choice, play }, play being the track for this visit or null; POST { choice } → for everybody
async function handleMusicConfig(req, res) {
  const json = (code, obj) => {
    res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(obj));
  };
  if (req.method === 'GET') {
    const choice = await readChoice();
    json(200, { choice, play: pick(choice, new URL(req.url, 'http://x').searchParams.get('last')) });
    return;
  }
  if (req.method !== 'POST') { json(405, { ok: false }); return; }
  let body = '';
  req.on('data', (chunk) => { body += chunk; if (body.length > 1000) req.destroy(); });
  req.on('end', async () => {
    let choice;
    try { choice = JSON.parse(body)?.choice; } catch { /* not valid, then */ }
    if (!validChoice(choice)) { json(400, { ok: false, error: 'unknown track' }); return; }
    try { await writeChoice(choice); json(200, { ok: true }); } catch (e) {
      console.warn('[server] failed to save the menu music:', e.message);
      json(500, { ok: false });
    }
  });
}
```

  `vite.config.js`: proxy `'/music-config': { target: 'http://localhost:8080' }` (not `/music`, that is page and files).
  `.gitignore`: `data/musicConfig.json`.
- [ ] **Step 6:** start the server on a free port, GET, POST a valid and an invalid choice, GET again. Commit.

### Task 2: ranges, so that one can seek

Chrome cannot seek in audio from a server without ranges, and Safari may not play it at all. Vite's dev server has them, so this
only shows on the built server.

**Files:** create `server/range.js`; modify `server/index.js`, `test/music.test.js`

**Produces:** `rangeOf(header, size)` → `null` (send everything), `{ start, end }` (inclusive) or `'bad'` (416).

- [ ] **Step 1: failing test**

```js
import { rangeOf } from '../server/range.js';
test('a part of a file', () => {
  assert.equal(rangeOf(undefined, 100), null);
  assert.deepEqual(rangeOf('bytes=0-', 100), { start: 0, end: 99 });
  assert.deepEqual(rangeOf('bytes=10-19', 100), { start: 10, end: 19 });
  assert.deepEqual(rangeOf('bytes=90-500', 100), { start: 90, end: 99 });
  assert.deepEqual(rangeOf('bytes=-10', 100), { start: 90, end: 99 });
  for (const h of ['bytes=100-', 'bytes=-0']) assert.equal(rangeOf(h, 100), 'bad', h);
  for (const h of ['bytes=a-b', 'bytes=-', 'bytes=0-1,5-6', 'bytes=20-10', 'x']) assert.equal(rangeOf(h, 100), null, h);
});
```

- [ ] **Step 2:** `server/range.js`

```js
// The part of a file a Range header asks for. Several parts at once, or nonsense: null, the whole file is a valid answer.
export function rangeOf(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header || '');
  if (!m || (!m[1] && !m[2])) return null;
  if (!m[1]) return +m[2] ? { start: Math.max(0, size - m[2]), end: size - 1 } : 'bad';
  const start = +m[1], end = m[2] ? Math.min(+m[2], size - 1) : size - 1;
  if (start >= size) return 'bad';
  return end < start ? null : { start, end };
}
```

- [ ] **Step 3:** in the static part of `server/index.js`, for `.mp3` only, after the 304 check: add `'Accept-Ranges': 'bytes'`
  to the headers; on a range answer 206 with `Content-Range: bytes start-end/size` and `data.subarray(start, end + 1)`;
  on `'bad'` 416 with `Content-Range: bytes */size`. Honour `If-Range`: when it is there and differs from the ETag, send everything.
- [ ] **Step 4:** test passes; after `npm run build`, `curl -r 0-99 -D - -o /dev/null` on `/music/dust.mp3` says 206 with 100 bytes, without `-r`
  200, and `/voice/<any>.mp3` still 200. Commit.

### Task 3: the menu plays it

**Files:** create `client/menu/music.js`; modify `client/menu/main.js`, `client/index.html`, `client/menu/menu.css`, `test/music.test.js`

**Produces:** `class MenuMusic({ audio, store, page, button, fade })`, with `start()`, `toggle()`, `on`.
`audio` is an `Audio`, `store` localStorage, `page` what hears gestures (`window`), `fade(audio)` raises the volume.
All handed in, so the test runs it without a browser.

- [ ] **Step 1: failing test**

```js
import { MenuMusic } from '../client/menu/music.js';
function stage({ allowed = true, off = false } = {}) {
  const page = new EventTarget(), button = {}, kept = new Map(off ? [['zs_menu_music', 'off']] : []);
  const store = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) };
  const s = { allowed, plays: 0, page, button, kept };
  s.audio = { paused: true, pause() { this.paused = true; }, async play() { s.plays++; if (!s.allowed) throw new Error('NotAllowedError'); this.paused = false; } };
  s.music = new MenuMusic({ audio: s.audio, store, page, button, fade: () => {} });
  s.press = async (type = 'keydown', target) => {
    const e = new Event(type);
    if (target) Object.defineProperty(e, 'target', { value: target });
    page.dispatchEvent(e);
    await new Promise(setImmediate);
  };
  return s;
}

test('plays at once where it may, else with the first press that counts', async () => {
  const free = stage(); await free.music.start();
  assert.equal(free.audio.paused, false);
  const s = stage({ allowed: false }); await s.music.start();
  await s.press(); // Escape: does not count as a gesture
  assert.equal(s.audio.paused, true);
  s.allowed = true; await s.press();
  assert.equal(s.audio.paused, false);
  const n = s.plays; await s.press(); assert.equal(s.plays, n); // no longer listening
});

test('switched off it stays silent, also next time', async () => {
  const s = stage({ allowed: false }); await s.music.start();
  s.allowed = true;
  await s.press('pointerdown', s.button); // the switch itself starts nothing
  assert.equal(s.audio.paused, true);
  s.music.toggle(); await s.press();
  assert.equal(s.audio.paused, true);
  assert.equal(s.kept.get('zs_menu_music'), 'off');
  s.music.toggle(); await s.press('x');
  assert.equal(s.audio.paused, false);
});

test('switched off while the browser is still thinking', async () => {
  const s = stage(); const p = s.music.start(); s.music.toggle(); await p;
  assert.equal(s.audio.paused, true);
});

test('off from the start: nothing is played or loaded', async () => {
  const s = stage({ off: true }); await s.music.start(); await s.press();
  assert.equal(s.plays, 0);
});
```

- [ ] **Step 2:** `client/menu/music.js`

```js
// The music of the main menu (#62). Browsers may refuse sound until somebody has pressed something, so
// it tries at once and then again with every press until one counts (Escape, for one, does not).
const KEY = 'zs_menu_music'; // localStorage: 'off', or not there
const PRESSES = ['pointerup', 'keydown', 'click'];

export class MenuMusic {
  constructor({ audio, store, page, button, fade = fadeIn }) {
    Object.assign(this, { audio, store, page, button, fade });
    this._press = (e) => { if (e.target !== this.button) this.start(); };
  }

  get on() { return this.store.getItem(KEY) !== 'off'; }

  async start() {
    if (!this.on || !this.audio.paused) return;
    let plays = true;
    try { await this.audio.play(); } catch { plays = false; }
    if (!this.on) { this.stop(); return; } // switched off meanwhile
    this._listen(!plays);
    if (plays) this.fade(this.audio);
  }

  stop() { this._listen(false); this.audio.pause(); }

  toggle() {
    if (this.on) { this.store.setItem(KEY, 'off'); this.stop(); } else { this.store.removeItem(KEY); this.start(); }
  }

  _listen(yes) { for (const t of PRESSES) this.page[yes ? 'addEventListener' : 'removeEventListener'](t, this._press); }
}

let timer = 0;
function fadeIn(audio, seconds = 3) {
  clearInterval(timer);
  const t0 = performance.now();
  audio.volume = 0;
  timer = setInterval(() => {
    audio.volume = Math.min(1, (performance.now() - t0) / 1000 / seconds);
    if (audio.volume === 1 || audio.paused) clearInterval(timer);
  }, 50);
}
```

  Two presses at once can both reach `play()`; the second fade then starts the first over at volume 0. Harmless.
- [ ] **Step 3:** `client/index.html`, before `</main>`: `<button id="music" type="button" hidden></button>`. CSS: fixed, top right,
  quiet colours of `#who`, visible `:focus-visible`. The 🐞 button is bottom right and stays clear of it.
- [ ] **Step 4:** end of `client/menu/main.js`: `enter(...).then(show).then(music)` with

```js
// Last of all, so that the menu never waits for it. Without an answer there is no music and no word about it.
async function music() {
  const button = $('music'), LAST = 'zs_menu_track';
  try {
    const r = await fetch(`${BASE}music-config?last=${encodeURIComponent(localStorage.getItem(LAST) || '')}`);
    const { play } = r.ok ? await r.json() : {};
    if (!play) return;
    localStorage.setItem(LAST, play);
    const audio = new Audio();
    audio.preload = 'none'; // switched off it is never fetched
    audio.loop = true;
    audio.src = publicUrl(`music/${play}.mp3`);
    const m = new MenuMusic({ audio, store: localStorage, page: window, button });
    const label = () => { button.textContent = m.on ? '♪ Music on' : '♪ Music off'; };
    button.addEventListener('click', () => { m.toggle(); label(); });
    label();
    button.hidden = false;
    addEventListener('pagehide', () => audio.pause());
    addEventListener('pageshow', (e) => { if (e.persisted) m.start(); }); // the browser's back button
    m.start();
  } catch { /* a menu without music */ }
}
```

- [ ] **Step 5:** tests pass; `test/menu.test.js` still does. Commit.

### Task 4: the page `/music`

**Files:** create `client/music.html`, `client/music/main.js`, `client/music/music.css`; modify `server/pages.js`,
`vite.config.js` (input), `client/ui/devbar.js`, `test/menu.test.js`

- [ ] **Step 1:** add `music` to the list in `test/menu.test.js` ("every page has its address"); it fails.
- [ ] **Step 2:** `'music'` in `PAGES`, the input, and the tab `{ href: 'music.html', match: /\/music(\.html)?$/, label: '🎵 Music' }`
  after LLM. `/music` is also the folder of the files: `pageOf('/music')` answers before the disk is asked, but in dev and
  for `/music/` check that the page comes and `/music/dust.mp3` is the file.
- [ ] **Step 3:** the page, built like `client/llm.html` (`#app`, `main`, `devbar.js` loaded once). One row per entry of
  `publicUrl('music/credits.json')` in that order: radio in a `<label>` with title, author (link to `source`), `about`, length, and
  `<audio controls preload="none">`; then the rows "A different one each visit" (`random`) and "No music" (`none`).
  - `GET /music-config` sets the checked radio. `change` → `POST`; "Saved ✓", or "Not saved: the server does not answer" and the old radio checked again.
  - Two quick clicks: only the answer to the last one may change the page (count the requests), and the posts go out one after the other.
  - `play` on one `<audio>` pauses the others. The `<audio>` stands outside the `<label>`, or ▶ would choose the track.
  - Text goes in with `textContent`.
- [ ] **Step 4:** tests pass. Commit.

### Task 5: credits

**Files:** modify `client/credits/main.js`, `client/credits.html`, `scripts/credits.mjs`, `CREDITS.md` (generated)

- [ ] **Step 1:** `/credits`: a section "Music" above the models, from `music/credits.json`: title (link to `source`), creator, licence (link to
  `licenceUrl`), and below them `attribution` and `changes`. Title and intro of the page say models and music. If one of the two files does not
  load, the other is still shown.
- [ ] **Step 2:** `scripts/credits.mjs` writes the same as `## Music` before the models; its first paragraph says models and music.
  Run it. The diff of `CREDITS.md` may only show that. Commit.

### Task 6: see it, write it down, deploy

- [ ] **Step 1:** `npm test` and `npm run build`.
- [ ] **Step 2:** in a headless browser on the BUILT server: the menu appears before `/music-config` is asked; without a press no sound plays
  (`audio.paused`), after a key it does and the volume climbs to 1; the switch silences it, and after a reload no mp3 is requested; choose "No
  music" on `/music` and the switch is gone from the menu; seek on `/music`. Headless Chrome may allow sound at once: start it with
  `--autoplay-policy=user-gesture-required`. A picture of `/music` and of the menu goes on the issue.
- [ ] **Step 3:** `CLAUDE.md`: `/music` in the list of pages, and a short entry: the list of tracks is `client/public/music/credits.json`; a new
  track is an mp3 plus an entry there, at -21.4 LUFS by one fixed gain, never `loudnorm`; `data/musicConfig.json`; the menu loads music last.
- [ ] **Step 4:** deploy with `scripts/deploy.sh`, check `/zombiesim/`, `/zombiesim/music` and a range request on prod (Traefik in between).
- [ ] **Step 5:** mark report `w2224` solved with `scripts/reports.mjs solve` and say how.
