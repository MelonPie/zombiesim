import * as THREE from 'three';
import { createScene, DAYNIGHT } from './render/scene.js';
import { WorldView } from './render/world.js';
import { EntityView } from './render/entities.js';
import { ViewModel } from './render/viewmodel.js';
import { FpsControls } from './controls/fpsControls.js';
import { BuildCamera } from './controls/buildCamera.js';
import { Net, S2C, C2S } from './net.js';
import { startLogin, hideLogin } from './ui/login.js';
import { HUD } from './ui/hud.js';
import { Inventory } from './ui/inventory.js';
import { BuildMenu } from './ui/buildMenu.js';
import { TowerPanel } from './ui/towerPopup.js';
import { BuildPlacer } from './game/building.js';
import { nearestStationable } from './game/survivors.js';
import { attack, AttackGate } from './game/combat.js';
import { sfx } from './audio/sfx.js';
import { logClient, getClientLog, installErrorCapture } from './clientLog.js';
import { PLAYER, STRUCTURES } from '@shared/constants.js';

installErrorCapture();
import { pointInBuilding } from '@shared/worldgen.js';
import { vkey, cellOf } from '@shared/voxel.js';

// ---- bootstrap ----
const canvas = document.getElementById('game');
const { renderer, scene, camera, sun, hemi } = createScene(canvas);
const sky = scene.getObjectByName('sky');
const net = new Net();
const worldView = new WorldView(scene);
const entityView = new EntityView(scene);
const viewModel = new ViewModel(scene, camera);
const fps = new FpsControls(canvas, camera);
const buildCam = new BuildCamera(canvas, camera);
const hud = new HUD();
const inventory = new Inventory(net);
const buildMenu = new BuildMenu(net, inventory);
const placer = new BuildPlacer(scene, buildCam, worldView, buildMenu, net, sfx);
const gate = new AttackGate();

// counts faction survivors available to garrison (not controlled, not already in a tower)
function availableSurvivorCount() {
  let n = 0;
  for (const [id, e] of entityView.humans) {
    if (id === game.localId) continue;
    if (e.data.faction && !e.data.controlled && !e.data.tower) n++;
  }
  return n;
}
const towerPanel = new TowerPanel(net, worldView, availableSurvivorCount);

const game = {
  localId: null,
  maxHp: PLAYER.MAX_HEALTH,
  buildMode: false,
  interaction: null, // { type, label, ... }
  flashlightOn: false,
};

// Flashlight: craftable item; owning one (belt or global inventory) lets F
// toggle a camera-mounted spot. No castShadow — an extra shadow pass per frame
// would undo the shadow-budget perf work.
const flashlight = new THREE.SpotLight(0xfff2d0, 0, 30, 0.48, 0.45, 1.4);
flashlight.position.set(0.12, -0.18, 0); // just off the eye, like a hand-held lamp
camera.add(flashlight);
flashlight.target.position.set(0, -0.25, -4);
camera.add(flashlight.target); // viewModel already put the camera in the scene

function hasFlashlight() {
  if ((inventory.global?.flashlight || 0) > 0) return true;
  if ((inventory.player?.flashlight || 0) > 0) return true;
  return !!inventory.belt?.some((s) => s && s.id === 'flashlight');
}

function setFlashlight(on) {
  game.flashlightOn = on;
  flashlight.intensity = on ? 45 : 0;
}

function toggleFlashlight() {
  if (!hasFlashlight()) {
    hud.toast('You need a flashlight — craft one at a workbench', '#e74c3c');
    sfx.error();
    return;
  }
  setFlashlight(!game.flashlightOn);
  hud.toast(game.flashlightOn ? 'Flashlight on' : 'Flashlight off', '#f1c40f');
  sfx.place();
}

// ---- network handlers ----
net.on(S2C.WELCOME, (m) => {
  game.localId = m.id;
  entityView.setLocalId(m.id);
  entityView.setSeed(m.seed);
  if (!worldView.buildingList.length) worldView.buildLayout(m.layout);
  worldView.setDrawDistance(drawDist); // apply the saved performance setting
  entityView.setCullDistance(drawDist);
  worldView.applyWorld(m.world);
  worldView.setWater(m.water);
  inventory.setGlobal(m.global);
  inventory.setPlayer(m.playerInv);
  inventory.setBelt(m.belt);
  hud.toast('You are alive. Survive.', '#2ecc71');
});

