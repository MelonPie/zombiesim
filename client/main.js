import * as THREE from 'three';
import { createScene } from './render/scene.js';
import { WorldView } from './render/world.js';
import { EntityView } from './render/entities.js';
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

// ---- bootstrap ----
const canvas = document.getElementById('game');
const { renderer, scene, camera } = createScene(canvas);
const net = new Net();
const worldView = new WorldView(scene);
const entityView = new EntityView(scene);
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
};

// ---- network handlers ----
net.on(S2C.WELCOME, (m) => {
  game.localId = m.id;
  entityView.setLocalId(m.id);
  entityView.setSeed(m.seed);
  if (!worldView.buildingList.length) worldView.buildLayout(m.layout);
  worldView.applyWorld(m.world);
  inventory.setGlobal(m.global);
  inventory.setBelt(m.belt);
  hud.toast('You are alive. Survive.', '#2ecc71');
});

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
  if (e.target.closest && e.target.closest('#towerpopup, #buildmenu, #inventory, #bugmodal, #bugbtn, #quickbar')) return;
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
  if (gate.ready()) {
    const { weapon } = inventory.equippedAmmo();
    const type = attack(net, fps, weapon);
    gate.trigger(weapon);
    const me = entityView.getLocal();
    logClient('attack', { weapon, pos: me ? me.group.position.toArray().map((n) => +n.toFixed(1)) : null, yaw: +fps.yaw.toFixed(2), pitch: +fps.pitch.toFixed(2) });
    if (type === 'ranged') sfx.crossbow(); else sfx.swing();
  }
});

window.addEventListener('mouseup', (e) => { if (e.button === 0) placer.endDrag(); });

// Drag an item from the inventory/quickbar onto the 3D view to drop it in the world.
canvas.addEventListener('dragover', (e) => { if (inventory.drag) e.preventDefault(); });
canvas.addEventListener('drop', (e) => {
  e.preventDefault();
  if (!inventory.drag) return;
  net.dropItem(inventory.drag);
  logClient('dropItem', { item: inventory.drag.id });
  inventory.drag = null;
});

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
  for (const [cid, cp] of Object.entries(worldView.containerPositions)) {
    const bv = worldView.buildings[cp.buildingId];
    if (bv?.containers[cid]?.userData.looted) continue;
    consider(cp.x, cp.y, cp.z, `<b>E</b> Search ${cp.type}`, () => net.scavenge(cp.buildingId, cid));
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

// update the contextual prompt each frame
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
function updateStats(dt, workMs) {
  // exponential moving averages
  const fpsNow = dt > 0 ? 1 / dt : 0;
  fpsAvg += (fpsNow - fpsAvg) * 0.1;
  frameMsAvg += (workMs - frameMsAvg) * 0.1;
  statAccum += dt;
  if (statAccum < 0.25) return; // refresh ~4x/sec
  statAccum = 0;
  // client CPU proxy: share of a 60fps frame budget (16.7ms) spent on JS+render work
  const load = Math.min(999, (frameMsAvg / (1000 / 60)) * 100);
  const info = renderer.info.render;
  const mem = performance.memory
    ? `${(performance.memory.usedJSHeapSize / 1048576).toFixed(0)} MB`
    : 'n/a';
  const srv = game.serverStats;
  const srvLine = srv
    ? `<b>SERVER CPU</b> ${srv.cpu.toFixed(0)}% (${srv.cores} cores)  <b>mem</b> ${srv.mem} MB`
    : `<b>SERVER</b> …`;
  statsEl.innerHTML =
    `<b>FPS</b> ${fpsAvg.toFixed(0)}   <b>frame</b> ${frameMsAvg.toFixed(1)} ms\n` +
    `<b>CLIENT CPU~</b> ${load.toFixed(0)}% (main thread)\n` +
    `<b>client mem</b> ${mem}\n` +
    `${srvLine}\n` +
    `<b>draws</b> ${info.calls}  <b>tris</b> ${(info.triangles / 1000).toFixed(1)}k  <b>ents</b> z:${entityView.zombies.size} p:${entityView.humans.size}`;
}

// ---- main loop ----
let last = performance.now();
let inputAccum = 0;
function frame(now) {
  const workStart = now;
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  gate.tick(dt);
  entityView.interpolate(dt);

  const me = entityView.getLocal();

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

  updatePrompt();
  renderer.render(scene, camera);
  updateStats(dt, performance.now() - workStart);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
