// The server side of shared/yard.js: what the things around a camp do by themselves, and
// what happens when somebody uses one. The settlement of /longsim runs its own traps,
// healing and alarm; only the rain barrels are the same everywhere.

import { STRUCTURES, PLAYER, WEAPONS } from '../shared/constants.js';
import { BARREL, HELP_RANGE, help, valueOf } from '../shared/yard.js';
import { getItem } from '../shared/items.js';
import { dist, dist2 } from './combat.js';
import { addToBelt, ammoCount } from './Survivor.js';
import { isWeak } from './hunger.js';
import { giveGear, equipBest } from './survivorGear.js';
import { stashAt, stashOf, openStore, EMPTY } from './stash.js';

const WEAR = 5; // what a zombie on a trap costs it a second
const RING_EVERY = 25; // s between two alarms
const SEES = 16; // m a bell reaches by itself; `alarm` comes on top
const ARMS = ['rifle', 'pistol', 'crossbow', 'bat', 'knife', 'knuckles'];
const alive = (e) => !e.dead && e.hp > 0;

export function tick(world, dt) {
  for (const s of world.structures.values()) {
    if (s.type === 'rainbarrel') {
      const before = Math.floor((s.water ??= 0) / BARREL.CUP);
      s.water = Math.min(BARREL.MAX, s.water + (world.sim ? BARREL.SIM_FILL : BARREL.FILL) * dt);
      if (Math.floor(s.water / BARREL.CUP) !== before) world.dirty = true;
    } else if (!world.sim && hurtsOf(s)) trap(world, s, dt);
  }
  if (world.sim || (world._yardT = (world._yardT || 0) + dt) < 1) return;
  const t = world._yardT; world._yardT = 0;
  heal(world, t);
  alarm(world);
  crew(world);
  lure(world);
}

// A decoy: zombies close to it go for it first, unless somebody is closer.
function lure(world) {
  for (const s of world.structures.values()) {
    if (!s.fx?.lure) continue;
    for (const z of world.zombies.values()) {
      if (!alive(z) || z.fooled || z.order || z.state === 'idle' || dist(z.x, z.z, s.x, s.z) > 14) continue;
      if ([...world.humans.values()].some((h) => alive(h) && !h.spectator && dist(h.x, h.z, z.x, z.z) < 5)) continue;
      const d = dist(z.x, z.z, s.x, s.z) || 1, ux = (z.x - s.x) / d, uz = (z.z - s.z) / d;
      z.fooled = true;
      z.order = { x: s.x + ux * 1.25, z: s.z + uz * 1.25, chew: { x: s.x, z: s.z }, through: { x: s.x - ux * 1.5, z: s.z - uz * 1.5 } };
      z.orderDone = false; z.orderBest = Infinity; z.orderSince = undefined; z.orderUntil = world.time + 30;
    }
  }
}

const hurtsOf = (s) => STRUCTURES[s.type]?.hurts || s.hurts;
const isCrate = (s) => s.type === 'ammocrate' || !!s.fx?.refill;

// The most an invention somebody owns gives them: armour, boots, a better grip.
export function owns(h, effect) {
  let best = 0;
  for (const s of h.belt || []) if (s) best = Math.max(best, getItem(s.id)?.fx?.[effect] || 0);
  for (const [id, n] of Object.entries(h.inventory || {})) if (n > 0) best = Math.max(best, getItem(id)?.fx?.[effect] || 0);
  return best;
}

function trap(world, s, dt) {
  const half = STRUCTURES[s.type].half + 0.25, y = world.baseOf(s);
  for (const z of world.zombies.values()) {
    if (!alive(z) || Math.abs(z.x - s.x) > half || Math.abs(z.z - s.z) > half || Math.abs((z.y ?? y) - y) > 1.2) continue;
    z.hp -= hurtsOf(s) * dt;
    z.lastDamage = world.time;
    s.hp -= WEAR * dt;
  }
  if (s.hp <= 0) { world.structures.delete(s.id); world.dirty = true; }
}

// Medicine cabinet and laundry line: slow, but it works outside of a safe house as well.
function heal(world, t) {
  for (const h of world.humans.values()) {
    if (!alive(h) || h.spectator || h.hp >= h.maxHp || world.time - h.lastDamage < PLAYER.REGEN_DELAY || isWeak(world, h)) continue;
    const rate = help(world.structures.values(), h.x, h.z, 'heal');
    if (rate) h.hp = Math.min(h.maxHp, h.hp + rate * t);
  }
}