net.on(S2C.WATER, (m) => worldView.applyWaterChanges(m.changes));

net.on(S2C.STATE, (m) => {
  entityView.applyState(m);
  updateLocalHud(m.players);
  handleEvents(m.events || []);
  if (towerPanel.open) towerPanel.refresh();
});

net.on(S2C.WORLD, (m) => {
  worldView.applyWorld(m);
  if (towerPanel.open) towerPanel.refresh();
});

net.on(S2C.INVENTORY, (m) => {
  if (m.global) inventory.setGlobal(m.global);
  if (m.player) inventory.setPlayer(m.player);
  if (m.belt) inventory.setBelt(m.belt);
  if (buildMenu.open) buildMenu.render();
});

net.on(S2C.SERVERSTATS, (m) => { game.serverStats = m; });

net.on(S2C.DEATH, () => {
  hud.toast('You died!', '#e74c3c');
  sfx.zombieDie();
});
net.on(S2C.RESPAWN, (m) => {
  game.localId = m.id;
  entityView.setLocalId(m.id);
  hud.toast('You took over a survivor.', '#3498db');
});

net.on('open', () => { console.log('[net] connected'); hideLogin(); });
net.on(S2C.AUTH_ERROR, (m) => { if (net.onAuthError) net.onAuthError(m.reason); });
startLogin(net); // shows the username overlay, then connects

// ---- HUD from local player state ----
function updateLocalHud(players) {
  const me = players.find((p) => p.id === game.localId);
  if (!me) return;
  game.maxHp = me.maxHp;
  hud.setHealth(me.hp, me.maxHp);
  // server is authoritative on which belt slot is equipped
  if (typeof me.equipped === 'number') inventory.setEquipped(me.equipped);
  const { weapon, ammo } = inventory.equippedAmmo();
  hud.setWeapon(weapon, ammo);
  // dropping/losing the flashlight while it's on switches it off
  if (game.flashlightOn && !hasFlashlight()) setFlashlight(false);
  // placeables (torch) aren't weapons — show their own viewmodel
  viewModel.setWeapon(inventory.equippedItemId() === 'torch' ? 'torch' : weapon);
}

let lastHp = PLAYER.MAX_HEALTH;
function handleEvents(events) {
  for (const e of events) {
    switch (e.kind) {
      case 'scavenge':
        if (e.by === game.localId) {
          const txt = e.loot.map(([id, q]) => `${q} ${id}`).join(', ');
          hud.toast(`Found: ${txt}`, '#f1c40f');
          sfx.scavenge();
        }
        break;
      case 'craft': if (e.target === game.localId) { hud.toast(`Crafted ${e.item}`, '#2ecc71'); sfx.craft(); } break;
      case 'place': sfx.place(); break;
      case 'recruit': if (e.by === game.localId) hud.toast('Survivor recruited!', '#2ecc71'); break;
      case 'station': hud.toast('Survivor stationed.', '#3498db'); break;
      case 'garrison': if (e.by === game.localId) hud.toast('Survivor manning the tower.', '#3498db'); break;
      case 'ungarrison': hud.toast('Tower vacated.', '#999'); break;
      case 'humanDie':
        entityView.spawnCorpse(e.x, e.z, e.y);
        sfx.humanDie();
        if (e.faction && !e.controlled) hud.toast('A survivor died!', '#e74c3c');
        break;
      case 'explosion': entityView.spawnExplosion(e.x, e.y, e.z, e.radius); sfx.explosion(); break;
      case 'dig': sfx.dig(); break;
      case 'zombieDie': entityView.spawnCorpse(e.x, e.z, e.y, 'zombie'); sfx.zombieDie(); break;
      case 'arrowHit': sfx.arrowHit(); break;
      case 'meleeHit': sfx.meleeHit(); break;
      case 'towerFire': sfx.tower(); break;
      case 'pickup': if (e.target === game.localId) { hud.toast('Picked up arrow', '#3498db'); sfx.pickup(); } break;
      case 'dryFire': if (e.target === game.localId) { hud.toast('Out of ammo!', '#e74c3c'); sfx.error(); } break;
      case 'needBench': if (e.target === game.localId) { hud.toast('Need a crafting bench nearby', '#e74c3c'); sfx.error(); } break;
      case 'placeBlocked': if (e.target === game.localId) { hud.toast('Can only build in a safe area', '#e74c3c'); sfx.error(); } break;
      case 'cantAfford': if (e.target === game.localId) { hud.toast('Not enough materials', '#e74c3c'); sfx.error(); } break;
      default: break;
    }
  }
  // local damage feedback
  const me = entityView.getLocal();
  if (me && me.data.hp < lastHp) sfx.hurt();
  if (me) lastHp = me.data.hp;
}

