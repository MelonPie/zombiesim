// Who may cut off whom in story mode: the real StoryUI and voices, with a page and a loudspeaker
// that only note what is being said. Once with the recordings, once with the browser's own voice.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { readFileSync } from 'node:fs';
import { lineId, chapterLine, endingParts, spoken } from '../shared/voicelines.js';
import { STORIES } from '../shared/stories/index.js';

const shared = new URL('../shared/', import.meta.url).href;
register(`data:text/javascript,${encodeURIComponent(`export const resolve = (s, c, next) => s.endsWith('/publicUrl.js')
  ? { url: 'data:text/javascript,export const publicUrl = (p) => p;', shortCircuit: true }
  : next(s.startsWith('@shared/') ? '${shared}' + s.slice(8) : s, c);`)}`);

// ---- a page that shows nothing ----
class Node {
  constructor() {
    const names = new Set();
    this.style = {}; this.children = [];
    this.classList = { add: (...c) => c.forEach((x) => names.add(x)), remove: (...c) => c.forEach((x) => names.delete(x)), contains: (c) => names.has(c), toggle: (c, on = !names.has(c)) => { if (on) names.add(c); else names.delete(c); } };
  }
  set className(v) { this.classList.add(...v.split(' ')); }
  get firstChild() { return this.children[0]; }
  appendChild(e) { this.children.push(e); return e; }
  append(...e) { this.children.push(...e); }
  replaceChildren(...e) { this.children = e; }
  addEventListener() {}
}
const root = new Node();
globalThis.document = { createElement: () => new Node(), createTextNode: (t) => t, getElementById: (id) => (id === 'uiroot' ? root : null) };
globalThis.requestAnimationFrame = () => {};
const later = globalThis.setTimeout; // the chapter card's nine seconds must not keep the test running
globalThis.setTimeout = (...a) => later(...a).unref();
globalThis.localStorage = { getItem: () => null, setItem() {} };

// ---- the loudspeaker ---- everything audible right now
const audible = new Set();
globalThis.Audio = class {
  constructor(src) { this.text = src.match(/voice\/(.+)\.mp3/)[1]; }
  play() { audible.add(this); return Promise.resolve(); }
  pause() { audible.delete(this); }
  finish() { audible.delete(this); this.onended?.(); }
};
globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
const synth = {
  list: [], getVoices: () => [], addEventListener() {},
  speak(u) { u.finish = () => { this.list.shift(); audible.delete(u); u.onend?.(); if (this.list[0]) audible.add(this.list[0]); }; this.list.push(u); if (this.list.length === 1) audible.add(u); },
  cancel() { for (const u of this.list.splice(0)) { audible.delete(u); queueMicrotask(() => u.onerror?.()); } },
};
globalThis.window = { speechSynthesis: synth };

const manifest = JSON.parse(readFileSync(new URL('../client/public/voice/manifest.json', import.meta.url), 'utf8'));
let recorded = manifest;
globalThis.fetch = async () => ({ ok: true, json: async () => new Proxy({}, { get: (_, id) => recorded[id] }) });
const { StoryUI } = await import('../client/story/ui.js');
const { voiceReady } = await import('../client/audio/voice.js');
await voiceReady();

// ---- the story ----
const S = STORIES[0], chapter = (i) => ({ n: i + 1, of: S.chapters.length, title: S.chapters[i].title, intro: S.chapters[i].intro });
const talks = Object.values(S.talks), [A, B] = [talks[0], talks.find((t) => t.who !== talks[0].who)];
const talkOf = (t) => ({ who: t.who, name: S.cast[t.who].name, female: false, text: t.text, answers: t.answers.map((a) => a.t) });
const view = (more = {}) => ({ story: S.id, you: S.you, chapter: chapter(0), goal: { text: 'goal', kind: 'go' }, tools: {}, people: {}, objects: [], placed: [], notes: [], bag: [], lock: null, trial: null, talk: null, using: null, message: null, ...more });
const ending = { story: S.id, ending: { id: S.endings[0].id, title: S.endings[0].title, text: S.endings[0].text, lines: [] }, endings: [] };

const who = { you: S.voices.you, narrator: S.voices.narrator };
const heard = () => [...audible].map((a) => a.text);
const line = (person, text) => (recorded === manifest ? lineId(who[person] || S.cast[person].voice, text) : spoken(text));
const mine = line.bind(null, 'you'), narrator = line.bind(null, 'narrator');
const finish = async () => { [...audible][0].finish(); await Promise.resolve(); };
// what is said from now to the end, one after the other
const rest = async () => { const out = []; while (audible.size) { assert.equal(audible.size, 1, 'one voice at a time'); out.push(...heard()); await finish(); } return out; };

