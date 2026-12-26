// The Romero menu (client/ui/chat.js) on a page that is only a list of nodes.
import { test } from 'node:test';
import assert from 'node:assert/strict';

class Node {
  constructor() {
    const names = new Set();
    this.children = []; this.on = {};
    this.classList = { add: (c) => names.add(c), remove: (c) => names.delete(c), contains: (c) => names.has(c), toggle: (c, on) => (on ? names.add(c) : names.delete(c)) };
  }
  set className(v) { v.split(' ').forEach((c) => this.classList.add(c)); }
  append(...e) { this.children.push(...e); }
  addEventListener(kind, f) { this.on[kind] = f; }
  blur() {}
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