// ---- input / mode toggles ----
window.addEventListener('keydown', (e) => {
  if (e.repeat) return;
  // when typing in a text field (e.g. bug report), only handle Escape
  if (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT') {
    if (e.code === 'Escape') { e.target.blur(); closeBugModal(); }
    return;
  }
  switch (e.code) {
    case 'KeyI': toggleInventory(); break;
    case 'KeyB': toggleBuildMode(); break;
    case 'KeyV': fps.toggleView(); break;
    case 'KeyE': doInteract(); break;
    case 'KeyF': toggleFlashlight(); break;
    case 'KeyG': doStation(); break;
    case 'Space': game.pendingJump = true; e.preventDefault(); break;
    case 'Escape': closePanels(); break;
    default:
      if (e.code.startsWith('Digit')) {
        const n = parseInt(e.code.slice(5), 10);
        if (n >= 1 && n <= 8) { net.equip(n - 1); inventory.setEquipped(n - 1); }
      }
  }
});

window.addEventListener('mousedown', (e) => {
  if (e.button !== 0) return;
  // ignore clicks that land on a UI panel/button (let the DOM handle them)
  if (e.target.closest && e.target.closest('#towerpopup, #buildmenu, #inventory, #bugmodal, #bugbtn, #settingsmodal, #settingsbtn, #quickbar')) return;
  if (game.buildMode) {
    if (buildMenu.selected) { placer.beginDrag(); return; } // armed -> place (drag to lay a line)
    // otherwise, clicking a tower/garden opens its assignment popup
    const hitId = worldView.pickStructure(buildCam.raycast());
    const t = hitId && worldView.structureData[hitId]?.type;
    if (t === 'tower' || t === 'garden') towerPanel.show(hitId);
    else towerPanel.close();
    return;
  }
  if (!fps.locked) return; // first click only locks pointer
  // equipped torch: left-click plants one in front of you (not an attack)
  if (inventory.equippedItemId() === 'torch') {
    if (gate.ready()) {
      net.placeTorch();
      gate.trigger('torch');
      viewModel.kick();
      sfx.place();
    }
    return;
  }
  if (gate.ready()) {
    const { weapon } = inventory.equippedAmmo();
    const type = attack(net, fps, weapon);
    gate.trigger(weapon);
    viewModel.kick();
    const me = entityView.getLocal();
    logClient('attack', { weapon, pos: me ? me.group.position.toArray().map((n) => +n.toFixed(1)) : null, yaw: +fps.yaw.toFixed(2), pitch: +fps.pitch.toFixed(2) });
    if (weapon === 'pistol' || weapon === 'rifle') sfx.gunshot();
    else if (weapon === 'grenade') sfx.throwPin();
    else if (type === 'ranged') sfx.crossbow();
    else sfx.swing();
  }
});

window.addEventListener('mouseup', (e) => { if (e.button === 0) placer.endDrag(); });

// Mousewheel cycles the toolbelt (build mode keeps the wheel for camera zoom;
// open panels keep it for scrolling). Ctrl+wheel while playing would browser-zoom
// the page — the "UI suddenly half size" trap — so it's swallowed during pointer lock.
window.addEventListener('wheel', (e) => {
  if (e.ctrlKey && document.pointerLockElement) { e.preventDefault(); return; }
  if (game.buildMode || game.craftingOpen || inventory.open) return;
  const len = inventory.belt.length;
  if (!len) return;
  const dir = e.deltaY > 0 ? 1 : -1;
  const next = inventory.equipped < 0
    ? (dir > 0 ? 0 : len - 1) // nothing equipped yet: start at the near end
    : ((inventory.equipped + dir) % len + len) % len;
  net.equip(next);
  inventory.setEquipped(next);
}, { passive: false });

