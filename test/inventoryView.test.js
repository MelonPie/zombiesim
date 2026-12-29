// The right half of the inventory in Survival (#68): what the base or the open chest holds, on a page that is only a list of nodes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

const shared = new URL('../shared/', import.meta.url).href;
register(`data:text/javascript,${encodeURIComponent(`export const resolve = (s, c, next) =>
  next(s.startsWith('@shared/') ? '${shared}' + s.slice(8) : s, c);`)}`);

const made = [];
class Node {
  constructor(tag) {
    const names = new Set();
    this.tag = tag; this.children = []; this.on = {}; this.dataset = {}; this.style = {}; this.text = '';
    this.classList = { add: (c) => names.add(c), remove: (c) => names.delete(c), contains: (c) => names.has(c), toggle: (c, on) => (on ? names.add(c) : names.delete(c)) };
  }
  set className(v) { v.split(' ').filter(Boolean).forEach((c) => this.classList.add(c)); }
  set innerHTML(v) { this.children = []; this.html = v; if (this.html.includes('<h3>')) { this.append(new Node('h3'), Object.assign(new Node('div'), { cls: '.grid' })); } }
  set textContent(v) { this.children = []; this.text = v; }
  get textContent() { return this.text + this.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join(''); }
  append(...e) { for (const c of e) if (c instanceof Node) c.parentElement = this; this.children.push(...e); }
  appendChild(e) { this.append(e); }
  prepend(e) { this.append(e); }
  replaceChildren(...e) { this.children = []; this.text = ''; this.append(...e); }
  querySelector(s) { return this.children.find((c) => c.tag === s || c.cls === s); }
  addEventListener(kind, f) { (this.on[kind] ||= []).push(f); }
}
const byId = Object.fromEntries(['inventory', 'global-grid', 'player-grid', 'belt-grid', 'quickbar'].map((id) => [id, new Node('div')]));
const doc = new Node('document');
globalThis.document = Object.assign(doc, { createElement: (tag) => { const n = new Node(tag); made.push(n); return n; }, getElementById: (id) => byId[id], body: new Node('body'), elementFromPoint: () => null, documentElement: {} });
globalThis.window = new Node('window');
const { Inventory } = await import('../client/ui/inventory.js');

const setUp = () => {
  const col = new Node('div'), h3 = new Node('h3'); h3.textContent = 'Global Inventory (shared)';
  byId['global-grid'] = new Node('div'); byId['player-grid'] = new Node('div'); col.append(h3, byId['global-grid']); byId.inventory = new Node('div'); byId.inventory.append(col);
  return { inv: new Inventory({ beltMove() {}, dropItem() {}, equip() {} }), col, h3 };
};
const cells = (id) => byId[id].children, filled = (id) => cells(id).flatMap((c, i) => (c.classList.contains('empty') ? [] : [i]));
const withWoodAt = (i) => { const l = Array(40).fill(null); l[i] = 'wood'; return l; };
const base = (name, more = {}) => ({ global: { wood: 5 }, base: { id: 's1', name }, store: null, places: { used: 13, total: 48 }, ...more });

test('outside every base there is only what one carries', () => {
  const { inv, col } = setUp(); inv.setPlayer({ wood: 2 });
  inv.setView(base('Mill Lane')); assert.deepEqual(inv.combined(), { wood: 7 }); assert.ok(!col.classList.contains('hidden'));
  inv.setView({ global: {}, base: null, store: null, places: null });
  assert.ok(col.classList.contains('hidden')); assert.deepEqual(inv.combined(), { wood: 2 });
});

test('the heading says whose it is and how full, and a name is never markup', () => {
  const { inv, h3 } = setUp();
  inv.setView(base('Mill Lane')); assert.match(h3.textContent, /^Mill Lane\s+13 of 48 places$/);
  made.length = 0; inv.setView(base('<img src=x>')); assert.ok(h3.textContent.startsWith('<img src=x>')); assert.ok(!made.some((n) => n.html)); assert.ok(!made.some((n) => n.tag === 'img'));
  inv.setView(base('Mill Lane', { store: { id: 's2', type: 'chest' }, places: { used: 1, total: 24 } })); assert.match(h3.textContent, /^Chest\s+1 of 24 places$/);
  inv.setView(base('Mill Lane', { base: null, store: { id: 'c2', type: 'fridge' }, places: { used: 0, total: 12 } })); assert.match(h3.textContent, /^Fridge\s+0 of 12 places$/);
});

test('other modes keep their heading', () => {
  const { inv, h3, col } = setUp(); inv.setGlobal({ wood: 3 }); inv.toggle();
  assert.equal(h3.textContent, 'Global Inventory (shared)'); assert.ok(!col.classList.contains('hidden'));
});

test('what comes while something is dragged is drawn after the drop', () => {
  const { inv, col } = setUp(); inv.setView(base('Mill Lane')); inv.toggle();
  inv.pending = { started: true, source: { zone: 'global', id: 'wood', qty: 5 } };
  inv.setView({ global: {}, base: null, store: null, places: null }); assert.ok(!col.classList.contains('hidden'));
  inv._onUp({ clientX: 0, clientY: 0 }); assert.ok(col.classList.contains('hidden'));
});

test('one\'s own things lie where the server says, on 8 x 5 squares (#80, #82)', () => {
  const { inv } = setUp(); inv.setPlayer({ wood: 2 }, withWoodAt(39)); inv.toggle();
  assert.equal(cells('player-grid').length, 40); assert.deepEqual(filled('player-grid'), [39]);
  assert.equal(cells('player-grid')[39].dataset.dropIndex, 39);
  inv.setPlayer({ wood: 2 }); assert.deepEqual(filled('player-grid'), [0]);
});

test('a chest is packed to the front and grows by whole rows', () => {
  const { inv } = setUp(); inv.toggle(); inv.setGlobal({ wood: 3, nails: 1, cloth: 2 });
  assert.equal(cells('global-grid').length, 40); assert.deepEqual(filled('global-grid'), [0, 1, 2]);
  inv.setGlobal(Object.fromEntries(Array.from({ length: 41 }, (_, i) => [`k${i}`, 1]))); assert.equal(cells('global-grid').length, 48);
});

test('amounts and squares that come during a drag are drawn together after it', () => {
  const { inv } = setUp(); inv.setPlayer({ wood: 2 }, withWoodAt(5)); inv.toggle();
  inv.pending = { started: true, source: { zone: 'player', id: 'wood', qty: 2 } };
  inv.setPlayer({ wood: 7 }, withWoodAt(30));
  assert.deepEqual(filled('player-grid'), [5]); assert.doesNotMatch(cells('player-grid')[5].html, />7</);
  inv._onUp({ clientX: 0, clientY: 0 });
  assert.deepEqual(filled('player-grid'), [30]); assert.match(cells('player-grid')[30].html, />7</);
});

test('a click hands a thing over without naming a square', () => {
  const { inv } = setUp(), sent = []; inv.net.beltMove = (from, to) => sent.push(to);
  inv.setCrew('h1', 'Klaus', [['bat', 1]]); inv.toggle();
  for (const zone of ['crew', 'player']) { inv.pending = { started: false, source: { zone, id: 'bat', qty: 1 } }; inv._onUp({ clientX: 0, clientY: 0 }); }
  assert.deepEqual(sent, [{ zone: 'player' }, { zone: 'crew' }]);
});
