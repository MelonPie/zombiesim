// What an invention of the long time simulation can do. A definition (made by
// server/longsim/ideas.js, clamped there) is plain data built from the effects in FX.
// "Apply globally" on /longsim puts it into the normal game as well: `install` adds it to
// the recipes, on the server and, through WELCOME, on every client.

import { ITEMS } from './items.js';
import { WEAPONS } from './constants.js';
import { BUILD_RECIPES, CRAFT_RECIPES } from './recipes.js';

// effect -> the one number it has: [key, least, most]; where it stands; how many at most.
// `what` is told to the models, `game` is what it does for players in the normal game.
export const FX = {
  barrier: { num: ['hp', 60, 320], kind: 'structure', on: 'front', max: 14, what: 'a low obstacle in front of the wall that zombies have to chew through', game: 'low: they chew, you shoot over it' },
  trap: { num: ['damage', 2, 7], kind: 'structure', on: 'front', max: 16, what: 'hurts zombies that walk over it, wears out', game: 'hurts zombies that walk over it' },
  decoy: { num: ['hp', 80, 260], kind: 'structure', on: 'front', max: 2, what: 'draws some of the zombies away from people until it is torn down', game: 'draws zombies nearby to itself' },
  light: { num: ['radius', 7, 14], kind: 'structure', max: 5, what: 'lights up the yard at night', game: 'light without a generator' },
  storage: { num: ['room', 40, 130], kind: 'structure', max: 5, what: 'stores things', game: 'refill ammunition from the shared stash; survivors help themselves' },
  cook: { num: ['bonus', 10, 40], kind: 'structure', max: 1, what: 'food fills people up more (percent)', game: 'food eaten nearby fills and heals more' },
  water: { num: ['bonus', 10, 50], kind: 'structure', max: 1, what: 'strawberry beds grow faster (percent)', game: 'gardens nearby grow faster' },
  alarm: { num: ['seconds', 6, 25], kind: 'structure', max: 1, what: 'earlier warning before an attack', game: 'warns when zombies come near' },
  heal: { num: ['rate', 0.1, 0.6], kind: 'structure', max: 1, what: 'people inside the walls heal faster (health per second)', game: 'wounds nearby heal by themselves' },
  comfort: { num: ['bonus', 10, 40], kind: 'structure', max: 1, what: 'people sleep better (percent)', game: 'whoever rests nearby heals slowly' },
  workshop: { num: ['bonus', 10, 40], kind: 'structure', max: 1, what: 'crafting goes faster (percent)', game: 'crafting nearby takes less material' },
  // ---- things to hold, wear, eat and drink from ----
  jar: { num: ['cups', 1, 3], kind: 'item', want: 6, what: 'a jar, bottle or jug kept in the stores: filled while the rain barrels are full, drunk from when they are empty (cups of water each)', game: 'fill it at a rain barrel, drink it anywhere' },
  canteen: { num: ['cups', 1, 3], kind: 'item', wear: true, what: 'whoever carries it takes water along and drinks on the way (cups)', game: 'fill it at a rain barrel, drink it anywhere' },
  carry: { num: ['units', 6, 16], kind: 'item', wear: true, what: 'whoever wears it carries more', game: 'you bring home more material' },
  tool: { num: ['bonus', 10, 35], kind: 'item', wear: true, what: 'whoever has it chops, builds and repairs faster (percent)', game: 'you break blocks faster' },
  armor: { num: ['bonus', 10, 30], kind: 'item', wear: true, what: 'whoever wears it is hurt less by bites (percent)', game: 'bites hurt less' },
  boots: { num: ['bonus', 5, 20], kind: 'item', wear: true, what: 'shoes, skis, anything to walk with: whoever wears it is faster on foot (percent)', game: 'you walk faster' },
  sight: { num: ['bonus', 10, 35], kind: 'item', wear: true, what: 'a sling, a sight, a glove: steadier hand when shooting (percent)', game: 'your shots do more damage' },
  edge: { num: ['bonus', 10, 30], kind: 'item', wear: true, what: 'a whetstone, a better grip: hits harder with bat and knife (percent)', game: 'your blows do more damage' },
  lamp: { num: ['metres', 3, 8], kind: 'item', wear: true, what: 'a light to carry: sees further at night (metres)', game: 'works as a flashlight' },
  medicine: { num: ['hp', 10, 45], kind: 'item', what: 'heals the one who takes it', game: 'heals you' },
  meal: { num: ['food', 20, 55], kind: 'item', what: 'a meal', game: 'fills you up, and heals' },
  rest: { num: ['points', 10, 35], kind: 'item', what: 'to sit or lean on for a moment: somebody tired feels better', game: 'a short rest heals a little' },
  weapon: { num: ['damage', 14, 34], kind: 'item', what: 'a melee weapon', game: 'a melee weapon' },
};

