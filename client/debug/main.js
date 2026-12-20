import { Viewer } from './viewer.js';
import { CATALOG, CATALOG_INDEX, isSwappable, defaultModelFor, gameSpeedFor, defaultMoveSpeed, MOVE_TARGET_STATES, weaponKey, modelKey, modelsFor } from './catalog.js';
import { loadAssetConfig, getConfig, saveConfig, fetchAvailableModels, modelOverride, animOverride, animSpeed } from '../render/assetConfig.js';
import { CLIP_CANDIDATES } from '../render/character.js';
import { weaponActions, weaponUseAction, PLACEMENTS } from '../render/viewmodel.js';
import { bugReport } from '../ui/devbar.js';
import { captureCanvas } from '../ui/bugreport.js';
import { publicUrl } from '../publicUrl.js';

const $ = (id) => document.getElementById(id);
const weaponStatesEl = $('weaponstates'); // rebuilt per weapon (see showStateRow)
const canvas = $('view');
const viewer = new Viewer(canvas);

// the viewer's renderer keeps its drawing buffer, so the last presented frame
// can be read back directly for a bug report screenshot
bugReport.setScreenshotSource(() => captureCanvas(canvas));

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
  renderObjects(id);
  renderActions(id); // clips may still be loading; onClips re-renders when they land
  showStateRow(id);
  syncUrl();
  return p;
}

// The right-hand Animation panel offers character states or weapon actions,
// never both; the first-person pose toggle is weapon-only. The weapon row is
// rebuilt per weapon — the actions differ (a bat has no reload).
function showStateRow(id) {
  const wk = weaponKey(id);
  $('gamestates').hidden = !!wk;
  $('weaponstates').hidden = !wk;
  $('fpview-row').hidden = !wk;
  if (!wk && $('chk-fpview').checked) {
    $('chk-fpview').checked = false; // the viewer already dropped out of it
  }
  if (wk) {
    weaponStatesEl.innerHTML = '';
    for (const action of weaponActions(wk)) {
      const b = document.createElement('button');
      b.className = 'gs-btn';
      b.dataset.state = action;
      b.textContent = action[0].toUpperCase() + action.slice(1);
      b.onclick = () => playGameState(action);
      weaponStatesEl.appendChild(b);
    }
  }
  markGameState(null);
  refreshStateButtons();
}

// Grey out states the selected model can't show (a rig without a crawl clip).
// Called again from onClips, since clips land after the element is selected.
function refreshStateButtons() {
  for (const b of charButtons) b.disabled = !viewer.hasGameState(b.dataset.state);
}

// ---- object list: pick the GLB the game renders the selected element with ----
const objectsListEl = $('objects-list');
const objectsHintEl = $('objects-hint');
const objectsCurrentEl = $('objects-current');
const objectsCreditEl = $('objects-credit');
const objectsEmptyEl = $('objects-empty');
const saveStatusEl = $('save-status');
let availableModels = []; // glb names from the server
let modelCredits = new Map(); // file -> credits.json entry (fetched models only)
let showAllModels = false; // escape hatch: offer the whole library, not just this element's

async function persistConfig() {
  try {
    await saveConfig(getConfig());
    saveStatusEl.classList.remove('err');
    saveStatusEl.textContent = 'saved — game applies it on reload';
  } catch (e) {
    saveStatusEl.classList.add('err');
    saveStatusEl.textContent = 'save failed: ' + (e.message || e);
  }
}

// Who made the model in use, and under what licence. Fetched models must carry
// a credit (CC-BY ones legally require it); a stock model has none, which is
// itself worth seeing here.
function renderCredit(modelName) {
  const c = modelName ? modelCredits.get(`${modelName}.glb`) : null;
  objectsCreditEl.hidden = !c;
  if (!c) return;
  objectsCreditEl.innerHTML = '';
  const lic = document.createElement('span');
  lic.className = 'lic';
  lic.textContent = c.licence;
  objectsCreditEl.append(lic, document.createTextNode(` ${c.title} — `));
  if (c.source) {
    const a = document.createElement('a');
    a.href = c.source;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = c.creator;
    objectsCreditEl.appendChild(a);
  } else {
    objectsCreditEl.appendChild(document.createTextNode(c.creator));
  }
}

