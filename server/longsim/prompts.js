// The words of the long time simulation: what each mind is asked and how its answer is
// read. Pure. Whatever comes back, a parser returns something usable or null, and null
// means the autopilot decides.

import { BUILD, CRAFT, SIDES, ROLES } from '../../shared/longsimDefs.js';
import { clampWords, stripName } from '../hordePlans.js';
import { FOCUS } from './autopilot.js';
import { FX, LOOKS, VALUE, VERDICTS } from './ideas.js';
import { kindOf } from './jobs.js';

const costText = (c) => Object.entries(c).map(([id, n]) => `${n} ${id}`).join(' + ');
const line = (s, words = 24, chars = 170) => clampWords(String(s || '').replace(/[<>]/g, ''), words, chars);

// The first JSON object in a text, however it was wrapped.
export function readJson(raw) {
  const s = String(raw || '').replace(/<think>[\s\S]*?<\/think>/gi, '');
  const from = s.indexOf('{');
  if (from < 0) return null;
  for (let to = s.lastIndexOf('}'); to > from; to = s.lastIndexOf('}', to - 1)) {
    try { const o = JSON.parse(s.slice(from, to + 1)); return o && typeof o === 'object' && !Array.isArray(o) ? o : null; } catch { /* shorter */ }
  }
  return null;
}

export function catalogue(ideas = []) {
  return [
    'BUILD (what: material): ' + Object.entries(BUILD).map(([id, r]) => `${id} (${costText(r.cost)})`).join(', '),
    'CRAFT: ' + Object.entries(CRAFT).map(([id, r]) => `${id}${r.gives[1] > 1 ? ` x${r.gives[1]}` : ''} (${costText(r.cost)})`).join(', '),
    ideas.length ? 'YOUR OWN INVENTIONS: ' + ideas.map((d) => `${d.name} (${d.kind === 'item' ? 'craft' : 'build'}, ${costText(d.cost)}): ${FX[d.effect].what}`).join('; ') : '',
  ].filter(Boolean).join('\n');
}

export const LEADER_SYSTEM = [
  'You lead a few survivors in a small settlement among zombies. It has to last for weeks, so you plan days ahead: food that grows back, rain barrels so that nobody dies of thirst, a closed wall with loopholes to shoot through, traps where attacks come from, ammunition, beds, tidy stores, replanted trees.',
  'Your people know their trade. They look after their own hunger, thirst, sleep and wounds, and always find something useful to do. You set the direction and give the jobs that matter most.',
  'Answer with ONE JSON object and nothing else:',
  '{"thinking":"1-2 sentences: what matters most now and why",',
  '"say":"what you tell the group, at most 18 words","goal":"the current goal, at most 8 words",',
  `"focus":[up to 3 of: ${Object.keys(FOCUS).join(', ')}],`,
  '"jobs":[{"who":"NAME","do":"build|repair|reinforce|craft|chop|planttree|plant|loot|collect|guard|organize|demolish|annex","what":"id from the lists","where":"north|east|south|west or house number","count":1,"why":"at most 8 words"}],',
  `"roles":{"NAME":"${ROLES.join('|')}"},`,
  '"wish":null or {"name":"one thing that is NOT in your lists but would really help","purpose":"what it does","materials":["wood"]}}',
  'You only know what your people have seen: houses as they found them, things they saw lying around. Somebody has to go and look.',
  'Rules: at most one job per person, only for people without a job from you. Only use ids from the lists and material you have.',
  'Never send anybody out (loot, chop, collect) at night or shortly before an attack is expected. Attacks come almost every night after dark.',
  'A wish must be something people could knock together from scrap. No vehicles, no electronics wonders, no miracle weapons. Usually the answer is null.',
].join('\n');

export const leaderPrompt = (name, report, refused, reason) => [
  `You are ${name}.${reason ? ` Why you are thinking again now: ${reason}.` : ''}`, report,
  refused.length ? `YOUR LAST ORDERS THAT DID NOT WORK:\n${refused.slice(-5).map((r) => `- ${r}`).join('\n')}` : '', 'Your decision as JSON:',
].filter(Boolean).join('\n');

