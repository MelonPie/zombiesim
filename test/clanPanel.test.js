// The menu of a crew of players (client/ui/clanPanel.js) on a page that is only a list of nodes, as in basePanel.test.js.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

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
  blur() { this.blurred = true; }
}
const root = new Node('root');
globalThis.document = { createElement: (tag) => { const n = new Node(tag); made.push(n); return n; }, getElementById: (id) => (id === 'uiroot' ? root : null) };
const { ClanPanel } = await import('../client/ui/clanPanel.js');

const m = (name, leader = false, online = true) => ({ name, leader, online });
const crew = (members, more = {}) => ({ clan: { id: 'k1', name: 'Mill Lane', members }, invites: [], others: [], ...more });
const none = (more = {}) => ({ clan: null, invites: [], others: [], ...more });
function setUp(view, me = 'Ann') {
  made.length = 0; root.children = [];
  const sent = [], log = { open: 0, closed: 0 };
  const p = new ClanPanel({ me: () => me, act: (action, more) => sent.push([action, more]), onOpen: () => { log.open++; }, onClose: () => { log.closed++; } });
  p.set(view); p.toggle();
  // what is on the page: hidden parts are left out
  const seen = (n, out = []) => { if (typeof n === 'string') out.push(n); else if (!n.classList.contains('hidden')) { if (n.textContent) out.push(n.textContent); n.children.forEach((c) => seen(c, out)); } return out; };
  const nodes = (n, out = []) => { if (typeof n !== 'string' && !n.classList.contains('hidden')) { out.push(n); n.children.forEach((c) => nodes(c, out)); } return out; };
  const button = (text, i = 0) => nodes(root).filter((n) => n.tag === 'button' && n.textContent === text)[i];
  const row = (start) => nodes(root).find((n) => n.classList.contains('cp-row') && seen(n)[0].startsWith(start));
  return { p, sent, log, button, row, text: () => seen(root), rowText: (s) => seen(row(s)), input: () => nodes(root).find((n) => n.tag === 'input') };
}

test('without a crew: found one, or accept', () => {
  const u = setUp(none({ invites: [{ id: 'k1', name: 'Mill Lane', from: 'Tom' }], others: ['Jonas'] }));
  assert.equal(u.input().maxLength, 24);
  u.button('Found a crew').fire('click'); assert.deepEqual(u.sent, [], 'no name, nothing sent');
  u.input().value = ' Hill '; u.button('Found a crew').fire('click'); assert.deepEqual(u.sent.pop(), ['found', { name: 'Hill' }]);
  assert.deepEqual(u.rowText('Tom'), ['Tom invites you to Mill Lane', 'Accept', 'Decline']);
  u.button('Accept').fire('click'); assert.deepEqual(u.sent.pop(), ['accept', { id: 'k1' }]);
  u.button('Decline').fire('click'); assert.deepEqual(u.sent.pop(), ['decline', { id: 'k1' }]);
  assert.deepEqual(u.rowText('Jonas'), ['Jonas']); assert.ok(!u.button('Invite') && !u.button('Leave crew') && !u.button('Rename'));
});

test('a leader has buttons, on ordinary members only', () => {
  const u = setUp(crew([m('Ann', true), m('Bob'), m('Tom', false, false)], { others: ['Jonas'] }));
  assert.ok(u.text().includes('Mill Lane'));
  assert.deepEqual(u.rowText('Ann'), ['Ann · leader · online']);
  assert.deepEqual(u.rowText('Bob'), ['Bob · member · online', 'Make leader', 'Kick']);
  assert.deepEqual(u.rowText('Tom'), ['Tom · member · offline', 'Make leader', 'Kick']);
  assert.ok(!u.button('Step down') && !u.button('Found a crew') && u.button('Leave crew'));
  u.button('Make leader', 1).fire('click'); assert.deepEqual(u.sent.pop(), ['leader', { name: 'Tom' }]);
  assert.equal(u.input().value, 'Mill Lane'); u.input().value = 'Hill'; u.button('Rename').fire('click'); assert.deepEqual(u.sent.pop(), ['rename', { name: 'Hill' }]);
  assert.ok(u.text().includes('Online, without a crew'));
  u.button('Invite').fire('click'); assert.deepEqual(u.sent.pop(), ['invite', { name: 'Jonas' }]); assert.ok(u.button('Asked'));

  u.p.set(crew([m('Ann', true), m('Bob', true)])); assert.deepEqual(u.rowText('Bob'), ['Bob · leader · online']);
  u.button('Step down').fire('click'); assert.deepEqual(u.sent.pop(), ['stepDown', undefined]);
  assert.ok(u.text().includes('Nobody else is here'));
});