// The model list names the GLB each element renders with directly: the one in
// use is highlighted by name, and picking one writes that name into the config
// rather than leaving the element on an implicit "default". Elements whose
// stock look is built from primitives keep an explicit "procedural" entry,
// since there is no GLB to point at.
function renderObjects(id) {
  objectsListEl.innerHTML = '';
  if (!isSwappable(id)) {
    objectsHintEl.textContent = CATALOG_INDEX.has(id)
      ? 'This element is procedural/instanced — its model can’t be swapped.'
      : 'Select an element to list the available models.';
    objectsHintEl.style.display = 'block';
    objectsCurrentEl.textContent = '';
    objectsEmptyEl.hidden = true;
    $('allmodels-row').hidden = true;
    renderCredit(null);
    return;
  }
  $('allmodels-row').hidden = false;
  objectsHintEl.style.display = 'none';
  const def = defaultModelFor(id);
  const current = modelOverride(id) || def; // null = procedural
  objectsCurrentEl.textContent = current ? `${id} → ${current}.glb` : `${id} → procedural`;
  renderCredit(current);
  const addBtn = (label, active, extraClass, onClick) => {
    const b = document.createElement('button');
    b.className = 'cat-item' + (extraClass ? ' ' + extraClass : '') + (active ? ' active' : '');
    b.textContent = label;
    b.onclick = onClick;
    objectsListEl.appendChild(b);
  };
  // only offered where it means something — an element with a GLB default has
  // no procedural look to fall back to
  if (!def) addBtn('procedural (no model)', !current, 'default', () => setModel(id, null));
  // this element's own models (survivor, survivor_medic, …) unless the user
  // asked to see the whole library
  const mine = modelsFor(id, availableModels);
  const list = showAllModels ? availableModels : mine;
  for (const name of list) {
    addBtn(name, current === name, '', () => setModel(id, name));
  }
  // a model set outside this element's naming stays visible so it can be undone
  if (!showAllModels && current && !list.includes(current)) {
    addBtn(`${current} (other element’s model)`, true, 'foreign', () => setModel(id, current));
  }
  objectsEmptyEl.hidden = list.length > 0;
  objectsEmptyEl.textContent =
    `No ${modelKey(id)} models yet — add ${modelKey(id)}_*.glb to client/public/models to offer variants here.`;
}

async function setModel(id, name) {
  if (!isSwappable(id)) return;
  const cfg = getConfig();
  // written even when it matches the stock model, so the mapping is explicit in
  // the config instead of relying on the catalog's built-in default
  if (name) cfg.models[id] = name;
  else delete cfg.models[id];
  await persistConfig();
  // rebuild the preview so it shows exactly what the game will render
  return selectId(id);
}

// ---- actions panel: map in-game actions to clips of the selected model ----
const actionsEl = $('actions');
const actionsListEl = $('actions-list');
const actionsHintEl = $('actions-hint');

// What animates a weapon action when its model ships no clip. The use action
// (shoot/melee/throw/place) really is animated in-game — the recoil/swing kick
// from viewmodel.js — so say so rather than reporting a missing clip. Reload and
// equip have no in-game motion at all; the buttons preview a generic pass.
function builtinMotion(wk, action) {
  if (action === 'idle') return 'held at rest';
  if (action === weaponUseAction(wk)) return `procedural ${PLACEMENTS[wk].anim}`;
  return 'no in-game motion yet — preview only';
}

