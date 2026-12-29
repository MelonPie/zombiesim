import { getItem } from '@shared/items.js';
import { WEAPONS } from '@shared/constants.js';
import { arrange } from '@shared/squares.js';

// Inventory panel (global materials + private tool belt) and the always-visible
// belt quickbar. Item moving uses a CUSTOM pointer-drag (mousedown → ghost chip →
// mouseup on a drop zone), NOT native HTML5 drag & drop: the quickbar re-renders
// on server updates and a native drag silently aborts when its source element is
// removed from the DOM (this was the "drag-drop only works 2/10" bug).
export class Inventory {
  constructor(net) {
    this.net = net;
    this.global = {}; // id -> qty: the stash everybody shares, in Survival what the base or the open chest holds
    this.view = null; // Survival: whose it is and how full (viewOf in server/stash.js)
    this.player = {}; // id -> qty (private, only this player sees it)
    this.squares = []; // which of them lies on which square, as the server keeps it
    this.belt = []; // slots: null | {id, qty}
    this.mags = {}; // weapon id -> rounds loaded in its magazine
    this.equipped = -1;
    this.panel = document.getElementById('inventory');
    this.globalGrid = document.getElementById('global-grid');
    this.globalCol = this.globalGrid?.parentElement;
    this.playerGrid = document.getElementById('player-grid');
    this.beltGrid = document.getElementById('belt-grid');
    this.quickbar = document.getElementById('quickbar');
    this.open = false;
    this.hungry = false; // does one get hungry here? Then food can be eaten out of the grids

    // the bag of the survivor you are talking to: a third column, there only while open
    this.crew = null; // { id, name, items: {id: qty} }
    this.crewCol = document.createElement('div');
    this.crewCol.className = 'panel-col crew-col hidden';
    this.crewCol.innerHTML = '<h3></h3><div class="grid"></div>';
    this.panel.prepend(this.crewCol);
    this.crewGrid = this.crewCol.querySelector('.grid');

    // pointer-drag state
    this.pending = null; // { source, x0, y0, started }
    this.ghost = null;
    this._hover = null;
    this._deferred = null; // renders deferred while a drag is active

    document.addEventListener('mousemove', (e) => this._onMove(e));
    document.addEventListener('mouseup', (e) => this._onUp(e));
    // escape hatches: a mouseup outside the browser window never reaches us, so
    // a drag could stay armed forever and glue its ghost to the cursor
    window.addEventListener('blur', () => this._cancelDrag());
    document.addEventListener('keydown', (e) => { if (e.code === 'Escape') this._cancelDrag(); });
  }

  get dragging() {
    return !!(this.pending && this.pending.started);
  }

  // Show someone's bag beside your own things (items null: close it).
  setCrew(id, name, items) {
    this.crew = items ? { id, name, items: Object.fromEntries(items) } : null;
    this.crewCol.classList.toggle('hidden', !this.crew);
    if (this.crew) this.crewCol.querySelector('h3').textContent = `${name}'s things`;
    if (this.dragging) { this._deferred = true; return; }
    this.renderIfOpen();
  }

  toggle() {
    this.open = !this.open;
    this.panel.classList.toggle('hidden', !this.open);
    if (this.open) this.render();
  }

  setHungry(on) {
    if (on === this.hungry) return;
    this.hungry = on;
    this.renderIfOpen();
  }

  setGlobal(g) {
    this.global = g || {};
    if (this.dragging) { this._deferred = true; return; }
    this.renderIfOpen();
  }

  // Survival: the right half is there only in a base or with a chest open. A name is text, never markup.
  setView(view) {
    this.view = view;
    this.setGlobal(view.global);
    if (!this.dragging) this._renderHead();
  }

  _renderHead() {
    const v = this.view;
    if (!v) return;
    this.globalCol.classList.toggle('hidden', !v.base && !v.store);
    if (!v.base && !v.store) return;
    const small = document.createElement('small'), type = v.store?.type;
    small.textContent = ` ${v.places.used} of ${v.places.total} places`;
    this.globalCol.querySelector('h3').replaceChildren(type ? type[0].toUpperCase() + type.slice(1) : v.base.name, small);
  }

  setPlayer(p, squares) {
    this.player = p || {};
    this.squares = squares;
    if (this.dragging) { this._deferred = true; return; }
    this.renderIfOpen();
  }