// In a conversation with A, the intro and their line already said.
async function talking() {
  audible.clear(); synth.list.length = 0;
  const sent = [], ui = new StoryUI({ send: (_, m) => sent.push(m) }, { add() {}, remove() {} }, null, { grab() {}, release() {}, setDay() {}, me: () => null });
  ui.apply(view()); await rest();
  ui.apply(view({ talk: talkOf(A) })); await rest();
  return Object.assign(ui, { sent });
}
const said = A.answers[0].t;

for (const [kind, lines] of [['recorded', manifest], ['browser voice', {}]]) {
  const check = (name, run) => test(`${name} (${kind})`, async () => { recorded = lines; await run(); });

  check('the last answer is said to its end while the box is already gone', async () => {
    const ui = await talking();
    ui.key('Digit1');
    assert.deepEqual(ui.sent, [{ action: 'answer', n: 0 }]);
    ui.apply(view());
    assert.ok(ui.box.classList.contains('hidden'));
    assert.equal(ui.panel, false);
    assert.deepEqual(await rest(), [mine(said)]);
  });

  check('a new chapter waits for the last answer, its card does not', async () => {
    const ui = await talking();
    ui.key('Digit1');
    ui.apply(view({ chapter: chapter(1) }));
    assert.ok(!ui.card.classList.contains('hidden'));
    assert.deepEqual(await rest(), [mine(said), narrator(chapterLine(chapter(1)))]);
  });

  check('the ending waits for the last answer, its page does not', async () => {
    const ui = await talking();
    ui.key('Digit1');
    ui.apply(ending);
    assert.ok(!ui.end.classList.contains('hidden'));
    assert.deepEqual(await rest(), [mine(said), ...endingParts(ending.ending, []).map(narrator)]);
  });

  check('walking away silences them', async () => {
    const ui = await talking();
    ui.apply(view({ talk: talkOf(B) }));
    assert.deepEqual(heard(), [line(B.who, B.text)]);
    ui.apply(view());
    assert.deepEqual(heard(), []);
  });

  check('walking away after an answer that went on silences them too', async () => {
    const ui = await talking();
    ui.key('Digit1');
    ui.apply(view({ talk: { ...talkOf(A), text: B.text, who: B.who } }));
    await finish();
    assert.deepEqual(heard(), [line(B.who, B.text)]);
    ui.apply(view());
    assert.deepEqual(heard(), []);
  });

  check('Esc silences them at once', async () => {
    const ui = await talking();
    ui.apply(view({ talk: talkOf(B) }));
    ui.key('Escape');
    assert.deepEqual(heard(), []);
    ui.apply(view());
    assert.deepEqual(await rest(), []);
  });

  check('whoever is spoken to next waits for the last answer', async () => {
    const ui = await talking();
    ui.key('Digit1');
    ui.apply(view());
    ui.apply(view({ talk: talkOf(B) }));
    assert.deepEqual(await rest(), [mine(said), line(B.who, B.text)]);
  });

  check('a new conversation cuts off the narrator', async () => {
    const ui = await talking();
    ui.key('Digit1');
    ui.apply(view({ chapter: chapter(1) }));
    await finish();
    assert.deepEqual(heard(), [narrator(chapterLine(chapter(1)))]);
    ui.apply(view({ chapter: chapter(1), talk: talkOf(B) }));
    assert.deepEqual(await rest(), [line(B.who, B.text)]);
  });

  check('a new conversation drops the waiting narrator, not the last answer', async () => {
    const ui = await talking();
    ui.key('Digit1');
    ui.apply(view({ chapter: chapter(1) }));
    ui.apply(view({ chapter: chapter(1), talk: talkOf(B) }));
    assert.deepEqual(await rest(), [mine(said), line(B.who, B.text)]);
  });

  check('a chapter that begins as one walks away is still introduced', async () => {
    const ui = await talking();
    ui.apply(view({ chapter: chapter(1) }));
    assert.deepEqual(await rest(), [narrator(chapterLine(chapter(1)))]);
  });
}

test('a recording and the browser voice take turns', async () => {
  const id = lineId(who.you, said);
  recorded = { [id]: manifest[id] };
  const ui = await talking();
  ui.key('Digit1');
  ui.apply(view({ chapter: chapter(1) }));
  assert.deepEqual(await rest(), [id, spoken(chapterLine(chapter(1)))]);
});

test('a browser voice that never reports its end does not silence the rest', async (t) => {
  recorded = {};
  const ui = await talking();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  ui.key('Digit1');
  ui.apply(view({ chapter: chapter(1) }));
  for (let s = 0; s < 60 && heard()[0] === mine(said); s++) t.mock.timers.tick(1000);
  assert.deepEqual(heard(), [narrator(chapterLine(chapter(1)))]);
});

