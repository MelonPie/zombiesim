// Runs a story (shared/stories/) on a World for one player.
//
// A story is a list of chapters, a chapter a list of goals, done one after the other:
//   talk     a conversation with `who`, starting at `node`, led to its end
//   use      an object, perhaps with an item from the bag (`needs`)
//   go       be within `r` of a place          carry    bring things home from a supply run
//   lock     one of the dead in the pen        trial    an experiment solved
//   find     the one object that matches       hold     waves survived
// `if` leaves a goal out, `start` and `do` are effects at its beginning and end. Conditions are
// flag names, `!flag` for not, `has_item` for the bag. `from` is where the player starts when
// restored at that goal (otherwise the chapter's `start`), `sprint` tells the pilot to run. `steps`: the
// texts of the flight, one after the other, in place of `text`.
// `gone: true`: no longer played. A saved goal is a number, so its place in the list stays taken.
// `shut` on a goal: the shutter of the laboratory is down meanwhile, `by` stands guard in front of it
// and does not stroll, `in` is behind it and stays there (_shutter).
// `observer` on a trial: who watches it, and is therefore there (awaited).
// An object stays when it is used up (`leaves`) or not needed (`off`, for the desk of the trials),
// each with the look it has then.
// Effects are at effects(); the two large ones: `flight: { n, total, lift }` begins the
// escape through the caves (flight.js), `gather: place` ends it, puts everybody there and shuts the shaft.
//
// The saved state is small because the world follows from it: dress() builds everything from the
// flags. It is saved whenever a goal begins; dying or coming back starts that goal again.

import { getItem } from '../../shared/items.js';
import { DAYCYCLE } from '../../shared/constants.js';
import { placeXYZ } from '../../shared/worldgen.js';
import { makeHuman, addToBelt, newBelt } from '../Survivor.js';
import { squaresOf } from '../squares.js';
import { spawnZombie } from '../Zombie.js';
import { dist2 } from '../combat.js';
import { Trial, SPEAKERS, HEARD, newSecret } from './trials.js';
import { Lock, CAVE } from './lock.js';
import { bodyOpenAt } from '../combat.js';
import { laneClear, stopWalking } from '../humanNav.js';
import { Tools } from './tools.js';
import { dropMaterials, stock } from './stock.js';
import { Lift } from './lift.js';
import { Lead } from './lead.js';
import { Flight } from './flight.js';
import { LAMPS, TORCHES, POWERED, FURNITURE, BEDS, BARS, GATES, SHUTTER, YARD, FENCE, fence, lampAt } from './dressing.js';
import { ceilingY, groundSupportY } from '../../shared/voxel.js';
import { STORY_SIZES, storyBox } from '../../shared/solids.js';
import { goalCell } from '../solids.js';

export const STORY = { REACH: 2.8, TALK: 4, BACK_AFTER: 4, STRAGGLERS: 100, GET_UP: 12, STROLL: 1.35, TRIPS: 2, NEAR: 3, LOST: 2 };

export const freshState = (story) => ({
  v: 1, story: story.id, ch: 0, goal: 0, flags: {}, trust: {}, bag: {}, got: {}, notes: [], tools: {}, worn: 0,
  secret: newSecret(), body: null, wood: {}, endings: [],
  loot: Math.floor(Math.random() * 2 ** 32), // the dice of the containers (stock.js)
});

const machine = (o) => o.name.replace(' (listen)', '');

export class StoryRunner {
  constructor(world, story, { state = null, onSave = () => {}, respawn = null } = {}) {
    Object.assign(this, { world, story, onSave });
    this.respawn = respawn || (() => this.spawnPlayer(this.connId));
    this.state = state || freshState(story);
    this.player = null;
    dropMaterials(this.state);
    this.state.loot ??= this.state.secret.draw * 1000 + this.state.secret.counter; // a save from before #64
    stock(world, this.state.loot); // once, and not in restore(): dying does not fill them again
    this.restore();
    world.story = this;
  }

  // ---- small helpers ----
  get chapter() { return this.story.chapters[this.state.ch]; }
  get goal() { return this.ending ? null : this.chapter?.goals[this.state.goal]; }
  get startPlace() { return this.goal?.from || this.chapter.start; }
  at(place) { return placeXYZ(this.world.layout, this.story.places[place]); }
  // Where a body goes that belongs there: beside whatever stands on it.
  spot(place) { const p = this.at(place); return { ...p, ...goalCell(this.world, p.x, p.z, p.y) }; }
  // The things one uses are solid as long as they are there (shared/solids.js).
  _solid() {
    const S = this.world.solids, want = new Map(this.objects().filter((o) => STORY_SIZES[o.look]).map((o) => [`story:${o.id}`, o]));
    for (const id of this.solid ||= new Set()) if (S.get(id)?.type !== want.get(id)?.look) { S.remove(id); this.solid.delete(id); }
    for (const [id, o] of want) if (!this.solid.has(id)) { S.add(storyBox(o, o.y > groundSupportY(this.world.vctx, o.x, o.z) - 1)); this.solid.add(id); }
  }
  cond(c) {
    return [].concat(c || []).every((f) => {
      const no = f.startsWith('!'), name = no ? f.slice(1) : f;
      const yes = name.startsWith('has_') ? this.state.bag[name.slice(4)] > 0 : !!this.state.flags[name];
      return yes !== no;
    });
  }
  near(e, p, r) { return dist2(e.x, e.z, p.x, p.z) <= r * r && Math.abs((e.y ?? 0) - p.y) < 2.2; }
  note(text) { if (!this.state.notes.includes(text)) this.state.notes.push(text); }
  say(text) { this.message = { n: (this.message?.n || 0) + 1, text }; }

