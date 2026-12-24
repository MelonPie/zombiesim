// Glass breaks (#33): shots pass, hands stop at it, nothing hangs in the air.
import test from 'node:test';
import assert from 'node:assert/strict';
import { houseWorld, allSlots, stateOf, front } from './glassHelpers.js';
import { makeHuman } from '../server/Survivor.js';
import { spawnZombie, tickZombie } from '../server/Zombie.js';
import { setSlot, slotAt, INTACT, BROKEN, CLEARED } from '../shared/glass.js';
import { V, vkey, solidVoxel } from '../shared/voxel.js';
import { WEAPONS, EXPLOSION, PLAYER, ZOMBIE } from '../shared/constants.js';

const FULL = ZOMBIE.MAX_HEALTH;
const Z = 40 * V + V / 2; // the plane of the fronts here: 20.25
const player = (w, x, z, item, yaw = 0) => {
  const h = makeHuman(w, { name: 'P', x, z, faction: true });
  Object.assign(h, { controller: 'c', username: 'P', y: w.surfaceY(x, z), yaw, grounded: true });
  if (item) { h.belt[0] = { id: item, qty: 1 }; h.equipped = 0; if (WEAPONS[item]?.mag) h.mags[item] = WEAPONS[item].mag; }
  return h;
};
const zombie = (w, x, z) => { const m = spawnZombie(w, null, x, z); w.groundEntity(m); return m; };
const at = (h, up = PLAYER.EYE_HEIGHT) => ({ x: h.x, y: h.y + up, z: h.z });
const fly = (w, s = 1.5) => { for (let i = 0; i < s * 15; i++) w.tickProjectiles(1 / 15); };
const broken = (w) => allSlots(w.vctx).filter((s) => s.state === BROKEN);

test('a bullet breaks the pane on its line, only that, and hits the zombie behind as hard as without glass', () => {
  const hp = [true, false].map((glass) => {
    const w = houseWorld(), z = zombie(w, 20.75, 24), h = player(w, 20.75, 17);
    if (glass) front(w, 38, 40, 6, 5);
    w.spawnProjectile(h, WEAPONS.pistol, at(h, 1.3), { x: 0, y: 0, z: 1 });
    fly(w);
    if (glass) {
      const b = broken(w);
      assert.equal(b.length, 1);
      assert.equal(b[0].gx, 41);
      assert.equal(w.events.filter((e) => e.kind === 'glassBreak').length, 1);
    }
    return z.hp;
  });
  assert.ok(hp[0] < FULL);
  assert.equal(hp[0], hp[1]);
});

test('a pane right in front of the victim breaks as well', () => {
  const w = houseWorld(), z = zombie(w, 20.75, Z + 0.3), h = player(w, 20.75, 17);
  front(w, 38, 40, 6, 5);
  w.spawnProjectile(h, WEAPONS.pistol, at(h, 1.3), { x: 0, y: 0, z: 1 });
  fly(w);
  assert.ok(z.hp < FULL); assert.equal(broken(w).length, 1);
});

test('arrow, rocket and grenade fly on; the rocket goes off at the wall behind, not at the pane', () => {
  for (const id of ['crossbow', 'rpg', 'grenade']) {
    const w = houseWorld(), v = w.buildings['g-b0'].vox, x = (v.gx0 + 1.5) * V, z0 = v.gz0 * V, h = player(w, x, z0 - 14);
    front(w, v.gx0 - 1, v.gz0 - 14, 5, 5); // 7 m before the wall
    w.spawnProjectile(h, WEAPONS[id], at(h, 1.6), { x: 0, y: 0.05, z: 1 });
    let boom = null, past = false;
    for (let i = 0; i < 60; i++) { w.tickProjectiles(1 / 15); boom ??= w.events.find((e) => e.kind === 'explosion'); for (const p of w.projectiles.values()) if (p.z > z0 - 6.4) past = true; }
    assert.ok(broken(w).some((s) => s.gz === v.gz0 - 14), id);
    if (id === 'rpg') assert.ok(boom && boom.z > z0 - 0.5, `${boom?.z} ${z0}`); else assert.ok(past, id);
  }
});

