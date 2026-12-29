// Prompts, parsers and recon for the organized horde. Kept apart from
// HordeBrain so the /llm-config/test route and the tests can exercise the
// contract without a World or a socket.
//
// The whole design rests on one rule: the model chooses from a tiny enum
// (side x tactic) and everything else it says is flavour. A hallucinated side,
// a refusal, a wall of reasoning or an empty answer all fall back to a canned
// plan, so nothing the model emits can wedge the wave.

import { DOOR, STRUCTURES, ZOMBIE } from '../shared/constants.js';
import { durabilityOf } from '../shared/blocks.js';
import { parseVkey, BODY_K, V } from '../shared/voxel.js';
import { doorwayCells } from './path.js';
import { bodyOpenAt } from './combat.js';
import { MOVES, DEFAULT_MOVE } from './moveStyle.js';

const DOOR_HP = DOOR.HP;
const WALL_HP = STRUCTURES.wall.health;

// What a way in actually costs, in the same unit A* uses: seconds of gnawing
// (see chewSeconds in server/path.js). Derived from the live constants so the
// brief can never drift from the simulation.
const chewSeconds = (hp) => Math.ceil(hp / ZOMBIE.BLOCK_DAMAGE) * ZOMBIE.ATTACK_COOLDOWN;
const WALL_SPAN = 3; // intact voxels across a body-height span (cellEval, path.js)
export const DOOR_SECONDS = chewSeconds(DOOR_HP);
export const WALL_SECONDS = WALL_SPAN * chewSeconds(durabilityOf('wood'));

function ratioWord(r) {
  if (r >= 3.5) return 'four times';
  if (r >= 2.5) return 'three times';
  if (r >= 1.5) return 'twice';
  return 'about as long';
}

export const SIDES = ['north', 'south', 'east', 'west'];
export const TACTICS = ['door', 'breach', 'tunnel', 'dig', 'swarm'];

// World axes: -z is north, +x is east (the fortress ladders stand against its
// west and east walls, at -x and +x, see genFortress in shared/worldgen.js).
export function sideOfDoor(d) {
  if (d.axis === 'z') return d.side > 0 ? 'south' : 'north';
  return d.side > 0 ? 'east' : 'west';
}

// Outward unit vector for a side.
export function sideVec(side) {
  switch (side) {
    case 'north': return { x: 0, z: -1 };
    case 'south': return { x: 0, z: 1 };
    case 'east': return { x: 1, z: 0 };
    default: return { x: -1, z: 0 }; // west
  }
}

// Which side of the fortress a world point sits on (dominant axis wins).
export function sideOfPoint(cx, cz, x, z) {
  const dx = x - cx, dz = z - cz;
  if (Math.abs(dz) >= Math.abs(dx)) return dz < 0 ? 'north' : 'south';
  return dx > 0 ? 'east' : 'west';
}

// The house everything here is about: there may be others round it (/llmzombie), or just the one (/battle).
export const fortressOf = (world) => world.buildings?.[world.layout?.fortress] || Object.values(world.buildings || {})[0] || null;

