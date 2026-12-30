// Water slows everybody down, players swim and dive (#36): server/swim.js, shared/lakes.js (waterTop).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { generateWorld } from '../shared/survival.js';
import { generateSurvivorWorld, generateVillageWorld } from '../shared/worldgen.js';
import { V, vkey, groundSupportY } from '../shared/voxel.js';
import { waterTop } from '../shared/lakes.js';
import { PLAYER, WATER, ZOMBIE, BREATH } from '../shared/constants.js';
import { World } from '../server/World.js';
import { makeHuman } from '../server/Survivor.js';
import { spawnZombie, tickZombie } from '../server/Zombie.js';
import { moveToward } from '../server/combat.js';
import { tickBreath } from '../server/breath.js';
import { leaveBody } from '../server/Player.js';

register(`data:text/javascript,${encodeURIComponent(`export const resolve = (s, c, next) => next(s.startsWith('@shared/') ? '${new URL('../shared/', import.meta.url).href}' + s.slice(8) : s, c);`)}`);
const on = {}; globalThis.window = globalThis.document = { addEventListener: (k, f) => { (on[k] ||= []).push(f); } };
const { FpsControls } = await import('../client/controls/fpsControls.js');
const key = (kind, code) => { for (const f of on[kind]) f({ code }); };

const DT = 1 / 15, quiet = { wanderers: false, migration: false, populate: false };
const field = () => new World(7, { ...quiet, water: false, layout: generateSurvivorWorld(7) });
const near = (a, b, by, what) => assert.ok(Math.abs(a - b) <= by, `${what || ''} ${a} is not ${b} (+-${by})`);

// A pit in the open field, `rows` deep, with `wet` rows of still water. 10 x 6 m, its middle at 0, 0.
function pool(rows, wet = rows, hx = 10, hz = 6) {
  const w = field(), top = Math.round(groundSupportY(w.vctx, 0, 0) / V) - 1; // the row of the grass
  for (let gx = -hx; gx < hx; gx++) for (let gz = -hz; gz < hz; gz++) {
    const high = Math.round(groundSupportY(w.vctx, (gx + 0.5) * V, (gz + 0.5) * V) / V) - 1;
    for (let gy = Math.max(top, high); gy > top - rows; gy--) w.destroyed.add(vkey(gx, gy, gz));
    for (let i = 0; i < wet; i++) w.water.set(vkey(gx, top - rows + 1 + i, gz), WATER.MAX);
  }
  return { w, bed: groundSupportY(w.vctx, 0, 0), surface: (top - rows + 1 + wet) * V, rim: (top + 1) * V };
}
function player(w, x, z, y, more = {}) {
  const h = makeHuman(w, { x, z, faction: true });
  return Object.assign(h, { controller: 'c', y, grounded: true, yaw: 0, input: null }, more);
}
// as the browser sends it, once a tick
const run = (w, h, s, msg = {}) => { for (let i = 0; i < s / DT; i++) { w.handleInput(h, { move: { x: 0, z: 0 }, ...msg, jump: msg.jump && i === 0 }); w.applyControlledInput(h, DT); } };
const eye = (h) => h.y + (h.crouch ? PLAYER.CROUCH_EYE_HEIGHT : PLAYER.EYE_HEIGHT);
const speedOf = (w, h, msg = {}) => { const x = h.x; run(w, h, 1, { move: { x: 1, z: 0 }, ...msg }); return h.x - x; };

test('the top of the water over a place, and none where there is none', () => {
  const water = new Map([[vkey(0, 0, 0), 8], [vkey(0, 1, 0), 6], [vkey(4, 0, 0), 2]]);
  assert.equal(waterTop(water, 0.2, 0.05, 0.2), 0.875);
  assert.equal(waterTop(water, 0.2, 0.7, 0.2), 0.875);
  assert.equal(waterTop(water, 0.2, 0.95, 0.2), null); // in the cell, above the water
  assert.equal(waterTop(water, 1.2, 0.05, 0.2), null);
  assert.equal(waterTop(water, 2.2, 0.05, 0.2), 0.125);
});

