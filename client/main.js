import { install } from '@shared/inventions.js';
import { help } from '@shared/yard.js';
import * as THREE from 'three';
import { createScene, DAYNIGHT } from './render/scene.js';
import { WorldView } from './render/world.js';
import { EntityView } from './render/entities.js';
import { ViewModel, VIEWMODEL_LAYER } from './render/viewmodel.js';
import { ClimbHands } from './render/climbHands.js';
import { MapView } from './ui/map.js';
import { Chat } from './ui/chat.js';
import { FpsControls } from './controls/fpsControls.js';
import { BuildCamera } from './controls/buildCamera.js';
import { Net, S2C, C2S } from './net.js';
import { startLogin, hideLogin } from './ui/login.js';
import { LoadingScreen } from './ui/loading.js';
import { Arrival } from './ui/arrival.js';
import { preloadAssets } from './render/preload.js';
import { HUD } from './ui/hud.js';
import { HordeLLM } from './ui/hordellm.js';
import { StoryUI } from './story/ui.js';
import { sayAt } from './audio/voice.js';
import { BARK_VOICES } from '@shared/voicelines.js';
import { modelFor } from './render/assetConfig.js';
import { chooseStory } from './story/select.js';
import { LootWindow } from './ui/loot.js';
import { OrderWheel, doingOf } from './ui/wheel.js';
import { Inventory } from './ui/inventory.js';
import { setBlockRelief } from './render/blockMaterial.js';
import { BaseBorders } from './render/baseBorder.js';
import { BasePanel, esc } from './ui/basePanel.js';
import { ClanPanel } from './ui/clanPanel.js';
import { BuildMenu } from './ui/buildMenu.js';
import { CraftMenu, BenchLabel, itemName } from './ui/craftMenu.js';
import { isBench } from '@shared/bench.js';
import { TowerPanel } from './ui/towerPopup.js';
import { BuildPlacer } from './game/building.js';
import { nearestStationable, nearestHealable } from './game/survivors.js';
import { attack, AttackGate } from './game/combat.js';
import { sfx } from './audio/sfx.js';
import { Breath } from './ui/breath.js';
import { splinters } from './render/glass.js';
import { hear, worldSound } from './audio/hearing.js';
import { logClient, installErrorCapture } from './clientLog.js';
import { mountBugReport, captureCanvas } from './ui/bugreport.js';
import { loadAssetConfig } from './render/assetConfig.js';
import { PLAYER, STRUCTURES, CROP, DAYCYCLE, ANIMAL, COOK, BREATH } from '@shared/constants.js';
import { getItem } from '@shared/items.js';
import { baseAt, mayStaff } from '@shared/bases.js';
import { seatOf, placesOf, standsBack } from '@shared/seats.js';
import { sleepDark } from './ui/sleep.js';

installErrorCapture();
import { pointInBuilding } from '@shared/worldgen.js';
import { waterTop } from '@shared/lakes.js';
import { roofOver, groundValue } from '@shared/voxel.js';

// ---- bootstrap ----
const canvas = document.getElementById('game');
const { renderer, scene, camera, sun, hemi } = createScene(canvas);
const sky = scene.getObjectByName('sky');
const net = new Net();
// The loading screen (#79): up from the first download until the click that enters. Meanwhile the server keeps our
// body safe (server/arriving.js), and nothing is heard or shown: messages wait in `held`.
const arrival = new Arrival();
net.arriving = true;
const held = { toasts: new Map(), story: null };
const screen = new LoadingScreen(arrival, document.body.dataset.mode || 'survival', { onEnter: () => enterGame() });
const worldView = new WorldView(scene);
const entityView = new EntityView(scene, worldView);
const viewModel = new ViewModel(scene, camera);
const climbHands = new ClimbHands(scene);
const fps = new FpsControls(canvas, camera);
fps.roofOver = (x, z, y, to) => worldView.vctx && roofOver(worldView.vctx, x, z, y, to);
fps.keepOut = (x, y, z) => (worldView.vctx ? groundValue(worldView.vctx, x, y, z) : -1);
const buildCam = new BuildCamera(canvas, camera);
const chat = new Chat(net, { // player chat + the cheat menu it can unlock
  onFocus: () => { fps.releaseKeys(); fps.setEnabled(false); }, // it swallows the keys
  onBlur: () => releaseMouse(),
  toast: (msg, color) => hud.toast(msg, color),
  onWholeMap: (on) => map.setWhole(on),
});
const map = new MapView(worldView, entityView); // M: the muddy paper map
const hud = new HUD();
const showToast = hud.toast.bind(hud);
hud.toast = (text, color) => { if (arrival.up) held.toasts.set(text, color); else showToast(text, color); };
const hordeLlm = new HordeLLM(); // organized horde plans + lobby chat (llmzombie.html only)
const inventory = new Inventory(net);
// story.html only: goals, conversations, trials and the things to use (S2C.STORY)
const story = document.body.dataset.mode === 'story' ? new StoryUI(net, scene, camera, {
  grab: () => { map.close(); loot.close(); fps.setEnabled(false); }, release: () => releaseMouse(),
  setDay: (phase) => setDayPhase(phase), me: () => entityView.getLocal()?.group.position, person: (id) => entityView.humans.get(id)?.group.position, zombie: (id) => entityView.zombies.get(id)?.group.position,
  bone: (id, name) => (entityView.humans.get(id) || entityView.zombies.get(id))?.character?.bone(name) || null, reach: (id, to) => entityView.humans.get(id)?.character?.reach(to),
  solids: () => worldView.solids, bubble: (id, text) => entityView.say(id, text),
  ear: () => { listen(); return ear; },
  engine: () => worldView.structures['st-generator']?.position, // stands there from the moment it is mended
}) : null;
// A story has no build mode (#64): its page lacks the screens, and these three are null there.
const buildMenu = story ? null : new BuildMenu(net, inventory);
const craftMenu = new CraftMenu(net, inventory, { onClose: () => closeCrafting() });
const benchLabel = new BenchLabel();
let benches = new Map(); // id -> what lies on a workbench (S2C.STATE), see server/bench.js
craftMenu.saving = () => { const p = entityView.getLocal()?.group.position; return p ? help(Object.values(worldView.structureData), p.x, p.z, 'cheaper') : 0; };
const shards = splinters(scene);
const placer = story ? null : new BuildPlacer(scene, buildCam, worldView, buildMenu, net, sfx);
if (placer) {
  placer.body = () => entityView.getLocal()?.group.position;
  placer.onRefused = (why) => { hud.toast(why, '#e74c3c'); sfx.error(); };
}
const borders = new BaseBorders(scene, worldView);
const gate = new AttackGate();
const loot = new LootWindow(net, { onClose: () => releaseMouse() });