  // ---- the world as the flags describe it ----
  restore() {
    const w = this.world;
    for (const m of [w.zombies, w.projectiles, w.droppedItems, w.structures, w.destroyed, w.voxHealth]) m.clear();
    for (const h of [...w.humans.values()]) w.humans.delete(h.id);
    w.risers.length = 0;
    this.flight = null;
    for (const l of this.ladders ||= [...w.layoutLadders()]) w.structures.set(l.id, { ...l });
    for (const d of w.doors.values()) Object.assign(d, { open: false, broken: false, hp: d.hp > 0 ? d.hp : 150 });
    this.tools = new Tools(w);
    this.people = {}; this.talk = null; this.trial = null; this.using = null; this.waves = null; this.subject = null; this.lead = null; this.loose = 0;
    this.ending = this.state.ended ? this.story.endings.find((e) => e.id === this.state.ended) : null;
    // saves from before the walk (#38): past the first trial it stands in the cell already
    const ch = this.story.chapters.findIndex((c) => c.goals.some((g) => g.kind === 'trial')), first = this.story.chapters[ch]?.goals.findIndex((g) => g.kind === 'trial');
    if (ch >= 0 && (this.state.ch > ch || (this.state.ch === ch && this.state.goal > first))) this.state.flags.delivered = true;
    // and from before the blades (#51): what was used in this chapter has set its flags
    for (const g of this.chapter?.goals.slice(0, this.state.goal) || []) if (g.kind === 'use') for (const e of g.do || []) if (e.set) this.state.flags[e.set] = true;
    w.globalInventory = { ...this.state.wood };
    this.dress();
    this.lift = new Lift(w, { power: () => !!this.state.flags.power });
    if (this.story.places[this.startPlace].floor === 'surface') this.lift.jump('up');
    this._solid();
    for (const [id, c] of Object.entries(this.story.cast)) {
      const at = this.spot(this.chapter.people[id] || c.home);
      const h = makeHuman(w, { name: c.name, x: at.x, z: at.z, faction: true });
      Object.assign(h, { y: at.y, cast: id, look: c.look, essential: true, order: { type: 'post', ...at }, greetAt: Infinity, rest: Math.random() * 8 });
      h.home = at;
      for (const [item, n] of Object.entries(c.gear)) addToBelt(h, item, n, getItem(item));
      this.people[id] = h;
    }
    w.dirty = true;
    this.begin(true);
  }

  dress() {
    const w = this.world, f = this.state.flags, put = (id, type, x, z, more = {}) => {
      if (!w.structures.has(id)) w.structures.set(id, { id, type, x, z, rot: 0, hp: 300, buildingId: null, ...more });
    };
    const ys = [0, 1].map((floor) => placeXYZ(w.layout, { x: 0, z: 0, floor }).y), steel = { hp: 1e9 };
    for (const [floor, lamps] of LAMPS.entries()) for (const [k, [x, z]] of lamps.entries()) put(`st-lamp${floor}-${k}`, 'lamp', x, z, lampAt(ys[floor], ceilingY(w.vctx, x, z, 9, ys[floor])));
    for (const [floor, torches] of TORCHES.entries()) for (const [k, [x, z]] of torches.entries()) put(`st-torch${floor}-${k}`, 'torch', x, z, { y: ys[floor] });
    if (f.power) { // the big set, and the boxes it feeds
      put('st-generator', 'generator', this.story.places.engine.x, this.story.places.engine.z, { y: ys[0] });
      for (const [k, [x, z, floor]] of POWERED.entries()) put(`st-switch${k}`, 'generator', x, z, { ...steel, y: ys[floor], look: 'switchbox' });
    }
    for (const [k, t] of FURNITURE.entries()) for (const [n, [x, z]] of t.cells.entries()) {
      // the first cell carries the look of the whole thing, `at` is its middle
      put(`st-f${k}-${n}`, 'wall', x, z, { ...steel, high: t.high, rot: t.rot, ...(t.floor === 'surface' ? {} : { y: ys[t.floor] }), look: n ? 'none' : t.look, ...(n ? {} : { at: [t.x, t.z] }) });
    }
    for (const [k, [x, z, turn]] of BEDS.entries()) put(`st-bed${k}`, 'bed', x, z, { y: ys[1], rot: (turn * Math.PI) / 2 });
    const row = { long: 1 }; // no slit to the next piece (#16)
    for (const [x, z, turn, moves] of BARS) put(`st-bars${x},${z}`, 'wall', x, z, { ...steel, ...row, y: ys[0], rot: (turn * Math.PI) / 2, look: 'bars', ...(moves ? { shutter: moves } : {}) });
    for (const side of ['inner', 'outer']) for (const z of GATES.z) put(`st-${side}${z}`, 'wall', GATES[side], z, { ...steel, ...row, y: ys[0], rot: Math.PI / 2, look: 'shutter', shutter: side });
    for (const x of SHUTTER.x) put(`st-lab${x}`, 'wall', x, SHUTTER.z, { ...steel, ...row, y: ys[0], look: 'shutter', shutter: 'lab' });
    if (!this.flight) this.fillCaves(CAVE.N);
    const pen = this.at('pen'), mid = (x) => ({ x, y: pen.y, z: pen.z });
    this.lock = new Lock(w, { ramp: this.at('ramp'), wait: mid(17.75), chamber: mid(14.25), pen, cell: this.at('cell'), lab: { x: 31, y: ys[0], z: SHUTTER.z }, gateIn: GATES.inner, gateOut: GATES.outer });
    this.mendFence();
    put('st-barrel', 'rainbarrel', ...YARD.barrel, { water: 50 });
    for (const [k, [x, z]] of YARD.torches.entries()) put(`st-yard${k}`, 'torch', x, z);
    for (const [k, [x, z, rot]] of YARD.floods.entries()) put(`st-flood${k}`, 'floodlight', x, z, { rot });
    if (f.subject && f.delivered && !f.stopped && !this.subject) this.cage();
    w.dirty = true;
  }