test('players walk and sprint at three speeds', () => {
  for (const [wet, factor] of [[0, 1], [1, 0.75], [2, 0.5], [4, 0.5]]) {
    const { w, bed } = pool(4, wet);
    near(speedOf(w, player(w, -3, 0, bed)), PLAYER.WALK_SPEED * factor, 0.12, `walking, ${wet} rows`);
    near(speedOf(w, player(w, -3, 0, bed), { sprint: true }), PLAYER.MOVE_SPEED * factor, 0.12, `sprinting, ${wet} rows`);
  }
});
test('crouching is not slowed down twice', () => {
  for (const wet of [1, 2, 4]) { const { w, bed } = pool(4, wet); near(speedOf(w, player(w, -3, 0, bed), { crouch: 1 }), 1.27, 0.1, `${wet} rows`); }
  const { w, bed } = pool(6, 6);
  near(speedOf(w, player(w, -4, 0, bed + 0.5), { crouch: 1, sprint: true }), PLAYER.MOVE_SPEED / 2, 0.12, 'diving fast');
});
test('zombies and survivors wade as much slower', () => {
  for (const [wet, factor] of [[0, 1], [1, 0.75], [2, 0.5], [4, 0.5]]) for (const kind of ['zombie', 'human']) {
    const { w, bed } = pool(4, wet), e = kind === 'zombie' ? spawnZombie(w, null, -3, 0) : makeHuman(w, { x: -3, z: 0 });
    e.y = bed;
    for (let i = 0; i < 15; i++) moveToward(w, e, 4, 0, ZOMBIE.CHASE_SPEED, DT);
    near(e.x + 3, ZOMBIE.CHASE_SPEED * factor, 0.05, `${kind}, ${wet} rows`);
  }
});
test('water that has run out slows nobody', () => {
  const { w, bed } = pool(4, 4); w.water.clear();
  near(speedOf(w, player(w, -3, 0, bed)), PLAYER.WALK_SPEED, 0.12);
});

test('whoever cannot stand floats, eyes just above the surface, and lies still', () => {
  const { w, bed, surface } = pool(6, 5), h = player(w, 0, 0, surface - 1);
  run(w, h, 4);
  near(eye(h), surface + 0.1, 0.05); assert.ok(h.y > bed + 0.5);
  let low = 9, high = -9; for (let i = 0; i < 45; i++) { run(w, h, DT); low = Math.min(low, h.y); high = Math.max(high, h.y); }
  assert.ok(high - low < 0.02, `calm, not ${high - low}`);
});
test('crouch goes down to the bottom, letting go stays there, jump comes up again', () => {
  const { w, bed, surface } = pool(6, 6), h = player(w, 0, 0, surface - 1.6);
  run(w, h, 1); run(w, h, 0.7, { crouch: 1 });
  const half = eye(h); assert.ok(half < surface - 0.4 && half > bed + 1.2, `on the way down: ${half - bed}`);
  run(w, h, 3); near(eye(h), half, 0.35, 'stays');
  const still = eye(h); run(w, h, 2); near(eye(h), still, 0.01, 'and does not move');
  run(w, h, 4, { crouch: 1 }); near(h.y, bed, 0.01); near(eye(h), bed + PLAYER.CROUCH_EYE_HEIGHT, 0.01, 'at the bottom');
  run(w, h, 2); near(eye(h), bed + PLAYER.CROUCH_EYE_HEIGHT, 0.01, 'stays at the bottom');
  run(w, h, 5, { up: 1 }); near(eye(h), surface + 0.1, 0.05, 'up again');
  run(w, h, 2); near(eye(h), surface + 0.1, 0.05, 'stays up');
});
test('a fall into deep water is braked, and one comes up by oneself', () => {
  const { w, bed, surface } = pool(8, 8), h = player(w, 0, 0, surface + 5, { grounded: false });
  let low = Infinity, last = 0, jolt = 0;
  for (let i = 0; i < 45; i++) { const y = h.y; run(w, h, DT); const v = (h.y - y) / DT; jolt = Math.max(jolt, v - last); last = v; low = Math.min(low, h.y); }
  assert.ok(low > bed + 0.3, 'not down to the bottom'); assert.ok(jolt < 6, `no hard stop: ${jolt}`);
  run(w, h, 4); near(eye(h), surface + 0.1, 0.05);
});
test('nobody comes up through a ceiling', () => {
  const { w, bed } = pool(6, 6), h = player(w, 0, 0, bed);
  for (let gx = -4; gx < 4; gx++) for (let gz = -4; gz < 4; gz++) for (const k of [4, 5]) { const key = vkey(gx, Math.round(bed / V) + k, gz); w.water.delete(key); w.destroyed.delete(key); }
  run(w, h, 3, { up: 1 });
  assert.ok(h.y + PLAYER.HEIGHT <= bed + 4 * V + 0.01, `${h.y - bed}`);
});