test('taking the belt takes the box off the bench in front of the player, not the bench', () => {
  const shown = new Set(), scene = { add: (...o) => o.forEach((x) => shown.add(x)), remove: (o) => shown.delete(o) };
  const ui = new StoryUI({ send() {} }, scene, null, { grab() {}, release() {}, setDay() {}, me: () => null });
  const bench = (look, on) => ({ id: 'beltbox', name: 'Tool bench', look, x: 1, y: 2, z: 3, on });
  const parts = () => { assert.equal(shown.size, 1); const [g] = shown; assert.deepEqual(g.position.toArray(), [1, 2, 3]); return g.children.map((c) => [...Object.values(c.geometry.parameters).slice(0, 3), ...c.position.toArray()].join(' ')); };
  ui.apply(view({ objects: [bench('bench', true)] }));
  const before = parts();
  assert.equal(ui.things().length, 1);
  ui.apply(view({ objects: [bench('benchbare', false)] }));
  assert.deepEqual(parts(), before.slice(0, 3), 'top and both sides, no box');
  assert.deepEqual(ui.things(), [], 'no prompt');
});

test('the trial desk goes dark in its place, without a prompt (#37)', () => {
  const shown = new Set(), scene = { add: (...o) => o.forEach((x) => shown.add(x)), remove: (o) => shown.delete(o) };
  const ui = new StoryUI({ send() {} }, scene, null, { grab() {}, release() {}, setDay() {}, me: () => null });
  const show = (look, on) => {
    ui.apply(view({ objects: [{ id: 'trialdesk', name: 'Trial desk', look, x: 1, y: 2, z: 3, on }] }));
    assert.equal(shown.size, 1); const [g] = shown; assert.deepEqual(g.position.toArray(), [1, 2, 3]);
    return { parts: g.children.map((c) => [...Object.values(c.geometry.parameters).slice(0, 3), ...c.position.toArray()].join(' ')), glow: g.children.filter((c) => c.material.emissive.getHex() !== 0).length };
  };
  const off = show('deskoff', false);
  assert.deepEqual([off.glow, ui.things().length], [0, 0]);
  const on = show('desk', true);
  assert.deepEqual([on.glow, ui.things().length], [1, 1]);
  assert.deepEqual(on.parts, off.parts, 'the same desk');
});

test('in the flight the panel has the two gates and nothing else, and closes when both are up (#52)', () => {
  let grabbed = 0; const sent = [], hooks = { grab() { grabbed++; }, release() { grabbed = 0; }, setDay() {}, me: () => null };
  const ui = new StoryUI({ send: (_, m) => sent.push(m) }, { add() {}, remove() {} }, null, hooks);
  const gates = (more) => view({ objects: [{ id: 'levers', name: 'Levers', look: 'none', x: 0, y: 0, z: 0, on: true }], lock: { outer: false, inner: false, horn: false, tunnel: 0, chamber: 0, pen: 0, flight: true, ...more } });
  const text = (e) => (typeof e === 'string' ? e : (e.textContent || '') + e.children.map(text).join(' '));
  ui.apply(gates()); ui.things()[0].run();
  assert.ok(ui.panel && grabbed);
  assert.match(text(ui.lock), /1 Outer up.*2 Inner up/); assert.doesNotMatch(text(ui.lock), /horn|down|0/i); assert.match(text(ui.lock), /Raise both, then run\./);
  ui.key('Digit1'); ui.key('Digit2'); ui.key('Digit3');
  assert.deepEqual(sent.map((m) => m.what), ['outer', 'inner']);
  ui.apply(gates({ outer: true })); assert.match(text(ui.lock), /Outer is up/);
  ui.apply(view()); assert.ok(!ui.panel && !grabbed && ui.lock.classList.contains('hidden'));
});

test('a call is said once, in their own voice, over their head, and does not cut off Juna (#52)', async () => {
  recorded = {};
  const ui = await talking(), bubbles = [], c = S.calls[0];
  ui.hooks.bubble = (...a) => bubbles.push(a);
  const people = { h7: { id: c.who, name: S.cast[c.who].name } }, call = { n: 1, id: 'h7', name: S.cast[c.who].name, female: false, text: c.text };
  ui.key('Digit1');
  ui.apply(view({ people, call })); ui.apply(view({ people, call }));
  assert.deepEqual(await rest(), [mine(said), spoken(c.text)]);
  assert.deepEqual(bubbles, [['h7', c.text]]);
  recorded = manifest;
  ui.apply(view({ people, call: { ...call, n: 2 } }));
  assert.deepEqual(await rest(), [lineId(S.cast[c.who].voice, c.text)]);
});
