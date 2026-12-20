// The first screen of story mode: which story, and whether to go on or start over. Resolves
// once one is chosen; the choice travels with the connection (net.js: scenario, who).
import { STORIES } from '@shared/stories/index.js';

const TOKEN_KEY = 'zs_token'; // ui/login.js

async function saves() {
  const token = localStorage.getItem(TOKEN_KEY);
  if (!token) return {};
  try {
    const r = await fetch(`${import.meta.env.BASE_URL}story-data`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) });
    return r.ok ? await r.json() : {};
  } catch { return {}; }
}

export async function chooseStory() {
  const root = document.getElementById('stories');
  const have = await saves();
  root.classList.remove('hidden');
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  const box = el('div', 'st-select');
  box.append(el('h1', '', 'Choose a story'));
  root.replaceChildren(box);
  return new Promise((done) => {
    const go = (id, fresh) => {
      document.body.dataset.scenario = id;
      if (fresh) document.body.dataset.who = 'new'; else delete document.body.dataset.who;
      root.classList.add('hidden');
      done();
    };
    for (const s of STORIES) {
      const save = have[s.id], card = el('article', 'st-card');
      card.append(el('h2', '', s.title), el('p', '', s.blurb), el('p', 'st-dim', `You are ${s.you} · ${s.length}`));
      const ends = el('p', 'st-dim', save?.endings?.length ? 'Endings seen: ' : 'No ending seen yet');
      for (const id of save?.endings || []) ends.append(el('span', 'st-end', s.endings.find((e) => e.id === id)?.title || id));
      card.append(ends);
      const row = el('div', 'st-row');
      const running = save && !save.ended;
      if (running) {
        const b = el('button', 'st-main', `Continue: ${s.chapters[save.ch]?.title || 'where you left'}`);
        b.addEventListener('click', () => go(s.id, false));
        row.append(b);
      }
      const n = el('button', running ? '' : 'st-main', 'New game');
      n.addEventListener('click', () => {
        if (running && !n.dataset.sure) { n.dataset.sure = '1'; n.textContent = 'Sure? This replaces your progress'; return; }
        go(s.id, true);
      });
      row.append(n);
      card.append(row);
      box.append(card);
    }
    box.append(el('p', 'st-dim', 'More stories will appear here.'));
  });
}