test('the pane between eye and muzzle breaks too', () => {
  const w = houseWorld(), h = player(w, 20.75, Z - 0.3, 'pistol');
  front(w, 38, 40, 6, 5);
  w.handleAttack(h, { origin: { x: h.x, y: h.y + 1.6, z: Z + 0.25 }, dir: { x: 0, y: 0, z: 1 } });
  fly(w);
  assert.equal(broken(w).length, 1);
});

test('a tower breaks what is on its line when it fires', () => {
  const w = houseWorld(), z = zombie(w, 20.75, 23);
  front(w, 38, 40, 6, 6);
  w.structures.set('t', { id: 't', type: 'tower', x: 20.75, z: 17, rot: 0, hp: 100 });
  w.tickStructures(0.1);
  assert.ok(z.hp < FULL); assert.equal(broken(w).length, 1);
});

test('a survivor shoots out of a glazed window as it does without glass', () => {
  const seen = [true, false].map((glass) => {
    const w = houseWorld({ glass }), v = w.buildings['g-b0'].vox, x = (v.gx0 + 4) * V, z0 = v.gz0 * V;
    const h = makeHuman(w, { name: 'S', x, z: z0 + 1, faction: true, belt: [{ id: 'pistol', qty: 1 }, { id: 'bullet', qty: 60 }] });
    h.order = { type: 'post', x, z: z0 + 1 };
    const z = zombie(w, x, z0 - 8);
    const real = Math.random; Math.random = () => 0.5;
    let first = null;
    try { for (let i = 0; i < 150; i++) { z.x = x; z.z = z0 - 8; w.tick(1 / 15); if (z.hp < FULL && first === null) first = i; } } finally { Math.random = real; }
    return first;
  });
  assert.ok(seen[0] !== null);
  assert.equal(seen[0], seen[1]);
});

test("a bite, a blow and a survivor's swing stop at glass, the second one lands", async () => {
  { // the bite
    const w = houseWorld(), z = zombie(w, 20.75, Z - 0.5), h = player(w, 20.75, Z + 0.5);
    front(w, 38, 40, 6, 5);
    tickZombie(w, z, 0.01, [h]);
    assert.equal(h.hp, h.maxHp); assert.equal(broken(w).length, 1); assert.ok(z.attackCd > 0.5);
    tickZombie(w, z, z.attackCd + 0.01, [h]);
    assert.ok(h.hp < h.maxHp);
  }
  { // the blow
    const w = houseWorld(), h = player(w, 20.75, Z - 0.5, 'bat'), z = zombie(w, 20.75, Z + 0.5);
    front(w, 38, 40, 6, 5);
    const blow = () => w.handleAttack(h, { origin: at(h), dir: { x: 0, y: -0.2, z: 1 } });
    blow();
    assert.equal(z.hp, FULL); assert.equal(broken(w).length, 1); assert.ok(h.attackCd > 0);
    h.attackCd = 0; blow();
    assert.ok(z.hp < FULL);
  }
  { // somebody of the crew
    const w = houseWorld(), z = zombie(w, 20.75, Z + 0.5);
    const h = makeHuman(w, { name: 'S', x: 20.75, z: Z - 0.5, faction: true, belt: [{ id: 'bat', qty: 1 }] });
    w.groundEntity(h);
    front(w, 38, 40, 6, 5);
    const { tickHuman } = await import('../server/survivorAI.js');
    let first = null;
    for (let i = 0; i < 60 && z.hp >= FULL; i++) { w.time += 1 / 15; z.x = 20.75; z.z = Z + 0.5; tickHuman(w, h, 1 / 15); if (!first && broken(w).length) { first = { hp: z.hp, cd: h.attackCd }; } }
    assert.equal(first.hp, FULL); assert.ok(first.cd > 0); assert.ok(z.hp < FULL);
  }
});