  // Every piece of the fence there and whole, its gate too.
  mendFence() {
    const { structures } = this.world;
    for (const [k, p] of (this.fence ||= fence()).entries()) {
      const id = p.gate ? 'st-gate' : `st-fence${k}`, s = structures.get(id);
      if (s) { s.hp = 300; continue; }
      structures.set(id, { id, type: p.gate ? 'gate' : 'wall', x: p.x, z: p.z, rot: p.rot, hp: 300, buildingId: null, long: 1, look: p.gate ? 'chaingate' : 'chainlink' });
      this.world.dirty = true;
    }
  }

  // The caves of the dead are never empty: up to `n` of them, spread over the places down there.
  fillCaves(n, places = ['ramp', 'caves1', 'caves2', 'caves3']) {
    let there = [...this.world.zombies.values()].filter((z) => z.cave && z.hp > 0).length;
    for (; there < n; there++) for (const z of this.spawn(1, places[there % places.length])) Object.assign(z, { cave: true, home: this.at(places[there % places.length]) });
  }

  // The subject of the trials, in the cell of the laboratory, or in the cage beside the gates.
  cage(place = 'cell') {
    const c = this.at(place), z = this.subject = spawnZombie(this.world, null, c.x, c.z);
    Object.assign(z, { y: c.y, held: true, subject: true });
  }

  // Emre and Henning fetch the subject out of the cage beside the gates and bring it (lead.js).
  bring() {
    if (!this.subject) this.cage('pen');
    this.lead = new Lead(this, this.subject);
  }

  _delivered() {
    this.lead = null;
    if (this.trial?.broke) this.trial = new Trial(this.trial.kind, this.trial.secret); // afresh with the next one
    this.state.flags.delivered = true;
    this.checkpoint();
  }

  // ---- the player ----
  spawnPlayer(connId, username = this.username) {
    this.connId = connId; this.username = username;
    const s = this.state.body, at = this.spot(this.startPlace);
    const h = makeHuman(this.world, { x: at.x, z: at.z, faction: true, belt: s ? structuredClone(s.belt) : newBelt(), inventory: s ? { ...s.inventory } : {} });
    Object.assign(h, { y: at.y, controller: connId, username, mags: s ? { ...s.mags } : {}, equipped: s?.equipped ?? -1, squares: s?.squares });
    if (!s) addToBelt(h, 'flashlight', 1, getItem('flashlight'));
    this.player = h; this.lost = 0;
    for (const p of Object.values(this.people)) if (p.follows) p.order = { type: 'follow', leader: username || h.id, x: p.x, y: p.y, z: p.z };
    return h;
  }

  checkpoint() {
    const h = this.player, s = this.state;
    if (h && !h.dead) s.body = structuredClone({ belt: h.belt, inventory: h.inventory || {}, squares: squaresOf(h), mags: h.mags || {}, equipped: h.equipped });
    s.wood = { ...this.world.globalInventory };
    this.onSave(structuredClone(s));
  }

  // ---- goals ----
  // `again`: restored at this goal, so its chapter has begun already.
  begin(again = false) {
    if (this.ending) return;
    while (this.goal && (this.goal.gone || !this.cond(this.goal.if))) this.state.goal++;
    if (!this.goal) {
      if (this.state.ch + 1 >= this.story.chapters.length) { this.finish(); return; }
      this.state.ch++; this.state.goal = 0;
      for (const [id, p] of Object.entries(this.people)) {
        const place = this.chapter.people[id];
        if (place || p.follows) {
          p.home = this.spot(place || this.story.cast[id].home); p.rest = 4 + Math.random() * 10;
          if (this.unseen(p)) this._place(p); else { p.order = { type: 'post', ...p.home, calm: true }; p.away = 0; p.late = 0; }
        }
        p.follows = false;
      }
      this.begin();
      return;
    }
    if (!again) this.checkpoint();
    if (this.chapter.time !== undefined && this.timed !== this.state.ch) { this.timed = this.state.ch; this.world.dayOrigin = Date.now() - this.chapter.time * DAYCYCLE.LENGTH * 1000; }
    const g = this.goal;
    this.effects(g.start);
    this.talk = null; this.using = null;
    this.lift.locked = g.kind === 'hold' || !!this.flight;
    if (g.kind === 'hold') this.lift.jump('up'); // or they would have a second way down
    for (const id of this.awaited()) { // home already before anybody needs them there
      const p = this.people[id], far = (e) => dist2(e.x, e.z, p.home.x, p.home.z) > STORY.NEAR ** 2 || Math.abs(e.y - p.home.y) > 1;
      if (!p.convoy && p.order?.type === 'post' && (far(p) || far(p.order))) { p.order = { type: 'post', ...p.home, calm: true }; p.away = 0; }
    }
    if (g.kind === 'hold') for (const p of Object.values(this.people)) p.order = { type: 'post', ...p.home };
    // those who will lead it wait beside the cage, out of the way of the levers
    for (const [id, place] of [['emre', 'cagefront'], ['henning', 'cageside']]) {
      const p = this.people[id], was = p.waits;
      p.waits = g.kind === 'lock' ? { type: 'post', ...this.at(place), calm: true, face: this.at('pen') } : null;
      if (p.waits) p.order = p.waits; else if (was) p.order = { type: 'post', ...p.home, calm: true };
    }
    this._shutter(g.shut);
    this.trial = g.kind === 'trial' ? new Trial(g.trial, this.state.secret) : null;
    this.waves = g.kind === 'hold' ? { i: 0, left: g.waves[0].n, wait: 6, next: 0, since: 0 } : null;
    if (g.kind === 'trial' && !this.subject) this.dress();
    const f = this.state.flags;
    if (f.subject && !f.delivered && !f.stopped && !this.lead) this.bring();
  }

