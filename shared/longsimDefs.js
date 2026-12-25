// The numbers and recipes of the long time simulation (/longsim). Kept apart from the
// game's own recipes and loot on purpose: nothing in here reaches the normal game.

import { ITEMS } from './items.js';
import { CRAFT_RECIPES, BUILD_RECIPES } from './recipes.js';
import { BARREL } from './yard.js';

export const SIM = {
  DAY: 900, // s of one day and night
  START: 0.27, // phase a run opens at: just after sunrise
  DUSK: 0.75, DAWN: 0.25, // phases
  CREW: 4,
  CREW_MAX: 14,
  // --- attacks ---
  FIRST: 0.82, // phase of the first attack, on day one
  NIGHT: [0.78, 0.97], // phases between which the nightly attack starts
  DAY_ATTACK: 0.3, // chance of one by daylight as well, from DAY_ATTACK_FROM on
  DAY_ATTACK_FROM: 4,
  // attacks come from TOWN.SPAWN (shared/town.js), beyond the last houses
  SIZE: 7, PER_WAVE: 2.2, MAX: 170, ALIVE: 40, // first attack, more each time, at most, at once
  // the dead in a building at the start: fewer in the houses of the centre, many where there is much to find
  LURK: { centre: [2, 4], house: [2, 4], supermarket: [10, 14], school: [13, 18], bakery: [1, 3], pharmacy: [2, 3], hardware: [2, 4], police: [4, 6], farm: [1, 3], barn: [2, 4], church: [1, 3], lodge: [0, 2], lonely: [0, 2], next: [0, 0] }, // next: the two houses beside the home
  RUNNERS: 8, BRUTES: 14, TOUGHER: 18, // attack from which they come, and from which all get tougher
  WARN: 14, WARN_WATCH: 34, // s of warning without and with somebody on watch
  LIMIT: 300, // s after which the last stragglers lose interest (the town is wide)
  NEWCOMER: 3, NEWCOMER_SHORT: 2, // waves between newcomers; the second when people died. From CREW people on only with food, water and a free bed
  // --- people ---
  HUNGER: 100 / 1350, // points a second: a day and a half from full to empty
  THIRST: 100 / 1000, // a good day without water
  TIRED: 100 / 1900, // two days without sleep is all anybody can do
  SLEEP: 100 / 250, SLEEP_FLOOR: 100 / 430,
  HEAL: 0.3, STARVE: 0.35, BLEED: 0.6, // hp a second
  BITE_BLEEDS: 0.22,
  CARRY: 26, // units
  DARK_SIGHT: 13, // m seen at night where nothing burns
  SIGHT: 38, // m seen by day
  VIEW: 0.17, // cosine of half the field of view: about 160 degrees in all
  HEAR: 5, // m: closer than that one notices whatever it is, behind or not
  HEAR_HORDE: 22, // m at which a horde is heard coming (an alarm bell adds to it). It was 14 when lamps stood all round the yard; the gardens are dark, and this gives the same warning, 31 s on average
  HEAR_GNAW: 34, // m at which they hear teeth on their own wall, asleep or not
  // --- nature ---
  GROW: 420, // s from seed to ripe
  BERRIES: [6, 9], SEED_BACK: [1, 2],
  TREE_GROW: 1100, // s from sapling to pine
  WOOD: [5, 8], SAPLING: 0.75, // what a felled pine gives; chance of a sapling, big ones two
  REFILL: 3, // containers that hold something again every morning
  DROP: 0.75, // chance that a dead zombie drops something
};

export const DRINK = 45; // thirst points in one cup of a rain barrel (shared/yard.js)
// How many people one barrel keeps going: cups it catches a day over cups a person needs.
export const PER_BARREL = (BARREL.SIM_FILL * SIM.DAY) / BARREL.CUP / ((SIM.THIRST * SIM.DAY) / DRINK);
export const FOOD = { food: 35, strawberry: 14, meat: 45 }; // hunger points; raw meat feeds nobody
// What the food in `stock` ({ id: n }) is worth, in hunger points.
export const foodPoints = (stock) => Object.entries(FOOD).reduce((n, [id, p]) => n + (stock[id] || 0) * p, 0);

// Units of room one of each takes up in a chest or on a back.
export const SIZE = { bullet: 0.1, arrow: 0.1, nails: 0.15, cloth: 0.5, glass: 0.5, seed: 0.1, bandage: 0.3, strawberry: 0.3, wood: 0.7, rawmeat: 0.5, meat: 0.5, hide: 0.5, cigarettes: 0.1 };
export const sizeOf = (id) => SIZE[id] ?? 1;
export const CHEST_ROOM = 70;

