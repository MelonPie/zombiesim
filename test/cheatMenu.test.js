// The Romero menu (client/ui/chat.js) on a page that is only a list of nodes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register(`data:text/javascript,${encodeURIComponent(`export const resolve = (s, c, next) => next(s.startsWith('@shared/') ? '${new URL('../shared/', import.meta.url).href}' + s.slice(8) : s, c);`)}`);

class Node {
  constructor() {
    const names = new Set();
    this.children = []; this.on = {};
    this.classList = { add: (c) => names.add(c), remove: (c) => names.delete(c), contains: (c) => names.has(c), toggle: (c, on) => (on ? names.add(c) : names.delete(c)) };
  }
  set className(v) { v.split(' ').forEach((c) => this.classList.add(c)); }
  append(...e) { this.children.push(...e); }
  replaceChildren(...e) { this.children = e; }
  addEventListener(kind, f) { this.on[kind] = f; }
  blur() {}
  focus() {}
}
const root = new Node();
globalThis.document = { createElement: () => new Node(), getElementById: () => root };
const { Chat } = await import('../client/ui/chat.js');

test('the switch for hunger shows what it is, and only where there is hunger', () => {
  const sent = [], chat = new Chat({ cheat: (a) => sent.push(a) }, { onFocus() {}, onBlur() {}, toast() {} });
  const b = chat.cheatButtons.hunger, hidden = () => b.classList.contains('hidden');
  chat.apply({ cheats: { god: false, fly: false } });
  assert.ok(hidden(), 'the horde has none');
  assert.ok(!chat.cheatButtons.god.classList.contains('hidden'));
  chat.apply({ cheats: { god: false, fly: false, hunger: true } });
  assert.ok(!hidden()); assert.equal(b.textContent, 'Hunger: on'); assert.ok(!b.classList.contains('on'));
  chat.apply({ cheats: { god: false, fly: false, hunger: false } });
  assert.ok(!hidden()); assert.equal(b.textContent, 'Hunger: OFF'); assert.ok(b.classList.contains('on'), 'lit like the other switches in use');
  b.on.click(); assert.deepEqual(sent, ['hunger']);
});

test('starting the map over takes the choice of a map and the word', () => {
  const sent = [], toasts = [], chat = new Chat({ cheat: (...a) => sent.push(a) }, { onFocus() {}, onBlur() {}, toast: (...a) => toasts.push(a) });
  const o = chat.over, open = () => !o.box.classList.contains('hidden');
  chat.apply({ cheats: { god: false, fly: false } });
  assert.ok(chat.cheatButtons.startOver.classList.contains('hidden'), 'only in Survival');
  chat.apply({ cheats: { god: false, fly: false, startOver: true } });
  chat.openMenu();
  assert.ok(!chat.cheatButtons.startOver.classList.contains('hidden')); assert.ok(!open());
  chat.cheatButtons.startOver.on.click(); assert.ok(open()); assert.equal(sent.length, 0, 'one click is not enough');
  const type = (v) => { o.input.value = v; o.input.on.input(); };
  assert.ok(o.go.disabled);
  type('RESET'); assert.ok(o.go.disabled, 'which map?');
  o.maps.other.on.click(); assert.ok(!o.go.disabled); assert.ok(o.maps.other.classList.contains('on'));
  o.maps.same.on.click(); assert.ok(!o.maps.other.classList.contains('on'));
  type('reset'); assert.ok(o.go.disabled); o.go.on.click(); assert.equal(sent.length, 0);
  let stopped = 0; const key = (k) => o.input.on.keydown({ key: k, stopPropagation: () => stopped++ });
  key('Enter'); assert.equal(sent.length, 0);
  type('RESET'); key('Enter'); assert.equal(stopped, 2, 'the game does not hear the keys');
  assert.deepEqual(sent, [['startOver', { map: 'same', word: 'RESET' }]]);
  assert.ok(o.go.disabled, 'not twice');
  chat.apply({ failed: 'no' }); assert.equal(toasts.at(-1)[0], 'no'); assert.ok(!o.go.disabled, 'try again');
  chat.closeMenu(); chat.openMenu(); assert.ok(!open()); assert.equal(o.input.value, '');
});