  // Down or up, as the goal has it. When it comes down, the guard and whoever stays inside are put
  // in their places, and everybody else who is in there or in the doorway goes home.
  _shutter(shut) {
    if (shut && this.lock.lab) for (const [id, p] of Object.entries(this.people)) {
      if (id !== shut.by && id !== shut.in && !this._inLab(p)) continue;
      this._place(p);
    }
    this.lock.shutter(!shut);
  }
  _place(p) {
    stopWalking(p);
    Object.assign(p, { x: p.home.x, y: p.home.y, z: p.home.z, climb: null, away: 0, late: undefined, order: { type: 'post', ...p.home, calm: true } });
  }

  // Whoever this goal needs, and whoever is needed next in this chapter: a `who`, or the `observer` of a trial.
  awaited() {
    const out = new Set(), goals = this.chapter.goals;
    for (let i = this.state.goal; i < goals.length; i++) {
      const g = goals[i], id = g.gone || !this.cond(g.if) ? null : g.who || g.observer;
      if (id) out.add(id);
      if (id && i > this.state.goal) break;
    }
    return out;
  }

  // The player sees neither `p` nor the place it belongs to, wherever they look.
  unseen(p) {
    const h = this.player;
    if (p.knocked || p.convoy || p.downUntil > this.world.time) return false;
    if (!h || h.dead) return true;
    const eye = h.y + 1.6, hidden = (b) => {
      const d = Math.hypot(b.x - h.x, b.z - h.z) || 1, sx = ((b.z - h.z) / d) * 0.4, sz = (-(b.x - h.x) / d) * 0.4;
      return [[0, 1.7], [1, 1], [-1, 1]].every(([k, up]) => this.world.losBlocked(h.x, eye, h.z, b.x + k * sx, b.y + up, b.z + k * sz));
    };
    return hidden(p) && hidden(p.home);
  }

  // Needed, but still on the way since the chapter began: there as soon as the player has lost sight of them.
  _late(p, dt) {
    if (p.late === undefined) return;
    if (dist2(p.x, p.z, p.home.x, p.home.z) < STORY.NEAR ** 2 && Math.abs(p.y - p.home.y) < 1) { p.late = undefined; return; }
    if (!this.awaited().has(p.cast) || this.talk?.who === p.cast) return;
    p.late = this.unseen(p) ? p.late + dt : 0;
    if (p.late >= STORY.LOST) this._place(p);
  }

  _inLab(p) { return Math.abs(p.y - this.lock.places.lab.y) < 2 && p.x > 17 && p.z < SHUTTER.z + 0.8; }

  complete() {
    const g = this.goal;
    if (!g) return;
    this.effects(g.do);
    this.state.goal++;
    this.begin();
  }

  finish() {
    const e = this.story.endings.find((x) => this.cond(x.if));
    this.ending = e; this.lead = null;
    this.state.ended = e.id;
    if (!this.state.endings.includes(e.id)) this.state.endings.push(e.id);
    for (const z of [...this.world.zombies.keys()]) this.world.zombies.delete(z);
    this.checkpoint();
  }

  effects(list) {
    const s = this.state;
    for (const e of list || []) {
      if (e.set) s.flags[e.set] = true;
      if (e.set === 'power' || e.set === 'subject') this.dress();
      if (e.set === 'stopped' && this.subject) {
        this.lead?.end(); this.lead = null; this.lock.close('cell');
        this.world.zombies.delete(this.subject.id); this.subject = null;
      }
      if (e.note) this.note(e.note);
      if (e.say) this.say(e.say);
      if (e.give) s.bag[e.give] = (s.bag[e.give] || 0) + 1;
      if (e.take) this.spend(e.take);
      if (e.trust) s.trust[e.trust] = (s.trust[e.trust] || 0) + e.n;
      if (e.tool) s.tools[e.tool] = (s.tools[e.tool] || 0) + e.n;
      if (e.zombies) this.spawn(e.zombies, e.at, { lone: e.lone });
      if (e.follow) this.followAll();
      if (e.flight) this.flight = new Flight(this, e.flight);
      if (e.gather) this.gather(e.gather);
      if (e.kit && this.player) {
        for (const [id, n] of Object.entries(e.kit)) {
          const left = addToBelt(this.player, id, n, getItem(id));
          if (left > 0) this.world.addPlayerMaterial(this.player, id, left);
        }
        this.world.pushBeltUpdate(this.player);
      }
    }
  }

  // The yard as the ways of people see it (path.js): its outline, its gate and where the fence is gone.
  yard() {
    const gaps = fence().filter((p, k) => p.gate || !this.world.structures.has(`st-fence${k}`)).map((p) => [p.x, p.z]);
    return { ...FENCE, gaps };
  }

  followAll() { for (const p of Object.values(this.people)) { p.follows = true; p.order = { type: 'follow', leader: this.username || this.player?.id, x: p.x, y: p.y, z: p.z }; } }