export const GROUPS = {
  food: ['food', 'strawberry', 'seed', 'meat', 'rawmeat'],
  medicine: ['bandage', 'medkit'],
  arms: ['bullet', 'arrow', 'pistol', 'rifle', 'crossbow', 'bat', 'knife', 'knuckles'],
  building: ['wood', 'nails', 'metal', 'sapling'],
  parts: ['cloth', 'plastic', 'glass', 'electronics', 'torch', 'hide', 'vest', 'cigarettes'],
};
export const groupOf = (id) => Object.keys(GROUPS).find((g) => GROUPS[g].includes(id)) || 'parts';

// What only exists here. The definitions join the item list so that they have a name.
const NEW_ITEMS = {
  glass: { name: 'Glass', category: 'material', stack: 99, color: 0xbfe3ea },
  bandage: { name: 'Bandage', category: 'consumable', stack: 10, color: 0xf2ece0 },
  seed: { name: 'Strawberry seeds', category: 'material', stack: 20, color: 0x9ccc65 },
  cigarettes: { name: 'Cigarettes', category: 'consumable', stack: 40, color: 0xe8e2d0 }, // one is one smoke
  sapling: { name: 'Sapling', category: 'material', stack: 10, color: 0x558b2f },
};
for (const [id, d] of Object.entries(NEW_ITEMS)) ITEMS[id] ||= { id, ...d };

