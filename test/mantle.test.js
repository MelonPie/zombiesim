// Space in front of something climbs it (#47): server/mantle.js finds the edge, asks for room and moves the body.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../server/World.js';
import { makeHuman, addToBelt } from '../server/Survivor.js';
import { spawnZombie } from '../server/Zombie.js';
import { bodyOpenAt } from '../server/combat.js';
import { findEdge, startMantle, mantleTime } from '../server/mantle.js';
import { shut } from '../server/headroom.js';
import { houseWorld, clearAll, allSlots } from './glassHelpers.js';
import { generateHordeWorld, generateStoryWorld, generateSurvivorWorld } from '../shared/worldgen.js';
import { STORIES } from '../shared/stories/index.js';
import { SIZES, STORY_SIZES, solidHit, boxTop } from '../shared/solids.js';
import { CAR } from '../shared/cars.js';
import { glassSolid } from '../shared/glass.js';
import { getItem } from '../shared/items.js';
import { PLAYER, MANTLE } from '../shared/constants.js';
import { V, vkey, groundSupportY, buildingMaterialAt } from '../shared/voxel.js';

const DRY = { wanderers: false, migration: false, water: false, populate: false }, DT = 1 / 15;
const field = () => new World(7, { ...DRY, layout: generateSurvivorWorld(7) });
const player = (w, x, z, more = {}) => { const h = Object.assign(makeHuman(w, { x, z, faction: true }), { controller: 'c', hp: 100, y: groundSupportY(w.vctx, x, z), vy: 0, grounded: true, stamina: 100, yaw: 0 }, more); w.humans.set(h.id, h); return h; };
const put = (w, type, size, more = {}) => w.solids.add({ id: `box-${type}`, kind: 'container', type, x: 0.1, y: groundSupportY(w.vctx, 0, 0), z: 0.1, rot: 0, hw: size[0] / 2, hd: size[1] / 2, h: size[2], ground: true, ...more });
const facing = (h, x, z) => { h.yaw = Math.atan2(x - h.x, z - h.z); return h; };
// Is the body in anything at all? (its middle, as everywhere)
function inside(w, h) {
  const y = h.y, head = y + (h.crouch ? PLAYER.CROUCH_HEIGHT : PLAYER.HEIGHT);
  if (shut(w, h.x, h.z, y + 0.06, head - 0.01)) return 'a block or structure';
  if (glassSolid(w.vctx, h.x, h.z, y + 0.06, head - 0.01)) return 'glass';
  const b = w.solids.within(h.x, h.z, y + 0.06, head);
  return b && boxTop(b, h.x, h.z) > y + 0.06 ? b.id : null;
}
// Space, and on until it is over. How many ticks it climbed.
function climb(w, h, each) {
  h.jump = true;
  let n = 0;
  for (let i = 0; i < 40; i++) {
    w.applyControlledInput(h, DT);
    const bad = inside(w, h);
    assert.ok(!bad, `in ${bad} at tick ${i}, ${JSON.stringify(h.mantle)} ${h.x.toFixed(2)}, ${h.y.toFixed(2)}, ${h.z.toFixed(2)}`);
    if (!h.mantle) break;
    n++; each?.(i);
  }
  return n;
}
// 0.35 m in front of the face of a box, seen from its middle in direction a; half a metre at most the way one looks
function before(b, a) {
  let out = 0;
  for (let d = 0; d < 4; d += 0.01) { const x = b.x + Math.sin(a) * d, z = b.z + Math.cos(a) * d; if (solidHit(b, x, z)) out = d; if (!solidHit(b, x, z, 0.35) || d > out + 0.5) return [x, z]; }
}

test('Space climbs onto every low container from all sides, never onto a tall one', () => {
  const w = field();
  for (const [type, size] of Object.entries(SIZES)) {
    let up = 0, n = 0;
    for (const rot of [0, Math.PI / 6, 1, 2]) for (const crouch of [false, true]) for (let k = 0; k < 8; k++) {
      const b = put(w, type, size, { rot }), h = facing(player(w, ...before(b, (k * Math.PI) / 4), { crouch }), b.x, b.z);
      n++;
      const ticks = climb(w, h);
      if (size[2] < MANTLE.MIN || size[2] > MANTLE.BOX) assert.equal(ticks, 0, type);
      else if (ticks) { assert.ok(h.grounded && Math.abs(h.y - b.y - b.h) < 0.02 && solidHit(b, h.x, h.z), `${type}: at ${h.y - b.y}`); up++; }
      if (!ticks) assert.ok(h.y > b.y + 0.1 || h.grounded, 'it jumps');
      w.humans.clear();
    }
    if (size[2] >= MANTLE.MIN && size[2] <= MANTLE.BOX) assert.ok(up >= 60, `${type}: ${up} of ${n}`);
    w.solids.remove(`box-${type}`);
  }
});