// Talking to a survivor: the wheel first, their bag from there.
const wheel = new OrderWheel({
  onPick: (id, what) => {
    if (what === 'join') net.recruit(id);
    else if (what === 'bag') net.crewBag(id); // answered with S2C.CREW_BAG
    else net.crewOrder(id, what);
  },
  onClose: (id, keep) => { if (!keep) { net.crewTalk(id, false); releaseMouse(); } },
});
function openWheel(id) {
  const e = entityView.humans.get(id);
  if (!e) return;
  map.close();
  loot.close();
  net.crewTalk(id, true);
  wheel.show(id, e.data, game.bases);
  fps.setEnabled(false);
}
// The menu of a base's marker.
const basePanel = new BasePanel({ onRename: (id, name) => net.renameBase(id, name), onClose: () => releaseMouse() });
function openBase(id) {
  const s = worldView.structureData[id];
  if (!s) return;
  map.close();
  loot.close();
  basePanel.show(s);
  refreshBase();
  fps.releaseKeys(); // the name field swallows the keyups
  fps.setEnabled(false);
}
function refreshBase() {
  if (!basePanel.open) return;
  const s = worldView.structureData[basePanel.id], p = entityView.getLocal()?.group.position;
  basePanel.refresh(s, s && p ? Math.hypot(p.x - s.x, p.z - s.z) : Infinity);
  if (!basePanel.open) return;
  const people = [];
  for (const { data: d } of entityView.humans.values()) {
    if (d.controlled || d.base !== s.id) continue;
    const garden = worldView.structureData[d.tower]?.type === 'garden';
    people.push({ name: d.name || 'Survivor', hp: d.hp, maxHp: d.maxHp, doing: garden ? 'tending the garden' : doingOf(d), away: d.order === 'follow' });
  }
  basePanel.people(people);
}
// The crew of players (#77): P or the button, where the server has any (`clans` in WELCOME).
const clanBtn = document.getElementById('clanbtn');
const clanPanel = new ClanPanel({
  me: () => game.name || '',
  act: (action, more) => net.clan(action, more),
  onOpen: () => { fps.releaseKeys(); fps.setEnabled(false); }, // the name field swallows the keyups
  onClose: () => releaseMouse(),
});
function toggleClan() {
  if (!game.clans || game.dead) return;
  if (!clanPanel.open) closePanels();
  clanPanel.toggle();
}
clanBtn?.addEventListener('click', () => { clanBtn.blur(); toggleClan(); });
net.on(S2C.CLAN, (m) => {
  if (m.view) {
    for (const i of clanPanel.set(m.view)) hud.toast(`${i.from} invites you to ${i.name} (P)`, '#3498db');
    clanBtn?.classList.toggle('asked', m.view.invites.length > 0);
  }
  if (m.failed) { clanPanel.failed(); hud.toast(m.failed, '#e74c3c'); }
  for (const text of m.news || []) hud.toast(text, '#f1c40f');
});
// Back to looking around, unless another panel still needs the mouse.
function releaseMouse() {
  if (!inventory.open && !game.craftingOpen && !game.buildMode && !game.settingsOpen && !bug.isOpen && !loot.open && !wheel.open && !basePanel.open && !clanPanel.open && !chat.typing && !chat.menuOpen && !story?.panel) fps.setEnabled(true);
}
// A chest or searched furniture opened with E: the inventory with only that on the right (server/stash.js).
let storeOpen = null; // its id, while this page shows it
let storeShut = null; // the one closed here, until the server has heard of it
function showStore(id) {
  if (id !== storeShut) storeShut = null;
  if (id === storeOpen || (id && id === storeShut)) return;
  if (!id) { // closed by the server: walked off, or it is gone. If we closed it, storeOpen is null already
    storeOpen = null;
    if (inventory.open && !inventory.crew) { inventory.toggle(); releaseMouse(); }
    return;
  }
  if (game.dead || game.craftingOpen || game.buildMode || game.settingsOpen || basePanel.open || clanPanel.open || wheel.open) { net.closeContainer(); return; }
  storeOpen = id;
  map.close();
  loot.close();
  if (!inventory.open) inventory.toggle();
  fps.setEnabled(false);
}
function closeStore() {
  if (!storeOpen) return;
  storeShut = storeOpen;
  storeOpen = null;
  net.closeContainer();
}
function closeBag() {
  if (!inventory.crew) return;
  net.crewTalk(inventory.crew.id, false);
  inventory.setCrew(null);
}

// Non-weapon items with a first-person viewmodel of their own (see PLACEMENTS in
// render/viewmodel.js).
const HELD_ITEMS = new Set(['torch', 'strawberry', 'medkit', 'flashlight', 'food', 'meat', 'rawmeat']);

// One pass over the streamed humans (the server broadcasts all of them, so these
// counts are world-wide, not just what is on screen):
//   crew      recruited faction survivors — player bodies are not crew
//   idle      of those, neither stationed in a building nor manning a tower
//   available of those, free to garrison `post`, a tower or garden (stationed ones may be pulled, people of another base not)
//   free      wanderers nobody has recruited yet
function surveySurvivors(post = null) {
  const base = post && baseAt(Object.values(worldView.structureData), post.x, post.z);
  const c = { crew: 0, idle: 0, available: 0, free: 0 };
  for (const [id, e] of entityView.humans) {
    if (id === game.localId) continue;
    const d = e.data;
    if (d.controlled) continue; // another player, not a survivor of ours
    if (d.faction) {
      c.crew++;
      if (!d.tower && mayStaff(base, d.base)) c.available++;
      if (!d.tower && !d.stationed) c.idle++;
    } else if (d.wandering) {
      c.free++;
    }
  }
  return c;
}
const towerPanel = story ? null : new TowerPanel(net, worldView, (post) => surveySurvivors(post).available);

const game = {
  localId: null,
  maxHp: PLAYER.MAX_HEALTH,
  buildMode: false,
  interaction: null, // { type, label, ... }
  flashlightOn: false,
  air: BREATH.AIR, // seconds left under water
  dead: false, // no body on the server: every gameplay input is a no-op
};

// Another body starts with full air. In Survival it comes before the next frame, which would take the change
// for coming up and gasp.
const breath = new Breath(sfx);
function freshAir() {
  game.air = BREATH.AIR;
  hud.setAir(undefined);
  breath.reset();
}

// Death lock. The server drops a downed client's body (horde: until the wave is
// cleared) and then ignores its messages — but the client kept firing muzzle
// flashes, gunshots and viewmodel kicks over a frozen health bar, so being dead
// looked exactly like being alive (report oh6cg: "i was dead with 10 hp left and
// could still shoot while being dead"). One flag gates every input path.
function setDead(on, text = '') {
  if (game.dead === on) return;
  game.dead = on;
  freshAir();
  hud.setDowned(on, text);
  if (on) {
    sleepDark();
    map.close();
    stopSearch();
    wheel.close();
    basePanel.close();
    clanPanel.close();
    inventory.setCrew(null);
    storeOpen = null;
    loot.close(false); // the server dropped us from it already
    // close the gameplay panels only — a bug report being typed when the wave
    // caught you must survive (that is exactly when people file one)
    if (inventory.open) { inventory.toggle(); fps.setEnabled(true); }
    if (game.craftingOpen) closeCrafting();
    if (towerPanel?.open) towerPanel.close();
    if (game.buildMode) toggleBuildMode(); // its camera has no body to return to
    setFlashlight(false);
    hud.setPrompt('');
    game.interaction = null;
  }
}

// Flashlight: craftable item; it has to be *carried* (belt or the private
// player inventory) for F to toggle the camera-mounted spot — one sitting in the
// shared global stash is back at base, not in your hand. No castShadow — an extra
// shadow pass per frame would undo the shadow-budget perf work.
const flashlight = new THREE.SpotLight(0xfff2d0, 0, 30, 0.48, 0.45, 1.4);
flashlight.layers.enable(VIEWMODEL_LAYER); // also lights the in-hand weapon pass
flashlight.position.set(0.12, -0.18, 0); // just off the eye, like a hand-held lamp
camera.add(flashlight);
flashlight.target.position.set(0, -0.25, -4);
camera.add(flashlight.target); // viewModel already put the camera in the scene

function hasFlashlight() {
  if (Object.keys(inventory.player || {}).some((id) => getItem(id)?.fx?.lamp) || inventory.belt?.some((b) => b && getItem(b.id)?.fx?.lamp)) return true;
  if ((inventory.player?.flashlight || 0) > 0) return true;
  return !!inventory.belt?.some((s) => s && s.id === 'flashlight');
}

function setFlashlight(on) {
  game.flashlightOn = on;
  flashlight.intensity = on ? 45 : 0;
}

function toggleFlashlight() {
  if (!hasFlashlight()) {
    // distinguish "you own one, it's just in the stash" from "you have none"
    hud.toast(
      (inventory.global?.flashlight || 0) > 0
        ? `Your flashlight is in the ${game.bases ? 'base' : 'stash'} — take it with you (I)`
        : 'You need a flashlight — craft one at a workbench',
      '#e74c3c',
    );
    sfx.error();
    return;
  }
  setFlashlight(!game.flashlightOn);
  hud.toast(game.flashlightOn ? 'Flashlight on' : 'Flashlight off', '#f1c40f');
  sfx.place();
}

// ---- network handlers ----
net.on(S2C.WELCOME, (m) => {
  install(m.inventions); // before anything that looks up a recipe or an item
  game.localId = m.id;
  game.conn = m.conn;
  entityView.setLocalId(m.id);
  entityView.setSeed(m.seed);
  setDayPhase(m.dayPhase); // time of day is the server's — a fresh run starts in the morning
  // a different seed or number means a brand-new world (horde arena reset after a game
  // over, the map of Survival started over) — WorldView can't rebuild in place, so reload the page cleanly
  if (worldView.buildingList.length && (worldView.seed !== m.seed || (worldView.layout.born || 0) !== (m.layout.born || 0))) {
    location.reload();
    return;
  }
  if (!worldView.buildingList.length) { worldView.buildLayout(m.layout); map.setWorld(m.layout, net.name || ''); }
  worldView.setDrawDistance(drawDist); // apply the saved performance setting
  entityView.setCullDistance(drawDist);
  worldView.applyWorld(m.world);
  worldView.setWater(m.water);
  game.bases = !!m.bases;
  game.clans = !!m.clans;
  game.name = m.name; // as the server has it
  clanBtn?.classList.toggle('hidden', !game.clans);
  if (m.bases) { inventory.setView({ global: {}, base: null, store: null, places: null }); storeOpen = null; craftMenu.setStashName('Base'); } else inventory.setGlobal(m.global);
  inventory.setPlayer(m.playerInv, m.squares);
  inventory.setMags(m.mags);
  inventory.setBelt(m.belt);
  if (buildMenu) buildMenu.bases = !!m.bases;
  craftMenu.instant = !!m.instantCraft; // the horde: no work at the bench
  setDead(false); // a welcome always comes with a fresh, living body
  freshAir();
  arrival.welcomed();
  if (!story) hud.toast('You are alive. Survive.', '#2ecc71');
});