function renderActions(id) {
  const kind = CATALOG_INDEX.get(id)?.kind;
  const wk = weaponKey(id);
  // characters map locomotion states, weapons map the first-person actions that
  // apply to that weapon (a bat has no reload)
  const actions = kind === 'character' ? Object.keys(CLIP_CANDIDATES)
    : wk ? weaponActions(wk) : null;
  actionsEl.style.display = actions ? '' : 'none';
  if (!actions) return;
  actionsListEl.innerHTML = '';
  const clips = viewer.clips;
  actionsHintEl.style.display = clips.length ? 'none' : 'block';
  actionsHintEl.textContent = clips.length ? ''
    : wk
      ? 'No GLB in this model to map — each action is driven by the game’s built-in motion, listed below. Assign a model with clips to override them.'
      : 'The selected model has no animations.';
  for (const action of actions) {
    const row = document.createElement('div');
    row.className = 'action-row';
    const name = document.createElement('div');
    name.className = 'action-name';
    name.textContent = action;
    row.appendChild(name);
    // No clips to choose from: say what actually animates the action instead of
    // showing a dead dropdown — the built-in motion IS the animation, not an
    // absence of one. The clip controls below only make sense with a clip.
    if (!clips.length) {
      const src = document.createElement('div');
      src.className = 'action-source';
      src.textContent = wk ? builtinMotion(wk, action) : 'no animation';
      row.appendChild(src);
      actionsListEl.appendChild(row);
      continue;
    }
    const sel = document.createElement('select');
    const override = animOverride(id, action);
    const addOpt = (value, label) => {
      const o = document.createElement('option');
      o.value = value;
      o.textContent = label;
      sel.appendChild(o);
    };
    addOpt('', '(auto)');
    for (const clip of clips) addOpt(clip, clip);
    // a stale override (model changed since it was set) stays visible & fixable
    if (override && !clips.includes(override)) addOpt(override, `${override} (missing)`);
    sel.value = override || '';
    sel.classList.toggle('overridden', !!override);
    sel.onchange = () => setActionClip(id, action, sel.value || null);
    row.appendChild(sel);
    // ANIMATION speed slider: timeScale compensation for this action
    // (persisted, the game applies it too) — tune against the moving floor
    // until feet stop slipping. Does NOT change how fast the character moves.
    const sr = document.createElement('div');
    sr.className = 'speed-row';
    const srLbl = document.createElement('span');
    srLbl.className = 'lbl';
    srLbl.textContent = 'Anim speed';
    srLbl.title = 'Animation playback speed (timeScale) for this action — syncs foot speed to movement at the move speed below; in game it scales around that as the character speeds up or slows down. Does not change movement speed.';
    sr.appendChild(srLbl);
    const rng = document.createElement('input');
    rng.type = 'range'; rng.min = '0.25'; rng.max = '2.5'; rng.step = '0.05';
    const mult = animSpeed(id, action);
    rng.value = mult;
    const val = document.createElement('span');
    val.className = 'val' + (Math.abs(mult - 1) > 0.001 ? ' overridden' : '');
    val.textContent = mult.toFixed(2) + '×';
    rng.oninput = () => {
      const m = +rng.value;
      val.textContent = m.toFixed(2) + '×';
      val.classList.toggle('overridden', Math.abs(m - 1) > 0.001);
      setActionSpeed(id, action, m, { save: false }); // live preview while dragging
    };
    rng.onchange = () => setActionSpeed(id, action, +rng.value);
    sr.appendChild(rng);
    sr.appendChild(val);
    row.appendChild(sr);
    // MOVEMENT speed slider (m/s): only on actions backed by a real server
    // constant (zombie walk/run, survivor walk, player run). Saved to the
    // config's moveSpeeds and applied LIVE by the server — this changes actual
    // in-game speed for everyone, not just the preview.
    if (MOVE_TARGET_STATES[id]?.[action] === action) {
      const mr = document.createElement('div');
      mr.className = 'speed-row';
      const mrLbl = document.createElement('span');
      mrLbl.className = 'lbl';
      mrLbl.textContent = 'Move speed';
      mrLbl.title = 'Real in-game movement speed (m/s) for this state — applied live by the server. The treadmill follows this value.';
      mr.appendChild(mrLbl);
      const def = defaultMoveSpeed(id, action);
      const cur = getConfig().moveSpeeds[id]?.[action] ?? def;
      const mrng = document.createElement('input');
      mrng.type = 'range'; mrng.min = '0.2'; mrng.max = '8'; mrng.step = '0.1';
      mrng.value = cur;
      const mval = document.createElement('span');
      mval.className = 'val' + (Math.abs(cur - def) > 0.011 ? ' overridden' : '');
      mval.textContent = cur.toFixed(1) + ' m/s';
      mrng.oninput = () => {
        const v = +mrng.value;
        mval.textContent = v.toFixed(1) + ' m/s';
        mval.classList.toggle('overridden', Math.abs(v - def) > 0.011);
        setMoveSpeed(id, action, v, { save: false }); // live treadmill preview
      };
      mrng.onchange = () => setMoveSpeed(id, action, +mrng.value);
      mr.appendChild(mrng);
      mr.appendChild(mval);
      row.appendChild(mr);
    }
    actionsListEl.appendChild(row);
  }
}

