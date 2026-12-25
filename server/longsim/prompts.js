// The words of the long time simulation: what each mind is asked and how its answer is
// read. Pure. Whatever comes back, a parser returns something usable or null, and null
// means the autopilot decides.

import { BUILD, CRAFT, SIDES, ROLES } from '../../shared/longsimDefs.js';
import { clampWords, stripName } from '../hordePlans.js';
import { FOCUS } from './autopilot.js';
import { FX, LOOKS, VALUE, VERDICTS } from './ideas.js';
import { kindOf } from './jobs.js';
import { footprintsOf, coreOf, coresOf, takenOf, maxWall, NTH } from './defence.js';
import { DEFAULT_YARD } from '../../shared/gardens.js';
import { clipToPlot, unionOutline } from '../../shared/poly.js';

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
  'You lead a few survivors in a small settlement among zombies. It has to last for weeks, so you plan days ahead: food that grows back, rain barrels so that nobody dies of thirst, a defence that holds the attacks (a wall, traps, barricades: as you think right), ammunition, beds, tidy stores, replanted trees.',
  'You live in an ordinary house in a row at a village common, with the church and a pond across the lane and the joined gardens behind the house as your ground. Round the village lies wild country, forests, a lake, a farm, a lonely house, a hunting lodge: hours away on foot, few of the dead, worth the walk in the morning.',
  'Your people know their trade. They look after their own hunger, thirst, sleep and wounds, and always find something useful to do. You set the direction and give the jobs that matter most.',
  'Answer with ONE JSON object and nothing else:',
  '{"thinking":"1-2 sentences: what matters most now and why",',
  '"say":"what you tell the group, at most 18 words","goal":"the current goal, at most 8 words",',
  `"focus":[up to 3 of: ${Object.keys(FOCUS).join(', ')}],`,
  '"jobs":[{"who":"NAME","do":"build|repair|reinforce|craft|finish|chop|clear|planttree|plant|loot|hunt|cook|collect|guard|organize|demolish|annex","what":"id from the lists","where":"north|east|south|west or house number","count":1,"why":"at most 8 words"}],',
  `"roles":{"NAME":"${ROLES.join('|')}"},`,
  '"wish":null or {"name":"one thing that is NOT in your lists but would really help","purpose":"what it does","materials":["wood"]},',
  '"punish":[] or [{"who":"NAME","how":"warning|watch|rations|disarm|banish","why":"at most 10 words"}],',
  '"replan":null or "why you want to draw a new defence plan (walls, traps, yard, order)",',
  '"rule":null or {"text":"a rule for all of you, at most 20 words","replace":null or the number of the rule it replaces,"drop":null or the number of a rule to drop},',
  '"concede":null or "NAME of somebody in a group that demands something of you, when you give in to them"}',
  'They elected you, and they follow you as far as they trust you: with little trust they refuse orders. Who refused you at least twice you may punish: warning, watch (the night on the wall), rations (half food for a day), disarm (no gun for a day), banish (they have to leave). A punishment harder than what was done costs you the trust of the others, and if most of them lose it they elect somebody else. Whoever is proven to have taken from the stores you may punish as well, step by step: a warning the first time, up to half rations the second, no gun the third, banishment only after that. Running away in fear is no crime unless all of you made a rule about it. Leading well is what keeps their trust: people alive, food, a wall that holds.',
  'Rules are what all of you agreed on, at most five; anybody may propose one and everybody has to agree, round by round. They bind you as well.',
  'Deer and rabbits live at the edges of the forests and on the meadows, and there will be no new ones. Somebody with a gun or crossbow can hunt (where: the name of the place, or null) and brings home raw meat and hide. Raw meat feeds nobody: it has to be cooked at a campfire (cook). Three hides make a leather vest that keeps teeth out.',
  'Weapons, ammunition and medkits are made at a workbench and take time there. Whoever is called away leaves the work on the bench, and anybody can go on with it (finish); two at one bench are twice as fast.',
  'You only know what your people have seen: houses as they found them, things they saw lying around. Somebody has to go and look.',
  'Rules: at most one job per person, only for people without a job from you. Only use ids from the lists and material you have.',
  'Never send anybody out (loot, hunt, chop, collect) at night or shortly before an attack is expected. Attacks come almost every night after dark.',
  'A wish must be something people could knock together from scrap. No vehicles, no electronics wonders, no miracle weapons. Usually the answer is null.',
].join('\n');