test('a jump at the bank gets one out of a pit with water, in the open it does nothing', () => {
  for (const rows of [3, 4, 5, 6, 8]) for (const dry of [0, 1]) for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const { w, bed, rim, surface } = pool(rows, rows - dry), h = player(w, 0, 0, bed), move = { x: dx, z: dz }, at = `${rows} rows, ${dry} dry, to ${dx},${dz}`;
    run(w, h, 3, { up: 1 }); run(w, h, 6, { move });
    assert.ok(h.y < rim - 0.6, `${at}: still in it`);
    for (let i = 0; i < 3 && h.y < rim - 0.3; i++) run(w, h, 1.2, { move, jump: true });
    assert.ok(h.y > rim - 0.3 && !waterTop(w.water, h.x, h.y + 0.05, h.z), `${at}: out, at ${h.x.toFixed(2)},${h.z.toFixed(2)}, ${(h.y - surface).toFixed(2)} over the water`);
  }
  const { w, surface } = pool(6, 6), h = player(w, 0, 0, surface - 1.6); let high = -Infinity;
  for (let i = 0; i < 30; i++) { run(w, h, DT, { jump: true, up: 1 }); high = Math.max(high, eye(h)); }
  assert.ok(high < surface + 0.3, `no leaping about: ${high - surface}`);
});

test('in and out over the shore of every pond and lake', () => {
  for (const [mode, make] of [['survival', generateWorld], ['longsim', generateVillageWorld]]) {
    const w = new World(3, { layout: make(3), ...quiet });
    w.layout.waters.concat(w.layout.terrain.land?.lakes || []).forEach((l, i) => {
      let swam = false;
      for (let k = 0; k < 8; k++) {
        const a = (k * Math.PI) / 4, h = player(w, l.x, l.z, groundSupportY(w.vctx, l.x, l.z)), move = { x: Math.cos(a), z: Math.sin(a) };
        run(w, h, 3, { up: 1 }); swam ||= !!h.swim;
        for (let t = 0; t < 90 && (waterTop(w.water, h.x, h.y + 0.05, h.z) !== null || t < 2); t++) run(w, h, 1, { move, sprint: true, jump: t % 4 === 3 });
        assert.equal(waterTop(w.water, h.x, h.y + 0.05, h.z), null, `${mode} ${i} ${k}: out of it, at ${h.x},${h.z}`);
        w.humans.delete(h.id);
      }
      const deep = waterTop(w.water, l.x, groundSupportY(w.vctx, l.x, l.z) + 0.05, l.z) - groundSupportY(w.vctx, l.x, l.z);
      assert.equal(swam, deep > 1.6, `${mode} ${i}: ${deep} m deep`);
    });
  }
});

for (const rows of [5, 6]) test(`a zombie on the bottom gets hold of a swimmer, ${rows} rows`, () => {
  const { w, bed, surface } = pool(rows, rows), h = player(w, 3, 0, surface - 1.6), z = spawnZombie(w, null, -3, 0);
  z.y = bed; const hp = h.hp;
  for (let i = 0; i < 15 * 8 && h.hp === hp; i++) { w.pathBudget = 3; run(w, h, DT); tickZombie(w, z, DT, [h]); w.groundEntity(z); }
  assert.ok(h.hp < hp); near(z.y, groundSupportY(w.vctx, z.x, z.z), 0.01, 'walks on the bottom'); assert.ok(h.y > z.y + 0.5);
});

test('deep water is a refuge from the dead, the bottom is not', () => {
  for (const [msg, bitten] of [[{}, false], [{ crouch: true }, true]]) {
    const { w, bed, surface } = pool(10, 10), h = player(w, 3, 0, surface - 1.6), z = spawnZombie(w, null, -3, 0);
    z.y = bed; const hp = h.hp;
    for (let i = 0; i < 15 * 12; i++) { w.pathBudget = 3; run(w, h, DT, msg); tickZombie(w, z, DT, [h]); w.groundEntity(z); }
    assert.equal(h.hp < hp, bitten, bitten ? 'diving' : 'afloat'); assert.ok(Math.hypot(z.x - h.x, z.z - h.z) < 1.5, 'it stands below');
  }
});

test('the browser is told who swims, and nobody seems to fall', () => {
  const { w, surface } = pool(6, 6), h = player(w, 0, 0, surface - 1.6);
  run(w, h, 1); assert.equal(w.netState().players.find((p) => p.id === h.id).swim, 1); assert.equal(h.grounded, true);
  h.x = 20; h.y = groundSupportY(w.vctx, 20, 0); run(w, h, 0.5);
  assert.equal(w.netState().players.find((p) => p.id === h.id).swim, undefined);
});