net.on(S2C.WATER, (m) => worldView.applyWaterChanges(m.changes));

// Organized horde: leader plans + lobby chat (only ever sent to horde clients)
net.on(S2C.CHAT, (m) => chat.apply(m));
net.on(S2C.HORDE, (m) => hordeLlm.apply(m));
net.on(S2C.STORY, (m) => { if (arrival.up) held.story = m; else story?.apply(m); }); // each is a whole view

net.on(S2C.STATE, (m) => {
  entityView.applyState(m);
  benches = new Map((m.benches || []).map((b) => [b.id, b]));
  updateLocalHud(m.players);
  hud.setSurvivors(surveySurvivors());
  if (m.wave) hud.setWave(m.wave); // horde mode wave counter
  handleEvents(m.events || []);
  if (towerPanel?.open) towerPanel.refresh();
  refreshBase();
});

net.on(S2C.WORLD, (m) => {
  worldView.applyWorld(m);
  if (towerPanel?.open) towerPanel.refresh();
  refreshBase();
});

net.on(S2C.INVENTORY, (m) => {
  if (m.global && game.bases) { inventory.setView(m); basePanel.setStorage(m); showStore(m.store?.id || null); } else if (m.global) inventory.setGlobal(m.global);
  if (m.player) inventory.setPlayer(m.player, m.squares);
  if (m.mags) inventory.setMags(m.mags);
  if (m.belt) inventory.setBelt(m.belt);
  if (buildMenu?.open) buildMenu.render();
  craftMenu.render();
});

// Your loot window: contents when it opens or changes, null when you walked off.
net.on(S2C.CONTAINER, (m) => {
  stopSearch();
  if (!m.items?.length) { // null: you walked off; []: someone took the last of it
    if (loot.open) loot.close(!!m.items);
    else if (m.items) net.closeContainer();
    return;
  }
  if (!loot.open && (inventory.open || game.craftingOpen || game.buildMode || game.settingsOpen || basePanel.open || clanPanel.open)) { net.closeContainer(); return; }
  const type = worldView.containerPositions[m.containerId]?.type || 'container';
  map.close();
  loot.show(m.containerId, type, m.items);
  fps.setEnabled(false); // free the mouse to pick items
});

// A survivor's bag: opens the inventory with their things beside yours; null when
// they are out of reach (you walked off, or a fight called them away).
net.on(S2C.CREW_BAG, (m) => {
  const name = entityView.humans.get(m.survivorId)?.data.name || 'Survivor';
  if (!m.items) {
    if (inventory.crew?.id !== m.survivorId) return;
    inventory.setCrew(null);
    if (inventory.open) { inventory.toggle(); releaseMouse(); }
    return;
  }
  inventory.setCrew(m.survivorId, name, m.items);
  if (!inventory.open) { inventory.toggle(); fps.setEnabled(false); }
});

net.on(S2C.SERVERSTATS, (m) => { game.serverStats = m; });

net.on(S2C.DEATH, (m) => {
  const horde = document.body.dataset.mode === 'horde';
  // In Survival RESPAWN follows in the same tick (you take over a
  // survivor), so the lock lifts again before the next frame is drawn.
  const starved = m.cause === 'hunger', drowned = m.cause === 'drown';
  setDead(true, starved ? 'YOU STARVED' : drowned ? 'YOU DROWNED' : horde ? 'YOU ARE DOWN\nback when this wave is cleared' : story ? 'YOU DIED\nback to the last goal' : 'YOU DIED');
  if (!story) hud.toast(horde ? 'You are down — back when this wave is cleared' : starved ? 'You starved.' : drowned ? 'You drowned.' : 'You died!', '#e74c3c');
  if (!arrival.up) sfx.zombieDie();
});
net.on(S2C.RESPAWN, (m) => {
  game.localId = m.id;
  game.conn = m.conn;
  entityView.setLocalId(m.id);
  setDead(false);
  if (!story) hud.toast('You took over a survivor.', '#3498db');
});

net.on('close', () => sleepDark());
net.on('open', () => { console.log('[net] connected'); hideLogin(); });
net.on('connecting', () => arrival.connecting()); // not before there is a name
net.on(S2C.AUTH_ERROR, (m) => { arrival.answered(); if (net.onAuthError) net.onAuthError(m.reason); });
// Preload every model/texture before connecting, so first-use loads never happen mid-game (see
// render/preload.js); meanwhile one picks a story. Fetch the asset overrides (set via /debug) first — the entity
// and world factories read the config synchronously once server state arrives.
let goOn; // without a download that never ends (arrivalFrame)
const downloads = Promise.race([
  new Promise((done) => { goOn = done; }),
  loadAssetConfig().then(() => preloadAssets((n, of) => arrival.downloaded(n, of))).catch((e) => console.warn('[loading]', e)),
]);
Promise.all([downloads, story && chooseStory()]).then(() => startLogin(net)); // the name prompt if there is none, then connects

// The click. All of it in here, or the browser refuses the mouse.
function enterGame() {
  net.enter();
  freshAir();
  if (held.story) story?.apply(held.story);
  for (const [text, color] of held.toasts) hud.toast(text, color);
  held.toasts.clear(); held.story = null;
  screen.hide();
  if (!story?.panel) fps._lock();
}

// ---- HUD from local player state ----
function updateLocalHud(players) {
  const me = players.find((p) => p.id === game.localId);
  if (!me) return;
  game.maxHp = me.maxHp;
  hud.setHealth(me.hp, me.maxHp);
  hud.setHunger(me.hunger);
  hud.setAir(me.lungs);
  game.air = me.lungs ?? BREATH.AIR;
  inventory.setHungry(me.hunger !== undefined);
  // server is authoritative on which belt slot is equipped
  if (typeof me.equipped === 'number') inventory.setEquipped(me.equipped);
  const { weapon, ammo, mag } = inventory.equippedAmmo();
  hud.setWeapon(weapon, ammo, mag);
  // dropping/losing the flashlight while it's on switches it off
  if (game.flashlightOn && !hasFlashlight()) setFlashlight(false);
  // placeables (torch) and consumables (strawberry, medkit) aren't weapons —
  // they show their own viewmodel
  const held = inventory.equippedItemId();
  viewModel.setWeapon(HELD_ITEMS.has(held) ? held : weapon);
}

// Where we listen from: our body, also while the build camera is elsewhere; the last one while dead.
const ear = { x: 0, y: 0, z: 0, yaw: 0 };
function listen() {
  const p = entityView.getLocal()?.group.position;
  if (p) { ear.x = p.x; ear.y = p.y; ear.z = p.z; }
  ear.yaw = fps.yaw;
}

