import { CRAFT_RECIPES } from '@shared/recipes.js';
import { getItem } from '@shared/items.js';
import { cheaper } from '@shared/yard.js';
import { BENCH, ICONS, splitCost, mostOf, categoryOf } from '@shared/bench.js';
import { publicUrl } from '../publicUrl.js';

// The menu of a workbench (#48): what can be made there, with pictures, and beside it what the chosen one
// takes, from one's own things and from the stash (in Survival that of the base one stands in). "Start work" puts the job on the bench
// (server/bench.js); in the horde (`instant`) the item is there at once and the menu stays open.
//
// It is built once and then only updated: the numbers change while it is open, and a button that is
// replaced between press and release swallows the click.
const TABS = [['all', 'All'], ['weapons', 'Weapons'], ['ammo', 'Ammo'], ['tools', 'Tools'], ['medicine', 'Medicine']];
const KIND = { weapons: 'Weapon', ammo: 'Ammunition', tools: 'Tool', medicine: 'Medicine' };
const el = (tag, cls = '', text = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
export const itemName = (id) => getItem(id)?.name || id;

// The picture of an item, or its colour.
export function itemPicture(id) {
  if (ICONS.has(id)) { const i = el('img'); i.src = publicUrl(`icons/${id}.webp`); i.alt = ''; i.draggable = false; return i; }
  const s = el('span', 'cm-swatch');
  s.style.background = `#${(getItem(id)?.color ?? 0x888888).toString(16).padStart(6, '0')}`;
  return s;
}

export class CraftMenu {
  constructor(net, inventory, { instant = false, onClose = () => {} } = {}) {
    Object.assign(this, { net, inv: inventory, instant, onClose, benchId: null, tab: 'all', selected: null, count: 1 });
    this.stashName = 'Stash'; // what the shared part is called: setStashName
    this.saving = () => 0; // % less material where the player stands (tool rack and shed)
    this.cells = new Map(); // recipe id -> its cell in the grid
    this._build();
  }

  setStashName(name) { this.stashName = this.stashHead.textContent = name; }

  get open() { return this.benchId !== null; }

  _build() {
    this.panel = el('div', 'hidden'); this.panel.id = 'craftmenu';
    const left = el('div', 'cm-left'), tabs = el('div', 'cm-tabs');
    this.tabs = TABS.map(([id, label]) => { const b = el('button', '', label); b.addEventListener('click', () => { this.tab = id; this.render(); }); tabs.append(b); return [id, b]; });
    this.search = el('input', 'cm-search'); this.search.type = 'text'; this.search.placeholder = 'Search…'; this.search.autocomplete = 'off';
    this.search.addEventListener('input', () => this.render());
    this.search.addEventListener('keydown', (e) => { if (e.code === 'Escape') { e.stopPropagation(); this.search.blur(); this.onClose(); } });
    this.grid = el('div', 'cm-grid');
    left.append(el('h3', '', 'Workbench'), tabs, this.search, this.grid);

    const right = el('div', 'cm-details');
    this.title = el('h2'); this.sub = el('div', 'cm-sub'); this.about = el('div', 'cm-about');
    const table = el('table'), head = el('tr');
    for (const t of ['Material', 'Need', 'Yours', 'Stash', 'Takes']) { const th = el('th', '', t); head.append(th); if (t === 'Stash') this.stashHead = th; }
    this.rows = el('tbody'); const thead = el('thead'); thead.append(head); table.append(thead, this.rows);
    const foot = el('div', 'cm-foot'), step = el('div', 'cm-count');
    this.less = el('button', '', '−'); this.number = el('span'); this.more = el('button', '', '+');
    this.less.addEventListener('click', () => { this.count--; this.render(); });
    this.more.addEventListener('click', () => { this.count++; this.render(); });
    step.append(this.less, this.number, this.more);
    this.enough = el('span', 'cm-enough'); this.go = el('button', 'cm-go');
    this.go.addEventListener('click', () => this._start());
    foot.append(step, this.enough, this.go);
    this.time = el('div', 'cm-time');
    right.append(this.title, this.sub, this.about, table, foot, this.time);
    this.panel.append(left, right);
    (document.getElementById('uiroot') || document.body).append(this.panel);
  }

  openAt(benchId) {
    this.benchId = benchId; this.count = 1; this.search.value = '';
    this.panel.classList.remove('hidden');
    this.render();
  }

  close() { this.benchId = null; this.panel.classList.add('hidden'); this.search.blur(); }

  _start() {
    this.net.craft(this.selected, this.count, this.benchId);
    if (!this.instant) this.onClose();
  }

  _cell(id, r) {
    const c = el('div', 'cm-cell');
    c.append(itemPicture(r.output.item), el('span', 'cm-name', r.output.qty > 1 ? `${itemName(r.output.item)} ×${r.output.qty}` : itemName(r.output.item)));
    c.addEventListener('mousedown', (e) => { if (e.button !== 0) return; if (this.selected !== id) this.count = 1; this.selected = id; this.render(); });
    return c;
  }

  render() {
    if (!this.open) return;
    const own = this.inv.player, stash = this.inv.global, off = this.saving(), q = this.search.value.trim().toLowerCase();
    for (const [id, b] of this.tabs) b.classList.toggle('active', id === this.tab);
    for (const [id, c] of this.cells) if (!CRAFT_RECIPES[id]) { c.remove(); this.cells.delete(id); }
    const shown = [];
    for (const [id, r] of Object.entries(CRAFT_RECIPES)) {
      if (!this.cells.has(id)) { const c = this._cell(id, r); this.cells.set(id, c); this.grid.append(c); }
      const c = this.cells.get(id);
      const fits = (this.tab === 'all' || categoryOf(r.output.item) === this.tab) && (!q || r.label.toLowerCase().includes(q) || itemName(r.output.item).toLowerCase().includes(q) || id.includes(q));
      c.classList.toggle('hidden', !fits);
      c.classList.toggle('cant', mostOf(cheaper(r.cost, off), own, stash) < 1);
      if (fits) shown.push(id);
    }
    // what is chosen stays chosen, unless it is no longer to be seen
    if (!shown.includes(this.selected)) { this.selected = shown.find((id) => !this.cells.get(id).classList.contains('cant')) || shown[0] || null; this.count = 1; }
    for (const [id, c] of this.cells) c.classList.toggle('selected', id === this.selected);
    this._details(own, stash, off);
  }

  _details(own, stash, off) {
    const r = CRAFT_RECIPES[this.selected];
    this.title.parentElement.classList.toggle('none', !r);
    if (!r) return;
    const { item, qty } = r.output, cost = cheaper(r.cost, off), most = mostOf(cost, own, stash);
    this.count = Math.max(1, Math.min(this.count, most, BENCH.MAX));
    const n = this.count, have = (own[item] || 0) + (stash[item] || 0) + this.inv.belt.reduce((s, b) => s + (b?.id === item ? b.qty : 0), 0);
    this.title.textContent = qty > 1 ? `${itemName(item)} ×${qty}` : itemName(item);
    this.sub.textContent = [KIND[categoryOf(item)], `you own ${have}`, ...(this.instant ? [] : [`work ${r.work}`]), ...(off ? [`${off}% less material here`] : [])].join(' · ');
    this.about.textContent = r.about || '';
    this.rows.textContent = '';
    for (const [id, s] of Object.entries(splitCost(Object.fromEntries(Object.entries(cost).map(([k, v]) => [k, v * n])), own, stash))) {
      const row = el('tr', s.short ? 'short' : ''), takes = [s.takeOwn && `${s.takeOwn} yours`, s.takeStash && `${s.takeStash} ${this.stashName.toLowerCase()}`].filter(Boolean).join(' + ');
      for (const t of [itemName(id), s.need, s.own, s.stash, s.short ? `${s.short} short` : takes]) row.append(el('td', '', String(t)));
      this.rows.append(row);
    }
    this.number.textContent = n;
    this.less.disabled = n <= 1; this.more.disabled = n >= most;
    this.enough.textContent = most ? `enough for ${most === BENCH.MAX ? `${most} or more` : most}` : 'not enough material';
    this.go.textContent = this.instant ? 'Craft' : 'Start work'; this.go.disabled = !most;
    this.time.textContent = this.instant ? '' : `about ${r.work * n} s alone, ${Math.ceil((r.work * n) / BENCH.HANDS)} s with a helper`;
  }
}

// What is being made at the bench in front of one, over the crosshair.
export class BenchLabel {
  constructor() {
    this.el = el('div', 'hidden'); this.el.id = 'benchlabel';
    this.head = el('div'); this.name = el('b'); this.rest = el('span'); this.head.append(this.name, this.rest);
    this.line = el('div', 'bl-line'); const bar = el('div', 'bl-bar'); this.fill = el('i'); this.num = el('span', 'bl-num');
    bar.append(this.fill); this.line.append(bar, this.num); this.el.append(this.head, this.line);
    (document.getElementById('uiroot') || document.body).append(this.el);
  }

  // `b`: a bench of the state message, or null. `me`: one's own name.
  show(b, me) {
    this.el.classList.toggle('hidden', !b);
    if (!b) return;
    this.line.classList.toggle('hidden', !b.item);
    if (!b.item) { this.name.textContent = b.out.map(([id, n]) => `${n} ${itemName(id)}`).join(', '); this.rest.textContent = ' · finished'; return; }
    const by = b.by.map((n) => (n === me ? 'you' : n)).sort((x, y) => (y === 'you') - (x === 'you')); // you and Marta
    this.name.textContent = itemName(b.item);
    this.rest.textContent = ` ${b.n} of ${b.count}${by.length ? ` · ${by.join(' and ')}` : ''}`;
    this.fill.style.width = `${Math.min(100, (100 * b.points) / b.work)}%`;
    this.num.textContent = `${Math.floor(b.points)} / ${b.work}`;
  }
}