// made at a bench, with the work of the game itself (server/bench.js)
const game = (id) => ({ name: CRAFT_RECIPES[id].label.replace(/ \(.*/, ''), cost: CRAFT_RECIPES[id].cost, gives: [CRAFT_RECIPES[id].output.item, CRAFT_RECIPES[id].output.qty], time: CRAFT_RECIPES[id].work, bench: true });
export const CRAFT = {
  bandage: { name: 'Bandages', cost: { cloth: 2 }, gives: ['bandage', 2], time: 5 },
  bullet: game('bullets'), arrow: game('arrows'), medkit: game('medkit'),
  vest: game('vest'),
  knife: game('knife'), bat: game('bat'), crossbow: game('crossbow'), pistol: game('pistol'), rifle: game('rifle'),
};

const built = (id, time, more = {}) => ({ name: BUILD_RECIPES[id].label, cost: BUILD_RECIPES[id].cost, time, ...more });
// `on`: 'ring' slots of the perimeter, 'front' the strip outside it, otherwise the yard.
export const BUILD = {
  palisade: { name: 'Palisade', cost: { wood: 2 }, time: 3.5, on: 'ring' },
  partition: { name: 'Plank wall', cost: { wood: 2, nails: 1 }, time: 4, on: 'annex' },
  loophole: { name: 'Loophole wall', cost: { wood: 2, nails: 1 }, time: 4.5, on: 'ring' },
  gate: { name: 'Gate', cost: { wood: 4, nails: 2 }, time: 7, on: 'ring' },
  barricade: { name: 'Barricade', cost: { wood: 3 }, time: 4, on: 'outer' },
  spikes: { name: 'Spike trap', cost: { wood: 3 }, time: 5, on: 'front' },
  chest: { name: 'Chest', cost: { wood: 4, nails: 2 }, time: 7, max: 14 },
  bed: { name: 'Bed', cost: { wood: 4, cloth: 2 }, time: 8, max: SIM.CREW_MAX },
  garden: { name: 'Strawberry bed', cost: { wood: 5 }, time: 9, max: 8 },
  bench: built('bench', 9, { max: 2 }),
  torch: { name: 'Torch', cost: { wood: 1, cloth: 1 }, time: 3, max: 12 },
  rainbarrel: built('rainbarrel', 9, { max: 10 }), // one is enough for one and a half (BARREL.SIM_FILL)
  tower: built('tower', 22, { max: 6 }),
  campfire: built('campfire', 9, { max: 2 }),
};

// [item, min, max, weight]
export const LOOT = {
  cupboard: [['food', 2, 4, 4], ['cloth', 2, 4, 3], ['plastic', 1, 2, 1], ['glass', 1, 3, 1.6], ['seed', 1, 2, 1.4], ['bandage', 1, 2, 1.2], ['medkit', 1, 1, 0.5]],
  fridge: [['food', 3, 6, 6], ['seed', 1, 3, 1.8], ['glass', 1, 3, 1.4], ['plastic', 1, 1, 0.5]],
  drawer: [['nails', 4, 9, 3], ['cloth', 2, 4, 3], ['electronics', 1, 2, 1], ['bullet', 6, 12, 1.4], ['seed', 1, 2, 1], ['bandage', 1, 2, 1], ['knife', 1, 1, 0.3], ['cigarettes', 3, 6, 0.25]],
  locker: [['metal', 2, 5, 3], ['bullet', 10, 22, 3], ['cloth', 1, 3, 1.5], ['nails', 3, 8, 1.5], ['medkit', 1, 1, 0.7], ['pistol', 1, 1, 0.6], ['rifle', 1, 1, 0.3], ['bandage', 1, 2, 0.8]],
  crate: [['wood', 5, 10, 4], ['metal', 2, 4, 3], ['nails', 5, 10, 3], ['sapling', 1, 2, 1]],
  toolbox: [['metal', 2, 6, 4], ['nails', 5, 12, 3], ['electronics', 1, 3, 2], ['bullet', 6, 14, 1.4]],
  // in the streets and the shops of the town (shared/town.js)
  car: [['cloth', 1, 3, 3], ['metal', 2, 4, 3], ['plastic', 1, 2, 2], ['food', 1, 3, 2], ['electronics', 1, 2, 1.5], ['bandage', 1, 2, 1], ['bullet', 4, 10, 1], ['glass', 1, 2, 1], ['cigarettes', 3, 6, 0.25]],
  shelf: [['food', 3, 6, 6], ['plastic', 1, 2, 2], ['glass', 1, 3, 1.5], ['seed', 1, 3, 1.5], ['cloth', 1, 2, 1]],
  cooler: [['food', 4, 8, 6], ['glass', 1, 3, 2], ['plastic', 1, 2, 1]],
  desk: [['cloth', 1, 3, 2], ['plastic', 1, 2, 2], ['electronics', 1, 2, 1.5], ['nails', 2, 5, 2], ['bandage', 1, 1, 0.8], ['cigarettes', 3, 6, 0.25]],
  medcab: [['bandage', 2, 4, 5], ['medkit', 1, 2, 3], ['cloth', 1, 2, 1], ['glass', 1, 2, 1]],
  gunlocker: [['bullet', 14, 30, 5], ['pistol', 1, 1, 1.4], ['rifle', 1, 1, 0.8], ['metal', 1, 3, 1]],
  sack: [['seed', 2, 5, 4], ['food', 2, 4, 3], ['sapling', 1, 3, 2], ['cloth', 1, 2, 1]],
};
export const DROPS = [
  ['cloth', 1, 2, 3.5], ['metal', 1, 2, 4], ['nails', 1, 4, 2], ['bullet', 4, 9, 3.2], ['food', 1, 2, 2],
  ['wood', 1, 3, 1], ['bandage', 1, 1, 0.9], ['seed', 1, 1, 0.7], ['electronics', 1, 1, 0.4], ['plastic', 1, 1, 0.5],
];

// Who can turn up. `skill` makes them faster at one thing and gives the model a character.
export const PEOPLE = [
  ['Greta', 'guard', 'calm, strict, thinks two days ahead'], ['Otto', 'builder', 'carpenter, grumbles, proud of straight walls'],
  ['Ilse', 'medic', 'nurse, worries about everybody but herself'], ['Klaus', 'farmer', 'gardener, patient, hopeful'],
  ['Dieter', 'scout', 'restless, jokes in the wrong moment'], ['Anna', 'crafter', 'mechanic, curious, always improving things'],
  ['Emil', 'builder', 'young, eager, a bit careless'], ['Frieda', 'farmer', 'old, knows every plant'],
  ['Jonas', 'guard', 'former soldier, few words'], ['Marta', 'crafter', 'tailor, practical'],
  ['Paul', 'scout', 'postman, knows every house'], ['Lena', 'medic', 'student, brave'],
  ['Hugo', 'builder', 'bricklayer, strong and slow'], ['Clara', 'scout', 'quick, trusts nobody at first'],
  ['Rolf', 'guard', 'hunter, patient shot'], ['Edda', 'crafter', 'clockmaker, precise'],
];
// What somebody brings along: a line of history, one strength and one burden, each from a small
// fixed set, so that nobody needs code of their own. `text` is what the models read. `skill` and `x`:
// that much faster at the work it names, on top of their trade. The rest is read where it counts
// (Sim.js, feelings.js, panic.js, politics.js).
export const STRENGTHS = {
  builder: { skill: 'builder', x: 1.15, text: 'you build faster than most' },
  crafter: { skill: 'crafter', x: 1.15, text: 'your hands are quick at the workbench' },
  medic: { skill: 'medic', x: 1.15, text: 'you dress a wound in half the time others need' },
  farmer: { skill: 'farmer', x: 1.15, text: 'you are quick at everything that grows' },
  steady: { text: 'you keep your nerve when others lose theirs' },
  eyes: { text: 'you see things further off than the others' },
  light: { text: 'you can sleep anywhere and wake up rested' },
  thrifty: { text: 'you get by on little food' },
};
export const BURDENS = {
  smoker: { text: 'without cigarettes you get low and short-tempered' },
  mourner: { text: 'a death hits you harder than the others' },
  nightmares: { text: 'you sleep badly after an attack' },
  nervous: { text: 'when they come close, fear can get the better of you' },
  lonely: { text: 'you cannot stand being alone for long' },
  grudging: { text: 'you do not forget what somebody did to you' },
};
// Not part of `trait`: that one everybody knows, this the others only learn by talking or watching.
export const PASTS = {
  Greta: { past: 'You ran the kitchen of a big school and never once ran out of anything. A colleague took the credit for years, and you have not forgotten it.', strength: 'thrifty', burden: 'grudging' },
  Otto: { past: 'You were a carpenter with a workshop of your own, and built half the roofs in your village. You smoked through every one of them.', strength: 'builder', burden: 'smoker' },
  Ilse: { past: 'You were a nurse. In the first week a patient died under your hands because you had nothing left to help with, and you still see the face.', strength: 'medic', burden: 'mourner' },
  Klaus: { past: 'You looked after the allotment gardens for most of your life. You were never one for shouting or fighting, and a sudden noise still makes your heart race.', strength: 'farmer', burden: 'nervous' },
  Dieter: { past: 'You drove lorries across half the continent and slept in the cab, with a cigarette and the radio for company.', strength: 'light', burden: 'smoker' },
  Anna: { past: 'You built up a garage with a friend, who emptied the till and left. You repaired cars alone after that and trusted nobody with the keys.', strength: 'crafter', burden: 'grudging' },
  Emil: { past: 'You were an apprentice on a building site. When it began you ran, and your little brother was not behind you when you looked round.', strength: 'builder', burden: 'nightmares' },
  Frieda: { past: 'You kept a small farm all your life. You buried your husband there, and then you had to leave the farm as well.', strength: 'farmer', burden: 'mourner' },
  Jonas: { past: 'You were a soldier and came home from two wars. You do not talk about them, but they come back at night.', strength: 'steady', burden: 'nightmares' },
  Marta: { past: 'You had a tailor shop with your flat above it, always full of children and customers. When you got home that day the street was burning and nobody was left.', strength: 'crafter', burden: 'lonely' },
  Paul: { past: 'You carried the post for most of your life and knew every dog and every doorbell. You talked to people all day long, and the silence now is the worst of it.', strength: 'eyes', burden: 'lonely' },
  Lena: { past: 'You were studying medicine and helped in an emergency ward in the first days, until there was no ward any more. You dream of the corridor.', strength: 'medic', burden: 'nightmares' },
  Hugo: { past: 'You laid bricks with your three brothers, always the four of you on one wall. You do not know where they are.', strength: 'builder', burden: 'lonely' },
  Clara: { past: 'You grew up in children\'s homes, a new one every year, and learned to watch people before you believe them.', strength: 'eyes', burden: 'grudging' },
  Rolf: { past: 'You were a forester and hunted alone, whole nights in a high seat, waiting with a cigarette in the hollow of your hand.', strength: 'steady', burden: 'smoker' },
  Edda: { past: 'You repaired clocks in a quiet room and liked it that way. Anything loud and sudden goes right through you.', strength: 'crafter', burden: 'nervous' },
};
const hashOf = (s) => { let h = 2166136261; for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
const pasts = new Map();
// Follows from the name, so nothing of it is saved. Whoever is not in the table gets one by their name.
export function pastOf(name) {
  if (Object.hasOwn(PASTS, name)) return PASTS[name];
  if (!pasts.has(name)) { const pick = (o, k) => Object.keys(o)[hashOf(`${name}:${k}`) % Object.keys(o).length]; pasts.set(name, { past: 'You came from far away and do not say much about it.', strength: pick(STRENGTHS, 's'), burden: pick(BURDENS, 'b') }); }
  return pasts.get(name);
}
export const ROLES = ['guard', 'builder', 'medic', 'farmer', 'scout', 'crafter'];
export const SIDES = ['north', 'east', 'south', 'west'];

// Day 1 starts at midnight, so a run opens on the morning of day 1.
export const dayOf = (t) => Math.floor(t / SIM.DAY + SIM.START) + 1;
export const phaseOf = (t) => (t / SIM.DAY + SIM.START) % 1;
export function clockOf(t) {
  const m = Math.floor(phaseOf(t) * 24 * 60);
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}
export const isNight = (t) => { const p = phaseOf(t); return p < SIM.DAWN - 0.01 || p > SIM.DUSK + 0.02; };