let lastHp = PLAYER.MAX_HEALTH;
function handleEvents(events) {
  if (arrival.up) { // nothing is heard or shown yet, only the clock counts
    for (const e of events) if (e.kind === 'dayPhase') setDayPhase(e.phase);
    lastHp = entityView.getLocal()?.data.hp ?? lastHp;
    return;
  }
  listen();
  for (const e of events) {
    const heard = worldSound(e, ear, game.localId);
    if (heard) sfx.at(heard.sound, heard);
    switch (e.kind) {
      case 'scavenge':
        if (e.by === game.localId) {
          stopSearch();
          const txt = e.loot.map(([id, q]) => `${q} ${id}`).join(', ');
          hud.toast(txt ? `Found: ${txt}` : 'Nothing inside', '#f1c40f');
          sfx.scavenge();
        }
        break;
      case 'craft': if (e.target === game.localId) { hud.toast(`${e.taken ? 'Took' : 'Crafted'} ${e.n > 1 ? `${e.n} ` : ''}${itemName(e.item)}`, '#2ecc71'); if (e.taken) sfx.pickup(); else sfx.craft(); } break;
      case 'craftCancel': if (e.target === game.localId) { hud.toast('Stopped. The material is back.', '#f1c40f'); sfx.pickup(); } break;
      case 'benchBusy': if (e.target === game.localId) { hud.toast('Somebody is already making something here', '#e74c3c'); sfx.error(); } break;
      case 'recruit': if (e.by === game.localId) hud.toast('Survivor recruited!', '#2ecc71'); break;
      case 'station': hud.toast('Survivor stationed.', '#3498db'); break;
      case 'garrison': if (e.by === game.localId) hud.toast('Survivor manning the tower.', '#3498db'); break;
      case 'ungarrison': hud.toast('Tower vacated.', '#999'); break;
      case 'humanDie':
        entityView.spawnCorpse(e.x, e.z, e.y, 'human', e.id, e.push);
        if (e.faction && !e.controlled) hud.toast('A survivor died!', '#e74c3c');
        break;
      case 'explosion':
        if (e.hit && e.by === game.localId) hud.hitMarker(e.kill);
        entityView.spawnExplosion(e.x, e.y, e.z, e.radius); break;
      case 'dayPhase': setDayPhase(e.phase); sleepDark(); break; // someone turned the clock, or all slept
      case 'inBed': hud.toast(`${e.n} of ${e.of} players are in bed`, '#9bb8e8'); break;
      case 'sleepIn': if (!game.dead && entityView.getLocal()?.data.sit) sleepDark(e.in); break;
      case 'sleepOff': sleepDark(); break;
      case 'doorBlockedBy': if (e.target === game.localId) { hud.toast('Something is in the way', '#e74c3c'); sfx.error(); } break;
      case 'zombieDie': entityView.spawnCorpse(e.x, e.z, e.y, 'zombie', e.id, e.push); break;
      case 'cutUp': if (e.target === game.localId) { stopSearch(); hud.toast(`Got ${e.got.map(([id, n]) => `${n} ${getItem(id).name.toLowerCase()}`).join(', ')}`, '#2ecc71'); sfx.scavenge(); } break;
      case 'cooked': if (e.target === game.localId) { stopSearch(); hud.toast(`Cooked ${e.n} ${e.n > 1 ? 'pieces' : 'piece'} of meat`, '#2ecc71'); sfx.craft(); } break;
      case 'holdEnd': if (e.target === game.localId) stopSearch(); break;
      case 'noMeat': if (e.target === game.localId) { stopSearch(); hud.toast('You have no raw meat with you', '#999'); sfx.error(); } break;
      case 'noWood': if (e.target === game.localId) { stopSearch(); hud.toast('The fire needs a piece of wood', '#e74c3c'); sfx.error(); } break;
      case 'weak': if (e.target === game.localId) { hud.toast('You are getting weak. Eat something.', '#e74c3c'); sfx.error(); } break;
      case 'starterGear': if (e.target === game.localId) { if (e.ok) hud.toast('Starting gear added', '#2ecc71'); else { hud.toast('Only once per life', '#999'); sfx.error(); } } break;
      case 'noRoom': if (e.target === game.localId) { hud.toast('There is no room for all of it', '#e74c3c'); sfx.error(); } break;
      case 'noSeat': if (e.target === game.localId) { hud.toast(e.lie ? 'There is no room to lie down' : 'No room to sit there', '#999'); sfx.error(); } break;
      case 'noHeadroom': if (e.target === game.localId) hud.toast('No room to stand up', '#999'); break;
      case 'needFood': if (e.target === game.localId) { hud.toast('You need food first.', '#e74c3c'); sfx.error(); } break;
      case 'full': if (e.target === game.localId) { hud.toast('You are full.', '#999'); sfx.error(); } break;
      case 'mustCook': if (e.target === game.localId) { hud.toast('It has to be cooked first.', '#e74c3c'); sfx.error(); } break;
      case 'arrowHit':
        if (e.head && e.by === game.localId) hud.headshotMarker();
        if (e.hit && e.by === game.localId) hud.hitMarker(e.kill);
        break;
      case 'meleeHit':
        if (e.by === game.localId) hud.hitMarker(e.kill);
        break;
      case 'say': entityView.say(e.id, e.text); callOut(e); break;
      case 'towerFire': worldView.aimTower(e.from, e.to); break;
      case 'glassBreak': shards.burst(e.at); break;
      case 'pickup': if (e.target === game.localId) { hud.toast('Picked up arrow', '#3498db'); sfx.pickup(); } break;
      case 'dryFire': if (e.target === game.localId) { hud.toast('Out of ammo!', '#e74c3c'); sfx.error(); } break;
      case 'reload':
        if (e.target === game.localId) {
          hud.setReloading(e.time);
          viewModel.playReload(e.time);
          sfx.reload();
        }
        break;
      case 'harvest':
        if (e.target === game.localId) { hud.toast(e.item === 'food' ? `Took ${e.qty} ${e.qty > 1 ? 'cans' : 'can'}` : `Harvested ${e.qty} strawberries`, '#2ecc71'); sfx.scavenge(); }
        break;
      case 'eat': {
        const heal = e.item === 'medkit' ? () => sfx.heal() : () => sfx.eat();
        if (e.target === game.localId) {
          hud.toast(e.by && e.by !== game.localId ? `${e.name || 'Someone'} healed you +${e.heal} HP` : [e.fed && `+${e.fed} food`, (e.heal || !e.fed) && `+${e.heal} HP`].filter(Boolean).join(', '), '#2ecc71');
          heal();
        } else if (e.by === game.localId) {
          hud.toast(`Healed ${e.name || 'ally'} +${e.heal} HP`, '#2ecc71');
          heal();
        }
        break;
      }
      case 'drink': if (e.target === game.localId) { hud.toast(`+${e.heal} HP`, '#2ecc71'); sfx.drink(); } break;
      case 'filled': if (e.target === game.localId) { hud.toast(`Filled ${e.cups} ${e.cups > 1 ? 'cups' : 'cup'} of water`, '#3498db'); sfx.drink(); } break;
      case 'flaskEmpty': if (e.target === game.localId) { hud.toast('Empty: fill it at a rain barrel', '#999'); sfx.error(); } break;
      case 'restedEnough': if (e.target === game.localId) { hud.toast('You just had a rest', '#999'); sfx.error(); } break;
      case 'barrelEmpty': if (e.target === game.localId) { hud.toast('The barrel is empty', '#999'); sfx.error(); } break;
      case 'refill':
        if (e.target !== game.localId) break;
        if (e.got.length) { hud.toast(`Took ${e.got.map(([id, n]) => (n > 1 ? `${n} ${id}s` : id)).join(', ')}`, '#2ecc71'); sfx.pickup(); } else { hud.toast(game.bases ? 'Nothing you need in this base' : 'Nothing you need in the shared stash', '#999'); sfx.error(); }
        break;
      case 'alarm': {
        const p = entityView.getLocal()?.group.position;
        if (p && Math.hypot(p.x - e.x, p.z - e.z) < 70) { hud.toast(`The bell rings: ${e.n > 1 ? `${e.n} zombies` : 'a zombie'} from the ${e.from}!`, '#f39c12'); }
        break;
      }
      case 'eatFull': if (e.target === game.localId) { hud.toast('Already at full health', '#999'); sfx.error(); } break;
      case 'needBench': if (e.target === game.localId) { hud.toast('Need a crafting bench nearby', '#e74c3c'); sfx.error(); } break;
      case 'placeBlocked': if (e.target === game.localId) { hud.toast(e.reason || 'Can only build in a safe area', '#e74c3c'); sfx.error(); } break;
      case 'cantAfford': if (e.target === game.localId) { hud.toast('Not enough materials', '#e74c3c'); sfx.error(); } break;
      // horde mode wave events
      case 'waveStart':
        hud.announceWave(`WAVE ${e.wave}`, '#e74c3c');
        hud.toast(`Wave ${e.wave}: ${e.count} zombies incoming!`, '#e74c3c');
        sfx.zombieDie();
        break;
      case 'waveClear':
        hud.announceWave(`WAVE ${e.wave} CLEARED`, '#2ecc71');
        hud.toast('Wave cleared — supplies added to the global stash', '#2ecc71');
        sfx.craft();
        break;
      case 'gameOver':
        hud.announceWave(`GAME OVER — ${e.wave} ${e.wave === 1 ? 'WAVE' : 'WAVES'} SURVIVED`, '#e74c3c');
        sfx.humanDie();
        break;
      default: break;
    }
  }
  // local damage feedback
  const me = entityView.getLocal();
  if (me && me.data.hp < lastHp && game.air > 0) sfx.hurt(); // without air one chokes instead (ui/breath.js)
  if (me) lastHp = me.data.hp;
}