// `who`: what Minds.person says about whoever is asked; the same in every prompt of theirs
export const leaderPrompt = (who, report, refused, reason) => [
  `${who}${reason ? ` Why you are thinking again now: ${reason}.` : ''}`, report,
  refused.length ? `YOUR LAST ORDERS THAT DID NOT WORK:\n${refused.slice(-5).map((r) => `- ${r}`).join('\n')}` : '', 'Your decision as JSON:',
].filter(Boolean).join('\n');

const HOWS = ['warning', 'watch', 'rations', 'disarm', 'banish'];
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
  const punish = (Array.isArray(o.punish) ? o.punish : []).slice(0, 3).map((x) => ({ who: who(x?.who), how: HOWS.find((k) => String(x?.how || '').toLowerCase().includes(k)), why: line(x?.why, 12, 90) })).filter((x) => x.who && x.how);
  const replan = typeof o.replan === 'string' && !/^(no|none|null|false)?$/i.test(o.replan.trim()) ? line(o.replan, 30, 200) : null;
  const out = { thinking: line(o.thinking, 60, 400), say: line(o.say), goal: line(o.goal, 10, 80), focus: (Array.isArray(o.focus) ? o.focus : []).map((f) => String(f).toLowerCase()).filter((f) => FOCUS[f]).slice(0, 3), jobs, roles, wish: parseWish(o.wish), punish, replan, rule: parseRule(o.rule), concede: who(o.concede) || null };
  return out.say || out.goal || jobs.length || punish.length || replan || out.rule || out.concede ? out : null;
}

