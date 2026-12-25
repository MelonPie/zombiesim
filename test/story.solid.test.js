// Bars, cave gates and the fence of "Quiet Hours" hold the player at every spot (#16): the pieces
// stand a metre apart and are 0.7 m wide, and one walked through the slits between them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STORIES } from '../shared/stories/index.js';
import { generateStoryWorld } from '../shared/worldgen.js';
import { World } from '../server/World.js';
import { StoryRunner } from '../server/story/StoryRunner.js';
import { makeHuman } from '../server/Survivor.js';
import { spawnZombie } from '../server/Zombie.js';
import { walkTo } from '../server/humanNav.js';
import { findHumanPath } from '../server/path.js';
import { FENCE, GATES, SHUTTER } from '../server/story/dressing.js';
import { WEAPONS } from '../shared/constants.js';

const DT = 1 / 15, story = STORIES[0];
const w = new World(story.seed, { wanderers: false, migration: false, water: false, populate: false, layout: generateStoryWorld(story.seed) });
const r = new StoryRunner(w, story, { state: null, onSave() {} });
r.spawnPlayer('c1', 'juna');
const below = r.at('pen').y;

// Pushes from (x, z) along (dx, dz) for a while. Did the player ever get to where `beyond` says?
const WAYS = { walk: {}, sprint: { sprint: true }, jump: { sprint: true, jump: true }, crouch: { crouch: true } };
function gets(x, z, y, dx, dz, how, beyond) {
  const h = r.player;
  Object.assign(h, { x, z, y, vy: 0, grounded: true, leapt: false, crouch: !!how.crouch, sprint: !!how.sprint, stamina: 100, yaw: Math.atan2(dx, dz), mantle: null, input: { x: dx, z: dz } });
  for (let t = 0; t < 1.6; t += DT) {
    h.jump = !!how.jump;
    const { x: px, y: py, z: pz } = h;
    w.applyControlledInput(h, DT);
    if (beyond(h)) return true;
    if (h.x === px && h.y === py && h.z === pz && h.grounded && !h.mantle) return false; // pinned: the next tick is the same one
  }
  return false;
}

// A barrier across `axis` at `at`, tried from the side `from` (-1 or 1) between a and b.
function leaks(axis, at, from, a, b, y, beyond = (h) => (h[axis] - at) * from < -0.1) {
  const out = [];
  for (let s = a; s <= b + 1e-9; s += 0.05) {
    for (const [name, how] of Object.entries(WAYS)) for (const slant of [0, 0.4, -0.4, 1, -1]) {
      const p = axis === 'x' ? [at + from * 0.9, s] : [s, at + from * 0.9];
      const d = axis === 'x' ? [-from, slant] : [slant, -from];
      if (gets(...p, y(...p), ...d, how, beyond)) out.push(`${name} ${s.toFixed(2)} slant ${slant}`);
    }
  }
  return out;
}
const none = (what, l) => assert.equal(l.length, 0, `${what}: ${l.length} ways through, such as ${l.slice(0, 4).join(', ')}`);
const deep = () => below, ground = (x, z) => w.surfaceY(x, z);
const lock = (state) => { Object.assign(r.lock, state); r.lock.apply(); };

test('nobody gets through the bars of the cage', () => {
  for (const from of [-1, 1]) none(`from ${from}`, leaks('x', 6.5, from, 11.35, 14.65, deep));
});

test('nobody gets through a shut cave gate', () => {
  for (const gate of ['inner', 'outer']) for (const from of [-1, 1]) none(`${gate} from ${from}`, leaks('x', GATES[gate], from, 11.35, 14.65, deep));
});

test('nobody gets through or over the shut shutter of the laboratory, and through the open one', () => {
  const y = () => r.at('labdoor').y, through = () => gets(31, SHUTTER.z + 0.9, y(), 0, -1, {}, (h) => h.z < SHUTTER.z - 0.5);
  assert.ok(through()); lock({ lab: false });
  for (const from of [-1, 1]) none(`from ${from}`, leaks('z', SHUTTER.z, from, 30.35, 31.65, y));
  lock({ lab: true }); assert.ok(through());
});

test('nobody gets through the fence of the yard, on any side, or past its shut gate', () => {
  const { x0, x1, z0, z1 } = FENCE;
  const inside = (h) => h.x > x0 + 0.1 && h.x < x1 - 0.1 && h.z > z0 + 0.1 && h.z < z1 - 0.1;
  const outside = (h) => h.x < x0 - 0.1 || h.x > x1 + 0.1 || h.z < z0 - 0.1 || h.z > z1 + 0.1; // round a corner is no way in
  for (const [name, axis, at, out, a, b] of [['west', 'x', x0, -1, z0, z1], ['east', 'x', x1, 1, z0, z1], ['north', 'z', z0, -1, x0, x1], ['south', 'z', z1, 1, x0, x1]]) {
    none(`${name}, in`, leaks(axis, at, out, a + 0.5, b - 0.5, ground, inside));
    none(`${name}, out`, leaks(axis, at, -out, a + 0.5, b - 0.5, ground, outside));
  }
});