// What stands there once it is built: the fields of a placed structure, in every mode.
export function recordOf(d) {
  const low = FX[d.effect].on === 'front', hp = d.effect === 'barrier' || d.effect === 'decoy' ? d.num : 100;
  return {
    idea: d.id, name: d.name, look: d.look, effect: d.effect, num: d.num, hp, maxHp: hp,
    ...(d.effect === 'trap' ? { hurts: d.num, walk: true } : {}), ...(low ? { high: 1 } : {}),
  };
}

// The same for the normal game, in the terms of shared/yard.js.
export function gameFx(d) {
  switch (d.effect) {
    case 'water': return { grow: d.num };
    case 'heal': return { heal: Math.min(0.35, d.num) };
    case 'comfort': return { heal: +(d.num / 150).toFixed(2) };
    case 'cook': return { cook: d.num };
    case 'workshop': return { cheaper: Math.round(d.num * 0.6) };
    case 'alarm': return { alarm: d.num };
    case 'storage': return { refill: 1 };
    case 'light': return { light: 1 };
    case 'decoy': return { lure: 1 };
    default: return {};
  }
}

// Make an item known: its name, and what it does in somebody's hand.
export function itemOf(d) {
  const eat = { medicine: d.num, meal: Math.round(d.num * 0.3), rest: Math.round(d.num * 0.4) }[d.effect];
  const cups = d.effect === 'jar' || d.effect === 'canteen' ? d.num : 0;
  ITEMS[d.id] ||= {
    id: d.id, name: d.name, color: 0xffb74d, fx: { [d.effect]: d.num },
    ...(d.effect === 'weapon' ? { category: 'weapon', stack: 1, weapon: d.id }
      : eat ? { category: 'consumable', stack: 10, heal: eat, ...(d.effect === 'meal' ? { feeds: d.num } : {}), ...(d.effect === 'rest' ? { useTime: 3, keep: true } : {}) }
        : cups ? { category: 'consumable', stack: 1, cups: Math.round(cups), heal: 10 } : { category: 'tool', stack: 1 }),
  };
  if (d.effect === 'weapon') WEAPONS[d.id] ||= { name: d.name, type: 'melee', damage: d.num, cooldown: +(0.35 + d.num * 0.012).toFixed(2), range: 1.8, blockDamage: 5, look: d.num > 22 ? 'bat' : 'knife' };
  return ITEMS[d.id];
}

// ---- in every mode ----

// What only the settlement has is paid with something the normal game knows.
const INSTEAD = { glass: 'plastic', seed: 'food', sapling: 'wood', strawberry: 'food' };
const priceOf = (cost) => { const c = {}; for (const [id, n] of Object.entries(cost)) { const k = INSTEAD[id] || id; c[k] = (c[k] || 0) + n; } return c; };

// How long one works on it: by how much material goes into it.
export const workOf = (cost) => Math.min(60, Math.max(20, 5 * Object.values(cost).reduce((n, q) => n + q, 0)));

const installed = new Map();
export const installedDefs = () => [...installed.values()];
export function install(defs) {
  for (const d of defs || []) {
    if (!d?.id?.startsWith('idea_') || !Object.hasOwn(FX, d.effect)) continue;
    installed.set(d.id, d);
    const base = { label: d.name, cost: priceOf(d.cost), about: FX[d.effect].game, def: d };
    if (d.kind === 'structure') BUILD_RECIPES[d.id] = { ...base, structure: 'idea', footprint: { w: 1, d: 1 } };
    else { itemOf(d); CRAFT_RECIPES[d.id] = { ...base, output: { item: d.id, qty: 1 }, requiresBench: true, work: workOf(base.cost) }; }
  }
}
// Not to be made any more. What exists keeps working.
export function uninstall(id) { if (installed.delete(id)) { delete BUILD_RECIPES[id]; delete CRAFT_RECIPES[id]; } }
