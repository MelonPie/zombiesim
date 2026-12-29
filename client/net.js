import { C2S, S2C, encode, decode } from '@shared/protocol.js';

// Thin WebSocket client. Dispatches server messages to registered handlers and
// exposes typed send helpers for client intents.
export class Net {
  constructor() {
    this.handlers = {};
    this.ws = null;
    this.connected = false;
    this.arriving = false; // the loading screen is up (server/arriving.js)
  }

  connect(token, name) {
    if (token) this.token = token;
    if (name) this.name = name;
    // In dev, Vite proxies <base>ws -> ws://localhost:8080. In prod the WS lives
    // under the same path prefix the app is served from (BASE_URL, e.g. /zombiesim/).
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const base = import.meta.env.BASE_URL || '/'; // ends with '/'
    // the page declares its gamemode (llmzombie.html: data-mode="horde");
    // the server routes the connection into the matching room/world
    const mode = document.body.dataset.mode || 'survival';
    // pathdebug page: the scenario rides along so the server picks the right room
    const scen = document.body.dataset.scenario;
    const q = `?token=${encodeURIComponent(this.token || '')}&name=${encodeURIComponent(this.name || '')}&mode=${mode}`
      + (scen ? `&scenario=${encodeURIComponent(scen)}` : '')
      + (document.body.dataset.who ? `&who=${encodeURIComponent(document.body.dataset.who)}` : '')
      + (this.arriving ? '&arriving=1' : '');
    const said = this.arriving;
    this.emit('connecting');
    const url = `${proto}://${location.host}${base}ws${q}`;
    this.ws = new WebSocket(url);
    this.ws.onopen = () => {
      this.connected = true;
      if (said && !this.arriving) this.send(C2S.ENTER, {}); // clicked while this was being opened
      this.emit('open');
    };
    this.ws.onclose = () => {
      this.connected = false;
      this.emit('close');
      // simple reconnect
      setTimeout(() => this.connect(), 1500);
    };
    this.ws.onmessage = (e) => {
      const msg = decode(e.data);
      if (msg && msg.t) this.emit(msg.t, msg);
    };
  }

  on(type, fn) {
    this.handlers[type] = fn;
  }
  emit(type, payload) {
    const fn = this.handlers[type];
    if (fn) fn(payload);
  }

  send(type, payload) {
    if (this.connected && this.ws.readyState === 1) {
      this.ws.send(encode(type, payload));
    }
  }

  // typed helpers
  enter() { this.arriving = false; this.send(C2S.ENTER, {}); } // the click on the loading screen
  input(p) { this.send(C2S.INPUT, p); }
  attack(p) { this.send(C2S.ATTACK, p); }
  search(buildingId, containerId, quick) { this.send(C2S.SEARCH, { buildingId, containerId, quick }); }
  crewTalk(survivorId, open) { this.send(C2S.CREW_TALK, { survivorId, open }); }
  crewOrder(survivorId, order) { this.send(C2S.CREW_ORDER, { survivorId, order }); }
  crewBag(survivorId) { this.send(C2S.CREW_BAG, { survivorId }); }
  searchStop() { this.send(C2S.SEARCH_STOP, {}); }
  take(containerId, itemId) { this.send(C2S.TAKE, { containerId, itemId }); }
  takeAll(containerId) { this.send(C2S.TAKE, { containerId, all: true }); }
  closeContainer() { this.send(C2S.CLOSE_CONTAINER, {}); }
  craft(recipeId, count, benchId) { this.send(C2S.CRAFT, { recipeId, count, benchId }); }
  benchCancel(id) { this.send(C2S.BENCH_CANCEL, { id }); }
  benchTake(id) { this.send(C2S.BENCH_TAKE, { id }); }
  place(recipeId, x, z, rot) { this.send(C2S.PLACE, { recipeId, x, z, rot }); }
  placeTorch() { this.send(C2S.PLACE_TORCH, {}); }
  beltMove(from, to, qty) { this.send(C2S.BELT_MOVE, { from, to, qty }); }
  equip(slot) { this.send(C2S.EQUIP, { slot }); }
  chat(text) { this.send(C2S.CHAT, { text }); }
  cheat(action, more = {}) { this.send(C2S.CHEAT, { action, ...more }); }
  clan(action, more = {}) { this.send(C2S.CLAN, { action, ...more }); }
  reload() { this.send(C2S.RELOAD, {}); }
  pickupArrow(projectileId) { this.send(C2S.PICKUP_ARROW, { projectileId }); }
  dropItem(from) { this.send(C2S.DROP_ITEM, { from }); }
  pickupItem(id) { this.send(C2S.PICKUP_ITEM, { id }); }
  recruit(survivorId) { this.send(C2S.RECRUIT, { survivorId }); }
  station(survivorId, buildingId) { this.send(C2S.STATION, { survivorId, buildingId }); }
  useDoor(doorId) { this.send(C2S.USE_DOOR, { doorId }); }
  harvest(structureId) { this.send(C2S.HARVEST, { structureId }); }
  hold(what, id) { this.send(C2S.HOLD, { what, id }); }
  holdStop() { this.send(C2S.HOLD_STOP, {}); }
  sit(structureId) { this.send(C2S.SIT, { structureId }); } // without one: get up
  renameBase(id, name) { this.send(C2S.BASE_NAME, { id, name }); }
  use(structureId) { this.send(C2S.USE, { structureId }); }
  eat(id, zone) { this.send(C2S.EAT, { id, zone }); }
  consume() { this.send(C2S.CONSUME, {}); }
}

export { S2C, C2S };