// Set the compensation multiplier for an element's action. save:false only
// mutates the in-memory config + live-updates the preview (slider drag).
async function setActionSpeed(id, action, mult, { save = true } = {}) {
  const cfg = getConfig();
  if (Math.abs(mult - 1) < 0.001) {
    if (cfg.speeds[id]) {
      delete cfg.speeds[id][action];
      if (!Object.keys(cfg.speeds[id]).length) delete cfg.speeds[id];
    }
  } else {
    (cfg.speeds[id] ??= {})[action] = mult;
  }
  // live-apply if this action's state is the one being previewed
  if (viewer.current === id && currentGameState === action) viewer.setClipMult(mult);
  if (save) await persistConfig();
}

// Set the configured MOVEMENT speed (m/s) for an element's state. Values equal
// to the constant default are removed (server falls back to the constant).
// save:false only mutates the in-memory config + treadmill (slider drag).
async function setMoveSpeed(id, state, mps, { save = true } = {}) {
  const cfg = getConfig();
  const def = defaultMoveSpeed(id, state);
  if (Math.abs(mps - def) < 0.011) {
    if (cfg.moveSpeeds[id]) {
      delete cfg.moveSpeeds[id][state];
      if (!Object.keys(cfg.moveSpeeds[id]).length) delete cfg.moveSpeeds[id];
    }
  } else {
    (cfg.moveSpeeds[id] ??= {})[state] = mps;
  }
  // the treadmill mirrors the effective speed of the previewed game state
  if (viewer.current === id && currentGameState &&
      MOVE_TARGET_STATES[id]?.[currentGameState] === state) {
    setGroundUI(gameSpeedFor(id, currentGameState));
  }
  if (save) await persistConfig();
}

async function setActionClip(id, action, clip) {
  const cfg = getConfig();
  if (clip) {
    (cfg.animations[id] ??= {})[action] = clip;
  } else if (cfg.animations[id]) {
    delete cfg.animations[id][action];
    if (!Object.keys(cfg.animations[id]).length) delete cfg.animations[id];
  }
  await persistConfig();
  renderActions(id);
  // preview: play what the game will now use for this action
  if (viewer.current === id) playGameState(action);
}

// ---- clip list (populated by the viewer when a character loads) ----
const clipsEl = $('clips');
const clipsEmpty = $('clips-empty');
const clipButtons = new Map();
viewer.onClips = (clips, current) => {
  clipsEl.innerHTML = '';
  clipButtons.clear();
  clipsEmpty.style.display = clips.length ? 'none' : 'block';
  clipsEmpty.textContent = weaponKey(viewer.current)
    ? 'This weapon model has no animations — the action buttons play the game’s procedural motion.'
    : CATALOG_INDEX.get(viewer.current)?.kind === 'character'
      ? 'The selected model has no animations.'
      : 'Select a character or weapon to list its animations.';
  renderActions(viewer.current); // action dropdowns list this model's clips
  refreshStateButtons();         // a state without a clip can't be played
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
    `<b>${s.model ?? '—'}</b>${s.clip ? '  ·  ' + s.clip : ''}`
      + (s.firstPerson ? '  ·  first-person pose' : ''),
    `dims ${d.w}×${d.h}×${d.d} m   yaw ${s.yaw}°   tod ${s.tod.toFixed(2)}`,
    s.duration
      ? `anim ${s.time.toFixed(2)} / ${s.duration.toFixed(2)}s  ${s.playing ? '▶' : '⏸'} ${s.speed}×`
        + (Math.abs((s.clipMult ?? 1) - 1) > 0.001 ? `  comp ${s.clipMult.toFixed(2)}×` : '')
        + (s.groundSpeed > 0 ? `  gnd ${s.groundSpeed.toFixed(1)} m/s` : '')
        + (s.rootMotion ? `  in-place (${s.rootMotion} m root motion baked out)` : '')
      // no clip for this weapon action — the game's own procedural kick is showing
      : s.vmAction ? `${s.vmAction} — procedural viewmodel motion ${s.playing ? '▶' : '⏸'} ${s.speed}×`
      : 'static (no animation)',
    `draws ${s.drawCalls}  tris ${(s.tris / 1000).toFixed(1)}k  bg ${s.background}`,
  ];
  if (s.error) lines.push(`<span class="err">error: ${s.error}</span>`);
  infoEl.innerHTML = lines.join('\n');
  // reflect playback position on the scrubber unless the user is dragging it
  if (s.duration && document.activeElement !== scrub) scrub.value = (s.time / s.duration).toFixed(3);
  $('btn-play').textContent = s.playing ? '⏸ Pause' : '▶ Play';
};