test('in the browser the eyes of a swimmer follow the server, not the key', () => {
  const fps = new FpsControls({ addEventListener() {} }, { position: { set(x, y) { this.y = y; } }, lookAt() {} });
  const eyes = () => { for (let i = 0; i < 60; i++) fps.updateCamera({ x: 0, y: 0, z: 0 }); return fps.camera.position.y; };
  key('keydown', 'KeyC'); fps.stance({ swim: 1 }); assert.equal(fps.low, true); near(eyes(), PLAYER.EYE_HEIGHT, 0.01, 'going down the body moves, not the eyes in it');
  key('keyup', 'KeyC'); fps.stance({ swim: 1, crouch: 1 }); assert.equal(fps.low, false); near(eyes(), PLAYER.CROUCH_EYE_HEIGHT, 0.01, 'flat on the bottom');
  key('keydown', 'Space'); assert.equal(fps.up, true); key('keyup', 'Space'); assert.equal(fps.up, false);
});

test('whoever takes hold of a ladder in the water swims no more', () => {
  const { w, bed, surface } = pool(6, 6), h = player(w, 0, 0, surface - 1.6);
  run(w, h, 1); assert.equal(h.swim, true);
  w.structures.set('l1', { id: 'l1', type: 'ladder', x: 0, z: 0.3, y: bed, rot: 0, h: 4, hp: 100, maxHp: 100 });
  run(w, h, DT); assert.equal(h.swim, false);
});

// Breath (#61). `breathe` runs both, the movement and the air.
const breathe = (w, h, s, msg = {}, each = null) => { for (let i = 0; i < Math.round(s / DT); i++) { run(w, h, DT, msg); tickBreath(w, DT); if (each?.() === false) return i * DT; } return s; };
const swimmer = (more = {}) => { const { w, surface } = pool(5); return { w, h: player(w, 0, 0, surface - WATER.FLOAT, more) }; };
const DIVE = { crouch: 1 };

test('air: 30 s under water, then about 10 s to drown', () => {
  const { w, h } = swimmer();
  breathe(w, h, 29, DIVE);
  assert.equal(h.hp, h.maxHp); assert.ok(h.air > 0 && h.air < 3, `${h.air}`);
  const t = breathe(w, h, 20, DIVE, () => h.hp > 0);
  near(t, 12, 1.5, 'dead after'); assert.equal(h.diedOf, 'drown');
});
test('air: none is lost afloat, and it is back 3 s after coming up', () => {
  const { w, h } = swimmer();
  breathe(w, h, 40); assert.equal(h.air ?? BREATH.AIR, BREATH.AIR);
  breathe(w, h, 20, DIVE); breathe(w, h, 6, { up: 1 });
  assert.equal(h.air, BREATH.AIR);
});
test('air: coming up at half health ends it, and nothing heals before that', () => {
  const { w, h } = swimmer();
  breathe(w, h, 60, DIVE, () => h.hp > h.maxHp / 2);
  assert.equal(h.lastDamage, w.time);
  breathe(w, h, 3, { up: 1 }); const hp = h.hp;
  assert.ok(hp > 0); breathe(w, h, 5); assert.equal(h.hp, hp);
});
test('air: ducking in water one can stand in counts, standing does not', () => {
  const { w, bed } = pool(3), h = player(w, 0, 0, bed);
  breathe(w, h, 5); assert.equal(h.air ?? BREATH.AIR, BREATH.AIR);
  breathe(w, h, 5, DIVE); near(h.air, 25, 0.5, 'air');
});
test('air: god mode, crew, watchers and a body left behind lose nothing', () => {
  const god = swimmer({ god: true }), crew = swimmer({ controller: null }), watcher = swimmer({ spectator: true }), left = swimmer();
  for (const { w, h } of [god, crew, watcher]) { h.y -= 0.8; for (let i = 0; i < 60 / DT; i++) tickBreath(w, DT); assert.equal(h.hp, h.maxHp); assert.equal(h.air ?? BREATH.AIR, BREATH.AIR); }
  breathe(left.w, left.h, 20, DIVE); leaveBody(left.h);
  assert.equal(left.h.air, undefined);
  for (let i = 0; i < 60 / DT; i++) tickBreath(left.w, DT);
  assert.equal(left.h.hp, left.h.maxHp);
});
test('air: the state carries it only while it is not full, and World.tick counts it', () => {
  const { w, h } = swimmer(), mine = () => w.netState().players.find((p) => p.id === h.id);
  assert.equal(mine().lungs, undefined);
  for (let i = 0; i < 5 / DT; i++) { w.handleInput(h, { move: { x: 0, z: 0 }, crouch: 1 }); w.tick(DT); }
  assert.ok(mine().lungs > 24 && mine().lungs < 30, `${mine().lungs}`);
});
