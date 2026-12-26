// What one sees and hears of running out of air (#61): client/ui/breath.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register(`data:text/javascript,${encodeURIComponent(`export const resolve = (s, c, next) => next(s.startsWith('@shared/') ? '${new URL('../shared/', import.meta.url).href}' + s.slice(8) : s, c);`)}`);
const { Breath } = await import('../client/ui/breath.js');

const make = () => { const n = { heartbeat: 0, choke: 0, gasp: 0 }; return { n, b: new Breath({ heartbeat() { n.heartbeat++; }, choke() { n.choke++; }, gasp() { n.gasp++; } }) }; };
const hold = (b, s, air) => { let d; for (let i = 0; i < s * 60; i++) d = b.tick(1 / 60, air); return d; };

test('nothing above 8 s', () => { const { n, b } = make(); assert.equal(hold(b, 5, 9), 0); assert.deepEqual(n, { heartbeat: 0, choke: 0, gasp: 0 }); });
test('below that darker and faster, the less is left', () => {
  const a = make(), z = make(), da = hold(a.b, 6, 7), dz = hold(z.b, 6, 1);
  assert.ok(da > 0 && dz > da && dz <= 1); assert.ok(a.n.heartbeat > 0 && z.n.heartbeat > a.n.heartbeat);
});
test('without air one chokes once a second', () => { const { n, b } = make(); hold(b, 5, 0); assert.ok(n.choke >= 5 && n.choke <= 6, `${n.choke}`); });
test('one gasp on coming up late, none on coming up in time', () => {
  const { n, b } = make(); hold(b, 1, 3); hold(b, 1, 5); hold(b, 1, 9); assert.equal(n.gasp, 1); assert.equal(hold(b, 1, 30), 0);
  const early = make(); hold(early.b, 1, 12); hold(early.b, 1, 30); assert.equal(early.n.gasp, 0);
});
test('death ends it without a gasp', () => {
  const { n, b } = make(); hold(b, 2, 0); assert.equal(b.tick(1 / 60, null), 0); hold(b, 1, 30); assert.equal(n.gasp, 0);
});
test('another body in the same frame: no gasp, no dark edges', () => {
  const { n, b } = make(); hold(b, 2, 0); b.reset(); assert.equal(b.tick(1 / 60, 30), 0); assert.equal(n.gasp, 0);
});
