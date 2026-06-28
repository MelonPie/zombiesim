import { getItem } from '@shared/items.js';
import { WEAPONS } from '@shared/constants.js';

// Inventory panel (global materials + private tool belt) with drag & drop, plus
// the always-visible belt quickbar.
export class Inventory {
  constructor(net) {
    this.net = net;
    this.global = {}; // id -> qty
    this.belt = []; // slots: null | {id, qty}
    this.equipped = -1;
    this.panel = document.getElementById('inventory');
    this.globalGrid = document.getElementById('global-grid');
    this.beltGrid = document.getElementById('belt-grid');
    this.quickbar = document.getElementById('quickbar');
    this.open = false;
    this.drag = null;
  }

  toggle() {
    this.open = !this.open;
    this.panel.classList.toggle('hidden', !this.open);
    if (this.open) this.render();
  }

  setGlobal(g) { this.global = g || {}; this.renderIfOpen(); }
  setBelt(b) { if (b) this.belt = b; this.renderQuickbar(); this.renderIfOpen(); }
  setEquipped(i) { this.equipped = i; this.renderQuickbar(); }

  renderIfOpen() { if (this.open) this.render(); }

  render() {
    // The panel shows only the shared global inventory; the tool belt is the
    // always-visible quickbar at the bottom (drag items down onto it).
    this.renderGlobal();
  }

  renderGlobal() {
    this.globalGrid.innerHTML = '';
    const entries = Object.entries(this.global).filter(([, q]) => q > 0);
    const slots = Math.max(8, Math.ceil(entries.length / 4) * 4);
    for (let i = 0; i < slots; i++) {
      const entry = entries[i];
      const cell = document.createElement('div');
      cell.className = 'cell' + (entry ? '' : ' empty');
      if (entry) {
        const [id, qty] = entry;
        const def = getItem(id);
        cell.innerHTML = this._cellInner(def, qty);
        cell.draggable = true;
        cell.addEventListener('dragstart', () => { this.drag = { zone: 'global', id, qty }; });
      }
      this._dropTarget(cell, { zone: 'global', index: i });
      this.globalGrid.appendChild(cell);
    }
  }

  _dropTarget(cell, to) {
    cell.addEventListener('dragover', (e) => { e.preventDefault(); cell.classList.add('drag-over'); });
    cell.addEventListener('dragleave', () => cell.classList.remove('drag-over'));
    cell.addEventListener('drop', (e) => {
      e.preventDefault();
      cell.classList.remove('drag-over');
      if (!this.drag) return;
      const from = this.drag;
      this.net.beltMove(from, to, from.qty);
      this.drag = null;
    });
  }

  _cellInner(def, qty) {
    const color = def?.color !== undefined ? `#${def.color.toString(16).padStart(6, '0')}` : '#888';
    const swatch = `<div class="swatch" style="background:${color}"></div>`;
    const name = def ? def.name : '?';
    const q = qty > 1 ? `<span class="qty">${qty}</span>` : '';
    return `${swatch}${name}${q}`;
  }

  renderQuickbar() {
    this.quickbar.innerHTML = '';
    for (let i = 0; i < this.belt.length; i++) {
      const slot = this.belt[i];
      const el = document.createElement('div');
      el.className = 'qslot' + (i === this.equipped ? ' active' : '');
      const def = slot ? getItem(slot.id) : null;
      el.innerHTML = `<span class="num">${i + 1}</span>` +
        (def ? `${def.name.slice(0, 6)}${slot.qty > 1 ? `<span class="qty">${slot.qty}</span>` : ''}` : '');
      el.addEventListener('click', () => { this.net.equip(i); this.setEquipped(i); });
      // drag source: move/rearrange this belt slot
      if (slot) {
        el.draggable = true;
        el.addEventListener('dragstart', () => { this.drag = { zone: 'belt', index: i, id: slot.id }; });
      }
      // drop target: accept items dragged from the global inventory or other slots
      el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('drag-over'); });
      el.addEventListener('dragleave', () => el.classList.remove('drag-over'));
      el.addEventListener('drop', (e) => {
        e.preventDefault();
        el.classList.remove('drag-over');
        if (!this.drag) return;
        this.net.beltMove(this.drag, { zone: 'belt', index: i }, this.drag.qty);
        this.drag = null;
      });
      this.quickbar.appendChild(el);
    }
  }

  // Ammo count for the currently equipped ranged weapon.
  equippedAmmo() {
    const slot = this.belt[this.equipped];
    if (!slot) return { weapon: 'fists', ammo: 0 };
    const w = WEAPONS[slot.id];
    if (w && w.type === 'ranged') {
      let n = 0;
      for (const s of this.belt) if (s && s.id === w.ammo) n += s.qty;
      return { weapon: slot.id, ammo: n };
    }
    return { weapon: WEAPONS[slot.id] ? slot.id : 'fists', ammo: 0 };
  }
}
