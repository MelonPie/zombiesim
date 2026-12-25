// Nobody's head gets into what is above it (#46): server/headroom.js, client/controls/fpsControls.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../server/World.js';
import { makeHuman } from '../server/Survivor.js';
import { bodyOpenAt } from '../server/combat.js';
import { generateHordeWorld, generateStoryWorld, generateSurvivorWorld } from '../shared/worldgen.js';
import { STORIES } from '../shared/stories/index.js';
import { V, vkey, solidVoxel, supportY, groundSupportY } from '../shared/voxel.js';
import { PLAYER } from '../shared/constants.js';

const DRY = { wanderers: false, migration: false, water: false, populate: false }, DT = 1 / 15;
const WORLDS = {
  Survival: () => new World(7, DRY),
  horde: () => new World(7, { ...DRY, layout: generateHordeWorld(7) }),
  story: () => new World(STORIES[0].seed, { ...DRY, layout: generateStoryWorld(STORIES[0].seed) }),
};
const field = () => new World(7, { ...DRY, layout: generateSurvivorWorld(7) });
const player = (w, x, z, y, more = {}) => Object.assign(makeHuman(w, { x, z, faction: true }), { controller: 'c', y, vy: 0, grounded: true, yaw: 0, input: null }, more);
// as the browser sends it, once a tick
const run = (w, h, s, msg = {}, each) => { for (let i = 0; i < s / DT; i++) { w.handleInput(h, { move: { x: 0, z: 0 }, ...msg, jump: msg.jump && i === 0 }); w.applyControlledInput(h, DT); each?.(); } };
const cell = (n) => Math.floor(n / V);
const eyesIn = (w, h) => solidVoxel(w.vctx, cell(h.x), cell(h.y + (h.crouch ? PLAYER.CROUCH_EYE_HEIGHT : PLAYER.EYE_HEIGHT)), cell(h.z));
const highest = (w, h, msg = {}) => { const from = h.y; let top = from; run(w, h, 1.4, { ...msg, jump: true }, () => { top = Math.max(top, h.y); }); return top - from; };

// free places on every floor of a building
function* places(w, b, step) {
  const v = b.vox;
  for (const k of [0, ...v.levels.map((l) => l.k)]) {
    const y = (v.baseVy + k + 1) * V;
    for (let x = v.gx0 * V + 0.8; x < (v.gx0 + v.nx) * V - 0.5; x += step) for (let z = v.gz0 * V + 0.8; z < (v.gz0 + v.nz) * V - 0.5; z += step) {
      if (Math.abs(supportY(w.vctx, x, z, y + 0.1) - y) < 0.2 && bodyOpenAt(w, x, z, false, y) && !w.solids.at(x, z, 0.3, y) && !w.ladderAt(x, z, y)) yield { x, y, z };
    }
  }
}
for (const [name, make] of Object.entries(WORLDS)) test(`no jump puts the eyes into a ceiling or a lintel (${name})`, () => {
  const w = make(), h = player(w, 0, 0, 0);
  let jumps = 0;
  for (const b of Object.values(w.buildings)) for (const at of places(w, b, 1.1)) for (const [x, z] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
    Object.assign(h, at, { vy: 0, grounded: true, leapt: false, mantle: null, crouch: false, stamina: 100, yaw: Math.atan2(x, z) });
    jumps++;
    run(w, h, 1.2, { move: { x, z }, jump: true }, () => assert.ok(!eyesIn(w, h), `${b.id}: from ${JSON.stringify(at)} towards ${x}, ${z}: eyes in a block at ${h.x.toFixed(2)}, ${h.y.toFixed(2)}, ${h.z.toFixed(2)}`));
  }
  assert.ok(jumps > 1000, `${jumps} jumps`);
});

test('a jump ends at the ceiling, and outside it is as high as ever', () => {
  const w = WORLDS.Survival(), b = Object.values(w.buildings).find((q) => q.vox.ny === 7);
  const [at] = places(w, b, 1.1), h = player(w, at.x, at.z, at.y);
  const up = highest(w, h);
  assert.ok(up > 0.45 && up < 0.55, `indoors ${up}`);
  const f = field(), o = player(f, 0, 0, groundSupportY(f.vctx, 0, 0));
  const out = highest(f, o);
  assert.ok(out > 0.45 && out < 0.55, `outside ${out}`);
});

test('who climbs onto the sill of a window ducks there, and stands up on the other side', () => {
  const w = WORLDS.Survival(), h = player(w, 151.9, 199, 1.5);
  let low = 0; // its window is at z = 199.5 to 200
  run(w, h, 3, { move: { x: 0, z: 1 }, jump: true }, () => { if (h.crouch) low++; });
  assert.ok(low > 3 && !h.crouch && h.z > 200.5, `${low} ticks low, now at ${h.z}`);
});