// (Item drops onto the 3D view are handled by the inventory's pointer-drag —
// see client/ui/inventory.js.)

function toggleInventory() {
  if (game.buildMode || game.craftingOpen) return;
  inventory.toggle();
  fps.setEnabled(!inventory.open);
}

function toggleBuildMode() {
  if (game.craftingOpen) closeCrafting();
  logClient('toggleBuildMode', { on: !game.buildMode });
  game.buildMode = !game.buildMode;
  hud.setBuildMode(game.buildMode);
  fps.setEnabled(!game.buildMode);
  entityView.setHideLocal(false);
  worldView.setBuildView(game.buildMode); // hide roofs / see-through walls
  if (game.buildMode) {
    const me = entityView.getLocal();
    buildCam.enter(me ? me.group.position : { x: 0, z: 0 });
    buildMenu.openFor('build');
  } else {
    buildCam.exit();
    buildMenu.close();
    towerPanel.close();
    placer.clear(); // remove any lingering placement ghost
  }
}

// Open the crafting menu while standing at a workbench (stays in first person).
function useWorkbench() {
  buildMenu.openFor('craft');
  game.craftingOpen = true;
  fps.setEnabled(false); // release pointer lock so recipes can be clicked
  hud.toast('Workbench — pick a recipe to craft', '#3498db');
}
function closeCrafting() {
  buildMenu.close();
  game.craftingOpen = false;
  fps.setEnabled(true);
}

function closePanels() {
  if (inventory.open) { inventory.toggle(); fps.setEnabled(true); }
  if (game.craftingOpen) closeCrafting();
  if (game.bugOpen) closeBugModal();
  if (game.settingsOpen) closeSettings();
  if (towerPanel.open) towerPanel.close();
  if (game.buildMode) toggleBuildMode();
}

// ---- bug report ----
const bugModal = document.getElementById('bugmodal');
const bugText = document.getElementById('bugtext');
function openBugModal() {
  game.bugOpen = true;
  bugModal.classList.remove('hidden');
  fps.setEnabled(false);
  bugText.value = '';
  bugText.focus();
}
function closeBugModal() {
  game.bugOpen = false;
  bugModal.classList.add('hidden');
  if (!inventory.open && !game.craftingOpen && !game.buildMode) fps.setEnabled(true);
}
async function submitBug() {
  const report = bugText.value.trim();
  if (!report) { closeBugModal(); return; }
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ report, playerId: game.localId, clientLog: getClientLog() }),
    });
    if (res.ok) hud.toast('Thanks — bug report submitted', '#2ecc71');
    else hud.toast('Could not submit report', '#e74c3c');
  } catch {
    hud.toast('Could not submit report', '#e74c3c');
  }
  closeBugModal();
}
document.getElementById('starter-gear').addEventListener('click', () => {
  net.send(C2S.STARTER_GEAR, {});
  hud.toast('Starting gear added', '#2ecc71');
});
document.getElementById('bugbtn').addEventListener('click', openBugModal);
document.getElementById('bugsubmit').addEventListener('click', submitBug);
document.getElementById('bugcancel').addEventListener('click', closeBugModal);

// ---- settings (draw distance) ----
const DRAW_DIST_KEY = 'zs_drawdist';
let drawDist = parseInt(localStorage.getItem(DRAW_DIST_KEY) || '80', 10);
if (!(drawDist >= 40 && drawDist <= 160)) drawDist = 80;
const settingsModal = document.getElementById('settingsmodal');
const drawSlider = document.getElementById('set-drawdist');
const drawVal = document.getElementById('set-drawdist-val');
drawSlider.value = drawDist;
drawVal.textContent = `${drawDist} m`;
drawSlider.addEventListener('input', (e) => {
  drawDist = parseInt(e.target.value, 10);
  drawVal.textContent = `${drawDist} m`;
  worldView.setDrawDistance(drawDist);
  entityView.setCullDistance(drawDist);
  localStorage.setItem(DRAW_DIST_KEY, String(drawDist));
});
// shadow quality: full = crisp + torch shadows, low = smaller map + no torches, off
const SHADOW_KEY = 'zs_shadows';
let shadowQuality = localStorage.getItem(SHADOW_KEY) || 'full';
if (!['full', 'low', 'off'].includes(shadowQuality)) shadowQuality = 'full';
let shadowInterval = 2; // re-render shadow maps every Nth frame
const shadowSelect = document.getElementById('set-shadows');
shadowSelect.value = shadowQuality;
function applyShadowQuality() {
  sun.castShadow = shadowQuality !== 'off';
  worldView.torchShadowMax = shadowQuality === 'full' ? 2 : 0;
  shadowInterval = shadowQuality === 'full' ? 2 : 3;
  const size = shadowQuality === 'full' ? 2048 : 1024;
  if (sun.shadow.mapSize.x !== size) {
    sun.shadow.mapSize.set(size, size);
    if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
  }
  renderer.shadowMap.needsUpdate = true;
}
applyShadowQuality();
shadowSelect.addEventListener('change', (e) => {
  shadowQuality = e.target.value;
  localStorage.setItem(SHADOW_KEY, shadowQuality);
  applyShadowQuality();
});