test('the low furniture of the story is climbed, the tall one not', () => {
  const w = field();
  for (const [look, size] of Object.entries(STORY_SIZES)) {
    const b = put(w, look, size, { kind: 'story' }); let up = 0;
    for (let k = 0; k < 8; k++) { const h = facing(player(w, ...before(b, (k * Math.PI) / 4)), b.x, b.z); if (climb(w, h)) up++; w.humans.clear(); }
    if (size[2] > MANTLE.BOX) assert.equal(up, 0, look);
    else if (Math.min(size[0], size[1]) >= 0.45) assert.equal(up, 8, look);
    w.solids.remove(b.id);
  }
});

test('cars are climbed from nearly everywhere', () => {
  for (const layout of [undefined, generateHordeWorld(7), generateStoryWorld(STORIES[0].seed)]) {
    const w = new World(7, { ...DRY, ...(layout ? { layout } : {}) }); let n = 0, up = 0;
    for (const c of w.cars) for (const [along, across, a, b] of [[-1.6, 1], [0, 1], [1.6, 1], [-1.6, -1], [0, -1], [1.6, -1], [1, 0], [-1, 0]].map(([l, s]) => (s ? [l, s * (CAR.W / 2 + 0.35), l, 0] : [l * (CAR.L / 2 + 0.35), 0, 0, 0]))) {
      const at = (l, s) => [c.x + Math.sin(c.rot) * l + Math.cos(c.rot) * s, c.z + Math.cos(c.rot) * l - Math.sin(c.rot) * s], [x, z] = at(along, across);
      if (!bodyOpenAt(w, x, z) || w.solids.at(x, z, 0.3) || Math.abs(groundSupportY(w.vctx, x, z) - c.y) > 0.6) continue;
      const h = facing(player(w, x, z), ...at(a, b)); n++;
      let m; if (climb(w, h, () => { m ||= h.mantle; })) { up++; assert.ok(m.edge.y > m.high - 0.11 && Math.abs(m.time - mantleTime(m.high - m.from.y)) < 1e-9, 'the hands are at the top, the time is that of the whole height'); assert.ok(w.carAt(h.x, h.z) === c && h.grounded && Math.abs(h.y - w.carTopAt(c, h.x, h.z)) < 0.03); }
      w.humans.clear();
    }
    assert.ok(n > 10 && up > n * 0.8, `${up} of ${n}`);
  }
});

test('beds and raised beds are climbed', () => {
  const w = field(), y = groundSupportY(w.vctx, 0, 0);
  for (const type of ['garden', 'bed']) {
    const s = { id: 's', type, x: 0, z: 0, rot: 0, hp: 100, maxHp: 100 }; w.structures.set('s', s);
    const x = type === 'garden' ? 1.85 : 0.83, h = facing(player(w, x, 0), 0, 0);
    assert.ok(climb(w, h) > 0, type);
    assert.ok(h.grounded && h.y > y + 0.4 && Math.abs(h.x) < x - 0.3, `${type} ${h.x} ${h.y - y}`);
    w.structures.delete('s'); w.humans.clear();
  }
});

