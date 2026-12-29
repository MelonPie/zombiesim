// Bug tracker page: table of all in-game bug reports (GET /reports) with a
// sidepanel showing the full report and the fix description, if solved.

import { reportText } from '@shared/reportText.js';

const rowsEl = document.getElementById('rows');
const emptyEl = document.getElementById('empty');
const errorEl = document.getElementById('error');
const panelEl = document.getElementById('panel');

let reports = [];
let selectedId = null;

const STATE_LABEL = { open: 'submitted', solved: 'solved', reviewed: 'reviewed' };

function title(r) {
  const first = String(r.report || '').split('\n')[0].trim();
  return first.length > 80 ? `${first.slice(0, 80)}…` : first || '(empty report)';
}

function fmtDate(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? String(iso || '—') : d.toLocaleString();
}

function renderTable() {
  rowsEl.textContent = '';
  emptyEl.hidden = reports.length > 0;
  for (const r of reports) {
    const tr = document.createElement('tr');
    tr.className = r.id === selectedId ? 'selected' : '';
    const state = STATE_LABEL[r.status] || r.status || '?';

    const tdTitle = document.createElement('td');
    const marks = [r.screenshot ? '📷' : null, r.comments?.length ? `💬${r.comments.length}` : null]
      .filter(Boolean).join(' ');
    tdTitle.textContent = marks ? `${marks} ${title(r)}` : title(r);
    const tdDate = document.createElement('td');
    tdDate.className = 'col-date';
    tdDate.textContent = fmtDate(r.date);
    const tdState = document.createElement('td');
    tdState.className = 'col-state';
    const badge = document.createElement('span');
    badge.className = `badge badge-${r.status || 'open'}`;
    badge.textContent = state;
    tdState.appendChild(badge);

    tr.append(tdTitle, tdDate, tdState);
    tr.addEventListener('click', () => openPanel(r));
    rowsEl.appendChild(tr);
  }
}

function openPanel(r) {
  selectedId = r.id;
  document.getElementById('p-title').textContent = title(r);
  // `page` is only on reports filed after the 🐞 button reached the dev pages
  document.getElementById('p-meta').textContent =
    [fmtDate(r.date), `player ${r.playerId || 'unknown'}`, r.page && r.page !== 'unknown' ? `from ${['game', 'survival'].includes(r.page) ? 'Survival' : `/${r.page}`}` : null,
      STATE_LABEL[r.status] || r.status].filter(Boolean).join(' · ');
  document.getElementById('p-report').textContent = r.report || '';

  const shotSection = document.getElementById('p-shot-section');
  shotSection.hidden = !r.screenshot;
  if (r.screenshot) document.getElementById('p-shot').src = r.screenshot;

  renderComments(r);

  const fixEl = document.getElementById('p-fix');
  if (r.status === 'solved' || r.status === 'reviewed') {
    if (r.fix) {
      fixEl.textContent = r.fix;
      fixEl.classList.remove('muted');
    } else {
      fixEl.textContent = 'Marked as solved, but no fix description was recorded.';
      fixEl.classList.add('muted');
    }
    if (r.solvedDate) fixEl.textContent += `\n\n(solved ${fmtDate(r.solvedDate)})`;
    if (r.reviewedDate) fixEl.textContent += `\n(reviewed ${fmtDate(r.reviewedDate)})`;
  } else {
    fixEl.textContent = 'Not fixed yet.';
    fixEl.classList.add('muted');
  }

  // once the fix is in, the reporter can confirm it and close the loop
  reviewBtn.hidden = r.status !== 'solved';
  reviewBtn.disabled = false;
  reviewBtn.textContent = '✔ Mark as reviewed';

  const game = reportText(r); // reports from before #74 have nothing to say
  document.getElementById('p-game-section').hidden = !game.length;
  document.getElementById('p-game').textContent = game.join('\n');

  const raw = {
    id: r.id, playerId: r.playerId, page: r.page, playerState: r.playerState,
    serverActions: r.serverActions, clientLog: r.clientLog, game: r.game, client: r.client,
  };
  document.getElementById('p-raw').textContent = JSON.stringify(raw, null, 2);

  panelEl.hidden = false;
  renderTable();
}

function closePanel() {
  panelEl.hidden = true;
  selectedId = null;
  renderTable();
}
document.getElementById('panel-close').addEventListener('click', closePanel);

// browsers block navigating a tab to a data: URL, so open the full-size shot via a blob URL
document.getElementById('p-shot').addEventListener('click', async (e) => {
  try {
    const blob = await (await fetch(e.target.src)).blob();
    window.open(URL.createObjectURL(blob), '_blank');
  } catch { /* ignore */ }
});

// Follow-up comments: anyone reading the tracker can add context for the fix.
// They ride along in the report file, so `scripts/reports.mjs show` picks them up.
const commentsEl = document.getElementById('p-comments');
const commentText = document.getElementById('p-comment-text');
const commentBtn = document.getElementById('p-comment-add');

function renderComments(r) {
  commentsEl.textContent = '';
  const list = Array.isArray(r.comments) ? r.comments : [];
  if (!list.length) {
    const none = document.createElement('div');
    none.className = 'no-comments';
    none.textContent = 'No comments yet.';
    commentsEl.appendChild(none);
  }
  for (const c of list) {
    const box = document.createElement('div');
    box.className = 'comment';
    const when = document.createElement('div');
    when.className = 'when';
    when.textContent = fmtDate(c.date);
    const text = document.createElement('div');
    text.className = 'text';
    text.textContent = c.text || '';
    box.append(when, text);
    commentsEl.appendChild(box);
  }
  commentText.value = '';
  commentBtn.disabled = false;
  commentBtn.textContent = '＋ Add comment';
}

commentBtn.addEventListener('click', async () => {
  const r = reports.find((x) => x.id === selectedId);
  const text = commentText.value.trim();
  if (!r || !text) return;
  commentBtn.disabled = true;
  commentBtn.textContent = 'Saving…';
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}reports/comment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: r.id, text }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { comment } = await res.json();
    r.comments = [...(r.comments || []), comment || { date: new Date().toISOString(), text }];
    renderComments(r);
    renderTable(); // refresh the 💬 marker
  } catch (e) {
    console.error('failed to add comment:', e);
    commentBtn.disabled = false;
    commentBtn.textContent = 'Failed — retry?';
  }
});

const reviewBtn = document.getElementById('p-review');
reviewBtn.addEventListener('click', async () => {
  const r = reports.find((x) => x.id === selectedId);
  if (!r || r.status !== 'solved') return;
  reviewBtn.disabled = true;
  reviewBtn.textContent = 'Marking…';
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}reports/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: r.id }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    r.status = 'reviewed';
    r.reviewedDate = new Date().toISOString();
    openPanel(r); // refresh panel (hides the button) and the table badge
  } catch (e) {
    console.error('failed to mark reviewed:', e);
    reviewBtn.disabled = false;
    reviewBtn.textContent = 'Failed — retry?';
  }
});

async function load() {
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}reports`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    reports = await res.json();
    renderTable();
  } catch (e) {
    console.error('failed to load reports:', e);
    errorEl.hidden = false;
  }
}
load();