// render resolution: pixel ratio 1 / 1.5 / native (0 = devicePixelRatio, ≤2)
const PIXELRATIO_KEY = 'zs_pixelratio';
let pixelRatioSetting = parseFloat(localStorage.getItem(PIXELRATIO_KEY) || '0') || 0;
const ratioSelect = document.getElementById('set-pixelratio');
ratioSelect.value = String(pixelRatioSetting);
function applyPixelRatio() {
  const r = pixelRatioSetting || Math.min(window.devicePixelRatio, 2);
  renderer.setPixelRatio(r);
  renderer.setSize(window.innerWidth, window.innerHeight);
}
applyPixelRatio();
ratioSelect.addEventListener('change', (e) => {
  pixelRatioSetting = parseFloat(e.target.value) || 0;
  localStorage.setItem(PIXELRATIO_KEY, String(pixelRatioSetting));
  applyPixelRatio();
});

// UI scale: CSS zoom on the overlay wrapper (canvas/login/watertint stay fullscreen).
const UISCALE_KEY = 'zs_uiscale';
let uiScale = parseInt(localStorage.getItem(UISCALE_KEY) || '100', 10);
if (!(uiScale >= 70 && uiScale <= 150)) uiScale = 100;
const uiRoot = document.getElementById('uiroot');
const uiScaleSlider = document.getElementById('set-uiscale');
const uiScaleVal = document.getElementById('set-uiscale-val');
uiScaleSlider.value = uiScale;
uiScaleVal.textContent = `${uiScale}%`;
function applyUiScale() {
  uiRoot.style.zoom = uiScale / 100;
  // the inventory's drag ghost is appended to <body> (outside the wrapper) so
  // its cursor-following client coords stay 1:1 — scale it to match the UI
  document.documentElement.style.setProperty('--uiscale', uiScale / 100);
}
applyUiScale();
uiScaleSlider.addEventListener('input', (e) => {
  uiScale = parseInt(e.target.value, 10);
  uiScaleVal.textContent = `${uiScale}%`;
  localStorage.setItem(UISCALE_KEY, String(uiScale));
  applyUiScale();
});

function openSettings() {
  game.settingsOpen = true;
  settingsModal.classList.remove('hidden');
  fps.setEnabled(false);
}
function closeSettings() {
  game.settingsOpen = false;
  settingsModal.classList.add('hidden');
  if (!inventory.open && !game.craftingOpen && !game.buildMode && !game.bugOpen) fps.setEnabled(true);
}
document.getElementById('settingsbtn').addEventListener('click', openSettings);
document.getElementById('settingsclose').addEventListener('click', closeSettings);