// The windows of the fortress that open to clear floor on the inside: { x, z, dx, dz } with (dx, dz) outwards
function windows(w) {
  const b = w.buildings[w.layout.fortress], v = b.vox, out = [];
  const open = (gx, gz) => buildingMaterialAt(b, gx, v.baseVy + 2, gz) && [3, 4, 5].every((k) => !buildingMaterialAt(b, gx, v.baseVy + k, gz));
  for (let i = 1; i < v.nx - 1; i++) for (const [gz, dz] of [[v.gz0, -1], [v.gz0 + v.nz - 1, 1]]) if (open(v.gx0 + i, gz)) out.push({ x: (v.gx0 + i + 0.5) * V, z: (gz + 0.5) * V, dx: 0, dz });
  for (let i = 1; i < v.nz - 1; i++) for (const [gx, dx] of [[v.gx0, -1], [v.gx0 + v.nx - 1, 1]]) if (open(gx, v.gz0 + i)) out.push({ x: (gx + 0.5) * V, z: (v.gz0 + i + 0.5) * V, dx, dz: 0 });
  return { list: out, y: (v.baseVy + 1) * V };
}
test('a window without glass is climbed crouched, and leads through', () => {
  const w = new World(7, { ...DRY, layout: generateHordeWorld(7) }), { list, y } = windows(w); let n = 0;
  for (const o of list) for (const side of [1, -1]) { // from outside, from inside
    const x = o.x + o.dx * side * 0.6, z = o.z + o.dz * side * 0.6, floor = side < 0 ? y : groundSupportY(w.vctx, x, z);
    const bx = o.x - o.dx * side * 0.8, bz = o.z - o.dz * side * 0.8;
    if (!bodyOpenAt(w, x, z, false, floor) || !bodyOpenAt(w, bx, bz, false) || w.solids.at(x, z, 0.1) || w.solids.at(bx, bz, 0.3) || w.ladderAt(x, z, floor)) continue;
    const h = facing(player(w, x, z, { y: floor }), o.x, o.z);
    n++;
    assert.ok(climb(w, h) > 0, JSON.stringify(o));
    assert.ok(h.crouch && h.grounded && Math.abs(h.y - y - 1) < 0.02, `at ${h.y - y}`);
    for (let i = 0; i < 20; i++) { w.handleInput(h, { move: { x: -o.dx * side, z: -o.dz * side }, yaw: h.yaw }); w.applyControlledInput(h, DT); assert.ok(!inside(w, h)); }
    assert.ok((h.x - o.x) * o.dx * side + (h.z - o.z) * o.dz * side < -0.6 && !h.crouch, 'through, and on one\'s feet again');
    w.humans.clear();
  }
  assert.ok(n >= 6, `${n} windows`);
});

test('a whole pane, a shut door, bars, a fence and a wall are not climbed', () => {
  const g = houseWorld(), s = allSlots(g.vctx).filter((q) => q.axis === 'x')[0], x = (s.gx + 0.5) * V, z = (s.gz + 0.5) * V, out = z < 0 ? -1 : 1;
  const h = player(g, x, z + out * 0.6); facing(h, x, z);
  assert.equal(climb(g, h), 0, 'a whole pane');
  clearAll(g.vctx); Object.assign(h, { x, z: z + out * 0.6, y: groundSupportY(g.vctx, x, z + out * 0.6), grounded: true, leapt: false });
  assert.ok(climb(g, h) > 0, 'the same window without it');
  const w = field();
  for (const [type, more] of [['wall', {}], ['wall', { long: 1, look: 'bars' }], ['wall', { long: 1, look: 'chainlink', high: 1.6 }], ['gate', {}]]) {
    w.structures.set('s', { id: 's', type, x: 0, z: 0, rot: 0, hp: 100, maxHp: 100, ...more });
    for (const dx of [0, 0.45]) { assert.equal(climb(w, facing(player(w, dx, -0.75), dx, 0)), 0, `${type} ${more.look}`); w.humans.clear(); }
    w.structures.delete('s');
  }
  const L = new World(7, { ...DRY, layout: generateHordeWorld(7) });
  let doors = 0;
  for (const d of L.doors.values()) for (const s of [-0.7, 0.7]) { d.open = false; doors++; const [x, z] = d.axis === 'z' ? [d.x, d.z + s] : [d.x + s, d.z]; assert.equal(climb(L, facing(player(L, x, z), d.x, d.z)), 0, 'a door'); L.humans.clear(); }
  // the plain wall of the fortress
  const v = L.buildings[L.layout.fortress].vox, wx = (v.gx0 + 0.5) * V, wz = (v.gz0 + 2.5) * V;
  assert.equal(climb(L, facing(player(L, wx - 0.6, wz), wx, wz)), 0);
  assert.ok(doors > 4);
});

test('under a low ceiling nobody climbs into it', () => {
  const w = field(), y = groundSupportY(w.vctx, 0, 0), b = put(w, 'cupboard', SIZES.cupboard);
  const seen = [];
  for (const rows of [3, 4, 5]) { // so much air over the floor: a slab of the house, as voxels of earth
    const t = field(), top = Math.round(y / V) - 1, floor = top - 7;
    for (let gx = -6; gx < 7; gx++) for (let gz = -6; gz < 7; gz++) for (let k = 0; k < rows; k++) t.destroyed.add(vkey(gx, floor + k, gz));
    put(t, 'cupboard', SIZES.cupboard, { y: floor * V, ground: false });
    const h = facing(player(t, 0.1, -0.5, { y: floor * V, crouch: rows === 3 }), 0.1, 0.1), n = climb(t, h);
    seen.push(n ? (h.crouch ? 'low' : 'up') : 'no');
    assert.ok(h.y + (h.crouch ? PLAYER.CROUCH_HEIGHT : PLAYER.HEIGHT) <= (floor + rows) * V + 0.01);
  }
  assert.deepEqual(seen, ['no', 'low', 'low']); // 1.5, 2 and 2.5 m, the cupboard is 0.95
  assert.ok(b);
});

