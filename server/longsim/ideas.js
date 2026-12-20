// Things the survivors wish for that the game does not have. A wish is judged by a model
// (minds.js) and comes back as a verdict plus a definition made of the effects below and
// nothing else. shapeIdea turns that into a recipe: every number is clamped, and a price
// too low for what the thing does is raised. Generated text never becomes code.

import { ITEMS } from '../../shared/items.js';
import { WEAPONS } from '../../shared/constants.js';
import { preferWeapon } from '../survivorGear.js';

// effect -> the one number it has: [key, least, most], where it stands, how many at most
export const FX = {
  barrier: { num: ['hp', 60, 320], kind: 'structure', on: 'front', max: 14, what: 'a low obstacle in front of the wall that zombies have to chew through' },
  trap: { num: ['damage', 2, 7], kind: 'structure', on: 'front', max: 16, what: 'hurts zombies that walk over it, wears out' },
  decoy: { num: ['hp', 80, 260], kind: 'structure', on: 'front', max: 2, what: 'draws some of the zombies away from people until it is torn down' },
  light: { num: ['radius', 7, 14], kind: 'structure', max: 5, what: 'lights up the yard at night' },
  storage: { num: ['room', 40, 130], kind: 'structure', max: 5, what: 'stores things' },
  cook: { num: ['bonus', 10, 40], kind: 'structure', max: 1, what: 'food fills people up more (percent)' },
  water: { num: ['bonus', 10, 50], kind: 'structure', max: 1, what: 'strawberry beds grow faster (percent)' },
  alarm: { num: ['seconds', 6, 25], kind: 'structure', max: 1, what: 'earlier warning before an attack' },
  heal: { num: ['rate', 0.1, 0.6], kind: 'structure', max: 1, what: 'people inside the walls heal faster (health per second)' },
  comfort: { num: ['bonus', 10, 40], kind: 'structure', max: 1, what: 'people sleep better (percent)' },
  workshop: { num: ['bonus', 10, 40], kind: 'structure', max: 1, what: 'crafting goes faster (percent)' },
  carry: { num: ['units', 6, 16], kind: 'item', wear: true, what: 'whoever wears it carries more' },
  tool: { num: ['bonus', 10, 35], kind: 'item', wear: true, what: 'whoever has it chops, builds and repairs faster (percent)' },
  armor: { num: ['bonus', 10, 30], kind: 'item', wear: true, what: 'whoever wears it is hurt less by bites (percent)' },
  medicine: { num: ['hp', 10, 45], kind: 'item', what: 'heals the one who takes it' },
  meal: { num: ['food', 20, 55], kind: 'item', what: 'a meal' },
  rest: { num: ['points', 10, 35], kind: 'item', what: 'to sit or lean on for a moment: somebody tired feels better' },
  weapon: { num: ['damage', 14, 34], kind: 'item', what: 'a melee weapon' },
};
export const LOOKS = ['campfire', 'barrel', 'bell', 'sandbags', 'scarecrow', 'rack', 'table', 'tent', 'crate', 'stakes', 'wire', 'well', 'flag', 'lantern', 'smoker', 'pot', 'windmill'];
export const VALUE = { wood: 1, nails: 0.5, cloth: 1.5, metal: 2.5, plastic: 2, electronics: 4, food: 2, strawberry: 1, seed: 2, sapling: 1.5 };
export const VERDICTS = ['fits', 'far-fetched', 'overpowered'];

const clampN = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const words = (s, max) => String(s || '').replace(/[<>`{}\\]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
export const slugOf = (name) => words(name, 40).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32);

// Two names for the same thing? "rain collector" and "rainwater collector" should not both
// be built.
const STOP = new Set(['a', 'an', 'the', 'of', 'for', 'and', 'with', 'simple', 'small', 'big', 'improvised', 'makeshift', 'homemade', 'wooden', 'better', 'basic']);
const stems = (s) => new Set(slugOf(s).split('-').filter((w) => w && !STOP.has(w)).map((w) => w.slice(0, 4)));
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
  ITEMS[def.id] ||= { id: def.id, name: def.name, category: def.effect === 'weapon' ? 'weapon' : 'consumable', stack: def.effect === 'weapon' ? 1 : 10, color: 0xffb74d, ...(def.effect === 'weapon' ? { weapon: def.id } : {}) };
  if (def.effect === 'weapon') {
    WEAPONS[def.id] ||= { name: def.name, type: 'melee', damage: def.num, cooldown: +(0.35 + def.num * 0.012).toFixed(2), range: 1.8, blockDamage: 5, look: def.num > 22 ? 'bat' : 'knife' };
    preferWeapon(def.id);
  }
}

// The book of all wishes, across runs. Entries:
// { id, name, wish, by, run, day, at, status, verdict, reason, def, made }
//   status: 'built-in' (in the game), 'rejected', 'approved' (in from the next run), 'reverted'
export class IdeaBook {
  constructor(list = [], onChange = () => {}) { this.list = list; this.onChange = onChange; }
  find(id) { return this.list.find((e) => e.id === id) || null; }
  like(name) { return this.list.find((e) => sameIdea(e.name, name) || sameIdea(e.wish?.name || '', name)) || null; }
  // What a new run starts with.
  forNewRun() {
    for (const e of this.list) if (e.status === 'approved' && e.def) e.status = 'built-in';
    this.onChange();
    return this.active();
  }
  active() { return this.list.filter((e) => e.status === 'built-in' && e.def).map((e) => e.def); }
  add(entry) {
    let id = slugOf(entry.name) || 'idea', n = 2;
    while (this.find(id)) id = `${slugOf(entry.name)}-${n++}`;
    const e = { id, made: 0, at: Date.now(), ...entry };
    this.list.push(e);
    if (this.list.length > 300) this.list.splice(this.list.findIndex((x) => x.status === 'rejected'), 1);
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