  // `n` open spots around a place, each for one body.
  spots(place, n) {
    const c = this.at(place), out = [];
    const free = (x, z) => bodyOpenAt(this.world, x, z, false, c.y) && this.world.supportHeight(x, z, c.y + 0.3) > c.y - 0.3 && out.every((t) => dist2(t.x, t.z, x, z) > 0.8);
    while (out.length < n) {
      let at = c;
      for (let t = 0; t < 200; t++) { const a = t * 2.4, r = 1.2 + t * 0.022, x = c.x + Math.sin(a) * r, z = c.z + Math.cos(a) * r; if (free(x, z)) { at = { x, y: c.y, z }; break; } }
      out.push(at);
    }
    return out;
  }

  // Everybody to a place. Whoever was still on the way counts as there.
  gather(place) {
    this.flight = null;
    const people = Object.values(this.people), spots = this.spots(place, people.length);
    people.forEach((p, i) => { stopWalking(p); Object.assign(p, { ...spots[i], climb: null, knocked: false, outUntil: 0 }); });
    this.lock.cage = this.lock.flight = false; this.lock.apply();
  }

  spend(item) { const b = this.state.bag; if (b[item] > 1) b[item]--; else delete b[item]; }

  spawn(n, place, { hunting = false, lone = false } = {}) {
    const c = this.at(place), out = [];
    for (let i = 0; i < n; i++) {
      let x = c.x, z = c.z;
      for (let t = 0; t < 12; t++) {
        const a = Math.random() * Math.PI * 2, r = 1 + Math.random() * (2 + n * 0.5);
        x = c.x + Math.sin(a) * r; z = c.z + Math.cos(a) * r;
        if (!this.world.isSolid(x, z, false, false, c.y)) break;
      }
      const m = spawnZombie(this.world, null, x, z);
      Object.assign(m, { y: c.y, relentless: hunting, wave: hunting, lone });
      out.push(m);
    }
    return out;
  }

  // ---- what the player does ----
  handle(h, msg) {
    if (!h || h.dead || h !== this.player) return;
    const { action } = msg;
    if (this.ending || (h.mantle && ['use', 'lock', 'tool'].includes(action))) return; // (climbing takes both hands)
    if (action === 'talk') this.startTalk(String(msg.id));
    else if (action === 'answer') this.answer(msg.n | 0);
    else if (action === 'leave') this.talk = null;
    else if (action === 'use') this.startUse(String(msg.id));
    else if (action === 'release') this.using = null;
    else if (action === 'lock' && this.atLevers) { const no = this.lock.pull(String(msg.what)); if (no) this.say(no); }
    else if (action === 'tool') { const no = this.tools.use(h, String(msg.tool), this.state); if (no) this.say(no); }
    else if (action === 'play' && this.trial && !this.lead && !this.trial.solved && !this.trial.broke && this.near(h, this.at('desk'), STORY.REACH)) this.trial.play(msg);
  }

  startTalk(id) {
    const p = this.people[id], g = this.goal;
    if (!p || p.knocked || !this.near(this.player, p, STORY.TALK)) return;
    if (g?.kind === 'talk' && g.who === id) { this.talk = { who: id, node: g.node, goal: true, effects: [] }; return; }
    const line = (this.story.smalltalk[id] || []).filter((l) => this.cond(l.if)).at(-1);
    if (line) this.talk = { who: id, text: line.t, effects: [] };
  }

  answers() {
    if (!this.talk) return [];
    if (!this.talk.node) return [{ t: 'See you later.', end: true }];
    return this.story.talks[this.talk.node].answers.filter((a) => this.cond(a.if));
  }

  // What was said only counts once the conversation is over: walking away halfway leaves it open.
  answer(n) {
    const a = this.answers()[n], t = this.talk;
    if (!a) return;
    t.effects.push(...(a.do || []));
    if (a.to) { t.node = a.to; return; }
    this.talk = null;
    this.effects(t.effects);
    if (t.goal) this.complete();
  }

