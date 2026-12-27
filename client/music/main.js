// /music: listen to the tracks of the main menu and choose the one it plays, for everybody (#62).
// The list is client/public/music/credits.json, the choice is kept by server/music.js.

import '../ui/devbar.js'; // tab bar + 🐞 button (load once, no <script> tag in the HTML)
import { publicUrl } from '../publicUrl.js';
import { GROUPS } from './groups.js';

const BASE = import.meta.env.BASE_URL || '/';
const API = `${BASE}music-config`;
const choices = document.getElementById('choices'), state = document.getElementById('state');
document.getElementById('menu-link').href = BASE;

const make = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};
const say = (text, kind = '') => { state.textContent = text; state.className = `hint ${kind}`; };

const radios = new Map(), players = [];
function row(id, title, about, ...rest) {
  const radio = make('input', { type: 'radio', name: 'choice', value: id });
  radio.addEventListener('change', () => save(id));
  radios.set(id, radio);
  // the player stays outside the label, or ▶ would choose the track
  choices.append(make('div', { className: 'track' },
    make('label', {}, radio, make('span', {}, make('b', { textContent: title }), ...(about ? [make('span', { textContent: about })] : []))), ...rest));
}
function check(id) {
  for (const [key, radio] of radios) {
    radio.checked = key === id;
    radio.closest('.track').classList.toggle('on', key === id);
  }
}

let saved = null, asked = 0, line = Promise.resolve();
// One after the other, so that the last click is also the last on the server; only its answer is shown.
function save(id) {
  const mine = ++asked;
  check(id);
  say('Saving…');
  line = line.then(async () => {
    let ok = false;
    try {
      ok = (await fetch(API, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ choice: id }), signal: AbortSignal.timeout(8000),
      })).ok;
    } catch { /* said below */ }
    if (ok) saved = id;
    if (mine !== asked) return;
    check(saved);
    if (ok) say('Saved ✓', 'ok'); else say('Not saved: the server does not answer.', 'err');
  });
}

async function json(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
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

async function load() {
  let tracks;
  try { tracks = await json(publicUrl('music/credits.json')); } catch { say('Could not load the list of tracks.', 'err'); return; }
  for (const g of GROUPS) {
    choices.append(make('h2', { textContent: g.title }));
    for (const t of tracks) if (t.group === g.id) track(t);
  }
  choices.append(make('h2', { textContent: 'Or' }));
  row('random', 'A different one each visit', 'Never the same twice in a row');
  row('none', 'No music', 'The menu is silent, and so its switch is gone');
  try {
    const { choice } = await json(API);
    if (asked) return; // somebody was quicker than the answer
    saved = choice;
    check(choice);
  } catch { if (!asked) say('The server does not say what the menu plays now.', 'err'); }
}
load();
