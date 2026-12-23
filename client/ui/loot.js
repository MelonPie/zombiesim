import { getItem } from '@shared/items.js';
import { SEARCH } from '@shared/constants.js';

// The loot window of the container you have open, and the ring that fills while
// you hold E. The server decides when a search is done and what is inside; this
// only draws what it says (S2C.CONTAINER) and asks for items.
export class LootWindow {
  constructor(net, { onClose }) {
    this.net = net;
    this.onClose = onClose; // the window went away: give the mouse back
    this.containerId = null;

    const root = document.getElementById('uiroot');
    this.ring = document.createElement('div');
    this.ring.id = 'searchring';
    this.ring.className = 'hidden';
    root.appendChild(this.ring);

    this.panel = document.createElement('div');
    this.panel.id = 'lootwindow';
    this.panel.className = 'hidden';
    this.panel.innerHTML = '<h3></h3><div class="grid"></div>'
      + '<div class="loot-buttons"><button data-do="all"><b>E</b> Take all</button><button data-do="close"><b>Esc</b> Close</button></div>';
    root.appendChild(this.panel);
    this.title = this.panel.querySelector('h3');
    this.grid = this.panel.querySelector('.grid');
    this.panel.querySelector('[data-do=all]').addEventListener('click', () => this.takeAll());
    this.panel.querySelector('[data-do=close]').addEventListener('click', () => this.close());
  }

  get open() { return this.containerId !== null; }

  // ---- hold E ----
  startRing(seconds = SEARCH.TIME) {
    this.ring.classList.remove('hidden');
    this.ring.style.animation = 'none';
    void this.ring.offsetWidth; // restart the CSS animation
    this.ring.style.animation = `searchfill ${seconds}s linear forwards`;
  }

  stopRing() { this.ring.classList.add('hidden'); }

  // ---- window ----
  show(containerId, title, items) {
    this.containerId = containerId;
    this.title.textContent = title;
    this.panel.classList.remove('hidden');
    this.grid.innerHTML = '';
    for (const [id, qty] of items) {
      const def = getItem(id);
      const cell = document.createElement('button');
      cell.className = 'cell';
      cell.title = `Take ${def?.name || id}`;
      const swatch = document.createElement('div');
      swatch.className = 'swatch';
      swatch.style.background = `#${(def?.color ?? 0x888888).toString(16).padStart(6, '0')}`;
      const count = document.createElement('span');
      count.className = 'qty';
      count.textContent = qty > 1 ? qty : '';
      cell.append(swatch, def?.name || id, count);
      cell.addEventListener('click', () => this.net.take(containerId, id));
      this.grid.appendChild(cell);
    }
  }

  takeAll() { if (this.open) this.net.takeAll(this.containerId); }

  // `tell`: false when it was the server that closed it
  close(tell = true) {
    if (!this.open) return;
    this.containerId = null;
    this.panel.classList.add('hidden');
    if (tell) this.net.closeContainer();
    this.onClose();
  }
}