// Openings the players' fortress already has, per side. Without this the
// leaders were blind to their own past work and kept ordering a fresh breach
// two metres from a gaping hole (the play-tested bug) — the recon reported
// doors, barricades and defenders and nothing else.
//
// Two things make this exact and cheap:
//   - a WINDOW can never be mistaken for a breach: the scan starts from
//     DESTROYED cells and then asks whether a BODY fits, and an intact firing
//     port has neither — its sill rows are still standing (see WIN_SILL_K,
//     which the sightline fix for report 1rtal pushed down INTO the body
//     rows, so "the opening is above head height" is no longer the reason);
//   - iterating `world.destroyed` beats walking the perimeter — it is normally
//     a handful of cells against 4*(nx+nz) columns.
export function wallOpenings(world) {
  const out = {};
  for (const s of SIDES) out[s] = { standing: 0, crawl: 0, points: [] };
  const b = fortressOf(world);
  const vctx = world.vctx;
  if (!b?.vox || !vctx || !world.destroyed) return out;

  const v = b.vox;
  const doorCols = doorwayCells(world); // designed gaps are not breaches
  const seen = new Set();

  for (const key of world.destroyed) {
    const [gx, gy, gz] = parseVkey(key);
    const k = gy - v.baseVy;
    if (k < 1 || k > BODY_K) continue; // roof, floor slab or above head height
    const col = `${gx},${gz}`;
    if (seen.has(col)) continue;
    // this building's perimeter only (dug terrain lands in the same Set)
    const inX = gx >= v.gx0 && gx < v.gx0 + v.nx;
    const inZ = gz >= v.gz0 && gz < v.gz0 + v.nz;
    const onEdge = gx === v.gx0 || gx === v.gx0 + v.nx - 1
      || gz === v.gz0 || gz === v.gz0 + v.nz - 1;
    if (!inX || !inZ || !onEdge) continue;
    seen.add(col);
    if (doorCols.has(col)) continue;

    const wx = (gx + 0.5) * V, wz = (gz + 0.5) * V;
    // A BODY has to fit, not just the column: a single cleared 0.5 m column is
    // narrower than the 0.7 m body, and counting it as a way in cancels the
    // breach order of the very zombie still widening it.
    const crawlOpen = bodyOpenAt(world, wx, wz, true);
    if (!crawlOpen) continue;
    const standOpen = bodyOpenAt(world, wx, wz, false);
    const rec = out[sideOfPoint(b.pos.x, b.pos.z, wx, wz)];
    if (!rec) continue;
    if (standOpen) rec.standing++; else rec.crawl++;
    rec.points.push({ x: wx, z: wz, crawl: !standOpen });
  }
  return out;
}

const BARRICADE_TYPES = new Set(['wall', 'gate', 'tower']);
const BARRICADE_RANGE = 26; // m from the fortress centre still counts as "its" defences

// The limited intel a leader gets: per-side door state and how heavily the
// players fortified that side, plus a defender headcount. Deliberately partial —
// no defender positions, no health, no inventory.
export function buildRecon(world, wave = 0) {
  const b = fortressOf(world);
  const cx = b?.pos?.x ?? 0;
  const cz = b?.pos?.z ?? 0;

  const sides = {};
  for (const s of SIDES) {
    sides[s] = { side: s, door: 'none', doorHp: 0, barricades: 0, barricadeHp: 0, holes: 0, crawlHoles: 0 };
  }

  const openings = wallOpenings(world);
  for (const s of SIDES) {
    sides[s].holes = openings[s].standing;
    sides[s].crawlHoles = openings[s].crawl;
  }

  for (const d of (world.doors?.values?.() || [])) {
    if (b && d.buildingId !== b.id) continue;
    const s = sides[sideOfDoor(d)];
    if (!s) continue;
    s.door = d.broken ? 'broken' : d.open ? 'open' : 'closed';
    s.doorHp = Math.round(d.hp || 0);
  }

  for (const st of (world.structures?.values?.() || [])) {
    if (!BARRICADE_TYPES.has(st.type)) continue;
    const dx = st.x - cx, dz = st.z - cz;
    if (dx * dx + dz * dz > BARRICADE_RANGE * BARRICADE_RANGE) continue;
    const s = sides[sideOfPoint(cx, cz, st.x, st.z)];
    if (!s) continue;
    s.barricades++;
    s.barricadeHp += Math.round(st.hp || 0);
  }

  let alive = 0, upstairs = 0;
  // anyone standing above the ground floor's ceiling is upstairs; derived from
  // the storey slab so it survives a change of fortress height
  const upperY = (b?.baseY ?? 0) + (b?.vox?.upper?.k ?? 5) * V;
  for (const h of (world.humans?.values?.() || [])) {
    if (h.dead || h.hp <= 0 || h.spectator || h.arriving) continue;
    alive++;
    if ((h.y ?? 0) > upperY) upstairs++;
  }

  return {
    wave,
    size: Math.round(b?.size?.w ?? 22),
    floors: b?.floors ?? 2,
    center: { x: cx, z: cz },
    sides: SIDES.map((s) => sides[s]),
    survivors: { alive, upstairs },
  };
}

// How battered a thing is, in words. A scout reports "cracked", not "hp 150" —
// and a model handed numbers quotes them straight back into its plan, which
// reads to a player like leaked debug output.
function condition(hp, max) {
  const f = max > 0 ? hp / max : 1;
  if (f > 0.66) return 'solid';
  if (f > 0.33) return 'cracked';
  return 'splintered';
}