// ---- interactions (E / G) ----
// Gather all interactables that are within range, near our height, and NOT
// occluded by a wall/floor (line-of-sight). Returns the closest one.
function bestInteraction() {
  const me = entityView.getLocal();
  if (!me) return null;
  const pos = me.group.position;
  const eye = camera.position;
  const R = PLAYER.INTERACT_RANGE;
  const out = [];
  const consider = (x, y, z, label, run, maxR = R) => {
    const d = Math.hypot(pos.x - x, pos.z - z);
    if (d > maxR) return;
    if (Math.abs((pos.y + 0.9) - y) > 1.8) return; // must be near our level
    if (worldView.lineBlocked(eye.x, eye.y, eye.z, x, y + 0.2, z)) return; // no reaching through walls
    out.push({ d, label, run });
  };
  for (const cp of worldView.containerList) {
    const bv = worldView.buildings[cp.buildingId];
    if (bv?.containers[cp.id]?.userData.looted) continue;
    consider(cp.x, cp.y, cp.z, `<b>E</b> Search ${cp.type}`, () => net.scavenge(cp.buildingId, cp.id));
  }
  for (const [id, m] of entityView.projectiles) {
    if (!m.userData.grounded) continue;
    consider(m.position.x, m.position.y, m.position.z, '<b>E</b> Pick up arrow', () => net.pickupArrow(id), 1.8);
  }
  if (entityView.dropped) {
    for (const [id, m] of entityView.dropped) {
      const name = (m.userData.itemId || 'item');
      consider(m.position.x, m.position.y, m.position.z, `<b>E</b> Pick up ${name}`, () => net.pickupItem(id), 2.2);
    }
  }
  for (const mesh of Object.values(worldView.structures)) {
    if (mesh.userData.type !== 'bench') continue;
    consider(mesh.position.x, mesh.position.y + 0.9, mesh.position.z, '<b>E</b> Use workbench', () => useWorkbench(), STRUCTURES.bench.craftRange);
  }
  for (const [id, e] of entityView.humans) {
    if (id === game.localId) continue;
    if (e.data.wandering && !e.data.faction) {
      const p = e.group.position;
      consider(p.x, p.y + 1, p.z, '<b>E</b> Recruit survivor', () => net.recruit(id), R * 2);
    }
  }
  out.sort((a, b) => a.d - b.d);
  return out[0] || null;
}

function doInteract() {
  logClient('interact');
  if (game.craftingOpen) { closeCrafting(); return; }
  const best = bestInteraction();
  if (best) best.run();
}

function doStation() {
  const me = entityView.getLocal();
  if (!me) return;
  const pos = me.group.position;
  // station the nearest faction survivor at the building you're standing in
  const sid = nearestStationable(pos, entityView, game.localId);
  if (!sid) { hud.toast('No survivor nearby to station', '#999'); return; }
  const b = buildingAtPoint(pos);
  if (!b) { hud.toast('Stand inside a building to station', '#999'); return; }
  net.station(sid, b.id);
}

function buildingAtPoint(pos) {
  for (const b of worldView.buildingList) {
    if (pointInBuilding(b, pos.x, pos.z)) return b;
  }
  return null;
}

// Update the contextual prompt ~10x/sec — bestInteraction scans every nearby
// interactable and raycasts line-of-sight, which is too heavy for every frame.
let promptAccum = 1; // >0 so the first frame runs it immediately
function updatePromptThrottled(dt) {
  promptAccum += dt;
  if (promptAccum < 0.1) return;
  promptAccum = 0;
  updatePrompt();
}

function updatePrompt() {
  if (game.craftingOpen) { hud.setPrompt('<b>E</b> / <b>Esc</b> Close workbench'); return; }
  if (game.buildMode || inventory.open) { hud.setPrompt(null); return; }
  const me = entityView.getLocal();
  if (!me) { hud.setPrompt(null); return; }
  const best = bestInteraction();
  if (best) { hud.setPrompt(best.label); return; }
  if (nearestStationable(me.group.position, entityView, game.localId) && buildingAtPoint(me.group.position)) {
    hud.setPrompt('<b>G</b> Station survivor here'); return;
  }
  hud.setPrompt(null);
}

// ---- perf stats ----
const statsEl = document.getElementById('stats');
let fpsAvg = 60, frameMsAvg = 0, statAccum = 0;
// per-frame section timings (ms), EMA'd like frameMsAvg
const perfNow = { anim: 0, world: 0, ui: 0, render: 0 };
const perfAvg = { anim: 0, world: 0, ui: 0, render: 0 };
let lastRebuilt = 0;

// GPU the browser actually renders on — "llvmpipe"/"SwiftShader" here means
// software WebGL, which alone explains a hard fps cap.
const gpuName = (() => {
  try {
    const gl = renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
  } catch { return 'unknown'; }
})();
logClient('gpu', { gpu: gpuName });

