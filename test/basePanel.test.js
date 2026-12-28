// The menu of a base's marker (client/ui/basePanel.js) on a page that is only a list of nodes.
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
    this.tag = tag; this.children = []; this.on = {}; this.value = '';
    this.classList = { add: (c) => names.add(c), remove: (c) => names.delete(c), contains: (c) => names.has(c), toggle: (c, on) => (on ? names.add(c) : names.delete(c)) };
  }
  set className(v) { v.split(' ').forEach((c) => this.classList.add(c)); }
  set innerHTML(v) { throw new Error(`markup: ${v}`); }
  append(...e) { this.children.push(...e); }
  replaceChildren(...e) { this.children = e; }
  addEventListener(kind, f) { (this.on[kind] ||= []).push(f); }
  fire(kind, more = {}) { const e = { stopped: 0, stopPropagation() { this.stopped++; }, preventDefault() {}, ...more }; for (const f of this.on[kind] || []) f(e); return e; }
  blur() {}
}
const root = new Node('root');
globalThis.document = { createElement: (tag) => { const n = new Node(tag); made.push(n); return n; }, getElementById: (id) => (id === 'uiroot' ? root : null) };
const { BasePanel, esc } = await import('../client/ui/basePanel.js');

const setUp = (name = 'Base 1') => {
  made.length = 0;
  const sent = [], log = { closed: 0 }, p = new BasePanel({ onRename: (...a) => sent.push(a), onClose: () => { log.closed++; } });
  const input = made.find((n) => n.tag === 'input'), base = { id: 's1', type: 'base', name };
  p.show(base);
  const button = (text) => made.find((n) => n.tag === 'button' && n.textContent === text);
  return { p, input, sent, log, base, button };
};
const key = (input, k, kind = 'keydown', more = {}) => input.fire(kind, { key: k, code: k, ...more });

test('a name is a value, never markup', () => {
  const evil = '<img src=x onerror=1>', count = (setUp(), made.length), { p, input } = setUp(evil);
  assert.equal(input.value, evil); assert.equal(made.length, count); assert.equal(input.maxLength, 24);
  assert.ok(p.open && p.id === 's1' && p.sections);
  assert.equal(esc(`${evil}&"'`), '&lt;img src=x onerror=1&gt;&amp;&quot;&#39;');
});

test('the game hears nothing of what is typed; Enter sends once, Escape closes without', () => {
  const { p, input, sent, log } = setUp();
  for (const k of ['e', 'm', 'b', ' ', 'w']) for (const kind of ['keydown', 'keyup']) assert.equal(key(input, k, kind).stopped, 1, `${k} ${kind}`);
  input.value = '  Mill ';
  key(input, 'Enter', 'keydown', { isComposing: true }); assert.equal(sent.length, 0);
  key(input, 'Enter'); key(input, 'Enter', 'keydown', { repeat: true }); key(input, 'Enter', 'keyup');
  assert.deepEqual(sent, [['s1', 'Mill']]); assert.ok(p.open);
  input.value = 'Other'; assert.equal(key(input, 'Escape').stopped, 1);
  assert.ok(!p.open && p.id === null); assert.equal(sent.length, 1); assert.equal(log.closed, 1);
});

test('Save sends, blanks do not, Close closes', () => {
  const { p, input, sent, log, button } = setUp();
  input.value = '   '; button('Save').fire('click'); assert.equal(sent.length, 0);
  input.value = 'Mill'; button('Save').fire('click'); assert.deepEqual(sent, [['s1', 'Mill']]);
  button('Close').fire('click'); assert.ok(!p.open); assert.equal(log.closed, 1);
});

test('gone or out of reach it closes, once', () => {
  for (const [record, d] of [[null, 0], [undefined, 0], ['same', 4.1]]) {
    const { p, base, log } = setUp();
    p.refresh(base, 3.5); assert.ok(p.open);
    p.refresh(record === 'same' ? base : record, d); p.refresh(null, 0); p.close();
    assert.ok(!p.open); assert.equal(log.closed, 1);
  }
});

test('news of the name come in, but not over what is being typed', () => {
  const { p, input, base } = setUp();
  p.refresh({ ...base, name: 'Mill' }, 1); assert.equal(input.value, 'Mill');
  input.value = 'Mill Ro'; p.refresh({ ...base, name: 'Farm' }, 1); assert.equal(input.value, 'Mill Ro');
  input.value = ' Mill   Road'; key(input, 'Enter');
  p.refresh({ ...base, name: 'Farm' }, 1); assert.equal(input.value, ' Mill   Road', 'the server has not answered yet');
  p.refresh({ ...base, name: 'Mill Road' }, 1); assert.equal(input.value, 'Mill Road');
  p.close(); p.show({ ...base, name: 'Two' }); assert.equal(input.value, 'Two');
});

test('storage: how full it is, and what still waits for room', () => {
  const { p } = setUp(), text = () => { const all = (n) => (typeof n === 'string' ? n : (n.textContent || '') + n.children.map(all).join('|')); return all(p.sections); };
  p.setStorage({ places: { used: 13, total: 48 } });
  assert.match(text(), /13 of 48 places/); assert.doesNotMatch(text(), /Waiting|Search furniture/);
  p.setStorage({ places: { used: 0, total: 0 }, waiting: { metal: 99, medkit: 3 } });
  assert.match(text(), /Waiting for room: 99 Metal, 3 Medkit/); assert.match(text(), /Search furniture in the area or build a chest/);
  p.setStorage({ places: null }); assert.doesNotMatch(text(), /places|Waiting/);
});

test('its people: a line each, those away last, and nothing of a name is markup', () => {
  const { p, input } = setUp(), rows = () => [p.crewTitle.textContent], g = (name, more = {}) => ({ name, hp: 80, maxHp: 100, doing: 'working at the bench', away: false, ...more });
  p.people([]); assert.deepEqual(rows(), ['Survivors (0)']); assert.equal(p.list.children[0].textContent, 'Nobody works here yet');
  const list = () => p.list.children.map((n) => n.textContent), evil = '<img src=x onerror=1>';
  p.people([g('Otto'), g('Anna', { doing: 'following', away: true }), g('Greta')]);
  assert.equal(rows()[0], 'Survivors (3)');
  assert.deepEqual(list(), ['Greta · 80 / 100 · working at the bench', 'Otto · 80 / 100 · working at the bench', 'Anna · 80 / 100 · away']);
  const count = made.length, first = p.list.children[0]; input.value = 'Mill Ro';
  p.people([g('Greta'), g('Anna', { doing: 'following', away: true }), g('Otto')]);
  assert.equal(made.length, count, 'nothing new'); assert.equal(p.list.children[0], first); assert.equal(input.value, 'Mill Ro');
  p.people([g(evil, { hp: 12 })]); assert.deepEqual(list(), [`${evil} · 12 / 100 · working at the bench`]); assert.equal(input.value, 'Mill Ro');
  p.people([]); assert.deepEqual(list(), ['Nobody works here yet']);
});