// A tunnel `rows` high along x under the grass of the open field, from a pit at x < 0 on
function tunnel(rows) {
  const w = field(), top = Math.round(groundSupportY(w.vctx, 0, 0) / V) - 1, floor = top - 4;
  for (let gx = -8; gx < 12; gx++) for (let gz = -1; gz < 2; gz++) for (let gy = floor; gy < (gx < 0 ? top + 6 : floor + rows); gy++) w.destroyed.add(vkey(gx, gy, gz));
  return { w, y: floor * V, z: 0.25 };
}
test('under earth: a jump ends there, and nobody stands up in a low tunnel', () => {
  const high = tunnel(4), h = player(high.w, 3.25, high.z, high.y);
  const up = highest(high.w, h);
  assert.ok(up > 0.15 && up < 0.21, `in a tunnel 2 m high ${up}`);
  const { w, y, z } = tunnel(2), p = player(w, 3.25, z, y, { crouch: true });
  run(w, p, 0.5); assert.equal(p.crouch, true);
  run(w, p, 3.5, { move: { x: -1, z: 0 } }); // C is not held any more
  assert.ok(p.x < -0.5 && !p.crouch, `out in the pit one stands by oneself: ${p.x}`);
});

test('whoever is inside something already is not held by it', () => {
  const { w, y, z } = tunnel(2), h = player(w, 3.25, z, y); // standing, the head in the earth
  assert.ok(highest(w, h) > 0.3);
});

// A hole of 1.5 m by 1 m (two rows) through a wall; x runs through it. `at`: the middle of the wall.
function hole() {
  const w = WORLDS.horde(), b = w.buildings[w.layout.fortress], v = b.vox;
  const gx = v.gx0 + v.nx - 1, gz = v.gz0 + 7;
  for (const dz of [-1, 0, 1]) for (const k of [1, 2]) w.destroyed.add(vkey(gx, v.baseVy + k, gz + dz));
  return { w, x: (gx + 0.5) * V, z: (gz + 0.5) * V, y: (v.baseVy + 1) * V, plain: (v.gz0 + 2.5) * V };
}
test('no standing up in a hole or right beside its lintel, further off one stands by oneself', () => {
  const { w, x, z, y } = hole();
  for (const [off, low] of [[0, true], [0.3, true], [0.5, true], [0.6, false]]) {
    const h = player(w, x + off, z, y, { crouch: true });
    w.handleInput(h, { move: { x: 0, z: 0 }, crouch: 0 });
    assert.equal(h.crouch, low, `${off} m from the middle of the wall`);
    w.humans.delete(h.id);
  }
});
test('beside a full wall one can stand up', () => {
  const { w, x, y, plain } = hole(), h = player(w, x + 0.3, plain, y, { crouch: true });
  w.handleInput(h, { move: { x: 0, z: 0 }, crouch: 0 });
  assert.equal(h.crouch, false);
});
test('let go in a hole: said once per release, and up without another key', () => {
  const { w, x, z, y } = hole(), h = player(w, x, z, y), said = () => w.events.filter((e) => e.kind === 'noHeadroom' && e.target === h.id).length;
  run(w, h, 0.3, { crouch: 1 }); assert.equal(said(), 0);
  run(w, h, 0.5); assert.equal(said(), 1); assert.equal(h.crouch, true);
  run(w, h, 0.3, { crouch: 1 }); run(w, h, 0.3); assert.equal(said(), 2);
  run(w, h, 1.5, { move: { x: 1, z: 0 } });
  assert.equal(h.crouch, false); assert.ok(h.x > x + 0.5); assert.equal(said(), 2);
  run(w, h, 0.3, { crouch: 1 }); run(w, h, 0.3); assert.equal(said(), 2, 'with room nothing is said');
});
test('out of a tunnel over its ramp, crouched and let go', () => {
  const w = field(), top = Math.round(groundSupportY(w.vctx, 0, 0) / V) - 1;
  // two rows high, three down at x > 4, a step up per cell towards x = 0
  for (let gx = 0; gx < 16; gx++) for (let gz = -1; gz < 2; gz++) { const down = Math.min(4, gx); for (let gy = top - down + 1; gy <= top - down + 2; gy++) w.destroyed.add(vkey(gx, gy, gz)); }
  for (const crouch of [1, 0]) {
    const h = player(w, 6.25, 0.25, (top - 3) * V, { crouch: true });
    run(w, h, 9, { move: { x: -1, z: 0 }, crouch });
    assert.ok(h.x < -0.5 && h.y > (top + 0.9) * V, `out: ${h.x}, ${h.y}`); assert.equal(h.crouch, !!crouch);
    w.humans.delete(h.id);
  }
});