export function parseLeader(raw, names) {
  const o = readJson(raw);
  if (!o) return null;
  const who = (n) => names.find((x) => x.toLowerCase() === String(n || '').trim().toLowerCase());
  const jobs = (Array.isArray(o.jobs) ? o.jobs : []).slice(0, 12).map((j) => {
    const name = who(j?.who), kind = kindOf(j?.do);
    if (!name || !kind || ['sleep', 'eat', 'drink', 'refresh', 'filljars', 'rest', 'store', 'gear'].includes(kind)) return null;
    const what = j.what == null ? null : String(j.what).slice(0, 40), where = j.where == null ? null : String(j.where).toLowerCase().slice(0, 20);
    return { who: name, do: kind, what, where: SIDES.find((s) => where?.includes(s)) || where, count: Math.max(1, Math.min(6, Math.round(+j.count) || 1)), why: line(j.why, 10, 80) };
  }).filter(Boolean);
  const roles = {};
  for (const [n, r] of Object.entries(o.roles && typeof o.roles === 'object' ? o.roles : {})) if (who(n) && ROLES.includes(r)) roles[who(n)] = r;
  const out = { thinking: line(o.thinking, 60, 400), say: line(o.say), goal: line(o.goal, 10, 80), focus: (Array.isArray(o.focus) ? o.focus : []).map((f) => String(f).toLowerCase()).filter((f) => FOCUS[f]).slice(0, 3), jobs, roles, wish: parseWish(o.wish) };
  return out.say || out.goal || jobs.length ? out : null;
}

export function parseWish(w) {
  if (!w || typeof w !== 'object' || !line(w.name, 6, 40)) return null;
  if (/^(none|null|nothing|n\/a)$/i.test(String(w.name).trim())) return null;
  return { name: line(w.name, 6, 40), purpose: line(w.purpose, 24, 160), materials: (Array.isArray(w.materials) ? w.materials : []).map((m) => String(m).slice(0, 20)).slice(0, 5) };
}

// ---- everybody else ----

export const MEMBER_SYSTEM = [
  'You are a survivor in a small settlement among zombies. You choose your own next job from a list.',
  'Think of what the group needs, what you are good at and what the leader wants. Answer with ONE line and nothing else:',
  'NUMBER|WHAT YOU SAY',
  'NUMBER is the job you pick. WHAT YOU SAY is at most 14 words of plain spoken English: why you do it, in your own voice.',
  'Example: 2|If that gap stays open tonight we are all supper. Hand me the nails.',
].join('\n');
export const memberPrompt = (p, options) => [
  `You are ${p.name}, ${p.trait}. Your trade: ${p.role}.${p.state ? ` You feel: ${p.state}.` : ''}`,
  p.goal ? `The leader wants: ${p.goal}` : '', p.now, 'JOBS:', ...options.map((o, i) => `${i + 1}. ${o}`), 'One line only.',
].filter(Boolean).join('\n');
export function parseMember(raw, n, name = '') {
  for (const l of String(raw || '').split('\n').reverse()) {
    const m = /^\W*(\d{1,2})\W*\|(.+)$/.exec(l.trim());
    if (m && +m[1] >= 1 && +m[1] <= n) return { pick: +m[1] - 1, text: stripName(line(m[2], 18, 120), name) };
  }
  const bare = /^\W*(\d{1,2})\b/.exec(String(raw || '').trim());
  return bare && +bare[1] >= 1 && +bare[1] <= n ? { pick: +bare[1] - 1, text: '' } : null;
}

// In the evening around the fire: what is missing?
export const FIRE_SYSTEM = [
  'You are a survivor in a small settlement among zombies, sitting with the others in the evening. Say what is on your mind, or propose ONE thing the group should make that is not in the lists.',
  'Answer with ONE JSON object and nothing else: {"say":"at most 20 words, in your own voice","wish":null or {"name":"","purpose":"","materials":["wood"]}}',
  'Think of small ITEMS as well as of things to build: what one carries, wears, eats, drinks from, stores something in, works or fights with. Glass jars to keep water, a canteen, better shoes, a sling for the rifle.',
  'A wish must be something people could knock together from scrap and that solves a problem you really have. The others will vote on it, and they only want what nothing else does yet. If nothing is missing, wish is null.',
].join('\n');

// ---- the vote ----

export const VOTE_SYSTEM = [
  'You are a survivor in a small settlement among zombies. Somebody proposes to make something new, and everybody votes. Three quarters have to be for it.',
  'Vote yes if it would help you or the group with a problem you really have. Vote no if something you have does the same already, if it is not worth the material, or if it is a silly idea. Think for yourself, with your own trade and character.',
  'Answer with ONE line and nothing else: YES|WHY or NO|WHY. WHY is at most 12 words in your own voice.',
].join('\n');
export function parseVote(raw, name = '') {
  for (const l of String(raw || '').replace(/<think>[\s\S]*?<\/think>/gi, '').split('\n').reverse()) {
    const m = /^\W*(yes|no)\b\W*(.*)$/i.exec(l.trim());
    if (m) return { yes: m[1].toLowerCase() === 'yes', why: stripName(line(m[2], 16, 110), name) };
  }
  return null;
}
export function parseFire(raw, name) {
  const o = readJson(raw);
  return o ? { say: stripName(line(o.say), name), wish: parseWish(o.wish) } : null;
}
export const DIARY_SYSTEM = 'You keep the diary of a small settlement of survivors among zombies. Write the entry for the day that just ended: 2 or 3 short, plain sentences in the first person, about what mattered: who did what, what was lost, what worries you. No headings, no quotes, no numbers unless they matter.';