// Compact plain text — small models follow a short table far better than JSON.
export function reconText(recon) {
  const lines = [
    `FORTRESS: ${recon.size}m square, ${recon.floors === 1 ? 'one floor, firing windows all round' : `${recon.floors} floors, firing windows on both`}.`,
  ];
  for (const s of recon.sides) {
    const door = s.door === 'none' ? 'no door'
      : s.door === 'closed' ? `door shut and ${condition(s.doorHp, DOOR_HP)}`
      : `door ${s.door}`;
    const bar = s.barricades
      ? `${s.barricades} ${s.barricades === 1 ? 'barricade' : 'barricades'}, ${condition(s.barricadeHp, s.barricades * WALL_HP)}`
      : 'no barricades';
    // The whole point of this line: a leader that knows the wall is already
    // open stops ordering a breach next to a hole.
    const holes = s.holes ? ', A HOLE IS ALREADY OPEN IN THIS WALL'
      : s.crawlHoles ? ', a low gap in this wall is open to a crawler'
      : '';
    lines.push(`${s.side.toUpperCase()}: ${door}, ${bar}${holes}`);
  }
  lines.push(`DEFENDERS: ${recon.survivors.alive} alive, ${recon.survivors.upstairs} upstairs.`);
  // Without this the leaders had no idea what anything costs and fell back on
  // a real-world hunch ("doors are thick, walls are thin") that is the exact
  // opposite of the truth here — a door is the fastest way in by 2x. Say so,
  // and say what a wall buys you, so breach is a trade rather than a mistake.
  // Facts only. An earlier version added "and the door is the way they watch",
  // which was true but so persuasive that all three leaders always breached —
  // the same uniformity, just better argued. Let the personas do the spreading.
  lines.push(
    `EFFORT: chewing through a wall takes ${ratioWord(WALL_SECONDS / DOOR_SECONDS)} as long `
    + 'as chewing a shut door, and a low crawl gap is quicker than a full breach. '
    + 'Barricades stand in front of doors, never in front of walls.'
  );
  return lines.join('\n');
}

// A representative fortress for the /llm workbench when no arena is running.
// The empty-world fallback used to report "no door" on all four sides, so the
// tested prompt was nothing like the one a wave actually sends.
export const SAMPLE_RECON = {
  wave: 3,
  size: 22,
  floors: 2,
  center: { x: 0, z: 0 },
  sides: [
    { side: 'north', door: 'closed', doorHp: DOOR_HP, barricades: 2, barricadeHp: WALL_HP * 2, holes: 0, crawlHoles: 0 },
    { side: 'south', door: 'closed', doorHp: DOOR_HP, barricades: 0, barricadeHp: 0, holes: 0, crawlHoles: 0 },
    { side: 'east', door: 'closed', doorHp: Math.round(DOOR_HP * 0.4), barricades: 0, barricadeHp: 0, holes: 0, crawlHoles: 1 },
    // a wall the horde already opened in an earlier wave — the workbench should
    // show the leaders being told about it
    { side: 'west', door: 'broken', doorHp: 0, barricades: 1, barricadeHp: WALL_HP, holes: 1, crawlHoles: 0 },
  ],
  survivors: { alive: 2, upstairs: 1 },
};

export const LEADER_SYSTEM = [
  'You are a zombie warlord planning this wave of an attack on a survivor fortress.',
  'Answer with ONE line and nothing else, in this exact format:',
  'SIDE|TACTIC|MOVE|REASON',
  'SIDE is one of: north, south, east, west',
  'TACTIC is one of: door, breach, tunnel, dig, swarm',
  'door = rush that side\'s doorway. breach = chew a hole in that side\'s wall and walk in.',
  'tunnel = gnaw a low gap at the foot of that wall and crawl through it — less to',
  'chew than a full breach, but you are slow and low while you squeeze in.',
  'dig = burrow a tunnel under that wall and come up inside. Slowest of all,',
  'but it goes under every door and barricade they have.',
  'swarm = mass up out of reach on that side, then charge together.',
  'MOVE is how your zombies cross the open ground, one of: straight, zigzag, circle, spread',
  'straight = shortest line. zigzag = weave so their shots miss. circle = prowl around them.',
  'spread = fan out wide so one shot cannot catch two.',
  'REASON is at most 12 words of English, growled like a zombie warlord.',
  'Example: east|breach|zigzag|Their door is thick. We eat the wall instead.',
].join('\n');