  // Player + global amounts summed — what a recipe can actually draw from.
  combined() {
    const out = { ...this.global };
    for (const [id, qty] of Object.entries(this.player)) out[id] = (out[id] || 0) + qty;
    return out;
  }

  // weapon id -> rounds loaded in that gun (mirrors the server's h.mags)
  setMags(m) {
    this.mags = m || {};
  }

  setBelt(b) {
    if (b) this.belt = b;
    if (this.dragging) { this._deferred = true; return; }
    this.renderQuickbar();
    this.renderIfOpen();
  }

  // Server pushes this at 15 Hz — only re-render when it actually changed, so
  // the quickbar DOM stays stable.
  setEquipped(i) {
    if (i === this.equipped) return;
    this.equipped = i;
    if (this.dragging) { this._deferred = true; return; }
    this.renderQuickbar();
  }

  renderIfOpen() { if (this.open) this.render(); }

  render() {
    // The panel shows the private player inventory + the shared global stash;
    // the tool belt is the always-visible quickbar (drag items down onto it).
    this._renderHead();
    this._renderMapGrid(this.playerGrid, this.player, 'player');
    this._renderMapGrid(this.globalGrid, this.global, 'global');
    if (this.crew) this._renderMapGrid(this.crewGrid, this.crew.items, 'crew');
  }

  // Render a map-backed (id -> qty) inventory into a grid of drag/drop cells. One's own things
  // have squares of their own, everything else is packed to the front.
  _renderMapGrid(gridEl, map, zone) {
    gridEl.innerHTML = '';
    for (const [i, id] of arrange(zone === 'player' ? this.squares : [], map).entries()) {
      const cell = document.createElement('div');
      cell.className = 'cell' + (id ? '' : ' empty');
      cell.dataset.dropZone = zone;
      cell.dataset.dropIndex = i;
      if (id) {
        const qty = map[id], def = getItem(id);
        cell.innerHTML = this._cellInner(def, qty);
        cell.addEventListener('mousedown', (e) => this._beginDrag(e, { zone, id, qty }));
        if (this.hungry && def?.feeds && zone !== 'crew') {
          const eat = document.createElement('button');
          eat.className = 'eat'; eat.textContent = 'Eat';
          // on the way down: the grid is drawn anew whenever the stash changes, a click might get lost
          eat.addEventListener('mousedown', (e) => { e.stopPropagation(); e.preventDefault(); if (e.button === 0) this.net.eat(id, zone); });
          cell.appendChild(eat);
        }
      }
      gridEl.appendChild(cell);
    }
  }

  renderQuickbar() {
    this.quickbar.innerHTML = '';
    for (let i = 0; i < this.belt.length; i++) {
      const slot = this.belt[i];
      const el = document.createElement('div');
      el.className = 'qslot' + (i === this.equipped ? ' active' : '');
      el.dataset.dropZone = 'belt';
      el.dataset.dropIndex = i;
      const def = slot ? getItem(slot.id) : null;
      el.innerHTML = `<span class="num">${i + 1}</span>` +
        (def ? `${def.name.slice(0, 6)}${slot.qty > 1 ? `<span class="qty">${slot.qty}</span>` : ''}` : '');
      // filled slots start a drag; a plain click (no movement) equips on mouseup
      if (slot) {
        el.addEventListener('mousedown', (e) =>
          this._beginDrag(e, { zone: 'belt', index: i, id: slot.id, qty: slot.qty }));
      } else {
        el.addEventListener('click', () => { this.net.equip(i); this.setEquipped(i); });
      }
      this.quickbar.appendChild(el);
    }
  }

  _cellInner(def, qty) {
    const color = def?.color !== undefined ? `#${def.color.toString(16).padStart(6, '0')}` : '#888';
    const swatch = `<div class="swatch" style="background:${color}"></div>`;
    const name = def ? def.name : '?';
    const q = qty > 1 ? `<span class="qty">${qty}</span>` : '';
    return `${swatch}${name}${q}`;
  }

  // ---- custom pointer-drag ----

