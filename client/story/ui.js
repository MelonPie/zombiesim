// Everything story mode draws over the shared game: goal and marker, conversations, journal,
// the trial desk, what one can use, and the ending. It only shows what the server sends
// (S2C.STORY, StoryRunner.view) and sends back what was pressed.
import * as THREE from 'three';
import { C2S } from '@shared/protocol.js';
import { makeProp } from './props.js';
import { Poles } from './poles.js';
import { makeLift } from '../render/mine.js';
import { SILO } from '@shared/worldgen.js';
import { STORY_SIZES, storyBox } from '@shared/solids.js';
import { placeMarkers } from './markers.js';
import { Voices } from './voice.js';
import { sfx } from '../audio/sfx.js';
import { hear } from '../audio/hearing.js';
import { storyById } from '@shared/stories/index.js';
import { endingParts, chapterLine } from '@shared/voicelines.js';

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
// How far the mended generator is heard, in metres: along the floor, and up or down (a storey is
// 3.5 m), where it is whole up to NEAR and gone at FAR. UNDER: what is left while somebody speaks.
const HUM = { REACH: 14, NEAR: 1, FAR: 2.5, UNDER: 0.4 };
// The horn at the cave gates carries much further; a metre up or down counts as UP metres.
const HORN = { REACH: 60, UP: 3, UNDER: 0.4 };
// The speakers of the trial desk: REACH in metres, BACK is what is left of the one behind the cell.
const DESK = { REACH: 30, BACK: 0.7, UNDER: 0.4, AGAIN: 100 }; // AGAIN: ms between two presses of Play
const FAN = { SPEED: 4, UP: 4, DOWN: 9 }; // radians a second, and the seconds to get there and to a stop
const TOOLS = [['lure', 'Q', 'Lure'], ['repeller', 'X', 'Repeller']];

export class StoryUI {
  // hooks: grab() frees the mouse for a panel, release() gives it back, setDay(phase),
  // me() and person(id) are positions, engine() that of the generator once it runs,
  // bubble(id, text) over somebody's head, ear() where one listens from and looks ({ x, y, z, yaw }); more in poles.js
  constructor(net, scene, camera, hooks) {
    Object.assign(this, { net, scene, camera, hooks, view: null, props: new Map(), journal: false, desk: false, levers: false, pitch: 100, loud: 2, speaker: 'left' });
    const root = document.getElementById('uiroot');
    this.goal = root.appendChild(el('div', 'story-goal hidden'));
    this.markers = Array.from({ length: 3 }, () => root.appendChild(el('div', 'story-marker hidden')));
    this.tools = root.appendChild(el('div', 'story-tools hidden'));
    this.line = root.appendChild(el('div', 'story-line hidden'));
    this.bar = root.appendChild(el('div', 'story-use hidden'));
    this.bar.append(el('i'));
    this.card = root.appendChild(el('div', 'story-card hidden'));
    this.box = root.appendChild(el('div', 'story-panel story-talk hidden'));
    this.book = root.appendChild(el('div', 'story-panel story-journal hidden'));
    this.bench = root.appendChild(el('div', 'story-panel story-desk hidden'));
    this.lock = root.appendChild(el('div', 'story-panel story-lock hidden'));
    this.end = root.appendChild(el('div', 'story-panel story-end hidden'));
    this._buildDesk();
    this.poles = new Poles(scene, hooks);
    this.voices = new Voices();
    this._voiceSettings();
    const loop = (t) => { requestAnimationFrame(loop); this._frame(t); };
    requestAnimationFrame(loop);
  }

  // The recorded voice of a person, Juna ('you') or the narrator, from the story file.
  voice(who) { const s = storyById(this.view?.story); return s ? (s.cast[who]?.voice || s.voices?.[who]) : null; }

  send(action, more = {}) { this.net.send(C2S.STORY, { action, ...more }); }
  // Is something open that needs the mouse and the keys?
  get panel() { return !!(this.view?.talk || this.journal || (this.desk && this.view?.trial) || (this.levers && this.view?.lock) || this.view?.ending); }

