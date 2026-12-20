// Model credits page: renders client/public/models/credits.json, the file
// scripts/fetch-models.mjs writes for every model it pulls in. CC-BY models
// carry an attribution obligation and the game is public, so this page is what
// discharges it — keep it reachable.

import { publicUrl } from '../publicUrl.js';

const BASE = import.meta.env.BASE_URL || '/';

const groupsEl = document.getElementById('groups');
const summaryEl = document.getElementById('summary');
const errorEl = document.getElementById('error');
document.getElementById('viewer-link').href = `${BASE}debug.html`;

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
      // deep-link straight to this model in the viewer
      const a = document.createElement('a');
      a.href = `${BASE}debug.html?model=${encodeURIComponent(c.element)}`;
      a.appendChild(code);
      file.appendChild(a);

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

// not top-level await: the build targets browsers without it
async function load() {
  try {
    const res = await fetch(publicUrl('models/credits.json'));
    if (!res.ok) throw new Error(String(res.status));
    render(await res.json());
  } catch (e) {
    console.error('failed to load credits:', e);
    errorEl.hidden = false;
  }
}
load();