  // Everything there is to use right now, the caught one included.
  objects() {
    const g = this.goal, out = [];
    for (const [id, o] of Object.entries(this.story.objects)) {
      if (o.listen && (g?.kind !== 'find' || !this.cond(o.if))) { // a machine is there all the time, a mere place to listen at is not
        if (o.look !== 'mark') out.push({ id, name: machine(o), look: o.look, hold: 0, ...this.at(o.at), on: false, ...this._stance(o) });
        continue;
      }
      if (o.if && !this.cond(o.if)) continue;
      if (this.state.got[id] && o.leaves) { out.push({ id, name: o.name, look: o.leaves, hold: 0, ...this.at(o.at), on: false }); continue; }
      if (this.state.got[id] || (id === 'deadengine' && this.state.flags.power)) continue;
      const wanted = g?.object === id;
      if (o.supply && g?.kind !== 'carry') continue;
      if (o.trial && (g?.kind !== 'trial' || this.waiting)) { out.push({ id, name: o.name, look: o.off, hold: 0, ...this.at(o.at), on: false }); continue; }
      if (o.lock) { out.push({ id, name: o.name, look: o.look, hold: 0, ...this.at(o.at), on: this.levers }); continue; }
      if (!wanted && !o.supply && !o.listen && !o.trial && !['bench', 'generator', 'panel', 'fan', 'pump'].includes(o.look)) continue;
      out.push({ id, name: o.name, look: o.look, hold: o.hold || 0, ...this.at(o.at), on: wanted || !!o.supply || !!o.listen || !!o.trial, ...this._stance(o), ...(o.take ? { item: this.story.items[o.take].name } : {}) });
    }
    // the buttons of the lift: one in the hall, one in the yard, one on the platform itself
    const h = this.player, l = this.lift, posts = [{ x: 4, y: l.down, z: -14, end: 'down' }, { x: 4, y: l.up, z: -14, end: 'up' }, { x: -2.5, y: l.y, z: -16.5 }];
    const far = (p) => (h ? (p.x - h.x) ** 2 + (p.y - h.y) ** 2 * 4 + (p.z - h.z) ** 2 : 0);
    out.push({ id: 'lift', name: 'Lift', look: 'button', hold: 0, on: true, ...posts.sort((a, b) => far(a) - far(b))[0] });
    return out;
  }
  // How it is turned, and whether its blades go round.
  _stance(o) { return { ...(o.rot ? { rot: o.rot } : {}), ...(o.turns ? { turns: this.cond(o.turns) && !this.cond(o.stops) } : {}) }; }
  // The first one is still on its way: no trial yet. (Those after a breakout leave the desk lit.)
  get waiting() { return !!this.lead && !this.trial?.broke; }
  // Called to where one stands, or sent off from there; from the platform always the other way.
  useLift({ end }) {
    const other = { up: 'down', down: 'up' }, no = this.lift.call(end && this.lift.to !== end ? end : other[this.lift.to]);
    if (no) this.say(no);
  }
  // Is there something to do for the levers: one to catch, or gates to raise in the flight.
  get levers() { return this.goal?.kind === 'lock' || (!!this.flight && !this.flight.gates); }
  get atLevers() { return !!this.player && this.levers && this.near(this.player, this.at('levers'), STORY.REACH); }
  get supplies() { return Object.entries(this.story.objects).filter(([id, o]) => o.supply && this.state.got[id]).length; }

  startUse(id) {
    const o = this.objects().find((x) => x.id === id);
    if (!o?.on || !this.near(this.player, o, STORY.REACH)) return;
    if (id === 'lift') { this.useLift(o); return; }
    if (this.story.objects[id]?.supply && this.supplies >= this.story.carry) { this.say('You cannot carry any more.'); return; }
    const needs = this.goal.object === id && this.goal.needs;
    if (needs && !this.state.bag[needs]) { this.say(`You need: ${this.story.items[needs].name}.`); return; }
    if (o.hold) this.using = { id, t: 0, of: o.hold }; else this.used(id);
  }

  // The machines one can hold the recorder to, and what it shows. The notes are the memory of
  // which were listened to, so it survives death and holds for old saves too.
  _reading(o) {
    const s = this.state.secret, hz = { fans: s.draw, generator: s.draw > 190 ? 50 : 320, pumps: s.counter > 200 ? 90 : 350 }[o.listen];
    return `${machine(o)}: ${hz} Hz.`;
  }
  _hums() {
    const all = Object.values(this.story.objects).filter((o) => o.listen), left = all.filter((o) => !this.state.notes.includes(this._reading(o)));
    return { all, left };
  }

  used(id) {
    const o = this.story.objects[id], g = this.goal, s = this.state;
    if (o.take) { s.got[id] = true; s.bag[o.take] = (s.bag[o.take] || 0) + 1; }
    if (o.text) this.say(o.text);
    if (o.listen) {
      const text = this._reading(o);
      this.say(text);
      if (!s.notes.includes(text)) { this.note(text); if (g.object !== id) this.checkpoint(); } // the last one saves by ending the goal
    }
    if (g.object === id) {
      if (g.needs) this.spend(g.needs);
      if (g.kind === 'find') this.note(`${s.secret.draw} Hz. The same number as on your arm.`);
      this.complete();
    }
  }

  // ---- once per tick, after the world ----
  tick(dt) {
    const w = this.world, h = this.player;
    this.tools.tick();
    this.lock.tick();
    this.lift.shaft = this.flight ? this.flight.through : this.lock.cage && !this.lock.led; this.lift.tick(dt);
    this._solid();
    if (this.ending) return;
    for (const p of Object.values(this.people)) {
      if (p.knocked && !p.outUntil) p.outUntil = p.downUntil = w.time + STORY.GET_UP;
      if (p.outUntil && w.time > p.outUntil) { p.knocked = false; p.outUntil = 0; p.hp = p.maxHp * 0.6; }
      if (p.order?.type === 'post' && !p.convoy) { this._late(p, dt); this._live(p, dt); }
    }
    if (this.lead?.tick(dt)) this._delivered();
    if (!h || h.dead || !w.humans.has(h.id)) {
      if (this.connId === undefined) return;
      this.lost = (this.lost || 0) + dt;
      if (this.lost >= STORY.BACK_AFTER) { this.lost = 0; this.deaths = (this.deaths || 0) + 1; this.restore(); this.respawn(this.connId); }
      return;
    }
    if (this.talk && !this.near(h, this.people[this.talk.who], STORY.TALK + 1.5)) this.talk = null;
    if (this.using) {
      const o = this.objects().find((x) => x.id === this.using.id);
      if (!o || h.mantle || !this.near(h, o, STORY.REACH + 0.4)) this.using = null;
      else if ((this.using.t += dt) >= this.using.of) { this.using = null; this.used(o.id); }
    }
    const g = this.goal;
    if (!g) return;
    this.flight?.tick(dt);
    if (g.kind === 'go' && this.near(h, this.at(g.to), g.r) && Math.abs(h.y - this.at(g.to).y) < 0.8) {
      if (!g.sprint || this.flight?.through) this.complete();
      else if (!this.flight.told) { this.flight.told = true; this.say('The others are still below. They need you in the caves.'); }
    }
    else if (g.kind === 'carry' && (this.supplies >= this.story.carry || (this.supplies && this.near(h, this.at('yard'), 6)))) this.complete();
    else if (g.kind === 'lock') this._lock();
    else if (g.kind === 'trial') this._trial(dt);
    else if (g.kind === 'hold') this._hold(dt);
  }