  _beginDrag(e, source) {
    if (e.button !== 0) return;
    // during locked FPS play there is no real cursor, so elementFromPoint can't
    // resolve a drop target — dragging only works with the cursor released
    if (document.pointerLockElement) return;
    this.pending = { source, x0: e.clientX, y0: e.clientY, started: false };
    e.preventDefault();
  }

  // Abandon a drag without dropping (button released off-window, Esc, blur).
  _cancelDrag() {
    if (!this.pending) return;
    this.pending = null;
    this._hover?.classList.remove('drag-over');
    this._hover = null;
    if (this.ghost) { this.ghost.remove(); this.ghost = null; }
    if (this._deferred) {
      this._deferred = null;
      this.renderQuickbar();
      this._renderHead();
      this.renderIfOpen();
    }
  }

  _onMove(e) {
    const p = this.pending;
    if (!p) return;
    // the button is no longer held -> the mouseup happened outside the window
    if ((e.buttons & 1) === 0) { this._cancelDrag(); return; }
    if (!p.started) {
      if (Math.hypot(e.clientX - p.x0, e.clientY - p.y0) < 5) return;
      p.started = true;
      const def = getItem(p.source.id);
      this.ghost = document.createElement('div');
      this.ghost.className = 'drag-ghost';
      this.ghost.innerHTML = this._cellInner(def, p.source.qty);
      document.body.appendChild(this.ghost);
      // the ghost is zoomed by the UI-scale setting; its fixed left/top are in
      // its own zoomed coordinate space, so client coords must be divided back
      this._ghostZoom = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--uiscale')) || 1;
    }
    this.ghost.style.left = `${e.clientX / this._ghostZoom}px`;
    this.ghost.style.top = `${e.clientY / this._ghostZoom}px`;
    const zone = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('[data-drop-zone]') || null;
    if (zone !== this._hover) {
      this._hover?.classList.remove('drag-over');
      zone?.classList.add('drag-over');
      this._hover = zone;
    }
  }

  _onUp(e) {
    const p = this.pending;
    if (!p) return;
    this.pending = null;
    this._hover?.classList.remove('drag-over');
    this._hover = null;
    if (this.ghost) { this.ghost.remove(); this.ghost = null; }
    if (!p.started) {
      // plain click on a filled belt slot -> equip it
      // with someone's bag open a click hands the stack over, either way
      if (this.open && this.crew) { this.net.beltMove(p.source, { zone: p.source.zone === 'crew' ? 'player' : 'crew' }, p.source.qty); return; }
      if (p.source.zone === 'belt') { this.net.equip(p.source.index); this.setEquipped(p.source.index); }
      return;
    }
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const zoneEl = el?.closest?.('[data-drop-zone]');
    if (zoneEl) {
      this.net.beltMove(p.source, { zone: zoneEl.dataset.dropZone, index: +zoneEl.dataset.dropIndex }, p.source.qty);
    } else if (el && el.tagName === 'CANVAS' && p.source.zone !== 'crew') {
      // dropped onto the 3D view -> drop the item into the world
      this.net.dropItem(p.source);
    }
    if (this._deferred) {
      this._deferred = null;
      this.renderQuickbar();
      this._renderHead();
      this.renderIfOpen();
    }
  }

  // Ammo for the currently equipped ranged weapon: `ammo` is the reserve the
  // server would reload from (belt + private inventory, mirroring ammoCount()),
  // `mag` the rounds loaded in the gun (null for magazine-less weapons).
  equippedAmmo() {
    const slot = this.belt[this.equipped];
    if (!slot) return { weapon: 'fists', ammo: 0, mag: null };
    const w = WEAPONS[slot.id];
    if (w && w.type === 'ranged') {
      let n = this.player[w.ammo] || 0;
      for (const s of this.belt) if (s && s.id === w.ammo) n += s.qty;
      // an untouched magazine loads itself server-side on first use — show what
      // it will hold rather than a misleading 0
      const mag = w.mag ? (this.mags[slot.id] ?? Math.min(w.mag, n)) : null;
      return { weapon: slot.id, ammo: n, mag };
    }
    return { weapon: WEAPONS[slot.id] ? slot.id : 'fists', ammo: 0, mag: null };
  }

  // Raw id of the item in the equipped belt slot (null if empty).
  equippedItemId() {
    const slot = this.belt[this.equipped];
    return slot ? slot.id : null;
  }
}