  apply(v) {
    const was = this.view, had = this.panel;
    this.view = v;
    // Walked away: they fall silent. Closed by an answer: that sentence is said to its end.
    if (was?.talk && !v.talk) { if (!this._answered) this.voices.stop(); this._answered = false; }
    if (v.ending) { this._ending(v); if (!had) this.hooks.grab(); return; }
    if (was?.chapter?.n !== v.chapter.n) { this._chapter(v.chapter); if (v.time !== undefined) this.hooks.setDay(v.time); }
    this._goal(v.goal);
    this._tools(v);
    if (JSON.stringify(was?.talk) !== JSON.stringify(v.talk)) this._talk(v.talk);
    if (v.message && v.message.n !== was?.message?.n) this._say(v.message.text);
    if (v.call && v.call.n !== was?.call?.n) this._call(v.call, v.people[v.call.id]?.id);
    if (v.using?.id !== was?.using?.id) this._using(v.using);
    if (!v.lock) this.levers = false;
    this._lock(v.lock);
    if (!v.trial) this.desk = false;
    this._desk(v.trial);
    if (this.journal) this._journal();
    this._things(v);
    if (this.panel && !had) this.hooks.grab(); else if (!this.panel && had) this.hooks.release();
  }

  // ---- things in the world ----
  things() {
    const v = this.view;
    if (!v?.objects) return [];
    return v.objects.filter((o) => o.on).map((o) => ({
      x: o.x, y: o.y, z: o.z,
      label: o.id === 'levers' ? '<b>E</b> Work the cave gates' : o.id === 'trialdesk' ? '<b>E</b> Sit down at the trial desk' : `${o.hold ? 'Hold ' : ''}<b>E</b> ${o.item ? `Take: ${o.item}` : o.name}`,
      run: () => { if (o.id === 'levers') { this.levers = true; this._lock(this.view.lock || { outer: false, inner: false, horn: false, tunnel: 0, chamber: 0, pen: 0 }); this.hooks.grab(); } else if (o.id === 'trialdesk') { this.desk = true; this._desk(this.view.trial); this.hooks.grab(); } else this.send('use', { id: o.id }); },
    }));
  }
  talkTo(humanId) { const p = this.view?.people?.[humanId]; if (p) this.send('talk', { id: p.id }); }
  letGo() { if (this.view?.using) this.send('release'); }

  _things(v) {
    const want = new Map();
    for (const o of v.objects) if (o.look !== 'none' && o.look !== 'mark') want.set(o.id, o);
    v.placed.forEach((p, i) => want.set(`placed${p.kind}${i}${p.x}`, { ...p, look: p.kind }));
    for (const [id, g] of this.props) if (want.get(id)?.look !== g.userData.look) { this.scene.remove(g); this.props.delete(id); this.hooks.solids?.().remove(`story:${id}`); }
    for (const [id, o] of want) {
      let g = this.props.get(id);
      if (!g) { g = makeProp(o.look); g.userData.look = o.look; this.scene.add(g); this.props.set(id, g); if (STORY_SIZES[o.look]) this.hooks.solids?.().add(storyBox(o, o.y > -1)); }
      g.position.set(o.x, o.y, o.z); g.rotation.y = o.rot || 0; g.userData.turns = o.turns;
    }
  }