// The bell rings for zombies that are after something, not for the ones standing about,
// and once for each.
function alarm(world) {
  for (const s of world.structures.values()) {
    if (!valueOf(s, 'alarm') || world.time < (world._rang ?? -99) + RING_EVERY) continue;
    const reach = SEES + help(world.structures.values(), s.x, s.z, 'alarm');
    const coming = [...world.zombies.values()].filter((z) => alive(z) && !z.rung && z.state !== 'idle' && dist2(z.x, z.z, s.x, s.z) < reach * reach);
    if (!coming.length) continue;
    for (const z of coming) z.rung = true;
    world._rang = world.time;
    const z = coming[0], dx = z.x - s.x, dz = z.z - s.z;
    world.events.push({ kind: 'alarm', x: s.x, z: s.z, n: coming.length, from: Math.abs(dz) >= Math.abs(dx) ? (dz < 0 ? 'north' : 'south') : dx > 0 ? 'east' : 'west' });
  }
}

// Survivors near a crate or a rack look after themselves, out of the stash of where it stands.
function crew(world) {
  for (const s of world.structures.values()) {
    if (!isCrate(s) && s.type !== 'weaponrack') continue;
    const stash = stashAt(world, s.x, s.z);
    if (!stash) continue;
    for (const h of world.humans.values()) {
      if (h.controller || !h.faction || !h.belt || !alive(h) || h.spectator || dist(h.x, h.z, s.x, s.z) > HELP_RANGE) continue;
      const armed = h.belt.find((b) => b && WEAPONS[b.id])?.id;
      if (s.type === 'weaponrack') {
        if (armed) continue;
        const id = ARMS.find((w) => stash.count(w) && (WEAPONS[w].type === 'melee' || stash.count(WEAPONS[w].ammo)));
        if (id && stash.take(id, 1)) { giveGear(h, id, 1); equipBest(h); }
        continue;
      }
      const ammo = h.belt.map((b) => b && WEAPONS[b.id]?.ammo).find((a) => a && a !== 'grenade' && a !== 'rocket');
      if (!ammo || ammoCount(h, ammo) >= 12) continue;
      const n = stash.take(ammo, 30);
      if (n) { giveGear(h, ammo, n); h.lookIn = 0; }
    }
  }
}

// E on a barrel, a crate, a rack or a chest.
export function use(world, h, msg) {
  const s = world.structures.get(msg.structureId);
  if (!s || h.dead || h.attackCd > 0 || dist2(h.x, h.z, s.x, s.z) > (PLAYER.INTERACT_RANGE * 1.2) ** 2 || !world.atHand(h, world.baseOf(s))) return;
  const tell = (kind, more = {}) => world.events.push({ kind, target: h.id, ...more });
  const stash = isCrate(s) || s.type === 'weaponrack' ? stashOf(world, h) || EMPTY : null;
  if (s.type === 'chest') openStore(world, h, s.id);
  else if (s.type === 'rainbarrel') {
    if ((s.water || 0) < BARREL.CUP) { tell('barrelEmpty'); return; }
    const filled = fill(world, h, s);
    if (filled) { world.dirty = true; h.attackCd = 0.4; tell('filled', { cups: filled }); return; }
    if (h.hp >= h.maxHp) { tell('eatFull'); return; }
    if (isWeak(world, h)) { tell('needFood'); return; }
    s.water -= BARREL.CUP;
    const got = Math.min(BARREL.HEAL, h.maxHp - h.hp);
    h.hp += got; h.attackCd = BARREL.TIME;
    world.dirty = true;
    tell('drink', { heal: Math.round(got) });
  } else if (isCrate(s)) {
    const all = [...(h.belt || []).filter(Boolean).map((b) => b.id), ...Object.keys(h.inventory || {})], got = [];
    for (const a of new Set(all.map((id) => WEAPONS[id]?.ammo).filter((x) => x && x !== 'grenade'))) {
      const stack = getItem(a)?.stack || 60, n = stash.take(a, Math.max(0, stack - ammoCount(h, a)));
      if (n) { hand(world, h, a, n); got.push([a, n]); }
    }
    h.attackCd = 0.3;
    tell('refill', { got });
  } else if (s.type === 'weaponrack') {
    const has = (id) => h.inventory?.[id] > 0 || h.belt.some((b) => b?.id === id);
    const id = ARMS.find((w) => stash.count(w) && !has(w));
    if (id) { stash.take(id, 1); hand(world, h, id, 1); }
    h.attackCd = 0.3;
    tell('refill', { got: id ? [[id, 1]] : [] });
  }
}
// Jars and canteens on somebody are filled first; a hurt person drinks at the barrel.
function fill(world, h, s) {
  if (h.hp < h.maxHp) return 0;
  let n = 0;
  h.cups ||= {};
  for (const id of new Set([...(h.belt || []).filter(Boolean).map((b) => b.id), ...Object.keys(h.inventory || {})])) {
    const most = getItem(id)?.cups || 0;
    while ((h.cups[id] || 0) < most && s.water >= BARREL.CUP) { h.cups[id] = (h.cups[id] || 0) + 1; s.water -= BARREL.CUP; n++; }
  }
  return n;
}
function hand(world, h, id, n) {
  const left = addToBelt(h, id, n, getItem(id));
  if (left > 0) world.addPlayerMaterial(h, id, left);
  world.pushBeltUpdate(h);
}
