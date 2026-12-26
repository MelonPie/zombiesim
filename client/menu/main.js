// The main menu: a title screen that leads to the modes. It is there at once because it is only text
// and three pictures: no three.js, no models, nothing from client/main.js or ui/devbar.js in here.

import { publicUrl } from '../publicUrl.js';
import { getToken, NAME_KEY } from '../ui/login.js';
import { mountBugReport } from '../ui/bugreport.js';
import { enter } from './enter.js';
import { MenuMusic } from './music.js';

const BASE = import.meta.env.BASE_URL || '/';
const MODES = [
  { to: 'survival', label: 'Survival', text: 'Scavenge the towns, build a base, together with everybody online.', back: 'survival' },
  { to: 'llmzombie', label: 'Waves', text: 'Hold the fortress on the hill against a horde that makes plans.', back: 'waves' },
  { to: 'story', label: 'Story', text: 'Quiet Hours: a night shift in a bunker. Played alone.', back: 'story' },
  { to: 'debug', label: 'Debug' }, // small, says nothing and leaves the background as it is
];
const $ = (id) => document.getElementById(id);
const nav = $('entries'), form = $('naming'), field = $('name'), go = $('go'), say = $('say');

const entries = MODES.map((m) => {
  const a = document.createElement('a'), b = document.createElement('b');
  a.href = BASE + m.to;
  b.textContent = m.label;
  a.append(b);
  let back = null;
  if (m.back) {
    const text = document.createElement('span');
    text.textContent = m.text;
    a.append(text);
    back = document.createElement('div');
    back.style.backgroundImage = `url("${publicUrl(`menu/${m.back}.webp`)}")`;
    $('backs').append(back);
    new Image().src = publicUrl(`menu/${m.back}.webp`); // so that the first change is a fade, too
  } else a.className = 'small';
  nav.append(a);
  return { a, back };
});

function choose(e) {
  for (const o of entries) {
    o.a.classList.toggle('on', o === e);
    if (!e.back) continue;
    o.a.classList.toggle('told', o === e);
    o.back?.classList.toggle('on', o === e);
  }
}
for (const e of entries) {
  e.a.addEventListener('focus', () => choose(e));
  // the focus goes along with the mouse, or Enter would open another entry than the one lit up,
  // but it is not taken from whoever is writing in the bug report
  e.a.addEventListener('mouseenter', () => {
    const at = document.activeElement;
    if (!at || at === document.body || nav.contains(at)) e.a.focus({ preventScroll: true });
    else choose(e);
  });
}
nav.addEventListener('keydown', (ev) => {
  const step = { ArrowDown: 1, ArrowUp: -1 }[ev.key];
  if (!step) return;
  ev.preventDefault();
  const at = entries.findIndex((e) => e.a === document.activeElement);
  entries[(at + step + entries.length) % entries.length].a.focus();
});
choose(entries[0]);

// The token goes in the body, never in the address.
async function ask(name) {
  const r = await fetch(`${BASE}profile`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: getToken(), name }), signal: AbortSignal.timeout(5000),
  });
  if (!r.ok) throw new Error(`profile: ${r.status}`);
  return r.json();
}

function show({ view, name, say: why = '' }) {
  const menu = view === 'menu';
  nav.hidden = $('who').hidden = !menu;
  form.hidden = menu;
  say.textContent = why;
  if (!menu) { field.focus(); return; }
  localStorage.setItem(NAME_KEY, name);
  $('whoname').textContent = name;
  entries[0].a.focus({ preventScroll: true });
}

form.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  if (go.disabled) return;
  const name = field.value.trim();
  if (name.length < 2) { say.textContent = 'Name must be at least 2 characters.'; return; }
  go.disabled = true;
  say.textContent = '';
  const next = await enter(() => ask(name), null);
  go.disabled = false;
  show(next);
});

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

mountBugReport({ page: 'menu' });
enter(ask, localStorage.getItem(NAME_KEY)).then(show).then(music);
