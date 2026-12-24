// What somebody keeps of what they lived through, and what they conclude from it. Pure: lists in,
// lists out. A memory weighs 1 to 10 by its kind; the light and old ones go first, and what a mind is
// told is picked by weight, age and who is concerned. A conviction is one sentence drawn from the
// heaviest memories at night: about a person, the place or oneself.

export const KEEP = 24, BELIEFS = 5;
export const HEAVY = 6; // from this weight on something is worth a thought at night
// A new event people should remember gets its weight here (and what it does to the mood in feelings.js).
export const KIND_WEIGHT = {
  leaderDied: 8, friendDied: 10, died: 7, banished: 8, promiseBroken: 8, ran: 8, leftAlone: 9, stolen: 6, saved: 8, promiseKept: 6, forgiven: 6, ownPanic: 7,
  denied: 5, elected: 5, punished: 6, reported: 6, refused: 3, hungry: 5, group: 4, helped: 4, rule: 4, heard: 4, voted: 2, other: 3,
};

// `from`: heard from somebody, not lived through. `lie`: it is not so; only the code knows, never the prompt.
export function makeMemory(text, { day, kind = 'other', w = KIND_WEIGHT[kind] ?? KIND_WEIGHT.other, about = [], from = null, lie = false }) {
  return { day, text, kind, w: Math.max(1, Math.min(10, w)), about: [...about], ...(from ? { from } : {}), ...(lie ? { lie: true } : {}) };
}
// Memories of a save from before they weighed anything.
export const tidy = (list) => (list || []).map((m) => (m.w ? m : { ...m, kind: 'other', w: 4, about: m.about || [] }));

const fade = (m, day) => m.w - Math.max(0, day - m.day) * (m.w >= 8 ? 0.15 : 0.6);
export function remember(list, memory) {
  const same = list.findIndex((m) => m.text === memory.text && m.from === memory.from);
  if (same >= 0) list.splice(same, 1); // the same again: once, and fresh
  list.push(memory);
  while (list.length > KEEP) { // never the newest: it has not had its day yet
    let k = 0;
    for (let i = 1; i < list.length - 1; i++) if (fade(list[i], memory.day) < fade(list[k], memory.day)) k = i;
    list.splice(k, 1);
  }
  return list;
}
// The n that matter now, in the order they happened.
export function pickMemories(h, { day, about = [], n = 6 }) {
  const score = (m) => m.w - 0.4 * Math.max(0, day - m.day) + (m.about.some((x) => about.includes(x)) ? 3 : 0);
  const best = new Set((h.memory || []).map((m, i) => [score(m), i]).sort((a, b) => b[0] - a[0] || b[1] - a[1]).slice(0, n).map(([, i]) => i));
  return (h.memory || []).filter((_, i) => best.has(i));
}
export const tell = (m) => `day ${m.day}: ${m.from ? `${m.from} told you: ` : ''}${m.text}`;

// ---- convictions ----

export function holdConviction(h, c) {
  const l = (h.convictions ||= []), same = l.findIndex((x) => x.about === c.about);
  if (same >= 0) l.splice(same, 1);
  l.push(c);
  if (l.length > BELIEFS) l.shift();
  return c;
}
// The heaviest thing of the day that has passed (or of the night after it) nobody thought about yet.
export function heaviest(h, day) {
  return (h.memory || []).filter((m) => m.w >= HEAVY && m.day >= day && !m.thought).sort((a, b) => b.w - a.w)[0] || null;
}
const DRAW = {
  ran: (x) => [x, `${x} runs when it counts`, -1], leftAlone: (x) => [x, `${x} will not be there when they come`, -1], saved: (x) => [x, `you can count on ${x}`, 1],
  promiseKept: (x) => [x, `${x} keeps their word`, 1], promiseBroken: (x) => [x, `${x}'s word is worth nothing`, -1], forgiven: (x) => [x, `${x} and you can start again`, 1],
  punished: (x) => [x, `${x} is harder than they need to be`, -1], reported: (x) => [x, `${x} talks about others behind their backs`, -1], stolen: (x) => [x, `${x} takes what is not theirs`, -1],
};
const PLACE = {
  friendDied: 'this place takes the ones you care about', died: 'anybody can be gone by tomorrow', leaderDied: 'nobody can promise you safety here', banished: 'whoever does not fit in here has to go', stolen: 'one of you takes from the others',
};
// Without a model: a sentence by the kind of what happened, or null after a quiet day.
export function convictionFrom(h, day) {
  const m = heaviest(h, day);
  if (!m) return null;
  if (m.kind === 'ownPanic') return { about: 'self', text: 'you cannot trust your own nerve', sign: -1, day };
  const who = m.about.find((x) => x !== h.name), d = who && DRAW[m.kind]?.(who);
  if (d) return { about: d[0], text: d[1], sign: d[2], day };
  return { about: 'place', text: PLACE[m.kind] || 'nothing here can be taken for granted', sign: PLACE[m.kind] ? -1 : 0, day };
}