// The leaders plan independently — none of them is told what the others chose.
// Left to itself every one of them reads the same recon and reaches the same
// conclusion (on the first live run all three picked `breach`), which is three
// sides but one idea. Giving each a temperament spreads the tactics apart
// without any of them knowing the others exist.
// Temperaments, not instructions. An earlier version ordered the first leader
// to take a doorway because small models otherwise pick `breach` almost every
// time; but a horde that always takes the quickest way in is as monotonous as
// one that always chews. Variety is the point, so the spread is enforced by
// dedupePlans (at random) rather than by dictating anyone's choice.
export const LEADER_PERSONAS = [
  'You are impatient and blunt. You have no patience for clever plans.',
  'You are sly. The obvious way in is the way they expect you.',
  'You are patient. A lone zombie dies; a crowd does not.',
];

export function leaderPrompt(recon, name, persona = '', history = '') {
  return [
    `You are ${name}.`,
    persona,
    history, // what the horde tried in earlier waves, and how it went
    'Scouts report:',
    reconText(recon),
    'Pick your angle of attack. One line only.',
  ].filter(Boolean).join('\n');
}

export const ZOMBIE_SYSTEM = [
  'You are one zombie in a horde. Three warlords have proposed attack plans.',
  'Pick the one you will follow. Answer with ONE line and nothing else:',
  'NUMBER|MOVE|SHOUT',
  'NUMBER is 1, 2 or 3.',
  'MOVE is how YOU will cross the ground: straight, zigzag, circle or spread.',
  'Follow your warlord unless you fancy your own way. You may leave MOVE out.',
  'SHOUT is at most 8 words of English, dumb and hungry.',
  'Example: 2|zigzag|Wall tastes better than door.',
].join('\n');

export function planLine(p, i) {
  return `${i + 1}. ${p.leader}: ${p.side} ${p.tactic} — ${p.text}`;
}

export function zombiePrompt(plans, name) {
  return [
    `You are ${name}.`,
    ...plans.map(planLine),
    'Which plan? One line only.',
  ].join('\n');
}

// ---- parsing ----
// Both parsers scan every line for the pipe form, so a model that prefixes
// "Sure!" or wraps the answer in quotes still parses.