test('the switch for the whole map shows what it is and tells the map', () => {
  const sent = [], told = [], chat = new Chat({ cheat: (a) => sent.push(a) }, { onFocus() {}, onBlur() {}, toast() {}, onWholeMap: (on) => told.push(on) });
  const b = chat.cheatButtons.map;
  chat.apply({ cheats: { god: false, fly: false, map: false } });
  assert.equal(b.textContent, 'Whole map: off'); assert.ok(!b.classList.contains('on'));
  b.on.click(); assert.deepEqual(sent, ['map']);
  chat.apply({ cheats: { god: false, fly: false, map: true } });
  assert.equal(b.textContent, 'Whole map: ON'); assert.ok(b.classList.contains('on'));
  chat.apply({ done: 'x' });
  assert.deepEqual(told, [false, true], 'other messages change nothing');
  chat.apply({ full: true, cheats: null });
  assert.equal(told.at(-1), false, 'a new connection');
});

test('the switch for free building shows what it is, tells the build menu, and is missing in the story', () => {
  const sent = [], told = [], chat = new Chat({ cheat: (a) => sent.push(a) }, { onFocus() {}, onBlur() {}, toast() {}, onFreeBuild: (on) => told.push(on) });
  const b = chat.cheatButtons.free, hidden = () => b.classList.contains('hidden');
  chat.apply({ cheats: { god: false, fly: false, map: false } });
  assert.ok(hidden(), 'the story');
  told.length = 0;
  chat.apply({ cheats: { god: false, fly: false, map: false, free: false } });
  assert.ok(!hidden()); assert.equal(b.textContent, 'Free building: off'); assert.ok(!b.classList.contains('on'));
  b.on.click(); assert.deepEqual(sent, ['free']);
  chat.apply({ cheats: { god: false, fly: false, map: false, free: true } });
  assert.equal(b.textContent, 'Free building: ON'); assert.ok(b.classList.contains('on'));
  chat.apply({ done: 'x' });
  chat.apply({ full: true, cheats: null });
  assert.deepEqual(told, [false, true, false]);
});

test('the build menu greys out nothing while building is free, and at once when that ends', async () => {
  const { BuildMenu } = await import('../client/ui/buildMenu.js');
  const list = new Node(), search = new Node(), old = document.getElementById;
  search.value = ''; list.appendChild = (e) => list.children.push(e);
  Object.defineProperty(list, 'innerHTML', { set() { list.children = []; } });
  document.getElementById = (id) => ({ 'bm-list': list, 'bm-search': search }[id] || new Node());
  const menu = new BuildMenu({}, { combined: () => ({}) });
  document.getElementById = old;
  const grey = () => list.children.filter((e) => e.classList.contains('cant')).length;
  menu.setFree(true); assert.equal(list.children.length, 0, 'shut: nothing to draw');
  menu.show(); assert.ok(list.children.length > 10); assert.equal(grey(), 0);
  assert.match(list.children[0].innerHTML, /class="cost">\w+ \d/, 'the price stays');
  menu.setFree(false); assert.ok(grey() > 10);
});

test('a survivor at the press of a button, but not in the story', () => {
  const sent = [], chat = new Chat({ cheat: (a) => sent.push(a) }, { onFocus() {}, onBlur() {}, toast() {} }), b = chat.cheatButtons.survivor;
  chat.apply({ cheats: { god: false, fly: false, map: false } }); assert.ok(b.classList.contains('hidden'));
  chat.apply({ cheats: { god: false, fly: false, map: false, free: false } }); assert.ok(!b.classList.contains('hidden'));
  assert.equal(b.textContent, 'Spawn a survivor'); b.on.click(); assert.deepEqual(sent, ['survivor']);
});