function updateStats(dt, workMs) {
  // exponential moving averages
  const fpsNow = dt > 0 ? 1 / dt : 0;
  fpsAvg += (fpsNow - fpsAvg) * 0.1;
  frameMsAvg += (workMs - frameMsAvg) * 0.1;
  for (const k in perfAvg) perfAvg[k] += (perfNow[k] - perfAvg[k]) * 0.1;
  statAccum += dt;
  if (statAccum < 0.25) return; // refresh ~4x/sec
  statAccum = 0;
  // client CPU proxy: share of a 60fps frame budget (16.7ms) spent on JS+render work
  const load = Math.min(999, (frameMsAvg / (1000 / 60)) * 100);
  const info = renderer.info.render;
  const mem = performance.memory
    ? `${(performance.memory.usedJSHeapSize / 1048576).toFixed(0)} MB`
    : 'n/a';
  const rebuilt = worldView.voxelWorld?.rebuilt || 0;
  const chunksPerSec = (rebuilt - lastRebuilt) * 4; // stats refresh ~4x/sec
  lastRebuilt = rebuilt;
  const srv = game.serverStats;
  const srvLine = srv
    ? `<b>SERVER CPU</b> ${srv.cpu.toFixed(0)}% (${srv.cores} cores)  <b>mem</b> ${srv.mem} MB` +
      (srv.tickMs !== undefined ? `  <b>tick</b> ${srv.tickMs.toFixed(1)} ms  <b>state</b> ${(srv.stateBytes / 1024).toFixed(1)} KB` : '')
    : `<b>SERVER</b> …`;
  statsEl.innerHTML =
    `<b>FPS</b> ${fpsAvg.toFixed(0)}   <b>frame</b> ${frameMsAvg.toFixed(1)} ms\n` +
    `<b>anim</b> ${perfAvg.anim.toFixed(1)} | <b>world</b> ${perfAvg.world.toFixed(1)} | <b>ui</b> ${perfAvg.ui.toFixed(1)} | <b>render</b> ${perfAvg.render.toFixed(1)} ms\n` +
    `<b>CLIENT CPU~</b> ${load.toFixed(0)}% (main thread)\n` +
    `<b>client mem</b> ${mem}   <b>gpu</b> ${gpuName.slice(0, 44)}\n` +
    `${srvLine}\n` +
    `<b>draws</b> ${info.calls}  <b>tris</b> ${(info.triangles / 1000).toFixed(1)}k  <b>chunks/s</b> ${chunksPerSec}  <b>ents</b> z:${entityView.zombies.size} p:${entityView.humans.size}`;
}

// ---- day/night cycle ----
// One full day lasts DAY_LENGTH seconds. The phase is derived from the wall
// clock (Date.now) so every client agrees on the time of day without any
// server/protocol traffic. phase: 0=midnight, .25=sunrise, .5=noon, .75=sunset.
const DAY_LENGTH = 600; // seconds (~10 min)
const _sunDir = new THREE.Vector3();
const _c0 = new THREE.Color();
const _c1 = new THREE.Color();
const skyTop = sky?.material.uniforms.topColor.value;
const skyBot = sky?.material.uniforms.bottomColor.value;

const skyUniforms = sky?.material.uniforms;

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const clamp01 = (x) => Math.min(1, Math.max(0, x));
// mix hex color `a` toward `b` by t into `out`, return out
function mix(out, a, b, t) { _c0.setHex(a); _c1.setHex(b); return out.copy(_c0).lerp(_c1, t); }

