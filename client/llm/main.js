// /llm dev tab: Ollama connection + models for the organized horde, plus a
// prompt workbench (run the real leader/zombie prompt and see the raw output
// next to what the parser made of it).
//
// The API key is write-only from here: GET returns a masked config, and a save
// with an empty key field keeps whatever the server already has.

import '../ui/devbar.js'; // tab bar + 🐞 button (load once — no <script> tag in the HTML)

const BASE = import.meta.env.BASE_URL || '/';
const API = `${BASE}llm-config`;

const el = (id) => document.getElementById(id);
const fields = {
  enabled: el('f-enabled'),
  baseUrl: el('f-baseurl'),
  apiKey: el('f-apikey'),
  leaderModel: el('f-leader'),
  zombieModel: el('f-zombie'),
  simModel: el('f-sim'),
  simModels: el('f-simmodels'),
  think: el('f-think'),
  temperature: el('f-temp'),
  planLead: el('f-planlead'),
};
const keyState = el('key-state');
const saveState = el('save-state');
const modelsState = el('models-state');
const testOut = el('test-out');
const logOut = el('log-out');

function status(node, text, kind = '') {
  node.textContent = text;
  node.className = `hint small${kind ? ` ${kind}` : ''}`;
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"]/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]
  ));
}

// ---- config ----

async function load() {
  try {
    const r = await fetch(API);
    if (!r.ok) throw new Error(r.status === 401 ? 'log in first' : String(r.status));
    const cfg = await r.json();
    fields.enabled.checked = !!cfg.enabled;
    fields.baseUrl.value = cfg.baseUrl || '';
    fields.leaderModel.value = cfg.leaderModel || '';
    fields.zombieModel.value = cfg.zombieModel || '';
    fields.simModel.value = cfg.simModel || '';
    fields.simModels.value = (cfg.simModels || []).join(', ');
    fields.think.value = cfg.think || 'off';
    fields.temperature.value = cfg.temperature ?? 0.8;
    fields.planLead.value = cfg.planLead ?? 20;
    fields.apiKey.value = '';
    fields.apiKey.placeholder = cfg.hasKey ? `•••• ${cfg.keyHint}` : 'paste your ollama.com key';
    keyState.textContent = cfg.hasKey ? `stored (…${cfg.keyHint}) — blank keeps it` : 'not set';
  } catch (e) {
    status(saveState, `could not load config: ${e.message}`, 'err');
  }
}

async function save() {
  const body = {
    enabled: fields.enabled.checked,
    baseUrl: fields.baseUrl.value.trim(),
    leaderModel: fields.leaderModel.value.trim(),
    zombieModel: fields.zombieModel.value.trim(),
    simModel: fields.simModel.value.trim(),
    simModels: fields.simModels.value.split(',').map((m) => m.trim()).filter(Boolean),
    think: fields.think.value,
    temperature: Number(fields.temperature.value),
    planLead: Number(fields.planLead.value),
  };
  const key = fields.apiKey.value.trim();
  if (key) body.apiKey = key; // omitted entirely = keep the stored one
  status(saveState, 'saving…');
  try {
    const res = await fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
    status(saveState, 'saved — applies from the next wave', 'ok');
    await load();
  } catch (e) {
    status(saveState, `save failed: ${e.message}`, 'err');
  }
}

// ---- models ----

async function loadModels() {
  status(modelsState, 'asking the endpoint…');
  try {
    const data = await (await fetch(`${API}/models`)).json();
    if (!data.ok) throw new Error(data.err || 'request failed');
    el('modellist').innerHTML = data.models.map((m) => `<option value="${esc(m)}">`).join('');
    status(modelsState, `${data.models.length} models available`, 'ok');
  } catch (e) {
    status(modelsState, `failed: ${e.message}`, 'err');
  }
}

// ---- prompt workbench ----

async function test(role) {
  testOut.innerHTML = `<div class="meta">running the ${role} prompt…</div>`;
  try {
    const res = await fetch(`${API}/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role }),
    });
    const d = await res.json();
    if (!d.ok) {
      testOut.innerHTML = `<div class="parsed bad">${esc(d.error || 'call failed')}</div>`;
      return;
    }
    const parsed = d.parsed
      ? `<div class="parsed">parsed → ${esc(JSON.stringify(d.parsed))}</div>`
      : '<div class="parsed bad">did not parse — the game would fall back to a canned plan</div>';
    testOut.innerHTML = `
      <div class="meta">${esc(d.model)} · ${d.ms} ms</div>
      <div class="raw">${esc(d.raw || '(empty)')}</div>
      ${parsed}`;
  } catch (e) {
    testOut.innerHTML = `<div class="parsed bad">${esc(e.message)}</div>`;
  }
}

async function loadLog() {
  try {
    const { calls } = await (await fetch(`${API}/log`)).json();
    logOut.innerHTML = calls.map((c) => `
      <div class="entry">
        <div class="meta">
          <span class="badge ${c.ok ? 'badge-ok' : 'badge-err'}">${c.ok ? 'ok' : 'err'}</span>
          ${esc(c.tag)} · ${esc(c.model)} · ${c.ms} ms
        </div>
        <div class="raw">${esc(c.ok ? c.out : c.err)}</div>
      </div>`).join('');
  } catch (e) {
    logOut.innerHTML = `<div class="parsed bad">${esc(e.message)}</div>`;
  }
}

let autoTimer = null;
el('f-auto').addEventListener('change', (e) => {
  clearInterval(autoTimer);
  autoTimer = e.target.checked ? setInterval(loadLog, 2000) : null;
});

el('btn-save').addEventListener('click', save);
el('btn-models').addEventListener('click', loadModels);
el('btn-test-leader').addEventListener('click', () => test('leader'));
el('btn-test-zombie').addEventListener('click', () => test('zombie'));
el('btn-log').addEventListener('click', loadLog);

load();
loadLog();
