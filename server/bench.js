// The job on a workbench (#48). It belongs to the bench and not to whoever began it: recipe, count, progress and
// what was paid lie there, and everybody who works on it goes through `work`: a player holding E
// (hunting.js), idle crew (benchwork.js), the settlers of /longsim (longsim/jobs.js). Nobody else changes `s.work`.
//
//   s.work = { jobs: [job], out: { item: qty } }     plain JSON, saved with the structure, absent when empty
//   job    = { id, what, name, gives: [item, qty], cost (of one piece), count, work, by, paid: { own, stash }, done, points }
//   world.benchHands   bench id -> Map(human id -> { since, at })   who is at it right now, never saved
//
// Only the settlers put more than one job on a bench; the first one is worked on.

import { STRUCTURES } from '../shared/constants.js';
import { CRAFT_RECIPES } from '../shared/recipes.js';
import { getItem } from '../shared/items.js';
import { BENCH, isBench, splitCost, times } from '../shared/bench.js';
import { help, cheaper } from '../shared/yard.js';
import { addToBelt } from './Survivor.js';
import { dist2 } from './combat.js';
import { stashAt, stashOf, EMPTY } from './stash.js';

const FRESH = 0.5; // s after which somebody no longer counts as working
const EPS = 1e-6; // a second of ticks is not quite a second

const tell = (world, h, kind, more = {}) => world.events.push({ kind, target: h.id, ...more });
const whoIs = (h) => h.username || h.id; // a player who dies goes on in another body

const inReach = (world, h, s) => isBench(s) && dist2(h.x, h.z, s.x, s.z) <= STRUCTURES.bench.craftRange ** 2 && world.atHand(h, world.baseOf(s));

// The bench `id` if this body is at it, else null.
export function benchAt(world, h, id) {
  const s = world.structures.get(id);
  return s && inReach(world, h, s) ? s : null;
}

function tidy(world, s) {
  if (!s.work) return;
  if (!s.work.jobs.length) world.benchHands.delete(s.id);
  if (!s.work.jobs.length && !Object.keys(s.work.out).length) delete s.work;
}

// ---- starting ----

let jobSeq = 0;
export function put(world, s, job, { first = false } = {}) {
  s.work ||= { jobs: [], out: {} };
  const j = { id: `j${Date.now().toString(36)}${jobSeq++}`, ...job, done: 0, points: 0 };
  if (first) s.work.jobs.unshift(j); else s.work.jobs.push(j);
  return j;
}

// A player starts something (C2S.CRAFT).
export function startCraft(world, h, msg) {
  if (h.dead || h.hp <= 0 || h.mantle) return;
  const recipe = typeof msg.recipeId === 'string' && Object.hasOwn(CRAFT_RECIPES, msg.recipeId) ? CRAFT_RECIPES[msg.recipeId] : null, n = msg.count;
  if (!recipe || !Number.isInteger(n) || n < 1 || n > BENCH.MAX) return;
  const s = benchAt(world, h, msg.benchId);
  if (!s) { tell(world, h, 'needBench'); return; }
  if (s.work?.jobs.length) { tell(world, h, 'benchBusy'); return; }
  const cost = cheaper(recipe.cost, help(world.structures.values(), h.x, h.z, 'cheaper')), all = times(cost, n);
  if (!world.canAffordCombined(h, all)) { tell(world, h, 'cantAfford', { recipe: msg.recipeId }); return; }
  const paid = { own: {}, stash: {} };
  for (const [id, q] of Object.entries(splitCost(all, h.inventory, (stashOf(world, h) || EMPTY).all()))) { if (q.takeOwn) paid.own[id] = q.takeOwn; if (q.takeStash) paid.stash[id] = q.takeStash; }
  world.payCostCombined(h, all);
  const { item, qty } = recipe.output;
  if (world.opts.instantCraft) hand(world, h, item, qty * n);
  else put(world, s, { what: msg.recipeId, name: recipe.label, gives: [item, qty], cost, count: n, work: recipe.work, by: whoIs(h), paid });
}

// ---- working ----

function handsAt(world, s) {
  let hands = world.benchHands.get(s.id);
  if (!hands) world.benchHands.set(s.id, hands = new Map());
  for (const [id, q] of hands) { const o = world.humans.get(id); if (world.time - q.at > FRESH || !o || o.dead || o.hp <= 0) hands.delete(id); }
  return hands;
}
export const workersAt = (world, s) => (world.benchHands.has(s.id) ? [...handsAt(world, s).keys()] : []);
export function letGo(world, h) { for (const hands of world.benchHands.values()) hands.delete(h.id); }