// A rule proposed in a JSON answer: a sentence, or { text, replace, drop }. Null for none.
export function parseRule(r) {
  if (r == null || r === false) return null;
  const o = typeof r === 'string' ? { text: r } : typeof r === 'object' ? r : null;
  if (!o) return null;
  const num = (x) => { const n = Math.round(+x); return n >= 1 && n <= 5 ? n : null; };
  const text = line(o.text, 25, 160).replace(/^["']|["']$/g, '');
  const drop = num(o.drop), replace = drop ? null : num(o.replace);
  if (drop) return { text: '', drop };
  if (!text || /^(none|null|nothing|no)$/i.test(text)) return null;
  return { text, replace, drop: null };
}

// ---- who leads, and how they defend the place ----

export const ELECT_SYSTEM = [
  'You are a survivor in a small settlement among zombies. Today all of you choose who leads: who gives the orders, draws the defence plan and decides on punishments. You may vote for yourself.',
  'Think of what you have seen of each of them, of your own character and of who you would follow when it is dark and they come.',
  'Answer with ONE line and nothing else: NAME|WHY. WHY is at most 14 words in your own voice.',
].join('\n');
export function parseElect(raw, names) {
  for (const l of String(raw || '').replace(/<think>[\s\S]*?<\/think>/gi, '').split('\n').reverse()) {
    const m = /^\W*([A-Za-zÄÖÜäöüß]+)\W*\|(.*)$/.exec(l.trim()), name = m && names.find((n) => n.toLowerCase() === m[1].toLowerCase());
    if (name) return { vote: name, why: line(m[2], 16, 110) };
  }
  return null;
}

// The buildings of the settlement, for the prompt (defence.js footprintsOf).
function buildingsText(fp) {
  const house = fp.find((f) => f.kind === 'house'), rooms = fp.filter((f) => f.kind.startsWith('annex'));
  return `The house stands in the middle, x ${house.x0} to ${house.x1}, z ${house.z0} to ${house.z1}, with doors at ${house.doors.map(([x, z]) => `(${x},${z})`).join(' and ')}; ${rooms.length} rooms can be added to it (up to x ${Math.min(...rooms.map((r) => r.x0))} to ${Math.max(...rooms.map((r) => r.x1))}, z ${Math.min(...rooms.map((r) => r.z0))} to ${Math.max(...rooms.map((r) => r.z1))}).`
    + takenOf(fp).map((f, i) => ` The ${NTH[i + 1]} house, which is yours as well, stands to the ${f.outer < 0 ? 'west' : 'east'} of it, x ${f.x0} to ${f.x1}, z ${f.z0} to ${f.z1}, with doors at ${f.doors.map(([x, z]) => `(${x},${z})`).join(' and ')}.`).join('');
}
// `yard`: the ground of the run (shared/gardens.js).
export function defenceSystem(yard = DEFAULT_YARD, fp = footprintsOf(yard.garden)) {
  const taken = takenOf(fp), c = coreOf(fp.filter((f) => f.kind !== 'taken')), CORE_ = { x0: Math.floor(c.x0), x1: Math.ceil(c.x1), z0: Math.floor(c.z0), z1: Math.ceil(c.z1) }, s = yard.garden === 'north' ? -1 : 1, lane = s > 0 ? 'north' : 'south';
  // a plan that works on this very plot, so that they see the shape of an answer
  const turn = (l) => JSON.stringify(l.map(([x, z]) => [x, z * s])), front = -11, back = 24;
  let corners = clipToPlot(yard.plot, [[-11, front], [18, front], [18, back], [-11, back]].map(([x, z]) => [x, z * s])); // wider behind the neighbour
  if (taken.length) corners = [18, 11].map((x) => unionOutline([clipToPlot(yard.plot, [[-11, front], [x, front], [x, 20], [-11, 20]].map(([a, z]) => [a, z * s])), ...coresOf(fp).slice(1)], yard.plot)).find(Boolean) || corners;
  const least = taken.length ? unionOutline(coresOf(fp), yard.plot) || corners : [[CORE_.x0, CORE_.z0], [CORE_.x1, CORE_.z0], [CORE_.x1, CORE_.z1], [CORE_.x0, CORE_.z1]];
  const example = `{"why":"a wall we can close, wider behind the neighbour for beds","wall":{"corners":${JSON.stringify(corners)},"sides":["all"],"gates":${turn([[3, front], [0, taken.length ? 20 : back]])},"loopholes":3},"traps":{"sides":["${lane}","east"],"rows":1},"outer":null,"gardens":${turn(taken.length ? [[-6, 17], [6, 17]] : [[-6, 19], [6, 19]])},"barrels":${turn([[-3, 15]])},"towers":[],"order":["wall ${lane}","wall","gates","gardens","traps"]}`;
  return [
  'You lead survivors among zombies and draw how your settlement is defended: where the wall runs, its gates, traps, an outer ring of barricades, where the strawberry beds, rain barrels and towers go, and in which order it is all built. Every night zombies attack, more each time.',
  'The map: metres, x grows to the east, z grows to the SOUTH (north is negative z). ' + buildingsText(fp),
  `The yard is an outline of straight runs from corner to corner, each along x or along z (no diagonals), corners on whole metres, no stretch shorter than 3 m, all the way round the buildings like a fence round a house. So the smallest one is ${JSON.stringify(least)}: yours may run along those lines or further out, never closer to the house${taken.length ? 's; all of them have to be inside' : ''}. It must stay on your own ground, the plot with the corners ${JSON.stringify(yard.plot)}; what runs off it is cut away. ${taken.length ? `On the lane side it is as wide as your houses and their strip of ground${taken.length < 2 ? ", up to the neighbour's house on the other side" : ''}; behind them,` : "Beside the house that ground is narrow, about x -11 to 11, because the neighbours' houses stand there; behind them,"} in the gardens, it widens: the lane is on the ${lane} side, the gardens are on the ${yard.garden} side. A bigger yard holds more: strawberry beds have room behind the house, from z ${17 * s} on, so an outline that ends at ${14 * s} leaves room for two at most.`,
  `A wall may run along every side of the yard ("sides":["all"]), along some of them ("sides":["north","east"]) or along none ("sides":[]): your choice. A wall keeps them out where it stands but costs wood and hands, and the first attack comes tonight: every metre is a piece of 2 wood (a loophole 2 wood and a nail, a gate 4 wood and 2 nails), at most ${maxWall(fp)} m of wall. On a side without a wall they come straight in, and the people fight from the house there. Loopholes are pieces one can shoot through.`,
  'Gates are the ways through a wall, on a walled side, not at a corner; a wall all round needs at least one. Traps are rows of spikes just outside the yard on the sides you name, or none ("sides":[]). The outer ring is low barricades 3-5 m further out on the sides you name, or null for none; it leaves a way open at each gate and in the middle of every side without a gate.',
  'What stands now and your plan leaves out (a wall, traps or barricades on a side) is torn down for half its wood back.',
  'Strawberry beds are 3 by 3 m, inside, away from the wall and the gates. The order lists steps from: wall (or wall north / wall east ...), gates, traps, outer, gardens, barrels, towers, torches, beds.',
  'Answer with ONE JSON object and nothing else:',
  '{"why":"1-2 sentences: your idea","wall":{"corners":[[x,z],...],"sides":["north","east","south","west"] or some of them or [],"gates":[[x,z],...],"loopholes":3},"traps":{"sides":["north","east"],"rows":1},"outer":{"distance":4,"sides":["all"]} or null,"gardens":[[x,z],...],"barrels":[[x,z],...],"towers":[[x,z],...],"order":["wall north","gates","gardens","traps"]}',
  `EXAMPLE of a plan that could be built here (draw your own): ${example}`,
].join('\n');
}

// At the founding: every one of them drew a plan, now all choose one (politics.js found).
export const FOUNDVOTE_SYSTEM = [
  'You are a survivor in a small settlement among zombies. Nobody leads yet. Each of you said how they would defend the place; now all of you choose which plan is built.',
  'Choose with your own character, for what you think keeps you alive. You may choose your own.',
  'Answer with ONE line and nothing else: NUMBER|WHY. WHY is at most 12 words in your own voice.',
].join('\n');
// "2|walls first" -> { pick: 1, why }; a number out of range or no number: null
export function parseFoundVote(raw, n) {
  const line = String(raw || '').split('\n').map((l) => l.trim()).find((l) => /^\W*\d+\s*\|/.test(l));
  const m = line && /^\W*(\d+)\s*\|\s*(.*)$/.exec(line), k = m ? +m[1] : 0;
  if (!m || k < 1 || k > n) return null;
  const why = m[2].replace(/[<>`*]/g, '').trim();
  return { pick: k - 1, why: /^WHY\.?$/i.test(why) ? '' : why.split(/\s+/).slice(0, 12).join(' ') };
}

export const PLANVOTE_SYSTEM = [
  'You are a survivor in a small settlement among zombies. Your leader proposes a new plan for how the place is defended, and everybody votes; half are enough.',
  'Vote for what you think keeps you alive, with your own character, and with what you think of the leader.',
  'Answer with ONE line and nothing else: YES|WHY or NO|WHY. WHY is at most 12 words in your own voice.',
].join('\n');

export const HOUSEVOTE_SYSTEM = [
  'You are a survivor in a small settlement among zombies. Somebody proposes to take over the empty house next door: search it, build a wall round both houses, then some of you move in. Everybody votes, more than half decide.',
  'It means more room and more beds, and a longer wall to build and to hold. The old wall stands until the new one is closed. Vote with your own character, for what you think is best for all of you.',
  'Answer with ONE line and nothing else: YES|WHY or NO|WHY. WHY is at most 12 words in your own voice.',
].join('\n');

export const REFUSE_SYSTEM = 'You are a survivor in a small settlement among zombies. You just refused an order of your leader. Say why, at most 14 words of plain speech in your own voice, nothing else.';

// ---- groups and rules ----

export const GROUP_SYSTEM = [
  'You are a survivor in a small settlement among zombies. You and a few others stand together against a decision of your leader, and you speak for all of you.',
  'You can DEMAND something of the leader, propose a defence plan of your own (COUNTER), or, if at least half of the settlement stands with you, call for a new election (NOCONFIDENCE).',
  'Answer with ONE line and nothing else: DEMAND|WORDS or COUNTER|WORDS or NOCONFIDENCE|WORDS. WORDS is at most 16 words, said to the leader, in your own voice.',
].join('\n');
const ACTS = { demand: 'demand', counter: 'counter', noconfidence: 'noconfidence', 'no confidence': 'noconfidence' };
export function parseGroup(raw, name = '') {
  for (const l of String(raw || '').replace(/<think>[\s\S]*?<\/think>/gi, '').split('\n').reverse()) {
    const m = /^\W*(demand|counter|no ?confidence)\b\W*(.*)$/i.exec(l.trim());
    if (m) return { act: ACTS[m[1].toLowerCase()] || 'noconfidence', text: stripName(line(m[2], 18, 130), name) };
  }
  return null;
}

// Two of them talk. Each line comes from the speaker's own model; the stance is what it changes.
export const TALK_SYSTEM = [
  'You are a survivor in a small settlement among zombies, talking to one of the others. Say your next line to them, in your own voice, out of your own past, mood and memories: short, plain, spoken words. Answer what they said. Keep apart who did what: what you remember is about whoever it names. People stumble, dodge, joke, go quiet; they do not make speeches and do not talk like a report. Never mention numbers about how you feel.',
  'Answer with ONE line and nothing else: WORDS|STANCE',
  'WORDS is at most 18 words. STANCE is what this does to you, one of:',
  'warmer (you like them better), colder (you like them less), forgive (you forgive what they did), promise stand (you will stand by them in the next attack), promise cigarettes (you will bring them some), promise watch (you take their next watch), tell (you confide something to them), comfort (you lift them up), nothing.',
  'Example: You left me at that gate, and you know it.|colder',
].join('\n');
export function parseTalk(raw, name = '') {
  for (const l of String(raw || '').replace(/<think>[\s\S]*?<\/think>/gi, '').split('\n').reverse()) {
    const m = /^(.*?)\|([^|]*)$/.exec(l.trim()), text = m && stripName(line(m[1], 18, 130), name).replace(/^["'“]+|["'”]+$/g, '').trim();
    if (!text || !/[a-zäöüß]/i.test(text)) continue;
    const s = m[2].toLowerCase(), act = ['warmer', 'colder', 'forgive', 'promise', 'tell', 'comfort', 'nothing'].find((x) => s.includes(x));
    return { text, stance: act ? { act, ...(act === 'promise' ? { kind: ['cigarettes', 'watch'].find((x) => s.includes(x)) || 'stand' } : {}) } : null };
  }
  return null;
}
// Somebody saw one of the others do something. What do they do with it?
export const WITNESS_SYSTEM = [
  'You are a survivor in a small settlement among zombies. You saw one of the others do something wrong, and nobody knows that you know. Decide what you do, with your own character, with what they mean to you and what you think of whoever leads.',
  'Answer with ONE line and nothing else: QUIET|WHY (you keep it to yourself) or CONFRONT|WHY (you say it to their face) or FRIEND|WHY (you tell somebody you trust) or REPORT|WHY (you tell the leader). WHY is at most 12 words in your own voice.',
].join('\n');
export function parseWitness(raw) {
  for (const l of String(raw || '').replace(/<think>[\s\S]*?<\/think>/gi, '').split('\n').reverse()) {
    const m = /^\W*(quiet|confront|friend|report)\b\W*(.*)$/i.exec(l.trim());
    if (m) return { act: m[1].toLowerCase(), why: line(m[2], 14, 110) };
  }
  return null;
}
// In the night after something heavy: what they make of it.
export const CONVICTION_SYSTEM = [
  'You are a survivor in a small settlement among zombies, lying awake at night. Something happened that you cannot get out of your head. Say in one sentence what you believe from now on: about one of the others, about this place, or about yourself.',
  'Answer with ONE line and nothing else: ABOUT|GOOD or BAD or NEUTRAL|SENTENCE',
  'ABOUT is a NAME, PLACE or MYSELF. SENTENCE is at most 14 words, a plain belief of your own, not a report of what happened.',
  'Example: PLACE|BAD|A wall is only as good as whoever stands behind it.',
].join('\n');
export function parseConviction(raw, names) {
  for (const l of String(raw || '').replace(/<think>[\s\S]*?<\/think>/gi, '').split('\n').reverse()) {
    const m = /^\W*([A-Za-zÄÖÜäöüß0-9 ]+?)\W*\|\W*(good|bad|neutral)\W*\|(.+)$/i.exec(l.trim());
    if (!m) continue;
    const k = m[1].toLowerCase(), about = names.find((n) => n.toLowerCase() === k) || (/^(the |this )?place$/.test(k) ? 'place' : /^(myself|me|self|i)$/.test(k) ? 'self' : null), text = line(m[3], 16, 120).replace(/^["']|["']$/g, '');
    if (about && text.length > 4) return { about, sign: { good: 1, bad: -1, neutral: 0 }[m[2].toLowerCase()], text };
  }
  return null;
}

export const RULE_SYSTEM = [
  'You are a survivor in a small settlement among zombies. Somebody proposes a rule for all of you, and it only counts if everybody agrees. You talk it over round by round.',
  'Agree if you can live with it. If not, say what you would change so that you could agree: be concrete, the proposer will rewrite it. Think with your own character.',
  'Answer with ONE line and nothing else: AGREE|WHY or CHANGE|WHAT YOU WOULD CHANGE. At most 16 words in your own voice.',
].join('\n');
export function parseRuleAnswer(raw, name = '') {
  for (const l of String(raw || '').replace(/<think>[\s\S]*?<\/think>/gi, '').split('\n').reverse()) {
    const m = /^\W*(agree|yes|change|no)\b\W*(.*)$/i.exec(l.trim());
    const said = /^(why|what you would change)\W*$/i.test(m?.[2]?.trim() || '') ? '' : m?.[2]; // the format repeated is no words
    if (m) return { agree: /agree|yes/i.test(m[1]), text: stripName(line(said, 18, 130), name) || (/agree|yes/i.test(m[1]) ? 'fine' : 'not like this') };
  }
  return null;
}
export const REWRITE_SYSTEM = [
  'You are a survivor in a small settlement among zombies. You proposed a rule for all of you, and some did not agree. Rewrite it so that everybody can agree, keeping what you wanted where you can.',
  'Answer with the rule itself, as it would be written on the wall for everybody: ONE sentence, at most 25 words, nothing else. Not about the people or the discussion, no names, no "I".',
  'Example: Whoever refuses an order three times keeps the night watch.',
].join('\n');
// The rule as rewritten, or null: also for talk about the rule instead of a rule (a name, an "I").
export function parseRewrite(raw, names = []) {
  const l = String(raw || '').replace(/<think>[\s\S]*?<\/think>/gi, '').split('\n').map((x) => x.trim()).filter(Boolean)[0] || '';
  const t = line(l.replace(/^(rule|new rule)\s*:\s*/i, '').replace(/^["'“]|["'”]$/g, ''), 25, 160);
  if (/\b(I|me|my|I'm)\b/.test(t) || names.some((n) => new RegExp(`\\b${n}\\b`, 'i').test(t))) return null;
  return t.length >= 8 ? t : null;
}
export const RULEJUDGE_SYSTEM = (kinds) => [
  'You read the rules a settlement of survivors agreed on and say which of these the game can hold them to, or null if none fits:',
  ...Object.entries(kinds).map(([k, v]) => `${k}: ${v}`),
  'N is a number, X one of: warning, watch, rations, disarm, banish.',
  'Answer with ONE JSON object and nothing else: {"kind":"one of the names above" or null,"n":2,"x":"warning"}',
].join('\n');
const N_RANGE = { watch: [1, 3], term: [2, 10], planVote: [50, 100], sharedRations: [1, 4], punishLadder: [2, 5] };
export function parseRuleJudge(raw, kinds, hows) {
  const o = readJson(raw);
  if (!o || !kinds[o.kind]) return null;
  const r = { kind: o.kind }, range = N_RANGE[o.kind];
  if (range) { const n = Math.round(+o.n); if (!Number.isFinite(n)) return null; r.n = Math.max(range[0], Math.min(range[1], n)); }
  if (['punishLadder', 'punishCap', 'theft', 'desertion'].includes(o.kind)) { r.x = hows.find((h) => String(o.x || '').toLowerCase().includes(h)); if (!r.x) return null; }
  return r;
}

export function parseWish(w) {
  if (!w || typeof w !== 'object' || !line(w.name, 6, 40)) return null;
  if (/^(none|null|nothing|n\/a)$/i.test(String(w.name).trim())) return null;
  return { name: line(w.name, 6, 40), purpose: line(w.purpose, 24, 160), materials: (Array.isArray(w.materials) ? w.materials : []).map((m) => String(m).slice(0, 20)).slice(0, 5) };
}

// ---- everybody else ----

export const MEMBER_SYSTEM = [
  'You are a survivor in a small settlement among zombies, in a house at a village common with its gardens behind it. You choose your own next job from a list.',
  'Think of what the group needs, what you are good at and what the leader wants, but you are a person and no tool: when something weighs on you, or somebody means something to you, that may come first. Answer with ONE line and nothing else:',
  'NUMBER|WHAT YOU SAY',
  'NUMBER is the job you pick. WHAT YOU SAY is at most 14 words of plain spoken English: why you do it, in your own voice. Mostly about the job, the day or whoever is with you; what weighs on you slips out only now and then, not in every line.',
  'Example: 2|If that gap stays open tonight we are all supper. Hand me the nails.',
].join('\n');
export const memberPrompt = (p, options) => [
  p.who, p.goal ? `The leader wants: ${p.goal}` : '', p.now, p.last ? `YOU LAST SAID: "${line(p.last)}" Say something else, in other words.` : '', 'JOBS:', ...options.map((o, i) => `${i + 1}. ${o}`), 'One line only.',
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
  'You are a survivor in a small settlement among zombies, sitting with the others in the evening, in a house at a village common. Say what is on your mind, or propose ONE thing the group should make that is not in the lists.',
  'Answer with ONE JSON object and nothing else: {"say":"at most 20 words, in your own voice","wish":null or {"name":"","purpose":"","materials":["wood"]},"rule":null or {"text":"a rule for all of you","replace":null or its number,"drop":null or its number}}',
  'A rule is something all of you have to agree on, at most five of them: how you treat each other, who goes out, how you punish, how you choose your leader. Only when something keeps going wrong; usually rule is null.',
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
  return o ? { say: stripName(line(o.say), name), wish: parseWish(o.wish), rule: parseRule(o.rule) } : null;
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