// A survivor calls out ("Help!"): heard from where they stand, in a voice that fits the look.
function callOut(e) {
  const who = entityView.humans.get(e.id), me = entityView.getLocal();
  if (!who || !me || typeof e.text !== 'string') return;
  const p = who.group.position, d = Math.hypot(p.x - me.group.position.x, p.y - me.group.position.y, p.z - me.group.position.z);
  const female = /female/.test(who.data.look || modelFor('survivor', e.id) || '');
  sayAt(BARK_VOICES[female ? 'female' : 'male'], e.text, d, story?.voices.on === false ? 0 : 0.8, hear(p, ear, Infinity).pan);
}

// ---- input / mode toggles ----
window.addEventListener('keydown', (e) => {
  if (e.repeat) return;
  // when typing in a text field (e.g. bug report), ignore the game bindings —
  // ui/bugreport.js handles Escape for its own modal
  if (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT') return;
  if (e.code === 'Enter' && !wheel.open && !basePanel.open && !clanPanel.open && !story) { e.preventDefault(); chat.focus(); return; } // the dead may talk too
  // downed: nothing but Escape (panels) does anything — the server has no body
  // of ours left to act on, so these would be silent no-ops
  if (game.dead && e.code !== 'Escape') return;
  if (wheel.key(e.code)) return;
  if (e.code === 'KeyX' && cancelBench()) return; // before the story, where X is the repeller
  if (story?.key(e.code)) return;
  switch (e.code) {
    case 'KeyI': toggleInventory(); break;
    case 'KeyM': toggleMap(); break;
    case 'KeyP': toggleClan(); break;
    case 'KeyB': if (!story) toggleBuildMode(); break;
    case 'KeyV': fps.toggleView(); break;
    case 'KeyE': if (basePanel.open) basePanel.close(); else if (clanPanel.open) clanPanel.close(); else if (loot.open) loot.takeAll(); else if (storeOpen) toggleInventory(); else doInteract(); break;
    case 'KeyF': toggleFlashlight(); break;
    case 'KeyG': if (!story) doStation(); break;
    case 'KeyL': hordeLlm.toggle(); break; // hide/show the horde plans + chat
    case 'KeyR': if (!game.buildMode) net.reload(); break; // R rotates the ghost in build mode
    case 'Space': game.pendingJump = true; inputAccum = 0.05; e.preventDefault(); break; // with the next frame
    case 'Escape': closePanels(); break;
    default:
      if (e.code.startsWith('Digit')) {
        const n = parseInt(e.code.slice(5), 10);
        if (n >= 1 && n <= 8) { net.equip(n - 1); inventory.setEquipped(n - 1); }
      }
  }
});

window.addEventListener('keyup', (e) => { if (e.code === 'KeyE') { cancelSearch(); story?.letGo(); } });
window.addEventListener('blur', () => { cancelSearch(); fps.releaseKeys(); sendInput(); }); // no frame may follow in a hidden tab

window.addEventListener('mousedown', (e) => {
  if (e.button !== 0) return;
  // ignore clicks that land on a UI panel/button (let the DOM handle them)
  if (e.target.closest && e.target.closest('#towerpopup, #basepanel, #clanpanel, #clanbtn, #buildmenu, #craftmenu, #inventory, #bugmodal, #bugbtn, #settingsmodal, #settingsbtn, #quickbar, #lootwindow, #chat, #cheatbtn, #cheatmenu, .story-panel')) return;
  if (wheel.open || basePanel.open || clanPanel.open || story?.panel) return;
  if (game.dead) return; // no body: no shooting, no building, no torch
  if (entityView.getLocal()?.data.mantle) return; // nor with both hands on an edge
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
  if (map.open) { map.close(); return; } // hands full: the first click puts it away
  // sitting, with the weapon put away: up first. Eating goes on below
  const seated = entityView.getLocal()?.data.sit, inHand = getItem(inventory.equippedItemId());
  if (seated && inHand?.category !== 'consumable' && !inHand?.feeds) { net.sit(); return; }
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
  // equipped consumable (strawberry, medkit): left-click uses one instead of
  // attacking — a medkit goes to the hurt ally in front of you, the server picks
  // the target the same way updatePrompt does
  const consumable = getItem(inventory.equippedItemId());
  // (raw meat goes the same way: the server says that it has to be cooked)
  if (consumable && (consumable.category === 'consumable' || consumable.id === 'rawmeat' || (consumable.feeds && inventory.hungry))) {
    if (gate.ready()) {
      net.consume();
      gate.hold(consumable.useTime || CROP.EAT_TIME);
      viewModel.kick();
    }
    return;
  }
  if (gate.ready()) {
    const { weapon, mag } = inventory.equippedAmmo();
    // an empty / mid-reload gun doesn't go bang — the click still goes out (the
    // server starts the reload from it), it just makes no shot
    const fires = mag !== 0 && !hud.isReloading();
    const type = attack(net, fps, weapon);
    gate.trigger(weapon);
    const me = entityView.getLocal();
    logClient('attack', { weapon, pos: me ? me.group.position.toArray().map((n) => +n.toFixed(1)) : null, yaw: +fps.yaw.toFixed(2), pitch: +fps.pitch.toFixed(2) });
    if (!fires) return;
    viewModel.kick();
    if (weapon === 'pistol' || weapon === 'rifle') sfx.gunshot();
    else if (weapon === 'grenade') sfx.throwPin();
    else if (type === 'ranged') sfx.crossbow();
    else sfx.swing();
  }
});

window.addEventListener('mouseup', (e) => { if (e.button === 0) placer?.endDrag(); });

// Mousewheel cycles the toolbelt (build mode keeps the wheel for camera zoom;
// open panels keep it for scrolling). Ctrl+wheel while playing would browser-zoom
// the page — the "UI suddenly half size" trap — so it's swallowed during pointer lock.
//
// One notch = one slot. Browsers report wheel deltas in wildly different units — a
// mouse notch is 100px in Chrome, ~53px in Safari and 3 "lines" in Firefox, while a
// trackpad or free-spin wheel emits a burst of tiny pixel deltas — so events can't be
// counted 1:1: doing that made a single flick skip halfway round the belt. Line/page
// events are already discrete notches; pixel deltas are accumulated to a threshold,
// and a step then locks the wheel out briefly so momentum scrolling can't run away.
const WHEEL_STEP = 45;      // px of pixel-mode scroll that makes one slot
const WHEEL_COOLDOWN = 120; // ms of wheel input swallowed after a step
let wheelAcc = 0;
let wheelAt = 0;
let wheelStepAt = 0;
window.addEventListener('wheel', (e) => {
  if (e.ctrlKey && document.pointerLockElement) { e.preventDefault(); return; }
  if (e.target.closest?.('#chat')) return; // scrolling back through what was said
  if (map.open) { if (e.deltaY) map.scroll(e.deltaY); return; }
  if (game.dead || game.buildMode || game.craftingOpen || inventory.open || loot.open || wheel.open || basePanel.open || clanPanel.open) return;
  const len = inventory.belt.length;
  if (!len) return;
  // horizontal-only scroll (trackpads, tilt wheels) must not cycle the belt
  if (!e.deltaY) return;
  const now = performance.now();
  if (now - wheelStepAt < WHEEL_COOLDOWN) { wheelAcc = 0; wheelAt = now; return; }
  let dir;
  if (e.deltaMode !== 0) {
    dir = Math.sign(e.deltaY); // lines/pages: one event is one notch already
  } else {
    // a new gesture (paused, or reversed direction) starts the count over
    if (now - wheelAt > 250 || Math.sign(e.deltaY) !== Math.sign(wheelAcc)) wheelAcc = 0;
    wheelAcc += e.deltaY;
    if (Math.abs(wheelAcc) < WHEEL_STEP) { wheelAt = now; return; }
    dir = Math.sign(wheelAcc);
  }
  wheelAcc = 0; // one slot per step; drop the remainder rather than queue it up
  wheelAt = now;
  wheelStepAt = now;
  // Skip empty slots: the belt is a fixed 8 slots and is mostly holes early on, so
  // stepping over them looked like the wheel was randomly unequipping the weapon.
  const from = inventory.equipped < 0 ? (dir > 0 ? -1 : 0) : inventory.equipped;
  let next = -1;
  for (let n = 1; n <= len; n++) {
    const i = ((from + dir * n) % len + len) % len;
    if (inventory.belt[i]) { next = i; break; }
  }
  if (next < 0 || next === inventory.equipped) return; // belt empty / single item
  net.equip(next);
  inventory.setEquipped(next);
}, { passive: false });

// (Item drops onto the 3D view are handled by the inventory's pointer-drag —
// see client/ui/inventory.js.)

// Walking on with the map open is fine; any other panel takes its place.
function toggleMap() {
  if (!map.open) closePanels();
  map.toggle();
}

function toggleInventory() {
  map.close();
  loot.close();
  basePanel.close();
  clanPanel.close();
  if (game.buildMode || game.craftingOpen) return;
  if (inventory.open) { closeBag(); closeStore(); }
  inventory.toggle();
  fps.setEnabled(!inventory.open);
}

function toggleBuildMode() {
  map.close();
  loot.close();
  wheel.close();
  basePanel.close();
  clanPanel.close();
  if (game.craftingOpen) closeCrafting();
  logClient('toggleBuildMode', { on: !game.buildMode });
  game.buildMode = !game.buildMode;
  hud.setBuildMode(game.buildMode);
  fps.setEnabled(!game.buildMode);
  entityView.setHideLocal(false);
  borders.show(game.buildMode);
  worldView.setBuildView(game.buildMode); // hide roofs / see-through walls
  if (game.buildMode) {
    const me = entityView.getLocal();
    buildCam.enter(me ? me.group.position : { x: 0, z: 0 });
    buildMenu.show();
  } else {
    buildCam.exit();
    buildMenu.close();
    towerPanel.close();
    placer.clear(); // remove any lingering placement ghost
  }
}

// Open the crafting menu while standing at a workbench (stays in first person).
function useWorkbench(id) {
  map.close();
  craftMenu.openAt(id);
  game.craftingOpen = true;
  fps.setEnabled(false); // release pointer lock so recipes can be clicked
}
function closeCrafting() {
  craftMenu.close();
  game.craftingOpen = false;
  fps.setEnabled(true);
}

function closePanels() {
  map.close();
  loot.close();
  wheel.close();
  basePanel.close();
  clanPanel.close();
  closeBag();
  closeStore();
  if (inventory.open) { inventory.toggle(); fps.setEnabled(true); }
  if (game.craftingOpen) closeCrafting();
  if (bug.isOpen) bug.close();
  if (game.settingsOpen) closeSettings();
  chat.closeMenu();
  if (towerPanel?.open) towerPanel.close();
  if (game.buildMode) toggleBuildMode();
}

// Two-pass render: world first (camera on layer 0, viewmodel excluded), then
// clear depth and draw only the viewmodel layer. The weapon is never clipped
// by nearby walls yet keeps depth testing, so it self-occludes correctly and
// world decals (block cracks, water) can't paint over it.
function renderFrame() {
  renderer.render(scene, camera);
  renderer.autoClear = false;
  renderer.clearDepth();
  camera.layers.set(VIEWMODEL_LAYER);
  renderer.render(scene, camera);
  camera.layers.set(0);
  renderer.autoClear = true;
}

// ---- bug report ----
// Shared with the dev pages (see ui/bugreport.js). The drawing buffer is
// cleared after each present (preserveDrawingBuffer is off), so the two-pass
// frame must be re-rendered right before reading pixels.
const bug = mountBugReport({
  page: document.body.dataset.mode || 'survival', // survival, horde or story
  facts: () => ({
    fps: Math.round(fpsAvg), frameMs: +frameMsAvg.toFixed(1), drawDistance: drawDist, shadows: shadowQuality,
    pixelRatio: renderer.getPixelRatio(), window: `${window.innerWidth}x${window.innerHeight}`, view: game.buildMode ? 'build' : 'body',
  }),
  playerId: () => game.localId,
  conn: () => game.conn,
  toast: (msg, color) => hud.toast(msg, color),
  onOpen: () => fps.setEnabled(false),
  onClose: () => releaseMouse(),
});
bug.setScreenshotSource(() => { renderFrame(); return captureCanvas(canvas); });

// absent on llmzombie.html — the horde arena has a fixed starter kit
document.getElementById('starter-gear')?.addEventListener('click', () => {
  net.send(C2S.STARTER_GEAR, {}); // answered with the event `starterGear`
});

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
  worldView.setTorchShadows(shadowQuality === 'full');
  setBlockRelief(shadowQuality === 'full');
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
  releaseMouse();
}
document.getElementById('settingsbtn').addEventListener('click', openSettings);
document.getElementById('settingsclose').addEventListener('click', closeSettings);
// the credits page lives under the deployment prefix like every other page
document.getElementById('credits-link').href = `${import.meta.env.BASE_URL}credits.html`;
document.getElementById('menu-link').href = import.meta.env.BASE_URL;

