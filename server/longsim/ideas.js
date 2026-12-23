// Things the survivors wish for that the game does not have. A wish is judged by a model
// (minds.js) and comes back as a verdict plus a definition made of the effects below and
// nothing else. shapeIdea turns that into a recipe: every number is clamped, and a price
// too low for what the thing does is raised. Generated text never becomes code.

import { FX, itemOf } from '../../shared/inventions.js';
import { preferWeapon } from '../survivorGear.js';

export { FX };
export const LOOKS = ['campfire', 'barrel', 'bell', 'sandbags', 'scarecrow', 'rack', 'table', 'tent', 'crate', 'stakes', 'wire', 'well', 'flag', 'lantern', 'smoker', 'pot', 'windmill'];
export const VALUE = { wood: 1, nails: 0.5, cloth: 1.5, metal: 2.5, plastic: 2, glass: 1.5, electronics: 4, food: 2, strawberry: 1, seed: 2, sapling: 1.5, hide: 3, meat: 2 };
export const VERDICTS = ['fits', 'far-fetched', 'overpowered'];

const clampN = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const words = (s, max) => String(s || '').replace(/[<>`{}\\]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
export const slugOf = (name) => words(name, 40).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32);

// Two names for the same thing? "rain collector" and "rainwater collector" should not both
// be built.
const STOP = new Set(['a', 'an', 'the', 'of', 'for', 'and', 'with', 'simple', 'small', 'big', 'improvised', 'makeshift', 'homemade', 'wooden', 'better', 'basic']);
const stems = (s) => new Set(slugOf(s).split('-').filter((w) => w && !STOP.has(w)).map((w) => (w.length > 3 ? w.replace(/s$/, '') : w).slice(0, 4)));
export function sameIdea(a, b) {
  const x = stems(a), y = stems(b);
  if (!x.size || !y.size) return slugOf(a) === slugOf(b);
  const both = [...x].filter((w) => y.has(w)).length;
  return both >= Math.min(x.size, y.size) && both / Math.max(x.size, y.size) >= 0.5;
}

// What the model answered -> a definition that can be trusted, or null when there is
// nothing in it the game could do.
export function shapeIdea(raw, fallbackName = '') {
  if (!raw || typeof raw !== 'object') return null;
  const name = words(raw.name || fallbackName, 32), slug = slugOf(name);
  const effect = String(raw.effect || '').toLowerCase().trim(), fx = Object.hasOwn(FX, effect) ? FX[effect] : null;
  if (!slug || !fx) return null;
  const [key, lo, hi] = fx.num;
  let v = Number(raw.amount);
  if (!Number.isFinite(v)) v = (lo + hi) / 2;
  const amount = +clampN(v, lo, hi).toFixed(2), power = (amount - lo) / (hi - lo);

  const cost = {};
  for (const [id, n] of Object.entries(raw.cost && typeof raw.cost === 'object' ? raw.cost : {})) {
    if (!Object.hasOwn(VALUE, id) || !(Number(n) > 0) || Object.keys(cost).length >= 4) continue;
    cost[id] = Math.round(clampN(Number(n), 1, 15));
  }
  if (!Object.keys(cost).length) cost.wood = 4;
  // strong things are dear, whatever the model thought
  const least = (fx.on === 'front' ? 3 : 5) + (fx.on === 'front' ? 5 : 13) * power, worth = () => Object.entries(cost).reduce((n, [id, q]) => n + q * VALUE[id], 0);
  for (let i = 0; worth() < least && i < 60; i++) {
    const id = Object.keys(cost).sort((a, b) => cost[a] * VALUE[a] - cost[b] * VALUE[b])[0];
    cost[id]++;
  }
  return {
    slug, id: `idea_${slug}`, name, kind: fx.kind, effect, [key]: amount, num: amount,
    look: LOOKS.includes(raw.look) ? raw.look : { trap: 'stakes', barrier: 'sandbags', decoy: 'scarecrow', light: 'lantern', cook: 'campfire', water: 'barrel', alarm: 'bell' }[effect] || 'crate',
    cost, time: Math.round(6 + 10 * power), on: fx.on || 'yard', max: fx.max || 99, about: words(raw.description, 160),
  };
}

// Make an item idea known to the game's own tables (names, weapons).
export function enlist(def) {
  if (def.kind !== 'item') return;
  itemOf(def);
  if (def.effect === 'weapon') preferWeapon(def.id);
}

// The book of all wishes, across runs. Entries:
// { id, name, wish, by, run, day, at, status, verdict, reason, def, made }
//   status: 'built-in' (in the settlement), 'rejected', 'approved' (in from the next run), 'reverted'
//   votes: { yes, of, list: [{ who, yes, why, model }] } since they vote
//   global: 'noted' (in every mode from the next run), 'on' (there)
//   banned: taken back by the watcher; stays in the book for good, nothing like it comes in again
export class IdeaBook {
  constructor(list = [], onChange = () => {}) { this.list = list; this.onChange = onChange; }
  find(id) { return this.list.find((e) => e.id === id) || null; }
  // Nobody voted on it and it was turned down: from before there were votes. Not shown, and
  // it may be wished for again.
  static stale(e) { return !e.banned && ((e.status === 'rejected' && !e.votes && !e.global) || e.base); }
  like(name) { return this.list.find((e) => !IdeaBook.stale(e) && (sameIdea(e.name, name) || sameIdea(e.wish?.name || '', name))) || null; }
  // Taken back by the watcher: never again, in no later run, under whatever name. A new one is
  // the same if the name says so, or if it does the same thing and looks the same.
  banned(name, def = null) {
    return this.list.find((e) => e.banned && (sameIdea(e.name, name) || sameIdea(e.wish?.name || '', name) || (def && e.def && sameIdea(e.def.name || '', name))
      || (def && e.def && e.def.effect === def.effect && e.def.look === def.look && e.def.kind === def.kind))) || null;
  }
  bannedNames() { return this.list.filter((e) => e.banned).map((e) => e.name); }
  // What a new run starts with.
  forNewRun() {
    for (const e of this.list) {
      if (e.status === 'approved' && e.def) e.status = 'built-in';
      if (e.global === 'noted' && e.def) e.global = 'on';
    }
    this.onChange();
    return this.active();
  }
  everywhere() { return this.list.filter((e) => e.global === 'on' && e.def).map((e) => e.def); }
  // Part of the game for good: not an idea to vote on or take back any more.
  base() { return this.list.filter((e) => e.base && e.def).map((e) => e.def); }
  active() { return this.list.filter((e) => e.status === 'built-in' && e.def && !e.base).map((e) => e.def); }
  add(entry) {
    let id = slugOf(entry.name) || 'idea', n = 2;
    while (this.find(id)) id = `${slugOf(entry.name)}-${n++}`;
    this.list = this.list.filter((x) => !(IdeaBook.stale(x) && sameIdea(x.name, entry.name)));
    const e = { id, made: 0, at: Date.now(), ...entry };
    this.list.push(e);
    if (this.list.length > 300) this.list.splice(this.list.findIndex((x) => x.status === 'rejected' && !x.banned), 1);
    this.onChange();
    return e;
  }
  set(id, status) {
    const e = this.find(id);
    if (!e) return null;
    e.status = status; e.changed = Date.now();
    this.onChange();
    return e;
  }
}
