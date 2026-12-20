import { BUILD_RECIPES, CRAFT_RECIPES, canAfford } from '@shared/recipes.js';
import { cheaper } from '@shared/yard.js';

// Build/craft menu. In "build" tab, selecting a structure arms placement (handled
// by building.js). In "craft" tab, clicking a recipe sends a craft intent.
export class BuildMenu {
  constructor(net, inventory) {
    this.net = net;
    this.inv = inventory;
    this.panel = document.getElementById('buildmenu');
    this.list = document.getElementById('bm-list');
    this.search = document.getElementById('bm-search');
    this.tab = 'build';
    this.open = false;
    this.selected = null; // selected build recipe id (for placement)
    this.saving = () => 0; // % less material where the player stands (tool rack and shed)

    for (const btn of document.querySelectorAll('.bm-tabs button')) {
      btn.addEventListener('click', () => {
        this.tab = btn.dataset.tab;
        for (const b of document.querySelectorAll('.bm-tabs button')) b.classList.toggle('active', b === btn);
        this.render();
      });
    }
    this.search.addEventListener('input', () => this.render());
  }

  toggle() {
    if (this.open) this.close();
    else this.openFor('build');
    return this.open;
  }

  // Open the panel on a specific tab ('build' | 'craft').
  openFor(tab) {
    this.tab = tab;
    for (const b of document.querySelectorAll('.bm-tabs button')) {
      b.classList.toggle('active', b.dataset.tab === tab);
    }
    this.open = true;
    this.search.value = '';
    this.panel.classList.remove('hidden');
    this.render();
  }

  close() {
    this.open = false;
    this.selected = null;
    this.panel.classList.add('hidden');
  }

  render() {
    this.list.innerHTML = '';
    const recipes = this.tab === 'build' ? BUILD_RECIPES : CRAFT_RECIPES;
    const q = this.search.value.trim().toLowerCase();
    // costs draw from the player inventory first, then global (server mirrors this)
    const funds = this.inv.combined();
    const off = this.tab === 'craft' ? this.saving() : 0;
    for (const [id, r] of Object.entries(recipes)) {
      const cost = cheaper(r.cost, off);
      if (q && !r.label.toLowerCase().includes(q) && !id.includes(q)) continue;
      const afford = canAfford(funds, cost);
      const item = document.createElement('div');
      item.className = 'bm-item' + (!afford ? ' cant' : '') + (this.selected === id ? ' selected' : '');
      const costStr = Object.entries(cost).map(([m, q]) => `${m} ${q}`).join(', ') + (off ? ` (-${off}%)` : '');
      item.innerHTML = `<div>${r.label}</div><div class="cost">${costStr}</div>${r.about ? `<div class="cost about">${r.about}</div>` : ''}`;
      item.addEventListener('click', () => {
        if (this.tab === 'build') {
          this.selected = this.selected === id ? null : id;
          this.render();
        } else {
          this.net.craft(id);
        }
      });
      this.list.appendChild(item);
    }
  }
}