// ---- interactions (E / G) ----
// Gather all interactables that are within range, near our height, and NOT
// occluded by a wall/floor (line-of-sight). Returns the closest one.
const USABLE = {
  rainbarrel: (cups) => (cups ? `<b>E</b> Drink (${cups} of 10 cups)` : 'Rain barrel: empty, it fills slowly'),
  ammocrate: () => '<b>E</b> Take ammunition',
  weaponrack: () => '<b>E</b> Take a weapon',
  chest: () => '<b>E</b> Open chest',
};
function bestInteraction() {
  const me = entityView.getLocal();
  if (!me) return null;
  if (me.data.sit) return { label: '<b>E</b> Get up', run: () => net.sit() };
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
  const looksAt = (p) => { const dx = p.x - pos.x, dz = p.z - pos.z; return (dx * Math.sin(fps.yaw) + dz * Math.cos(fps.yaw)) / (Math.hypot(dx, dz) || 1); };
  // Take what is finished, go on with what is begun, or begin something. Whoever works there stands right beside
  // it: of the two the one counts that is looked at more squarely.
  const squarely = (straight) => 0.35 * (0.5 + (1 - straight) * 8);
  const considerBench = ({ position: p, userData: { id, type } }) => {
    const b = benches.get(id), had = out.length, what = type === 'bench' ? 'workbench' : 'tool shed';
    if (b?.out) consider(p.x, p.y + 0.9, p.z, `<b>E</b> Take ${b.out.map(([i, n]) => `${n} ${itemName(i)}`).join(', ')}${b.item ? ' · <b>X</b> cancel the rest' : ''}`, () => net.benchTake(id), STRUCTURES.bench.craftRange);
    else if (b?.item) consider(p.x, p.y + 0.9, p.z, 'Hold <b>E</b> to work · <b>X</b> cancel, material back', () => { startHold('bench', id, p, 0, 'Working… · <b>X</b> cancel', STRUCTURES.bench.craftRange); }, STRUCTURES.bench.craftRange);
    else consider(p.x, p.y + 0.9, p.z, `<b>E</b> Use ${what}`, () => useWorkbench(id), STRUCTURES.bench.craftRange);
    if (out.length === had) return;
    out[had].bench = id;
    if (b && looksAt(p) > 0.85) out[had].d *= squarely(looksAt(p));
  };
  for (const o of story?.things() || []) consider(o.x, o.y + 0.9, o.z, o.label, o.run, 2.8);
  const bases = game.bases ? Object.values(worldView.structureData).filter((s) => s.type === 'base') : [];
  for (const cp of worldView.containerList) {
    const bv = worldView.buildings[cp.buildingId];
    const state = bv?.containers[cp.id]?.userData;
    if (state?.empty && !baseAt(bases, cp.x, cp.z)) continue; // in a base there is room in it
    consider(cp.x, cp.y, cp.z, state?.searched ? `<b>E</b> Open ${cp.type}` : `Hold <b>E</b> to search ${cp.type}`,
      () => startSearch(cp, !state?.searched));
  }
  for (const [id, m] of entityView.projectiles) {
    if (!m.userData.grounded || m.userData.kind !== 'arrow') continue; // not a live grenade
    consider(m.position.x, m.position.y, m.position.z, '<b>E</b> Pick up arrow', () => net.pickupArrow(id), 1.8);
  }
  if (entityView.dropped) {
    for (const [id, m] of entityView.dropped) {
      const name = (m.userData.itemId || 'item');
      consider(m.position.x, m.position.y, m.position.z, `<b>E</b> Pick up ${name}`, () => net.pickupItem(id), 2.2);
    }
  }
  for (const [id, a] of entityView.animals) {
    if (!a.dead || story) continue; // no use for meat and hide in a story
    const type = a.type === 'd' ? 'deer' : 'rabbit', p = a.group.position;
    consider(p.x, p.y + 0.3, p.z, `Hold <b>E</b> to cut up the ${type}`, () => startHold('cut', id, p, ANIMAL[type].cut, `Cutting up the ${type}…`));
  }
  for (const mesh of Object.values(worldView.structures)) {
    if (mesh.userData.type === 'campfire') {
      const id = mesh.userData.id, p = mesh.position, raw = carried('rawmeat');
      consider(p.x, p.y + 0.5, p.z, raw ? `Hold <b>E</b> to cook (${raw} raw meat)` : 'Campfire: bring raw meat',
        () => { if (raw) startHold('cook', id, p, COOK.TIME, 'Cooking…'); });
    } else if (mesh.userData.type === 'bench') {
      considerBench(mesh);
    } else if (mesh.userData.type === 'base') {
      const id = mesh.userData.id, p = mesh.position;
      consider(p.x, p.y + 0.9, p.z, `<b>E</b> ${esc(worldView.structureData[id]?.name || 'Base')}`, () => openBase(id));
    } else if (mesh.userData.type === 'gate') {
      const id = mesh.userData.id, open = worldView.structureData[id]?.open;
      consider(mesh.position.x, mesh.position.y + 1, mesh.position.z, open ? '<b>E</b> Close gate' : '<b>E</b> Open gate', () => net.useDoor(id));
    } else if (mesh.userData.type === 'toolshed') {
      considerBench(mesh);
    } else if (USABLE[mesh.userData.type] || worldView.structureData[mesh.userData.id]?.fx?.refill) {
      const id = mesh.userData.id, kind = USABLE[mesh.userData.type] ? mesh.userData.type : 'ammocrate', fill = worldView.structureData[id]?.fill || 0;
      consider(mesh.position.x, mesh.position.y + 0.8, mesh.position.z, USABLE[kind](fill), () => net.use(id));
    } else if (seatOf(worldView.structureData[mesh.userData.id])) {
      const id = mesh.userData.id;
      // only one that is looked at, and behind doors and cupboards: a sofa stands beside most of them
      const lie = seatOf(worldView.structureData[id]).lie;
      for (const [n, p] of placesOf(worldView.structureData[id]).entries()) {
        const dx = p.x - pos.x, dz = p.z - pos.z, straight = (dx * Math.sin(fps.yaw) + dz * Math.cos(fps.yaw)) / (Math.hypot(dx, dz) || 1);
        if (straight < 0.7 || !entityView.placeFree(id, n)) continue;
        const had = out.length;
        consider(p.x, mesh.position.y + 0.6, p.z, lie ? '<b>E</b> Lie down' : '<b>E</b> Sit down', () => net.sit(id));
        if (out.length > had) out[had].d += standsBack(seatOf(worldView.structureData[id]), straight);
      }
    } else if (mesh.userData.type === 'garden' && (mesh.userData.crop >= CROP.STAGES - 1 || worldView.structureData[mesh.userData.id]?.cans)) {
      const id = mesh.userData.id, ripe = mesh.userData.crop >= CROP.STAGES - 1, { cans } = worldView.structureData[id];
      consider(mesh.position.x, mesh.position.y + 0.4, mesh.position.z, ripe ? '<b>E</b> Harvest strawberries' : `<b>E</b> Take ${cans} ${cans > 1 ? 'cans' : 'can'}`, () => net.harvest(id), CROP.HARVEST_RANGE);
    }
  }
  for (const [id, e] of entityView.humans) {
    if (id === game.localId) continue;
    if (e.data.controlled || (!e.data.faction && !e.data.wandering)) continue;
    // only whoever you look at: followers are always close by and would otherwise
    // take E away from every door and cupboard
    const p = e.group.position, dx = p.x - pos.x, dz = p.z - pos.z, d = Math.hypot(dx, dz) || 1;
    if ((dx * Math.sin(fps.yaw) + dz * Math.cos(fps.yaw)) / d < 0.85) continue;
    const n = out.length;
    consider(p.x, p.y + 1, p.z, `<b>E</b> Talk to ${e.data.name || 'survivor'}`, () => (story ? story.talkTo(id) : openWheel(id)), R * 1.8);
    if (out.length > n) out[n].d *= e.data.mind === 'bench' ? squarely(looksAt(p)) : 0.35; // looked at: goes before things that are merely near
  }
  for (const [id, d] of Object.entries(worldView.doorData)) {
    if (d.broken) continue;
    consider(d.x, d.y + 1.1, d.z, d.open ? '<b>E</b> Close door' : '<b>E</b> Open door', () => net.useDoor(id));
  }
  out.sort((a, b) => a.d - b.d);
  return out[0] || null;
}