function stripQuotes(s) {
  return s.replace(/^["'`*\s]+|["'`*\s]+$/g, '');
}

// Keep a plan/shout short without leaving it hanging mid-clause: when the cut
// bites, prefer the last sentence end inside the budget ("…dark and" reads like
// a bug; "…means safe." reads like a line).
// words a truncated line must not end on — "bigger feast, no" reads as a bug
const DANGLING = /\s+(and|or|but|no|not|the|a|an|we|they|to|of|with|then|from|for|is|are)$/i;

export function clampWords(text, maxWords, maxChars = 90) {
  const words = stripQuotes(String(text || '')).split(/\s+/).filter(Boolean);
  const cut = words.slice(0, maxWords).join(' ').slice(0, maxChars);
  if (words.length <= maxWords && cut.length < maxChars) return cut;
  // prefer the last complete sentence inside the budget
  const end = Math.max(cut.lastIndexOf('.'), cut.lastIndexOf('!'), cut.lastIndexOf('?'));
  if (end > cut.length * 0.4) return cut.slice(0, end + 1);
  // otherwise tidy the cut: drop a dangling connector and trailing punctuation,
  // then close the line so it reads as a finished shout
  let out = cut.replace(DANGLING, '').replace(/[\s,;:—-]+$/, '');
  if (out && !/[.!?]$/.test(out)) {
    if (out.length >= maxChars) out = out.slice(0, maxChars - 1); // leave room for it
    out += '.';
  }
  return out;
}

// "east|breach|Their door is thick." -> { side, tactic, text }, else null.
export function parseLeader(raw) {
  const lines = String(raw || '').split('\n').map((l) => l.trim()).filter(Boolean);
  for (const line of lines.reverse()) {
    const parts = line.split('|');
    if (parts.length < 2) continue;
    const side = stripQuotes(parts[0]).toLowerCase();
    const tactic = stripQuotes(parts[1]).toLowerCase();
    if (!SIDES.includes(side) || !TACTICS.includes(tactic)) continue;
    // MOVE is optional and deliberately forgiving: at ~1 in 6 the models
    // already fumble a three-field line, and a fourth mandatory field would
    // throw away otherwise perfectly good plans. An absent or unknown move
    // just falls back to the default rather than failing the whole plan.
    const maybeMove = stripQuotes(parts[2] || '').toLowerCase();
    const hasMove = MOVES.includes(maybeMove);
    const move = hasMove ? maybeMove : DEFAULT_MOVE;
    // A model that invents a fifth field leaves it glued to the front of the
    // reason ("crawl|We slip through the low gap"). Drop any leading bare-word
    // fields so the players read a sentence, not a protocol fragment.
    const tail = parts.slice(hasMove ? 3 : 2).join('|').replace(/^\s*(?:[a-z]{1,12}\s*\|\s*)+/i, '');
    const text = clampWords(tail, 12) || 'We go. Now.';
    return { side, tactic, move, text };
  }
  return null;
}

// "2|Brains first." -> { choice: 1, text } (zero-based choice), else null.
export function parseVote(raw, planCount = 3) {
  const lines = String(raw || '').split('\n').map((l) => l.trim()).filter(Boolean);
  for (const line of lines.reverse()) {
    const m = line.match(/(\d)\s*[|:.\-)]\s*(.*)$/) || line.match(/^\s*(\d)\s*$/);
    if (!m) continue;
    const n = Number(m[1]);
    if (!Number.isInteger(n) || n < 1 || n > planCount) continue;
    // an optional own movement style, same forgiving rule as the leader's
    let rest = m[2] || '';
    let move = null;
    const bar = rest.indexOf('|');
    if (bar >= 0) {
      const cand = stripQuotes(rest.slice(0, bar)).toLowerCase();
      if (MOVES.includes(cand)) { move = cand; rest = rest.slice(bar + 1); }
    }
    return { choice: n - 1, move, text: clampWords(rest, 8) || 'Yes. That one.' };
  }
  return null;
}

// ---- battle chatter ----
// After the vote, zombies keep talking as the attack unfolds. Each situation is
// something the server can actually observe about that zombie, so the line the
// model writes is about what the player is watching it do.

export const CHATTER_SYSTEM = [
  'You are one zombie in the middle of an attack on a survivor fortress.',
  'Say ONE short line about what you are doing right now.',
  'At most 10 words of English, dumb and hungry. Speak in broken sentences.',
  'No quotes, no your name, no formatting. Just the line.',
  'Example: I chew through door. Delicious brain within reach.',
].join('\n');

// what the zombie is doing -> how to describe it to the model, and what to
// shout when there is no model to ask
export const SITUATIONS = {
  breaching: {
    say: 'You are gnawing a hole through the wall. The wood is giving way.',
    canned: ['Wall breaks slow. I keep chewing.', 'Wood in teeth. Hole grows.', 'Almost through. Smell them already.'],
  },
  door: {
    say: 'You are chewing through the door. It is nearly open.',
    canned: ['I chew through door. Brain close.', 'Door cracks. Meat behind it.', 'Chew, chew. Door soon mine.'],
  },
  inside: {
    say: 'You just got inside the fortress. You are in their house now.',
    canned: ['I am inside. Nowhere left to run.', 'Inside now. Warm meat smell.', 'Their house is my house.'],
  },
  close: {
    say: 'Prey is within a few steps of you. You can smell it.',
    canned: ['Delicious brain within reach.', 'So close. I taste it already.', 'Meat right there. Mine.'],
  },
  hurt: {
    say: 'You are badly wounded but still coming.',
    canned: ['They hurt me. I still come.', 'Bleeding. Do not care. Hungry.', 'Hole in me. Still walking.'],
  },
  alone: {
    say: 'The rest of your faction is dead. Only you are left.',
    canned: ['All my friends gone. I stay.', 'Alone now. Still hungry.', 'Only me left. Still enough.'],
  },
};

export function chatterPrompt(name, plan, situation) {
  const s = SITUATIONS[situation];
  return [
    `You are ${name}.`,
    plan ? `Your warlord's plan: ${plan.side} ${plan.tactic}.` : '',
    `Right now: ${s ? s.say : 'You are attacking.'}`,
    'One line only.',
  ].filter(Boolean).join('\n');
}

// Free-form, so there is nothing to parse — just refuse the answers that are
// obviously not a shout (format junk, an empty line, a paragraph).
export function parseChatter(raw) {
  const line = String(raw || '').split('\n').map((l) => l.trim()).filter(Boolean).pop() || '';
  const cleaned = stripQuotes(line);
  if (!cleaned || cleaned.length > 160) return null;
  if (/[|{}<>]|^(sure|okay|here)\b/i.test(cleaned)) return null;
  return clampWords(cleaned, 10, 70);
}

// The chat already renders "<Name>: line", and models introduce themselves
// anyway ("Huskjaw gnaw wall", "I am Murkknuckle. North breach begins") however
// firmly the prompt tells them not to. Drop the self-introduction.
export function stripName(line, name) {
  const text = String(line || '');
  if (!name) return text;
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const out = text
    .replace(new RegExp(`^\\s*I am ${esc}\\s*[.,!:;-]*\\s*`, 'i'), '')
    .replace(new RegExp(`^\\s*${esc}\\s*[:,.!-]*\\s*`, 'i'), '')
    .trim();
  if (out.length < 3) return text; // it said nothing else — keep what we had
  return out.charAt(0).toUpperCase() + out.slice(1);
}

export function cannedChatter(situation, seed = 0) {
  const list = SITUATIONS[situation]?.canned || ['Hungry. Always hungry.'];
  return list[Math.abs(seed | 0) % list.length];
}

// ---- fallbacks ----
// Three deliberately different approaches, so a wave with no LLM at all still
// splits into three factions attacking three sides.
export const FALLBACK_PLANS = [
  { side: 'north', tactic: 'door', move: 'straight', text: 'Straight at the front. No thinking.' },
  { side: 'east', tactic: 'breach', move: 'zigzag', text: 'Doors are thick. Walls are not.' },
  { side: 'south', tactic: 'tunnel', move: 'spread', text: 'Low hole. Less chewing. We squeeze.' },
];

const FALLBACK_SHOUTS = [
  'Brains that way.', 'Good plan. Hungry now.', 'I follow. I bite.',
  'Yes. Smash.', 'That one smells right.', 'Fine. Let us eat.',
  'I like the loud one.', 'Meat is meat.',
];

export function fallbackShout(seed = 0) {
  return FALLBACK_SHOUTS[Math.abs(seed | 0) % FALLBACK_SHOUTS.length];
}

// Keep the three plans visibly distinct. The leaders plan independently (they
// never see each other's answer), so identical picks are resolved afterwards by
// moving the later duplicate to the next free side.
export function dedupePlans(plans, rng = Math.random) {
  // Backstop for the trope prior: if every leader independently landed on the
  // same tactic, the wave has one idea attacked from three sides. Push one or
  // two of them onto a DIFFERENT tactic — chosen at random, not the fastest,
  // because the horde should be varied rather than optimal.
  if (plans.length > 1 && plans.every((p) => p.tactic === plans[0].tactic)) {
    const others = TACTICS.filter((t) => t !== plans[0].tactic);
    const changes = plans.length >= 3 && rng() < 0.5 ? 2 : 1;
    const used = new Set();
    plans = plans.map((p, i) => {
      if (i >= changes) return p;
      let t = others[Math.min(others.length - 1, Math.floor(rng() * others.length))];
      if (used.has(t)) t = others.find((o) => !used.has(o)) || t;
      used.add(t);
      return { ...p, tactic: t };
    });
  }
  const seen = new Set();
  return plans.map((p) => {
    let { side, tactic } = p;
    let key = `${side}:${tactic}`;
    if (seen.has(key)) {
      const free = SIDES.find((s) => !seen.has(`${s}:${tactic}`));
      if (free) side = free;
      else {
        const alt = TACTICS.find((t) => !seen.has(`${side}:${t}`));
        if (alt) tactic = alt;
      }
      key = `${side}:${tactic}`;
    }
    seen.add(key);
    return { ...p, side, tactic };
  });
}