// ---- control wiring ----
// state buttons: play what the game shows for each logical state (the mapped
// clip at its configured compensation speed, or — for weapons without clips —
// the procedural viewmodel motion) and run the treadmill at the real in-game
// speed for that element+state. The two rows share the .gs-btn look but are
// kept apart: both have an "idle", and only one row is visible at a time. The
// character row is static; the weapon row is rebuilt by showStateRow.
const charButtons = [...document.querySelectorAll('#gamestates .gs-btn')];
let currentGameState = null; // logical state being previewed (null = manual clip)
function markGameState(btn) {
  currentGameState = btn ? btn.dataset.state : null;
  for (const o of [...charButtons, ...weaponStatesEl.children]) {
    o.classList.toggle('active', o === btn);
  }
}
// the button for a state in the row that belongs to the selected element
function stateButton(id, state) {
  const row = weaponKey(id) ? [...weaponStatesEl.children] : charButtons;
  return row.find((b) => b.dataset.state === state) || null;
}
function setGroundUI(v) {
  viewer.setGroundSpeed(v);
  $('range-ground').value = v;
  $('val-ground').textContent = v.toFixed(1) + ' m/s';
}
// Preview a logical state and sync the UI to it. Returns the played clip name
// (null when the state is driven procedurally or nothing could be played).
function playGameState(state) {
  const id = viewer.current;
  const { clip, procedural } = viewer.setGameState(state);
  markGameState(clip || procedural ? stateButton(id, state) : null);
  if (!clip && !procedural) return null;
  markClip(clip); // null clears the manual clip highlight for procedural actions
  syncUrl();
  setGroundUI(gameSpeedFor(id, state));
  return clip;
}
for (const b of charButtons) b.onclick = () => playGameState(b.dataset.state);
$('chk-allmodels').onchange = (e) => {
  showAllModels = e.target.checked;
  renderObjects(viewer.current);
};
$('chk-fpview').onchange = (e) => {
  viewer.setFirstPerson(e.target.checked);
  e.target.checked = viewer.firstPerson; // refused (no placement) -> untick
  $('chk-move').checked = viewer.move;   // entering forces "drive forward" off
};

$('btn-play').onclick = () => viewer.togglePlaying();
$('chk-loop').onchange = (e) => viewer.setLoop(e.target.checked);
bindRange('range-speed', (v) => { viewer.setSpeed(v); $('val-speed').textContent = (+v).toFixed(2) + '×'; });
scrub.oninput = (e) => viewer.scrub(+e.target.value);

bindRange('range-yaw', (v) => { viewer.setYaw(+v); $('val-yaw').textContent = v + '°'; });
bindRange('range-ground', (v) => { viewer.setGroundSpeed(+v); $('val-ground').textContent = (+v).toFixed(1) + ' m/s'; });
$('chk-floor').onchange = (e) => viewer.setFloor(e.target.checked);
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
  // asset overrides + available GLBs first: the catalog build and the object
  // list both depend on them
  await loadAssetConfig();
  availableModels = await fetchAvailableModels().catch(() => []);
  // provenance for the fetched models (see scripts/fetch-models.mjs)
  modelCredits = await fetch(publicUrl('models/credits.json'))
    .then((r) => (r.ok ? r.json() : []))
    .then((list) => new Map(list.map((c) => [c.file, c])))
    .catch(() => new Map());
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
  setGameState: (state) => playGameState(state),
  setFirstPerson: (b) => { viewer.setFirstPerson(!!b); $('chk-fpview').checked = viewer.firstPerson; },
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
  // asset override config (what the game will render after a reload)
  listModels: () => availableModels.slice(),
  setModel: (id, name) => setModel(id, name),
  setActionClip: (id, action, clip) => setActionClip(id, action, clip),
  setActionSpeed: (id, action, mult) => setActionSpeed(id, action, mult),
  setGroundSpeed: (v) => setGroundUI(+v),
  getAssetConfig: () => JSON.parse(JSON.stringify(getConfig())),
};

init();