// ---- searching containers ----
// The server times the search; the client only says when E went down and up.
// Two ways to loot (Settings): pick items from a window, or take everything.
const SEARCH_KEY = 'zs_searchmode';
let searchMode = localStorage.getItem(SEARCH_KEY) === 'quick' ? 'quick' : 'window';
const searchSelect = document.getElementById('set-search'); // survival only
if (searchSelect) {
  searchSelect.value = searchMode;
  searchSelect.addEventListener('change', () => {
    searchMode = searchSelect.value;
    localStorage.setItem(SEARCH_KEY, searchMode);
  });
}

function startSearch(cp, hold) {
  net.search(cp.buildingId, cp.id, searchMode === 'quick');
  if (!hold) return; // already open: the server answers at once
  game.searching = cp;
  loot.startRing();
}
// Cutting up a carcass, cooking at a fire: the same ring, for as long as that takes.
// Work at a bench has no ring: the label over the crosshair shows how far it is.
function startHold(what, id, { x, z }, time, label, reach = PLAYER.INTERACT_RANGE * 1.2) {
  net.hold(what, id);
  game.holding = { what, id, x, z, label, reach };
  if (time) loot.startRing(time);
}
// X at a bench with a job on it. True if it was for us.
function cancelBench() {
  if (game.craftingOpen || game.buildMode || inventory.open || loot.open || story?.panel) return false;
  const id = game.holding ? game.holding.what === 'bench' && game.holding.id : bestInteraction()?.bench;
  if (!id || !benches.get(id)?.item) return false;
  cancelSearch();
  net.benchCancel(id);
  return true;
}
// The bench whose label is shown: the one being worked at, or one looked at close by.
function benchInView() {
  if (!benches.size || game.dead || game.buildMode || game.craftingOpen || inventory.open || loot.open || wheel.open || basePanel.open || clanPanel.open || story?.panel) return null;
  if (game.holding?.what === 'bench') return benches.get(game.holding.id) || null;
  const pos = entityView.getLocal()?.group.position, eye = camera.position;
  if (!pos) return null;
  let best = null, least = 8; // m
  for (const [id, b] of benches) {
    const p = worldView.structures[id]?.position;
    if (!p || !isBench(worldView.structureData[id])) continue;
    const dx = p.x - pos.x, dz = p.z - pos.z, d = Math.hypot(dx, dz);
    if (d > least || Math.abs(p.y - pos.y) > 2 || (dx * Math.sin(fps.yaw) + dz * Math.cos(fps.yaw)) / (d || 1) < 0.8) continue;
    if (worldView.lineBlocked(eye.x, eye.y, eye.z, p.x, p.y + 1.1, p.z)) continue;
    least = d; best = b;
  }
  return best;
}
// How many of an item one has with one: belt and own inventory.
const carried = (id) => (inventory.player?.[id] || 0) + (inventory.belt || []).reduce((n, s) => n + (s?.id === id ? s.qty : 0), 0);

// The search ended by itself (finished, or we are in no state to continue).
function stopSearch() {
  game.searching = game.holding = null;
  loot.stopRing();
}
// E released or the window lost focus before it was done.
function cancelSearch() {
  if (!game.searching && !game.holding) return;
  const held = game.holding;
  stopSearch();
  if (held) net.holdStop(); else net.searchStop();
}

