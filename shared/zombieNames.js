// Zombie-flavoured handles for the horde lobby chat. Generated locally and
// deterministically from the zombie id — asking the model for names would
// double the calls per wave and buy nothing but latency.

const FIRST = [
  'Grog', 'Mold', 'Gnash', 'Rott', 'Sludge', 'Crunch', 'Grum', 'Vile', 'Hoarse',
  'Bleak', 'Drool', 'Murk', 'Scab', 'Gore', 'Slack', 'Twitch', 'Lurch', 'Wretch',
  'Grist', 'Pallor', 'Husk', 'Grime', 'Maggot', 'Bloat', 'Chomp', 'Snarl',
  'Shamble', 'Creak', 'Fester', 'Groan', 'Marrow', 'Gristle',
];

const LAST = [
  'jaw', 'gut', 'tooth', 'claw', 'bone', 'mouth', 'skull', 'finger', 'spine',
  'eye', 'gullet', 'knuckle', 'rib', 'tongue', 'nail', 'heel',
];

const TITLES = [
  'the Unfed', 'the Damp', 'the Patient', 'the Loud', 'the Slow', 'the Chewer',
  'the First', 'the Hollow', 'the Grinning', 'the Uphill', 'the Stubborn',
];

// Leaders get a rank instead of a suffix so they read as distinct in the chat.
const LEADER_RANKS = [
  'Warlord', 'Elder', 'Prime', 'Herald', 'Butcher', 'Overseer', 'Marshal', 'Matron',
];

// FNV-1a — small, stable, and identical between server restarts for a given id.
function hash(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export function zombieName(seedStr) {
  const h = hash(String(seedStr));
  const first = FIRST[h % FIRST.length];
  const last = LAST[(h >>> 5) % LAST.length];
  // roughly a third get a title instead of a compound surname
  if ((h >>> 11) % 3 === 0) return `${first} ${TITLES[(h >>> 13) % TITLES.length]}`;
  return `${first}${last}`;
}

export function leaderName(seedStr) {
  const h = hash(`leader:${seedStr}`);
  return `${FIRST[h % FIRST.length]} the ${LEADER_RANKS[(h >>> 7) % LEADER_RANKS.length]}`;
}
