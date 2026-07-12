import { Viewer } from './viewer.js';
import { CATALOG, CATALOG_INDEX } from './catalog.js';

const $ = (id) => document.getElementById(id);
const canvas = $('view');
const viewer = new Viewer(canvas);

// ---- build the catalog sidebar ----
const catEl = $('catalog');
const itemButtons = new Map(); // id -> button
for (const g of CATALOG) {
  const wrap = document.createElement('div');
  wrap.className = 'cat-group';
  const head = document.createElement('div');
  head.className = 'cat-head';
  head.textContent = g.group;
  wrap.appendChild(head);
  for (const it of g.items) {
    const b = document.createElement('button');
    b.className = 'cat-item';
    b.textContent = it.label;
    b.onclick = () => selectId(it.id);
    wrap.appendChild(b);
    itemButtons.set(it.id, b);
  }
  catEl.appendChild(wrap);
}

function selectId(id) {
  if (!CATALOG_INDEX.has(id)) return Promise.resolve();
  for (const [k, b] of itemButtons) b.classList.toggle('active', k === id);
  const p = viewer.select(id);
  syncUrl();
  return p;
}

// ---- clip list (populated by the viewer when a character loads) ----
const clipsEl = $('clips');
const clipsEmpty = $('clips-empty');
const clipButtons = new Map();
viewer.onClips = (clips, current) => {
  clipsEl.innerHTML = '';
  clipButtons.clear();
  clipsEmpty.style.display = clips.length ? 'none' : 'block';
  for (const name of clips) {
    const b = document.createElement('button');
    b.className = 'clip-item' + (name === current ? ' active' : '');
    b.textContent = name;
    b.onclick = () => { viewer.playClip(name); markClip(name); markGameState(null); syncUrl(); };
    clipsEl.appendChild(b);
    clipButtons.set(name, b);
  }
};
function markClip(name) {
  for (const [k, b] of clipButtons) b.classList.toggle('active', k === name);
}

// ---- info overlay + light UI sync ----
const infoEl = $('info');
const scrub = $('range-scrub');
viewer.onState = (s) => {
  markClip(s.clip);
  const d = s.dims;
  const lines = [
    `<b>${s.model ?? '—'}</b>${s.clip ? '  ·  ' + s.clip : ''}`,
    `dims ${d.w}×${d.h}×${d.d} m   yaw ${s.yaw}°   tod ${s.tod.toFixed(2)}`,
    s.duration ? `anim ${s.time.toFixed(2)} / ${s.duration.toFixed(2)}s  ${s.playing ? '▶' : '⏸'} ${s.speed}×` : 'static (no animation)',
    `draws ${s.drawCalls}  tris ${(s.tris / 1000).toFixed(1)}k  bg ${s.background}`,
  ];
  if (s.error) lines.push(`<span class="err">error: ${s.error}</span>`);
  infoEl.innerHTML = lines.join('\n');
  // reflect playback position on the scrubber unless the user is dragging it
  if (s.duration && document.activeElement !== scrub) scrub.value = (s.time / s.duration).toFixed(3);
  $('btn-play').textContent = s.playing ? '⏸ Pause' : '▶ Play';
};

// ---- control wiring ----
// game-state buttons: play the exact clip the game maps to each logical state
const gsButtons = [...document.querySelectorAll('.gs-btn')];
function markGameState(btn) {
  for (const o of gsButtons) o.classList.toggle('active', o === btn);
}
for (const b of gsButtons) {
  b.onclick = () => {
    const clip = viewer.setGameState(b.dataset.state);
    markGameState(clip ? b : null);
    if (clip) { markClip(clip); syncUrl(); }
  };
}

$('btn-play').onclick = () => viewer.togglePlaying();
$('chk-loop').onchange = (e) => viewer.setLoop(e.target.checked);
bindRange('range-speed', (v) => { viewer.setSpeed(v); $('val-speed').textContent = (+v).toFixed(2) + '×'; });
scrub.oninput = (e) => viewer.scrub(+e.target.value);

bindRange('range-yaw', (v) => { viewer.setYaw(+v); $('val-yaw').textContent = v + '°'; });
$('chk-move').onchange = (e) => viewer.setMove(e.target.checked);
$('chk-arrow').onchange = (e) => viewer.setArrow(e.target.checked);

bindRange('range-tod', (v) => {
  viewer.setTimeOfDay(+v);
  $('val-tod').textContent = todLabel(+v);
  $('range-sun').value = viewer.sun.intensity.toFixed(2);
  $('range-amb').value = viewer.hemi.intensity.toFixed(2);
});
bindRange('range-sun', (v) => viewer.setSunIntensity(+v));
bindRange('range-amb', (v) => viewer.setAmbient(+v));
$('chk-shadows').onchange = (e) => viewer.setShadows(e.target.checked);
$('chk-torch').onchange = (e) => viewer.setTorch(e.target.checked);
$('bg-dark').onclick = () => setBg('dark');
$('bg-light').onclick = () => setBg('light');
function setBg(kind) {
  viewer.setBackground(kind);
  $('bg-dark').classList.toggle('active', kind === 'dark');
  $('bg-light').classList.toggle('active', kind === 'light');
}