function doInteract() {
  logClient('interact');
  if (entityView.getLocal()?.data.mantle) return; // both hands on an edge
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
  benchLabel.show(benchInView(), net.name);
  if (game.holding) {
    const me = entityView.getLocal()?.group.position, o = game.holding;
    if (!me || Math.hypot(me.x - o.x, me.z - o.z) > o.reach) cancelSearch(); // the server's reach
    else {
      const by = o.what === 'bench' && benches.get(o.id)?.by;
      hud.setPrompt(by?.length >= 2 && !by.includes(net.name) ? 'Two are at it already, you wait for a place' : o.label);
      return;
    }
  }
  if (game.searching) {
    const me = entityView.getLocal()?.group.position, c = game.searching;
    const gone = !me || Math.hypot(me.x - c.x, me.z - c.z) > PLAYER.INTERACT_RANGE * 1.22; // the server's reach
    // quick search sends no window, and another player may finish first: the open door ends it
    const done = worldView.buildings[c.buildingId]?.containers[c.id]?.userData.searched;
    if (gone || (done && searchMode === 'quick')) stopSearch();
    else { hud.setPrompt(`Searching ${c.type}…`); return; }
  }
  if (loot.open || wheel.open || basePanel.open || clanPanel.open || story?.panel) { hud.setPrompt(null); return; }
  if (game.craftingOpen) { hud.setPrompt('<b>E</b> / <b>Esc</b> Close workbench'); return; }
  if (game.buildMode || inventory.open) { hud.setPrompt(null); return; }
  const me = entityView.getLocal();
  if (!me) { hud.setPrompt(null); return; }
  const best = bestInteraction();
  if (best) { hud.setPrompt(best.label); return; }
  // holding a medkit: name the ally the left-click would patch up
  if (getItem(inventory.equippedItemId())?.assist) {
    const ally = nearestHealable(me.group.position, fps.yaw, entityView, game.localId);
    if (ally) { hud.setPrompt(`<b>Left-click</b> Heal ${ally.data.name || 'ally'}`); return; }
  }
  if (!story && nearestStationable(me.group.position, entityView, game.localId) && buildingAtPoint(me.group.position)) {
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
// One full day lasts DAYCYCLE.LENGTH seconds. The phase runs off the local
// clock, but its ORIGIN is anchored to the phase the server reports on WELCOME
// (`dayOrigin` below) — so a fresh world/arena run opens in the morning instead
// of wherever the wall clock landed, and everyone in a room agrees even if
// their machine clocks don't. phase: 0=midnight, .25=sunrise, .5=noon, .75=sunset.
const DAY_LENGTH = DAYCYCLE.LENGTH; // seconds
// epoch ms of this world's midnight; re-anchored by every WELCOME
let dayOrigin = Date.now() - DAYCYCLE.START * DAY_LENGTH * 1000;
function setDayPhase(phase) {
  if (typeof phase !== 'number' || !Number.isFinite(phase)) return;
  dayOrigin = Date.now() - phase * DAY_LENGTH * 1000;
}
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
    : (((Date.now() - dayOrigin) / 1000 / DAY_LENGTH) % 1 + 1) % 1;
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

// What the held keys and the view say, to the server.
function sendInput() {
  if (!entityView.getLocal()) return;
  const mv = fps.getMoveIntent();
  net.input({ move: { x: mv.x, z: mv.z }, sprint: mv.sprint, crouch: mv.crouch ? 1 : 0, up: fps.up ? 1 : 0, yaw: fps.yaw, pitch: fps.pitch, jump: game.pendingJump });
  game.pendingJump = false;
}

// ---- main loop ----
const waterTintEl = document.getElementById('watertint');
const airDarkEl = document.getElementById('airdark');
let airDark = 0;
let last = performance.now();
let inputAccum = 0;
let frameNo = 0;

// A frame while the loading screen is up: the world is built in big slices. Once all of it is there it is drawn
// once all round behind the screen, so that the first look round does not have to wait for the graphics card.
const SLICE = 40; // ms of a frame for building
let looks = 0; // how many of the four sides have been drawn
function arrivalFrame(dt, took) {
  arrival.tick(Math.min(1, took)); // (a tab that comes back from the background has not waited all that time)
  screen.frame(Math.min(1, took));
  if (arrival.phase === 'download') { if (arrival.stalled) goOn(); return; }
  entityView.interpolate(dt, camera.position);
  const me = entityView.getLocal();
  if (!me || arrival.phase === 'connect') return; // not known yet where: the wrong ground would come first
  const pos = me.group.position, ready = arrival.phase === 'ready';
  fps.stance(me.data);
  fps.updateCamera(pos);
  worldView.update(pos, dt, undefined, ready ? undefined : SLICE); // others may dig while one reads
  if (ready) return;
  const { done, total } = worldView.progress();
  arrival.built(done, total);
  if (!looks && done < total && !arrival.stalled) return;
  if (inventory.belt.some((s) => s?.id === 'torch')) worldView.preparePointLights();
  const { yaw } = fps;
  fps.yaw = yaw + (looks * Math.PI) / 2;
  fps.updateCamera(pos);
  entityView.setHideLocal(true);
  viewModel.update(dt);
  viewModel.setVisible(true);
  if (sky) sky.position.copy(camera.position);
  updateDayNight(pos);
  renderer.shadowMap.needsUpdate = true;
  renderFrame();
  fps.yaw = yaw;
  if (++looks === 4) arrival.ready();
}

function frame(now) {
  frameNo++;
  const workStart = now;
  const took = (now - last) / 1000, dt = Math.min(0.05, took); // (the frame rate shown and reported goes by what it really took)
  last = now;
  if (arrival.up) { arrivalFrame(dt, took); requestAnimationFrame(frame); return; }
  gate.tick(dt);
  let t = performance.now();
  entityView.interpolate(dt, camera.position);
  story?.poles.frame(story.view); // after the bodies have moved, or the poles trail behind the hands
  perfNow.anim = performance.now() - t;

  const me = entityView.getLocal();
  const sits = !game.dead && me ? entityView.seatUnder(me) : null;
  worldView.setCarried(entityView.carriedLights(!game.dead && !sits && inventory.equippedItemId() === 'torch'));
  if (inventory.belt.some((s) => s?.id === 'torch')) worldView.preparePointLights(); // before it is drawn

  // stream/remesh voxel chunks around the viewpoint + tree-fall animations
  t = performance.now();
  shards.update(dt);
  worldView.update(game.buildMode || !me ? camera.position : me.group.position, dt, me && fps.thirdPerson ? undefined : camera.position);
  perfNow.world = performance.now() - t;

  const climb = !game.dead && me ? entityView.climbOf(me) : null; // both hands on an edge
  if (climb && hud.isReloading()) hud.setReloading(0);
  viewModel.stow(!!climb);
  viewModel.update(dt);
  viewModel.setVisible(!game.buildMode && !fps.thirdPerson && !game.dead && !sits);

  if (game.buildMode || !me) climbHands.update(null, dt);
  if (game.buildMode) {
    buildCam.update(dt);
    placer.update();
    borders.update(placer.base);
  } else if (me) {
    fps.sit(sits && { eye: sits.high + (sits.lie ? PLAYER.LIE_EYE : PLAYER.SIT_EYE), yaw: me.data.yaw, back: sits.lie ? PLAYER.LIE_BACK : 0 });
    fps.stance(me.data);
    fps.updateCamera(me.group.position);
    climbHands.update(fps.thirdPerson ? null : climb, dt, camera.position);
    entityView.setHideLocal(!fps.thirdPerson);

    // send input at ~20 Hz
    inputAccum += dt;
    if (inputAccum >= 0.05) {
      inputAccum = 0;
      sendInput();
    }
  }

  // blue tint while the eyes are under water
  const submerged = waterTop(worldView.water, camera.position.x, camera.position.y, camera.position.z) !== null;
  waterTintEl.classList.toggle('hidden', !submerged);
  const dark = breath.tick(dt, me && !game.dead ? game.air : null);
  if (dark !== airDark) airDarkEl.style.opacity = airDark = dark;

  // keep the sky dome centered on the camera (it's an infinite backdrop)
  if (sky) sky.position.copy(camera.position);
  if (skyUniforms) skyUniforms.time.value += dt; // cloud drift

  // advance the sun/moon + sky colors, anchoring shadows on the player
  updateDayNight(me ? me.group.position : camera.position);

  t = performance.now();
  updatePromptThrottled(dt);
  map.update(me && !game.dead ? { x: me.group.position.x, z: me.group.position.z, yaw: fps.yaw } : null);
  perfNow.ui = performance.now() - t;
  // shadow maps re-render only on these frames (autoUpdate is off — see scene.js)
  if (sun.castShadow && frameNo % shadowInterval === 0) renderer.shadowMap.needsUpdate = true;
  t = performance.now();
  renderFrame();
  perfNow.render = performance.now() - t;
  updateStats(took, performance.now() - workStart);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// debug/verification handle (headless checks drive the real client through this)
window.__dbg = { arrival, basePanel, clanPanel, buildMenu, buildCam, placer, map, chat, loot, wheel, inventory, worldView, entityView, net, camera, game, fps, renderer, scene, story };
