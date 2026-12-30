import { BUILD_RECIPES, canAfford } from '@shared/recipes.js';

// Build menu: selecting a structure arms placement (handled by building.js). Crafting
// is done at a workbench (craftMenu.js).
export class BuildMenu {
  constructor(net, inventory) {
    this.net = net;
    this.inv = inventory;
    this.panel = document.getElementById('buildmenu');
    this.list = document.getElementById('bm-list');
    this.search = document.getElementById('bm-search');
    this.open = false;
    this.selected = null; // selected build recipe id (for placement)
    this.bases = false; // whether this world has bases (S2C.WELCOME)
    this.free = false; // building costs nothing (Romero menu, #88)
    this.search.addEventListener('input', () => this.render());
  }

  show() {
    this.open = true;
    this.search.value = '';
    this.panel.classList.remove('hidden');
    this.render();
  }

  setFree(on) {
    if (this.free === on) return;
    this.free = on;
    if (this.open) this.render();
  }

  close() {
    this.open = false;
    this.selected = null;
    this.panel.classList.add('hidden');
  }

  render() {
    this.list.innerHTML = '';
    const q = this.search.value.trim().toLowerCase();
    // costs draw from the player inventory first, then global (server mirrors this)
    const funds = this.inv.combined();
    for (const [id, r] of Object.entries(BUILD_RECIPES)) {
      if (r.bases && !this.bases) continue;
      if (q && !r.label.toLowerCase().includes(q) && !id.includes(q)) continue;
      const afford = this.free || canAfford(funds, r.cost);
      const item = document.createElement('div');
      item.className = 'bm-item' + (!afford ? ' cant' : '') + (this.selected === id ? ' selected' : '');
      const costStr = Object.entries(r.cost).map(([m, n]) => `${m} ${n}`).join(', ');
      item.innerHTML = `<div>${r.label}</div><div class="cost">${costStr}</div>${r.about ? `<div class="cost about">${this.bases ? r.about.replace('the shared stash', 'the base') : r.about}</div>` : ''}`;
      item.addEventListener('click', () => {
        this.selected = this.selected === id ? null : id;
        this.render();
      });
      this.list.appendChild(item);
    }
  }
}
