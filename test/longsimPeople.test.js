// The settlers of /longsim as people: pasts, memories, moods, graves, things to do that are not work.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PEOPLE, PASTS, STRENGTHS, BURDENS, pastOf, groupOf, sizeOf, LOOT } from '../shared/longsimDefs.js';
import { LOOT_TABLES } from '../shared/items.js';
import { bareSim, clearTown } from './longsimHelpers.js';

// ---- pasts ----

test('everybody has a past whose strength and burden exist', () => {
  for (const [name, , trait] of PEOPLE) {
    const p = PASTS[name];
    assert.ok(p?.past.length > 20 && STRENGTHS[p.strength]?.text && BURDENS[p.burden]?.text, name);
    assert.ok(!trait.includes(p.past), 'what weighs on them is not told to everybody');
    assert.ok(!/\d/.test(p.past), `${name}: no numbers`);
  }
  const smokers = PEOPLE.filter(([n]) => PASTS[n].burden === 'smoker').length;
  assert.ok(smokers >= 2 && smokers <= 4);
  assert.deepEqual(pastOf('Stranger 12'), pastOf('Stranger 12'));
  assert.ok(STRENGTHS[pastOf('Stranger 12').strength] && BURDENS[pastOf('Stranger 12').burden]);
});

test('a strength makes the work it names faster, and no other', () => {
  const sim = bareSim(), otto = sim.byName('Otto'); otto.skill = 'none'; otto.rest = 90;
  assert.ok(sim.workTime(otto, 10, 'builder') < 9 && sim.workTime(otto, 10, 'medic') === 10);
});

test('sharp eyes see further, the thrifty get hungry later, bad dreams cost sleep after an attack', () => {
  const sim = bareSim(); clearTown(sim);
  const [a, b] = sim.crew();
  sim.t = 900 * 0.2; // noon
  a.name = 'Paul'; b.name = 'Emil'; // eyes; not
  for (const h of [a, b]) { h.x = 0; h.z = 0; h.yaw = 0; }
  assert.ok(!sim.tooDark(a, { x: 0, z: 41 }) && sim.tooDark(b, { x: 0, z: 41 }));
  a.name = 'Greta'; a.hunger = b.hunger = 80; sim._needs(10);
  assert.ok(a.hunger > b.hunger);
  sim.t = 900 * 0.6; // night
  a.name = 'Jonas'; b.name = 'Otto';
  const slept = (h) => { h.rest = 40; h.asleep = 'floor'; h.hunger = h.thirst = 80; sim._needs(10); const got = h.rest - 40; h.asleep = null; return got; };
  assert.ok(Math.abs(slept(a) - slept(b)) < 0.01, 'a quiet night');
  sim.waves.push({ n: 1, t: sim.t - 30, sides: ['north'] });
  assert.ok(slept(a) < slept(b) * 0.6);
});

test('a grudge: less liking lost is not forgotten by small things', () => {
  const sim = bareSim(), [a, b, c] = sim.crew(), P = sim.politics; a.name = 'Clara';
  P.bond(a, c.name, -0.2); P.bond(b, c.name, -0.2);
  assert.ok(a.bonds[c.name] < b.bonds[c.name] - 0.05);
  const was = a.bonds[c.name]; P.bond(a, c.name, 0.03); P.bond(b, c.name, 0.03);
  assert.ok(a.bonds[c.name] === was && b.bonds[c.name] > -0.2);
  P.bond(a, c.name, 0.25); assert.ok(a.bonds[c.name] > was, 'something that counts does count');
});

test('cigarettes are rare, small, and only here', () => {
  assert.ok(!Object.values(LOOT_TABLES).some((l) => JSON.stringify(l).includes('cigarettes')));
  assert.equal(groupOf('cigarettes'), 'parts'); assert.equal(sizeOf('cigarettes'), 0.1);
  for (const k of ['car', 'drawer', 'desk']) { const l = LOOT[k], c = l.find((e) => e[0] === 'cigarettes'); assert.ok(c && c[3] / l.reduce((n, e) => n + e[3], 0) < 0.04, k); }
});
