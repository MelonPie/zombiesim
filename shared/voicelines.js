// Every fixed line of the game that is spoken, and who speaks it. scripts/voice-lines.mjs
// records them all with a local voice model into client/public/voice/, the client plays the
// recording (client/audio/voice.js) and falls back to the browser's voices where there is none.
// A recording is named after a hash of voice and text, so a changed line is recorded anew and
// an unchanged one never again.
//
// A new source of lines: add it to `allLines`. Lines a model writes while the game runs (the
// organized horde, the long simulation) cannot be recorded beforehand.

import { STORIES } from './stories/index.js';

// Kokoro voices (af_/bf_ women, am_/bm_ men; American, British). See tools/voice/.
export const BARK_VOICES = { female: 'af_bella', male: 'am_michael' };

// What the survivors call out (server/survivorAI.js `say`). test/voice.test.js keeps this
// list complete.
export const BARKS = [
  'Help!', 'Coming!', 'Right behind you.', "I'll hold here.", "I'll keep an eye out.", "I'll see what I can find.",
  "I'll work at the base.", 'There is no base to work at.',
  "I'll guard this place.", 'There is no building here to guard.', "There's nothing left here.",
];

// ---- the browser's own voices, where nothing was recorded ----
const FEMALE = /female|woman|samantha|victoria|karen|moira|tessa|fiona|zira|susan|hazel|serena|allison|ava|kate|libby|sonia|jenny|aria|emma|amy|joanna|salli|kimberly/i;
const MALE = /\bmale\b|man\b|daniel|alex\b|fred|david|mark|george|ryan|guy|arthur|oliver|thomas|brian|matthew|joey|justin|tom\b|rishi|aaron/i;

function hash(text) {
  let h = 2166136261;
  for (const c of String(text)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

// The voice for one speaker out of a list like speechSynthesis.getVoices(). Pure, for the tests.
// `female`: true, false, or null for the narrator. Returns { voice, pitch, rate }.
export function pickVoice(voices, name, female) {
  const english = voices.filter((v) => /^en/i.test(v.lang || ''));
  const pool = english.length ? english : voices;
  const kind = female === null ? pool : pool.filter((v) => (female ? FEMALE : MALE).test(v.name) && !(female ? MALE : FEMALE).test(v.name));
  const from = kind.length ? kind : pool, h = hash(name);
  const voice = from.length ? from[h % from.length] : null;
  // no voice of the right kind: pitch does the work
  const shift = kind.length || female === null ? 0 : female ? 0.35 : -0.3;
  const pitch = female === null ? 0.9 : Math.max(0.5, Math.min(1.8, 1 + shift + (((h >>> 8) % 9) - 4) * 0.04));
  const rate = female === null ? 0.92 : 0.95 + (((h >>> 16) % 7) - 3) * 0.025;
  return { voice, pitch, rate };
}

// What is said, without what is only written: stage directions in brackets, typographic quotes.
export const spoken = (text) => String(text).replace(/\([^)]*\)/g, '').replace(/[“”"]/g, '').replace(/\s+/g, ' ').trim();

// The name of the recording of `text` in `voice`: two FNV-1a hashes, 16 hex digits.
export function lineId(voice, text) {
  const s = `${voice}|${spoken(text)}`;
  let a = 0x811c9dc5, b = 0x01000193;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 16777619); b = Math.imul(b ^ c, 2246822519) ^ (b >>> 13); }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}

// The pieces of an ending, as they are read: title, text, then each line that applies.
export const endingParts = (e, lines) => [e.title, e.text, ...lines];
export const chapterLine = (c) => `${c.title}. ${c.intro}`;

function storyLines(s) {
  const out = [], add = (voice, text, from) => out.push({ voice, text: spoken(text), from });
  for (const c of s.chapters) add(s.voices.narrator, chapterLine(c), `${s.id} chapter ${c.id}`);
  for (const [id, t] of Object.entries(s.talks)) {
    add(s.cast[t.who].voice, t.text, `${s.id} ${id}`);
    for (const a of t.answers) add(s.voices.you, a.t, `${s.id} ${id} answer`);
  }
  for (const [who, lines] of Object.entries(s.smalltalk)) for (const l of lines) add(s.cast[who].voice, l.t, `${s.id} smalltalk ${who}`);
  for (const c of s.calls || []) add(s.cast[c.who].voice, c.text, `${s.id} call ${c.when}`);
  add(s.voices.you, 'See you later.', `${s.id} smalltalk answer`);
  for (const e of s.endings) for (const p of endingParts(e, e.lines.map((l) => l.t))) add(s.voices.narrator, p, `${s.id} ending ${e.id}`);
  return out;
}

// [{ voice, text, from }], every one once.
export function allLines() {
  const all = [...STORIES.flatMap(storyLines), ...BARKS.flatMap((t) => Object.values(BARK_VOICES).map((voice) => ({ voice, text: t, from: 'survivor call' })))];
  const seen = new Set();
  return all.filter((l) => { const k = lineId(l.voice, l.text); if (seen.has(k)) return false; seen.add(k); return true; });
}