function updateDayNight(playerPos) {
  // window.__tod pins the phase for deterministic screenshots/debugging
  const phase = typeof window.__tod === 'number'
    ? window.__tod
    : (Date.now() / 1000 % DAY_LENGTH) / DAY_LENGTH;
  const ang = (phase - 0.25) * Math.PI * 2;
  const elev = Math.sin(ang);   // -1 (midnight) .. 1 (noon)
  const horiz = Math.cos(ang);  // east(+)/west(-) travel

  // Key light direction: the sun while it's above the horizon, otherwise the
  // moon (mirrored so it rides above the horizon at night). One shadow-casting
  // light serves the whole cycle.
  const day = elev > 0;
  _sunDir.set(day ? horiz : -horiz, Math.abs(elev), 0.35).normalize();
  sun.position.copy(playerPos).addScaledVector(_sunDir, 120);
  sun.target.position.copy(playerPos);
  sun.target.updateMatrixWorld();

  if (day) {
    mix(sun.color, DAYNIGHT.sunWarm, DAYNIGHT.sunNoon, smooth(0, 0.35, elev));
    sun.intensity = 0.2 + elev * 1.2;
  } else {
    sun.color.setHex(DAYNIGHT.moon);
    sun.intensity = 0.12;
  }

  // Ambient hemisphere dims and cools at night.
  const dayF = smooth(-0.05, 0.25, elev);      // 0 night .. 1 day
  const duskF = clamp01(1 - Math.abs(elev) * 4); // warm band near the horizon
  hemi.intensity = 0.12 + dayF * 0.73;

  // Fog + sky-dome horizon share a color so the chunk edge keeps dissolving.
  mix(scene.fog.color, DAYNIGHT.nightFog, DAYNIGHT.dayFog, dayF);
  scene.fog.color.lerp(_c1.setHex(DAYNIGHT.duskFog), duskF * 0.85);
  if (skyBot) skyBot.copy(scene.fog.color);
  if (skyTop) {
    mix(skyTop, DAYNIGHT.nightSkyTop, DAYNIGHT.daySkyTop, dayF);
    skyTop.lerp(_c1.setHex(DAYNIGHT.duskSkyTop), duskF * 0.5);
  }
  // sky-dome sun/moon disc + cloud tint track the same light direction that
  // casts the shadows, so the visible sun always matches them
  if (skyUniforms) {
    skyUniforms.sunDir.value.copy(_sunDir);
    skyUniforms.sunColor.value.copy(sun.color);
    skyUniforms.dayF.value = dayF;
  }
}

// ---- main loop ----
const waterTintEl = document.getElementById('watertint');
let last = performance.now();
let inputAccum = 0;
let frameNo = 0;
function frame(now) {
  frameNo++;
  const workStart = now;
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  gate.tick(dt);
  let t = performance.now();
  entityView.interpolate(dt, camera.position);
  perfNow.anim = performance.now() - t;

  const me = entityView.getLocal();

  // stream/remesh voxel chunks around the viewpoint + tree-fall animations
  t = performance.now();
  worldView.update(game.buildMode || !me ? camera.position : me.group.position, dt);
  perfNow.world = performance.now() - t;

  viewModel.update(dt);
  viewModel.setVisible(!game.buildMode && !fps.thirdPerson);

  if (game.buildMode) {
    buildCam.update(dt);
    placer.update();
  } else if (me) {
    fps.updateCamera(me.group.position);
    entityView.setHideLocal(!fps.thirdPerson);

    // send input at ~20 Hz
    inputAccum += dt;
    if (inputAccum >= 0.05) {
      inputAccum = 0;
      const mv = fps.getMoveIntent();
      net.input({ move: { x: mv.x, z: mv.z }, sprint: mv.sprint, yaw: fps.yaw, pitch: fps.pitch, jump: game.pendingJump });
      game.pendingJump = false;
    }
  }

  // blue tint while the camera is inside a (mostly full) water cell
  const camCell = cellOf(camera.position.x, camera.position.y, camera.position.z);
  const submerged = (worldView.water.get(vkey(camCell.gx, camCell.gy, camCell.gz)) || 0) >= 6;
  waterTintEl.classList.toggle('hidden', !submerged);

  // keep the sky dome centered on the camera (it's an infinite backdrop)
  if (sky) sky.position.copy(camera.position);
  if (skyUniforms) skyUniforms.time.value += dt; // cloud drift

  // advance the sun/moon + sky colors, anchoring shadows on the player
  updateDayNight(me ? me.group.position : camera.position);

  t = performance.now();
  updatePromptThrottled(dt);
  perfNow.ui = performance.now() - t;
  // shadow maps re-render only on these frames (autoUpdate is off — see scene.js)
  if (sun.castShadow && frameNo % shadowInterval === 0) renderer.shadowMap.needsUpdate = true;
  t = performance.now();
  renderer.render(scene, camera);
  perfNow.render = performance.now() - t;
  updateStats(dt, performance.now() - workStart);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// debug/verification handle (headless checks drive the real client through this)
window.__dbg = { worldView, entityView, net, camera, game, fps };