// To be called every tick by whoever works. 'full': two others are at it. 'none': there is nothing to do.
export function work(world, s, h, points) {
  const jobs = s?.work?.jobs;
  if (!jobs?.length) return 'none';
  const hands = handsAt(world, s), mine = hands.get(h.id);
  if (mine) mine.at = world.time;
  else {
    if (hands.size >= BENCH.HANDS) { // a player takes the place of the crew member who came last
      const crew = h.controller ? [...hands.keys()].filter((id) => !world.humans.get(id).controller).pop() : null;
      if (!crew) return 'full';
      hands.delete(crew);
    }
    hands.set(h.id, { since: world.time, at: world.time });
  }
  const job = jobs[0];
  job.points += points;
  while (job.done < job.count && job.points >= job.work - EPS) {
    job.points = Math.max(0, job.points - job.work); job.done++;
    finished(world, s, job, hands);
  }
  if (job.done >= job.count) { jobs.shift(); world.dirty = true; tidy(world, s); world.sim?.made(job.what, job.count, h); }
  return 'work';
}

// The hammering: seen on whoever works (`hit` in the state) and heard close by. No zombie minds it.
const EVERY = 1.1; // s
export function swing(world, s, h) {
  if (world.time - (h.struckAt ?? -9) < EVERY) return;
  h.struckAt = world.time; h.shooting = false;
  world.events.push({ kind: 'hammer', x: s.x, y: world.baseOf(s) + 1, z: s.z });
}

function finished(world, s, job, hands) {
  const [item, qty] = job.gives;
  const h = world.sim ? null : [...hands.keys()].map((id) => world.humans.get(id)).find((o) => o.controller); // in the order they began
  if (h) hand(world, h, item, qty); else s.work.out[item] = (s.work.out[item] || 0) + qty;
}

function hand(world, h, item, n, more = {}) {
  const left = addToBelt(h, item, n, getItem(item));
  if (left > 0) world.addPlayerMaterial(h, item, left); // belt full -> your inventory
  world.pushBeltUpdate(h);
  tell(world, h, 'craft', { item, n, ...more });
}

// ---- ending ----

export function take(world, h, s) {
  if (!s?.work) return;
  for (const [item, n] of Object.entries(clearOut(world, s))) hand(world, h, item, n, { taken: 1 });
}
// What lies there finished, and it lies there no longer.
export function clearOut(world, s) {
  const out = s.work?.out || {};
  if (s.work) { s.work.out = {}; tidy(world, s); }
  return out;
}

const unfinished = (job) => times(job.cost, job.count - job.done);

// What is not finished comes back, the piece being worked on included. What is finished used up the payer's own
// things first, so the stash gets back what it gave, as far as that is left over.
export function cancel(world, h, s) {
  const job = s?.work?.jobs.shift();
  if (!job) return;
  const payer = [...world.humans.values()].find((o) => o.controller && whoIs(o) === job.by);
  for (const [id, n] of Object.entries(unfinished(job))) {
    const stash = Math.min(n, job.paid.stash[id] || 0), own = n - stash;
    if (own && payer) world.addPlayerMaterial(payer, id, own);
    const back = stash + (payer ? 0 : own);
    const left = (stashAt(world, s.x, s.z) || EMPTY).put(id, back);
    if (left) world.dropFrom(s, id, left, { keep: true }); // no base there, or no room
  }
  world.benchHands.delete(s.id);
  tidy(world, s);
  tell(world, h, 'craftCancel', { item: job.gives[0] });
}

// For the settlers: what cannot wait goes in front, the rest keeps its progress.
export function putFirst(s, job) { const jobs = s.work.jobs; jobs.splice(jobs.indexOf(job), 1); jobs.unshift(job); }
// Nobody makes `what` any more (an invention taken back): its material, and what was finished is gone.
export function forget(world, s, what) {
  const back = {};
  if (!s.work) return back;
  for (const j of s.work.jobs.filter((q) => q.what === what)) { delete s.work.out[j.gives[0]]; for (const [id, n] of Object.entries(unfinished(j))) back[id] = (back[id] || 0) + n; }
  s.work.jobs = s.work.jobs.filter((q) => q.what !== what);
  delete s.work.out[what];
  tidy(world, s);
  return back;
}

// Everything that lies on a bench, and nothing is left there.
export function clearBench(world, s) {
  const all = {}, add = (o) => { for (const [id, n] of Object.entries(o)) if (n > 0) all[id] = (all[id] || 0) + n; };
  if (s.work) { s.work.jobs.forEach((j) => add(unfinished(j))); add(s.work.out); }
  delete s.work; world.benchHands.delete(s.id);
  return all;
}
// The bench is gone: it lies on the ground (StructMap.delete).
export function spillBench(world, s) {
  const all = Object.entries(clearBench(world, s));
  if (world.sim) { if (all.length) world.sim.spill(s.x, s.z, all, s.y); } else for (const [id, n] of all) world.dropFrom(s, id, n);
}

// For the browsers: the benches with something on them.
export function netBenches(world) {
  const list = [];
  for (const s of world.structures.values()) {
    if (!s.work) continue;
    const job = s.work.jobs[0], out = Object.entries(s.work.out);
    list.push({
      id: s.id,
      ...(job ? { item: job.gives[0], name: job.name, n: Math.min(job.done + 1, job.count), count: job.count, points: +job.points.toFixed(1), work: job.work, by: workersAt(world, s).map((id) => { const o = world.humans.get(id); return o.username || o.name; }) } : {}),
      ...(out.length ? { out } : {}),
    });
  }
  return list;
}