test('an ordinary member has none, but may invite', () => {
  const u = setUp(crew([m('Ann', true), m('Bob')], { others: ['Jonas'] }), 'bob');
  for (const b of ['Make leader', 'Kick', 'Rename', 'Step down']) assert.ok(!u.button(b), b);
  assert.ok(!u.input() && u.button('Leave crew') && u.button('Invite'));
});

test('leaving and kicking ask once more', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const u = setUp(crew([m('Ann', true), m('Bob')]));
    for (const [label, want] of [['Leave crew', ['leave', undefined]], ['Kick', ['kick', { name: 'Bob' }]]]) {
      u.button(label).fire('click'); assert.deepEqual(u.sent, []);
      mock.timers.tick(3000); assert.ok(!u.button('Really?')); assert.ok(u.button(label));
      u.button(label).fire('click'); mock.timers.tick(1000); u.button('Really?').fire('click');
      assert.deepEqual(u.sent.pop(), want); assert.ok(u.button(label), 'and it is as before');
    }
    u.button('Leave crew').fire('click'); u.p.toggle(); u.p.toggle(); assert.ok(!u.button('Really?'), 'not for the next time it opens');
  } finally { mock.timers.reset(); }
});

test('names are text, the same view touches nothing, and what is typed stays', () => {
  const evil = '<img src=x onerror=1>', v = () => crew([m('Ann', true), m(evil)], { others: [evil] });
  const u = setUp(v()); assert.ok(u.row(evil));
  const count = made.length, first = u.row('Ann'); u.p.set(v()); assert.equal(made.length, count); assert.equal(u.row('Ann'), first);
  u.input().value = 'Hil'; const input = u.input();
  u.p.set(crew([m('Ann', true)])); assert.equal(u.input(), input); assert.equal(input.value, 'Hil');
  input.value = 'Hill'; u.button('Rename').fire('click');
  u.p.set({ ...crew([m('Ann', true)]), clan: { id: 'k1', name: 'Hill', members: [m('Ann', true)] } }); assert.equal(input.value, 'Hill');
  u.p.set(none()); assert.equal(input.value, '', 'out of the crew: a new name');
  input.value = 'Far'; u.p.set(none({ others: ['Bob'] })); assert.equal(input.value, 'Far');
});

test('a refused name stays in the field, and the next news of it come in', () => {
  const u = setUp(crew([m('Ann', true)])); u.input().value = 'Farm'; u.button('Rename').fire('click'); u.p.failed('There is a crew of that name already.');
  assert.equal(u.input().value, 'Farm');
  u.input().value = 'Mill Lane'; u.p.set({ ...crew([]), clan: { id: 'k1', name: 'Hill', members: [m('Ann', true)] } }); assert.equal(u.input().value, 'Hill');
});

test('the game hears nothing of what is typed; Enter sends, Escape closes', () => {
  const u = setUp(none()), i = u.input();
  for (const k of ['P', 'e', 'b', ' ', 'm']) for (const kind of ['keydown', 'keyup']) assert.equal(i.fire(kind, { key: k }).stopped, 1);
  i.value = 'Peb m'; i.fire('keydown', { key: 'Enter', isComposing: true }); i.fire('keydown', { key: 'Enter', repeat: true }); assert.deepEqual(u.sent, []);
  i.fire('keydown', { key: 'Enter' }); assert.deepEqual(u.sent, [['found', { name: 'Peb m' }]]);
  assert.equal(u.log.open, 1); i.fire('keydown', { key: 'Escape' }); assert.ok(!u.p.open); assert.equal(u.log.closed, 1); u.p.close(); assert.equal(u.log.closed, 1);
  u.p.toggle(); assert.ok(u.p.open); u.button('Close').fire('click'); assert.ok(!u.p.open);
});

test('it says which invitations are new', () => {
  const u = setUp(none()), i = (id, from) => ({ id, name: 'Mill Lane', from });
  assert.deepEqual(u.p.set(none({ invites: [i('k1', 'Tom')] })), [i('k1', 'Tom')]);
  assert.deepEqual(u.p.set(none({ invites: [i('k1', 'Tom'), i('k2', 'Eve')], others: ['X'] })), [i('k2', 'Eve')]);
  assert.deepEqual(u.p.set(none({ invites: [i('k1', 'Tom'), i('k2', 'Eve')], others: ['X'] })), []);
  assert.deepEqual(u.p.set(none()), []); assert.equal(u.p.set(none({ invites: [i('k1', 'Tom')] })).length, 1, 'asked again after a while');
});
