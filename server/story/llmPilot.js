// A model at the controls of the pilot. It is told what a player can see and picks from what a
// player can do; pilot.js carries it out. A useless answer counts as "the first option", and
// after MAX_CALLS no more are made, so that a run cannot cost more than that.

import { chat } from '../llm.js';
import { readConfig } from '../llmConfig.js';
import { PITCH } from './trials.js';
import { scripted } from './pilot.js';

export const MAX_CALLS = 400;

const SYSTEM = (story) => [
  `You play the story "${story.title}" as ${story.you}, a technician. Decide as she would: you want the people in the silo to live, and you are curious.`,
  'You get the situation and a numbered list of what you can do. Answer with ONE line: the number, a vertical bar, and your reason in under 20 words.',
  'Example: 2|Tilo watches them all day, he will know more.',
].join('\n');

const LEVERS = [
  'You work the levers of two steel gates at the edge of a cave full of the dead: the caves, an outer gate, a chamber, an inner gate, a cage. Get exactly ONE of the dead into the cage and the inner gate down behind it.',
  'The horn calls them while the outer gate is up. Never have both gates up. With more than one in the chamber, silence the horn, raise the outer gate and let them leave.',
  'You get the situation and a numbered list. Answer with ONE line: the number, a vertical bar, and your reason in under 20 words. Example: 2|Nobody is here yet, so I call them.',
].join('\n');

const TRIAL = {
  'trial-threshold': 'Find the pitch that draws it. Closer pitches give stronger readings. When it walks to the bars, play the SAME pitch from another speaker. Loudness 2 is enough; louder makes it angry.',
  'trial-silence': 'Find out what still reaches it when it can neither see nor hear. Change lamp, pen and source, and compare.',
  'trial-counter': 'Find the pitch that drives it back. It is not the one that draws it. When it backs into the corner, play the SAME pitch again. Loudness 2 is enough.',
};
const trialSystem = (kind) => [
  `You run an experiment on one of the dead, behind bars, with a loudspeaker. ${TRIAL[kind]}`,
  kind === 'trial-silence'
    ? 'Answer with ONE line: lamp=on|off pen=open|muffled source=speaker|thumper loud=1-5, then a vertical bar and your reason in under 20 words. Example: lamp=off pen=open source=speaker loud=2|First without light.'
    : `Answer with ONE line: pitch=${PITCH.MIN}-${PITCH.MAX} (steps of ${PITCH.STEP}) loud=1-5 speaker=left|right|back, then a vertical bar and your reason in under 20 words. Example: pitch=120 loud=2 speaker=left|Starting low.`,
].join('\n');

const why = (line) => line.split('|').slice(1).join('|').replace(/\s+/g, ' ').trim().slice(0, 160);

export function parsePick(text, n) {
  const line = String(text || '').split('\n').find((l) => /^\W*\d+\s*(\||$)/.test(l));
  const pick = line ? +line.match(/\d+/)[0] - 1 : -1;
  return pick >= 0 && pick < n ? { pick, why: why(line) } : null;
}

export function parseTrial(text, kind) {
  const line = String(text || '').split('\n').find((l) => /(pitch|lamp)\s*=/.test(l));
  if (!line) return null;
  const head = line.split(/\|(?![^=]*=)/)[0], get = (k) => (head.match(new RegExp(`${k}\\s*=\\s*([a-z0-9]+)`, 'i')) || [])[1]?.toLowerCase();
  const loud = Math.max(1, Math.min(5, +get('loud') || 2));
  if (kind === 'trial-silence') return { trial: { dark: get('lamp') === 'off', hush: get('pen') === 'muffled', thumper: get('source') === 'thumper', loud }, why: why(line) };
  const pitch = +get('pitch');
  return Number.isFinite(pitch) && pitch > 0 ? { trial: { pitch, loud, speaker: get('speaker') || 'left' }, why: why(line) } : null;
}

// { decide, calls(), failed(), name }. `ask` and `cfg` can be replaced in tests.
export async function modelDecider(story, { ask = chat, cfg = null, log = console.log } = {}) {
  const c = cfg || await readConfig();
  if (!cfg && !c.apiKey && /ollama\.com/.test(c.baseUrl)) throw new Error('no model to ask: set the key on /llm or OLLAMA_API_KEY');
  const model = c.simModel || c.leaderModel;
  const plain = scripted(); // reads the results and tries the next pitch, for when the model does not
  let calls = 0, failed = 0;
  const call = async (system, user, parse) => {
    for (let t = 0; t < 2 && calls < MAX_CALLS; t++) {
      calls++;
      const r = await ask({ ...c, think: 'off', temperature: 0.6 }, { system, user, model, numPredict: 90, timeoutMs: 20000, tag: 'story' });
      const got = r.ok && parse(r.raw || r.text);
      if (got) return got;
    }
    failed++;
    return null;
  };
  const decide = async ({ kind, situation, options }) => {
    if (kind.startsWith('trial')) {
      const r = await call(trialSystem(kind), situation, (t) => parseTrial(t, kind));
      if (r) log(`      ${JSON.stringify(r.trial)} ${r.why}`);
      return r || { ...plain({ kind, situation, options }), why: '(no usable answer)' };
    }
    const r = await call(kind === 'lock' ? LEVERS : SYSTEM(story), `${situation}\n\nWhat do you do?\n${options.map((o, i) => `${i + 1}. ${o}`).join('\n')}`, (t) => parsePick(t, options.length));
    if (r) log(`      ${options[r.pick]}  -  ${r.why}`);
    return r || { ...(kind === 'lock' ? plain({ kind, situation, options }) : { pick: 0 }), why: '(no usable answer)' };
  };
  return { decide, calls: () => calls, failed: () => failed, name: model };
}
