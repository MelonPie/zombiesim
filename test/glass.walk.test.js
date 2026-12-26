// Glass stops bodies (#33), and lets out who is in it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { houseWorld, front, allSlots, clearAll } from './glassHelpers.js';
import { makeHuman } from '../server/Survivor.js';
import { spawnZombie } from '../server/Zombie.js';
import { moveToward, tryMove } from '../server/combat.js';
import { findHumanPath } from '../server/path.js';
import { walkTo } from '../server/humanNav.js';
import { setSlot, BROKEN, CLEARED, PANE_GAP } from '../shared/glass.js';
import { V } from '../shared/voxel.js';
import { PLAYER } from '../shared/constants.js';

const Z = 20.25, DT = 1 / 15;
const player = (w, x, z) => { const h = makeHuman(w, { x, z, faction: true }); Object.assign(h, { controller: 'c', y: w.surfaceY(x, z), grounded: true }); return h; };
const push = (w, h, dx, dz, s = 1, more = {}) => { for (let i = 0; i < s * 15; i++) { Object.assign(h, { input: { x: dx, z: dz }, ...more }); w.applyControlledInput(h, DT); } };

test('nobody walks through an intact front', () => {
  const w = houseWorld(); front(w, 38, 40, 6, 3); // x 19..22
  for (let x = 19.35; x <= 21.65; x += 0.05) for (const side of [-1, 1]) {
    for (const [how, more] of Object.entries({ walk: {}, sprint: { sprint: true }, crouch: { crouch: true } })) { // the pane stops them, not its cell
      const h = player(w, x, Z + side * 1.2); push(w, h, 0, -side, how === 'crouch' ? 2 : 0.8, more);
      const off = (h.z - Z) * side;
      assert.ok(off >= PANE_GAP - 1e-6, `${how} ${x} ${side} ${h.z}`);
      if (how === 'crouch') assert.ok(off < 0.28, `${x} ${side}: ${off} away`);
      w.humans.delete(h.id);
    }
    for (const kind of ['zombie', 'human', 'animal']) {
      const e = { kind, x, z: Z + side * 1.2 };
      for (let i = 0; i < 20; i++) { moveToward(w, e, x, Z - side * 1.2, 2.5, DT); w.groundEntity(e); }
      assert.ok((e.z - Z) * side > 0.2, `${kind} ${x} ${side} ${e.z}`);
    }
  }
});

test('nor through a single row on the floor', () => {
  const w = houseWorld(); front(w, 38, 40, 6, 1);
  assert.ok(V < PLAYER.STEP);
  const h = player(w, 20.5, Z - 1.2); push(w, h, 0, 1);
  assert.ok(h.z < Z);
  const z = spawnZombie(w, null, 20.5, Z - 1.2);
  for (let i = 0; i < 20; i++) { moveToward(w, z, 20.5, Z + 1.2, 2.5, DT); w.groundEntity(z); }
  assert.ok(z.z < Z);
});

test('through a hole where a body fits, not where it does not', () => {
  for (const wide of [1, 2]) {
    const w = houseWorld();
    for (const s of front(w, 36, 40, 10, 4)) if (s.gx >= 40 && s.gx < 40 + wide) setSlot(w.vctx, s.gx, s.gy, s.gz, 'x', BROKEN);
    const x = 20 + (wide * V) / 2, z = spawnZombie(w, null, x, Z - 1.2);
    for (let i = 0; i < 20; i++) { moveToward(w, z, x, Z + 1.2, 2.5, DT); w.groundEntity(z); }
    assert.equal(z.z > Z + 0.5, wide === 2);
    if (wide === 2) { const h = player(w, x, Z - 1.2); push(w, h, 0, 1); assert.ok(h.z > Z + 0.5); }
  }
});

test('one broken column lets a player through', () => {
  for (const x of [20.05, 20.25, 20.45]) for (const sprint of [false, true]) {
    const w = houseWorld(); front(w, 36, 40, 10, 4);
    for (const s of allSlots(w.vctx)) if (s.gx === 40 && s.gz === 40) setSlot(w.vctx, s.gx, s.gy, s.gz, 'x', BROKEN);
    const h = player(w, x, Z - 1.2); push(w, h, 0, 1, 1, { sprint });
    assert.ok(h.z > Z + 0.5, `${x} ${sprint} ${h.z}`);
  }
});

test('who jumped into the cell of a pane walks out again', () => {
  for (const [dx, away] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) { // `away`: 1 from the pane, -1 at it
    const w = houseWorld(); front(w, 40, 40, 1, 1);
    const h = player(w, 20.25, Z - 0.58);
    Object.assign(h, { jump: true, grounded: true }); // up, pressed against it, then over it
    for (let i = 0; i < 30 && Math.abs(h.z - Z) > 0.1; i++) push(w, h, 0, 1, DT);
    push(w, h, 0, 0, 1);
    assert.ok(Math.abs(h.z - Z) < 0.25 && h.grounded, `${h.z}`);
    const own = Math.sign(h.z - Z);
    push(w, h, dx, away * own, 1);
    if (away < 0) assert.ok((h.z - Z) * own > 0, `through it: ${h.z}`);
    else assert.ok(Math.hypot(h.x - 20.25, h.z - Z) > 1, `${dx} ${away}`);
  }
  const w = houseWorld(); front(w, 38, 40, 6, 3);
  for (const [dx, dz] of [[0, 1], [0, -1]]) { // and one of the others
    const e = { kind: 'zombie', x: 20.25, z: Z, y: w.surfaceY(18, 18) };
    for (let i = 0; i < 20; i++) tryMove(w, e, e.x + dx * 0.1, e.z + dz * 0.1);
    assert.ok(Math.abs(e.z - Z) > 1);
  }
});

test('people go round a front of glass, and never break one to pass', () => {
  const w = houseWorld(); front(w, 34, 40, 13, 4); // 17..23.5
  const h = makeHuman(w, { x: 20.25, z: Z - 2, faction: true }); w.groundEntity(h);
  const r = findHumanPath(w, h, 20.25, Z + 2);
  assert.ok(r.done && r.path.some((p) => p.x < 17 || p.x > 23.5));
  for (let i = 0; i < 15 * 15 && Math.hypot(h.x - 20.25, h.z - Z - 2) > 0.5; i++) { w.time += DT; w.humanPathBudget = 1; walkTo(w, h, 20.25, Z + 2, 2.6, DT, 0.3); w.groundEntity(h); }
  assert.ok(Math.hypot(h.x - 20.25, h.z - Z - 2) < 0.6, `${h.x} ${h.z}`);
  assert.ok(allSlots(w.vctx).every((s) => s.state !== BROKEN));
});

test('a window of the house stays as closed for bodies as before', () => {
  for (const state of [BROKEN, CLEARED]) {
    const w = houseWorld(), v = w.buildings['g-b0'].vox, x = (v.gx0 + 4) * V, z0 = v.gz0 * V;
    if (state === CLEARED) clearAll(w.vctx); else for (const s of allSlots(w.vctx)) setSlot(w.vctx, s.gx, s.gy, s.gz, s.axis, BROKEN);
    const z = spawnZombie(w, null, x, z0 - 1);
    for (let i = 0; i < 30; i++) { moveToward(w, z, x, z0 + 2, 2.5, DT); w.groundEntity(z); }
    assert.ok(z.z < z0);
    const h = player(w, x, z0 - 1); push(w, h, 0, 1);
    assert.ok(h.z < z0);
  }
});