$('chk-wire').onchange = (e) => viewer.setWireframe(e.target.checked);
$('chk-skel').onchange = (e) => viewer.setSkeleton(e.target.checked);
$('chk-bbox').onchange = (e) => viewer.setBBox(e.target.checked);
$('chk-grid').onchange = (e) => viewer.setGrid(e.target.checked);
$('chk-axes').onchange = (e) => viewer.setAxes(e.target.checked);
$('chk-turntable').onchange = (e) => viewer.setTurntable(e.target.checked);
$('btn-reset').onclick = () => viewer.resetView();
$('btn-shot').onclick = () => {
  const a = document.createElement('a');
  a.href = viewer.screenshot();
  a.download = `${viewer.current || 'asset'}${viewer.clipName ? '-' + viewer.clipName : ''}.png`;
  a.click();
};

function bindRange(id, fn) {
  const el = $(id);
  el.oninput = () => fn(el.value);
}
function todLabel(t) {
  if (t < 0.18 || t > 0.82) return 'night';
  if (t < 0.32) return 'dawn';
  if (t < 0.68) return 'noon';
  return 'dusk';
}
function syncUrl() {
  const p = new URLSearchParams();
  if (viewer.current) p.set('model', viewer.current);
  if (viewer.clipName) p.set('clip', viewer.clipName);
  history.replaceState(null, '', '?' + p.toString());
}

// ---- deep-link params + scriptable API ----
const params = new URLSearchParams(location.search);
const num = (k, d) => (params.has(k) ? +params.get(k) : d);
const bool = (k) => params.get(k) === '1' || params.get(k) === 'true';

async function init() {
  // apply lighting/display params first so the first frame already reflects them
  if (params.has('tod')) { viewer.setTimeOfDay(num('tod', 0.5)); $('range-tod').value = viewer.tod; $('val-tod').textContent = todLabel(viewer.tod); }
  if (params.has('bg')) setBg(params.get('bg'));
  if (params.has('yaw')) { viewer.setYaw(num('yaw', 0)); $('range-yaw').value = viewer.yaw; $('val-yaw').textContent = viewer.yaw + '°'; }
  if (bool('move')) { viewer.setMove(true); $('chk-move').checked = true; }
  if (bool('wire')) { viewer.setWireframe(true); $('chk-wire').checked = true; }
  if (bool('skel')) { viewer.setSkeleton(true); $('chk-skel').checked = true; }
  if (bool('bbox')) { viewer.setBBox(true); $('chk-bbox').checked = true; }
  if (bool('turntable')) { viewer.setTurntable(true); $('chk-turntable').checked = true; }
  if (bool('torch')) { viewer.setTorch(true); $('chk-torch').checked = true; }

  const model = params.get('model') || 'zombie';
  await selectId(model);
  const clip = params.get('clip');
  if (clip) viewer.playClip(clip);
}

// window.__viewer: scriptable control surface for headless / reproducible checks
window.__viewer = {
  select: (id) => selectId(id),
  listCatalog: () => [...CATALOG_INDEX.keys()],
  listClips: () => viewer.clips.slice(),
  playClip: (name) => { viewer.playClip(name); markClip(name); },
  setGameState: (state) => {
    const clip = viewer.setGameState(state);
    markGameState(clip ? gsButtons.find((b) => b.dataset.state === state) : null);
    if (clip) markClip(clip);
    return clip;
  },
  setYaw: (deg) => { viewer.setYaw(deg); $('range-yaw').value = deg; $('val-yaw').textContent = deg + '°'; },
  setTimeOfDay: (t) => { viewer.setTimeOfDay(t); $('range-tod').value = t; $('val-tod').textContent = todLabel(t); },
  setMove: (b) => { viewer.setMove(b); $('chk-move').checked = !!b; },
  setBackground: (k) => setBg(k),
  toggle: (feature, on) => {
    const map = {
      wire: 'setWireframe', skel: 'setSkeleton', bbox: 'setBBox', grid: 'setGrid',
      axes: 'setAxes', arrow: 'setArrow', shadows: 'setShadows', torch: 'setTorch',
      turntable: 'setTurntable', move: 'setMove',
    };
    const m = map[feature];
    if (m) viewer[m](on);
    const chk = $('chk-' + feature);
    if (chk) chk.checked = !!on;
  },
  screenshot: () => viewer.screenshot(),
  getInfo: () => viewer.getInfo(),
};

init();