  // ---- the lift ----  the server says where it is five times a second; in between it goes on at
  // its own speed, so that whoever rides sees it move like they do.
  _lift(dt) {
    const v = this.view?.lift;
    if (!v) return;
    const { LIFT, SHAFT } = SILO, mid = (r) => [(r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2];
    if (!this.lift) {
      this.lift = Object.assign(makeLift(v.up - v.down), { y: v.y, seen: v, lid: +v.lid, shut: +v.shaft });
      const { deck, frame, lids, hatch } = this.lift, [x, z] = mid(LIFT), [hx, hz] = mid(SHAFT);
      deck.position.set(x, v.y + 0.02, z); frame.position.set(x, v.down, z);
      for (const l of lids) l.position.set(x, v.up + 0.01, z);
      for (const l of hatch) l.position.set(hx, v.up + 0.01, hz);
      this.scene.add(deck, frame, ...lids, ...hatch);
    }
    const l = this.lift;
    if (v !== l.seen) { l.seen = v; if (Math.abs(v.y - l.y) > 1.5) l.y = v.y; l.off = v.y - l.y; }
    const go = v.to - v.y, step = Math.abs(go) > 0.05 ? Math.sign(go) * 0.75 * dt : 0, fix = (l.off || 0) * Math.min(1, dt * 5);
    l.y += step + fix; l.off = (l.off || 0) - fix;
    if (!step && Math.abs(v.y - l.y) < 0.02) l.y = v.y;
    l.deck.position.y = l.y + 0.02;
    // the leaves slide away under the ground on both sides
    const slide = (key, to, leaves, r) => { l[key] += Math.max(-dt * 1.6, Math.min(dt * 1.6, to - l[key])); const w = (r.x1 - r.x0) / 4, [x] = mid(r); leaves.forEach((m, i) => { m.position.x = x + (i ? 1 : -1) * (w + (1 - l[key]) * w * 2.02); m.position.y = v.up + 0.01 - (l[key] < 0.999 ? 0.12 : 0); m.visible = l[key] > 0.01; }); };
    slide('lid', +v.lid, l.lids, LIFT); slide('shut', +v.shaft, l.hatch, SHAFT);
  }

  // ---- keys ---- true when the key was meant for the story
  key(code) {
    const v = this.view;
    if (!v || v.ending) return !!v?.ending;
    const n = code.startsWith('Digit') ? +code.slice(5) - 1 : -1;
    if (v.talk) {
      if (v.talk.answers[n] !== undefined) this._answer(n);
      else if (code === 'KeyE' && v.talk.answers.length === 1) this._answer(0);
      else if (code === 'Escape') { this._answered = false; this.voices.stop(); this.send('leave'); }
      return true;
    }
    if (code === 'KeyJ') { this.journal = !this.journal; this._journal(); if (this.journal) this.hooks.grab(); else this.hooks.release(); return true; }
    if (this.journal) { if (code === 'Escape') { this.journal = false; this._journal(); this.hooks.release(); } return true; }
    if (this.desk && v.trial) { if (code === 'Escape' || code === 'KeyE') this._leaveDesk(); else if (code === 'Enter') this._play(); return true; }
    if (this.levers && v.lock) {
      const what = (v.lock.flight ? { Digit1: 'outer', Digit2: 'inner' } : { Digit1: 'horn', Digit2: 'outer', Digit3: 'inner' })[code];
      if (what) this.send('lock', { what }); else if (code === 'Escape' || code === 'KeyE') this._leaveLock();
      return true;
    }
    if (code === 'KeyQ') { this.send('tool', { tool: 'lure' }); return true; }
    if (code === 'KeyX') { this.send('tool', { tool: 'repeller' }); return true; }
    return false;
  }

  // ---- goal, marker, tools ----
  _goal(g) {
    this.goal.classList.remove('hidden');
    this.goal.replaceChildren(el('small', '', this.view.chapter.title), el('div', '', g.text));
    if (g.of) this.goal.append(el('span', '', `${g.n} of ${g.of}`));
    if (g.waves) this.goal.append(el('span', '', `Attack ${g.wave} of ${g.waves} · ${g.left} left`));
  }
  _tools(v) {
    const have = TOOLS.filter(([id]) => v.tools[id]);
    this.tools.classList.toggle('hidden', !have.length);
    this.tools.replaceChildren(...have.map(([id, k, name]) => {
      const e = el('div', id === 'repeller' && v.repel ? 'on' : ''); e.append(el('b', '', k), document.createTextNode(` ${name}${v.tools[id] > 1 ? ` ×${v.tools[id]}` : ''}`)); return e;
    }));
  }
  _say(text) {
    this.line.textContent = text; this.line.classList.remove('hidden');
    clearTimeout(this.lineT); this.lineT = setTimeout(() => this.line.classList.add('hidden'), 2500 + text.length * 45);
  }
  // Somebody calls the player: heard wherever one is, and over their head. (The line on the screen is a message.)
  _call(c, who) {
    this.voices.say(c.text, c.name, c.female, { cut: 'others', voice: this.voice(who) });
    this.hooks.bubble?.(c.id, c.text);
  }
  _chapter(c) {
    this.card.replaceChildren(el('small', '', `Chapter ${c.n} of ${c.of}`), el('h2', '', c.title), el('p', '', c.intro));
    this.voices.say(chapterLine(c), 'narrator', null, { cut: 'others', voice: this.voice('narrator') });
    this.card.classList.remove('hidden', 'go'); void this.card.offsetWidth; this.card.classList.add('go');
    clearTimeout(this.cardT); this.cardT = setTimeout(() => this.card.classList.add('hidden'), 9000);
  }
  _using(u) {
    this.bar.classList.toggle('hidden', !u);
    if (!u) return;
    const i = this.bar.firstChild; i.style.animation = 'none'; void i.offsetWidth; i.style.animation = `story-fill ${u.of}s linear forwards`;
  }

  // ---- conversation ----
  // Juna says it, then the other one answers (their line is queued behind hers).
  _answer(n) {
    const a = this.view?.talk?.answers[n];
    if (a === undefined) return;
    this.voices.say(a, this.view.you || 'Juna', true, { cut: 'all', mine: true, voice: this.voice('you') });
    this._answered = true;
    this.send('answer', { n });
  }

  _talk(t) {
    this.box.classList.toggle('hidden', !t);
    if (!t) { this._spoke = null; return; }
    const line = `${t.who}|${t.text}`;
    if (line !== this._spoke) { this._spoke = line; this._answered = false; this.voices.say(t.text, t.name, !!t.female, { cut: 'others', voice: this.voice(t.who) }); }
    const person = Object.values(this.view.people).find((p) => p.id === t.who);
    const head = el('h3', '', t.name); head.append(el('small', '', person?.role || ''));
    this.box.replaceChildren(head, el('p', '', t.text), ...t.answers.map((a, n) => {
      const b = el('button'); b.append(el('b', '', String(n + 1)), document.createTextNode(a));
      b.addEventListener('click', () => this._answer(n)); return b;
    }));
  }

  // ---- journal ----
  _journal() {
    this.book.classList.toggle('hidden', !this.journal);
    if (!this.journal) return;
    const v = this.view, list = (items, none) => { const u = el('ul'); for (const i of items.length ? items : [none]) u.append(el('li', items.length ? '' : 'st-dim', i)); return u; };
    this.book.replaceChildren(el('h3', '', 'Journal'), el('h4', '', 'To do'), el('p', '', v.goal.text), el('h4', '', 'Notes'), list(v.notes, 'Nothing written down yet.'),
      el('h4', '', 'In the bag'), list(v.bag.map((b) => `${b.name}${b.n > 1 ? ` ×${b.n}` : ''}: ${b.text}`), 'Empty.'), el('p', 'st-dim', 'J or Esc closes it'));
  }

  // ---- trial desk ----
  _buildDesk() {
    const range = (name, min, max, step, key, unit) => {
      const row = el('label', 'st-slide'), out = el('output', '', `${this[key]}${unit}`), i = el('input');
      Object.assign(i, { type: 'range', min, max, step, value: this[key] });
      i.addEventListener('input', () => { this[key] = +i.value; out.textContent = `${i.value}${unit}`; });
      row.append(el('span', '', name), i, out); return row;
    };
    const choice = (name, options, get, set) => {
      const row = el('div', 'st-slide'), group = el('div', 'st-choice');
      for (const [value, text] of options) {
        const b = el('button', get() === value ? 'on' : '', text);
        b.addEventListener('click', () => { set(value); for (const o of group.children) o.classList.toggle('on', o === b); }); group.append(b);
      }
      row.append(el('span', '', name), group); return row;
    };
    Object.assign(this, { dark: false, hush: false, thumper: false });
    this.deskTitle = el('h3'); this.rage = el('div', 'st-rage'); this.rage.append(el('i')); this.readings = el('ol', 'st-log');
    this.forPitch = [range('Pitch', 20, 400, 10, 'pitch', ' Hz'), choice('Speaker', [['left', 'Left'], ['right', 'Right'], ['back', 'Back']], () => this.speaker, (v) => { this.speaker = v; })];
    this.forSilence = [choice('Lamp', [[false, 'On'], [true, 'Off']], () => this.dark, (v) => this._lamp(v)), choice('Pen', [[false, 'Open'], [true, 'Muffled']], () => this.hush, (v) => { this.hush = v; }),
      choice('Source', [[false, 'Speaker'], [true, 'Thumper']], () => this.thumper, (v) => { this.thumper = v; })];
    const play = el('button', 'st-main', 'Play'), leave = el('button', '', 'Get up'), row = el('div', 'st-row');
    play.addEventListener('click', () => this._play()); leave.addEventListener('click', () => this._leaveDesk());
    row.append(play, leave);
    this.bench.append(this.deskTitle, el('span', 'st-dim', 'Agitation'), this.rage, ...this.forPitch, ...this.forSilence, range('Loudness', 1, 5, 1, 'loud', ''), row, el('h4', '', 'What it does'), this.readings);
  }
  clock() { return performance.now(); }
  _lamp(off) { if (off === this.dark) return; this.dark = off; sfx.click(); }
  _play() {
    const now = this.clock(), t = this.view?.trial; // not the time of the last frame: that may be seconds ago
    if (now - this._played < DESK.AGAIN) return; // Enter with the focus on the button arrives twice
    this._played = now;
    this.send('play', { pitch: this.pitch, loud: this.loud, speaker: this.speaker, dark: this.dark, hush: this.hush, thumper: this.thumper });
    if (!t || t.solved || t.broke) return; // the server does not take it either
    const second = t.kind === 'silence', thumper = second && this.thumper; // the switches of the second trial stay set in the third
    this._from = t.kind === 'threshold' ? this.speaker : t.kind === 'counter' ? 'left' : thumper ? 'right' : 'back';
    sfx.desk({ pitch: second ? t.pitch : this.pitch, loud: this.loud, hush: second && this.hush, thumper, ...this._heard(t) });
  }
  // What reaches the player of the speaker that plays.
  _heard(t) {
    const { volume, pan } = hear(t.speakers[this._from], this.hooks.ear(), DESK.REACH) || { volume: 0, pan: 0 };
    return { volume: volume * (this._from === 'back' ? DESK.BACK : 1) * (this.voices.lines.now ? DESK.UNDER : 1), pan };
  }
  // Every frame. The burst goes on when the trial is solved by it, and stops when one leaves.
  _deskSound() {
    const t = this.view?.trial;
    sfx.deskAt(this.desk && t && !this.view.ending && this._from ? this._heard(t) : null);
  }
  _leaveDesk() { this.desk = false; this._desk(this.view.trial); this.hooks.release(); }
  _desk(t) {
    const open = !!(this.desk && t);
    this.bench.classList.toggle('hidden', !open);
    if (!open) return;
    this.deskTitle.textContent = { threshold: 'First trial: which pitch does it turn to?', silence: 'Second trial: what is left without sight and sound?', counter: 'Third trial: which pitch drives it back?' }[t.kind];
    for (const e of this.forPitch) e.hidden = t.kind === 'silence';
    this.forPitch[1].hidden = t.kind !== 'threshold';
    for (const e of this.forSilence) e.hidden = t.kind !== 'silence';
    this.rage.firstChild.style.width = `${Math.min(100, t.rage)}%`; this.rage.classList.toggle('high', t.rage > 65);
    this.readings.replaceChildren(...(t.log.length ? t.log : ['It stands in the middle of the cell and waits.']).map((l) => el('li', '', l)));
  }

  // ---- cave gates ----  the panel is low: one looks at cage and chamber over it
  _leaveLock() { this.levers = false; this._lock(null); this.hooks.release(); }
  _lock(l) {
    const open = !!(this.levers && l);
    this.lock.classList.toggle('hidden', !open);
    if (!open) { this._lockSig = null; return; }
    const sig = JSON.stringify(l);
    if (sig === this._lockSig) return; // do not swap a button while it is being pressed
    this._lockSig = sig;
    const part = (name, n) => { const e = el('div', 'st-cell'); e.append(el('small', '', name)); if (!l.flight) e.append(el('b', n ? 'some' : '', String(n))); return e; };
    const gate = (up) => el('i', up ? 'st-gate up' : 'st-gate');
    const map = el('div', 'st-lockmap'); map.append(part('Cage', l.pen), gate(l.inner), part('Chamber', l.chamber), gate(l.outer), part('Caves', l.tunnel));
    const lever = (n, what, text, on) => { const b = el('button', on ? 'on' : ''); b.append(el('b', '', String(n)), document.createTextNode(text)); b.addEventListener('click', () => this.send('lock', { what })); return b; };
    const row = el('div', l.flight ? 'st-levers two' : 'st-levers'), leave = el('button', '', 'Step back');
    leave.addEventListener('click', () => this._leaveLock());
    if (l.flight) { // the way out: no horn, and what is up stays up
      row.append(lever(1, 'outer', l.outer ? 'Outer is up' : 'Outer up', l.outer), lever(2, 'inner', l.inner ? 'Inner is up' : 'Inner up', l.inner), leave);
      this.lock.replaceChildren(map, row, el('p', 'st-dim', 'Raise both, then run.'));
      return;
    }
    row.append(lever(1, 'horn', l.horn ? 'Stop horn' : 'Horn', l.horn), lever(2, 'outer', l.outer ? 'Outer down' : 'Outer up', l.outer), lever(3, 'inner', l.inner ? 'Inner down' : 'Inner up', l.inner), leave);
    this.lock.replaceChildren(map, row, el('p', 'st-dim', l.outer && l.inner ? 'Both gates are up. Whatever comes from the caves can walk through.' : 'The cage holds one. More than that, and the bars give.'));
  }

  // ---- the end ----
  _ending(v) {
    for (const e of [this.goal, ...this.markers, this.tools, this.box, this.book, this.bench, this.lock, this.bar]) e.classList.add('hidden');
    const again = el('button', 'st-main', 'Back to the stories');
    again.addEventListener('click', () => location.reload());
    if (!this._told) { this._told = true; endingParts(v.ending, v.ending.lines).forEach((p, i) => this.voices.say(p, 'narrator', null, { cut: i ? null : 'others', voice: this.voice('narrator') })); }
    this.end.replaceChildren(el('small', '', 'The end'), el('h2', '', v.ending.title), el('p', '', v.ending.text), ...v.ending.lines.map((l) => el('p', '', l)), again);
    this.end.classList.remove('hidden');
  }

  // ---- Settings: voices on or off, and how loud ----
  _voiceSettings() {
    const on = document.getElementById('set-voices'), vol = document.getElementById('set-voicevol'), out = document.getElementById('set-voicevol-val');
    if (!on || !vol) return;
    if (!this.voices.available) { on.disabled = vol.disabled = true; on.closest('label').title = 'This browser cannot speak'; return; }
    on.checked = this.voices.on; vol.value = Math.round(this.voices.volume * 100); out.textContent = `${vol.value}%`;
    on.addEventListener('change', () => this.voices.set(on.checked));
    vol.addEventListener('input', () => { out.textContent = `${vol.value}%`; this.voices.set(this.voices.on, vol.value / 100); });
  }

  // ---- the generator ----  only the mended one is a structure, so there is nothing to hear before
  _hum() {
    const e = this.hooks.engine?.(), me = this.hooks.me();
    if (!e || !me || !this.view || this.view.ending) { sfx.hum(0); return; }
    const near = Math.max(0, 1 - Math.hypot(e.x - me.x, e.z - me.z) / HUM.REACH);
    const floor = Math.max(0, Math.min(1, (HUM.FAR - Math.abs(e.y - me.y)) / (HUM.FAR - HUM.NEAR)));
    sfx.hum(near ** 2 * floor * (this.voices.lines.now ? HUM.UNDER : 1));
  }

  // ---- the horn at the cave gates ----  the server says where, for as long as it sounds
  _horn() {
    const h = this.view?.horn, me = this.hooks.me();
    if (!h || !me || this.view.ending) { sfx.horn(0); return; }
    const near = Math.max(0, 1 - Math.hypot(h.x - me.x, (h.y - me.y) * HORN.UP, h.z - me.z) / HORN.REACH);
    sfx.horn(near ** 2 * (this.voices.lines.now ? HORN.UNDER : 1));
  }

  // ---- every frame: the markers over the goal, turning fans ----
  _frame(t) {
    const dt = Math.min(0.1, (t - (this._t || t)) / 1000); this._t = t;
    this._lift(dt); this._hum(); this._horn(); this._deskSound();
    for (const g of this.props.values()) if (g.userData.rotor) this._blades(g.userData, dt);
    this._markers();
  }

  // Heavy blades: they take their time to run up, and longer to run down.
  _blades(u, dt) {
    const v = u.speed ??= u.turns ? FAN.SPEED : 0; // it was turning before one came
    u.speed = u.turns ? Math.min(FAN.SPEED, v + (dt * FAN.SPEED) / FAN.UP) : Math.max(0, v - (dt * FAN.SPEED) / FAN.DOWN);
    u.rotor.rotation.z += u.speed * dt;
  }

  // One over the goal, or a named one over each place there is to look at (goal.marks).
  _markers() {
    const g = this.view?.goal, me = this.hooks.me(), p = (this._p ||= new THREE.Vector3());
    const marks = !g || !me || this.view.ending ? [] : (g.marks || (g.at ? [g.at] : [])).flatMap((m) => {
      const d = Math.hypot(m.x - me.x, m.y - me.y, m.z - me.z), up = m.y - me.y;
      if (d < 2.5) return [];
      p.set(m.x, m.y + 2.3, m.z).project(this.camera);
      return [{ text: `◆ ${m.name ? `${m.name} ` : ''}${Math.round(d)} m${Math.abs(up) > 2 ? (up > 0 ? ' ▲' : ' ▼') : ''}`, x: p.x, y: p.y, behind: p.z > 1 }];
    });
    const w = window.innerWidth, h = window.innerHeight, spots = placeMarkers(marks, w, h);
    for (const [i, e] of this.markers.entries()) {
      e.classList.toggle('hidden', !marks[i]);
      if (!marks[i]) continue;
      e.textContent = marks[i].text;
      e.style.left = `${spots[i].x / w * 100}%`; e.style.top = `${spots[i].y / h * 100}%`;
    }
  }
}
