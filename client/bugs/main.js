// Bug tracker page: table of all in-game bug reports (GET /reports) with a
// sidepanel showing the full report and the fix description, if solved.

const rowsEl = document.getElementById('rows');
const emptyEl = document.getElementById('empty');
const errorEl = document.getElementById('error');
const panelEl = document.getElementById('panel');

let reports = [];
let selectedId = null;

const STATE_LABEL = { open: 'submitted', solved: 'solved' };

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
    tdTitle.textContent = title(r);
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
  document.getElementById('p-meta').textContent =
    `${fmtDate(r.date)} · player ${r.playerId || 'unknown'} · ${STATE_LABEL[r.status] || r.status}`;
  document.getElementById('p-report').textContent = r.report || '';

  const fixEl = document.getElementById('p-fix');
  if (r.status === 'solved') {
    if (r.fix) {
      fixEl.textContent = r.fix;
      fixEl.classList.remove('muted');
    } else {
      fixEl.textContent = 'Marked as solved, but no fix description was recorded.';
      fixEl.classList.add('muted');
    }
    if (r.solvedDate) fixEl.textContent += `\n\n(solved ${fmtDate(r.solvedDate)})`;
  } else {
    fixEl.textContent = 'Not fixed yet.';
    fixEl.classList.add('muted');
  }

  const raw = {
    id: r.id, playerId: r.playerId, playerState: r.playerState,
    serverActions: r.serverActions, clientLog: r.clientLog,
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
