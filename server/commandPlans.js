// The words between the survivors and their commander in /battle: prompts, parsers and
// what they say when no model answers. Pure, like hordePlans.js for the other side.

import { clampWords, stripName } from './hordePlans.js';

export const POSTS = ['north', 'south', 'east', 'west', 'center'];
export const ACTIONS = ['hold', 'help', 'back'];

export const COMMANDER_SYSTEM = [
  'You command a few survivors defending a one-storey house against zombies. It has one door and',
  'several windows on each side: north, south, east, west.',
  'Send every person to a post. Answer with one line per person, nothing else:',
  'NAME|POST|WORDS',
  'POST is one of: north, south, east, west, center. center = reserve in the middle.',
  'WORDS is your order to them over the radio, at most 8 words of English.',
  'Put more people where the zombies are. Keep everyone else where they are useful.',
  'Example:',
  'Otto|east|Take the east windows, they are massing.',
  'Ilse|center|Stay back and be ready to plug holes.',
].join('\n');

export function commanderPrompt(name, report, radio) {
  return [
    `You are ${name}, the commander. You hold a post yourself, so give yourself one too.`,
    'SITUATION:', report,
    radio.length ? `RADIO:\n${radio.join('\n')}` : '',
    'Your orders? One line per person.',
  ].filter(Boolean).join('\n');
}

const bare = (s) => String(s || '').replace(/^[\s"'`*\-\d.)]+|["'`*\s]+$/g, '');

// -> [{ name, post, text }], one per person it named correctly.
export function parseCommands(raw, names) {
  const out = new Map();
  for (const line of String(raw || '').split('\n')) {
    const parts = line.split('|');
    if (parts.length < 2) continue;
    const who = bare(parts[0]).toLowerCase(), post = bare(parts[1]).toLowerCase();
    const name = names.find((n) => n.toLowerCase() === who);
    if (!name || !POSTS.includes(post)) continue;
    out.set(name, { name, post, text: stripName(clampWords(parts.slice(2).join(' '), 10, 80), name) || `Take the ${post}.` });
  }
  return [...out.values()];
}

export const MEMBER_SYSTEM = [
  'You are a survivor defending a one-storey house against zombies, talking to your commander by radio.',
  'Answer with ONE line and nothing else:',
  'ACTION|WORDS',
  'ACTION is one of: hold, help, back',
  'hold = you stay on your post. help = you stay but need more people there.',
  'back = you give up the post and fall back to the middle. Only when it is hopeless.',
  'WORDS is what you say, at most 10 words of English, short and tense.',
  'Example: help|North door is cracking, I need a second gun!',
].join('\n');

export const EVENTS = {
  ordered: { say: 'You just got a new order. Confirm it.', canned: ['hold|On my way.', 'hold|Copy, moving.', 'hold|Understood.'] },
  hole: { say: 'Zombies have opened a hole in the wall on your side.', canned: ['help|They are through the wall here!', 'help|Hole in the wall, need help!'] },
  door: { say: 'Zombies are breaking down the door on your side.', canned: ['help|The door will not hold long!', 'hold|They are at the door.'] },
  many: { say: 'A group of zombies is coming straight at your side.', canned: ['help|Whole pack on my side!', 'hold|Several coming. I see them.'] },
  hurt: { say: 'You are badly wounded.', canned: ['help|I am hit, bad.', 'back|Bleeding, falling back.'] },
  clear: { say: 'Nothing is moving on your side, but you hear fighting elsewhere.', canned: ['hold|My side is quiet. Send me?', 'hold|All clear here.'] },
};

export function memberPrompt(name, post, event, order = '') {
  return [
    `You are ${name}. Your post: ${post}.`,
    order ? `The commander said: "${order}"` : '',
    `Right now: ${EVENTS[event]?.say || ''}`, 'One line only.',
  ].filter(Boolean).join('\n');
}

export function parseMember(raw, name = '') {
  for (const line of String(raw || '').split('\n').reverse()) {
    const m = /^\W*(hold|help|back)\W*\|(.+)$/i.exec(line.trim());
    if (m) return { action: m[1].toLowerCase(), text: stripName(clampWords(m[2], 12, 80), name) };
  }
  return null;
}

export const cannedMember = (event, seed = 0) => parseMember(EVENTS[event].canned[Math.abs(seed) % EVENTS[event].canned.length]);

// Without a model: people go where the zombies are, evenly, the rest keeps watch.
export function cannedCommands(names, threat) {
  const sides = Object.keys(threat).sort((a, b) => threat[b] - threat[a]);
  const load = Object.fromEntries(sides.map((s) => [s, 0]));
  return names.map((name) => {
    const post = sides.reduce((best, s) => {
      const need = (x) => (threat[x] + 2) / (load[x] + 1); // nobody seen there yet is not nobody there
      return need(s) > need(best) ? s : best;
    }, sides[0]);
    load[post]++;
    return { name, post, text: `Take the ${post} side.` };
  });
}
