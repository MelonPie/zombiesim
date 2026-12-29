// /settings: what visitors of the website get, for everybody (#84). Which modes the main menu shows
// (server/gameSettings.js) and which track it plays (#62, server/music.js; the list of tracks is
// client/public/music/credits.json).

import '../ui/devbar.js'; // tab bar + 🐞 button (load once, no <script> tag in the HTML)
import { publicUrl } from '../publicUrl.js';
import { MENU_MODES } from '@shared/menuModes.js';

const BASE = import.meta.env.BASE_URL || '/';
const $ = (id) => document.getElementById(id);
$('menu-link').href = BASE;
$('credits-link').href = `${BASE}credits.html`;

const make = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};

async function json(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
}

// One card: `show` puts a value on the page, `body` makes the message to the server of it.
class Setting {
  constructor({ api, state, show, body }) {
    Object.assign(this, { api, state, show, body, saved: null, asked: 0, line: Promise.resolve() });
  }
  say(text, kind = '', ...more) { this.state.replaceChildren(text, ...more); this.state.className = `hint ${kind}`; }
  // What the server has, unless somebody was quicker than its answer.
  known(value) { if (this.asked) return; this.saved = value; this.show(value); }
  // One after the other, so that the last click is also the last on the server; only its answer is shown.
  save(value) {
    const mine = ++this.asked;
    this.show(value);
    this.say('Saving…');
    this.line = this.line.then(async () => {
      let status = 0;
      try {
        status = (await fetch(BASE + this.api, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(this.body(value)), signal: AbortSignal.timeout(8000),
        })).status;
      } catch { /* said below */ }
      if (status === 200) this.saved = value;
      if (mine !== this.asked) return;
      this.show(this.saved);
      if (status === 200) this.say('Saved ✓', 'ok');
      else if (status === 401) this.say('Not saved: ', 'err', make('a', { href: '', textContent: 'log in again' }), '.'); // '' is this page
      else this.say(status ? 'Not saved: the server refused it.' : 'Not saved: the server does not answer.', 'err');
    });
  }
}

// ---- which modes the menu shows ----

const boxes = new Map();
const modes = new Setting({
  api: 'game-settings', state: $('modes-state'), body: (hidden) => ({ hidden }),
  show(hidden) {
    for (const [id, box] of boxes) {
      box.checked = !hidden.includes(id);
      box.closest('.track').classList.toggle('on', box.checked);
    }
  },
});
for (const m of MENU_MODES) {
  const box = make('input', { type: 'checkbox', disabled: true });
  box.addEventListener('change', () => modes.save([...boxes].filter(([, b]) => !b.checked).map(([id]) => id)));
  boxes.set(m.id, box);
  $('modes').append(make('div', { className: 'track' }, make('label', {}, box, make('b', { textContent: m.label }))));
}
async function loadModes() {
  try {
    modes.known((await json(`${BASE}game-settings`)).hidden);
    for (const box of boxes.values()) box.disabled = false;
  } catch { modes.say('The server does not say what the menu shows now.', 'err'); }
}

// ---- what it plays ----

const radios = new Map(), players = [];
const music = new Setting({
  api: 'music-config', state: $('music-state'), body: (choice) => ({ choice }),
  show(choice) {
    for (const [id, radio] of radios) {
      radio.checked = id === choice;
      radio.closest('.track').classList.toggle('on', id === choice);
    }
  },
});
function row(id, title, about, ...rest) {
  const radio = make('input', { type: 'radio', name: 'choice', value: id });
  radio.addEventListener('change', () => music.save(id));
  radios.set(id, radio);
  // the player stays outside the label, or ▶ would choose the track
  $('choices').append(make('div', { className: 'track' },
    make('label', {}, radio, make('span', {}, make('b', { textContent: title }), ...(about ? [make('span', { textContent: about })] : []))), ...rest));
}
function track(t) {
  const audio = make('audio', { controls: true, preload: 'none', src: publicUrl(`music/${t.file}`) });
  audio.setAttribute('aria-label', t.title);
  audio.addEventListener('play', () => { for (const a of players) if (a !== audio) a.pause(); });
  players.push(audio);
  const length = `${Math.floor(t.seconds / 60)}:${String(t.seconds % 60).padStart(2, '0')}`;
  row(t.id, t.title, t.about,
    make('a', { className: 'by', href: t.source, target: '_blank', rel: 'noopener noreferrer', textContent: t.creator }),
    make('span', { className: 'length', textContent: length }), audio);
}
async function loadMusic() {
  let tracks;
  try { tracks = await json(publicUrl('music/credits.json')); } catch { music.say('Could not load the list of tracks.', 'err'); return; }
  for (const t of tracks) track(t);
  row('random', 'A different one each visit', 'Never the same twice in a row');
  row('none', 'No music', 'The menu is silent, and so its switch is gone');
  try { music.known((await json(`${BASE}music-config`)).choice); } catch { if (!music.asked) music.say('The server does not say what the menu plays now.', 'err'); }
}

loadModes();
loadMusic();
