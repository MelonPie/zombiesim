// The stories of story mode, in the order the selection shows them. A story is data only:
// people, places, objects, chapters with goals, conversations and endings. What the words
// mean is documented at the top of server/story/StoryRunner.js.
import { quietHours } from './quietHours.js';

export const STORIES = [quietHours];
export const storyById = (id) => STORIES.find((s) => s.id === id) || null;

const KINDS = ['go', 'talk', 'use', 'carry', 'lock', 'trial', 'hold', 'find'];

// Everything in a story that leads nowhere, as readable lines. Empty for a sound one.
export function check(s) {
  const bad = [], place = (p, at) => { if (!s.places[p]) bad.push(`${at}: no place "${p}"`); };
  const node = (n, at) => { if (!s.talks[n]) bad.push(`${at}: no conversation "${n}"`); };
  const reached = new Set(), sets = new Set(), asks = [];
  const effects = (list, at) => {
    for (const e of list || []) {
      if (e.set) sets.add(e.set);
      if (e.to) place(e.to, at);
      if (e.gather) place(e.gather, at);
      if (e.at) place(e.at, at);
    }
  };
  const cond = (c, at) => { for (const f of [].concat(c || [])) asks.push([f.replace(/^!/, ''), at]); };
  for (const [id, o] of Object.entries(s.objects)) { place(o.at, `object ${id}`); for (const c of [o.if, o.turns, o.stops]) cond(c, `object ${id}`); effects(o.do, `object ${id}`); }
  for (const [who, list] of Object.entries(s.haunts || {})) { if (!s.cast[who]) bad.push(`haunts: unknown "${who}"`); for (const p of list) place(p, `haunts of ${who}`); }
  for (const c of s.calls || []) { if (!s.cast[c.who]) bad.push(`calls: unknown "${c.who}"`); if (!['up', 'below', 'gates', 'open'].includes(c.when)) bad.push(`calls: no moment "${c.when}"`); }
  for (const [id, c] of Object.entries(s.cast)) if (!c.voice) bad.push(`${id}: no voice`);
  for (const k of ['you', 'narrator']) if (!s.voices?.[k]) bad.push(`no voice for ${k}`);
  for (const [id, c] of Object.entries(s.cast)) if (c.home) place(c.home, id); else for (const ch of s.chapters) if (!ch.people[id]) bad.push(`${ch.id}: where is ${id}?`);
  for (const c of s.chapters) {
    for (const [who, p] of Object.entries(c.people || {})) { if (!s.cast[who]) bad.push(`${c.id}: unknown "${who}"`); place(p, c.id); }
    place(c.start, c.id);
    for (const g of c.goals) {
      if (g.gone) continue;
      const at = `${c.id}/${g.id}`;
      if (!KINDS.includes(g.kind)) bad.push(`${at}: kind "${g.kind}"`);
      if (g.kind === 'go') place(g.to, at);
      if (g.from) place(g.from, at);
      if (g.steps) for (const k of ['up', 'gates', 'run']) if (!g.steps[k]) bad.push(`${at}: no text for the step "${k}"`);
      if (g.shut) for (const who of [g.shut.by, g.shut.in]) if (!s.cast[who]) bad.push(`${at}: unknown "${who}"`);
      if (g.kind === 'trial' && !s.cast[g.observer]) bad.push(`${at}: nobody observes`);
      if (g.kind === 'talk') { node(g.node, at); reached.add(g.node); if (!s.cast[g.who]) bad.push(`${at}: unknown "${g.who}"`); }
      if ((g.kind === 'use' || g.kind === 'find') && !s.objects[g.object]) bad.push(`${at}: no object "${g.object}"`);
      if (g.kind === 'hold') for (const w of g.waves) for (const p of w.from) place(p, at);
      cond(g.if, at); effects(g.start, at); effects(g.do, at);
    }
  }
  for (const lines of Object.values(s.smalltalk)) for (const l of lines) cond(l.if, 'smalltalk');
  for (const [id, t] of Object.entries(s.talks)) {
    if (!s.cast[t.who]) bad.push(`${id}: unknown "${t.who}"`);
    if (!t.answers.length) bad.push(`${id}: no way on`);
    if (!t.answers.some((a) => !a.if)) bad.push(`${id}: every answer has a condition`);
    for (const a of t.answers) {
      if (a.to) { node(a.to, id); reached.add(a.to); }
      cond(a.if, id); effects(a.do, id);
    }
  }
  for (const id of Object.keys(s.talks)) if (!reached.has(id)) bad.push(`conversation "${id}" is never reached`);
  for (const e of s.endings) { cond(e.if, `ending ${e.id}`); for (const l of e.lines) cond(l.if, `ending ${e.id}`); }
  const given = new Set([...sets, ...Object.keys(s.items).map((i) => `has_${i}`)]);
  for (const [f, at] of asks) if (!given.has(f)) bad.push(`${at}: nothing ever sets "${f}"`);
  return bad;
}