test('it takes 0.4 to 0.9 s', () => {
  assert.equal(mantleTime(0.4), 0.4); assert.equal(mantleTime(0.6), 0.4); assert.equal(mantleTime(1.7), 0.9);
  assert.ok(Math.abs(mantleTime(1.15) - 0.65) < 1e-9);
  const w = field(), b = put(w, 'cupboard', SIZES.cupboard), h = facing(player(w, ...before(b, 0)), b.x, b.z);
  const n = climb(w, h);
  assert.ok(Math.abs((n + 1) * DT - mantleTime(0.95)) < 0.07, `${n} ticks`);
});

test('only facing it, only from the ground, not on a ladder, not by walking', () => {
  const w = field(), b = put(w, 'crate', [1, 1, 0.8]), at = [0.1, -0.75];
  const tries = (more, set) => { const h = facing(player(w, ...at), b.x, b.z); Object.assign(h, more); set?.(h); h.jump = true; w.applyControlledInput(h, DT); const m = !!h.mantle; w.humans.clear(); return m; };
  assert.ok(tries({}));
  assert.ok(!tries({}, (h) => { h.yaw += Math.PI; }), 'looking away');
  assert.ok(!tries({ grounded: false, y: 1 + groundSupportY(w.vctx, 0, 0) }), 'in the air');
  assert.ok(!tries({ hp: 0 }), 'dead');
  w.structures.set('l', { id: 'l', type: 'ladder', x: at[0], z: at[1] - 0.3, rot: 0, hp: 100, maxHp: 100 });
  assert.ok(!tries({}), 'on a ladder'); w.structures.delete('l');
  const h = facing(player(w, ...at), b.x, b.z);
  for (let i = 0; i < 40; i++) { h.input = { x: 0, z: 1 }; w.applyControlledInput(h, DT); assert.ok(!h.mantle && h.y < b.y + 0.05); }
  w.solids.remove(b.id); w.humans.clear();
  assert.equal(findEdge(w, player(w, 0, 0)), null, 'nothing there');
});

test('hands are busy', () => {
  const w = field(), b = put(w, 'crate', [1, 1, 1]), h = facing(player(w, 0.1, -0.75), b.x, b.z);
  h.belt.fill(null); addToBelt(h, 'pistol', 1, getItem('pistol')); addToBelt(h, 'bullet', 20, getItem('bullet')); addToBelt(h, 'can', 2, getItem('can')); addToBelt(h, 'torch', 2, getItem('torch'));
  h.equipped = h.belt.findIndex((q) => q?.id === 'pistol'); h.mags = { pistol: 3 }; h.attackCd = 0; h.hunger = 20; h.hp = 50;
  w.handleReload(h); assert.ok(h.reload, 'it reloads');
  const bag = JSON.stringify([h.belt, h.mags]), n = [w.structures.size, w.droppedItems.size];
  h.jump = true; w.applyControlledInput(h, DT);
  assert.ok(h.mantle && !h.reload);
  w.handleAttack(h, { dir: { x: 0, y: 0, z: 1 } }); w.handleReload(h); w.handlePlace(h, { recipeId: 'torch', x: 0, z: -2 }); w.handlePlaceTorch(h);
  w.handleEat(h, { id: 'can' }); w.handleConsume(h); w.handleDropItem(h, { from: { zone: 'belt', index: h.equipped } });
  w.handleSearch(h, { buildingId: 'x', containerId: b.id }); w.handleHold(h, { what: 'carcass', id: 'x' }); w.handleSit(h, { structureId: 'x' });
  assert.equal(JSON.stringify([h.belt, h.mags]), bag);
  assert.deepEqual([w.structures.size, w.droppedItems.size, w.projectiles.size, h.reload, h.seat ?? null, h.hp], [...n, 0, null, null, 50]);
  while (h.mantle) w.applyControlledInput(h, DT);
  w.handleAttack(h, { dir: { x: 0, y: 0, z: -1 } });
  assert.notEqual(JSON.stringify([h.belt, h.mags]), bag, 'afterwards it shoots');
});