// ---- the other side ----

export const TACTICS = ['rush', 'breach', 'swarm', 'split', 'surround'];
export const WARLORD_SYSTEM = [
  'You are the leader of a zombie horde. Every night you attack the same settlement and you remember what worked.',
  'Answer with ONE line and nothing else: SIDE|SECOND SIDE|TACTIC|WORDS',
  `SIDE and SECOND SIDE: ${SIDES.join(', ')}. TACTIC:`,
  'rush = straight at the gate or the first gap; breach = everybody chews at the weakest piece of wall; swarm = gather out of range, then come all at once;',
  'split = half on each of the two sides; surround = from everywhere.',
  'WORDS: what you growl at your horde, at most 12 words. Do not attack where you failed last time unless it got weaker.',
  'Example: west|east|split|They all stand in the south. Let them.',
].join('\n');
export function parseWarlord(raw) {
  for (const l of String(raw || '').split('\n').reverse()) {
    const p = l.split('|').map((x) => x.trim());
    if (p.length < 4) continue;
    const word = (s, list) => list.find((x) => s.toLowerCase().replace(/[^a-z]/g, '') === x);
    const side = word(p[0], SIDES), tactic = word(p[2], TACTICS);
    if (side && tactic) return { side, second: word(p[1], SIDES) || null, tactic, text: line(p.slice(3).join(' '), 14, 100) || 'Go.' };
  }
  return null;
}

export const BATTLE_SYSTEM = [
  'You command survivors while zombies attack your settlement. Decide where they fight.',
  'Answer with ONE line and nothing else: STANCE|WORDS',
  'STANCE: walls = everybody at the loopholes of the outer wall; house = fall back and shoot from the windows of the house.',
  'Fall back only when the wall is broken and they are inside. WORDS: what you shout, at most 10 words.',
  'Example: walls|East side, hold! Aim for the heads!',
].join('\n');
export function parseBattle(raw, name) {
  for (const l of String(raw || '').split('\n').reverse()) {
    const m = /^\W*(walls|house)\W*\|(.+)$/i.exec(l.trim());
    if (m) return { stance: m[1].toLowerCase(), text: stripName(line(m[2], 12, 80), name) };
  }
  return null;
}

// ---- the judge of wishes ----

export const JUDGE_SYSTEM = [
  'You are the game master of a grounded zombie survival game (present day, village, hand tools, scrap). A survivor wants to make something the game does not have. Decide whether it fits and translate it into the game.',
  'Verdict: "fits" = people in such a village could knock it together and it helps a little. "far-fetched" = not possible there (vehicles, robots, radio networks, chemistry labs, magic) or nothing in this game it could do. "overpowered" = it would take the danger out of the game (automatic weapons, unlimited ammunition, things that kill a whole horde).',
  'Whatever the verdict, also give the closest modest version that could exist. Choose exactly ONE effect:',
  ...Object.entries(FX).map(([k, f]) => `${k}: ${f.what}; amount = ${f.num[0]} ${f.num[1]}-${f.num[2]}`),
  `look is one of: ${LOOKS.join(', ')}. cost uses only: ${Object.keys(VALUE).join(', ')}; 2-4 materials that such a thing would really be made of, 1-12 of each.`,
  `Answer with ONE JSON object and nothing else: {"verdict":"${VERDICTS.join('|')}","reason":"at most 20 words","name":"at most 4 words","effect":"","amount":0,"look":"","cost":{"wood":4},"description":"one sentence: what it is and how it works"}`,
].join('\n');
export const judgePrompt = (wish, have) => `WISH: ${wish.name}\nPURPOSE: ${wish.purpose || 'not said'}\nMATERIALS THEY THOUGHT OF: ${wish.materials.join(', ') || 'not said'}\nALREADY IN THE GAME: ${have}\nPick the effect by what the thing really does, not by what is missing.`;
export function parseJudge(raw) {
  const o = readJson(raw);
  if (!o) return null;
  const v = VERDICTS.find((x) => String(o.verdict || '').toLowerCase().includes(x));
  return v ? { ...o, verdict: v, reason: line(o.reason, 26, 200) } : null;
}