test('an open gate lets the player through, and so does a hole in the fence', () => {
  const mid = 13, through = (at) => gets(at - 0.9, mid, below, 1, 0, {}, (h) => h.x > at + 0.5);
  assert.ok(!through(GATES.inner)); lock({ inner: true, outer: true, cage: true });
  assert.ok(through(GATES.inner) && through(GATES.outer) && through(6.5));
  lock({ inner: false, outer: false, cage: false });
  const { gate, z1, z0 } = FENCE, south = w.structures.get('st-gate');
  const out = (x, z, d) => gets(x, z - d * 0.9, ground(x, z - d * 0.9), 0, d, {}, (h) => (h.z - z) * d > 0.5);
  south.open = true; assert.ok(out(gate, z1, 1)); south.open = false;
  const piece = [...w.structures.values()].find((s) => s.look === 'chainlink' && s.z === z0 && s.x === 10.5);
  assert.ok(!out(10.5, z0, -1)); w.structures.delete(piece.id); assert.ok(out(10.5, z0, -1), 'one bitten piece is enough');
  w.structures.set(piece.id, piece);
});

test('the gate wears the look of the fence and tells the client so', () => {
  const south = w.netWorld().structures.find((s) => s.id === 'st-gate');
  assert.deepEqual([south.type, south.look], ['gate', 'chaingate']);
});

test('people of the story open the gate and walk out, the dead bite it down', () => {
  const { gate, z1 } = FENCE, south = w.structures.get('st-gate'), at = (z) => ({ x: gate, z, y: ground(gate, z) });
  const h = makeHuman(w, { ...at(z1 - 2), faction: true });
  for (let t = 0; t < 10 && h.z < z1 + 1.5; t += DT) { w.time += DT; w.humanPathBudget = 1; walkTo(w, h, gate, z1 + 2, 2.6, DT); w.groundEntity(h); }
  assert.ok(h.z >= z1 + 1.5, `stands at ${h.z}`);
  w.humans.delete(h.id); south.open = false;
  const z = Object.assign(spawnZombie(w, null, gate, z1 + 0.8), at(z1 + 0.8)); let bites = 0;
  while (w.structures.has('st-gate') && bites < 200) { assert.ok(w.zombieChew(z, at(z1 - 2)), 'bites at it'); bites++; }
  assert.ok(bites > 5 && bites < 200, `${bites} bites`);
  w.zombies.delete(z.id); w.structures.set(south.id, Object.assign(south, { hp: 300 }));
});

test('the way people plan out of the yard leads through its gate, never through a slit', () => {
  const { x0, x1, z0, z1, gate } = FENCE;
  for (const [x, z, tx, tz] of [[16.75, z1 - 1, 16.75, z1 + 2], [-9.25, z1 - 1, -9.25, z1 + 2], [16.75, z1 + 2, 16.75, z1 - 1], [x1 - 1, -8, x1 + 2, -8]]) {
    const { path, done } = findHumanPath(w, { x, z, y: ground(x, z) }, tx, tz, ground(tx, tz));
    assert.ok(path?.length && done, `no way from ${x},${z}`);
    const at = path.filter((p) => Math.abs(p.z - z1) < 0.4 && p.x > x0 && p.x < x1), sides = path.filter((p) => Math.min(Math.abs(p.x - x0), Math.abs(p.x - x1)) < 0.4 && p.z > z0 && p.z < z1);
    assert.ok(at.length && at.every((p) => Math.abs(p.x - gate) < 0.6) && !sides.length, `from ${x},${z} over the fence at ${JSON.stringify([...at, ...sides])}`);
  }
});

test('from everywhere outside people find home to the posts in the yard, and out again', () => {
  for (const d of w.doors.values()) d.open = true;
  const lost = [];
  for (const post of ['yard', 'yardnorth', 'yardeast', 'yardwest']) for (const far of ['north', 'east', 'south', 'west', 'bend', 'road', 'village', 'garage', 'bakery', 'farmyard', 'pharmacy', 'clinic', 'clinicroom', 'shafttop']) {
    const a = r.at(post), b = r.at(far);
    if (Math.hypot(a.x - b.x, a.z - b.z) > 68) continue; // further than one search
    for (const [from, to, name] of [[a, b, `${post} to ${far}`], [b, a, `${far} to ${post}`]]) if (!findHumanPath(w, { ...from, kind: 'human' }, to.x, to.z, to.y).done) lost.push(name);
  }
  assert.deepEqual(lost, []);
});