test('while climbing C and the way one looks change nothing', () => {
  const w = field(), b = put(w, 'crate', [1, 1, 1]), h = facing(player(w, 0.1, -0.75), b.x, b.z), yaw = h.yaw;
  h.jump = true; w.applyControlledInput(h, DT);
  for (let i = 0; h.mantle; i++) {
    const me = w.netState().players.find((p) => p.id === h.id);
    assert.deepEqual([me.mantle.length, me.mantle[3], me.yaw, me.weapon, me.air], [5, yaw, yaw, 'fists', undefined]);
    w.handleInput(h, { move: { x: 0, z: -1 }, crouch: true, yaw: 2 }); assert.ok(!h.crouch); w.applyControlledInput(h, DT);
  }
  assert.ok(solidHit(b, h.x, h.z) && h.y > b.y + 0.98);
  assert.equal(h.yaw, 2);
});

test('the state says who is in the air', () => {
  const w = field(), h = player(w, 0, 0), me = () => w.netState().players.find((p) => p.id === h.id).air;
  assert.equal(me(), undefined);
  h.jump = true; w.applyControlledInput(h, DT); assert.equal(me(), 1);
  for (let i = 0; i < 12; i++) w.applyControlledInput(h, DT);
  assert.equal(me(), undefined);
});

test('a bite hurts and does not stop it', () => {
  const w = field(), b = put(w, 'crate', [1, 1, 1.2]), h = facing(player(w, 0.1, -0.75), b.x, b.z), z = spawnZombie(w, null, 0.1, -1.6);
  w.groundEntity(z); h.jump = true;
  let bitten = false;
  for (let i = 0; i < 20; i++) { w.tick(DT); if (h.mantle && h.hp < 100) bitten = true; if (!h.mantle) break; }
  assert.ok(bitten, 'the dead reach who climbs');
  assert.ok(h.y > b.y + 1.15 && solidHit(b, h.x, h.z));
});

test('the thing goes in the middle, or the way is shut', () => {
  for (const what of ['gone', 'moved', 'shut']) for (let t = 0; t < 9; t++) {
    const w = field(), b = put(w, 'crate', [1, 1, 1.2]), h = facing(player(w, 0.1, -0.75), b.x, b.z), from = h.y;
    h.jump = true;
    for (let i = 0; i < 40; i++) {
      if (i === t) {
        if (what === 'gone') w.solids.remove(b.id);
        if (what === 'moved') w.solids.move(b.id, { x: 6 });
        if (what === 'shut') w.solids.add({ ...b, id: 'lid', y: b.y + 1.4, h: 1, ground: false });
      }
      w.applyControlledInput(h, DT);
      assert.ok(what === 'shut' || !inside(w, h), `${what} at ${t}`);
    }
    assert.ok(!h.mantle && h.grounded, `${what} at ${t}`);
    if (what !== 'shut' && t < 8) assert.ok(h.y < from + 0.02 && !inside(w, h));
  }
});

test('death, a player who leaves and a new place end it', () => {
  for (const end of [(h) => { h.hp = 0; }, (h) => { h.controller = null; }, (h) => { h.x += 20; h.y = undefined; }]) {
    const w = field(), b = put(w, 'crate', [1, 1, 1]), h = facing(player(w, 0.1, -0.75), b.x, b.z);
    h.jump = true; w.tick(DT); w.tick(DT); assert.ok(h.mantle);
    end(h); const x = h.x; w.tick(DT);
    assert.equal(h.mantle, null);
    assert.ok(Math.abs(h.x - x) < 0.5, `${h.x} for ${x}`);
  }
});

test('hammering Space does not start it again', () => {
  const w = field(), b = put(w, 'crate', [1, 1, 1]), h = facing(player(w, 0.1, -0.75), b.x, b.z);
  let last = 0, starts = 0;
  for (let i = 0; i < 40; i++) { const was = h.mantle; h.jump = true; w.applyControlledInput(h, DT); if (h.mantle && h.mantle !== was) { starts++; last = 0; } if (h.mantle) { assert.ok(h.mantle.t > last); last = h.mantle.t; } }
  assert.equal(starts, 1);
});

test('neighbours do not push who climbs', () => {
  const w = field(), b = put(w, 'crate', [1, 1, 1]), h = facing(player(w, 0.1, -0.75), b.x, b.z);
  player(w, 0.3, -0.8, { hp: 100 });
  h.jump = true;
  for (let i = 0; i < 20 && (h.mantle || !i); i++) w.tick(DT);
  assert.ok(solidHit(b, h.x, h.z) && Math.abs(h.x - 0.1) < 0.25);
});

test('without an edge it says no', () => {
  const w = field(), h = player(w, 0, 0);
  assert.equal(startMantle(w, h), false); assert.ok(!h.mantle);
});