  // Somebody broke out of the cage and is still about.
  get brokenOut() { return [...this.world.zombies.values()].some((z) => z.freed && z.hp > 0); }

  // One in the cage with the gate down behind it. More than it holds, and the rest gets out.
  _lock() {
    const w = this.world, l = this.lock, inPen = [...w.zombies.values()].filter((z) => z.hp > 0 && l.where(z) === 'pen');
    if (inPen.length > 1) {
      for (const z of inPen.slice(1)) Object.assign(z, { lane: false, cave: false, freed: true, relentless: true, path: null, x: this.at('pen').x - 4.5 });
      this.say('Too many! The bars bend, and one is through!');
    } else if (inPen.length === 1 && !l.inner && !this.brokenOut) {
      this.subject = Object.assign(inPen[0], { held: true, subject: true, lane: false, path: null });
      this.complete();
      return;
    }
    this.fillCaves(CAVE.MIN, ['fieldedge']); // there is always another one, from the far end
  }

  // On the way to one of their places elsewhere. Only so many at once, or they all meet in the doorways (#43).
  // The mark is on the order: whatever the story orders instead is no trip.
  onTrip(p) { const o = p.order; return !!o?.trip && !p.convoy && !p.nav?.blocked && (p.away || 0) < 60 && dist2(p.x, p.z, o.x, o.z) > 1.2 ** 2; }

  // What people do all day: a few steps here, a walk over there, and they stop for a talk.
  _live(p, dt) {
    const o = p.order, g = this.goal, w = this.world;
    if (this.flight) return;
    if (g.kind !== 'hold') o.calm = true; // only a siege is worth running for
    if (this.talk?.who === p.cast) { // stay and look at whoever is talking
      if (!o.still) p.order = { type: 'post', x: p.x, y: p.y, z: p.z, calm: true, still: true, face: this.player };
      return;
    }
    if (o.still) { p.order = { type: 'post', x: p.x, y: p.y, z: p.z, calm: true }; p.rest = 2; return; }
    if (p.waits) { p.order = p.waits; return; }
    if (g.shut?.by === p.cast) { p.order = { type: 'post', ...p.home, calm: true }; return; }
    if (p.knocked || (g.kind === 'hold' && !(this.waves.wait > 0))) return; // at their posts
    if (dist2(p.x, p.z, o.x, o.z) > 1.2 ** 2 && !p.nav?.blocked && (p.away = (p.away || 0) + dt) < 60) return; // on the way
    if ((p.rest -= dt) > 0) return;
    p.rest = 5 + Math.random() * 11; p.away = 0; o.trip = false;
    const wanted = this.awaited().has(p.cast), haunts = (this.story.haunts?.[p.cast] || []).filter((k) => g.shut?.in !== p.cast || this._inLab(this.at(k)));
    let trip = false, mid = wanted || g.kind === 'hold' ? p.home : { x: p.x, y: p.y, z: p.z };
    if (!wanted && g.kind !== 'hold' && haunts.length && Math.random() < 0.45 && Object.values(this.people).filter((q) => this.onTrip(q)).length < STORY.TRIPS) {
      mid = this.at(haunts[Math.floor(Math.random() * haunts.length)]); trip = true;
    }
    for (let t = 0; t < 8; t++) {
      const a = Math.random() * Math.PI * 2, r = 0.6 + Math.random() * 2.2, x = mid.x + Math.sin(a) * r, z = mid.z + Math.cos(a) * r;
      if (this.lift.over(x, z) || !bodyOpenAt(w, x, z, false, mid.y) || !laneClear(w, { ...mid }, x, z, mid.y)) continue;
      stopWalking(p);
      p.order = { type: 'post', x, y: mid.y, z, calm: true, trip };
      return;
    }
  }

  _trial(dt) {
    const t = this.trial, z = this.subject, c = this.at('cell');
    if (this.lead) return; // it, or the next one, is on its way
    if (t.broke) {
      if (z && this.world.zombies.has(z.id)) {
        if (z.held) { this.lock.open('cell'); Object.assign(z, { held: false, relentless: true }); this.say('The door gives way. It is loose!'); }
        return;
      }
      this.wait = (this.wait || 0) + dt;
      if (this.wait > 2) { this.wait = 0; this.subject = null; this.bring(); this.say('Emre and Henning get another one out of the caves. Go easier on this one.'); }
      return;
    }
    t.tick(dt);
    if (z && t.look) {
      const [dx, dz] = t.look === 'away' ? [0.8, 0.8] : SPEAKERS[t.look];
      z.x += (c.x + dx * 0.8 - z.x) * Math.min(1, dt); z.z += (c.z + dz * 0.8 - z.z) * Math.min(1, dt);
      z.yaw = Math.atan2(dx, dz) + (t.look === 'away' ? Math.PI : 0);
    }
    if (t.solved && (t.done = (t.done || 0) + dt) > 2.5) {
      if (t.kind === 'threshold') this.note(`${t.secret.draw} Hz draws them. You wrote it on your arm.`);
      if (t.kind === 'silence') this.note('They feel it through the ground as well.');
      if (t.kind === 'counter') this.note(`${t.secret.counter} Hz drives them back.`);
      this.complete();
    }
  }