// Shoots across a barrier (see leaks) at a zombie right behind it: the spots where it was not hit.
function stops(weapon, axis, at, from, a, b, y, step = 0.05) {
  const out = [];
  for (let s = a; s <= b + 1e-9; s += step) {
    const p = (d) => { const [x, z] = axis === 'x' ? [at + d, s] : [s, at + d]; return { x, z, y: y(x, z) }; };
    const o = p(from * 1.2), t = p(-from * 1.2), z = Object.assign(spawnZombie(w, null, t.x, t.z), t), hp = z.hp;
    fire(weapon, { ...o, y: o.y + 1.3 }, { x: t.x - o.x, y: t.y - o.y, z: t.z - o.z });
    if (z.hp === hp) out.push(s.toFixed(2)); else assert.equal(hp - z.hp, weapon.damage, 'loses no force');
    w.zombies.delete(z.id);
  }
  return out;
}
function fire(weapon, origin, dir, ticks = 6) {
  w.projectiles.clear(); w.events.length = 0;
  const p = w.spawnProjectile(r.player, weapon, origin, dir);
  for (let i = 0; i < ticks && w.projectiles.has(p.id); i++) w.tickProjectiles(DT);
  w.projectiles.clear();
  return p;
}
const ranged = (kind) => Object.values(WEAPONS).find((x) => x.type === 'ranged' && (kind === 'bullet' ? !x.explosive && x.ammo !== 'arrow' : kind === 'rocket' ? x.explosive && x.ammo !== 'grenade' : x.ammo === kind));
const { x0, x1, z0, z1, gate } = FENCE;

test('bullets and bolts fly through the fence and its gate, both ways, and leave the net whole (#39)', () => {
  const south = w.structures.get('st-gate'), net = [...w.structures.values()].filter((s) => /^st-(fence|gate)/.test(s.id)), hp = net.map((s) => s.hp);
  south.open = false;
  // what stops a shot without the fence as well (the mast of a floodlight, a tree) is none of its business
  const bare = (...how) => { for (const s of net) w.structures.delete(s.id); const l = stops(...how); for (const s of net) w.structures.set(s.id, s); return l; };
  for (const kind of ['bullet', 'arrow']) for (const from of [-1, 1]) {
    for (const [axis, at, a, b] of [['x', x0, z0, z1], ['x', x1, z0, z1], ['z', z0, x0, x1], ['z', z1, x0, x1]]) {
      const how = [ranged(kind), axis, at, from, a + 1.5, b - 1.5, ground], other = bare(...how);
      assert.ok(other.length < 40, `${other.length} spots at ${axis} ${at} say nothing about the fence`);
      assert.deepEqual(stops(...how), other, `${kind} at ${axis} ${at} from ${from}`);
    }
    for (const open of [false, true]) { south.open = open; assert.deepEqual(stops(ranged(kind), 'z', z1, from, gate - 0.4, gate + 0.4, ground), [], `gate, open: ${open}`); }
    south.open = false;
  }
  assert.deepEqual(net.map((s) => s.hp), hp);
});

test('a grenade still bounces off the fence and its gate, a rocket goes off there (#39)', () => {
  w.structures.get('st-gate').open = false;
  for (const x of [gate, gate + 5]) {
    const o = { x, z: z1 - 1.5, y: ground(x, z1 - 1.5) + 1.3 }, g = fire(ranged('grenade'), o, { x: 0, y: 0, z: 1 }, 4);
    assert.ok(g.vz < 0 && g.z < z1, `grenade at ${g.z}`);
    const put = [...w.structures.values()].map((s) => [s, s.hp]);
    fire(ranged('rocket'), o, { x: 0, y: 0, z: 1 });
    const bang = w.events.find((e) => e.kind === 'explosion');
    assert.ok(bang && Math.abs(bang.z - z1) < 0.6, `rocket at ${bang?.z}`);
    for (const [s, hp] of put) { s.hp = hp; w.structures.set(s.id, s); }
  }
});

test('bars and cave gates still stop bullets and bolts (#39)', () => {
  lock({ inner: false, outer: false, cage: false });
  for (const kind of ['bullet', 'arrow']) for (const at of [6.5, GATES.inner, GATES.outer]) for (const from of [-1, 1]) {
    // square on each piece: between two of them there have always been slits for a shot
    assert.equal(stops(ranged(kind), 'x', at, from, 11.5, 14.5, deep, 1).length, 4, `${kind} at ${at} from ${from}`);
  }
});