test('a blow at glass with nobody there breaks it, the next clears the frame, the third chips the wall behind', () => {
  for (const id of [null, 'bat', 'pickaxe']) {
    const w = houseWorld(), v = w.buildings['g-b0'].vox, x = (v.gx0 + 1.5) * V, z = v.gz0 * V;
    front(w, v.gx0 - 1, v.gz0 - 1, 5, 5);
    const h = player(w, x, z - 1, id), aimed = () => { h.attackCd = 0; w.handleAttack(h, { origin: at(h), dir: { x: 0, y: -0.1, z: 1 } }); return h.lastAction.result; };
    const cell = allSlots(w.vctx).find((s) => s.gz === v.gz0 - 1 && s.gx === v.gx0 + 1 && s.gy === Math.floor((h.y + 1.6) / V));
    aimed(); assert.equal(stateOf(w, cell), BROKEN, `${id}`);
    assert.equal(w.voxHealth.size, 0);
    aimed(); assert.equal(stateOf(w, cell), CLEARED, `${id}`);
    assert.equal(w.voxHealth.size, 0);
    aimed(); assert.equal(w.voxHealth.size, 1, `${id}`);
  }
  const w = houseWorld(), z = zombie(w, 20.75, Z + 0.5), h = player(w, 20.75, Z - 0.5, 'bat');
  for (const s of front(w, 38, 40, 6, 5)) setSlot(w.vctx, s.gx, s.gy, s.gz, 'x', BROKEN);
  w.handleAttack(h, { origin: at(h), dir: { x: 0, y: 0, z: 1 } });
  assert.ok(z.hp < FULL); assert.equal(broken(w).length, 30, 'the frame stays');
});

test('a blast breaks panes within EXPLOSION.RADIUS and none beyond', () => {
  const w = houseWorld(), y = w.surfaceY(60, 60), all = front(w, 100, 120, 40, 3), far = (s) => Math.hypot((s.gx + 0.5) * V - 60, (s.gy + 0.5) * V - y - 1, (s.gz + 0.5) * V - 58);
  w.explode(60, y + 1, 58);
  for (const s of all) assert.equal(stateOf(w, s) === INTACT, far(s) > EXPLOSION.RADIUS, `${far(s)}`);
  assert.equal(w.events.filter((e) => e.kind === 'glassBreak').length, 1);
  assert.ok(w.events.find((e) => e.kind === 'glassBreak').at.length <= 12);
});

test('no pane hangs in the air', () => {
  const w = houseWorld(), v = w.buildings['g-b0'].vox;
  const win = allSlots(w.vctx).filter((s) => s.gz === v.gz0 && s.gx < v.gx0 + 6);
  assert.equal(win.length, 6);
  for (let gx = v.gx0; gx < v.gx0 + 7; gx++) for (let gy = v.baseVy; gy < v.baseVy + v.ny; gy++) {
    if (solidVoxel(w.vctx, gx, gy, v.gz0)) w.damageVoxel(gx, gy, v.gz0, Infinity);
  }
  assert.ok(win.every((s) => !slotAt(w.vctx, s.gx, s.gy, s.gz)));
  assert.equal(w.events.filter((e) => e.kind === 'glassBreak').reduce((n, e) => n + e.n, 0), 6, 'whole ones shatter');
  const [low, high] = front(w, 40, 40, 1, 2);
  w.damageVoxel(low.gx, low.gy - 1, low.gz, Infinity);
  assert.ok(!slotAt(w.vctx, low.gx, low.gy, 40) && !slotAt(w.vctx, high.gx, high.gy, 40));
});

test('no torch hangs on glass or through it', () => {
  const w = houseWorld(), v = w.buildings['g-b0'].vox, h = player(w, (v.gx0 + 1.5) * V, v.gz0 * V - 1.2, 'torch');
  assert.ok(w._torchSpot(h));
  front(w, v.gx0 - 1, v.gz0 - 1, 5, 5);
  assert.equal(w._torchSpot(h), null);
  w.handlePlaceTorch(h);
  assert.equal([...w.structures.values()].filter((s) => s.type === 'torch').length, 0);
});

test('a pane that breaks calls nobody', () => {
  const w = houseWorld(), z = zombie(w, 24, 24), h = player(w, 20.75, Z - 0.6);
  h.spectator = true; z.wanderTimer = 99;
  front(w, 38, 40, 6, 5);
  w.handleAttack(h, { origin: at(h), dir: { x: 0, y: 0, z: 1 } });
  assert.equal(broken(w).length, 1);
  for (let i = 0; i < 15; i++) w.tick(1 / 15);
  assert.equal(z.state, 'idle'); assert.ok(!z.alarm);
});