  _hold(dt) {
    const v = this.waves, all = this.goal.waves, wave = all[v.i], w = this.world;
    if (v.wait > 0) { v.wait -= dt; return; }
    if (v.left > 0) {
      v.next -= dt;
      if (v.next <= 0) { v.next = wave.every; v.left--; v.since = 0; this.spawn(1, wave.from[v.left % wave.from.length], { hunting: true }); }
      return;
    }
    v.since += dt;
    const rest = [...w.zombies.values()].filter((z) => z.wave && z.hp > 0);
    // whatever is still somewhere in the wood after that long has lost interest
    if (v.since > STORY.STRAGGLERS) for (const z of rest) w.zombies.delete(z.id);
    else if (rest.length) return;
    if (++v.i >= all.length) { this.complete(); return; }
    Object.assign(v, { left: all[v.i].n, wait: all[v.i].pause || 10, next: 0, since: 0 });
  }

  // ---- what the player sees ----
  target() {
    const g = this.goal;
    if (!g) return null;
    if (this.lead) return this.subject;
    if (g.kind === 'talk') { const p = this.people[g.who]; return { x: p.x, y: p.y, z: p.z }; }
    if (g.kind === 'use') return this.at(this.story.objects[g.object].at);
    if (g.kind === 'go') return this.at((this.player && this.flight?.place) || g.to); // in the flight one stretch after the other
    if (g.kind === 'trial') return this.at('desk');
    if (g.kind === 'hold') return this.at('yard');
    if (g.kind === 'lock') return this.at('levers');
    if (g.kind === 'carry') return this.at(this.supplies ? 'yard' : 'village');
    return null; // find: a marker on each machine instead, which one it is the player finds out (view)
  }

  _text() {
    if (this.lead) return this.trial?.broke && this.lead.phase === 'go' ? 'Emre and Henning are fetching another one from the cage' : 'Emre and Henning are bringing it to the laboratory';
    if (this.flight && this.player) return this.goal.steps[this.flight.step];
    return this.goal.kind === 'lock' ? this.lock.hint(this.brokenOut) : this.goal.text;
  }

  // Where the desk's speakers are heard, for the ears of the player.
  _speakers(round) {
    const c = this.at('cell');
    return Object.fromEntries(Object.entries(SPEAKERS).map(([id, [dx, dz]]) => [id, round({ x: c.x + dx * HEARD, y: c.y, z: c.z + dz * HEARD })]));
  }

  view() {
    const s = this.state, t = this.talk, hums = this.goal?.kind === 'find' ? this._hums() : null, left = this.waves ? this.waves.left + [...this.world.zombies.values()].filter((z) => z.wave).length : 0;
    const round = (n) => (p) => p && { x: +p.x.toFixed(n), y: +p.y.toFixed(n), z: +p.z.toFixed(n) }, r1 = round(1), r2 = round(2);
    if (this.ending) return { story: s.story, ending: { id: this.ending.id, title: this.ending.title, text: this.ending.text, lines: this.ending.lines.filter((l) => this.cond(l.if)).map((l) => l.t) }, endings: s.endings };
    return {
      story: s.story, you: this.story.you, chapter: { n: s.ch + 1, of: this.story.chapters.length, title: this.chapter.title, intro: this.chapter.intro }, time: this.chapter.time,
      goal: { id: this.goal.id, kind: this.goal.kind, text: this._text(), at: r1(this.target()), ...(this.goal.kind === 'carry' ? { n: this.supplies, of: this.story.carry } : {}), ...(hums ? { n: hums.all.length - hums.left.length, of: hums.all.length, marks: hums.left.map((o) => ({ name: machine(o), ...r1(this.at(o.at)) })) } : {}), ...(this.waves ? { wave: this.waves.i + 1, waves: this.goal.waves.length, left } : {}) },
      notes: s.notes, bag: Object.entries(s.bag).map(([id, n]) => ({ id, n, name: this.story.items[id].name, text: this.story.items[id].text })),
      tools: { ...(s.tools.lure ? { lure: s.tools.lure } : {}), ...(s.tools.repeller ? { repeller: 1 } : {}) },
      people: Object.fromEntries(Object.entries(this.people).map(([id, p]) => [p.id, { id, name: p.name, role: this.story.cast[id].role, wants: this.goal.kind === 'talk' && this.goal.who === id }])),
      // places are on quarters of a metre: rounded to 10 cm the generator jumped when it was mended
      objects: this.objects().map((o) => ({ ...o, ...r2(o) })),
      placed: this.tools.lures.map((l) => ({ kind: 'lure', ...r1(l) })),
      lift: this.lift.view(), ...(this.flight?.call ? { call: this.flight.call } : {}), ...(this.lead ? { lead: this.lead.view() } : this.subject?.held ? { subject: this.subject.id } : {}),
      lock: this.atLevers ? this.lock.view() : null,
      horn: this.lock.horn ? r1(this.at('levers')) : null, // while it sounds, and wherever one stands: it is loud
      repel: this.tools.repel ? 1 : 0,
      talk: t ? { who: t.who, name: this.story.cast[t.who].name, female: /female/.test(this.story.cast[t.who].look), text: t.text || this.story.talks[t.node].text, answers: this.answers().map((a) => a.t) } : null,
      trial: this.trial && !this.waiting && this.near(this.player || {}, this.at('desk'), STORY.REACH) ? { ...this.trial.view(), speakers: this._speakers(r1) } : null,
      using: this.using ? { id: this.using.id, of: this.using.of } : null, message: this.message || null,
    };
  }
}
