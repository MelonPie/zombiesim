// Credits page: renders client/public/music/credits.json (the tracks of the main menu) and
// client/public/models/credits.json, the file scripts/fetch-models.mjs writes for every model
// it pulls in. CC-BY works
// carry an attribution obligation and the game is public, so this page is what
// discharges it — keep it reachable.

import { publicUrl } from '../publicUrl.js';
import { loggedIn } from '../ui/loggedIn.js';

const BASE = import.meta.env.BASE_URL || '/';

const groupsEl = document.getElementById('groups');
const summaryEl = document.getElementById('summary');
const errorEl = document.getElementById('error');
// The asset viewer asks for a password, so the ways into it are only there for who has it.
loggedIn.then((yes) => {
  if (!yes) return;
  const a = document.createElement('a');
  a.href = `${BASE}debug.html`;
  a.textContent = 'asset viewer';
  document.getElementById('viewer').append(' in the ', a);
});

function render(credits) {
  const byElement = new Map();
  for (const c of credits) {
    if (!byElement.has(c.element)) byElement.set(c.element, []);
    byElement.get(c.element).push(c);
  }
  const licences = [...new Set(credits.map((c) => c.licence))].sort();
  summaryEl.textContent =
    `${credits.length} models across ${byElement.size} elements · ${licences.join(' · ')}`;

  for (const el of [...byElement.keys()].sort()) {
    const section = document.createElement('section');
    section.className = 'group';
    const h = document.createElement('h2');
    h.textContent = el;
    section.appendChild(h);

    const table = document.createElement('table');
    table.innerHTML = '<thead><tr><th>Model</th><th>Title</th><th>Creator</th>'
      + '<th class="col-lic">Licence</th></tr></thead>';
    const body = document.createElement('tbody');
    // the element's default model (`stock`) heads its table, alternatives follow
    const sorted = byElement.get(el).sort((a, b) =>
      (b.stock ? 1 : 0) - (a.stock ? 1 : 0) || a.file.localeCompare(b.file));
    for (const c of sorted) {
      const tr = document.createElement('tr');

      const file = document.createElement('td');
      const code = document.createElement('code');
      code.textContent = c.stock ? `${c.file} (default)` : c.file;
      file.appendChild(code);
      loggedIn.then((yes) => { // deep-link straight to this model in the viewer
        if (!yes) return;
        const a = document.createElement('a');
        a.href = `${BASE}debug.html?model=${encodeURIComponent(c.element)}`;
        code.replaceWith(a);
        a.appendChild(code);
      });

      const title = document.createElement('td');
      if (c.source) {
        const link = document.createElement('a');
        link.href = c.source;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = c.title;
        title.appendChild(link);
      } else {
        title.textContent = c.title;
      }

      const creator = document.createElement('td');
      if (c.creatorUrl) {
        const link = document.createElement('a');
        link.href = c.creatorUrl;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = c.creator;
        creator.appendChild(link);
      } else {
        creator.textContent = c.creator;
      }

      const lic = document.createElement('td');
      const badge = document.createElement('span');
      badge.className = 'badge ' + (c.licence?.startsWith('CC0') ? 'cc0' : 'ccby');
      badge.textContent = c.licence || '?';
      lic.appendChild(badge);

      tr.append(file, title, creator, lic);
      body.appendChild(tr);
    }
    table.appendChild(body);
    section.appendChild(table);
    groupsEl.appendChild(section);
  }
}

function link(href, text) {
  const a = document.createElement('a');
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.textContent = text;
  return a;
}

function renderMusic(tracks) {
  const section = document.createElement('section');
  section.className = 'group';
  const h = document.createElement('h2');
  h.textContent = 'Music';
  const table = document.createElement('table');
  table.innerHTML = '<thead><tr><th>Title</th><th>Creator</th><th class="col-lic">Licence</th></tr></thead>';
  const body = document.createElement('tbody');
  for (const t of tracks) {
    const tr = document.createElement('tr');
    const title = document.createElement('td'), creator = document.createElement('td'), lic = document.createElement('td');
    const more = document.createElement('div');
    more.className = 'more';
    more.textContent = `${t.attribution} · Changes: ${t.changes}`;
    title.append(link(t.source, t.title), more);
    creator.textContent = t.creator;
    const badge = link(t.licenceUrl, t.licence);
    badge.className = 'badge ' + (t.licence.startsWith('CC0') ? 'cc0' : 'ccby');
    lic.append(badge);
    tr.append(title, creator, lic);
    body.append(tr);
  }
  table.append(body);
  section.append(h, table);
  document.getElementById('music').append(section);
}

// Each list by itself: when one does not load, the other is still shown.
async function load(file, show, error) {
  try {
    const res = await fetch(publicUrl(file));
    if (!res.ok) throw new Error(String(res.status));
    show(await res.json());
  } catch (e) {
    console.error(`failed to load ${file}:`, e);
    error.hidden = false;
  }
}
load('music/credits.json', renderMusic, document.getElementById('music-error'));
load('models/credits.json', render, errorEl);
